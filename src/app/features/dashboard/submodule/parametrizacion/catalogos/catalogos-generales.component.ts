import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';

import { MetaTabla } from '../../users/services/gestion-parametrizacion/gestion-parametrizacion.service';
import { PaginaParametrizacionComponent } from '../compartido/pagina-parametrizacion.component';
import { MetatablasPorTemaComponent } from './metatablas-por-tema.component';
import { TEMAS_CATALOGOS, TemaCatalogoId, temaDeCodigo } from './temas-catalogos';

/**
 * /dashboard/parametrizacion/catalogos/generales
 *
 * La pantalla de metatablas de siempre (GestionParametrizacionComponent, antes en
 * /dashboard/users/manage-parameterization) repartida por tema en pestañas. Cada pestaña
 * embebe esa pantalla filtrada (MetatablasPorTemaComponent) y se monta solo al abrirse
 * (`matTabContent`), así cada visita a una pestaña trae la lista fresca.
 *
 * Los conteos de las pestañas salen de la lista COMPLETA que entrega cada carga de la pestaña
 * activa (al abrirla y tras crear o editar una tabla): una sola petición, la de la pantalla original.
 */
@Component({
  selector: 'app-param-catalogos-generales',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PaginaParametrizacionComponent, MetatablasPorTemaComponent, MatTabsModule, MatIconModule],
  template: `
    <app-pagina-parametrizacion
      titulo="Catálogos generales"
      descripcion="Listas de opciones de los formularios (metatablas), agrupadas por tema. Clic en una fila para editarla."
      icono="list_alt">

      <mat-tab-group mat-stretch-tabs="false" class="tabs-catalogos">
        @for (t of temas; track t.id) {
          <mat-tab>
            <ng-template mat-tab-label>
              <mat-icon class="tab-icono">{{ t.icono }}</mat-icon>
              <span>{{ t.etiqueta }}</span>
              @if (conteos(); as c) {
                <span class="tab-conteo">{{ c[t.id] }}</span>
              }
            </ng-template>
            <ng-template matTabContent>
              <div class="tab-body">
                @if (t.id === 'otros') {
                  <p class="tab-hint">
                    Metatablas cuyo código no pertenece a ningún otro tema. Una tabla nueva con un
                    código que no está en ningún tema aparece aquí.
                  </p>
                } @else {
                  <p class="tab-hint">
                    Una tabla nueva creada desde aquí con un código que no es de este tema aparece en «Otros».
                  </p>
                }
                <app-param-metatablas-tema [tema]="t.id" (cargadas)="todas.set($event)" />
              </div>
            </ng-template>
          </mat-tab>
        }
      </mat-tab-group>
    </app-pagina-parametrizacion>
  `,
  styles: [`
    :host { display: block; }
    .tab-body { padding: 12px 0 4px; }
    .tab-hint {
      margin: 0 0 8px;
      font-size: 12.5px;
      opacity: .75;
      line-height: 1.45;
      max-width: 80ch;
    }
    .tab-icono { font-size: 18px; width: 18px; height: 18px; margin-right: 6px; }
    .tab-conteo {
      margin-left: 6px;
      min-width: 20px;
      padding: 0 6px;
      border-radius: 10px;
      font-size: 11.5px;
      line-height: 18px;
      text-align: center;
      background: rgba(127, 127, 127, .16);
    }
    @media (max-width: 600px) {
      .tab-icono { display: none; }
      .tab-body { padding-top: 8px; }
    }
  `],
})
export class CatalogosGeneralesComponent {
  readonly temas = TEMAS_CATALOGOS;

  /** Lista completa de metatablas; null mientras no ha llegado (sin conteos). */
  readonly todas = signal<MetaTabla[] | null>(null);

  /** Metatablas por tema, calculado en vivo («Otros» = lo que no casa con ningún tema). */
  readonly conteos = computed<Record<TemaCatalogoId, number> | null>(() => {
    const lista = this.todas();
    if (!lista) return null;
    const c = Object.fromEntries(this.temas.map(t => [t.id, 0])) as Record<TemaCatalogoId, number>;
    for (const m of lista) c[temaDeCodigo(m.codigo)]++;
    return c;
  });
}
