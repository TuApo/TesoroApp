import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { RUTA_ASPIRANTE, esModoAspirante } from '../utils/modo-aspirante';
import { RUTA_CAMBIO_PASSWORD } from './cambio-password.guard';

/**
 * Modo aspirante (18-nov-2026): el Inicio (`/dashboard` exacto) no es para el aspirante.
 *
 * Ahí se pinta el Panel de Control de empleado (en ceros para él) y, hasta este cambio, las
 * tarjetas Robots / Reportes / Contratación. El login ya lo manda a su formulario, pero el
 * botón Inicio, el logo, el comodín `**` del dashboard (redirige a '') y cualquier enlace viejo
 * caen en `/dashboard`: esta guarda los lleva a RUTA_ASPIRANTE. Personal y OPERARIO pasan.
 *
 * Va en `canActivate` de la ruta hija '' y NO en `canMatch`: con `canMatch` la URL seguiría
 * buscando ruta, caería en el comodín de formularios dinámicos (que pregunta al backend) y su
 * `redirectTo: ''` volvería aquí. Con `canActivate` tampoco se descarga el chunk del Inicio
 * (`loadComponent` corre después de las guardas).
 */
export const inicioAspiranteGuard: CanActivateFn = () =>
  esModoAspirante() ? inject(Router).parseUrl(RUTA_ASPIRANTE) : true;

/**
 * True si la URL es el módulo Aspirante o una de sus pantallas. Ignora query y fragmento
 * (`?candidato=` del modo personal) y la barra final; no confunde `/dashboard/aspirantes`.
 */
export function estaBajoRutaAspirante(url: string): boolean {
  return estaBajo(url, RUTA_ASPIRANTE);
}

/** `raiz` o algo debajo de ella, sin query, fragmento ni barra final. */
function estaBajo(url: string, raiz: string): boolean {
  const ruta = String(url ?? '').split('?')[0].split('#')[0].replace(/\/+$/, '');
  return ruta === raiz || ruta.startsWith(raiz + '/');
}

/**
 * Modo aspirante: true si la URL está fuera de lo único que el aspirante usa en el dashboard, su
 * formulario (RUTA_ASPIRANTE) y Cambiar contraseña. Se decide SIN el árbol de permisos: el árbol
 * deja pasar las rutas que no modela (para el personal no es un catálogo de URLs), y así un
 * aspirante que escribía /dashboard/hiring terminaba en la pantalla de Ausentismos con sus botones
 * (sin datos: el gateway le responde 403, pero no es su pantalla). Fuera del modo aspirante → false.
 */
export function aspiranteFueraDeSuFormulario(url: string): boolean {
  return esModoAspirante() && !estaBajo(url, RUTA_ASPIRANTE) && !estaBajo(url, RUTA_CAMBIO_PASSWORD);
}

/**
 * Qué hacer con un ASPIRANTE cuando una guarda le niega `urlNegada`. Lo usan
 * `permisosLecturaGuard` y `accesoContratacionGuard`, que a cualquier otra persona la devuelven
 * al Inicio (`/dashboard`):
 *   · null            → no es modo aspirante: la guarda sigue con su destino de siempre.
 *   · RUTA_ASPIRANTE  → a su formulario. Al Inicio no: esta misma guarda lo rebotaría allí.
 *   · true            → lo negado YA es su formulario. Pasa cuando el árbol de permisos guardado
 *                       en el equipo es viejo (`user.permisos_tree` del login, y en modo aspirante
 *                       no se pinta el navbar que lo refresca): redirigirlo a RUTA_ASPIRANTE sería
 *                       negarlo otra vez, en bucle, y mandarlo a otra parte lo dejaría sin destino.
 *                       Se le deja entrar: el árbol solo decide qué se PINTA; los datos de la ficha
 *                       los protege el backend con el JWT (el gateway en ENFORCE solo abre a un no
 *                       personal `mi-ficha`, cuya identidad sale del token, y `/fichas` de otros
 *                       exige rol de personal en ms-hr).
 */
export function destinoSiNiegaAspirante(urlNegada: string): true | string | null {
  if (!esModoAspirante()) return null;
  return estaBajoRutaAspirante(urlNegada) ? true : RUTA_ASPIRANTE;
}
