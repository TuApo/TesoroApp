/**
 * R4-T6 (reunión del 27-nov-2026): UN solo código de autorización y UN solo código de ejecución en toda la plataforma.
 *
 * Regla (la misma de `CodigoUnico` en ms-payroll, que ya responde así en historial, Excel, ejecución, libranza y
 * validar comprobante): **código de ejecución = código de autorización + «-EJ»** para toda fila con ejecución. Si lo
 * guardado ya empieza por la autorización completa y un guion (`-EJ`, `-EJ2`, `-R-EJ`) se respeta. El código que
 * guardó el programa de escritorio o la tienda aliada (`CAHVHI6YCY`, `EJE1QOCT26-0602`) es solo una referencia
 * interna: se puede buscar, pero no se muestra como otro código (si se muestra, rotulado «Ref. escritorio (interna)»).
 *
 * Toda pantalla, PDF, Excel o CSV de tesorería que muestre un código de ejecución lo pasa por aquí. Nunca se muestra
 * el id interno de la fila (p. ej. 10000612) como número de autorización.
 */

export const SUFIJO_EJECUCION = '-EJ';

/** Rótulo de la referencia interna cuando se muestra en un detalle. */
export const ROTULO_REFERENCIA_INTERNA = 'Ref. escritorio (interna)';

function limpio(s: string | null | undefined): string | null {
  const t = String(s ?? '').trim();
  return t ? t : null;
}

/**
 * El código de ejecución que se muestra: `null` si la fila no tiene ejecución; si no, la autorización + «-EJ» (o lo
 * guardado cuando ya empieza por la autorización completa).
 */
export function codigoEjecucion(autorizacion: string | null | undefined, ejecucionGuardada: string | null | undefined): string | null {
  const guardado = limpio(ejecucionGuardada);
  if (!guardado) return null;
  const aut = limpio(autorizacion);
  if (!aut) return guardado;
  if (guardado.startsWith(`${aut}-`)) return guardado;
  return aut + SUFIJO_EJECUCION;
}

/**
 * El código de ejecución esperado para una autorización que todavía no se ha ejecutado o cuya ejecución aún no se
 * conoce en pantalla (cartas, vistas previas): siempre la autorización + «-EJ».
 */
export function codigoEjecucionDe(autorizacion: string | null | undefined): string | null {
  const aut = limpio(autorizacion);
  return aut ? aut + SUFIJO_EJECUCION : null;
}

/** El código guardado cuando NO es el que se muestra (referencia interna); `null` si coincide o no hay ejecución. */
export function referenciaInterna(autorizacion: string | null | undefined, ejecucionGuardada: string | null | undefined): string | null {
  const guardado = limpio(ejecucionGuardada);
  if (!guardado) return null;
  return guardado === codigoEjecucion(autorizacion, guardado) ? null : guardado;
}

/** De un código de ejecución canónico (`MER-261124-0001-EJ`, `…-EJ2`), su autorización; `null` si no lo es. */
export function autorizacionDe(codigo: string | null | undefined): string | null {
  const c = limpio(codigo)?.toUpperCase();
  if (!c) return null;
  const m = /^(.+)-EJ(\d{0,2})$/.exec(c);
  return m ? m[1] : null;
}
