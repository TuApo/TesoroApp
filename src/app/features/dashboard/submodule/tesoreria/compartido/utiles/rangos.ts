import { hoyBogota, inicioDeMes, sumarDias } from '../../autorizaciones/utiles/formato';

/**
 * Rangos de fechas de los filtros de historial e informes.
 *
 * Todo son días de calendario de Bogotá en `YYYY-MM-DD`, que es lo que esperan `desde` y `hasta`
 * en la API v2 (inclusive los dos). No se pasa por `Date` local: en un equipo con otra zona
 * horaria «hoy» se correría un día.
 */

export interface RangoFechas {
  desde: string;
  hasta: string;
}

export type RangoRapido = 'hoy' | 'ayer' | 'semana' | 'mes' | 'mes_pasado' | 'ultimos_30' | 'anio';

export const RANGOS_RAPIDOS: ReadonlyArray<{ id: RangoRapido; etiqueta: string }> = [
  { id: 'hoy', etiqueta: 'Hoy' },
  { id: 'ayer', etiqueta: 'Ayer' },
  { id: 'semana', etiqueta: 'Esta semana' },
  { id: 'mes', etiqueta: 'Este mes' },
  { id: 'mes_pasado', etiqueta: 'Mes pasado' },
  { id: 'ultimos_30', etiqueta: 'Últimos 30 días' },
  { id: 'anio', etiqueta: 'Este año' },
];

/** `true` si el texto es un día de calendario válido (`2026-11-11`). */
export function esDia(valor: string | null | undefined): valor is string {
  if (!valor || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const [a, m, d] = valor.split('-').map(Number);
  const fecha = new Date(Date.UTC(a, m - 1, d));
  return fecha.getUTCFullYear() === a && fecha.getUTCMonth() === m - 1 && fecha.getUTCDate() === d;
}

/** Día de la semana de un día de calendario: 1 = lunes … 7 = domingo. */
function diaDeSemana(dia: string): number {
  const [a, m, d] = dia.split('-').map(Number);
  const n = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return n === 0 ? 7 : n;
}

/** El rango de un atajo, contado desde `hoy` (por defecto, hoy en Bogotá). */
export function rangoRapido(id: RangoRapido, hoy: string = hoyBogota()): RangoFechas {
  switch (id) {
    case 'hoy':
      return { desde: hoy, hasta: hoy };
    case 'ayer': {
      const ayer = sumarDias(hoy, -1);
      return { desde: ayer, hasta: ayer };
    }
    case 'semana':
      return { desde: sumarDias(hoy, 1 - diaDeSemana(hoy)), hasta: hoy };
    case 'mes':
      return { desde: inicioDeMes(hoy), hasta: hoy };
    case 'mes_pasado': {
      const ultimo = sumarDias(inicioDeMes(hoy), -1);
      return { desde: inicioDeMes(ultimo), hasta: ultimo };
    }
    case 'ultimos_30':
      return { desde: sumarDias(hoy, -29), hasta: hoy };
    case 'anio':
      return { desde: `${hoy.slice(0, 4)}-01-01`, hasta: hoy };
  }
}

/** Qué atajo corresponde a un rango ya puesto (para resaltarlo), o `null` si es uno a mano. */
export function atajoDelRango(
  desde: string | null | undefined, hasta: string | null | undefined, hoy: string = hoyBogota(),
): RangoRapido | null {
  if (!desde || !hasta) return null;
  for (const { id } of RANGOS_RAPIDOS) {
    const r = rangoRapido(id, hoy);
    if (r.desde === desde && r.hasta === hasta) return id;
  }
  return null;
}

/** Cuántos días abarca el rango, contando los dos extremos. `null` si falta alguno o no son días. */
export function diasDelRango(desde: string | null | undefined, hasta: string | null | undefined): number | null {
  if (!esDia(desde) || !esDia(hasta)) return null;
  const aMs = (dia: string) => {
    const [a, m, d] = dia.split('-').map(Number);
    return Date.UTC(a, m - 1, d);
  };
  return Math.round((aMs(hasta) - aMs(desde)) / 86_400_000) + 1;
}

/** `true` cuando los dos extremos están y «desde» queda después de «hasta». */
export function rangoInvertido(desde: string | null | undefined, hasta: string | null | undefined): boolean {
  return esDia(desde) && esDia(hasta) && desde > hasta;
}

function partesEnBogota(instante: Date): Record<string, string> {
  const partes: Record<string, string> = {};
  const formato = new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  for (const p of formato.formatToParts(instante)) partes[p.type] = p.value;
  return partes;
}

/** Marca de tiempo para nombres de archivo: `20261111-2015` (hora de Bogotá). */
export function marcaDeArchivo(ahora: Date = new Date()): string {
  const p = partesEnBogota(ahora);
  return `${p['year']}${p['month']}${p['day']}-${p['hour']}${p['minute']}`;
}

/**
 * Un instante ISO en UTC (`2026-11-11T23:05:00Z`) como hora de reloj de Bogotá sin zona
 * (`2026-11-11T18:05:00`). Es el valor que se le da a la tabla estándar en las columnas de
 * fecha: ella lee las fechas ISO como hora local, así que con esto ordena, copia y exporta la
 * hora de Bogotá sea cual sea la zona del equipo. Vacío si no hay fecha o no se entiende.
 */
export function relojDeBogota(instante: string | null | undefined): string {
  if (!instante) return '';
  const fecha = new Date(instante);
  if (Number.isNaN(fecha.getTime())) return '';
  const p = partesEnBogota(fecha);
  return `${p['year']}-${p['month']}-${p['day']}T${p['hour']}:${p['minute']}:${p['second']}`;
}
