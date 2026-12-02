import { Routes } from '@angular/router';
import { CompanyDocsAccessComponent } from './pages/company-docs-access/company-docs-access.component';
import { CreateDocStructureComponent } from './pages/create-doc-structure/create-doc-structure.component';
import { SearchDocumentsComponent } from './pages/search-documents/search-documents.component';
import { UploadDocumentsComponent } from './pages/upload-documents/upload-documents.component';

export const routes: Routes = [
  { path: '', redirectTo: 'company-docs-access', pathMatch: 'full' },
  { path: 'company-docs-access', component: CompanyDocsAccessComponent },
  // La ruta del menú no cambia: lo que cambia es la pantalla que sirve. Carga en diferido porque
  // trae el visor 3D y el asistente, y no hace falta hasta que alguien entra.
  {
    path: 'create-doc-structure',
    loadComponent: () => import('./pages/area/estructura/estructura.component').then(m => m.EstructuraComponent),
  },
  // La pantalla anterior sigue accesible mientras la nueva se asienta en campo:
  // si algo no cuadra, el personal tiene a dónde volver sin esperar un despliegue.
  { path: 'create-doc-structure-clasico', component: CreateDocStructureComponent },
  { path: 'search-documents', component: SearchDocumentsComponent },
  // La ruta del menú no cambia: lo que cambia es la pantalla que sirve. La mesa
  // carga en diferido porque arrastra el visor de PDF (pdf.js), que pesa más que
  // todo el resto del submódulo junto y no hace falta hasta que alguien entra.
  {
    path: 'upload-documents',
    loadComponent: () => import('./pages/area/mesa/mesa.component').then(m => m.MesaComponent),
  },
  // Las pantallas anteriores siguen accesibles mientras la mesa se asienta en campo:
  // si algo no cuadra, el personal tiene a dónde volver sin esperar un despliegue.
  { path: 'upload-documents-anterior', loadComponent: () => import('./pages/ingesta/ingesta.component').then(m => m.IngestaComponent) },
  { path: 'upload-documents-clasico', component: UploadDocumentsComponent },
  // La retención vive ahora en una pestaña de Estructura Documental; los enlaces guardados siguen sirviendo.
  { path: 'withholding-table', redirectTo: '/dashboard/document-management/create-doc-structure?tab=retencion' },
  // Área Documental: cada función carga en diferido; ms-documents exige JWT y rol en cada consulta.
  { path: 'cargues', loadComponent: () => import('./pages/area/cargues/cargues.component').then(m => m.CarguesComponent) },
  { path: 'expedientes', loadComponent: () => import('./pages/area/expedientes/expedientes.component').then(m => m.ExpedientesComponent) },
  { path: 'auditoria', loadComponent: () => import('./pages/area/auditoria/auditoria.component').then(m => m.AuditoriaComponent) },
  { path: 'novedades', loadComponent: () => import('./pages/area/novedades/novedades.component').then(m => m.NovedadesComponent) },
  { path: 'paquetes', loadComponent: () => import('./pages/area/paquetes/paquetes.component').then(m => m.PaquetesComponent) },
  { path: 'paquetes/:id', loadComponent: () => import('./pages/area/paquetes/paquete-detalle.component').then(m => m.PaqueteDetalleComponent) },
  { path: 'arbol', loadComponent: () => import('./pages/area/arbol/arbol.component').then(m => m.ArbolComponent) },
  { path: 'correccion', loadComponent: () => import('./pages/area/correccion/correccion.component').then(m => m.CorreccionComponent) },
  { path: 'accesos', loadComponent: () => import('./pages/area/accesos/accesos.component').then(m => m.AccesosComponent) },
  { path: 'solicitudes', loadComponent: () => import('./pages/area/solicitudes/solicitudes.component').then(m => m.SolicitudesComponent) },
  { path: 'mis-usuarios', loadComponent: () => import('./pages/area/mis-usuarios/mis-usuarios.component').then(m => m.MisUsuariosComponent) },
  { path: 'analitica', loadComponent: () => import('./pages/area/analitica/analitica.component').then(m => m.AnaliticaComponent) },
  { path: 'ia', loadComponent: () => import('./pages/area/ia/ia.component').then(m => m.IaComponent) },
  { path: 'validadores', loadComponent: () => import('./pages/area/validadores/validadores.component').then(m => m.ValidadoresComponent) },
  // Sevenet (SGDEA externo): los documentos siguen allá; ms-sevenet sirve el árbol normalizado y el PDF en vivo.
  { path: 'sevenet', loadComponent: () => import('./pages/area/sevenet/sevenet.component').then(m => m.SevenetComponent) },
];
