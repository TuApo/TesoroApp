import { CanDeactivateFn, Routes } from '@angular/router';

import type { VentaFeria } from './venta/venta-feria';

/**
 * Bono feria (rutas nuevas). Es UNA pantalla (`/dashboard/tesoreria/feria`, la que abre el menú) con
 * dos pestañas que tienen cada una su URL:
 *   `…/feria`         → Venta (por defecto; `…/feria/venta` lleva al mismo sitio)
 *   `…/feria/combos`  → Combos
 *   `…/feria/externos` → Proveedores externos (R4-C4, 27-nov: plantilla, revisión y cargue de lo que venden en la feria
 *                        proveedores que no son de la temporal)
 *
 * Cada pestaña se registra aquí con `loadComponent`, y solo cuando ya funciona y pasó el build de
 * producción. Contrato: CONTRATO-TESORERIA.md §5.1.
 */

/**
 * Salir de la pestaña Venta (a Combos o a otra pantalla) con una venta en vuelo o sin aclarar: la
 * pantalla lo dice y, si no se sabe si quedó hecha, pide revisar las ventas de hoy antes de soltarla.
 */
export const ventaSinCerrar: CanDeactivateFn<VentaFeria> = venta => venta?.puedeSalir?.() ?? true;

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./bono-feria').then(m => m.BonoFeria),
    children: [
      {
        path: '', pathMatch: 'full', canDeactivate: [ventaSinCerrar],
        loadComponent: () => import('./venta/venta-feria').then(m => m.VentaFeria),
      },
      { path: 'venta', pathMatch: 'full', redirectTo: '' },
      { path: 'combos', loadComponent: () => import('./combos/combos-feria').then(m => m.CombosFeria) },
      // R4-C4 (27-nov): cargue de proveedores externos (la pestaña solo se muestra si el servidor la ofrece).
      { path: 'externos', loadComponent: () => import('./externos/externos-feria').then(m => m.ExternosFeria) },
    ],
  },
];
