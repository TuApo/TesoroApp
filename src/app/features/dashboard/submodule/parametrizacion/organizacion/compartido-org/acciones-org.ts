import { AyudanteParametrizacion } from '../../compartido/ayudante-parametrizacion';

/**
 * Acciones comunes de los nietos de Organización. El «plumbing» (abrirDialogo / ok / error / aviso /
 * dialog) es el ÚNICO de Parametrización: `compartido/ayudante-parametrizacion.ts` (CORRECTOR,
 * 27-nov-2026). Se conserva esta fábrica para no tocar a los cuatro nietos que la usan.
 *
 * Se debe llamar dentro de un contexto de inyección (inicializador de campo).
 */
export function crearAccionesOrg(): AyudanteParametrizacion {
  return new AyudanteParametrizacion();
}

export type AccionesOrg = AyudanteParametrizacion;
