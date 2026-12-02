/**
 * Modo aspirante (18-nov-2026): una cuenta de aspirante solo trabaja con SU formulario de
 * contratación. Cuando este modo está activo la app NO pinta el marco de empleado (menú, Inicio,
 * barra de herramientas, asistente IA, chat, tutor, celebración) y todo lo que antes caía en el
 * Inicio (/dashboard) lleva a RUTA_ASPIRANTE.
 *
 * CONTRATO COMPARTIDO entre las piezas del cambio (guardas, login, marco del dashboard y módulo
 * Aspirante). Archivo LIVIANO a propósito (sin Angular ni HTTP): lo importan guardas que van en
 * el bundle principal.
 *
 *   · `esModoAspirante()`   → ¿la sesión actual es de un aspirante? Se evalúa EN CADA LLAMADA
 *                             (el usuario cambia al iniciar o cerrar sesión): no guardarlo en
 *                             una constante de módulo.
 *   · `ATRIBUTO_MODO_ASPIRANTE` → el marco del dashboard pone `<html data-modo-aspirante="1">`
 *                             mientras el modo está activo (y lo quita al salir). El CSS global
 *                             y el del módulo pueden colgarse de `html[data-modo-aspirante]`.
 *   · `RUTA_ASPIRANTE`      → destino único del aspirante (raíz del módulo).
 *
 * Quién está en este modo: TODOS sus roles son ASPIRANTE o SIN-ASIGNAR (y `entraComoAspirante`
 * lo admite: hay ASPIRANTE, o solo SIN-ASIGNAR). Una cuenta con OPERARIO (aunque también tenga
 * ASPIRANTE) o con cualquier rol de personal NUNCA entra en este modo.
 */
import {
  RUTA_ASPIRANTE,
  entraComoAspirante,
  normalizarRol,
  rolesDelUsuarioActual,
} from '../../features/dashboard/submodule/aspirante/aspirante-acceso';

export { RUTA_ASPIRANTE };

/** Nombre del dataset en <html>: `document.documentElement.dataset[ATRIBUTO_MODO_ASPIRANTE] = '1'`. */
export const ATRIBUTO_MODO_ASPIRANTE = 'modoAspirante';

/** Selector CSS equivalente al atributo anterior. */
export const SELECTOR_MODO_ASPIRANTE = 'html[data-modo-aspirante]';

/** Únicos roles con los que una cuenta queda en modo aspirante. */
const ROLES_SOLO_ASPIRANTE: ReadonlySet<string> = new Set(['ASPIRANTE', 'SIN-ASIGNAR']);

/**
 * true si la sesión actual es de un aspirante. Sin sesión, sin storage (SSR) o ante cualquier
 * error → false: ante la duda se pinta la app normal y la autorización real sigue en el gateway.
 *
 * Más estricto que `entraComoAspirante` (que sigue decidiendo solo a dónde va tras el login): con
 * OPERARIO al lado no hay modo aspirante. El gateway le conserva todo lo de OPERARIO a esa cuenta
 * (una regla con rol casa con CUALQUIER rol del token), así que quitarle aquí el marco, la precarga
 * y la actividad la dejaría como aspirante en pantalla siendo OPERARIO en el backend.
 */
export function esModoAspirante(): boolean {
  try {
    const roles = rolesDelUsuarioActual();
    return entraComoAspirante(roles)
      && roles.map(normalizarRol).filter((r) => r.length > 0).every((r) => ROLES_SOLO_ASPIRANTE.has(r));
  } catch {
    return false;
  }
}
