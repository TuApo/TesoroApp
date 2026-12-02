/**
 * Aviso de SEMANAS COTIZADAS (novedad de la oficina, 2026-11-11): "si la persona es mayor de 40
 * años, la Entrevista debe avisar que se necesita saber la cantidad de semanas cotizadas en caso
 * de desconocerse".
 *
 * El número es el de Selección › Antecedentes › «Cantidad de semanas cotizadas» (antecedente
 * SEMANAS_COTIZADAS del proceso): ningún robot lo consulta, se digita. Es lo que imprime la ficha
 * técnica de APOYO en «N° de Semanas Cotizadas».
 *
 * Lógica pura, sin Angular.
 *  - Edad: desde `fecha_nacimiento` del candidato. 40 cumplidos cuentan ("mayor de 40" como en
 *    "mayor de 18"). Sin fecha de nacimiento utilizable no hay aviso: no se puede saber.
 *  - "Desconocida": el proceso de los antecedentes (el mismo en el que Selección la guarda, ver
 *    procesoDeAntecedentes) no tiene SEMANAS_COTIZADAS o la tiene vacía. 0 es un dato (nunca ha
 *    cotizado), no un vacío.
 *  - Si otro proceso de la persona sí la tiene, se dice como referencia; no cuenta como dato del
 *    proceso actual (las semanas crecen con el tiempo y la ficha lee el proceso actual).
 */
import { calcularEdad } from '../../../disabilities/utils/fechas';
import { procesoDeAntecedentes } from './contrato.rules';

/** Desde esta edad (cumplida) se pide conocer las semanas cotizadas. */
export const EDAD_AVISO_SEMANAS = 40;

const ANTECEDENTE_SEMANAS = 'SEMANAS_COTIZADAS';

export interface AvisoSemanasCotizadas {
  edad: number;
  /** Semanas registradas en un proceso ANTERIOR de la persona (referencia); null si no hay. */
  semanasAnteriores: string | null;
}

/** Semanas del proceso tal cual se guardaron ('' si no están). */
export function semanasDelProceso(proceso: any): string {
  const lista: any[] = Array.isArray(proceso?.antecedentes) ? proceso.antecedentes : [];
  const fila = lista.find(a => String(a?.nombre ?? '').trim().toUpperCase() === ANTECEDENTE_SEMANAS);
  const v = fila?.observacion;
  return v == null ? '' : String(v).trim();
}

/**
 * Aviso para la persona abierta, o null si no aplica (menor de 40, sin fecha de nacimiento,
 * o ya tiene las semanas en el proceso actual).
 */
export function avisoSemanasCotizadas(candidato: any, hoy?: Date): AvisoSemanasCotizadas | null {
  if (!candidato) return null;
  const edad = calcularEdad(candidato?.fecha_nacimiento ?? candidato?.candidato?.fecha_nacimiento, hoy);
  if (edad == null || edad < EDAD_AVISO_SEMANAS) return null;

  const actual = procesoDeAntecedentes(candidato);
  if (semanasDelProceso(actual)) return null;

  const entrevistas: any[] = Array.isArray(candidato?.entrevistas) ? candidato.entrevistas : [];
  const anterior = entrevistas
    .map(e => e?.proceso)
    .filter(p => p && String(p.id) !== String(actual?.id))
    .map(semanasDelProceso)
    .find(s => !!s) ?? null;

  return { edad, semanasAnteriores: anterior };
}

const escaparHtml = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Cuerpo del MODAL del aviso (2026-11-12: era un banner y la oficina lo pidió como modal).
 * HTML simple para AvisoDialogComponent; el nombre y las semanas se escapan porque son datos.
 * `cola` es la línea de «Hay N avisos más…» ('' si no hay más).
 */
export function htmlAvisoSemanas(nombre: string, aviso: AvisoSemanasCotizadas, cola = ''): string {
  const quien = escaparHtml(nombre.trim() || 'La persona');
  let html = `<strong>${quien}</strong> tiene <strong>${aviso.edad} años</strong> y no se sabe cuántas `
    + 'semanas ha cotizado a pensión.<br><br>'
    + 'Pregúnteselo (o consúltelo) y escríbalo en <em>Antecedentes › Cantidad de semanas cotizadas</em>: '
    + 'ese número sale en la ficha técnica (N° de Semanas Cotizadas).';
  if (aviso.semanasAnteriores) {
    html += `<br><br>En un proceso anterior se registraron <strong>${escaparHtml(aviso.semanasAnteriores)}</strong> semanas.`;
  }
  if (cola) html += `<br><br><small><em>${escaparHtml(cola)}</em></small>`;
  return html;
}
