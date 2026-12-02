import { Routes } from '@angular/router';
import { DashboardComponent } from './pages/dashboard/dashboard.component';
import { dynamicFormRouteMatch } from './submodule/dynamic-forms/dynamic-form-route.guard';
import { permisosLecturaGuard } from '../../core/guards/permisos-lectura.guard';
import { cambioPasswordGuard } from '../../core/guards/cambio-password.guard';
import { plazoOfflineGuard } from '../../core/guards/plazo-offline.guard';
import { inicioAspiranteGuard } from '../../core/guards/inicio-aspirante.guard';
import { TESORERIA_NUEVA_PUBLICADA, tesoreriaNuevaVisible } from './submodule/tesoreria/acceso-anticipado';

export const routes: Routes = [
  {
    path: '',
    component: DashboardComponent,
    canActivateChild: [plazoOfflineGuard, cambioPasswordGuard, permisosLecturaGuard],
    children: [
      // Inicio. El aspirante no lo ve: `inicioAspiranteGuard` lo lleva a su formulario (botón Inicio,
      // logo y el comodín `**` de abajo, que redirige aquí).
      { path: '', canActivate: [inicioAspiranteGuard], loadComponent: () => import('./submodule/home/home/home.component').then(m => m.HomeComponent) },
      { path: 'authorizations', loadChildren: () => import('./submodule/authorizations/authorizations.routes').then(m => m.routes) },
      { path: 'document-management', loadChildren: () => import('./submodule/document-management/document-management.routes').then(m => m.routes) },
      { path: 'eps-transfers', loadChildren: () => import('./submodule/eps-transfers/eps-transfers.routes').then(m => m.routes) },
      { path: 'hiring', loadChildren: () => import('./submodule/hiring/hiring.routes').then(m => m.routes) },
      { path: 'history', loadChildren: () => import('./submodule/history/history.routes').then(m => m.routes) },
      { path: 'users', loadChildren: () => import('./submodule/users/users.routes').then(m => m.routes) },
      { path: 'parametrizacion', loadChildren: () => import('./submodule/parametrizacion/parametrizacion.routes').then(m => m.routes) },
      { path: 'treasury', loadChildren: () => import('./submodule/treasury/treasury.routes').then(m => m.routes) },
      { path: 'payments', loadChildren: () => import('./submodule/payments/payments.routes').then(m => m.routes) },
      { path: 'vacancies', loadChildren: () => import('./submodule/vacancies/vacancies.routes').then(m => m.routes) },
      { path: 'plantillas-documentos', loadChildren: () => import('./submodule/plantillas-documentos/plantillas-documentos.routes').then(m => m.routes) },
      { path: 'cambios-pendientes', loadChildren: () => import('./submodule/cambios-pendientes/cambios-pendientes.routes').then(m => m.routes) },
      { path: 'positions', loadChildren: () => import('./submodule/positions/positions.routes').then(m => m.routes) },
      { path: 'farms', loadChildren: () => import('./submodule/farms/farms.routes').then(m => m.routes) },
      { path: 'robots', loadChildren: () => import('./submodule/robots/robots.routes').then(m => m.routes) },
      { path: 'nomina', loadChildren: () => import('./submodule/nomina/nomina.routes').then(m => m.routes) },
      { path: 'metricas', loadChildren: () => import('./submodule/metricas/metricas.routes').then(m => m.routes) },
      { path: 'contabilidad', loadChildren: () => import('./submodule/contabilidad/contabilidad.routes').then(m => m.routes) },
      { path: 'afiliaciones', loadChildren: () => import('./submodule/afiliaciones/afiliaciones.routes').then(m => m.routes) },
      { path: 'financiera', loadChildren: () => import('./submodule/financiera/financiera.routes').then(m => m.routes) },
      { path: 'bug-tickets', loadChildren: () => import('./submodule/bug-tickets/bug-tickets.routes').then(m => m.routes) },
      { path: 'tareas', loadChildren: () => import('./submodule/seguimiento-tareas/seguimiento-tareas.routes').then(m => m.routes) },
      // MatDer pasó a ser Seguimiento Tareas: lo viejo redirige a lo nuevo.
      { path: 'matder', loadChildren: () => import('./submodule/seguimiento-tareas/seguimiento-tareas.routes').then(m => m.rutasMatderLegado) },
      { path: 'disabilities', loadChildren: () => import('./submodule/disabilities/disabilities.routes').then(m => m.routes) },
      { path: 'merchandise', loadChildren: () => import('./submodule/merchandise/merchandise.routes').then(m => m.routes) },
      { path: 'marketing', loadChildren: () => import('./submodule/marketing/marketing.routes').then(m => m.routes) },
      // Aportes al cumpleaños de alguien (etiquetas del equipo y mensaje del jefe). Se entra con
      // el enlace que comparte Marketing; no es un módulo del menú, así que cualquiera con sesión pasa.
      { path: 'cumpleanos/aporte/:token', loadComponent: () => import('./components/celebracion/aporte-cumpleanos.component').then(m => m.AporteCumpleanosComponent) },
      { path: 'market', loadChildren: () => import('./submodule/market/market.routes').then(m => m.routes) },
      // Tienda: POS, inventario, catálogo, promociones, pedidos e indicadores.
      // La ruta coincide con db_admin.modulo (ms-auth-admin V92); si no coincidiera,
      // permisosLecturaGuard devolvería al usuario al home desde su propia pantalla.
      { path: 'tienda', loadChildren: () => import('./submodule/tienda/tienda.routes').then(m => m.routes) },
      { path: 'money-loan', loadChildren: () => import('./submodule/money-loan/money-loan.routes').then(m => m.routes) },
      // Turnos y control de turnos: oficinas/croquis, cola, pantallas de sala y casos.
      // La ruta coincide con db_admin.modulo (ms-auth-admin V119).
      { path: 'turnos', loadChildren: () => import('./submodule/turnos/turnos.routes').then(m => m.routes) },
      // Monitoreo de equipos corporativos (inventario + estado + auditoría nocturna + soporte remoto).
      { path: 'monitoreo-equipos', loadChildren: () => import('./submodule/activos-monitoreo/activos-monitoreo.routes').then(m => m.routes) },
      // Gestión de Equipos (ms-devicemgmt): capa móvil/MDM/anti-robo, licencia y flota.
      // La ruta coincide con db_admin.modulo (deploy/menu-devicemgmt.sql: "Gestión de Equipos").
      { path: 'dispositivos', loadChildren: () => import('./submodule/device-management/device-management.routes').then(m => m.routes) },
      // Comunicaciones: chat 1 a 1 y en grupo, llamadas transcritas, actas y compromisos.
      { path: 'comunicaciones', loadChildren: () => import('./submodule/comunicaciones/comunicaciones.routes').then(m => m.routes) },
      // Infraestructura: servidor, contenedores, clúster K3s, sitios, red y datos en vivo (ms-infra).
      // La ruta coincide con db_admin.modulo (ms-auth-admin V138).
      { path: 'infraestructura', loadChildren: () => import('./submodule/infraestructura/infraestructura.routes').then(m => m.routes) },
      // Seguridad: centro de monitoreo, grabaciones, IA visual, rostros, domótica, audio y alertas (ms-seguridad).
      // La ruta coincide con db_admin.modulo (ms-auth-admin V140).
      { path: 'seguridad', loadChildren: () => import('./submodule/seguridad/seguridad.routes').then(m => m.routes) },
      { path: 'office-management', loadChildren: () => import('./submodule/office-management/office-management.routes').then(m => m.routes) },
      // Inicio de Coordinadores: SOLO la raíz (pathMatch 'full'). Sus formularios
      // (coordinadores/<grupo>/<slug>) siguen resolviéndose en el comodín de formularios
      // dinámicos de abajo; con un match por prefijo esta rama los interceptaría.
      // Trabajo de campo de los coordinadores (marcar con QR, mapa en vivo, agenda, radio…).
      { path: 'campo', loadChildren: () => import('./submodule/campo/campo.routes').then(m => m.routes) },
      { path: 'coordinadores', pathMatch: 'full', loadChildren: () => import('./submodule/coordinadores/coordinadores.routes').then(m => m.routes) },
      // Realidad Virtual: control de los visores «Flor VR» desde la tablet (ms-vr). La ruta debe
      // coincidir con el nodo de db_admin.modulo que registra la migración del menú de ms-vr.
      { path: 'realidad-virtual', loadChildren: () => import('./submodule/realidad-virtual/realidad-virtual.routes').then(m => m.routes) },
      { path: 'reuniones', loadChildren: () => import('./submodule/reuniones/reuniones.routes').then(m => m.routes) },
      // Capacitaciones del colaborador (learning-ms). Vive aquí y no solo en Tu-Apo-Web:
      // el menú lo pinta esta app, y mandar a la persona a otro dominio la sacaba de su sesión.
      { path: 'capacitaciones', loadChildren: () => import('./submodule/training/training.routes').then(m => m.routes) },
      // Carné digital: 'mi-carnet' es para cualquiera con sesión; 'identificar' es el panel
      // que se asigna por permisos (administrativos, portería, otras áreas).
      { path: 'carnet', loadChildren: () => import('./submodule/carnet/carnet.routes').then(m => m.routes) },
      // Aspirante: llenar o terminar la ficha de inscripción (General + una vista por sección del
      // formulario público). Lo ven ASPIRANTE, ADMIN y quien lea «Proceso de Contratación», según el
      // árbol de permisos (db_admin.modulo, ruta /dashboard/aspirante); aquí no hay guard de rol.
      { path: 'aspirante', loadChildren: () => import('./submodule/aspirante/aspirante.routes').then(m => m.routes) },
      // Administración: el grupo ya no es solo un redirect, tiene pantallas propias
      // (Correos electrónicos). Su ruta '' conserva el redirect al primer hijo del grupo.
      { path: 'gestion-del-programa', loadChildren: () => import('./submodule/gestion-del-programa/gestion-del-programa.routes').then(m => m.routes) },
      { path: 'herramientas-ia', loadChildren: () => import('./submodule/herramientas-ia/herramientas-ia.routes').then(m => m.routes) },
      { path: 'gestion-legal', loadChildren: () => import('./submodule/gestion-legal/gestion-legal.routes').then(m => m.routes) },
      { path: 'audit-logs', loadChildren: () => import('./submodule/audit-logs/audit-logs.routes').then(m => m.routes) },
      { path: 'actividad', loadChildren: () => import('./submodule/actividad/actividad.routes').then(m => m.routes) },
      // Reportes y Analítica: constructor de reportes, tableros y catálogo de datos.
      // Las rutas hijas están declaradas en db_admin.modulo (ms-auth-admin V46).
      { path: 'reportes', loadChildren: () => import('./submodule/reportes/reportes.routes').then(m => m.routes) },
      // Configuración de la app (antes escondida en el engranaje del header).
      { path: 'novedades', loadChildren: () => import('./submodule/novedades/novedades.routes').then(m => m.routes) },
      { path: 'configuracion', loadChildren: () => import('./submodule/configuracion/configuracion.routes').then(m => m.routes) },

      // Redirects para módulos PADRE del menú (db_admin.modulo) cuyas rutas apuntan
      // a paths sin pantalla propia. Antes hacían redirect silencioso al home;
      // ahora navegan al primer hijo del grupo.
      { path: 'juridico',                    redirectTo: 'gestion-legal/bandeja',             pathMatch: 'full' },
      { path: 'tesoreria',                   redirectTo: TESORERIA_NUEVA_PUBLICADA ? 'tesoreria/inicio' : 'treasury/manage-workers', pathMatch: 'full' },
      // Tesorería reestructurada: al publicarse (TESORERIA_NUEVA_PUBLICADA) la cabecera «Autorizaciones» del menú abre el bono
      // de mercado NUEVO. Con el menú v5 (V163_40), que quita a casi todos el permiso de las pantallas viejas, los accesos
      // «Operaciones», «Préstamo de dinero» y «Mercado» llevan a sus pantallas NUEVAS (L-T-V5rutas). Sin publicar, igual que siempre.
      { path: 'autorizaciones',              redirectTo: TESORERIA_NUEVA_PUBLICADA ? 'tesoreria/autorizaciones/bono-mercado' : 'authorizations/market-bonus', pathMatch: 'full' },
      { path: 'operaciones-de-tesoreria',    redirectTo: TESORERIA_NUEVA_PUBLICADA ? 'tesoreria/consulta/cargas-masivas' : 'treasury/manage-workers', pathMatch: 'full' },
      { path: 'prestamo-de-dinero',          redirectTo: TESORERIA_NUEVA_PUBLICADA ? 'tesoreria/autorizaciones/prestamo-calamidad' : 'money-loan/emergency-loan', pathMatch: 'full' },
      { path: 'mercado',                     redirectTo: TESORERIA_NUEVA_PUBLICADA ? 'tesoreria/autorizaciones/bono-mercado' : 'market/load-market', pathMatch: 'full' },
      { path: 'comercializadora',            redirectTo: 'comercializadora/inventario',       pathMatch: 'full' }, // 23-nov: comercializadora rehecha (tablero)
      { path: 'mercancia',                   redirectTo: 'merchandise/edit-merchandise',      pathMatch: 'full' },
      // Tesorería reestructurada (nov-2026): pantallas NUEVAS bajo /dashboard/tesoreria/** y
      // /dashboard/comercializadora/**. Van DESPUÉS de los redirects exactos de arriba (pathMatch 'full'),
      // que siguen atendiendo /dashboard/tesoreria y /dashboard/comercializadora a secas. Las rutas de
      // siempre (treasury, authorizations, money-loan, market, history, merchandise) no cambian.
      // `canMatch`: apagadas para todos hasta su publicación; ver submodule/tesoreria/acceso-anticipado.ts.
      { path: 'tesoreria',        canMatch: [tesoreriaNuevaVisible], loadChildren: () => import('./submodule/tesoreria/tesoreria.routes').then(m => m.routes) },
      { path: 'comercializadora', canMatch: [tesoreriaNuevaVisible], loadChildren: () => import('./submodule/comercializadora/comercializadora.routes').then(m => m.routes) },
      { path: 'salud',                       redirectTo: 'disabilities/formulario',           pathMatch: 'full' },
      { path: 'seleccion-y-contratacion',    redirectTo: 'hiring/recruitment-pipeline',       pathMatch: 'full' },
      { path: 'contratacion/reportes',       redirectTo: 'hiring/hiring-report',              pathMatch: 'full' },
      { path: 'gestion-documental',          redirectTo: 'document-management/company-docs-access', pathMatch: 'full' },
      { path: 'traslados',                   redirectTo: 'eps-transfers/process-transfers',   pathMatch: 'full' },

      // Formularios dinámicos como VISTA de cualquier módulo: se registra JUSTO ANTES del
      // catch-all. El guard pregunta al backend si la URL (que no matcheó ninguna ruta
      // real) es un formulario; si no, devuelve false y cae al `**` → home. Así un
      // formulario colgado de p. ej. Nómina › Novedades vive en su URL canónica.
      // Carga el DISPATCHER (form-view-host), que resuelve la vista (Formulario /
      // Respuestas / Soportes / Analítica) y monta el hijo correspondiente.
      {
        path: '**',
        canMatch: [dynamicFormRouteMatch],
        loadComponent: () =>
          import('./submodule/dynamic-forms/pages/form-view-host/form-view-host.component').then(m => m.FormViewHostComponent),
      },

      { path: '**', redirectTo: '' },
    ],
  },
];
