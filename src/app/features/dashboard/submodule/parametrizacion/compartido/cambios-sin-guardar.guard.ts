import { CanDeactivateFn } from '@angular/router';
import { Observable } from 'rxjs';

/** Pantalla que puede tener cambios sin guardar y sabe preguntar antes de perderlos. */
export interface ConCambiosSinGuardar {
  /** true = se puede salir ya; un Observable si hay que preguntar (emite true para salir). */
  puedeSalir(): boolean | Observable<boolean>;
}

/**
 * Pregunta antes de salir de una pantalla con cambios sin guardar (CORRECTOR, 27-nov-2026).
 * En la pantalla vieja, la matriz de documentos, el catálogo de tipos y el modo estaban en la misma
 * pestaña, así que sus enlaces no hacían perder nada; ahora son nietos distintos y salir por
 * routerLink (o por el menú) descartaría la matriz sin aviso.
 */
export const cambiosSinGuardarGuard: CanDeactivateFn<ConCambiosSinGuardar> =
  componente => componente?.puedeSalir?.() ?? true;
