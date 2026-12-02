import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink, RouterLinkActive } from '@angular/router';

import { ModoPruebaComer } from './modo-prueba';
import { PasoRecorrido, RecorridoComer } from './recorrido-comer';

/** Una sección del módulo. `soloComercializadora`: la oficina no la necesita (enviar, catálogo, oficinas). */
interface Seccion {
  ruta: string;
  texto: string;
  icono: string;
  soloComercializadora: boolean;
}

const SECCIONES: Seccion[] = [
  { ruta: '/dashboard/comercializadora/inicio', texto: 'Inicio', icono: 'home', soloComercializadora: false },
  { ruta: '/dashboard/comercializadora/inventario', texto: 'Tablero', icono: 'space_dashboard', soloComercializadora: false },
  { ruta: '/dashboard/comercializadora/vitrina', texto: 'Vitrina', icono: 'storefront', soloComercializadora: false },
  { ruta: '/dashboard/comercializadora/envios', texto: 'Enviar mercados', icono: 'local_shipping', soloComercializadora: true },
  { ruta: '/dashboard/comercializadora/recepcion', texto: 'Recibir y vender', icono: 'point_of_sale', soloComercializadora: false },
  { ruta: '/dashboard/comercializadora/catalogo', texto: 'Combos y productos', icono: 'inventory_2', soloComercializadora: true },
  { ruta: '/dashboard/comercializadora/oficinas', texto: 'Oficinas', icono: 'apartment', soloComercializadora: true },
];

/**
 * Cabecera común de la comercializadora: dónde estoy (título y para qué sirve) y a dónde puedo ir.
 * El circuito se lee en orden: la comercializadora ENVÍA, la oficina RECIBE con acta y VENDE, el tablero avisa
 * quién necesita reposición.
 */
@Component({
  selector: 'app-comer-navegacion',
  standalone: true,
  imports: [MatIconModule, RouterLink, RouterLinkActive, RecorridoComer, ModoPruebaComer],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cn-cabecera">
      <div class="cn-titulos">
        <span class="cn-ceja">Comercializadora</span>
        <h1>{{ titulo() }}</h1>
        @if (descripcion()) { <p>{{ descripcion() }}</p> }
      </div>
      <div class="cn-acciones">@if (guia().length) { <app-comer-recorrido [pasos]="guia()" /> }<ng-content select="[acciones]" /></div>
    </header>
    <nav class="cn-secciones" aria-label="Secciones de la comercializadora">
      @for (s of visibles(); track s.ruta) {
        <a [routerLink]="s.ruta" routerLinkActive="activa" [routerLinkActiveOptions]="{ exact: false }" class="cn-seccion">
          <mat-icon aria-hidden="true">{{ s.icono }}</mat-icon><span>{{ s.texto }}</span>
        </a>
      }
    </nav>
    @if (modoPrueba()) { <app-comer-modo-prueba class="cn-prueba" /> }
  `,
  styles: [`
    :host { display: block; margin-bottom: 18px; }
    .cn-prueba { margin-top: 12px; }
    .cn-prueba ::ng-deep .mp { margin-bottom: 0; }
    .cn-cabecera { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 12px 20px; }
    .cn-ceja {
      display: inline-block; font-size: 11.5px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase;
      color: var(--tsr-verde, #0b6b58); color: light-dark(var(--tsr-verde, #0b6b58), #8fe3cf);
    }
    h1 { font-size: 24px; font-weight: 650; margin: 2px 0 4px; letter-spacing: -0.015em; }
    p { margin: 0; color: var(--muted); font-size: 14px; max-width: 72ch; line-height: 1.5; }
    .cn-acciones { display: flex; flex-wrap: wrap; gap: 8px; }
    .cn-secciones {
      display: flex; gap: 4px; margin-top: 14px; overflow-x: auto; scrollbar-width: thin;
      border-bottom: 1px solid var(--border-strong, var(--border));
    }
    .cn-seccion {
      display: inline-flex; align-items: center; gap: 6px; padding: 10px 14px; white-space: nowrap;
      font-size: 14px; font-weight: 550; color: var(--muted); text-decoration: none;
      border-bottom: 3px solid transparent; margin-bottom: -1px; border-radius: 6px 6px 0 0;
    }
    .cn-seccion mat-icon { font-size: 19px; width: 19px; height: 19px; }
    .cn-seccion:hover { color: var(--text); background: var(--surface-2); }
    .cn-seccion:focus-visible { outline: 2px solid var(--tsr-verde, #0b6b58); outline-offset: -2px; }
    .cn-seccion.activa { color: var(--text); border-bottom-color: var(--tsr-verde, #0b6b58); }
    @media (max-width: 600px) {
      h1 { font-size: 20px; }
      .cn-seccion span { font-size: 13px; }
      .cn-seccion { padding: 9px 10px; }
    }
  `],
})
export class NavegacionComer {
  readonly titulo = input.required<string>();
  readonly descripcion = input<string>('');
  /** `null` mientras no se sabe: se muestran solo las secciones de todos. */
  readonly esComercializadora = input<boolean | null>(null);
  /** Pasos del «¿Cómo se hace?» de la pantalla (vacío = sin botón). */
  readonly guia = input<PasoRecorrido[]>([]);
  /** Letrero «Modo prueba» (ronda 2, 24-nov): en todas las pantallas del módulo mientras el equipo funcional las revisa. */
  readonly modoPrueba = input(true);

  readonly visibles = computed(() => SECCIONES.filter(s => !s.soloComercializadora || this.esComercializadora() === true));
}
