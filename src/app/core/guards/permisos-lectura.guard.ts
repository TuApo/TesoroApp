import { inject } from '@angular/core';
import { CanActivateChildFn, Router } from '@angular/router';
import { PermissionsService } from '../services/permissions.service';
import { RUTA_ASPIRANTE } from '../utils/modo-aspirante';
import { aspiranteFueraDeSuFormulario, destinoSiNiegaAspirante } from './inicio-aspirante.guard';

/**
 * Bloquea la navegación directa a pantallas del dashboard cuyo módulo existe
 * en el árbol de permisos pero el usuario no tiene lectura (el menú ya no las
 * pinta, pero la URL escrita a mano seguía entrando). Las rutas que no están
 * modeladas en el árbol pasan siempre: el árbol es la fuente de autorización
 * de módulos, no un catálogo de todas las URLs de la app.
 *
 * Al negar, la persona vuelve al Inicio (`/dashboard`); el aspirante (18-nov-2026) vuelve a su
 * formulario, porque el Inicio no es para él (ver `destinoSiNiegaAspirante`, que también evita
 * el bucle de negarle su propio formulario con un árbol viejo).
 *
 * Para el aspirante, además, lo no modelado NO pasa: fuera de su formulario y de Cambiar
 * contraseña todo lo lleva a su formulario (ver `aspiranteFueraDeSuFormulario`).
 */
export const permisosLecturaGuard: CanActivateChildFn = (_route, state) => {
  if (aspiranteFueraDeSuFormulario(state.url)) return inject(Router).parseUrl(RUTA_ASPIRANTE);
  const permisos = inject(PermissionsService);
  if (permisos.canReadRoute(state.url)) return true;
  const aspirante = destinoSiNiegaAspirante(state.url);
  if (aspirante === true) return true;
  return inject(Router).parseUrl(aspirante ?? '/dashboard');
};
