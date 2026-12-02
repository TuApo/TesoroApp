import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { NgxEchartsDirective } from 'ngx-echarts';

import { ThemeService } from '@/app/core/services/theme.service';
import { provideEchartsTema } from '@/app/shared/utils/echarts-tema';
import { aNumero, conMiles, montoAlEntrar, montoAlSalir, pesos } from '../../../autorizaciones/utiles/formato';
import {
  ProblemaTramo, agregarTramo, cambiarHasta, cambiarTope, etiquetaTramo, problemasDeTramos, quitarTramo, topeEnDia,
} from '../../edicion';
import { graficaEscalera } from '../../grafica-escalera';
import type { BonoTope, LimitesCondiciones, TramoTope } from '../../servicios/condiciones-api';

interface FilaEscalera {
  tramo: TramoTope;
  indice: number;
  numero: string;
  ultimo: boolean;
  /** Tope guardado en el día en que empieza este tramo, si es distinto del actual. */
  antes: number | null;
  problemaHasta: string | null;
  problemaTope: string | null;
}

/**
 * «Escalera de topes»: la gráfica por tramo (Tope · Bono · Antes) y la tabla editable
 * «Del día X al día Y → puede sacar hasta $Z», con agregar y quitar tramos, más los bonos que suman.
 *
 * No guarda nada: emite la escalera nueva y el padre arma la propuesta. Los «desde» se derivan solos
 * (`edicion.ts`), así que no se pueden crear huecos ni solapes desde aquí.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-escalera',
  standalone: true,
  imports: [MatIconModule, NgxEchartsDirective],
  providers: [provideEchartsTema()],
  templateUrl: './escalera.html',
  styleUrls: ['../../../../treasury/styles/tesoreria-comun.css', './escalera.css'],
})
export class EscaleraTopes {

  private readonly tema = inject(ThemeService);

  readonly tramos = input.required<TramoTope[]>();
  readonly tramosAntes = input<TramoTope[] | null>(null);
  readonly bonos = input<BonoTope[]>([]);
  readonly bonosAntes = input<BonoTope[] | null>(null);
  /** Rol de quien atiende en el simulador: decide la barra «Bono». */
  readonly rol = input('');
  readonly limites = input<LimitesCondiciones | null>(null);
  readonly puedeEditar = input(false);
  readonly angosto = input(false);
  /** Mensajes del servidor sobre la escalera (de `/revisar`). */
  readonly avisos = input<string[]>([]);

  readonly cambioTramos = output<TramoTope[]>();
  readonly cambioBonos = output<BonoTope[]>();

  readonly pesos = pesos;
  readonly conMiles = conMiles;

  readonly grafica = computed(() =>
    graficaEscalera(this.tramos(), this.tramosAntes(), this.bonos(), this.rol(), { oscuro: this.tema.esOscuro(), angosto: this.angosto() }));

  readonly problemas = computed<ProblemaTramo[]>(() => problemasDeTramos(this.tramos(), this.limites()));

  readonly filas = computed<FilaEscalera[]>(() => {
    const tramos = this.tramos();
    const antes = this.tramosAntes();
    const problemas = this.problemas();
    const primeroSinCupo = tramos[0]?.tope === 0;
    return tramos.map((tramo, indice) => {
      const previo = antes ? topeEnDia(antes, tramo.desde_dias) : null;
      return {
        tramo,
        indice,
        numero: primeroSinCupo && indice === 0 ? '–' : String(primeroSinCupo ? indice : indice + 1),
        ultimo: indice === tramos.length - 1,
        antes: previo !== null && previo !== tramo.tope ? previo : null,
        problemaHasta: problemas.find(p => p.indice === indice && p.campo === 'hasta')?.mensaje ?? null,
        problemaTope: problemas.find(p => p.indice === indice && p.campo === 'tope')?.mensaje ?? null,
      };
    });
  });

  readonly resumenGrafica = computed(() =>
    this.tramos().map(t => `${etiquetaTramo(t)}: ${t.tope ? pesos(t.tope) : 'sin cupo'}`).join('; '));

  // ── Tramos ────────────────────────────────────────────────────────────────────────────────────

  ponerHasta(indice: number, texto: string): void {
    const limpio = texto.trim();
    const n = limpio === '' ? null : Math.trunc(Number(limpio));
    this.cambioTramos.emit(cambiarHasta(this.tramos(), indice, n !== null && Number.isFinite(n) ? n : null));
  }

  entrarMonto(campo: HTMLInputElement): void {
    campo.value = montoAlEntrar(campo.value);
  }

  ponerTope(indice: number, campo: HTMLInputElement): void {
    const n = aNumero(campo.value);
    campo.value = montoAlSalir(campo.value);
    if (n === null) {
      campo.value = conMiles(this.tramos()[indice]?.tope ?? 0);
      return;
    }
    this.cambioTramos.emit(cambiarTope(this.tramos(), indice, n));
  }

  agregar(): void {
    this.cambioTramos.emit(agregarTramo(this.tramos()));
  }

  quitar(indice: number): void {
    this.cambioTramos.emit(quitarTramo(this.tramos(), indice));
  }

  // ── Bonos ─────────────────────────────────────────────────────────────────────────────────────

  ponerValorBono(indice: number, campo: HTMLInputElement): void {
    const n = aNumero(campo.value);
    campo.value = montoAlSalir(campo.value);
    if (n === null) {
      campo.value = conMiles(this.bonos()[indice]?.valor ?? 0);
      return;
    }
    this.cambioBonos.emit(this.bonos().map((b, i) => (i === indice ? { ...b, valor: n } : { ...b })));
  }

  alternarBono(indice: number): void {
    this.cambioBonos.emit(this.bonos().map((b, i) => (i === indice ? { ...b, activo: !b.activo } : { ...b })));
  }

  aQuien(b: BonoTope): string {
    if (b.tipo_sujeto === 'ROL') return `Si lo atiende el rol ${b.sujeto ?? '—'}`;
    const desde = b.min_dias ?? null;
    const hasta = b.max_dias ?? null;
    if (desde !== null && hasta !== null) return `A todos, del día ${desde} al ${hasta}`;
    if (desde !== null) return `A todos, desde el día ${desde}`;
    return 'A todos';
  }

  bonoCambiado(indice: number): boolean {
    const antes = this.bonosAntes()?.[indice];
    const ahora = this.bonos()[indice];
    return !!antes && !!ahora && (antes.valor !== ahora.valor || antes.activo !== ahora.activo);
  }
}
