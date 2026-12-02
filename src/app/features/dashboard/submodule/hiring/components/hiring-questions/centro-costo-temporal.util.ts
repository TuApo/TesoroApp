/**
 * Ccostos digitado en "Pago y Transporte" → fila del maestro de centros de costo, SIN cambiar
 * de temporal en silencio (novedad de la oficina, 2026-11-09: "contratando con TU ALIANZA, en
 * CCOSTOS, si le doy cambiar automáticamente se vuelve APOYO LABORAL").
 *
 * Antes se tomaba la PRIMERA fila con ese Ccostos, fuera de la temporal que fuera, y al cambiar
 * de finca se copiaban su temporal y su empresa: un código que en el maestro es de Apoyo (985 de
 * las 1.041 filas lo son) pasaba a Apoyo a una persona de Tu Alianza.
 *
 * Regla: entre las filas EXACTAS se prefiere la de la temporal del proceso; una sin temporal en
 * el maestro no la contradice. Si la única coincidencia es de la otra temporal no se usa (su
 * empresa, ciudad y clasificadores son de un cliente de la otra temporal) y la pantalla avisa.
 * Sin temporal conocida en el proceso, la primera exacta, como antes.
 */

export type CodigoTemporal = 'AL' | 'TA';

/** AL / TA desde cualquiera de las variantes ("Apoyo Laboral TS", "TU ALIANZA S.A.S", "TA"…). */
export function codigoTemporal(raw: unknown): CodigoTemporal | null {
  const s = String(raw ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
  if (!s) return null;
  if (s === 'AL' || /(^|[^A-Z])APOYO([^A-Z]|$)/.test(s)) return 'AL';
  if (s === 'TA' || /(^|[^A-Z])ALIANZA([^A-Z]|$)/.test(s)) return 'TA';
  return null;
}

export function nombreTemporal(c: CodigoTemporal): string {
  return c === 'AL' ? 'APOYO LABORAL' : 'TU ALIANZA';
}

export interface EleccionCentroCosto<T> {
  /** Fila con la que se autollena; `null` = no se toca nada. */
  fila: T | null;
  /** Hubo coincidencia exacta, pero solo de ESTA otra temporal: no se usó. */
  otraTemporal: CodigoTemporal | null;
}

/** Primer valor no vacío entre las claves (el maestro responde "tal cual el Excel" o en snake_case). */
function leer(fila: Record<string, any> | null | undefined, ...claves: string[]): string {
  for (const k of claves) {
    const v = fila?.[k];
    if (v != null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
}

export function temporalDeFila(fila: Record<string, any> | null | undefined): CodigoTemporal | null {
  return codigoTemporal(leer(fila, 'Temporal', 'temporal'));
}

export function elegirFilaCentroCosto<T extends Record<string, any>>(
  filas: readonly T[] | null | undefined, ccostos: unknown, temporalProceso: unknown,
): EleccionCentroCosto<T> {
  const norm = (v: unknown) => String(v ?? '').trim().toUpperCase();
  const cc = norm(ccostos);
  // Solo coincidencia exacta por Ccostos: la búsqueda del backend es un LIKE sobre finca,
  // subcentro y ciudad, y "la primera" metía otra finca (con "0" salía SAN MATEO).
  const exactas = (filas ?? []).filter(f => cc !== '' && norm(leer(f, 'Ccostos', 'ccostos')) === cc);
  if (!exactas.length) return { fila: null, otraTemporal: null };

  const delProceso = codigoTemporal(temporalProceso);
  if (!delProceso) return { fila: exactas[0], otraTemporal: null };

  const misma = exactas.find(f => temporalDeFila(f) === delProceso);
  if (misma) return { fila: misma, otraTemporal: null };
  const sinTemporal = exactas.find(f => temporalDeFila(f) == null);
  if (sinTemporal) return { fila: sinTemporal, otraTemporal: null };
  return { fila: null, otraTemporal: temporalDeFila(exactas[0]) };
}

/** Aviso corto bajo el Ccostos cuando solo existe en la otra temporal. */
export function avisoCcostosOtraTemporal(ccostos: unknown, otra: CodigoTemporal, delProceso: unknown): string {
  const propia = codigoTemporal(delProceso);
  return `El Ccostos ${String(ccostos ?? '').trim()} es de ${nombreTemporal(otra)} en el maestro: `
    + `el proceso sigue en ${propia ? nombreTemporal(propia) : 'su temporal'} y no se tomaron datos de ese centro.`;
}
