import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { NavegacionComer } from '../compartido/navegacion-comer';
import { NivelComer } from '../compartido/nivel-stock';
import { PasoRecorrido } from '../compartido/recorrido-comer';
import { ImagenesCatalogo } from '../servicios/imagenes-catalogo';
import {
  AlertaReposicion, ArticuloBase, CeldaStock, EnvioMercado, FilaTablero, MercadosApi, MovimientoKardex, Tablero,
} from '../servicios/mercados-api';
import { leerErrorApi, leerErrorDeEscritura } from '../utiles/errores';
import { pesos } from '../utiles/formato';
import { haceCuanto, textoDias } from '../utiles/tiempo';
import { fechaHora } from '../../tesoreria/autorizaciones/utiles/formato';
import {
  Semaforo, TEXTO_SEMAFORO, conMovimiento, diasOficina, reposicion, semaforo, sugerida, vendidas7d, vendidasHoy,
} from './estado-oficina';
import { FichaOficina } from './ficha-oficina';

interface Detalle {
  oficina: FilaTablero;
  celda: CeldaStock;
}

/** Lo que la tarjeta de una oficina necesita, ya calculado. */
export interface TarjetaOficina {
  fila: FilaTablero;
  estado: Semaforo;
  textoEstado: string;
  dias: string;
  hoy: number;
  semana: number;
  alertas: number;
  ultimo: EnvioMercado | null;
  /** Segmentos de la estantería: un tramo por artículo, ancho según su stock. */
  tramos: { nombre: string; stock: number; nivel: string; ancho: number }[];
}

const ESTADO_ULTIMO: Record<EnvioMercado['estado'], string> = {
  EN_CAMINO: 'en camino', RECIBIDO: 'recibido', RECIBIDO_CON_NOVEDAD: 'recibido con novedad', ANULADO: 'anulado', DEVUELTO: 'devuelto',
};

const GUIA: PasoRecorrido[] = [
  { ancla: 'tb-oficinas', titulo: 'Una tarjeta por oficina', texto: 'El color dice cómo está: verde bien surtida, ámbar por reponer, rojo con algo agotado. La barra es su estantería (un tramo por combo o producto) y debajo, para cuántos días le alcanza al ritmo de la última semana.' },
  { ancla: 'tb-oficinas', titulo: 'Reponer con un toque', texto: '«Reponer» abre el envío ya armado con todo lo que está en el mínimo o agotado, en la cantidad sugerida. «Ver oficina» muestra la línea de tiempo de sus envíos y su kardex.' },
  { ancla: 'tb-pasos', titulo: 'Cómo funciona', texto: 'La comercializadora envía, la oficina recibe con acta y vende de a uno. Este tablero junta todo y avisa quién necesita más.' },
  { ancla: 'tb-alertas', titulo: 'Por reponer', texto: 'Oficinas que llegaron a su mínimo o se quedaron sin un combo (es el mismo aviso que llega a la campana). «Reponer» abre el envío ya armado.' },
  { ancla: 'tb-cifras', titulo: 'El día en cifras', texto: 'Cuántas oficinas necesitan reposición, qué va en camino y cuánto se ha vendido hoy y en la semana.' },
  { ancla: 'tb-vistas', titulo: 'Oficina por combo',  texto: 'Cada casilla es lo que tiene esa oficina de ese combo: ámbar en el mínimo, rojo agotado. Tócala para ver sus movimientos, cambiar el mínimo o ajustar después de un conteo.' },
  { ancla: 'tb-tarjetas', titulo: 'En el celular', texto: 'En pantallas pequeñas se ve una tarjeta por oficina con sus combos. Toca un combo para ver el detalle.' },
];

const MOVIMIENTO: Record<MovimientoKardex['movimiento'], string> = {
  RECEPCION: 'Recibido', VENTA: 'Vendido', VENTA_ANULADA: 'Venta deshecha', AJUSTE: 'Ajuste',
};

/**
 * Tablero de la comercializadora (C2): qué tiene cada oficina de cada combo, qué va en camino y quién necesita
 * reposición. Arriba, las alertas abiertas (las mismas que llegan a la campana) con «Reponer», que abre el envío ya
 * armado. Al tocar una casilla se ve el detalle: mínimo (editable), ajuste de inventario y los últimos movimientos.
 *
 * La oficina también lo puede abrir: ve solo sus oficinas (el servidor recorta) y sin editar.
 */
