import { sinTildes } from './sin-tildes.helper';

/**
 * Fondo de cesantías (AFC) del contrato — requerimiento 6 de la ficha técnica (2026-10-22).
 *
 * La columna `cesantias` del contrato la llenaba solo el cruce del Excel ("PROTECCIÓN",
 * "PORVENIR"… y alguna errata como "PORTECCION"); en Contratación no había casilla.
 * Ahora es una lista cerrada y, si el contrato no la tiene, arranca en PROTECCIÓN (pedido
 * 2026-11-11: "por defecto debe ser Protección"). Hasta ese día se copiaba la AFP de Selección.
 */
export const FONDOS_CESANTIAS = ['PORVENIR', 'PROTECCIÓN', 'COLFONDOS', 'SKANDIA', 'FONDO NACIONAL DEL AHORRO'] as const;

/** Palabras con las que se reconoce cada fondo en lo ya guardado (sin tildes, mayúsculas). */
const RECONOCER: ReadonlyArray<readonly [string, string]> = [
  ['PORVENIR', 'PORVENIR'],
  ['PROTEC', 'PROTECCIÓN'],
  ['PORTEC', 'PROTECCIÓN'],
  ['COLFONDOS', 'COLFONDOS'],
  ['SKANDIA', 'SKANDIA'],
  ['OLD MUTUAL', 'SKANDIA'],
  ['FONDO NACIONAL', 'FONDO NACIONAL DEL AHORRO'],
  ['FNA', 'FONDO NACIONAL DEL AHORRO'],
];

/**
 * El nombre del catálogo para un valor guardado; un texto que no es ningún fondo conocido
 * se devuelve tal cual (la casilla lo muestra como opción extra y no se pierde). Vacío = null.
 */
export function fondoCesantias(valor: unknown): string | null {
  const t = String(valor ?? '').trim();
  if (!t) return null;
  const clave = sinTildes(t).toUpperCase();
  const hit = RECONOCER.find(([palabra]) => clave.includes(palabra));
  return hit ? hit[1] : t;
}

/** Fondo con el que arranca la casilla cuando el contrato no tiene ninguno guardado. */
export const FONDO_CESANTIAS_POR_DEFECTO = 'PROTECCIÓN';

/** Valor inicial de la casilla: lo guardado (con el nombre del catálogo) o PROTECCIÓN. */
export function fondoCesantiasInicial(guardado: unknown): string {
  return fondoCesantias(guardado) ?? FONDO_CESANTIAS_POR_DEFECTO;
}

/** Opciones de la casilla: el catálogo y, si lo guardado no está en él, lo guardado. */
export function opcionesFondoCesantias(actual: unknown): string[] {
  const base: string[] = [...FONDOS_CESANTIAS];
  const t = String(actual ?? '').trim();
  return t && !base.includes(t) ? [...base, t] : base;
}
