import { Routes } from '@angular/router';

/**
 * Superficie PÚBLICA del módulo de turnos: sin sesión, fuera del dashboard.
 *
 *   /pantalla/:codigo        el televisor de la sala (navegador en modo quiosco)
 *   /t/:codigo               tomar turno desde el QR pegado en la pared
 *   /t/seguimiento/:turnoId  seguir el turno desde el celular
 *
 * `seguimiento` va antes de `:codigo` a propósito, o la ruta paramétrica se lo traga.
 */
export const routesPantalla: Routes = [
  // Sin código: el televisor recién llegado muestra su código de emparejamiento (o usa el ya asignado).
  { path: '', pathMatch: 'full', loadComponent: () => import('./pantalla-sala/pantalla-sala').then(m => m.PantallaSala) },
  { path: ':codigo', loadComponent: () => import('./pantalla-sala/pantalla-sala').then(m => m.PantallaSala) },
];

/** /kiosco/:codigo — sacar turno en la pantalla táctil de la oficina. */
export const routesKiosco: Routes = [
  { path: ':codigo', loadComponent: () => import('./kiosco/kiosco').then(m => m.KioscoPublico) },
];

/** /agendar/:codigo — pedir cita sin sesión (aspirantes y empleados). */
export const routesAgenda: Routes = [
  { path: ':codigo', loadComponent: () => import('./agendar/agendar').then(m => m.AgendarCita) },
  { path: '', loadComponent: () => import('./agendar/agendar').then(m => m.AgendarCita) },
];

export const routesTurno: Routes = [
  { path: 'seguimiento/:turnoId', loadComponent: () => import('./seguimiento/seguimiento').then(m => m.SeguimientoTurno) },
  { path: ':codigo', loadComponent: () => import('./tomar-turno/tomar-turno').then(m => m.TomarTurno) },
  { path: '', loadComponent: () => import('./tomar-turno/tomar-turno').then(m => m.TomarTurno) },
];
