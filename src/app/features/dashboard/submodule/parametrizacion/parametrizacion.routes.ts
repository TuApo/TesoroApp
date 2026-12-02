import { Routes } from '@angular/router';
import { cambiosSinGuardarGuard } from './compartido/cambios-sin-guardar.guard';
import { ORIGEN, puenteParametrizacion } from './compartido/puente-permisos.guard';

/**
 * Módulo «Parametrización» (/dashboard/parametrizacion/**). Árbol fijo: _coordinacion/CONTRATO.md §2.
 * Cada nieto es una pantalla con lazy loadComponent. Los grupos (organizacion, cargos, vacantes,
 * documentos, valores-legales, catalogos) a secas redirigen a su primer nieto, por si el menú
 * (db_admin.modulo, V189) los pinta con ruta propia.
 *
 * Cada nieto lleva el guard PUENTE (`compartido/puente-permisos.guard.ts`): mientras el árbol del
 * usuario no tenga la raíz nueva (V189 sin aplicar o revertida), hereda el permiso de los módulos
 * viejos de los que viene (misma tabla de orígenes que V189). Con V189 aplicada no hace nada.
 */
export const routes: Routes = [
  { path: '', redirectTo: 'vacantes/resumen', pathMatch: 'full' },
  { path: 'organizacion', redirectTo: 'organizacion/temporales', pathMatch: 'full' },
  { path: 'cargos', redirectTo: 'cargos/catalogo', pathMatch: 'full' },
  { path: 'vacantes', redirectTo: 'vacantes/resumen', pathMatch: 'full' },
  { path: 'documentos', redirectTo: 'documentos/tipos', pathMatch: 'full' },
  { path: 'valores-legales', redirectTo: 'valores-legales/salario-minimo', pathMatch: 'full' },
  { path: 'catalogos', redirectTo: 'catalogos/generales', pathMatch: 'full' },

  { path: 'organizacion/temporales', loadComponent: () => import('./organizacion/temporales/temporales.component').then(m => m.TemporalesComponent), canActivate: [puenteParametrizacion(ORIGEN.PV)] },
  { path: 'organizacion/empresas', loadComponent: () => import('./organizacion/empresas/empresas.component').then(m => m.EmpresasComponent), canActivate: [puenteParametrizacion(ORIGEN.PV)] },
  { path: 'organizacion/centros', loadComponent: () => import('./organizacion/centros/centros.component').then(m => m.CentrosComponent), canActivate: [puenteParametrizacion(ORIGEN.PV, ORIGEN.CC)] },
  { path: 'organizacion/oficinas', loadComponent: () => import('./organizacion/oficinas/oficinas.component').then(m => m.OficinasComponent), canActivate: [puenteParametrizacion(ORIGEN.PV, ORIGEN.MD)] },
  { path: 'cargos/catalogo', loadComponent: () => import('./cargos/cargos-catalogo.component').then(m => m.CargosCatalogoComponent), canActivate: [puenteParametrizacion(ORIGEN.PV, ORIGEN.CG)] },
  { path: 'vacantes/resumen', loadComponent: () => import('./vacantes/resumen/resumen.component').then(m => m.ResumenComponent), canActivate: [puenteParametrizacion(ORIGEN.PV)] },
  { path: 'vacantes/centros', loadComponent: () => import('./vacantes/centros/centros.component').then(m => m.CentrosComponent), canActivate: [puenteParametrizacion(ORIGEN.PV)] },
  { path: 'vacantes/labor', loadComponent: () => import('./vacantes/labor/labor.component').then(m => m.LaborComponent), canActivate: [puenteParametrizacion(ORIGEN.PV)] },
  { path: 'vacantes/pago-casino', loadComponent: () => import('./vacantes/pago-casino/pago-casino.component').then(m => m.PagoCasinoComponent), canActivate: [puenteParametrizacion(ORIGEN.PV)] },
  { path: 'vacantes/beneficios', loadComponent: () => import('./vacantes/beneficios/beneficios.component').then(m => m.BeneficiosComponent), canActivate: [puenteParametrizacion(ORIGEN.PV)] },
  { path: 'documentos/tipos', loadComponent: () => import('./documentos/tipos/tipos.component').then(m => m.TiposComponent), canActivate: [puenteParametrizacion(ORIGEN.PV)] },
  { path: 'documentos/perfiles', loadComponent: () => import('./documentos/perfiles/perfiles.component').then(m => m.PerfilesComponent), canActivate: [puenteParametrizacion(ORIGEN.PV)] },
  { path: 'documentos/empresas', loadComponent: () => import('./documentos/empresas/empresas.component').then(m => m.EmpresasComponent), canActivate: [puenteParametrizacion(ORIGEN.PV)], canDeactivate: [cambiosSinGuardarGuard] },
  { path: 'documentos/activacion', loadComponent: () => import('./documentos/activacion/activacion.component').then(m => m.ActivacionComponent), canActivate: [puenteParametrizacion(ORIGEN.PV)] },
  { path: 'documentos/plantillas', loadComponent: () => import('./documentos/plantillas/plantillas.component').then(m => m.PlantillasComponent), canActivate: [puenteParametrizacion(ORIGEN.DP)] },
  { path: 'valores-legales/salario-minimo', loadComponent: () => import('./valores-legales/salario-minimo.component').then(m => m.SalarioMinimoComponent), canActivate: [puenteParametrizacion(ORIGEN.PV)] },
  { path: 'catalogos/generales', loadComponent: () => import('./catalogos/catalogos-generales.component').then(m => m.CatalogosGeneralesComponent), canActivate: [puenteParametrizacion(ORIGEN.PA)] },
  // Sin comodín propio a propósito: una subruta desconocida sigue al comodín de formularios
  // dinámicos y al `**` → Inicio de dashboard/routes.ts, como en el resto de módulos.
];
