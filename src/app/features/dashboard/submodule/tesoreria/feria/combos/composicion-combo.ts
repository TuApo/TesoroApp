import {
  ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, firstValueFrom } from 'rxjs';

import { ComercializadoraApi, ProductoCatalogo } from '../../../comercializadora/servicios/comercializadora-api';
import { ErrorApi, leerErrorApi } from '../../autorizaciones/utiles/errores';
import { ComboFeria, ComposicionCombo, FeriaApi, ItemComposicion } from '../servicios/feria-api';

/** Límites que valida el servidor (400 `CANTIDAD_INVALIDA`). Aquí solo se anticipan. */
export const CANTIDAD_MINIMA_ITEM = 1;
export const CANTIDAD_MAXIMA_ITEM = 1000;

/** Un renglón del editor: el SKU, su nombre (si se conoce) y la cantidad tal como se escribió. */
export interface RenglonComposicion {
  sku: string;
  nombre: string | null;
  cantidad: string;
}

/** Qué dice cada modo, en palabras de la feria. */
export const TEXTO_MODO: Record<string, string> = {
  AVISAR: 'Si en la oficina falta mercancía se vende igual y queda la alerta para la comercializadora.',
  ESTRICTO: 'Sin existencias en la oficina NO se vende el combo.',
  APAGADO: 'Por ahora las ventas no descuentan inventario (lo decide el servidor).',
};

