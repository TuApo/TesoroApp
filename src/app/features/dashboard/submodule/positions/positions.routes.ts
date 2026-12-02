import { Routes } from '@angular/router';

// 27-nov-2026: el maestro de cargos vive embebido en Parametrización › Cargos › Catálogo
// (ManagePositionsComponent en la pestaña «Maestro de cargos»). La URL vieja redirige para que el guard
// decida con el permiso del nieto nuevo (V189 retira el módulo viejo del menú).
export const routes: Routes = [
  { path: '', redirectTo: '/dashboard/parametrizacion/cargos/catalogo', pathMatch: 'full' },
  { path: 'manage-positions', redirectTo: '/dashboard/parametrizacion/cargos/catalogo', pathMatch: 'full' }
];
