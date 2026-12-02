import { ChangeDetectionStrategy, Component, HostListener, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { forkJoin, of } from 'rxjs';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { LineaImpuesto, ResultadoImpuestos, Tercero } from '../../core/fincore.models';
import { fechaCorta, hoyIso, leerMonto, pesos, sumar } from '../../core/formato';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';

/** Concepto de impuesto tal como lo arma el servidor desde el catálogo concepto_impuesto. */
interface Concepto {
  codigo: string;
  nombre: string;
  tipo: string;
  prefijo_parametro: string;
  cuenta: string | null;
  aplica_a: string[];
  condicion: unknown;
}

type EstadoLinea = 'aplica' | 'no-aplica' | 'no-calculable';
interface Paso { texto: string; tipo: 'normal' | 'sub' | 'no' | 'warn' | 'valor'; }

interface FilaComparacion {
  concepto: string;
  nombre: string;
  a: LineaImpuesto | undefined;
  b: LineaImpuesto | undefined;
  cambia: boolean;
}

const OPERACIONES: { codigo: string; nombre: string }[] = [
  { codigo: 'COMPRA', nombre: 'Compra de bienes' },
  { codigo: 'SERVICIO', nombre: 'Servicios' },
  { codigo: 'HONORARIO', nombre: 'Honorarios' },
  { codigo: 'COMPRA_GRAVADA', nombre: 'Compra gravada con IVA' },
  { codigo: 'SERVICIO_GRAVADO', nombre: 'Servicio gravado con IVA' },
  { codigo: 'VENTA_GRAVADA', nombre: 'Venta gravada' },
  { codigo: 'VENTA_REDUCIDA', nombre: 'Venta con tarifa reducida' },
  { codigo: 'RETIRO_BANCARIO', nombre: 'Retiro o pago bancario (GMF)' },
];

/** Ejemplos que muestran el efecto de las vigencias de 2026 (base de compras 27 UVT hasta el 30-jun, 10 UVT desde el 1-jul). */
const ATAJOS: { etiqueta: string; fecha: string; fechaB?: string; tipo: string; base: string }[] = [
  { etiqueta: 'Compra $600.000 · 15-jun-2026', fecha: '2026-06-15', tipo: 'COMPRA', base: '600.000' },
  { etiqueta: 'Compra $600.000 · 15-jul-2026', fecha: '2026-07-15', tipo: 'COMPRA', base: '600.000' },
  { etiqueta: 'Comparar 15-jun vs 15-jul', fecha: '2026-06-15', fechaB: '2026-07-15', tipo: 'COMPRA', base: '600.000' },
  { etiqueta: 'Servicio $200.000 · 15-jul-2026', fecha: '2026-07-15', tipo: 'SERVICIO', base: '200.000' },
  { etiqueta: 'Honorarios $3.000.000', fecha: '2026-07-15', tipo: 'HONORARIO', base: '3.000.000' },
];

function estadoLinea(l: LineaImpuesto): EstadoLinea {
  if (!l.calculable) return 'no-calculable';
  return l.aplica ? 'aplica' : 'no-aplica';
}

function tarifaTexto(t: number | null): string {
  return t === null || t === undefined ? '—' : `${String(t).replace('.', ',')} %`;
}

function mensaje(e: unknown, defecto = 'No se pudo simular'): string {
  const x = e as { status?: number; error?: { message?: string } | string | null };
  if (x?.status === 0) return 'No hay conexión con el servicio de contabilidad';
  if (x?.error && typeof x.error === 'object' && x.error.message) return x.error.message;
  if (typeof x?.error === 'string' && x.error) return x.error;
  return defecto;
}

/**
 * Tarjeta de un concepto del resultado: estado (aplica / no aplica / no calculable), cifras,
 * explicación paso a paso y parámetros usados (cada uno abre su vista previa).
 */
@Component({
  selector: 'app-fin-imp-linea',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  template: `
    @let l = linea();
    <article class="fin-card imp-linea" [attr.data-estado]="estado()">
      <header class="imp-linea__cab">
        <div class="imp-linea__titulo">
          <strong>{{ l.nombre }}</strong>
          <span class="fin-mono fin-mute">{{ l.concepto }} · {{ l.tipo }}</span>
        </div>
        @switch (estado()) {
          @case ('aplica') { <span class="fin-chip fin-chip--ok"><mat-icon>check_circle</mat-icon> Aplica</span> }
          @case ('no-aplica') { <span class="fin-chip"><mat-icon>do_not_disturb_on</mat-icon> No aplica</span> }
          @case ('no-calculable') { <span class="fin-chip fin-chip--warn"><mat-icon>pending</mat-icon> NO CALCULABLE</span> }
        }
      </header>

      @if (l.pendiente) {
        <div class="fin-aviso fin-aviso--warn"><mat-icon>pending_actions</mat-icon><span>{{ l.pendiente }}</span></div>
      }

      <dl class="imp-linea__cifras">
        <div><dt>Base</dt><dd>{{ pesos(l.base) }}</dd></div>
        <div><dt>Base mínima</dt><dd>{{ l.base_minima ? pesos(l.base_minima) : 'Sin mínimo' }}</dd></div>
        <div><dt>Tarifa</dt><dd>{{ tarifa(l.tarifa) }}</dd></div>
        <div class="imp-linea__valor"><dt>Valor</dt><dd>{{ estado() === 'no-calculable' ? '—' : pesos(l.valor) }}</dd></div>
      </dl>

      <details class="imp-exp" [open]="!compacto()">
        <summary><mat-icon>format_list_numbered</mat-icon> Explicación paso a paso</summary>
        <ol class="imp-pasos">
          @for (p of pasos(); track $index) { <li [attr.data-tipo]="p.tipo">{{ p.texto }}</li> }
        </ol>
      </details>

      @if (l.parametros.length) {
        <div class="imp-params">
          <span class="imp-params__t">Parámetros usados</span>
          @for (p of l.parametros; track p.clave) {
            <button type="button" class="imp-param" (click)="parametro.emit(p.clave)" [matTooltip]="(p.norma ?? 'Sin norma registrada') + ' · clic para ver sus vigencias'">
              <span class="fin-mono">{{ p.clave }}</span>
              <span class="imp-param__meta">{{ p.version ? 'v' + p.version : 'sin versión' }}{{ p.alcance ? ' · ' + p.alcance : '' }}</span>
              <strong>{{ p.valor ?? 'pendiente' }}</strong>
            </button>
          }
        </div>
      }

      @if (l.cuenta || tieneCondicion()) {
        <footer class="imp-linea__pie">
          @if (l.cuenta) {
            <button type="button" class="fin-enlace" (click)="cuenta.emit(l.cuenta)"><mat-icon>account_tree</mat-icon> Cuenta <span class="fin-mono">{{ l.cuenta }}</span></button>
          }
          @if (tieneCondicion()) {
            <button type="button" class="fin-enlace" (click)="probar.emit(l.concepto)" matTooltip="Abrir la condición de este concepto en el sandbox de reglas con estos datos">
              <mat-icon>rule</mat-icon> Probar la condición
            </button>
          }
        </footer>
      }
    </article>`,
  styleUrls: ['../../styles/fin-comun.css', './impuestos.css'],
})
export class LineaImpuestoCard {
  readonly linea = input.required<LineaImpuesto>();
  readonly compacto = input(false);
  readonly tieneCondicion = input(false);
  readonly parametro = output<string>();
  readonly cuenta = output<string>();
  readonly probar = output<string>();

  readonly pesos = pesos;
  readonly tarifa = tarifaTexto;
  readonly estado = computed(() => estadoLinea(this.linea()));

  /** Clasifica las líneas de la explicación del servidor para darles peso visual. */
  readonly pasos = computed<Paso[]>(() => this.linea().explicacion.map(t => {
    if (t.startsWith('  ·')) return { texto: t.replace(/^\s*·\s*/, ''), tipo: 'sub' as const };
    if (t.startsWith('No calculable')) return { texto: t, tipo: 'warn' as const };
    if (t.startsWith('No aplica')) return { texto: t, tipo: 'no' as const };
    if (t.startsWith('Valor:')) return { texto: t, tipo: 'valor' as const };
    return { texto: t, tipo: 'normal' as const };
  }));
}

/**
 * Simulador tributario [PAR-10][IMP-*]: calcula retenciones e impuestos de una operación con los
 * parámetros vigentes en su fecha y explica cada cifra. No registra nada. "Comparar fechas" corre
 * la misma operación en dos fechas para ver el efecto de las vigencias.
 */
@Component({
  selector: 'app-fin-impuestos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, SelectorTercero, LineaImpuestoCard],
  templateUrl: './impuestos.html',
  styleUrls: ['../../styles/fin-comun.css', './impuestos.css'],
})
export class SimuladorImpuestos {
  private api = inject(FincoreApi);
  private ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly atajos = ATAJOS;
  readonly pesos = pesos;
  readonly fechaCorta = fechaCorta;
  readonly tarifa = tarifaTexto;
  readonly estadoLinea = estadoLinea;

  // ── Formulario ───────────────────────────────────────────────────────────
  readonly conceptos = signal<Concepto[]>([]);
  readonly fecha = signal(hoyIso());
  readonly tipo = signal('COMPRA');
  readonly baseTexto = signal('');
  readonly modo = signal<'tercero' | 'supuesto'>('supuesto');
  readonly terceroId = signal<string | null>(null);
  readonly tercero = signal<Tercero | null>(null);
  readonly declarante = signal(true);
  readonly autorretenedor = signal(false);
  readonly excluidos = signal<string[]>([]);
  readonly comparar = signal(false);
  readonly fechaB = signal('');

  // ── Resultado ────────────────────────────────────────────────────────────
  readonly resA = signal<ResultadoImpuestos | null>(null);
  readonly resB = signal<ResultadoImpuestos | null>(null);
  readonly fechaA = signal('');
  readonly fechaBUsada = signal('');
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);

  readonly base = computed(() => leerMonto(this.baseTexto()));

  readonly operaciones = computed(() => {
    const usados = new Set(this.conceptos().flatMap(c => c.aplica_a ?? []));
    if (!usados.size) return OPERACIONES;
    const conocidas = OPERACIONES.filter(o => usados.has(o.codigo));
    const otras = [...usados].filter(u => !OPERACIONES.some(o => o.codigo === u)).map(u => ({ codigo: u, nombre: u.replace(/_/g, ' ').toLowerCase() }));
    return [...conocidas, ...otras];
  });

  /** Conceptos que el motor evaluará para el tipo de operación elegido. */
  readonly aplicables = computed(() => this.conceptos().filter(c => !c.aplica_a?.length || c.aplica_a.includes(this.tipo())));

  readonly valido = computed(() => {
    const b = this.base();
    return b !== null && b >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(this.fecha()) && (!this.comparar() || /^\d{4}-\d{2}-\d{2}$/.test(this.fechaB()))
      && (this.modo() === 'supuesto' || !!this.terceroId())
      // Sin catálogo de conceptos (falló la carga) decide el servidor; con catálogo, al menos uno elegido.
      && (!this.conceptos().length || this.aplicables().some(c => !this.excluidos().includes(c.codigo)));
  });

  readonly comparacion = computed<FilaComparacion[] | null>(() => {
    const a = this.resA(), b = this.resB();
    if (!a || !b) return null;
    const codigos = [...new Set([...a.lineas, ...b.lineas].map(l => l.concepto))];
    return codigos.map(c => {
      const la = a.lineas.find(l => l.concepto === c), lb = b.lineas.find(l => l.concepto === c);
      const cambia = !la || !lb || estadoLinea(la) !== estadoLinea(lb) || Number(la.valor) !== Number(lb.valor);
      return { concepto: c, nombre: (la ?? lb)?.nombre ?? c, a: la, b: lb, cambia };
    });
  });

  /** Advertencias de una o de las dos fechas, sin repetir. */
  readonly advertencias = computed(() => [...new Set([...(this.resA()?.advertencias ?? []), ...(this.resB()?.advertencias ?? [])])]);

  readonly diferenciaTotal = computed(() => {
    const a = this.resA(), b = this.resB();
    return a && b ? sumar([b.total_retenciones, -a.total_retenciones]) : 0;
  });

  constructor() {
    const qp = this.route.snapshot.queryParamMap;
    if (/^\d{4}-\d{2}-\d{2}$/.test(qp.get('fecha') ?? '')) this.fecha.set(qp.get('fecha') ?? hoyIso());
    if (qp.get('tipo')) this.tipo.set(qp.get('tipo') ?? 'COMPRA');
    if (qp.get('base')) this.baseTexto.set(qp.get('base') ?? '');

    // Los conceptos y las tarifas pueden cambiar por empresa: al cambiar se recarga y se recalcula.
    effect(() => {
      const id = this.ctx.empresaId();
      untracked(() => {
        if (!id) return;
        this.api.conceptosImpuesto().subscribe({ next: cs => this.conceptos.set(cs as unknown as Concepto[]), error: () => this.conceptos.set([]) });
        if (this.resA()) this.simular();
      });
    });
  }

  // ── Formulario ───────────────────────────────────────────────────────────

  cambiarTipo(t: string): void {
    this.tipo.set(t);
    this.excluidos.set([]);
  }

  alternarConcepto(codigo: string): void {
    const x = this.excluidos();
    this.excluidos.set(x.includes(codigo) ? x.filter(c => c !== codigo) : [...x, codigo]);
  }

  elegirTercero(t: Tercero | null): void {
    this.tercero.set(t);
  }

  cambiarModo(m: 'tercero' | 'supuesto'): void {
    this.modo.set(m);
  }

  alternarComparar(v: boolean): void {
    this.comparar.set(v);
    if (v && !this.fechaB()) {
      // Por defecto, un mes después de la fecha A.
      const [a, m, d] = this.fecha().split('-').map(Number);
      const f = new Date(Date.UTC(a, m, Math.min(d, 28)));
      this.fechaB.set(f.toISOString().substring(0, 10));
    }
  }

  usarAtajo(a: (typeof ATAJOS)[number]): void {
    this.fecha.set(a.fecha);
    this.tipo.set(a.tipo);
    this.baseTexto.set(a.base);
    this.modo.set('supuesto');
    this.declarante.set(true);
    this.autorretenedor.set(false);
    this.excluidos.set([]);
    this.comparar.set(!!a.fechaB);
    if (a.fechaB) this.fechaB.set(a.fechaB);
    this.simular();
  }

  private cuerpo(fecha: string): Record<string, unknown> {
    const aplicables = this.aplicables().map(c => c.codigo);
    const elegidos = aplicables.filter(c => !this.excluidos().includes(c));
    return {
      fecha,
      tipo_operacion: this.tipo(),
      base: this.base(),
      tercero_id: this.modo() === 'tercero' ? this.terceroId() : null,
      declarante: this.modo() === 'supuesto' ? this.declarante() : null,
      autorretenedor: this.modo() === 'supuesto' ? this.autorretenedor() : null,
      conceptos: elegidos.length === aplicables.length ? null : elegidos,
    };
  }

  simular(): void {
    if (!this.valido() || this.cargando()) return;
    const fA = this.fecha(), fB = this.comparar() ? this.fechaB() : '';
    this.cargando.set(true);
    this.error.set(null);
    forkJoin([
      this.api.simularImpuestos(this.cuerpo(fA)),
      fB ? this.api.simularImpuestos(this.cuerpo(fB)) : of(null),
    ]).subscribe({
      next: ([a, b]) => {
        this.resA.set(a);
        this.resB.set(b);
        this.fechaA.set(fA);
        this.fechaBUsada.set(fB);
        this.cargando.set(false);
      },
      error: e => { this.cargando.set(false); this.error.set(mensaje(e)); },
    });
  }

  limpiar(): void {
    this.resA.set(null);
    this.resB.set(null);
    this.error.set(null);
  }

  // ── Resultado ────────────────────────────────────────────────────────────

  nombreOperacion(codigo: string): string {
    return this.operaciones().find(o => o.codigo === codigo)?.nombre ?? codigo;
  }

  /** "Aplica · $ 15.000", "No aplica", "No calculable" para la tabla comparativa. */
  resumenLinea(l: LineaImpuesto | undefined): string {
    if (!l) return 'No evaluado';
    const e = estadoLinea(l);
    if (e === 'no-calculable') return 'No calculable';
    if (e === 'no-aplica') return 'No aplica';
    return pesos(l.valor);
  }

  tieneCondicion(codigo: string): boolean {
    const c = this.conceptos().find(x => x.codigo === codigo);
    return !!c && c.condicion !== null && c.condicion !== undefined;
  }

  verParametro(clave: string): void {
    this.panel.abrir({ tipo: 'parametro', clave });
  }

  verCuenta(codigo: string): void {
    this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  /** Lleva la condición del concepto al sandbox de reglas con los datos de esta simulación. */
  probarCondicion(codigo: string): void {
    const c = this.conceptos().find(x => x.codigo === codigo);
    if (!c) return;
    const t = this.modo() === 'tercero' ? this.tercero() : null;
    const datos = {
      tercero: t
        ? { declarante: t.declarante, autorretenedor: t.autorretenedor, gran_contribuyente: t.gran_contribuyente, responsable_iva: t.responsable_iva,
            tipo_persona: t.tipo_persona, regimen: t.regimen }
        : { declarante: this.declarante(), autorretenedor: this.autorretenedor(), gran_contribuyente: false, responsable_iva: true, tipo_persona: 'JURIDICA', regimen: null },
      operacion: { tipo: this.tipo(), base: this.base() ?? 0 },
    };
    void this.router.navigate(['/dashboard/contabilidad/reglas'], {
      queryParams: { regla: JSON.stringify(c.condicion), datos: JSON.stringify(datos), origen: c.nombre },
    });
  }

  @HostListener('document:keydown', ['$event'])
  teclas(ev: KeyboardEvent): void {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
      ev.preventDefault();
      this.simular();
    }
  }
}
