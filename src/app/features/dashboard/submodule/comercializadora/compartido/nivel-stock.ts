import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { NivelStock as Nivel } from '../servicios/mercados-api';

/**
 * El nivel de un artículo en una oficina, como una estantería: una casilla por unidad (hasta 20), llenas las que hay,
 * y una marca donde está el mínimo. Verde = hay de sobra, ámbar = en el mínimo o debajo, rojo = no queda.
 * Se lee de un vistazo en el tablero y en las tarjetas de venta, sin leer números.
 */
@Component({
  selector: 'app-comer-nivel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="nivel" [class]="'nivel ' + claseNivel()" role="img" [attr.aria-label]="descripcion()">
      @for (c of casillas(); track $index) {
        <span class="casilla" [class.llena]="c.llena" [class.minimo]="c.esMinimo"></span>
      }
      @if (resto() > 0) { <span class="resto">+{{ resto() }}</span> }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .nivel { display: flex; align-items: center; gap: 2px; min-height: 10px; }
    .casilla {
      flex: 1 1 0; max-width: 12px; min-width: 4px; height: 10px; border-radius: 2px;
      background: var(--surface-2, #eef1ee); border: 1px solid var(--border, #d7ddd8);
      position: relative;
    }
    .casilla.minimo::after {
      content: ''; position: absolute; right: -3px; top: -4px; bottom: -4px; width: 2px; border-radius: 1px;
      background: var(--text, #1f2a24); opacity: .55;
    }
    .ok .casilla.llena { background: var(--tsr-verde, #0b6b58); border-color: var(--tsr-verde, #0b6b58); }
    .minimo-alcanzado .casilla.llena { background: #c98a1b; border-color: #c98a1b; }
    .agotado .casilla { border-color: var(--danger-fg, #a33328); border-style: dashed; }
    .sin-movimiento .casilla { opacity: .45; }
    .resto { font-size: 11px; font-variant-numeric: tabular-nums; color: var(--muted, #5c6660); margin-left: 4px; }
    @media (prefers-reduced-motion: no-preference) { .casilla { transition: background-color .25s ease; } }
  `],
})
export class NivelComer {
  readonly stock = input.required<number>();
  readonly minimo = input<number>(0);
  readonly nivel = input<Nivel>('OK');

  private readonly capacidad = computed(() => Math.min(20, Math.max(6, this.minimo() * 2 + 2, this.stock())));

  readonly casillas = computed(() => {
    const cap = this.capacidad();
    const llenas = Math.max(0, Math.min(this.stock(), cap));
    const min = this.minimo();
    return Array.from({ length: cap }, (_, i) => ({ llena: i < llenas, esMinimo: min > 0 && i === min - 1 && min <= cap }));
  });

  readonly resto = computed(() => Math.max(0, this.stock() - this.capacidad()));

  readonly claseNivel = computed(() => {
    switch (this.nivel()) {
      case 'AGOTADO': return 'agotado';
      case 'MINIMO': return 'minimo-alcanzado';
      case 'SIN_MOVIMIENTO': return 'sin-movimiento';
      default: return 'ok';
    }
  });

  readonly descripcion = computed(() => {
    const n = this.nivel();
    if (n === 'SIN_MOVIMIENTO') return 'Nunca ha tenido unidades';
    if (n === 'AGOTADO') return 'Agotado';
    return `${this.stock()} unidades; mínimo ${this.minimo()}${n === 'MINIMO' ? ' (por reponer)' : ''}`;
  });
}
