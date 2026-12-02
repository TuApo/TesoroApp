import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, signal } from '@angular/core';
import { Subscription } from 'rxjs';

import type { BadgeCelda } from '@/app/shared/components/tabla-estandar';
import { pesos } from '../../autorizaciones/utiles/formato';
import type { RetiradosApi, TotalDesprendible, TotalesDeDesprendibles } from './retirados-api';

/**
 * R4-T11 (reunión 27-nov, modo prueba): «que traigamos del desprendible el total a pagar». Columna «Total a pagar» de
 * Consulta › Desprendibles: el servidor lee el PDF de los desprendibles más recientes y responde al instante (todo
 * `/gestion_tesoreria/**` comparte un circuito que se abre con llamadas de más de 3 s); lo que aún no ha leído viene
 * `LEYENDO` y aquí se vuelve a preguntar cada pocos segundos, un número acotado de veces.
 *
 * Tolerante: si el servidor aún no tiene el endpoint (404/405/501) o el usuario no puede operar tesorería (403), la
 * columna queda en «—» y la pantalla sigue igual que antes.
 */

/** Cómo va la carga de la columna para la cédula buscada. */
export type EstadoTotales = 'cargando' | 'listo' | 'sin_servicio' | 'sin_permiso' | 'error';

export const ESPERA_TOTALES_MS = 2500;
export const VUELTAS_TOTALES = 12;
export const RECIENTES_POR_DEFECTO = 6;

/** Fila de la tabla de desprendibles con lo leído de su PDF. */
export interface ConTotal {
  total_a_pagar?: number | null;
  estado_total?: TotalDesprendible['estado'] | null;
}

export class CargaTotalesDesprendibles {
  readonly totales = signal<ReadonlyMap<number, TotalDesprendible>>(new Map());
  readonly estado = signal<EstadoTotales | null>(null);
  readonly recientes = signal(RECIENTES_POR_DEFECTO);

  private sub: Subscription | null = null;
  private espera: ReturnType<typeof setTimeout> | null = null;
  private turno = 0;

  constructor(
    private readonly api: Pick<RetiradosApi, 'totalesDesprendibles'>,
    destruir?: DestroyRef,
    private readonly esperaMs = ESPERA_TOTALES_MS,
    private readonly vueltas = VUELTAS_TOTALES,
  ) {
    destruir?.onDestroy(() => this.cortar());
  }

  /** Empieza (de cero) la lectura para una cédula. */
  cargar(cedula: string): void {
    this.limpiar();
    const turno = this.turno;
    this.estado.set('cargando');
    this.pedir(cedula, turno, 1);
  }

  /** Olvida lo leído y corta lo que vaya. */
  limpiar(): void {
    this.cortar();
    this.totales.set(new Map());
    this.estado.set(null);
  }

  private cortar(): void {
    this.turno++;
    this.sub?.unsubscribe();
    this.sub = null;
    if (this.espera !== null) clearTimeout(this.espera);
    this.espera = null;
  }

  private pedir(cedula: string, turno: number, vuelta: number): void {
    this.sub = this.api.totalesDesprendibles(cedula).subscribe({
      next: r => {
        if (turno !== this.turno) return;
        const ultima = vuelta >= this.vueltas;
        this.totales.set(mapaDeTotales(r, ultima));
        if (r?.recientes) this.recientes.set(r.recientes);
        this.estado.set('listo');
        if ((r?.pendientes ?? 0) > 0 && !ultima) {
          this.espera = setTimeout(() => {
            this.espera = null;
            if (turno === this.turno) this.pedir(cedula, turno, vuelta + 1);
          }, this.esperaMs);
        }
      },
      error: (e: unknown) => {
        if (turno !== this.turno) return;
        if (vuelta > 1) {
          // Ya se mostró algo: lo que seguía leyéndose queda «No disponible», sin tumbar la columna.
          this.totales.set(sinLeyendo(this.totales()));
          this.estado.set('listo');
          return;
        }
        this.estado.set(estadoDeError(e));
      },
    });
  }
}

/** Por id de fila. En la última vuelta, lo que sigue `LEYENDO` pasa a `NO_DISPONIBLE` (no se vuelve a preguntar). */
export function mapaDeTotales(r: TotalesDeDesprendibles | null | undefined, ultima = false): ReadonlyMap<number, TotalDesprendible> {
  const m = new Map<number, TotalDesprendible>();
  for (const d of r?.desprendibles ?? []) {
    const id = Number(d?.id);
    if (!Number.isFinite(id)) continue;
    const total = d.total_a_pagar === null || d.total_a_pagar === undefined ? null : Number(d.total_a_pagar);
    m.set(id, {
      ...d, id, total_a_pagar: Number.isFinite(total) ? total : null,
      estado: ultima && d.estado === 'LEYENDO' ? 'NO_DISPONIBLE' : d.estado,
    });
  }
  return m;
}

