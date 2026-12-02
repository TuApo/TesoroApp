import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { compacto, fechaCorta, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (FlujoPredictivoService, frente IA) ──────────────────
type Escenario = 'esperado' | 'prudente' | 'por_vencimiento';
interface Semana { semana: number; desde: string; hasta: string; salidas: number; entradas: Record<Escenario, number | null>; saldo_final: Record<Escenario, number | null>; deficit: Record<Escenario, boolean | null> }
interface Supuesto { codigo: string; texto: string; valor: unknown; ajustable: boolean }
interface DocCartera { nombre: string; documento: string; vencimiento: string; saldo: number; dias_mora: number; modelo: string; prob_cobro_en_horizonte: number | null; semana_prudente: number | null; semana_vencimiento: number | null }
interface Proyeccion {
  naturaleza: string; aviso: string; modelo: string; hay_modelo: boolean; corte: string; desde: string; hasta: string;
  hechos: { saldo_inicial_libros: number; cartera_abierta: number; documentos_cartera: number }; cartera_esperada_en_horizonte: number | null;
  semanas: Semana[]; saldo_final: Record<Escenario, number | null>; calidad_modelo: Record<string, number>; cartera: DocCartera[];
  partidas: { categoria: string; tipo: string; fecha: string; valor: number; descripcion: string; naturaleza: string }[]; sin_estimar: string[]; supuestos: Supuesto[];
}
interface Backtest { corte: string; semanas: number; cobrado_real: number; wape: Record<Escenario, number | null>; sesgo: Record<Escenario, number | null>; nota: string }

const ESCENARIOS: { clave: Escenario; titulo: string; ayuda: string; color: string }[] = [
  { clave: 'esperado', titulo: 'Esperado', ayuda: 'Cada documento ponderado por la probabilidad de cobrarse en cada semana, según cómo ha pagado el cliente.', color: 'var(--info-fg, #2563eb)' },
  { clave: 'prudente', titulo: 'Prudente', ayuda: 'Cada documento se cobra el día en que, según su historia, ya se habría cobrado el 80 % (o el cuantil elegido).', color: 'var(--warn-fg, #b45309)' },
  { clave: 'por_vencimiento', titulo: 'Por vencimiento', ayuda: 'Todo se cobra al vencer y lo vencido en la primera semana: el supuesto optimista de Tesorería.', color: 'var(--muted, #64748b)' },
];

/**
 * Flujo de caja predictivo [TES-06]: tres escenarios de cobro de cartera sobre el flujo programado de Tesorería, con los
 * supuestos siempre a la vista, lo que es HECHO separado de lo PROYECTADO, lo que quedó sin estimar y el error que tuvo
 * el modelo en el pasado (backtest). Nada de esto es un hecho ni un compromiso de pago.
 */
@Component({
  selector: 'app-fin-flujo-predictivo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './flujo-predictivo.html',
  styleUrls: ['../../styles/fin-comun.css', '../causacion-ia/causacion-ia.css', './flujo-predictivo.css'],
})
export class FlujoPredictivo {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  readonly pesos = pesos;
  readonly compacto = compacto;
  readonly fecha = fechaCorta;
  readonly escenarios = ESCENARIOS;

  readonly semanas = signal(13);
  /** null = el de la empresa (parámetro ia.flujo_predictivo). */
  readonly cuantil = signal<number | null>(null);
  readonly datos = signal<Proyeccion | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly corteBacktest = signal(haceMeses(3));
  readonly backtest = signal<Backtest | null>(null);
  readonly probando = signal(false);

  /** Trayectorias del saldo por escenario para un gráfico SVG sencillo (viewBox 0..600 × 0..180). */
  /** Sin modelo solo existe el escenario por vencimiento: el esperado y el prudente no se muestran. */
  readonly visibles = computed(() => ESCENARIOS.filter(e => this.datos()?.hay_modelo || e.clave === 'por_vencimiento'));

  readonly grafico = computed(() => {
    const d = this.datos();
    if (!d?.semanas.length) return null;
    const esc = this.visibles();
    const valores = d.semanas.flatMap(s => esc.map(e => Number(s.saldo_final[e.clave]))).concat(Number(d.hechos.saldo_inicial_libros));
    const min = Math.min(...valores, 0), max = Math.max(...valores, 1);
    const n = d.semanas.length, x = (i: number) => (i / n) * 580 + 10, y = (v: number) => 170 - ((v - min) / (max - min || 1)) * 160;
    const lineas = esc.map(e => ({
      ...e, puntos: [`${x(0)},${y(Number(d.hechos.saldo_inicial_libros))}`, ...d.semanas.map((s, i) => `${x(i + 1)},${y(Number(s.saldo_final[e.clave]))}`)].join(' '),
    }));
    return { lineas, cero: y(0), min, max };
  });

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId(), s = this.semanas(), q = this.cuantil();
      untracked(() => { if (empresa) this.cargar(s, q); });
    });
  }

  cargar(semanas = this.semanas(), cuantil = this.cuantil()): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.get<Proyeccion>('/ia/flujo-predictivo', { semanas, cuantil_prudente: cuantil }).subscribe({
      next: d => { this.datos.set(d); this.cargando.set(false); },
      error: e => { this.error.set(mensajeError(e)); this.cargando.set(false); },
    });
  }

  probar(): void {
    this.probando.set(true);
    this.api.get<Backtest>('/ia/flujo-predictivo/backtest', { corte: this.corteBacktest(), semanas: 8 }).subscribe({
      next: b => { this.backtest.set(b); this.probando.set(false); },
      error: e => { this.error.set(mensajeError(e)); this.probando.set(false); },
    });
  }

  etiqueta(t: string): string { return t.replaceAll('_', ' ').toLowerCase(); }

  pct(x: number | null | undefined): string {
    return x == null ? '—' : `${Math.round(Number(x) * 1000) / 10} %`;
  }
}

function haceMeses(n: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() - n);
  d.setDate(d.getDate() - (d.getDay() + 6) % 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
