import { Routes } from '@angular/router';

import { ACCESO_PANTALLAS, conPermisoDe, conSesionParaValidar, sinEnviosEnVuelo } from './utiles/guardas';
import { conPestanas } from './utiles/rutas';

/**
 * Autorizaciones de tesorería (rutas nuevas): `/dashboard/tesoreria/autorizaciones/…`
 *
 *   bono-mercado                  Bono de mercado › Autorizar
 *   bono-mercado/ejecucion        Bono de mercado › Ejecución de bonos
 *   prestamo-calamidad            Préstamo en efectivo / calamidad › Autorizar
 *   prestamo-calamidad/consulta   … › Consulta
 *   prestamo-calamidad/informe    … › Informe
 *   prestamo-calamidad/giros      … › Aprobación de giros
 *   prestamo-programado           Préstamo programado (Solicitar · Estudio · Base de quincena)
 *   validar                       Validar comprobante (solo lectura; sin entrada en el menú, D4)
 *   validar/:codigo               … con el número: lo que abre el QR de la libranza
 *
 * «Ejecución de bonos» y «Aprobación de giros» son PESTAÑAS de su pantalla, no entradas del menú: la
 * pestaña va en la URL, que sigue empezando por la de la pantalla (así el guard del menú le aplica
 * el permiso de esa pantalla). Las rutas sueltas de antes redirigen a su pestaña.
 *
 * Cada pantalla se registra aquí con `loadComponent`, y solo cuando ya funciona y pasó el build de
 * producción (cualquier sesión puede desplegar el front con lo que haya en disco). Las que autorizan
 * o ejecutan llevan `sinEnviosEnVuelo`: no se sale de ellas con un envío a medias. Todas llevan
 * `conPermisoDe`: por URL directa solo entra quien puede leer su módulo del menú (o el de la
 * pantalla vieja que reemplaza); ver `utiles/guardas.ts`.
 * Contrato: CONTRATO-TESORERIA.md §5.1.
 */
export const routes: Routes = [
  {
    matcher: conPestanas('bono-mercado', ['ejecucion']),
    canActivate: [conPermisoDe(ACCESO_PANTALLAS.bonoMercado, 'Bono de mercado')],
    canDeactivate: [sinEnviosEnVuelo],
    loadComponent: () => import('./bono-mercado/bono-mercado-pestanas').then(m => m.BonoMercadoPestanas),
  },
  {
    matcher: conPestanas('prestamo-calamidad', ['consulta', 'informe', 'giros']),
    canActivate: [conPermisoDe(ACCESO_PANTALLAS.calamidad, 'Bono calamidad')],
    canDeactivate: [sinEnviosEnVuelo],
    loadComponent: () => import('./prestamo-calamidad/prestamo-calamidad').then(m => m.PrestamoCalamidad),
  },
  {
    path: 'prestamo-programado',
    canActivate: [conPermisoDe(ACCESO_PANTALLAS.programado, 'Bono préstamo programado')],
    canDeactivate: [sinEnviosEnVuelo],
    loadComponent: () => import('./prestamo-programado/prestamo-programado').then(m => m.PrestamoProgramado),
  },
  {
    // Solo lee: no lleva `sinEnviosEnVuelo`. El QR de las libranzas nuevas trae `validar/<número>`; sin sesión,
    // `conSesionParaValidar` manda al login y el login vuelve aquí (L-T-D4c).
    path: 'validar',
    canActivate: [conSesionParaValidar, conPermisoDe(ACCESO_PANTALLAS.validar, 'Validar comprobante')],
    loadComponent: () => import('./validar-comprobante/validar-comprobante').then(m => m.ValidarComprobante),
  },
  {
    path: 'validar/:codigo',
    canActivate: [conSesionParaValidar, conPermisoDe(ACCESO_PANTALLAS.validar, 'Validar comprobante')],
    loadComponent: () => import('./validar-comprobante/validar-comprobante').then(m => m.ValidarComprobante),
  },

  // Enlaces guardados de cuando eran pantallas aparte.
  { path: 'ejecucion-bonos', redirectTo: 'bono-mercado/ejecucion', pathMatch: 'full' },
  { path: 'giros', redirectTo: 'prestamo-calamidad/giros', pathMatch: 'full' },
];
