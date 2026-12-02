import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

import { TemporadaService } from '../../../../../../core/services/temporada.service';

/**
 * Sección «Temporadas» de Preferencias: lo mismo que el panel de la Estrella, en un lugar fijo
 * para quien ya ocultó los adornos y no ve la Estrella. La elección religiosa se guarda solo en
 * este dispositivo y nunca se envía al servidor (PLAN-NAVIDAD-2026.md §3).
 */
@Component({
  selector: 'app-pref-temporada',
  standalone: true,
  imports: [MatSlideToggleModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cfg-card">
      <div class="cfg-card__head">
        <h2 class="cfg-card__title">Temporadas</h2>
        <p class="cfg-card__hint">
          @if (temporada.activa(); as t) {
            Ahora: {{ t.nombre }}. La paleta de colores se queda; los adornos y el contenido religioso son opcionales.
          } @else {
            No hay temporada activa. Estas opciones aplican cuando empiece la próxima.
          }
        </p>
      </div>

      @if (temporada.activa(); as t) {
        <div class="fila">
          <span class="fila__texto">
            <span class="fila__titulo">Adornos animados</span>
            <span class="fila__desc">Luces y figuras de {{ t.nombre }} sobre la plataforma.</span>
          </span>
          <mat-slide-toggle aria-label="Adornos animados" [checked]="temporada.adornos()"
                            (change)="temporada.ponerAdornos($event.checked)" />
        </div>
      }

      <div class="fila">
        <span class="fila__texto">
          <span class="fila__titulo">Contenido religioso</span>
          <span class="fila__desc">Pesebre, versículo del día y novena. Se guarda solo en este dispositivo.</span>
        </span>
        <mat-slide-toggle aria-label="Contenido religioso" [checked]="temporada.religioso()"
                          (change)="temporada.ponerReligioso($event.checked)" />
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .cfg-card {
      background: var(--cfg-surface, var(--surface)); border: 1px solid var(--cfg-border, var(--border));
      border-radius: var(--cfg-radius, 16px); padding: 20px; margin-bottom: 16px;
    }
    .cfg-card__head { margin-bottom: 6px; }
    .cfg-card__title { font-size: 1.05rem; font-weight: 700; color: var(--cfg-ink, var(--text)); margin: 0; }
    .cfg-card__hint { margin: 4px 0 0; font-size: .83rem; color: var(--cfg-muted, var(--muted)); }
    .fila {
      display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
      padding: 14px 0; border-top: 1px solid var(--cfg-border, var(--border)); margin-top: 10px;
    }
    .fila:last-child { padding-bottom: 0; }
    .fila__texto { display: flex; flex-direction: column; min-width: 0; flex: 1 1 200px; }
    .fila__titulo { font-weight: 600; color: var(--cfg-ink, var(--text)); font-size: .92rem; }
    .fila__desc { font-size: .8rem; color: var(--cfg-muted, var(--muted)); }
    @media (max-width: 600px) { .cfg-card { padding: 16px; } }
  `],
})
export class PrefTemporadaComponent {
  readonly temporada = inject(TemporadaService);
}
