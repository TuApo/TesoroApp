/**
 * Quién entra al módulo Aspirante y cómo.
 *
 * Archivo LIVIANO a propósito (sin Angular, sin HTTP): lo importa `destinoTrasLogin`
 * (core/guards/acceso-contratacion.guard.ts), que va en el bundle principal. Nada de lo que
 * se agregue aquí debe arrastrar el resto del módulo.
 *
 * Quién VE el módulo no se decide aquí: lo decide el árbol de permisos (db_admin.modulo +
 * permisosLecturaGuard). Aquí solo se decide:
 *   · a dónde va una cuenta de aspirante al iniciar sesión, y
 *   · si la persona trabaja con SU ficha (modo «propio») o con la de un aspirante que elige
 *     (modo «personal»).
 */
import { obtenerUsuarioActual } from '../../../../core/utils/usuario-actual';

/** Raíz del módulo (coincide con la ruta del nodo en db_admin.modulo). */
export const RUTA_ASPIRANTE = '/dashboard/aspirante';

/**
 * Roles que NO son personal de la empresa. Espejo de
 * `AccesoNoPersonalFilter.ROLES_NO_PERSONAL` (api-gateway): si allá cambia, cambia aquí.
 */
export const ROLES_NO_PERSONAL: ReadonlySet<string> = new Set(['ASPIRANTE', 'SIN-ASIGNAR', 'OPERARIO']);

/** Mayúsculas, sin tildes y con espacios/guiones bajos como «-»: 'Sin asignar' → 'SIN-ASIGNAR'. */
export function normalizarRol(rol: unknown): string {
  return String(rol ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toUpperCase()
    .replace(/[\s_]+/g, '-');
}

function rolesNormalizados(roles: readonly unknown[]): string[] {
  return roles.map(normalizarRol).filter((r) => r.length > 0);
}

/**
 * True si alguno de los roles es de personal (cualquiera fuera de ASPIRANTE, SIN-ASIGNAR y
 * OPERARIO). Sin roles legibles → false: ante la duda, el modo con menos alcance.
 */
export function esPersonal(roles: readonly unknown[]): boolean {
  return rolesNormalizados(roles).some((r) => !ROLES_NO_PERSONAL.has(r));
}

/**
 * True si TODOS los roles efectivos son de no personal y entre ellos está ASPIRANTE: esa
 * cuenta entra directo al módulo Aspirante después del login.
 */
export function entraComoAspirante(roles: readonly unknown[]): boolean {
  const n = rolesNormalizados(roles);
  // SIN-ASIGNAR solo: autorregistros anteriores a ASPIRANTE (también ven el módulo, 12-nov-2026).
  // Un OPERARIO con SIN-ASIGNAR sigue yendo al dashboard.
  return n.length > 0 && n.every((r) => ROLES_NO_PERSONAL.has(r))
    && (n.includes('ASPIRANTE') || n.every((r) => r === 'SIN-ASIGNAR'));
}

/** Roles efectivos (principal + multi-rol V40) del usuario con sesión. */
export function rolesDelUsuarioActual(): string[] {
  return obtenerUsuarioActual().roles;
}