@Component({
  selector: 'app-comer-tablero',
  standalone: true,
  imports: [FormsModule, MatIconModule, RouterLink, NavegacionComer, NivelComer, FichaOficina],
  providers: [ImagenesCatalogo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tablero-comer.html',
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/comercializadora.css', '../estilos/mercados.css', './tablero-comer.css'],
})
export class TableroComer {
  private readonly api = inject(MercadosApi);
  private readonly router = inject(Router);
  readonly imagenes = inject(ImagenesCatalogo);
  readonly pesos = pesos;
  readonly guia = GUIA;
  readonly fechaHora = fechaHora;
  readonly MOVIMIENTO = MOVIMIENTO;
  readonly haceCuanto = haceCuanto;
  readonly ESTADO_ULTIMO = ESTADO_ULTIMO;

  readonly tablero = signal<Tablero | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly soloPorReponer = signal(false);
  readonly vista = signal<'oficinas' | 'combos'>('oficinas');
  readonly envios = signal<EnvioMercado[]>([]);
  readonly fichaOficina = signal<FilaTablero | null>(null);

  readonly detalle = signal<Detalle | null>(null);
  readonly kardex = signal<MovimientoKardex[] | null>(null);
  readonly minimoNuevo = signal<number | null>(null);
  readonly minimoGeneral = signal<number | null>(null);
  readonly ajusteCantidad = signal<number | null>(null);
  readonly ajusteMotivo = signal('');
  readonly guardando = signal(false);
  readonly errorDetalle = signal<string | null>(null);
  readonly okDetalle = signal<string | null>(null);

  readonly esComercializadora = computed(() => this.tablero()?.es_comercializadora ?? false);
  readonly columnas = computed<ArticuloBase[]>(() => this.tablero()?.columnas ?? []);
  readonly filas = computed(() => {
    const t = this.tablero();
    if (!t) return [];
    return this.soloPorReponer() ? t.oficinas.filter(o => o.por_reponer > 0) : t.oficinas;
  });
  readonly nombreOficina = computed(() => new Map((this.tablero()?.oficinas ?? []).map(o => [o.id, o.nombre])));

  /** Envíos por oficina, del más nuevo al más viejo. */
  readonly enviosPorOficina = computed(() => {
    const m = new Map<number, EnvioMercado[]>();
    const orden = [...this.envios()].sort((a, b) => Date.parse(b.enviado_en) - Date.parse(a.enviado_en));
    for (const e of orden) m.set(e.oficina_id, [...(m.get(e.oficina_id) ?? []), e]);
    return m;
  });

  readonly tarjetas = computed<TarjetaOficina[]>(() => {
    const t = this.tablero();
    if (!t) return [];
    const porOficina = this.enviosPorOficina();
    const alertas = new Map<number, number>();
    for (const a of t.alertas) alertas.set(a.oficina_id, (alertas.get(a.oficina_id) ?? 0) + 1);
    const PESO: Record<Semaforo, number> = { agotado: 0, minimo: 1, camino: 2, ok: 3, nuevo: 4 };
    return this.filas().map(f => {
      const estado = semaforo(f);
      const arts = conMovimiento(f);
      const total = arts.reduce((s, a) => s + Math.max(0, a.stock), 0);
      return {
        fila: f, estado, textoEstado: TEXTO_SEMAFORO[estado], dias: textoDias(diasOficina(f)),
        hoy: vendidasHoy(f), semana: vendidas7d(f), alertas: alertas.get(f.id) ?? 0,
        ultimo: porOficina.get(f.id)?.[0] ?? null,
        tramos: arts.map(a => ({ nombre: a.nombre, stock: a.stock, nivel: a.nivel,
          ancho: total > 0 ? Math.max(4, (Math.max(0, a.stock) / total) * 100) : 100 / Math.max(1, arts.length) })),
      };
    }).sort((a, b) => PESO[a.estado] - PESO[b.estado] || a.fila.nombre.localeCompare(b.fila.nombre, 'es'));
  });

  constructor() {
    void this.cargar();
  }

  async cargar(): Promise<void> {
    this.error.set(null);
    try {
      this.tablero.set(await firstValueFrom(this.api.tablero()));
    } catch (e) {
      this.error.set(leerErrorApi(e, 'No se pudo cargar el tablero.').mensaje);
    } finally {
      this.cargando.set(false);
    }
    // Último envío de cada oficina y su línea de tiempo: si no se puede leer, las tarjetas salen sin ese dato.
    this.api.envios({ por_pagina: 200 }).subscribe({ next: p => this.envios.set(p.items), error: () => this.envios.set([]) });
  }

  verOficina(f: FilaTablero): void {
    this.detalle.set(null);
    this.fichaOficina.set(f);
  }

  /** Abre «Enviar mercados» con la oficina elegida y todo lo que está en el mínimo o agotado, con su cantidad sugerida. */
  reponerOficina(f: FilaTablero): void {
    const articulos = reposicion(f);
    void this.router.navigate(['/dashboard/comercializadora/envios'], {
      queryParams: articulos ? { oficina: f.id, articulos } : { oficina: f.id },
    });
  }

  /** Desde la ficha de la oficina: abre el detalle del artículo (mínimo, ajuste, movimientos). */
  abrirDesdeFicha(c: CeldaStock): void {
    const f = this.fichaOficina();
    this.fichaOficina.set(null);
    if (f) this.abrir(f, c);
  }

  celda(o: FilaTablero, col: ArticuloBase): CeldaStock | undefined {
    return o.articulos.find(a => a.articulo_tipo === col.articulo_tipo && a.articulo_id === col.articulo_id);
  }

  /** Cuántas mandar para dejarla con el doble del mínimo. */
  sugerida(stock: number, minimo: number, enCamino = 0): number {
    return sugerida(stock, minimo, enCamino);
  }

  reponer(a: AlertaReposicion): void {
    const o = this.tablero()?.oficinas.find(f => f.id === a.oficina_id);
    const c = o?.articulos.find(x => x.articulo_tipo === a.articulo_tipo && x.articulo_id === a.articulo_id);
    void this.router.navigate(['/dashboard/comercializadora/envios'], {
      queryParams: {
        oficina: a.oficina_id, articulo: `${a.articulo_tipo}:${a.articulo_id}`,
        cantidad: this.sugerida(a.stock, a.minimo, c?.en_camino ?? 0),
      },
    });
  }

  abrir(o: FilaTablero, c: CeldaStock | undefined): void {
    if (!c) return;
    this.detalle.set({ oficina: o, celda: c });
    this.minimoNuevo.set(c.minimo);
    this.minimoGeneral.set(o.minimo_general);
    this.ajusteCantidad.set(null);
    this.ajusteMotivo.set('');
    this.errorDetalle.set(null);
    this.okDetalle.set(null);
    this.kardex.set(null);
    this.api.kardex(o.id, c.articulo_tipo, c.articulo_id).subscribe({
      next: k => this.kardex.set(k),
      error: () => this.kardex.set([]),
    });
  }

  cerrar(): void {
    this.detalle.set(null);
  }

  async guardarMinimo(general: boolean): Promise<void> {
    const d = this.detalle();
    if (!d || this.guardando()) return;
    const valor = general ? this.minimoGeneral() : this.minimoNuevo();
    this.guardando.set(true);
    this.errorDetalle.set(null);
    try {
      await firstValueFrom(this.api.guardarMinimo(general
        ? { oficina_id: d.oficina.id, articulo_tipo: 'TODOS', minimo: valor === null || (valor as unknown) === '' ? null : Number(valor) }
        : { oficina_id: d.oficina.id, articulo_tipo: d.celda.articulo_tipo, articulo_id: d.celda.articulo_id,
            minimo: valor === null || (valor as unknown) === '' ? null : Number(valor) }));
      this.okDetalle.set(general ? `Mínimo general de ${d.oficina.nombre} guardado.` : `Mínimo de ${d.celda.nombre} en ${d.oficina.nombre} guardado.`);
      await this.recargarDetalle(d);
    } catch (e) {
      this.errorDetalle.set(leerErrorDeEscritura(e, 'No se pudo guardar el mínimo.').mensaje);
    } finally {
      this.guardando.set(false);
    }
  }

  async ajustar(): Promise<void> {
    const d = this.detalle();
    const cantidad = Math.trunc(Number(this.ajusteCantidad()) || 0);
    if (!d || this.guardando()) return;
    if (!cantidad) { this.errorDetalle.set('Escribe cuántas unidades suben (por ejemplo 3) o bajan (por ejemplo -2).'); return; }
    if (!this.ajusteMotivo().trim()) { this.errorDetalle.set('Escribe el motivo del ajuste (conteo físico, pérdida, devolución…).'); return; }
    this.guardando.set(true);
    this.errorDetalle.set(null);
    try {
      const r = await firstValueFrom(this.api.ajustar({
        oficina_id: d.oficina.id, articulo_tipo: d.celda.articulo_tipo, articulo_id: d.celda.articulo_id,
        cantidad, motivo: this.ajusteMotivo().trim(),
      }));
      this.okDetalle.set(`Inventario ajustado: ahora hay ${r.stock}.`);
      this.ajusteCantidad.set(null);
      this.ajusteMotivo.set('');
      await this.recargarDetalle(d);
    } catch (e) {
      this.errorDetalle.set(leerErrorDeEscritura(e, 'No se pudo ajustar el inventario.').mensaje);
    } finally {
      this.guardando.set(false);
    }
  }

  private async recargarDetalle(d: Detalle): Promise<void> {
    await this.cargar();
    const o = this.tablero()?.oficinas.find(f => f.id === d.oficina.id);
    const c = o?.articulos.find(a => a.articulo_tipo === d.celda.articulo_tipo && a.articulo_id === d.celda.articulo_id);
    if (o && c) {
      const ok = this.okDetalle();
      this.abrir(o, c);
      this.okDetalle.set(ok);
    }
  }

  texto(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
}
