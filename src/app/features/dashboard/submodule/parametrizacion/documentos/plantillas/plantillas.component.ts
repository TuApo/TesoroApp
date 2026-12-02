import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MatTabsModule } from '@angular/material/tabs';

import { CatalogoComponent } from '../../../plantillas-documentos/pages/catalogo/catalogo.component';
import { PaginaParametrizacionComponent } from '../../compartido/pagina-parametrizacion.component';

/**
 * /dashboard/parametrizacion/documentos/plantillas — Plantillas de documentos.
 *
 * EMBEBE tal cual el catálogo de /dashboard/plantillas-documentos (`CatalogoComponent`,
 * `app-plantillas-catalogo`): no se reescribe. Su botón «Configurar» sigue navegando al
 * editor existente (/dashboard/plantillas-documentos/:id).
 */
@Component({
  selector: 'app-param-doc-plantillas',
  standalone: true,
  imports: [PaginaParametrizacionComponent, MatTabsModule, CatalogoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-pagina-parametrizacion titulo="Plantillas"
      descripcion="Cómo se ve cada documento de contratación y con qué datos se rellena (editor de plantillas)."
      icono="description">
      <mat-tab-group animationDuration="150ms" mat-stretch-tabs="false">
        <mat-tab label="Plantillas">
          <div class="tab-body">
            <app-plantillas-catalogo />
          </div>
        </mat-tab>
      </mat-tab-group>
    </app-pagina-parametrizacion>
  `,
  styles: [`
    .tab-body { padding: 16px 4px 4px; }
    @media (max-width: 900px) { .tab-body { padding: 12px 2px 2px; } }
  `],
})
export class PlantillasComponent {}
