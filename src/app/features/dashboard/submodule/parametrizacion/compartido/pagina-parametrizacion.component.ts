import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/**
 * Marco común de cada pantalla (nieto) del módulo Parametrización.
 *
 * Uso:
 * ```html
 * <app-pagina-parametrizacion titulo="Temporales" descripcion="…" icono="apartment">
 *   <button acciones mat-icon-button (click)="recargar()"><mat-icon>refresh</mat-icon></button>
 *   <mat-tab-group> … </mat-tab-group>
 * </app-pagina-parametrizacion>
 * ```
 *
 * - `titulo`, `descripcion`, `icono` (nombre de Material Symbols) pintan la cabecera.
 * - Lo marcado con el atributo `acciones` va a la derecha de la cabecera (p. ej. «Recargar»).
 * - El resto del contenido va dentro de la tarjeta (normalmente un `mat-tab-group`).
 *
 * No usa las clases `.card-header-premium` / `.titulo` / `.subtitulo` a propósito: el tema global
 * (src/theme/acciones-pagina.css) las esconde, y aquí el título sí hace falta porque el menú del
 * módulo tiene 17 pantallas hermanas. Los colores salen de los tokens globales (src/theme/tokens.css).
 * Cortes responsivos del proyecto: 900 y 600 px.
 */
@Component({
  selector: 'app-pagina-parametrizacion',
  standalone: true,
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="pp">
      <header class="pp-cabecera">
        @if (icono()) {
          <div class="pp-icono" aria-hidden="true"><mat-icon>{{ icono() }}</mat-icon></div>
        }
        <div class="pp-textos">
          <h2 class="pp-titulo">{{ titulo() }}</h2>
          @if (descripcion()) {
            <p class="pp-descripcion">{{ descripcion() }}</p>
          }
        </div>
        <div class="pp-acciones"><ng-content select="[acciones]" /></div>
      </header>
      <div class="pp-cuerpo">
        <ng-content />
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .pp { display: flex; flex-direction: column; gap: 10px; min-width: 0; }

    .pp-cabecera {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
      padding: 2px 2px 0;
    }
    .pp-icono {
      flex: 0 0 auto;
      display: grid;
      place-items: center;
      width: 40px; height: 40px;
      border-radius: 12px;
      background: var(--mt-navy, #16284f);
      color: #fff;
    }
    .pp-icono mat-icon { font-size: 22px; width: 22px; height: 22px; }
    .pp-textos { flex: 1 1 auto; min-width: 0; }
    .pp-titulo {
      margin: 0;
      font-size: 17px;
      font-weight: 700;
      line-height: 1.3;
      letter-spacing: -0.01em;
      color: var(--text, inherit);
    }
    .pp-descripcion {
      margin: 2px 0 0;
      font-size: 13px;
      line-height: 1.45;
      color: var(--muted, inherit);
      max-width: 80ch;
    }
    .pp-acciones { flex: 0 0 auto; display: flex; align-items: center; gap: 6px; }
    .pp-acciones:empty { display: none; }

    .pp-cuerpo {
      min-width: 0;
      padding: 8px 16px 16px;
      border-radius: var(--r-lg, 12px);
      border: 1px solid var(--border, rgba(127, 127, 127, .22));
      background: var(--surface, transparent);
    }

    @media (max-width: 900px) {
      .pp-cuerpo { padding: 6px 12px 12px; }
    }
    @media (max-width: 600px) {
      .pp-icono { display: none; }
      .pp-titulo { font-size: 15px; }
      .pp-descripcion { font-size: 12px; }
      .pp-cuerpo { padding: 4px 8px 8px; border-radius: var(--r-md, 10px); }
    }
  `],
})
export class PaginaParametrizacionComponent {
  readonly titulo = input<string>('');
  readonly descripcion = input<string>('');
  readonly icono = input<string>('');
}
