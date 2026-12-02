import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import type { Origen } from './sevenet.modelos';
import { CHIP_ORIGEN } from './sevenet.util';

/** Chip de procedencia de un documento: «Sevenet» (violeta, en vivo desde allá) o «TuApo» (azul, nuestro). */
@Component({
  selector: 'app-origen-chip',
  standalone: true,
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="oc" [attr.data-origen]="origen()" [attr.title]="ayuda()">
      <mat-icon fontSet="material-symbols-outlined" aria-hidden="true">{{ chip().icono }}</mat-icon>{{ chip().texto }}
    </span>`,
  styles: [`
    :host { display: inline-flex; vertical-align: middle; }
    .oc { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px 2px 6px; border-radius: 999px;
      font-size: 12px; font-weight: 700; line-height: 18px; white-space: nowrap; border: 1px solid transparent; }
    .oc mat-icon { width: 15px; height: 15px; font-size: 15px; }
    .oc[data-origen='SEVENET'] { background: var(--violet-bg); color: var(--violet-fg); border-color: var(--violet-border); }
    .oc[data-origen='TUAPO'] { background: var(--info-bg); color: var(--info-fg); border-color: var(--info-border); }
  `],
})
export class OrigenChipComponent {
  readonly origen = input<Origen>('SEVENET');
  readonly chip = computed(() => CHIP_ORIGEN[this.origen()]);
  readonly ayuda = computed(() => this.origen() === 'SEVENET'
    ? 'Documento de Sevenet: se lee en vivo desde el servidor de Sevenet, no está copiado en TuApo.'
    : 'Documento guardado en TuApo.');
}
