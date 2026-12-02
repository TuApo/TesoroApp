import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';

import { ErrorApi, leerErrorApi } from '../../../autorizaciones/utiles/errores';
import { fechaCorta, pesos } from '../../../autorizaciones/utiles/formato';
import { SaldosApi, UltimoDesprendible } from '../../servicios/saldos-api';
import { LetreroModoPrueba } from '../../../modo-prueba/letrero-modo-prueba';

/**
 * «Saldo con tesorería según el último desprendible» (requisito T11, reunión del 20-nov).
 *
 * Lee del PDF del último desprendible de nómina el bloque «Detalle de Préstamos» (saldo anterior,
 * adelantos, descuento y SALDO TOTAL FINAL) y el descuento del fondo de empleados, y lo pone al
 * lado de lo que tiene tesorería. Solo muestra: no cambia el saldo de nadie (eso es la carga de
 * saldos). Si el servidor todavía no tiene la consulta (404), lo dice sin romper la pantalla.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-saldo-desprendible',
  standalone: true,
  imports: [MatIconModule, LetreroModoPrueba],
  templateUrl: './saldo-desprendible.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../../compartido/estilos/estructura.css',
    './saldo-desprendible.css',
  ],
})
export class SaldoDesprendible {

  private readonly api = inject(SaldosApi);

  /** Cédula a consultar (con o sin la X). Cambiarla vuelve a consultar. */
  readonly cedula = input<string | null>(null);

  readonly pesos = pesos;
  readonly fechaCorta = fechaCorta;

  readonly cargando = signal(false);
  readonly resultado = signal<UltimoDesprendible | null>(null);
  readonly error = signal<ErrorApi | null>(null);

  readonly detalle = computed(() => this.resultado()?.desprendible ?? null);
  readonly tesoreria = computed(() => this.resultado()?.tesoreria ?? null);
  readonly comparacion = computed(() => this.resultado()?.comparacion ?? null);
  /** El fondo de empleados que la «deuda» de tesorería suma por sus dos columnas. */
  readonly fondoEnTesoreria = computed(() => {
    const t = this.tesoreria();
    return t ? Number(t.fondos) + Number(t.fondo) : 0;
  });
  /** La deuda que resta cupo no es solo el saldo: hay más columnas sumando (fondo de empleados, mercados…). */
  readonly deudaDistintaDelSaldo = computed(() => {
    const t = this.tesoreria();
    return !!t && Number(t.deuda_total) !== Number(t.saldos);
  });
  readonly noDisponibleEnServidor = computed(() => this.error()?.estado === 404 && !this.error()?.codigo);

  private consulta: Subscription | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.consulta?.unsubscribe());
    effect(() => {
      const cedula = (this.cedula() ?? '').trim();
      untracked(() => this.consultar(cedula));
    });
  }

  reintentar(): void {
    this.consultar((this.cedula() ?? '').trim());
  }

  private consultar(cedula: string): void {
    this.consulta?.unsubscribe();
    this.resultado.set(null);
    this.error.set(null);
    if (!cedula) {
      this.cargando.set(false);
      return;
    }
    this.cargando.set(true);
    this.consulta = this.api.ultimoDesprendible(cedula).subscribe({
      next: r => {
        this.cargando.set(false);
        this.resultado.set(r ?? null);
      },
      error: (e: unknown) => {
        this.cargando.set(false);
        this.error.set(leerErrorApi(e, 'No se pudo leer el último desprendible. Inténtalo de nuevo.'));
      },
    });
  }
}
