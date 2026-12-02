import { ValidatorFn } from '@angular/forms';

/**
 * Vista de entrevista «solo primera parte» (20-nov-2026, pedido del usuario).
 *
 * La entrevista muestra y exige SOLO lo que la persona responde en la primera parte del formulario
 * de vacantes (Tu-Apo-Web, /formulario/formulario-vacantes-general, hasta el aviso «¡Felicitaciones!
 * Ya estás listo para tu entrevista»). Lo demás —vivienda, detalle de estudios y de experiencia,
 * datos de contacto y jefe de cada empresa, detalle de cada hijo, referencias, experiencia en flores,
 * proyección a 1 año, referido— ya no se pinta ni frena el «entrevistado».
 *
 * Sus controles SIGUEN en el formulario: se cargan de la ficha y se guardan igual, así que no se
 * pierde nada de lo que la persona llenó en la segunda parte. Para volver a la vista completa,
 * poner esta constante en `false`.
 */
export const SOLO_PRIMERA_PARTE = true;

/**
 * Validadores de un campo que en la vista «solo primera parte» no se pinta: oculto no puede
 * frenar la entrevista (ni por obligatorio ni por un valor viejo que no cumpla el formato).
 */
export function soloEnVistaCompleta(v: ValidatorFn | ValidatorFn[]): ValidatorFn[] {
  if (SOLO_PRIMERA_PARTE) return [];
  return Array.isArray(v) ? v : [v];
}
