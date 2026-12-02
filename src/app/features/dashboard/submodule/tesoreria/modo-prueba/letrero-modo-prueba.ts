import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Texto acordado para la ronda 2 (24-nov): lo nuevo se revisa con el equipo funcional antes de darlo por terminado. */
export const TEXTO_MODO_PRUEBA =
  'Esta pantalla está lista para revisarla con el equipo funcional; los ajustes finales se definen en la reunión.';

/**
 * Letrero «Modo prueba» de lo nuevo de tesorería (ronda 2, 24-nov; sesión tes-2). Discreto, con los tokens del tema
 * (claro y oscuro) y sin posición fija: va en el flujo de la página, así que en el celular no tapa nada.
 *
 * Es de las carpetas de tesorería (no es un componente compartido de la plataforma): comercializadora y feria
 * ponen el suyo.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-modo-prueba',
  standalone: true,
  template: `
    <p class="tmp-letrero" [class.tmp-compacto]="compacto()" role="note" [attr.aria-label]="'Modo prueba. ' + (detalle() || texto)">
      <span class="tmp-sello" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="14" height="14" focusable="false"><path fill="currentColor"
          d="M7 2v2h1v6.6L3.3 18.4A2.4 2.4 0 0 0 5.4 22h13.2a2.4 2.4 0 0 0 2.1-3.6L16 10.6V4h1V2H7zm3 2h4v7.1l1.9 3.1H8.1L10 11.1V4z"/></svg>
        Modo prueba
      </span>
      <span class="tmp-texto">{{ detalle() || texto }}</span>
    </p>
  `,
  styles: [`
    :host { display: block; }
    .tmp-letrero {
      display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px;
      margin: 0 0 12px; padding: 7px 12px;
      border: 1px dashed var(--violet-border, #DDD6FE); border-radius: 8px;
      background: var(--violet-bg, #EDE9FE); color: var(--text, #0F1B2D);
      font-size: 0.82rem; line-height: 1.4;
    }
    .tmp-compacto { margin: 6px 0; padding: 4px 10px; font-size: 0.78rem; }
    .tmp-sello {
      display: inline-flex; align-items: center; gap: 4px; flex: none;
      color: var(--violet-fg, #6D28D9); font-weight: 700; letter-spacing: 0.01em; text-transform: uppercase;
      font-size: 0.72rem;
    }
    .tmp-texto { min-width: 0; overflow-wrap: anywhere; color: var(--text-2, inherit); }
  `],
})
export class LetreroModoPrueba {
  /** Texto propio de la pantalla; sin él, el acordado para la ronda 2. */
  readonly detalle = input<string>('');
  /** Más bajito, para meterlo dentro de una tarjeta o de una opción. */
  readonly compacto = input(false);

  readonly texto = TEXTO_MODO_PRUEBA;
}
