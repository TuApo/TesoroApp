import { CanDeactivateFn } from '@angular/router';

/** Lo implementa toda página de sección (y General si edita algo). */
export interface ConCambiosSinGuardar {
  tieneCambiosSinGuardar(): boolean;
  /**
   * Autoguardado (24-nov-2026): guarda YA lo pendiente antes de salir. true = no queda nada sin
   * guardar (se sale sin preguntar); false = falló (sin conexión, datos mal escritos…): se pregunta.
   */
  guardarAntesDeSalir?(): Promise<boolean>;
}

/** Pregunta antes de descartar cambios. Resuelve true si la persona acepta salir. */
export async function confirmarDescartarCambios(
  texto = 'Tiene cambios sin guardar en esta sección. Si sale ahora, se pierden.',
): Promise<boolean> {
  try {
    const { default: Swal } = await import('sweetalert2');
    const r = await Swal.fire({
      icon: 'warning',
      title: '¿Salir sin guardar?',
      text: texto,
      showCancelButton: true,
      confirmButtonText: 'Salir sin guardar',
      cancelButtonText: 'Seguir editando',
      reverseButtons: true,
      focusCancel: true,
    });
    return r.isConfirmed;
  } catch {
    return typeof window !== 'undefined' ? window.confirm(texto) : true;
  }
}

/** Texto del aviso cuando el autoguardado no pudo guardar lo último antes de salir. */
export const TEXTO_NO_SE_PUDO_GUARDAR =
  'No se pudo guardar lo último que escribió en esta sección (revise la conexión o los datos en rojo). Si sale ahora, se pierde.';

/**
 * canDeactivate de las páginas del módulo. Con autoguardado (24-nov-2026) primero intenta guardar lo
 * pendiente y sale sin preguntar si lo logra; solo pregunta si quedó algo sin guardar (guardado
 * pendiente que falló). Una página que no implementa ConCambiosSinGuardar sale sin preguntar.
 */
export const cambiosSinGuardarGuard: CanDeactivateFn<unknown> = async (componente) => {
  const c = componente as Partial<ConCambiosSinGuardar> | null;
  if (!c || typeof c.tieneCambiosSinGuardar !== 'function' || !c.tieneCambiosSinGuardar()) return true;
  if (typeof c.guardarAntesDeSalir === 'function') {
    if (await c.guardarAntesDeSalir()) return true;
    return confirmarDescartarCambios(TEXTO_NO_SE_PUDO_GUARDAR);
  }
  return confirmarDescartarCambios();
};
