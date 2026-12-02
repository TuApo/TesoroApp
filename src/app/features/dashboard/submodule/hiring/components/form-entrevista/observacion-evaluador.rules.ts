/**
 * La observación del evaluador: el veredicto de la entrevista.
 *
 * Son TRES estados excluyentes y cada uno tiene su consecuencia:
 *
 *  · `APLICA`     — sigue el proceso. No pide motivo.
 *  · `NO_APLICA`  — no se puede contratar; hay que decir POR QUÉ, con detalle
 *                   (mínimo {@link MIN_MOTIVO_NO_APLICA} caracteres) y bloquea a la persona.
 *  · `EN_ESPERA`  — sirve, pero no para las vacantes de ahora; hay que dejar
 *                   la observación que lo explique.
 *
 * Vive aparte del componente por lo de siempre en este módulo: la regla estaba
 * escrita DOS veces —en `applyAplicaObservacionRules`, que pone los validadores,
 * y en el validador del paso, que calcula el avance— y dos copias de una regla
 * se despegan a la primera corrección. Además así se puede probar sin levantar
 * la pantalla entera.
 *
 * Ojo con `EN_ESPERA`: el requisito dice "debe PERMITIR registrar una
 * observación". Aquí se exige, no solo se permite, y es a propósito: el estado
 * existe justamente para dejar dicho por qué se aparta a alguien que sí sirve, y
 * sin el texto la fila no le dice nada a quien la lea después.
 */

export type EstadoObservacion = 'APLICA' | 'NO_APLICA' | 'EN_ESPERA';

export const ESTADOS_OBSERVACION: ReadonlyArray<{ valor: EstadoObservacion; label: string }> = [
  { valor: 'APLICA', label: 'APLICA' },
  { valor: 'NO_APLICA', label: 'NO APLICA' },
  { valor: 'EN_ESPERA', label: 'EN ESPERA' },
];

/** Tope del texto. Es el mismo que valida el control y el que corta el textarea. */
export const MAX_MOTIVO = 300;

/**
 * Qué control lleva el motivo de cada estado, o `null` si ese estado no pide
 * ninguno. Es el reparto que usan LOS DOS sitios: quien pone los validadores y
 * quien mide el avance.
 */
export function campoMotivoDe(estado: unknown): 'motivoEspera' | 'motivoNoAplica' | null {
  switch (estado) {
    case 'EN_ESPERA': return 'motivoEspera';
    case 'NO_APLICA': return 'motivoNoAplica';
    default: return null;
  }
}

/** El control que NO corresponde al estado: se limpia para no dejar dos versiones. */
export function campoMotivoContrario(estado: unknown): 'motivoEspera' | 'motivoNoAplica' | null {
  const propio = campoMotivoDe(estado);
  if (propio === 'motivoEspera') return 'motivoNoAplica';
  if (propio === 'motivoNoAplica') return 'motivoEspera';
  return null;
}

// ── NO APLICA con trazabilidad (REQ-001, 28-nov-2026) ─────────────────────────
//
// CC 1000459291 quedó NO APLICA en oct-2025; el 28-nov una usuaria registró que no lo
// reciben en la finca La Primavera, otra lo pasó a APLICA, la observación se perdió y se
// pudo seguir hacia la contratación. Ahora ms-hr (`NoAplicaReglas`):
//  · exige un motivo detallado al poner NO APLICA (422 MOTIVO_NO_APLICA_REQUERIDO);
//  · bloquea a la persona —en cualquier oficina, sede o usuario— hasta que Gestión Humana
//    levante la restricción (409 CANDIDATO_BLOQUEADO_NO_APLICA);
//  · guarda cada cambio del concepto sin pisar el anterior.
// Reemplaza la justificación libre del 18-nov (cualquiera la escribía y seguía).

/** Mínimo del motivo del NO APLICA: el mismo que valida ms-hr. */
export const MIN_MOTIVO_NO_APLICA = 15;

/** Texto como lo cuenta ms-hr: sin espacios sobrantes. */
export function limpiarTexto(texto: unknown): string {
  return String(texto ?? '').replace(/\s+/g, ' ').trim();
}

/** ¿Alcanza el motivo del NO APLICA? */
export function motivoNoAplicaSuficiente(texto: unknown): boolean {
  const t = limpiarTexto(texto);
  return t.length >= MIN_MOTIVO_NO_APLICA && t.length <= MAX_MOTIVO;
}

/** Códigos y frases fijas de ms-hr (`by-document-upsert` reescribe los 4xx y se pierde el código). */
export const CODIGO_BLOQUEO_NO_APLICA = 'CANDIDATO_BLOQUEADO_NO_APLICA';
export const CODIGO_MOTIVO_NO_APLICA = 'MOTIVO_NO_APLICA_REQUERIDO';
const FRASE_BLOQUEO = 'Candidato bloqueado por NO APLICA';
const FRASE_MOTIVO = 'El motivo del NO APLICA es obligatorio';

/** ¿Es un rechazo del NO APLICA de ms-hr? 'BLOQUEO' (409), 'MOTIVO' (422) o null. */
export function esRechazoNoAplica(err: any): 'BLOQUEO' | 'MOTIVO' | null {
  const cuerpo = err?.error;
  const texto = String(cuerpo?.error ?? cuerpo?.message ?? cuerpo?.detail ?? '');
  if (cuerpo?.codigo === CODIGO_BLOQUEO_NO_APLICA || (err?.status === 409 && texto.includes(FRASE_BLOQUEO))) return 'BLOQUEO';
  if (cuerpo?.codigo === CODIGO_MOTIVO_NO_APLICA || (err?.status === 422 && texto.includes(FRASE_MOTIVO))) return 'MOTIVO';
  return null;
}

/** El mensaje que manda ms-hr en el rechazo (para mostrarlo tal cual). */
export function mensajeDelRechazo(err: any): string {
  const cuerpo = err?.error;
  return String(cuerpo?.detail ?? cuerpo?.error ?? cuerpo?.message ?? '');
}

/**
 * ¿Pasar a `nuevo` lo frena el bloqueo? Solo al PONER APLICA sobre un proceso que no lo
 * tenía guardado (reenviar el mismo APLICA no cuenta: lo mismo decide ms-hr).
 */
export function pasaAAplica(nuevo: unknown, guardado: unknown): boolean {
  return nuevo === 'APLICA' && String(guardado ?? '').trim().toUpperCase() !== 'APLICA';
}

/**
 * ¿La observación está completa?
 *
 * Sin estado elegido NO está completa: es obligatorio, y darla por buena vacía
 * dejaría pasar entrevistas sin veredicto.
 */
export function observacionCompleta(
  estado: unknown,
  motivos: { motivoEspera?: unknown; motivoNoAplica?: unknown },
): boolean {
  if (estado !== 'APLICA' && estado !== 'NO_APLICA' && estado !== 'EN_ESPERA') return false;
  const campo = campoMotivoDe(estado);
  if (!campo) return true;
  // NO APLICA: motivo detallado (REQ-001); EN ESPERA: basta con que diga algo.
  if (campo === 'motivoNoAplica') return motivoNoAplicaSuficiente(motivos[campo]);
  const texto = String(motivos[campo] ?? '').trim();
  return texto.length > 0 && texto.length <= MAX_MOTIVO;
}
