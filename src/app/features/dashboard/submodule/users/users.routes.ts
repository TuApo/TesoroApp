import { Routes } from '@angular/router';
import { GestionUsuariosComponent } from './pages/gestion-usuarios/gestion-usuarios.component';
import { GestionRolesComponent } from './pages/gestion-roles/gestion-roles.component';
import { GestionGruposComponent } from './pages/gestion-grupos/gestion-grupos.component';
import { GestionModulosComponent } from './pages/gestion-modulos/gestion-modulos.component';
import { CambiarContrasenaComponent } from './pages/cambiar-contrasena/cambiar-contrasena.component';
import { CreacionUsuariosTrasladosComponent } from './pages/creacion-usuarios-traslados/creacion-usuarios-traslados.component';

export const routes: Routes = [
  { path: '', redirectTo: 'manage-users', pathMatch: 'full' },
  { path: 'manage-users', component: GestionUsuariosComponent },
  { path: 'manage-roles', component: GestionRolesComponent },
  { path: 'manage-groups', component: GestionGruposComponent },
  { path: 'manage-modules', component: GestionModulosComponent },
  // Las dos pantallas de parametrización pasaron al módulo /dashboard/parametrizacion (27-nov-2026).
  // Las URLs viejas (menú sin V189, favoritos, enlaces) llevan a su nieto equivalente. La pantalla vieja
  // de vacantes (parametrizacion-vacantes.component.*) se RETIRÓ: su lógica quedó repartida en los nietos
  // y sus diálogos en parametrizacion/compartido/dialogos/. GestionParametrizacionComponent (metatablas)
  // sigue y se embebe en catalogos/generales. Mientras V189 no esté aplicada, el guard puente de cada
  // nieto (parametrizacion/compartido/puente-permisos.guard.ts) exige el permiso del módulo viejo.
  { path: 'manage-parameterization', redirectTo: '/dashboard/parametrizacion/catalogos/generales', pathMatch: 'full' },
  { path: 'manage-vacancy-parameterization', redirectTo: '/dashboard/parametrizacion/vacantes/resumen', pathMatch: 'full' },
  { path: 'change-password', component: CambiarContrasenaComponent },
  { path: 'create-transfer-user', component: CreacionUsuariosTrasladosComponent },
];
