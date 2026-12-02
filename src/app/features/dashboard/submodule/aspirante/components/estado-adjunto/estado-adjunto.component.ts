import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

type Tono = 'ok' | 'falta' | 'rojo' | 'neutro';

/**
 * Chip de estado de un adjunto: «Cargado» (true), «Falta» (false) o «Sin dato» (null: no se
 * pudo saber). Solo informa; esta versión del módulo no sube archivos.
 *
 *   <app-aspirante-estado-adjunto etiqueta="Hoja de vida" [estado]="store.adjuntos().hoja_de_vida" />
 *   <app-aspirante-estado-adjunto etiqueta="Foto" [estado]="..." [enRojo]="true" />   (cuenta y falta: rojo)
 *
 * `enRojo`: el adjunto es una pregunta de InscripcionCampos (foto, documento) y falta: se pinta
 * en rojo y dice «Falta» aunque el estado no se sepa.
 */
@Component({
  selector: 'app-aspirante-estado-adjunto',
  standalone: true,
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="ea" [attr.data-tono]="tono()" [attr.title]="ayuda() || null">
      <mat-icon aria-hidden="true">{{ icono() }}</mat-icon>
      @if (etiqueta()) {
        <span class="ea__etiqueta">{{ etiqueta() }}:</span>
      }
      <span class="ea__estado">{{ texto() }}</span>
    </span>
  `,
  styles: [`
    :host { display: inline-flex; max-width: 100%; }
    .ea {
      display: inline-flex; align-items: center; gap: 4px; max-width: 100%;
      padding: 2px 10px 2px 6px; border-radius: 999px; border: 1px solid var(--border-strong);
      background: var(--surface-3); color: var(--text-2); font-size: 12px; line-height: 18px;
    }
    .ea mat-icon { font-size: 16px; width: 16px; height: 16px; flex: none; }
    .ea__etiqueta { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ea__estado { white-space: nowrap; }
    .ea[data-tono='ok'] { background: var(--ok-bg); border-color: var(--ok-border); color: var(--ok-fg); }
    .ea[data-tono='falta'] { background: var(--warn-bg); border-color: var(--warn-border); color: var(--warn-fg); }
    .ea[data-tono='rojo'] { background: var(--danger-bg); border-color: var(--danger-border); color: var(--danger-fg); font-weight: 600; }
  `],
})
export class EstadoAdjuntoComponent {
  /** Nombre del adjunto ('Hoja de vida'). Vacío = solo el estado. */
  readonly etiqueta = input<string>('');
  /** true = cargado · false = falta · null/undefined = sin dato. */
  readonly estado = input<boolean | null | undefined>(null);
  /** Texto de ayuda (tooltip nativo). */
  readonly ayuda = input<string>('');
  /** Falta y cuenta en el avance (InscripcionCampos): rojo. */
  readonly enRojo = input<boolean>(false);

  readonly tono = computed<Tono>(() => {
    if (this.enRojo() && this.estado() !== true) return 'rojo';
    return this.estado() === true ? 'ok' : this.estado() === false ? 'falta' : 'neutro';
  });
  readonly icono = computed(() => (this.tono() === 'ok' ? 'check_circle' : this.tono() === 'neutro' ? 'help_outline' : 'error_outline'));
  readonly texto = computed(() => (this.tono() === 'ok' ? 'Cargado' : this.tono() === 'neutro' ? 'Sin dato' : 'Falta'));
}
