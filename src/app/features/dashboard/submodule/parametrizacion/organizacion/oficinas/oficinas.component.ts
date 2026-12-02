import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { MatTabsModule } from '@angular/material/tabs';

import { OficinasParametrizacionComponent } from '@/app/features/dashboard/submodule/users/components/oficinas-parametrizacion/oficinas-parametrizacion.component';
import { MediosDifusionComponent } from '@/app/features/dashboard/submodule/hiring/pages/medios-difusion/medios-difusion.component';
import { PaginaParametrizacionComponent } from '../../compartido/pagina-parametrizacion.component';

/**
 * /dashboard/parametrizacion/organizacion/oficinas
 *
 * Dos pantallas que ya funcionan por sí solas, EMBEBIDAS sin reescribir (CONTRATO §3):
 * - «Oficinas y responsables que firman»: `OficinasParametrizacionComponent` (la pestaña
 *   «Oficinas» de la pantalla vieja: líder de oficina = testigo 1 del contrato y líder de
 *   gestión humana).
 * - «Medios de difusión»: `MediosDifusionComponent` (hiring/pages/medios-difusion).
 *
 * Cada una hace sus propias cargas al abrirse (`matTabContent`, igual que en la vieja).
 */
@Component({
  selector: 'app-param-org-oficinas',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PaginaParametrizacionComponent, MatTabsModule, OficinasParametrizacionComponent, MediosDifusionComponent],
  template: `
    <app-pagina-parametrizacion titulo="Oficinas" descripcion="Oficinas, responsables que firman y medios de difusión." icono="storefront">
      <mat-tab-group animationDuration="150ms" mat-stretch-tabs="false"
                     [selectedIndex]="tabActivo()" (selectedIndexChange)="tabActivo.set($event)">
        <mat-tab label="Oficinas y responsables que firman">
          <ng-template matTabContent>
            <div class="tab-body">
              <app-oficinas-parametrizacion></app-oficinas-parametrizacion>
            </div>
          </ng-template>
        </mat-tab>
        <mat-tab label="Medios de difusión">
          <ng-template matTabContent>
            <div class="tab-body">
              <app-medios-difusion></app-medios-difusion>
            </div>
          </ng-template>
        </mat-tab>
      </mat-tab-group>
    </app-pagina-parametrizacion>
  `,
  styleUrls: ['../compartido-org/organizacion.css'],
})
export class OficinasComponent {
  private route = inject(ActivatedRoute);
  /** Pestaña por URL (`?pestana=`): `oficinas` | `medios`. */
  readonly tabActivo = signal(this.route.snapshot?.queryParamMap.get('pestana') === 'medios' ? 1 : 0);
}
