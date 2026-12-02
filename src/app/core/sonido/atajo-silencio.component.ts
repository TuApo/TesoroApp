import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { SonidoService } from './sonido.service';

/** Atajo de silencio a un clic para la barra superior. Sin motor activo no se pinta. */
@Component({
  selector: 'app-atajo-silencio',
  standalone: true,
  imports: [MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (sonido.habilitado) {
      <button type="button" class="atajo"
              [matTooltip]="sonido.silenciado() ? 'Activar sonido' : 'Silenciar'"
              [attr.aria-label]="sonido.silenciado() ? 'Activar sonido' : 'Silenciar'"
              [attr.aria-pressed]="sonido.silenciado()"
              (click)="sonido.alternarSilencio()">
        <mat-icon fontSet="material-symbols-outlined">{{ sonido.silenciado() ? 'volume_off' : 'volume_up' }}</mat-icon>
      </button>
    }
  `,
  styles: [`
    :host { display: inline-flex; }
    .atajo {
      display: inline-flex; align-items: center; justify-content: center;
      width: 40px; height: 40px; padding: 0; border: 0; border-radius: 10px;
      background: transparent; color: inherit; cursor: pointer;
    }
    .atajo:hover { background: var(--surface-2); }
    .atajo:focus-visible { outline: none; box-shadow: var(--ring); }
  `],
})
export class AtajoSilencioComponent {
  readonly sonido = inject(SonidoService);
}
