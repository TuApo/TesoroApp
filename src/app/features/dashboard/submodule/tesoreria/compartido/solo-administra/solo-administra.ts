import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/**
 * Aviso de «esto es solo para quien administra tesorería». Lo muestran las pantallas cuyos
 * endpoints exigen esa capacidad cuando el servidor responde 403: quién puede lo decide el
 * servidor (roles configurables), así que aquí no se nombra ni se comprueba ningún rol.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-solo-administra',
  standalone: true,
  imports: [MatIconModule],
  template: `
    <div class="aviso" role="alert">
      <mat-icon>lock</mat-icon>
      <div>
        <p class="titulo">Esta pantalla es solo para quien administra tesorería</p>
        <p class="detalle">
          Tu usuario no tiene permiso para {{ que() }}. Si lo necesitas, pídelo a la persona que administra
          tesorería.
        </p>
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .aviso {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      padding: 18px;
      margin-bottom: 16px;
      border: 1px solid var(--border-strong);
      border-left: 3px solid var(--warning, #b7791f);
      border-radius: 10px;
      background: var(--warn-bg);
      color: var(--text);
    }
    mat-icon { flex: none; }
    .titulo { margin: 0 0 4px; font-weight: 700; font-size: 15px; }
    .detalle { margin: 0; font-size: 14px; line-height: 1.5; color: var(--text-2); }
  `],
})
export class SoloAdministra {
  /** Qué se quería hacer, en infinitivo: «ver los retirados con saldo». */
  readonly que = input('ver esta información');
}
