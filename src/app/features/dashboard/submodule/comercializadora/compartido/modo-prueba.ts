import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/**
 * Letrero «Modo prueba» de la Comercializadora renovada (ronda 2, 24-nov-2026). Va en cada pantalla nueva o rehecha
 * mientras el equipo funcional la revisa; se quita cuando la reunión dé el visto bueno.
 *
 * Discreto a propósito: una franja delgada con los colores «violeta» del tema (no se confunde con alertas de stock,
 * que son verde/ámbar/rojo), legible en claro y oscuro y que en el celular no tapa nada (fluye con la página).
 */
@Component({
  selector: 'app-comer-modo-prueba',
  standalone: true,
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="mp" role="note">
      <mat-icon aria-hidden="true">science</mat-icon>
      <span><b>Modo prueba</b> · {{ texto() }}</span>
    </p>
  `,
  styles: [`
    :host { display: block; }
    .mp {
      display: flex; align-items: flex-start; gap: 8px; margin: 0 0 14px; padding: 7px 12px;
      border-radius: 10px; border: 1px dashed var(--violet-border, #DDD6FE);
      background: var(--violet-bg, #EDE9FE); color: var(--violet-fg, #6D28D9);
      font-size: 12.5px; line-height: 1.45;
    }
    .mp mat-icon { flex: none; font-size: 17px; width: 17px; height: 17px; margin-top: 1px; }
    .mp b { font-weight: 750; }
  `],
})
export class ModoPruebaComer {
  readonly texto = input('Esta pantalla está lista para revisarla con el equipo funcional; los ajustes finales se definen en la reunión.');
}
