/**
 * Cuentas del tablero de oficinas que no dependen de Angular (se prueban solas): el semáforo de una oficina, sus
 * días de inventario, el envío de reposición sugerido y el seguimiento de un envío a partir del kardex.
 */
import { CeldaStock, EnvioMercado, FilaTablero, MovimientoKardex, NivelStock } from '../servicios/mercados-api';
import { diasDeInventario } from '../utiles/tiempo';

export type Semaforo = 'ok' | 'minimo' | 'agotado' | 'camino' | 'nuevo';

export const TEXTO_SEMAFORO: Record<Semaforo, string> = {
  ok: 'Bien surtida',
  minimo: 'Por reponer',
  agotado: 'Con agotados',
  camino: 'Primer envío en camino',
  nuevo: 'Sin envíos aún',
};

/** Lo que tuvo alguna vez la oficina o le va llegando (lo que nunca le llegó no cuenta). */
export function conMovimiento(f: FilaTablero): CeldaStock[] {
  return f.articulos.filter(a => a.nivel !== 'SIN_MOVIMIENTO' || a.en_camino > 0);
}

/** Rojo si algo se agotó, ámbar si algo está en el mínimo, verde si todo está por encima; gris/azul si aún no arranca. */
export function semaforo(f: FilaTablero): Semaforo {
  const arts = conMovimiento(f);
  if (!arts.length) return 'nuevo';
  if (arts.some(a => a.nivel === 'AGOTADO')) return 'agotado';
  if (arts.some(a => a.nivel === 'MINIMO')) return 'minimo';
  if (arts.every(a => a.nivel === 'SIN_MOVIMIENTO')) return 'camino';
  return 'ok';
}

export function vendidas7d(f: FilaTablero): number {
  return f.articulos.reduce((s, a) => s + (Number(a.vendidas_7d) || 0), 0);
}

export function vendidasHoy(f: FilaTablero): number {
  return f.articulos.reduce((s, a) => s + (Number(a.vendidas_hoy) || 0), 0);
}

export function diasOficina(f: FilaTablero): number | null {
  return diasDeInventario(f.stock_total, vendidas7d(f));
}

/** Cuántas mandar de un artículo para dejarlo en el doble del mínimo (10 si el mínimo es 0), menos lo que hay y lo que va. */
export function sugerida(stock: number, minimo: number, enCamino = 0): number {
  const meta = minimo > 0 ? minimo * 2 : 10;
  return Math.max(1, meta - stock - enCamino);
}

/**
 * El envío de reposición de una oficina: todo lo que está en el mínimo o agotado, con su cantidad sugerida.
 * Va en la URL de «Enviar mercados» como `articulos=COMBO:3:6,PRODUCTO:12:2`.
 */
export function reposicion(f: FilaTablero): string {
  return conMovimiento(f).filter(a => a.nivel === 'MINIMO' || a.nivel === 'AGOTADO')
    .map(a => `${a.articulo_tipo}:${a.articulo_id}:${sugerida(a.stock, a.minimo, a.en_camino)}`).join(',');
}

/** Peso de un nivel para quedarse con el peor. */
const GRAVEDAD: Record<NivelStock, number> = { OK: 1, MINIMO: 2, AGOTADO: 3, SIN_MOVIMIENTO: 0 };

/**
 * Seguimiento de un envío recibido: unidades vendidas de sus artículos desde la recepción (ventas menos ventas
 * deshechas, según el kardex) y el peor nivel de hoy de esos artículos en la oficina.
 */
export function seguimientoEnvio(e: EnvioMercado, kardex: MovimientoKardex[], fila: FilaTablero | null):
  { vendidas: number; nivel: NivelStock | null } | null {
  if (!e.recibido_en || e.estado === 'ANULADO' || e.estado === 'EN_CAMINO') return null;
  const desde = Date.parse(e.recibido_en);
  const llaves = new Set(e.items.map(i => `${i.articulo_tipo}:${i.articulo_id}`));
  let vendidas = 0;
  for (const m of kardex) {
    if (!llaves.has(`${m.articulo_tipo}:${m.articulo_id}`) || Date.parse(m.en) < desde) continue;
    if (m.movimiento === 'VENTA') vendidas += Math.abs(m.cantidad);
    else if (m.movimiento === 'VENTA_ANULADA') vendidas -= Math.abs(m.cantidad);
  }
  let nivel: NivelStock | null = null;
  for (const a of fila?.articulos ?? []) {
    if (!llaves.has(`${a.articulo_tipo}:${a.articulo_id}`) || a.nivel === 'SIN_MOVIMIENTO') continue;
    if (nivel === null || GRAVEDAD[a.nivel] > GRAVEDAD[nivel]) nivel = a.nivel;
  }
  return { vendidas: Math.max(0, vendidas), nivel };
}

export interface DiaKardex {
  dia: string;
  etiqueta: string;
  entradas: number;
  salidas: number;
}

const ZONA = 'America/Bogota';

function diaBogota(t: number): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
  return p; // AAAA-MM-DD
}

/**
 * Kardex de los últimos `dias` días (hoy incluido, hora de Bogotá): por día, lo que entró (recepciones, ventas
 * deshechas, ajustes que suman) y lo que salió (ventas, ajustes que restan).
 */
export function kardexPorDia(kardex: MovimientoKardex[], dias = 14, ahora = Date.now()): DiaKardex[] {
  const salida: DiaKardex[] = [];
  const indice = new Map<string, DiaKardex>();
  for (let i = dias - 1; i >= 0; i--) {
    const t = ahora - i * 864e5;
    const dia = diaBogota(t);
    const d: DiaKardex = { dia, etiqueta: String(Number(dia.slice(8, 10))), entradas: 0, salidas: 0 };
    salida.push(d);
    indice.set(dia, d);
  }
  for (const m of kardex) {
    const t = Date.parse(m.en);
    if (!Number.isFinite(t)) continue;
    const d = indice.get(diaBogota(t));
    if (!d) continue;
    if (m.cantidad > 0) d.entradas += m.cantidad; else d.salidas += Math.abs(m.cantidad);
  }
  return salida;
}
