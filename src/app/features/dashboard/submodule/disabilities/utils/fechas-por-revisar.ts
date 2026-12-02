/**
 * «Fechas por revisar» (reunion funcional 2026-11-24, S-8). Espejo del criterio de ms-hr
 * (`reglas/DuracionImposible.java`): una incapacidad que NO es licencia (maternidad o paternidad) con
 * mas de {@link MAX_DIAS_REGISTRO} dias en un solo registro, o con la fecha final mas de
 * {@link MAX_ANIOS_FIN_FUTURO} año despues de hoy. Es una MARCA: no cambia el registro ni ningun conteo;
 * Salud corrige editando la incapacidad.
 *
 * La marca y el filtro los calcula el servidor (`fechasPorRevisar` / `motivoFechas`); esto solo explica
 * el criterio en pantalla y cubre una respuesta vieja que aun no traiga la marca.
 */

export const MAX_DIAS_REGISTRO = 180;
export const MAX_ANIOS_FIN_FUTURO = 1;
export const TIPOS_EXENTOS: readonly string[] = ['LICENCIA_MATERNIDAD', 'LICENCIA_PATERNIDAD'];

/** El criterio en una frase (letrero y ayudas). */
export const TEXTO_CRITERIO_FECHAS =
  `Incapacidades que no son licencia de maternidad o paternidad con más de ${MAX_DIAS_REGISTRO} días en un solo ` +
  `registro, o con la fecha final más de un año después de hoy. Casi siempre es un error de digitación: corrígelo ` +
  `editando la incapacidad. Nada se cambia solo.`;

function fecha(iso: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}

function dma(d: Date): string {
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

/** Motivo (mismo texto que el servidor) o null si las fechas son posibles. Fechas `yyyy-MM-dd`. */
export function motivoFechasPorRevisar(
  tipo: string | null | undefined,
  inicio: string | null | undefined,
  fin: string | null | undefined,
  dias: number | null | undefined,
  hoy: Date = new Date(),
): string | null {
  if (tipo && TIPOS_EXENTOS.includes(tipo)) return null;
  const di = fecha(inicio);
  const df = fecha(fin);
  let d = typeof dias === 'number' ? dias : null;
  if (d === null && di && df) d = Math.round((df.getTime() - di.getTime()) / 86400000) + 1;
  const motivos: string[] = [];
  if (d !== null && d > MAX_DIAS_REGISTRO) motivos.push(`dura ${d} días en un solo registro (más de ${MAX_DIAS_REGISTRO})`);
  const limite = new Date(hoy.getFullYear() + MAX_ANIOS_FIN_FUTURO, hoy.getMonth(), hoy.getDate());
  if (df && df.getTime() > limite.getTime()) motivos.push(`la fecha final (${dma(df)}) es más de un año después de hoy`);
  if (!motivos.length) return null;
  const texto = motivos.join(' y ');
  return `${texto.charAt(0).toUpperCase()}${texto.slice(1)}. Revisa las fechas y edita la incapacidad.`;
}

/** La marca de una fila: la del servidor si la trae; si no, la calculada aqui. */
export function motivoDe(r: {
  fechasPorRevisar?: boolean | null;
  motivoFechas?: string | null;
  tipoIncapacidad?: string | null;
  fechaInicio?: string | null;
  fechaFin?: string | null;
  dias?: number | null;
}): string | null {
  if (typeof r.fechasPorRevisar === 'boolean') return r.fechasPorRevisar ? r.motivoFechas || 'Fechas por revisar.' : null;
  return motivoFechasPorRevisar(r.tipoIncapacidad, r.fechaInicio, r.fechaFin, r.dias);
}
