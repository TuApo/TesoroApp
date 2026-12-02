import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Observable, Subscription, forkJoin, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Cuenta, MESES, MESES_CORTOS } from '../../core/fincore.models';
import { cifra, nitCompleto, pesos, sumar } from '../../core/formato';
import { EstadosComplementarios, VistaComplementaria } from './estados-complementarios';
import { EstadosEeff, VistaEeff } from './estados-eeff';

// ── Contratos de /reportes/situacion-financiera y /reportes/resultados ─────────
interface Rubro { grupo: string; nombre: string; valor: number; }
interface Esf {
  anio: number; periodo: number; secciones: Record<string, Rubro[]>;
  total_activo: number; total_pasivo: number; patrimonio_contable: number; resultado_ejercicio: number; resultados_anteriores_sin_cerrar: number;
  total_pasivo_patrimonio: number; cuadra: boolean;
}
interface Er {
  anio: number; desde: number; hasta: number; ingresos: Rubro[]; costos: Rubro[]; gastos: Rubro[];
  total_ingresos: number; total_costos: number; utilidad_bruta: number; total_gastos: number; utilidad_neta: number;
}

type VistaEeffPadre = 'eeff-flujo' | 'eeff-patrimonio' | 'notas';
type Vista = 'situacion' | 'resultados' | VistaComplementaria | VistaEeffPadre;
const VISTAS: Vista[] = ['situacion', 'resultados', 'flujo', 'patrimonio', 'indicadores', 'eeff-flujo', 'eeff-patrimonio', 'notas'];
const TITULOS: Record<Vista, string> = {
  situacion: 'Estado de situación financiera', resultados: 'Estado de resultados', flujo: 'Estado de flujos de efectivo', patrimonio: 'Estado de cambios en el patrimonio', 'eeff-flujo': 'Flujo de efectivo parametrizado', 'eeff-patrimonio': 'Cambios en el patrimonio parametrizado', notas: 'Notas a los estados financieros', indicadores: 'Indicadores financieros',
};
/** Las tres pestañas de CUM-01 (i3-cierre): su componente recibe «flujo», «patrimonio» o «notas». */
const EEFF: Partial<Record<Vista, VistaEeff>> = { 'eeff-flujo': 'flujo', 'eeff-patrimonio': 'patrimonio', notas: 'notas' };

/** Línea del estado ya armada para pintar (y para imprimir). */
export interface LineaEstado {
  tipo: 'seccion' | 'subseccion' | 'rubro' | 'subtotal' | 'total' | 'utilidad' | 'final';
  etiqueta: string;
  /** Grupo de 2 dígitos (solo rubros): permite bajar al balance y a los movimientos. */
  grupo?: string;
  actual: number | null;
  anterior: number | null;
  /** Acción especial: el resultado del ejercicio abre el estado de resultados. */
  accion?: 'resultados';
}

/**
 * Estados financieros [REP-*]: situación financiera (a un corte) y resultados (rango de meses),
 * con comparativo del mismo corte del año anterior, análisis vertical y variaciones. Cada rubro
 * baja al balance de prueba (nivel subcuenta, filtrado por el grupo) o a sus movimientos.
 */
