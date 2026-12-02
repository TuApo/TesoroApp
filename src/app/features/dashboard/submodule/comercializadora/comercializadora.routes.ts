import { Routes } from '@angular/router';

/**
 * Comercializadora (rehecha el 23-nov-2026, reunión del 20-nov): `/dashboard/comercializadora/…`
 *
 *   inicio      → Inicio (25-nov, C-A8): accesos a cada pantalla en el orden del circuito y tres cifras del día
 *   inventario  → Tablero: una tarjeta por oficina (semáforo, días de inventario, último envío, «Reponer») y la
 *                 vista por combo; ficha de la oficina con la línea de tiempo de sus envíos y su kardex
 *   vitrina     → Vitrina (24-nov): el catálogo como tienda, por pasillos, con foto, etiqueta de precio y ficha
 *   envios      → Enviar mercados (comercializadora): asistente de 3 pasos + envíos hechos
 *   recepcion   → Recibir y vender (oficina): recepción con acta, «Vendí 1», ventas de hoy
 *   catalogo    → Combos y productos: combos de oficina (ventana de edición) y catálogo con Excel; los de feria, en Bono feria
 *   oficinas    → Oficinas (encargado y correo), la pantalla de siempre
 *
 * Las cuatro primeras rutas son las del menú (`db_admin.modulo`, padre «Comercializadora»); «catalogo» se abre
 * desde las pestañas del módulo. Servidor: ms-payroll `/gestion_tesoreria/v2/comercializadora/{catalogo,mercados}`.
 * Las pantallas anteriores (envíos por SKU y lotes del escritorio) quedan en el árbol, sin ruta.
 */
export const routes: Routes = [
  // C-A8 (ronda 3): Inicio con los accesos del módulo (entrada de menú «Inicio» en db_admin aparte).
  { path: 'inicio', loadComponent: () => import('./inicio/inicio-comer').then(m => m.InicioComer) },
  { path: 'inventario', loadComponent: () => import('./tablero/tablero-comer').then(m => m.TableroComer) },
  { path: 'vitrina', loadComponent: () => import('./vitrina/vitrina-comer').then(m => m.VitrinaComer) },
  { path: 'envios', loadComponent: () => import('./enviar/enviar-mercados').then(m => m.EnviarMercados) },
  { path: 'recepcion', loadComponent: () => import('./oficina/recibir-vender').then(m => m.RecibirVender) },
  { path: 'catalogo', loadComponent: () => import('./catalogo/catalogo-comer').then(m => m.CatalogoComer) },
  { path: 'oficinas', loadComponent: () => import('./oficinas/oficinas').then(m => m.OficinasComercializadora) },
];
