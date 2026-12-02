import {
  ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';

import { EtiquetaPrecio } from '../compartido/etiqueta-precio';
import { ModoPruebaComer } from '../compartido/modo-prueba';
import { ImagenesCatalogo } from '../servicios/imagenes-catalogo';
import { CeldaStock, CondicionesLibranza, MercadosApi, PanelCupo, VentaOficina } from '../servicios/mercados-api';
import { leerErrorApi, leerErrorDeEscritura } from '../utiles/errores';
import { pesos } from '../utiles/formato';
import { nuevoUuid } from '../utiles/idempotencia';
import { ImpresionLibranza } from '../../tesoreria/autorizaciones/servicios/impresion-libranza';

/** Cédula o PPT tal como la acepta el servidor: letras y números, de 4 a 20 (sin puntos ni espacios). */
export function documentoLimpio(texto: string): string | null {
  const s = String(texto ?? '').replace(/[\s.\-]/g, '').toUpperCase();
  return /^[A-Z0-9]{4,20}$/.test(s) ? s : null;
}

/**
 * Venta con libranza en la oficina (C-A3, reunión del 24-nov): la encargada digita la cédula, el sistema muestra el
 * cupo de mercado (el MISMO del Bono mercado), escoge el combo y genera la libranza con QR de validación, la de
 * tesorería. El servidor vuelve a mirar el cupo al vender: «que no saquen 3 o 4 combos sin cupo».
 */
@Component({
  selector: 'app-comer-venta-libranza',
  standalone: true,
  imports: [FormsModule, MatIconModule, EtiquetaPrecio, ModoPruebaComer],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './venta-libranza.html',
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/mercados.css', './venta-libranza.css'],
})
export class VentaLibranza {
  private readonly api = inject(MercadosApi);
  private readonly libranzas = inject(ImpresionLibranza);
  readonly imagenes = inject(ImagenesCatalogo);
  readonly pesos = pesos;

  readonly oficinaId = input.required<number>();
  /** La sede de la oficina (destino), para que el cupo se mire como en el mostrador de esa sede. */
  readonly sede = input<string | null>(null);
  readonly cajas = input<CeldaStock[]>([]);
  /** `TIPO:id` del combo con el que se abrió (desde la caja), o null. */
  readonly preseleccion = input<string | null>(null);
  readonly vendida = output<VentaOficina>();
  readonly cerrar = output<void>();

  readonly condiciones = signal<CondicionesLibranza | null>(null);
  readonly documento = signal('');
  readonly buscando = signal(false);
  readonly persona = signal<CondicionesLibranza['persona'] | null | undefined>(undefined);
  readonly libranzasHoy = signal(0);
  readonly errorPersona = signal<string | null>(null);

  readonly elegido = signal<string | null>(null);
  readonly cantidad = signal(1);
  readonly cuotas = signal(2);
  readonly observacion = signal('');

  readonly panel = signal<PanelCupo | null>(null);
  readonly mirandoCupo = signal(false);
  readonly vendiendo = signal(false);
  readonly error = signal<string | null>(null);
  readonly resultado = signal<VentaOficina | null>(null);
  readonly imprimiendo = signal(false);
  private clave = nuevoUuid();
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  readonly disponibles = computed(() => this.cajas().filter(c => c.stock > 0));
  readonly caja = computed(() => this.disponibles().find(c => this.llave(c) === this.elegido()) ?? null);
  readonly total = computed(() => (this.caja()?.precio ?? 0) * this.cantidad());
  readonly opcionesCuotas = computed(() => {
    const max = Math.max(1, this.condiciones()?.cuotas_maximas ?? 2);
    return Array.from({ length: Math.min(max, 24) }, (_, i) => i + 1);
  });
  readonly pideObservacion = computed(() => {
    const c = this.condiciones();
    return !!c && this.cuotas() > c.cuotas_sin_observacion && c.cuotas_sin_observacion < c.cuotas_maximas;
  });
  readonly cupoDisponible = computed(() => this.panel()?.cupo?.cupo_disponible ?? null);
  /** Lo que dice el motor con este valor y estas cuotas: true / false / null (aún no se sabe). */
  readonly aprobado = computed(() => this.panel()?.cupo?.aprobado ?? null);
  readonly maximo = computed(() => Math.min(this.caja()?.stock ?? 1, this.condiciones()?.maximo_por_venta ?? 10));
  readonly puedeVender = computed(() => !!this.persona() && !!this.caja() && this.total() > 0 && !this.vendiendo()
    && (!this.pideObservacion() || this.observacion().trim().length >= 5) && this.condiciones()?.activa !== false
    && this.aprobado() !== false);

  constructor() {
    inject(DestroyRef).onDestroy(() => { if (this.temporizador) clearTimeout(this.temporizador); });
    void this.cargarCondiciones();
    effect(() => {
      const p = this.preseleccion();
      untracked(() => { if (p) this.elegido.set(p); });
    });
    // Cada vez que cambia lo que se lleva (o las cuotas), el cupo se vuelve a mirar con el valor exacto.
    effect(() => {
      const doc = documentoLimpio(this.documento());
      const persona = this.persona();
      const total = this.total();
      const cuotas = this.cuotas();
      untracked(() => {
        if (!doc || !persona) return;
        if (this.temporizador) clearTimeout(this.temporizador);
        this.temporizador = setTimeout(() => void this.mirarCupo(doc, total, cuotas), 350);
      });
    });
  }

  private async cargarCondiciones(): Promise<void> {
    try {
      const c = await firstValueFrom(this.api.condicionesLibranza());
      this.condiciones.set(c);
      this.cuotas.set(c.cuotas_por_defecto || 2);
    } catch { /* sin condiciones se usan las del mostrador (2 cuotas); el servidor decide igual */ }
  }

  llave(c: CeldaStock): string {
    return `${c.articulo_tipo}:${c.articulo_id}`;
  }

  async buscar(): Promise<void> {
    const doc = documentoLimpio(this.documento());
    this.errorPersona.set(null);
    this.persona.set(undefined);
    this.panel.set(null);
    this.resultado.set(null);
    if (!doc) { this.errorPersona.set('Escribe la cédula sin puntos (de 4 a 20 letras o números).'); return; }
    this.buscando.set(true);
    try {
      const c = await firstValueFrom(this.api.condicionesLibranza(doc));
      this.condiciones.set(c);
      this.persona.set(c.persona ?? null);
      this.libranzasHoy.set(c.libranzas_hoy ?? 0);
      if (!c.persona) this.errorPersona.set('Esa cédula no está registrada en tesorería: no tiene cupo para libranza.');
      else if (c.persona.bloqueado) this.errorPersona.set('La persona está bloqueada en tesorería: no se le puede vender con libranza.');
    } catch (e) {
      this.errorPersona.set(leerErrorApi(e, 'No se pudo consultar la cédula.').mensaje);
    } finally {
      this.buscando.set(false);
    }
  }

  private async mirarCupo(doc: string, total: number, cuotas: number): Promise<void> {
    this.mirandoCupo.set(true);
    try {
      this.panel.set(await firstValueFrom(this.api.panelCupo(doc, total || null, total ? cuotas : null, this.sede())));
    } catch {
      this.panel.set(null);
    } finally {
      this.mirandoCupo.set(false);
    }
  }

  elegir(c: CeldaStock): void {
    this.elegido.set(this.llave(c));
    this.cantidad.set(1);
    this.error.set(null);
  }

  ponerCantidad(v: unknown): void {
    this.cantidad.set(Math.max(1, Math.min(this.maximo(), Math.floor(Number(v) || 1))));
  }

  cambiarCantidad(delta: number): void {
    this.cantidad.update(n => Math.max(1, Math.min(this.maximo(), n + delta)));
  }

  async generar(): Promise<void> {
    const c = this.caja();
    const doc = documentoLimpio(this.documento());
    if (!c || !doc || !this.puedeVender()) return;
    this.vendiendo.set(true);
    this.error.set(null);
    try {
      const venta = await firstValueFrom(this.api.venderConLibranza({
        oficina_id: this.oficinaId(), articulo_tipo: c.articulo_tipo, articulo_id: c.articulo_id, cantidad: this.cantidad(),
        documento: doc, cuotas: this.cuotas(), observacion: this.observacion().trim() || null, clave_idempotencia: this.clave,
      }));
      this.clave = nuevoUuid();
      this.resultado.set(venta);
      this.vendida.emit(venta);
      void this.imprimir(venta);
    } catch (e) {
      // Con resultado incierto se conserva la clave: el reintento devuelve la misma venta si ya quedó.
      const err = leerErrorDeEscritura(e, 'No se pudo generar la libranza.');
      if (err.estado >= 400 && err.estado < 500) this.clave = nuevoUuid();
      this.error.set(err.mensaje);
    } finally {
      this.vendiendo.set(false);
    }
  }

  async imprimir(v: VentaOficina | null = this.resultado()): Promise<void> {
    if (!v?.transaccion_id || this.imprimiendo()) return;
    this.imprimiendo.set(true);
    try {
      await this.libranzas.imprimir(v.transaccion_id, { salida: 'imprimir' });
    } catch (e) {
      this.error.set(leerErrorApi(e, 'No se imprimió la libranza. La venta sí quedó: reimprímela desde aquí o desde Tesorería › Historial.').mensaje);
    } finally {
      this.imprimiendo.set(false);
    }
  }

  nueva(): void {
    this.resultado.set(null);
    this.documento.set('');
    this.persona.set(undefined);
    this.panel.set(null);
    this.elegido.set(null);
    this.cantidad.set(1);
    this.cuotas.set(this.condiciones()?.cuotas_por_defecto || 2);
    this.observacion.set('');
    this.error.set(null);
    this.errorPersona.set(null);
  }
}