@Component({
  selector: 'app-fin-estados-financieros',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, EstadosComplementarios, EstadosEeff],
  templateUrl: './estados-financieros.html',
  styleUrls: ['../../styles/fin-comun.css', './estados-financieros.css'],
})
export class EstadosFinancieros {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);

  readonly cifra = cifra;
  readonly pesos = pesos;
  readonly periodosOpc = MESES_CORTOS.map((m, i) => ({ valor: i + 1, etiqueta: i === 12 ? 'Cierre (P13)' : MESES[i] }));

  private qp = this.route.snapshot.queryParamMap;
  readonly vista = signal<Vista>(VISTAS.includes(this.qp.get('vista') as Vista) ? this.qp.get('vista') as Vista : 'situacion');
  readonly complementaria = computed<VistaComplementaria | null>(() => { const v = this.vista(); return v === 'flujo' || v === 'patrimonio' || v === 'indicadores' ? v : null; });
  /** Las de corte leen hasta un mes; las demás, un rango. */
  readonly esCorte = computed(() => this.vista() === 'situacion' || this.vista() === 'indicadores');
  readonly recargaComplementaria = signal(0);
  /** Flujo, patrimonio y notas de cierre: cargan solas y no usan el reporte comparativo. */
  readonly eeff = computed<VistaEeff | null>(() => EEFF[this.vista()] ?? null);
  readonly anio = signal(entero(this.qp.get('anio'), this.ctx.anio()));
  readonly desde = signal(entero(this.qp.get('desde'), 1));
  readonly hasta = signal(entero(this.qp.get('hasta'), this.ctx.periodo()));
  readonly comparar = signal(this.qp.get('comparar') !== '0');

  readonly anios = computed(() => {
    const a = new Date().getFullYear();
    const lista = [a + 1, a, a - 1, a - 2, a - 3, a - 4];
    return lista.includes(this.anio()) ? lista : [...lista, this.anio()].sort((x, y) => y - x);
  });

  readonly esf = signal<Esf | null>(null);
  readonly esfAnterior = signal<Esf | null>(null);
  readonly er = signal<Er | null>(null);
  readonly erAnterior = signal<Er | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  private readonly plan = signal<Map<string, Cuenta>>(new Map());
  private peticion?: Subscription;

  private reporte = viewChild<ElementRef<HTMLElement>>('reporte');

  /** Lo que se pide al servidor: cambia → recarga. */
  private readonly consulta = computed(() => ({
    vista: this.vista(), anio: this.anio(), desde: Math.min(this.desde(), this.hasta()), hasta: this.hasta(), comparar: this.comparar(),
  }));

  readonly titulo = computed(() => TITULOS[this.vista()]);

  readonly corteTexto = computed(() => {
    const a = this.anio(), h = this.hasta();
    if (this.esCorte()) return h >= 12 ? `A 31 de diciembre de ${a}${h === 13 ? ' (con cierre)' : ''}` : `A ${ultimoDia(a, h)} de ${MESES[h - 1].toLowerCase()} de ${a}`;
    const d = Math.min(this.desde(), h);
    return d === 1 && h >= 12 ? `Del 1 de enero al 31 de diciembre de ${a}` : `De ${MESES[d - 1].toLowerCase()} a ${MESES[h - 1].toLowerCase()} de ${a}`;
  });

  readonly colActual = computed(() => this.etiquetaColumna(this.anio()));
  readonly colAnterior = computed(() => this.etiquetaColumna(this.anio() - 1));

  // ── Líneas de cada estado ───────────────────────────────────────────────
  readonly lineasEsf = computed<LineaEstado[]>(() => {
    const a = this.esf();
    if (!a) return [];
    const b = this.comparar() ? this.esfAnterior() : null;
    return armarEsf(a, b, this.plan());
  });

  readonly lineasEr = computed<LineaEstado[]>(() => {
    const a = this.er();
    if (!a) return [];
    const b = this.comparar() ? this.erAnterior() : null;
    return armarEr(a, b);
  });

  readonly lineas = computed(() => (this.vista() === 'situacion' ? this.lineasEsf() : this.vista() === 'resultados' ? this.lineasEr() : []));

  /** Base del análisis vertical: total activo (ESF) o ingresos ordinarios (ER). */
  readonly base = computed(() => {
    if (this.vista() === 'situacion') {
      return { actual: Number(this.esf()?.total_activo ?? 0), anterior: Number(this.esfAnterior()?.total_activo ?? 0) };
    }
    const op = (e: Er | null) => {
      if (!e) return 0;
      const ord = e.ingresos.filter(r => r.grupo === '41');
      return ord.length ? sumar(ord.map(r => r.valor)) : Number(e.total_ingresos ?? 0);
    };
    return { actual: op(this.er()), anterior: op(this.erAnterior()) };
  });

  readonly cuadre = computed(() => {
    const e = this.esf();
    if (!e) return null;
    return { cuadra: e.cuadra === true, diferencia: sumar([e.total_activo, -e.total_pasivo_patrimonio]) };
  });

  /** El ER armado por secciones debe dar la utilidad neta del servidor; si no, se avisa. */
  readonly controlEr = computed(() => {
    const e = this.er();
    if (!e) return true;
    const final = this.lineasEr().find(l => l.tipo === 'final');
    return !final || sumar([final.actual ?? 0, -e.utilidad_neta]) === 0;
  });

  readonly vacio = computed(() => {
    if (this.vista() === 'situacion') {
      const e = this.esf();
      return !!e && !Object.values(e.secciones ?? {}).some(s => s.length) && !Number(e.resultado_ejercicio) && !Number(e.resultados_anteriores_sin_cerrar);
    }
    if (this.complementaria() || this.eeff()) return false;
    const e = this.er();
    return !!e && !e.ingresos.length && !e.costos.length && !e.gastos.length;
  });

  readonly empresa = this.ctx.empresa;
  readonly nit = nitCompleto;
  readonly hoy = new Date().toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' });

  constructor() {
    this.api.cuentas().subscribe({ next: cs => this.plan.set(new Map(cs.filter(c => c.codigo.length <= 2).map(c => [c.codigo, c]))), error: () => {} });

    // El período de la barra del módulo manda (salvo la primera vez, que respeta la URL).
    let primera = true;
    effect(() => {
      const a = this.ctx.anio(), p = this.ctx.periodo();
      untracked(() => {
        if (primera) { primera = false; return; }
        this.anio.set(a);
        this.hasta.set(p);
        if (this.desde() > p) this.desde.set(1);
      });
    });

    effect(() => {
      const q = this.consulta();
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (empresa && !this.eeff()) this.cargar();
        void this.router.navigate([], {
          relativeTo: this.route, replaceUrl: true,
          queryParams: { vista: q.vista, anio: q.anio, desde: q.vista === 'situacion' || q.vista === 'indicadores' ? null : q.desde, hasta: q.hasta, comparar: q.comparar ? null : 0 },
        });
      });
    });
    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  cargar(): void {
    if (this.eeff()) return;
    const q = this.consulta();
    if (this.complementaria()) { this.peticion?.unsubscribe(); this.cargando.set(false); this.error.set(null); this.recargaComplementaria.update(n => n + 1); return; }
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    const anterior = <T>(o: Observable<T>): Observable<T | null> => (q.comparar ? o.pipe(catchError(() => of(null))) : of(null));
    if (q.vista === 'situacion') {
      this.peticion = forkJoin([
        this.api.situacionFinanciera(q.anio, q.hasta).pipe(map(r => r as unknown as Esf)),
        anterior(this.api.situacionFinanciera(q.anio - 1, q.hasta).pipe(map(r => r as unknown as Esf))),
      ]).subscribe({
        next: ([a, b]) => { this.esf.set(normalizarEsf(a)); this.esfAnterior.set(b ? normalizarEsf(b) : null); this.cargando.set(false); },
        error: e => this.fallo(e),
      });
    } else {
      this.peticion = forkJoin([
        this.api.resultados(q.anio, q.desde, q.hasta).pipe(map(r => r as unknown as Er)),
        anterior(this.api.resultados(q.anio - 1, q.desde, q.hasta).pipe(map(r => r as unknown as Er))),
      ]).subscribe({
        next: ([a, b]) => { this.er.set(normalizarEr(a)); this.erAnterior.set(b ? normalizarEr(b) : null); this.cargando.set(false); },
        error: e => this.fallo(e),
      });
    }
  }

  private fallo(e: any): void {
    this.error.set(e?.error?.message ?? 'No se pudo generar el estado financiero');
    this.cargando.set(false);
  }

  // ── Controles ────────────────────────────────────────────────────────────

  cambiarVista(v: Vista): void {
    this.vista.set(v);
  }

  cambiarDesde(v: string): void {
    const n = Number(v);
    this.desde.set(n);
    if (n > this.hasta()) this.hasta.set(n);
  }

  cambiarHasta(v: string): void {
    const n = Number(v);
    this.hasta.set(n);
    if (n < this.desde()) this.desde.set(n);
  }

  private etiquetaColumna(anio: number): string {
    const h = this.hasta();
    if (this.vista() === 'situacion') return h >= 12 ? `Dic ${anio}` : `${MESES_CORTOS[h - 1]} ${anio}`;
    const d = Math.min(this.desde(), h);
    return d === h ? `${MESES_CORTOS[h - 1]} ${anio}` : `${MESES_CORTOS[d - 1]}–${MESES_CORTOS[h - 1]} ${anio}`;
  }

  // ── Presentación ─────────────────────────────────────────────────────────

  vertical(v: number | null, base: number): string {
    if (v === null || !base) return '';
    const p = (v / base) * 100;
    return `${p.toFixed(1).replace('.', ',')} %`;
  }

  variacionAbs(l: LineaEstado): number | null {
    if (l.actual === null || l.anterior === null) return null;
    return sumar([l.actual, -l.anterior]);
  }

  variacionPct(l: LineaEstado): string {
    if (l.actual === null || l.anterior === null || !l.anterior) return l.actual && !l.anterior ? 'nuevo' : '';
    const p = ((l.actual - l.anterior) / Math.abs(l.anterior)) * 100;
    const t = Math.abs(p) >= 1000 ? '>999' : Math.abs(p).toFixed(1).replace('.', ',');
    return `${p < 0 ? '−' : p > 0 ? '+' : ''}${t} %`;
  }

  // ── Drill-down ───────────────────────────────────────────────────────────

  /** Clic en la cifra: movimientos del grupo en el panel (año actual o comparativo). */
  verMovimientos(l: LineaEstado, anterior = false): void {
    if (l.accion === 'resultados') { this.irAResultados(); return; }
    if (!l.grupo) return;
    const anio = anterior ? this.anio() - 1 : this.anio();
    const desde = this.vista() === 'situacion' ? 1 : Math.min(this.desde(), this.hasta());
    const hasta = this.hasta();
    this.panel.abrir({
      tipo: 'movimientos', cuenta: l.grupo, anio, desde, hasta,
      // El ESF es saldo acumulado; el estado de resultados excluye la cadena de cierre, y la cifra debe dar lo mismo que sus movimientos.
      acumulado: this.vista() === 'situacion', sin_cierre: this.vista() === 'resultados',
      // Igual que el ESF a diciembre o antes: sin los eslabones de cierre del año cortado (los de años anteriores siguen en el saldo).
      sin_cierre_anio: this.vista() === 'situacion',
      titulo: `${l.grupo} ${l.etiqueta} · ${this.vista() === 'situacion' ? `acumulado a ${MESES_CORTOS[hasta - 1]} ${anio}, incluye años anteriores` : `${MESES_CORTOS[desde - 1]}–${MESES_CORTOS[hasta - 1]} ${anio}`}`,
    });
  }

  /** Clic en el rubro: balance de prueba a nivel subcuenta filtrado por el grupo. */
  verEnBalance(l: LineaEstado): void {
    if (l.accion === 'resultados') { this.irAResultados(); return; }
    if (!l.grupo) return;
    const desde = this.vista() === 'situacion' ? 1 : Math.min(this.desde(), this.hasta());
    void this.router.navigate(['/dashboard/contabilidad/balance'], {
      queryParams: { anio: this.anio(), desde, hasta: this.hasta(), nivel: 6, q: l.grupo },
    });
  }

  irAResultados(): void {
    this.desde.set(1);
    this.vista.set('resultados');
  }

  // ── Impresión ────────────────────────────────────────────────────────────

  @HostListener('document:keydown', ['$event'])
  atajos(ev: KeyboardEvent): void {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'p') {
      ev.preventDefault();
      this.imprimir();
    }
  }

  /**
   * Imprime el estado en un marco aparte con una hoja de estilo de impresión propia: sin menús ni
   * controles del módulo (el contenedor desplazable del shell cortaría el reporte a una página).
   */
  imprimir(): void {
    const el = this.reporte()?.nativeElement;
    if (!el) return;
    const marco = document.createElement('iframe');
    marco.setAttribute('aria-hidden', 'true');
    Object.assign(marco.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
    document.body.appendChild(marco);
    const doc = marco.contentDocument;
    const win = marco.contentWindow;
    if (!doc || !win) { marco.remove(); return; }
    const nombre = `${this.titulo()} · ${this.empresa()?.nombre_corto ?? ''}`;
    doc.open();
    doc.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${escapar(nombre)}</title><style>${CSS_IMPRESION}</style></head><body>${el.outerHTML}</body></html>`);
    doc.close();
    setTimeout(() => {
      win.focus();
      win.print();
      setTimeout(() => marco.remove(), 1500);
    }, 200);
  }
}

// ── Armado de los estados ────────────────────────────────────────────────────

function entero(v: string | null, porDefecto: number): number {
  const n = v === null ? NaN : Number(v);
  return Number.isFinite(n) ? n : porDefecto;
}

function ultimoDia(anio: number, mes: number): number {
  return new Date(anio, Math.min(mes, 12), 0).getDate();
}

function escapar(t: string): string {
  return t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
}

function rubros(lista: unknown): Rubro[] {
  return (Array.isArray(lista) ? lista : []).map((r: any) => ({ grupo: String(r.grupo), nombre: String(r.nombre ?? ''), valor: Number(r.valor ?? 0) }));
}

function normalizarEsf(e: Esf): Esf {
  const s: Record<string, Rubro[]> = {};
  for (const [k, v] of Object.entries(e.secciones ?? {})) s[k] = rubros(v);
  return {
    ...e, secciones: s, total_activo: Number(e.total_activo ?? 0), total_pasivo: Number(e.total_pasivo ?? 0),
    patrimonio_contable: Number(e.patrimonio_contable ?? 0), resultado_ejercicio: Number(e.resultado_ejercicio ?? 0),
    resultados_anteriores_sin_cerrar: Number(e.resultados_anteriores_sin_cerrar ?? 0),
    total_pasivo_patrimonio: Number(e.total_pasivo_patrimonio ?? 0), cuadra: e.cuadra === true,
  };
}

function normalizarEr(e: Er): Er {
  return {
    ...e, ingresos: rubros(e.ingresos), costos: rubros(e.costos), gastos: rubros(e.gastos),
    total_ingresos: Number(e.total_ingresos ?? 0), total_costos: Number(e.total_costos ?? 0), utilidad_bruta: Number(e.utilidad_bruta ?? 0),
    total_gastos: Number(e.total_gastos ?? 0), utilidad_neta: Number(e.utilidad_neta ?? 0),
  };
}

/** Une los rubros del año y del comparativo por grupo (un rubro puede existir solo en uno). */
function unir(a: Rubro[], b: Rubro[] | null): LineaEstado[] {
  const m = new Map<string, LineaEstado>();
  for (const r of a) m.set(r.grupo, { tipo: 'rubro', etiqueta: r.nombre, grupo: r.grupo, actual: r.valor, anterior: b ? 0 : null });
  for (const r of b ?? []) {
    const l = m.get(r.grupo);
    if (l) l.anterior = r.valor;
    else m.set(r.grupo, { tipo: 'rubro', etiqueta: r.nombre, grupo: r.grupo, actual: 0, anterior: r.valor });
  }
  return [...m.values()].sort((x, y) => (x.grupo ?? '').localeCompare(y.grupo ?? ''));
}

function suma(ls: LineaEstado[], campo: 'actual' | 'anterior'): number | null {
  if (ls.some(l => l[campo] === null) && ls.length) return null;
  return sumar(ls.map(l => l[campo]));
}

function subtotal(etiqueta: string, ls: LineaEstado[], tipo: LineaEstado['tipo'] = 'subtotal', comparar = true): LineaEstado {
  return { tipo, etiqueta, actual: suma(ls, 'actual'), anterior: comparar ? suma(ls, 'anterior') : null };
}

const NOMBRES_SECCION: Record<string, string> = { ACTIVO: 'Activo', PASIVO: 'Pasivo', PATRIMONIO: 'Patrimonio' };

/**
 * ESF: Activo / Pasivo / Patrimonio con sus rubros (grupos de 2 dígitos). Si el plan marca los
 * grupos como corrientes o no corrientes, la sección se separa así (NIC 1 §60).
 */
export function armarEsf(a: Esf, b: Esf | null, plan: Map<string, Cuenta>): LineaEstado[] {
  const out: LineaEstado[] = [];
  const hayB = !!b;
  for (const sec of ['ACTIVO', 'PASIVO', 'PATRIMONIO']) {
    const nombre = NOMBRES_SECCION[sec];
    out.push({ tipo: 'seccion', etiqueta: nombre, actual: null, anterior: null });
    const rs = unir(a.secciones[sec] ?? [], b ? b.secciones[sec] ?? [] : null);
    const clasificable = sec !== 'PATRIMONIO' && rs.some(r => plan.get(r.grupo ?? '')?.corriente !== null && plan.get(r.grupo ?? '')?.corriente !== undefined);
    if (clasificable) {
      const partes: [string, LineaEstado[]][] = [
        [`${nombre} corriente`, rs.filter(r => plan.get(r.grupo ?? '')?.corriente === true)],
        [`${nombre} no corriente`, rs.filter(r => plan.get(r.grupo ?? '')?.corriente === false)],
        [`Otros rubros del ${nombre.toLowerCase()}`, rs.filter(r => { const c = plan.get(r.grupo ?? '')?.corriente; return c === null || c === undefined; })],
      ];
      for (const [titulo, ls] of partes) {
        if (!ls.length) continue;
        out.push({ tipo: 'subseccion', etiqueta: titulo, actual: null, anterior: null });
        out.push(...ls);
        out.push(subtotal(`Total ${titulo.toLowerCase()}`, ls, 'subtotal', hayB));
      }
    } else {
      out.push(...rs);
    }
    if (sec === 'ACTIVO') {
      out.push({ tipo: 'total', etiqueta: 'Total activo', actual: a.total_activo, anterior: b ? b.total_activo : null });
    } else if (sec === 'PASIVO') {
      out.push({ tipo: 'total', etiqueta: 'Total pasivo', actual: a.total_pasivo, anterior: b ? b.total_pasivo : null });
    } else {
      out.push({ tipo: 'rubro', etiqueta: 'Resultado del ejercicio', accion: 'resultados', actual: a.resultado_ejercicio, anterior: b ? b.resultado_ejercicio : null });
      out.push({ tipo: 'rubro', etiqueta: 'Resultados de años anteriores sin cerrar', actual: a.resultados_anteriores_sin_cerrar, anterior: b ? b.resultados_anteriores_sin_cerrar : null });
      const patrimonio = (e: Esf) => sumar([e.patrimonio_contable, e.resultado_ejercicio, e.resultados_anteriores_sin_cerrar]);
      out.push({ tipo: 'total', etiqueta: 'Total patrimonio', actual: patrimonio(a), anterior: b ? patrimonio(b) : null });
    }
  }
  out.push({ tipo: 'final', etiqueta: 'Total pasivo y patrimonio', actual: a.total_pasivo_patrimonio, anterior: b ? b.total_pasivo_patrimonio : null });
  return out;
}

/**
 * ER por naturaleza con la estructura del PUC (Decreto 2650): 41 ordinarios, 6/7 costos, 51-52
 * operacionales, 42 otros ingresos, 53 otros gastos, 54 impuesto de renta. Si el plan no separa
 * esos grupos, todo cae en la línea operacional correspondiente.
 */
export function armarEr(a: Er, b: Er | null): LineaEstado[] {
  const hayB = !!b;
  const ing = unir(a.ingresos, b ? b.ingresos : null);
  const cos = unir(a.costos, b ? b.costos : null);
  const gas = unir(a.gastos, b ? b.gastos : null);

  const hay41 = ing.some(l => l.grupo === '41');
  const ordinarios = hay41 ? ing.filter(l => l.grupo === '41') : ing;
  const otrosIng = hay41 ? ing.filter(l => l.grupo !== '41') : [];
  const hayPuc = gas.some(l => ['51', '52', '53', '54'].includes(l.grupo ?? ''));
  const operacionales = hayPuc ? gas.filter(l => l.grupo === '51' || l.grupo === '52') : gas;
  const impuesto = hayPuc ? gas.filter(l => l.grupo === '54') : [];
  const otrosGas = hayPuc ? gas.filter(l => !['51', '52', '54'].includes(l.grupo ?? '')) : [];

  const val = (ls: LineaEstado[], c: 'actual' | 'anterior') => suma(ls, c) ?? 0;
  const calc = (f: (c: 'actual' | 'anterior') => number): { actual: number; anterior: number | null } => ({ actual: f('actual'), anterior: hayB ? f('anterior') : null });

  const bruta = calc(c => sumar([val(ordinarios, c), -val(cos, c)]));
  const operacional = calc(c => sumar([bruta[c] ?? 0, -val(operacionales, c)]));
  const antesImp = calc(c => sumar([operacional[c] ?? 0, val(otrosIng, c), -val(otrosGas, c)]));
  const neta = calc(c => sumar([antesImp[c] ?? 0, -val(impuesto, c)]));

  const out: LineaEstado[] = [];
  const bloque = (titulo: string, ls: LineaEstado[], total: string) => {
    if (!ls.length) return;
    out.push({ tipo: 'seccion', etiqueta: titulo, actual: null, anterior: null });
    out.push(...ls);
    out.push(subtotal(total, ls, 'subtotal', hayB));
  };
  bloque('Ingresos de actividades ordinarias', ordinarios, 'Total ingresos ordinarios');
  bloque('Costo de ventas y de prestación de servicios', cos, 'Total costos');
  out.push({ tipo: 'utilidad', etiqueta: bruta.actual < 0 ? 'Pérdida bruta' : 'Utilidad bruta', ...bruta });
  bloque('Gastos de administración y ventas', operacionales, 'Total gastos operacionales');
  out.push({ tipo: 'utilidad', etiqueta: operacional.actual < 0 ? 'Pérdida operacional' : 'Utilidad operacional', ...operacional });
  bloque('Otros ingresos', otrosIng, 'Total otros ingresos');
  bloque('Otros gastos', otrosGas, 'Total otros gastos');
  if (otrosIng.length || otrosGas.length || impuesto.length) {
    out.push({ tipo: 'utilidad', etiqueta: antesImp.actual < 0 ? 'Pérdida antes de impuestos' : 'Utilidad antes de impuestos', ...antesImp });
  }
  bloque('Impuesto de renta y complementarios', impuesto, 'Total impuesto de renta');
  out.push({ tipo: 'final', etiqueta: neta.actual < 0 ? 'Pérdida neta del ejercicio' : 'Utilidad neta del ejercicio', ...neta });
  return out;
}

/** Hoja de estilo del marco de impresión: blanco y negro, A4, cifras tabulares. */
const CSS_IMPRESION = `
  @page { size: A4; margin: 14mm 12mm; }
  * { box-sizing: border-box; }
  body { font: 10.5pt/1.35 "Segoe UI", Roboto, Arial, sans-serif; color: #111; margin: 0; }
  .ef-no-imprimir, mat-icon, .mat-icon { display: none !important; }
  .ef-solo-impresion { display: block !important; }
  .ef-reporte { border: 0 !important; box-shadow: none !important; }
  .ef-membrete { text-align: center; margin-bottom: 14px; }
  .ef-membrete h1 { font-size: 13pt; margin: 0; text-transform: uppercase; }
  .ef-membrete p { margin: 2px 0; font-size: 9.5pt; }
  .ef-membrete .ef-membrete__titulo { font-size: 12pt; font-weight: 700; margin-top: 6px; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th { font-size: 8.5pt; text-transform: uppercase; letter-spacing: .04em; text-align: left; border-bottom: 1.5px solid #111; padding: 4px 6px; }
  th.fin-cifra, td.fin-cifra { text-align: right; white-space: nowrap; }
  td { padding: 3px 6px; border-bottom: 0.5px solid #ddd; vertical-align: top; }
  button { all: unset; }
  .ef-l--seccion td { font-weight: 800; text-transform: uppercase; padding-top: 10px; border-bottom: 0; }
  .ef-l--subseccion td { font-weight: 700; font-style: italic; border-bottom: 0; }
  .ef-l--rubro td.ef-etq { padding-left: 16px; }
  .ef-l--subtotal td { font-weight: 700; border-top: 0.5px solid #555; }
  .ef-l--total td, .ef-l--utilidad td { font-weight: 800; border-top: 1px solid #111; }
  .ef-l--final td { font-weight: 800; border-top: 1px solid #111; border-bottom: 3px double #111; font-size: 11pt; }
  .ef-cod { color: #555; font-size: 9pt; }
  .fin-mute { color: #666; }
  .ef-pie-impresion, .ef-pie-impresion.ef-solo-impresion { margin-top: 36px; display: flex !important; justify-content: space-around; font-size: 9pt; }
  .ef-pie-impresion div { border-top: 1px solid #111; padding-top: 4px; width: 30%; text-align: center; }
  .ef-nota-impresion { margin-top: 10px; font-size: 8.5pt; color: #444; }
  tr { page-break-inside: avoid; }
`;
