/**
 * «Que completen toda la información» (pedido del 24-nov-2026): en modo aspirante no se avanza a
 * una sección mientras la anterior tenga preguntas sin responder.
 *
 * Bloquean solo las PREGUNTAS que la persona puede contestar en la vista: las que cuenta
 * InscripcionCampos (`pregunta`), visibles, sin respuesta. NO bloquean:
 *   · los adjuntos (foto, documento): esta versión no los sube; se cargan en la oficina o desde el
 *     formulario de inscripción. Bloquear por ellos dejaría a la persona atascada para siempre;
 *   · lo de solo lectura (correo, documento): no se puede contestar aquí.
 * El personal (no modo aspirante) nunca queda bloqueado: solo ve lo que falta en rojo.
 */
import { FormularioInscripcion, FichaAspirante } from '../models/ficha.model';
import { Faltante, SeccionAspirante } from '../models/seccion.model';

/** Faltantes de una sección que impiden seguir (sin adjuntos ni campos de solo lectura). */
export function faltantesQueBloquean(seccion: SeccionAspirante, faltantes: readonly Faltante[]): Faltante[] {
  return faltantes.filter((f) => {
    if (f.clave.startsWith('adjunto:')) return false;
    const campo = seccion.campos.find((c) => c.clave === f.clave);
    return campo?.tipo !== 'solo-lectura';
  });
}

/**
 * Índice (en `secciones`) de la primera sección con preguntas sin responder, según la ficha
 * (guardada, con lo enviado a revisión encima). -1 si todas están completas.
 */
export function indicePrimeraIncompleta(
  secciones: readonly SeccionAspirante[],
  ficha: FichaAspirante | null,
  formulario: FormularioInscripcion | null,
): number {
  return secciones.findIndex((s) => faltantesQueBloquean(s, s.completitud(ficha, null, formulario).faltantes).length > 0);
}

/**
 * Se puede abrir la sección de índice `indice` (General = -1 siempre): hacia atrás siempre; hacia
 * adelante, hasta la primera incompleta inclusive.
 */
export function seccionAlcanzable(indice: number, primeraIncompleta: number): boolean {
  return indice < 0 || primeraIncompleta < 0 || indice <= primeraIncompleta;
}
