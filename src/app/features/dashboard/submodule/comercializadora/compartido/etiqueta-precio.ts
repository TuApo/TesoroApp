import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { conMiles } from '../utiles/formato';

/**
 * La etiqueta de góndola: el rótulo amarillo con el precio, como en la estantería de un supermercado. Es el sello
 * visual de la Comercializadora: sale en la vitrina, en la ficha del producto, en los combos y en la caja de la
 * oficina, siempre igual, para que el precio se encuentre de un vistazo.
 *
 * El amarillo y la tinta son FIJOS (no cambian con el tema), como un rótulo impreso: en oscuro sigue siendo amarillo
 * con letra negra. El signo va pequeño y arriba; los miles con punto (150.000), igual que en el resto de la app.
 */
@Component({
  selector: 'app-comer-etiqueta',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="et" [class]="'et ' + tamano()" [attr.aria-label]="'Precio ' + texto() + ' pesos'">
      <span class="et-signo" aria-hidden="true">$</span><span class="et-valor" aria-hidden="true">{{ texto() }}</span>
      @if (nota()) { <span class="et-nota" aria-hidden="true">{{ nota() }}</span> }
    </span>
  `,
  styles: [`
    :host { display: inline-block; }
    .et {
      --et-fondo: #FFD43B; --et-tinta: #17150B; --et-borde: #E0B400;
      position: relative; display: inline-flex; align-items: flex-start; gap: 1px;
      padding: 4px 10px 4px 18px; border-radius: 4px 7px 7px 4px;
      background: var(--et-fondo); color: var(--et-tinta); border: 1px solid var(--et-borde);
      font-family: var(--font-sans); font-weight: 800; line-height: 1; letter-spacing: -0.02em;
      font-variant-numeric: tabular-nums; box-shadow: 0 1px 0 rgb(0 0 0 / .08);
      white-space: nowrap;
    }
    /* El hueco de la etiqueta (de donde se cuelga en el riel). */
    .et::before {
      content: ''; position: absolute; left: 6px; top: 50%; width: 6px; height: 6px; margin-top: -3px; border-radius: 50%;
      background: rgb(0 0 0 / .28); box-shadow: inset 0 1px 1px rgb(0 0 0 / .25);
    }
    .et-signo { font-size: .55em; margin-top: .12em; font-weight: 800; }
    .et-valor { font-size: 1em; }
    .et-nota {
      align-self: center; margin-left: 6px; padding-left: 6px; border-left: 1px solid rgb(0 0 0 / .22);
      font-size: 10.5px; font-weight: 700; letter-spacing: .02em; text-transform: uppercase;
    }
    .chica { font-size: 15px; padding: 3px 8px 3px 16px; }
    .chica::before { left: 5px; width: 5px; height: 5px; margin-top: -2.5px; }
    .normal { font-size: 19px; }
    .grande { font-size: 30px; padding: 6px 14px 6px 24px; border-radius: 5px 9px 9px 5px; }
    .grande::before { left: 8px; width: 8px; height: 8px; margin-top: -4px; }
  `],
})
export class EtiquetaPrecio {
  readonly precio = input.required<number | string | null | undefined>();
  readonly tamano = input<'chica' | 'normal' | 'grande'>('normal');
  /** Texto corto al lado del precio (p. ej. «c/u»). */
  readonly nota = input<string>('');

  readonly texto = computed(() => {
    const t = conMiles(this.precio() as number);
    return t === '' ? '0' : t;
  });
}
