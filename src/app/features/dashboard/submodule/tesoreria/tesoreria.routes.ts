import { Routes } from '@angular/router';

/**
 * Tesorería reestructurada (noviembre de 2026): pantallas NUEVAS bajo `/dashboard/tesoreria/**`.
 *
 * Las pantallas de siempre (`/dashboard/treasury/**`, `authorizations/**`, `money-loan/**`,
 * `market/**`, `history/**`) siguen vivas en sus rutas: el escritorio todavía convive con la web
 * y el menú cambia al final, con una migración reversible.
 *
 * Este archivo solo reparte. Cada equipo registra sus pantallas en SU archivo de rutas, para que
 * dos personas no editen el mismo fichero:
 *   - autorizaciones/autorizaciones.routes.ts → bono de mercado, ejecución de bonos, calamidad, giros, programado
 *   - feria/feria.routes.ts                   → venta rápida y combos de feria
 *   - estructura.routes.ts                    → consulta (cargas masivas, retirados), historial, informes,
 *                                               condiciones de topes, personal activo
 *
 * El `path: ''` va el último a propósito: es el que recoge todo lo que no sea de los otros dos.
 */
export const routes: Routes = [
  { path: 'autorizaciones', loadChildren: () => import('./autorizaciones/autorizaciones.routes').then(m => m.routes) },
  { path: 'feria', loadChildren: () => import('./feria/feria.routes').then(m => m.routes) },
  { path: '', loadChildren: () => import('./estructura.routes').then(m => m.routes) },
];
