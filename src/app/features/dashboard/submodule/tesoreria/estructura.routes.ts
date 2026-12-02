import { CanDeactivateFn, Routes } from '@angular/router';

/** No se sale de una pantalla con cambios sin guardar (o con un guardado en vuelo) sin preguntar. */
const sinCambiosPerdidos: CanDeactivateFn<{ puedeSalir?: () => boolean }> = pantalla => pantalla?.puedeSalir?.() ?? true;

/**
 * Consulta, historial, informes y administración de tesorería (rutas nuevas bajo `/dashboard/tesoreria/`):
 *   inicio · consulta/cargas-masivas · consulta/retirados-con-saldo · consulta/gestion-trabajadores · historial ·
 *   informes · condiciones · personal-activo
 *
 * Cada pantalla se registra aquí con `loadComponent`, y solo cuando ya funciona y pasó el build de
 * producción en una copia (cualquier sesión puede desplegar el front con lo que haya en disco).
 * Contrato: CONTRATO-TESORERIA.md §5.1 y REQUISITOS.md §F (12-nov: Inicio y Condiciones de topes nuevas).
 * Dueño: tes-front-inicio. Las demás sesiones piden aquí su línea.
 */
export const routes: Routes = [
  // §F2: tablero general con el que abre Tesorería.
  { path: 'inicio', loadComponent: () => import('./inicio/inicio').then(m => m.InicioTesoreria) },
  // Lote E1: historial en tabla (T-HISTORIAL) e informes de tesorería (T-INFORMES).
  { path: 'historial', loadComponent: () => import('./historial/historial').then(m => m.HistorialTesoreria) },
  { path: 'informes', loadComponent: () => import('./informes/informes').then(m => m.InformesTesoreria) },
  // §F3: condiciones de topes (la web manda). Editar lo decide el servidor; los demás la ven en solo lectura.
  {
    path: 'condiciones', canDeactivate: [sinCambiosPerdidos],
    loadComponent: () => import('./condiciones/condiciones').then(m => m.CondicionesTopes),
  },
  // Lote E2: cargas masivas y saldos (T-CARGA-1/2/3, T-SALDOS-EXPORT), retirados con saldo (T-SALDO-RETIRO)
  // y personal activo, solo simulación (T-ACTIVOS).
  { path: 'consulta/cargas-masivas', loadComponent: () => import('./consulta/cargas-masivas/cargas-masivas').then(m => m.CargasMasivas) },
  // §F9 (tes-front-consulta): Consulta › Desprendibles con el estilo nuevo.
  { path: 'consulta/desprendibles', loadComponent: () => import('./consulta/desprendibles/desprendibles').then(m => m.ConsultaDesprendibles) },
  { path: 'consulta/retirados-con-saldo', loadComponent: () => import('./consulta/retirados-con-saldo/retirados-con-saldo').then(m => m.RetiradosConSaldo) },
  // R9: Gestión de trabajadores (cupo de todos, bloqueos uno a uno y en lote, extensión manual del cupo de mercado).
  // Solo Nathalia, la señora Heidy, Yeny y ADMIN: lo decide el servidor (403 a los demás).
  { path: 'consulta/gestion-trabajadores', loadComponent: () => import('./consulta/gestion-trabajadores/gestion-trabajadores').then(m => m.GestionTrabajadores) },
  { path: 'personal-activo', loadComponent: () => import('./personal-activo/personal-activo').then(m => m.PersonalActivo) },
];
