import {
  ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';

import { ErrorApi, leerErrorApi } from '../../../autorizaciones/utiles/errores';
import { aNumero, conMiles, hoyBogota, montoAlEntrar, montoAlSalir, pesos, sumarDias } from '../../../autorizaciones/utiles/formato';
import { textoDeError } from '../../../compartido/utiles/errores-de-consulta';
import { esDia } from '../../../compartido/utiles/rangos';
import { CasoPrueba, CondicionesApi, Propuesta, ResultadoPrueba, Veredicto } from '../../servicios/condiciones-api';
import { CampoFecha } from '../../../compartido/campo-fecha/campo-fecha';

/** Espera entre la última tecla y la consulta al simulador. */
const PAUSA_MS = 300;

interface Barra {
  usado: number;
  pide: number;
  exceso: number;
  cupo: number;
  /** Anchos en % del total dibujado. */
  anchoUsado: number;
  anchoPide: number;
  anchoExceso: number;
}

/**
 * «Pruébalo con un trabajador»: fecha de ingreso, cuánto debe ya, quién lo atiende y cuánto pide →
 * HOY (con las condiciones guardadas) y CON TU CAMBIO (con lo que hay en pantalla).
 *
 * El veredicto lo da el servidor (`POST /v2/condiciones/probar`) con el mismo motor que autoriza:
 * aquí solo se arma el caso y se pinta. Se puede usar en modo solo lectura (no guarda nada).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-simulador-condiciones',
  standalone: true,
  imports: [CampoFecha, MatIconModule],
  templateUrl: './simulador.html',
  styleUrls: ['../../../../treasury/styles/tesoreria-comun.css', './simulador.css'],
})
export class SimuladorCondiciones {

  private readonly api = inject(CondicionesApi);

  /** Lo que cambió en pantalla (`null` = nada: CON TU CAMBIO = HOY). */
  readonly propuesta = input<Propuesta | null>(null);
  /** `MERCADO` | `PRESTAMO`, según la pestaña. */
  readonly tipoOperacion = input('MERCADO');
  readonly roles = input<Array<{ clave: string; etiqueta: string }>>([]);
  /** Para volver a preguntar cuando las condiciones guardadas cambian (tras guardar). */
  readonly version = input('');

  /** El rol elegido (la escalera dibuja su bono). */
  readonly rolCambio = output<string>();

  readonly pesos = pesos;
  readonly conMiles = conMiles;
  readonly textoDeError = textoDeError;

  readonly fechaIngreso = signal(sumarDias(hoyBogota(), -20));
  readonly yaDebe = signal(0);
  readonly rol = signal('');
  readonly pide = signal(0);

  readonly resultado = signal<ResultadoPrueba | null>(null);
  readonly consultando = signal(false);
  readonly error = signal<ErrorApi | null>(null);

  readonly etiquetaTipo = computed(() => (this.tipoOperacion() === 'PRESTAMO' ? 'Préstamo' : 'Mercado'));
  readonly hayCambio = computed(() => !!this.propuesta());

  readonly caso = computed<CasoPrueba>(() => ({
    tipo_operacion: this.tipoOperacion() === 'PRESTAMO' ? 'PRESTAMO' : 'MERCADO',
    fecha_ingreso: esDia(this.fechaIngreso()) ? this.fechaIngreso() : null,
    ya_debe: this.yaDebe(),
    pide: this.pide(),
    rol: this.rol(),
  }));

  /** La barra se dibuja con el veredicto que manda: con el cambio si lo hay; si no, el de hoy. */
  readonly barra = computed<Barra | null>(() => {
    const r = this.resultado();
    if (!r) return null;
    const v: Veredicto = this.hayCambio() ? r.con_cambio : r.hoy;
    const cupo = Math.max(0, (Number(v.tope) || 0) + (Number(v.bono) || 0));
    const usado = Math.max(0, Number(v.usado) || 0);
    const pide = Math.max(0, this.pide());
    const exceso = Math.max(0, usado + pide - cupo);
    const total = Math.max(cupo, usado + pide, 1);
    return {
      usado, pide, exceso, cupo,
      anchoUsado: (Math.min(usado, cupo) / total) * 100,
      anchoPide: (Math.max(0, Math.min(pide, cupo - Math.min(usado, cupo))) / total) * 100,
      anchoExceso: (exceso / total) * 100,
    };
  });

  private consulta: Subscription | null = null;
  private temporizador: ReturnType<typeof setTimeout> | null = null;
  private turno = 0;

  constructor() {
    effect(() => {
      const caso = this.caso();
      const propuesta = this.propuesta();
      this.version();
      untracked(() => this.programar(caso, propuesta));
    });
    inject(DestroyRef).onDestroy(() => {
      this.consulta?.unsubscribe();
      if (this.temporizador) clearTimeout(this.temporizador);
    });
  }

  ponerFecha(valor: string): void { this.fechaIngreso.set(valor); }

  ponerRol(valor: string): void {
    this.rol.set(valor);
    this.rolCambio.emit(valor);
  }

  entrarMonto(campo: HTMLInputElement): void {
    campo.value = montoAlEntrar(campo.value);
  }

  salirMonto(campo: HTMLInputElement, destino: 'yaDebe' | 'pide'): void {
    const n = aNumero(campo.value) ?? 0;
    campo.value = montoAlSalir(String(n));
    this[destino].set(n);
  }

  reintentar(): void {
    this.programar(this.caso(), this.propuesta(), 0);
  }

  private programar(caso: CasoPrueba, propuesta: Propuesta | null, espera = PAUSA_MS): void {
    if (this.temporizador) clearTimeout(this.temporizador);
    if (!caso.fecha_ingreso) {
      this.consulta?.unsubscribe();
      this.consultando.set(false);
      this.resultado.set(null);
      return;
    }
    this.temporizador = setTimeout(() => this.consultar(caso, propuesta), espera);
  }

  private consultar(caso: CasoPrueba, propuesta: Propuesta | null): void {
    const turno = ++this.turno;
    this.consulta?.unsubscribe();
    this.consultando.set(true);
    this.error.set(null);
    this.consulta = this.api.probar(propuesta, caso).subscribe({
      next: r => {
        if (turno !== this.turno) return;
        this.consultando.set(false);
        if (!r?.hoy || !r?.con_cambio) {
          this.resultado.set(null);
          this.error.set(leerErrorApi(null, 'El simulador respondió sin un veredicto. Inténtalo de nuevo.'));
          return;
        }
        this.resultado.set(r);
      },
      error: (e: unknown) => {
        if (turno !== this.turno) return;
        this.consultando.set(false);
        this.resultado.set(null);
        this.error.set(leerErrorApi(e, 'No se pudo probar el caso. Inténtalo de nuevo.'));
      },
    });
  }
}
