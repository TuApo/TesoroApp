import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';

import { ErrorApi, leerErrorApi } from '../utiles/errores';
import {
  AutorizacionesApi, PanelPersona, ProductoPedido, TipoOperacion, productosComoParametro,
} from './autorizaciones-api';

/**
 * El panel de la persona, mantenido al día mientras se llena el formulario.
 *
 * Cada pantalla que autoriza tiene el suyo (se provee en el componente, no en la raíz). Hace
 * tres cosas que juntas dan el «cupo en tiempo real»:
 *
 *  - `abrir`: primera consulta de una persona, inmediata.
 *  - `recalcular`: al cambiar valor o cuotas espera ~400 ms sin más cambios antes de preguntar;
 *    teclear «250000» es una consulta, no seis.
 *  - Solo pinta la respuesta de la ÚLTIMA pregunta: una respuesta vieja que llegue tarde (red
 *    lenta, otra cédula ya elegida) se descarta en vez de pisar el cupo que se está mirando.
 */
@Injectable()
export class PanelEnVivo {

  private readonly api = inject(AutorizacionesApi);

  /** Espera tras el último cambio de valor o cuotas, en milisegundos. */
  esperaMs = 400;

  readonly panel = signal<PanelPersona | null>(null);
  /** Primera consulta de una persona: todavía no hay nada que mostrar. */
  readonly cargando = signal(false);
  /** Hay un cambio de valor o cuotas pendiente de respuesta: el veredicto en pantalla es el anterior. */
  readonly recalculando = signal(false);
  readonly error = signal<ErrorApi | null>(null);
  /**
   * R4-T5: el carrito (`id:cantidad,…`) con el que se pidió el panel que está en pantalla (`null` = sin productos).
   * Sirve para saber si la clave `carrito` de la respuesta corresponde a lo que la cajera tiene elegido AHORA.
   */
  readonly productosDelPanel = signal<string | null>(null);
  /**
   * El último panel de esta persona pedido SIN productos: su tope es el de la persona (con un producto que supera el
   * tope, el servidor puede responder otro cupo). Lo usa el Bono mercado para decidir «supera el tope».
   */
  readonly panelSinProductos = signal<PanelPersona | null>(null);

  private documento: string | null = null;
  private tipo: TipoOperacion = 'MERCADO';
  private monto: number | null = null;
  private cuotas: number | null = null;
  /** Reunión 20-nov: producto especial elegido en el Bono mercado (bicicleta, televisor…); `null` = mercado normal. */
  private productoEspecialId: number | null = null;
  /** R4-T5: el carrito de productos especiales como parámetro (`12:1,15:2`); `null` = sin productos. */
  private productos: string | null = null;

  /** Cada pregunta nueva sube el número; una respuesta con otro número ya no interesa. */
  private secuencia = 0;
  private temporizador: ReturnType<typeof setTimeout> | null = null;
  private enCurso: Subscription | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancelarPendiente());
  }

  /** Empieza con una persona: borra lo anterior y consulta de inmediato. */
  abrir(documento: string, tipo: TipoOperacion, monto: number | null = null, cuotas: number | null = null): void {
    this.cancelarPendiente();
    this.documento = documento;
    this.tipo = tipo;
    this.monto = monto;
    this.cuotas = cuotas;
    this.productoEspecialId = null;
    this.productos = null;
    this.panel.set(null);
    this.panelSinProductos.set(null);
    this.productosDelPanel.set(null);
    this.error.set(null);
    this.recalculando.set(false);
    this.cargando.set(true);
    this.preguntar();
  }

  /** Elige (o quita, con `null`) el producto especial y vuelve a preguntar ya: cambian cuotas máximas y tope. */
  elegirProductoEspecial(id: number | null, monto?: number | null): void {
    this.elegirProductos(id === null ? [] : [{ id, cantidad: 1 }], monto);
  }

  /**
   * R4-T5: el carrito de productos especiales (vacío = mercado normal) y su valor; vuelve a preguntar YA (es un clic, no
   * un tecleo). Con UNA línea va también `producto_especial_id` (lo entiende un servidor anterior); con varias, solo
   * `productos`: un servidor viejo evaluaría el primero como si fuera todo el bono.
   */
  elegirProductos(lineas: ReadonlyArray<ProductoPedido>, monto?: number | null): void {
    // T-A5 (24-nov): con el producto llega su valor (el precio redondeado); van juntos en UNA consulta inmediata.
    const productos = productosComoParametro(lineas);
    if (productos === this.productos && (monto === undefined || monto === this.monto)) return;
    this.productos = productos;
    this.productoEspecialId = productos && lineas.length === 1 ? lineas[0].id : null;
    if (monto !== undefined) this.monto = monto;
    this.recargar();
  }

  /** Suelta el carrito SIN preguntar (quien llama vuelve a consultar enseguida, p. ej. tras autorizar). */
  soltarProductos(): void {
    this.productos = null;
    this.productoEspecialId = null;
  }

  /** Cambió el valor o las cuotas: vuelve a preguntar cuando se deje de teclear. */
  recalcular(monto: number | null, cuotas: number | null): void {
    if (!this.documento) return;
    if (monto === this.monto && cuotas === this.cuotas && !this.temporizador) return;
    this.monto = monto;
    this.cuotas = cuotas;
    this.cancelarPendiente();
    this.recalculando.set(true);
    this.temporizador = setTimeout(() => {
      this.temporizador = null;
      this.preguntar();
    }, this.esperaMs);
  }

  /** Vuelve a consultar ya, con el último valor y cuotas (tras autorizar o tras un rechazo). */
  recargar(monto: number | null = this.monto, cuotas: number | null = this.cuotas): void {
    if (!this.documento) return;
    this.monto = monto;
    this.cuotas = cuotas;
    this.cancelarPendiente();
    if (this.panel()) this.recalculando.set(true); else this.cargando.set(true);
    this.preguntar();
  }

  /** Suelta a la persona: la pantalla queda lista para la siguiente. */
  cerrar(): void {
    this.cancelarPendiente();
    this.documento = null;
    this.monto = null;
    this.cuotas = null;
    this.productoEspecialId = null;
    this.productos = null;
    this.panel.set(null);
    this.panelSinProductos.set(null);
    this.productosDelPanel.set(null);
    this.error.set(null);
    this.cargando.set(false);
    this.recalculando.set(false);
  }

  private cancelarPendiente(): void {
    this.secuencia++;
    if (this.temporizador) { clearTimeout(this.temporizador); this.temporizador = null; }
    this.enCurso?.unsubscribe();
    this.enCurso = null;
  }

  private preguntar(): void {
    const documento = this.documento;
    if (!documento) return;
    const turno = ++this.secuencia;
    const productos = this.productos;
    this.enCurso?.unsubscribe();
    this.enCurso = this.api.panel(documento, this.tipo, this.monto, this.cuotas, this.productoEspecialId, productos).subscribe({
      next: panel => {
        if (turno !== this.secuencia) return;
        this.panel.set(panel);
        this.productosDelPanel.set(productos);
        if (!productos) this.panelSinProductos.set(panel);
        this.error.set(null);
        this.cargando.set(false);
        this.recalculando.set(false);
      },
      error: e => {
        if (turno !== this.secuencia) return;
        // Si ya había panel se conserva (con el aviso): borrar el cupo de la vista por un fallo
        // de red dejaría a la cajera sin nada que mirar. El veredicto firme lo da autorizar.
        this.error.set(leerErrorApi(e, 'No se pudo consultar a la persona. Inténtalo de nuevo.'));
        this.cargando.set(false);
        this.recalculando.set(false);
      },
    });
  }
}
