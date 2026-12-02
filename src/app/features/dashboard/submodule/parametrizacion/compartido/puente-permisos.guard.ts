import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { PermissionsService } from '@/app/core/services/permissions.service';

/**
 * Guard PUENTE de Parametrización (CORRECTOR, 27-nov-2026). Cierra el hueco «fail-open» mientras el
 * árbol de permisos del usuario NO tenga el módulo nuevo (V189 sin aplicar, revertida, o sesión con el
 * árbol viejo en localStorage):
 *
 * - `permisosLecturaGuard` deja pasar las URLs que no están en el árbol. Sin V189,
 *   `/dashboard/parametrizacion/**` no está modelado y además las URLs viejas (manage-vacancy-parameterization,
 *   manage-parameterization, management-farms, manage-positions, medios-difusion) redirigen aquí, así
 *   que el guard ya no mira el permiso de sus módulos viejos.
 * - Este puente hereda ese permiso: si el árbol no trae `/dashboard/parametrizacion` legible, solo
 *   entra quien lea alguno de los módulos viejos de los que hereda el nieto (la MISMA tabla de
 *   orígenes de V189, `respaldo_v189_origen`).
 * - Con V189 aplicada (la raíz existe y es legible) no hace nada: decide `permisosLecturaGuard` con el
 *   nieto nuevo. Por eso no hay que retirarlo después: se apaga solo, y vuelve a actuar si se revierte.
 *
 * Si alguien no lee la raíz nueva, `permisosLecturaGuard` ya lo saca (la raíz es la unión de todos
 * los nietos), así que aquí basta mirar los orígenes. Sin árbol cargado niega (fail-closed): la
 * pantalla vieja también exigía un módulo del árbol.
 */
export const RUTA_RAIZ_PARAMETRIZACION = '/dashboard/parametrizacion';

/** Rutas de los módulos viejos (db_admin.modulo) de los que heredan los nietos (V189 §4). */
export const ORIGEN = {
  /** «Parametrizacion Vacantes» (a2bf36b0). */
  PV: '/dashboard/users/manage-vacancy-parameterization',
  /** «Centros de Costos» (3c44c5d8). */
  CC: '/dashboard/farms/management-farms',
  /** «Cargos» (7056e5ab). */
  CG: '/dashboard/positions/manage-positions',
  /** «Medios de difusion» (992b8ee6). */
  MD: '/dashboard/hiring/medios-difusion',
  /** «Parametrizacion» / metatablas (a19e49fd). */
  PA: '/dashboard/users/manage-parameterization',
  /** «Documentos parametrizables» (…dc01; V189 no lo retira). */
  DP: '/dashboard/plantillas-documentos',
} as const;

export function puenteParametrizacion(...origenes: string[]): CanActivateFn {
  return () => {
    const permisos = inject(PermissionsService);
    if (permisos.canReadExactRoute(RUTA_RAIZ_PARAMETRIZACION)) return true;
    if (origenes.some(o => permisos.canReadExactRoute(o))) return true;
    return inject(Router).parseUrl('/dashboard');
  };
}
