import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import type { TipoOperacionTesoreria } from '../tipos';
import type { FiltroMini, FiltrosMini, IndicadorMini } from './mini-tablero';

/**
 * DOBLE DE PRUEBAS del mini tablero de tesorería. Solo para `*.spec.ts`: no lo importes en una pantalla.
 *
 * El mini tablero de verdad (`MiniTableroTesoreria`) pide `GET /gestion_tesoreria/v2/informes/mini`
 * en cuanto se pinta. En la prueba de una pantalla que lo incluye, esa petición queda abierta y
 * `HttpTestingController.verify()` falla aunque la pantalla esté bien. Este componente tiene el
 * MISMO selector (`app-tes-mini-tablero`) y las MISMAS entradas y salida, no pinta nada y no
 * llama a nadie. Se cambia por el de verdad antes de crear la pantalla:
 *
 *   TestBed.overrideComponent(MiPantalla, {
 *     remove: { imports: [MiniTableroTesoreria] },
 *     add: { imports: [MiniTableroTesoreriaDoble] },
 *   });
 *
 * El comportamiento real (cifras, estados de carga, 404 oculto, aviso con «Reintentar») se prueba
 * en `mini-tablero.spec.ts`, contra el componente de verdad.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-mini-tablero',
  standalone: true,
  template: '',
})
export class MiniTableroTesoreriaDoble {
  /** Las mismas entradas y salida que el componente real; aquí solo se guardan para poder comprobarlas. */
  readonly tipoOperacion = input<TipoOperacionTesoreria | null>(null);
  readonly titulo = input<string | null>(null);
  readonly indicadores = input<IndicadorMini[] | null>(null);
  readonly filtros = input<readonly FiltroMini[]>(['fechas', 'persona', 'usuario']);
  readonly ocupado = input(false);
  readonly usuarios = input<readonly string[]>([]);
  readonly filtrosCambio = output<FiltrosMini>();
}
