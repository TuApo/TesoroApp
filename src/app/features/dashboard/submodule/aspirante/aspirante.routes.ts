import { Routes } from '@angular/router';

import { AspiranteShellComponent } from './components/shell/aspirante-shell.component';
import { cambiosSinGuardarGuard } from './guards/cambios-sin-guardar.guard';
import { SLUGS_SECCION, SLUGS_VIEJOS } from './models/ficha.model';

/**
 * Módulo «Formulario contratación» (antes Aspirante): llenar o terminar de llenar la ficha de
 * inscripción, sobre el formulario GENERAL v2. Una vista General y una vista por paso del v2
 * (ver secciones/secciones.registry.ts).
 *
 * El acceso lo da el árbol de permisos (db_admin.modulo, ruta /dashboard/aspirante y sus
 * hijas): `permisosLecturaGuard` del dashboard ya corre para estas rutas. No hay guards de
 * rol aquí. Quién trabaja con su ficha y quién elige un aspirante lo decide AspiranteStore.
 *
 * El parámetro ?candidato= (modo personal) viaja en los enlaces del shell; los redirects lo
 * conservan. Los slugs viejos (registro de 5 pasos y las seis vistas agrupadas hasta el 17-nov)
 * redirigen a la vista nueva que tiene esas preguntas (SLUGS_VIEJOS).
 */
const redireccionesViejas: Routes = Object.entries(SLUGS_VIEJOS)
  .filter(([viejo, nuevo]) => viejo !== nuevo)
  .map(([viejo, nuevo]) => ({ path: viejo, redirectTo: nuevo, pathMatch: 'full' as const }));

export const routes: Routes = [
  {
    path: '',
    component: AspiranteShellComponent,
    children: [
      { path: '', redirectTo: 'general', pathMatch: 'full' },
      {
        path: 'general',
        loadComponent: () => import('./pages/general/general.page').then((m) => m.GeneralPage),
      },
      // Una ruta por paso del formulario v2 (17-nov-2026), todas con la misma página.
      ...SLUGS_SECCION.map((slug) => ({
        path: slug,
        canDeactivate: [cambiosSinGuardarGuard],
        data: { slug },
        loadComponent: () => import('./pages/paso/paso.page').then((m) => m.PasoPage),
      })),
      ...redireccionesViejas,
      { path: '**', redirectTo: 'general' },
    ],
  },
];
