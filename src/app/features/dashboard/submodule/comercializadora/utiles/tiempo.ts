/**
 * Tiempos relativos para las pantallas de la comercializadora: «hace 3 días», «hoy», «≈ 6 días de inventario».
 * Los instantes llegan en UTC (`2026-11-23T14:10:00Z`); se comparan contra el reloj del equipo, así que solo sirven
 * para leer de un vistazo (el dato exacto va en el `title` o al lado, con `fechaHora`).
 */

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

/** «hace un momento», «hace 25 min», «hace 3 h», «ayer», «hace 4 días», «hace 2 semanas»; '' si no hay fecha. */
export function haceCuanto(iso: string | null | undefined, ahora: number = Date.now()): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const d = Math.max(0, ahora - t);
  if (d < 2 * MINUTO) return 'hace un momento';
  if (d < HORA) return `hace ${Math.floor(d / MINUTO)} min`;
  if (d < DIA) return `hace ${Math.floor(d / HORA)} h`;
  const dias = Math.floor(d / DIA);
  if (dias === 1) return 'ayer';
  if (dias < 14) return `hace ${dias} días`;
  if (dias < 60) return `hace ${Math.floor(dias / 7)} semanas`;
  return `hace ${Math.floor(dias / 30)} meses`;
}

/**
 * Días que alcanza el inventario al ritmo de la última semana: `stock / (vendidas7d / 7)`.
 * `null` si no hubo ventas en 7 días (no se puede estimar) o no hay stock.
 */
export function diasDeInventario(stock: number, vendidas7d: number): number | null {
  if (!(stock > 0) || !(vendidas7d > 0)) return null;
  return stock / (vendidas7d / 7);
}

/** «menos de 1 día», «≈ 1 día», «≈ 6 días», «más de 30 días». */
export function textoDias(dias: number | null): string {
  if (dias === null) return '';
  if (dias < 1) return 'menos de 1 día';
  if (dias > 30) return 'más de 30 días';
  const n = Math.round(dias);
  return `≈ ${n} ${n === 1 ? 'día' : 'días'}`;
}

/** El correo o id con que el servidor guarda quién hizo algo, en corto: `brandon.torres@x.co` → `brandon.torres`. */
export function quienCorto(por: string | null | undefined): string {
  if (!por) return '';
  const s = String(por).trim();
  const arroba = s.indexOf('@');
  return arroba > 0 ? s.slice(0, arroba) : s;
}