/**
 * Qué productos del inventario lleva un combo de feria (L-T-C2c): con esto, cada venta descuenta esos SKU del inventario
 * de la oficina donde se vende (el mismo inventario de Comercializadora). Una lista vacía = el combo no toca inventario.
 *
 * Es una sección del formulario del combo, solo para combos ya creados. La lista se guarda ENTERA (el servidor la reemplaza).
 * Si el servidor aún no tiene el inventario de feria (404 o 409 `INVENTARIO_NO_DISPONIBLE`), lo dice y no ofrece editar.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-feria-composicion',
  standalone: true,
  imports: [MatIconModule],
  templateUrl: './composicion-combo.html',
  styleUrls: ['../../../treasury/styles/tesoreria-comun.css', './composicion-combo.css'],
})
export class ComposicionComboFeria {

  private readonly api = inject(FeriaApi);
  private readonly comercializadora = inject(ComercializadoraApi);

  readonly combo = input.required<ComboFeria>();
  readonly puedeEditar = input(true);

  readonly cargando = signal(true);
  /** `no-disponible`: el servidor no tiene este lote. `error`: falló la consulta. */
  readonly estado = signal<'lista' | 'no-disponible' | 'error'>('lista');
  readonly errorCarga = signal<ErrorApi | null>(null);
  readonly modo = signal<string | null>(null);
  readonly inventarioActivo = signal(false);
  readonly renglones = signal<RenglonComposicion[]>([]);
  /** Lo último que confirmó el servidor, para saber si hay cambios sin guardar. */
  private readonly guardado = signal<ItemComposicion[]>([]);

  readonly guardando = signal(false);
  readonly errorGuardar = signal<ErrorApi | null>(null);
  readonly aviso = signal<string | null>(null);

  // ── Buscar productos en el catálogo de comercializadora ──
  readonly busqueda = signal('');
  readonly resultados = signal<ProductoCatalogo[]>([]);
  readonly buscando = signal(false);
  readonly errorBusqueda = signal<string | null>(null);
  private turnoBusqueda = 0;
  private reloj: ReturnType<typeof setTimeout> | null = null;
  private consulta: Subscription | null = null;

  readonly textoModo = computed(() => TEXTO_MODO[this.modo() ?? ''] ?? null);

  /** Error de cada renglón (cantidad entera 1..1000). */
  readonly errores = computed(() => this.renglones().map(r => errorDeCantidad(r.cantidad)));
  readonly valido = computed(() => this.errores().every(e => e === null));

  readonly hayCambios = computed(() => !mismaComposicion(aItems(this.renglones()), this.guardado()));

  constructor() {
    effect(() => {
      const combo = this.combo();
      untracked(() => this.cargar(combo.id));
    });
    inject(DestroyRef).onDestroy(() => {
      if (this.reloj !== null) clearTimeout(this.reloj);
      this.consulta?.unsubscribe();
    });
  }

  async cargar(comboId: number): Promise<void> {
    this.cargando.set(true);
    this.errorCarga.set(null);
    try {
      const c = await firstValueFrom(this.api.composicion(comboId));
      this.aplicar(c);
      this.estado.set('lista');
    } catch (e) {
      const estado = e instanceof HttpErrorResponse ? e.status : 0;
      const error = leerErrorApi(e, 'No se pudo consultar qué lleva el combo.');
      // Sin el lote en el servidor (404 de la ruta o 409 INVENTARIO_NO_DISPONIBLE): no es un fallo, es «todavía no».
      if ((estado === 404 && error.codigo !== 'COMBO_NO_EXISTE') || error.codigo === 'INVENTARIO_NO_DISPONIBLE') {
        this.estado.set('no-disponible');
      } else {
        this.estado.set('error');
        this.errorCarga.set(error);
      }
    } finally {
      this.cargando.set(false);
    }
  }

  private aplicar(c: ComposicionCombo): void {
    const items = (c?.items ?? []).map(i => ({ sku: String(i.sku), cantidad: Number(i.cantidad) }));
    const nombres = new Map(this.renglones().map(r => [r.sku, r.nombre]));
    this.renglones.set(items.map(i => ({ sku: i.sku, nombre: nombres.get(i.sku) ?? null, cantidad: String(i.cantidad) })));
    this.guardado.set(items);
    this.modo.set(c?.modo ?? null);
    this.inventarioActivo.set(c?.inventario_activo === true);
  }

  // ── Editar ──

  buscar(texto: string): void {
    this.busqueda.set(texto);
    if (this.reloj !== null) clearTimeout(this.reloj);
    this.consulta?.unsubscribe();
    const q = texto.trim();
    const turno = ++this.turnoBusqueda;
    this.errorBusqueda.set(null);
    if (q.length < 2) {
      this.resultados.set([]);
      this.buscando.set(false);
      return;
    }
    this.buscando.set(true);
    this.reloj = setTimeout(() => {
      this.consulta = this.comercializadora.productos(q, 12).subscribe({
        next: lista => {
          if (turno !== this.turnoBusqueda) return;
          this.resultados.set(lista ?? []);
          this.buscando.set(false);
        },
        error: e => {
          if (turno !== this.turnoBusqueda) return;
          this.resultados.set([]);
          this.buscando.set(false);
          this.errorBusqueda.set(leerErrorApi(e, 'No se pudo consultar el catálogo.').mensaje);
        },
      });
    }, 300);
  }

  agregar(p: ProductoCatalogo): void {
    if (!this.puedeEditar() || this.guardando()) return;
    this.aviso.set(null);
    this.renglones.update(lista => lista.some(r => r.sku === p.sku)
      ? lista
      : [...lista, { sku: p.sku, nombre: p.nombre, cantidad: '1' }]);
  }

  escribirCantidad(sku: string, valor: string): void {
    this.aviso.set(null);
    this.renglones.update(lista => lista.map(r => (r.sku === sku ? { ...r, cantidad: valor } : r)));
  }

  quitar(sku: string): void {
    if (this.guardando()) return;
    this.aviso.set(null);
    this.renglones.update(lista => lista.filter(r => r.sku !== sku));
  }

  async guardar(): Promise<void> {
    if (!this.puedeEditar() || this.guardando() || !this.valido()) return;
    this.guardando.set(true);
    this.errorGuardar.set(null);
    this.aviso.set(null);
    try {
      const c = await firstValueFrom(this.api.guardarComposicion(this.combo().id, aItems(this.renglones())));
      this.aplicar(c);
      this.aviso.set(this.renglones().length
        ? 'Composición guardada: desde la próxima venta el combo descuenta estos productos.'
        : 'Composición vacía: el combo ya no descuenta inventario.');
    } catch (e) {
      this.errorGuardar.set(leerErrorApi(e, 'No se guardó la composición. Inténtalo de nuevo.'));
    } finally {
      this.guardando.set(false);
    }
  }
}

/** La cantidad escrita como entero 1..1000, o el error que se muestra. Nada se «arregla». */
export function errorDeCantidad(texto: string): string | null {
  const t = String(texto ?? '').trim();
  if (!/^\d+$/.test(t)) return 'Unidades enteras, sin letras ni decimales.';
  const n = Number(t);
  if (n < CANTIDAD_MINIMA_ITEM || n > CANTIDAD_MAXIMA_ITEM) return `Entre ${CANTIDAD_MINIMA_ITEM} y ${CANTIDAD_MAXIMA_ITEM}.`;
  return null;
}

function aItems(renglones: RenglonComposicion[]): ItemComposicion[] {
  return renglones.map(r => ({ sku: r.sku, cantidad: Number(String(r.cantidad).trim()) }));
}

function mismaComposicion(a: ItemComposicion[], b: ItemComposicion[]): boolean {
  if (a.length !== b.length) return false;
  const clave = (x: ItemComposicion[]) => x.map(i => `${i.sku}:${i.cantidad}`).sort().join('|');
  return clave(a) === clave(b);
}