function sinLeyendo(m: ReadonlyMap<number, TotalDesprendible>): ReadonlyMap<number, TotalDesprendible> {
  const out = new Map<number, TotalDesprendible>();
  m.forEach((d, id) => out.set(id, d.estado === 'LEYENDO' ? { ...d, estado: 'NO_DISPONIBLE' } : d));
  return out;
}

export function estadoDeError(e: unknown): EstadoTotales {
  const s = e instanceof HttpErrorResponse ? e.status : (e as { status?: number } | null)?.status;
  if (s === 404 || s === 405 || s === 501) return 'sin_servicio';
  if (s === 401 || s === 403) return 'sin_permiso';
  return 'error';
}

/** Mezcla los totales en las filas de la tabla (misma fila si no hay total para ella). */
export function conTotales<T extends { id: number | null }>(filas: T[], totales: ReadonlyMap<number, TotalDesprendible>): Array<T & ConTotal> {
  if (!totales.size) return filas as Array<T & ConTotal>;
  return filas.map(f => {
    const t = f.id === null ? undefined : totales.get(f.id);
    return (t ? { ...f, total_a_pagar: t.total_a_pagar, estado_total: t.estado } : f) as T & ConTotal;
  });
}

/** `− $ 658.874` / `$ 1.265.400`. */
export function pesosConSigno(valor: number | null | undefined): string {
  if (valor === null || valor === undefined || !Number.isFinite(Number(valor))) return '—';
  const n = Math.round(Number(valor));
  return n < 0 ? `− ${pesos(-n)}` : pesos(n);
}

/** Valor plano (orden, filtro y Excel): el número, o vacío si no hay. */
export function valorTotal(fila: unknown): number | '' {
  const f = (fila ?? {}) as ConTotal;
  return f.total_a_pagar === null || f.total_a_pagar === undefined ? '' : f.total_a_pagar;
}

/** Texto de la celda cuando no hay chip. */
export function textoTotal(fila: unknown): string {
  const f = (fila ?? {}) as ConTotal;
  return f.total_a_pagar === null || f.total_a_pagar === undefined ? '—' : pesosConSigno(f.total_a_pagar);
}

/**
 * Chip de la celda: negativo en rojo, y los estados que no son un número. `null` = texto normal (positivo, o «—» para
 * las filas que no están entre las más recientes o si el servidor no tiene la consulta).
 */
export function chipTotal(fila: unknown, estado: EstadoTotales | null): BadgeCelda | null {
  const f = (fila ?? {}) as ConTotal;
  if (f.estado_total === 'LEYENDO' || (estado === 'cargando' && !f.estado_total)) {
    return { texto: 'Leyendo…', tono: 'info', icono: 'hourglass_top', ayuda: 'Se está leyendo el PDF del desprendible.' };
  }
  if (f.total_a_pagar !== null && f.total_a_pagar !== undefined) {
    return f.total_a_pagar < 0
      ? { texto: pesosConSigno(f.total_a_pagar), tono: 'danger', ayuda: 'Total a pagar negativo según el PDF: la persona quedó debiendo.' }
      : null;
  }
  if (f.estado_total === 'SIN_TOTAL') return { texto: 'Sin total', tono: 'neutro', ayuda: 'El PDF no trae un total a pagar legible.' };
  if (f.estado_total === 'NO_DISPONIBLE') return { texto: 'No disponible', tono: 'neutro', ayuda: 'No se pudo bajar o leer el PDF de Drive.' };
  return null;
}

/** Nota bajo el título de la tabla (o null si no hay nada que decir). */
export function notaTotales(estado: EstadoTotales | null, recientes: number): string | null {
  switch (estado) {
    case 'cargando':
    case 'listo':
      return `«Total a pagar» se lee del PDF de los ${recientes} desprendibles más recientes: en una liquidación es el TOTAL A PAGAR; en una quincena, lo consignado.`;
    case 'sin_servicio':
      return '«Total a pagar» aún no está disponible en el servidor.';
    case 'sin_permiso':
      return '«Total a pagar» lo ven quienes operan tesorería.';
    case 'error':
      return 'No se pudo leer el total a pagar de los desprendibles. Vuelve a buscar para intentarlo de nuevo.';
    default:
      return null;
  }
}
