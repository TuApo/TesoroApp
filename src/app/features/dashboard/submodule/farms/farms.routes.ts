import { Routes } from '@angular/router';

// 27-nov-2026: el maestro de Centros de Costos vive embebido en Parametrización › Organización › Centros
// (FarmsComponent dentro de «Datos del centro › Maestro»). La URL vieja redirige para que el guard decida
// con el permiso del nieto nuevo (V189 retira el módulo viejo del menú). Las dos entradas van en
// absoluto: Angular no encadena una redirección relativa con una absoluta (la navegación se queda en la URL).
export const routes: Routes = [
  { path: '', redirectTo: '/dashboard/parametrizacion/organizacion/centros', pathMatch: 'full' },
  { path: 'management-farms', redirectTo: '/dashboard/parametrizacion/organizacion/centros', pathMatch: 'full' }
];
