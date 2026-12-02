import { Routes } from '@angular/router';

/**
 * Realidad Virtual (ms-vr, `/api/v1/vr`): control de los visores Meta Quest de «Flor VR»
 * desde la tablet. Contrato: `microservices/docs/realidad-virtual/CONTRATO-VR.md` (§10).
 *
 * <p>Nodos de `db_admin.modulo` esperados (`permisosLecturaGuard` toma el nodo más largo que
 * coincida, así que las rutas con parámetro cuelgan del padre):
 * <ul>
 *   <li>`/dashboard/realidad-virtual` — «Realidad Virtual» (padre, Sala de visores)</li>
 *   <li>`/dashboard/realidad-virtual/historial` — Historial</li>
 *   <li>`/dashboard/realidad-virtual/minijuegos` — Minijuegos</li>
 *   <li>`/dashboard/realidad-virtual/emparejar` — Visores (emparejar/revocar, VR_ADMIN)</li>
 * </ul>
 * `nueva-sesion/:visorId` y `sesiones/:id[/resultado]` se resuelven en el padre.
 *
 * <p>Modo simulado sin backend: `?vr_mock=1` (se recuerda en la pestaña; `?vr_mock=0` lo apaga).
 */
export const routes: Routes = [
  { path: '', loadComponent: () => import('./pages/sala/sala').then(m => m.VrSala) },
  { path: 'sala', redirectTo: '', pathMatch: 'full' },
  { path: 'emparejar', loadComponent: () => import('./pages/emparejar/emparejar').then(m => m.VrEmparejar) },
  { path: 'nueva-sesion/:visorId', loadComponent: () => import('./pages/nueva-sesion/nueva-sesion').then(m => m.VrNuevaSesion) },
  { path: 'sesiones/:id', loadComponent: () => import('./pages/sesion-vivo/sesion-vivo').then(m => m.VrSesionVivo) },
  { path: 'sesiones/:id/resultado', loadComponent: () => import('./pages/resultado/resultado').then(m => m.VrResultado) },
  { path: 'historial', loadComponent: () => import('./pages/historial/historial').then(m => m.VrHistorial) },
  { path: 'minijuegos', loadComponent: () => import('./pages/minijuegos/minijuegos').then(m => m.VrMinijuegos) },
];
