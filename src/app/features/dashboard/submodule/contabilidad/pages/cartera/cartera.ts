import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NgxEchartsDirective } from 'ngx-echarts';
import type { ECElementEvent, EChartsOption } from 'echarts';
import { Subscription, forkJoin } from 'rxjs';
import Swal from 'sweetalert2';

import { provideEchartsTema } from '@/app/shared/utils/echarts-tema';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { cifra, compacto, fechaCorta, hoyIso, pesos, sumar } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import { exportarExcel, FilaExcel, normalizar } from '../balance/exportar-excel';
import { DeterioroCartera } from './deterioro';

// ── Contrato del backend (CarteraService.edades) ─────────────────────────────

type TipoCartera = 'CXC' | 'CXP';
type Rango = 'CORRIENTE' | '1_30' | '31_60' | '61_90' | '91_180' | '181_360' | 'MAS_360';
type FiltroRango = Rango | 'VENCIDA' | null;
type Orden = 'total' | 'mora' | 'nombre';

interface FilaTercero extends Record<Rango, number> {
  tercero_id: string | null;
  nombre: string;
  documento: string | null;
  total: number;
  documentos: number;
  max_mora: number;
}

interface DocCartera {
  tercero_id: string | null;
  nombre: string;
  documento: string;
  /** Cuenta de cartera donde vive el saldo (1305xx, 2205xx, 2335xx…) y comprobante que originó el documento. */
  cuenta?: string | null;
  entry_id?: string | null;
  fecha: string;
  vencimiento: string;
  dias_mora: number;
  rango: Rango;
  saldo: number;
}

interface Edades {
  tipo: TipoCartera;
  corte: string;
  totales: Record<Rango, number>;
  total: number;
  terceros: FilaTercero[];
  documentos: DocCartera[];
}

/** Rangos de edad [§9.C] con su color (de verde a rojo oscuro: la mora "calienta"). */
const RANGOS: { clave: Rango; nombre: string; color: string }[] = [
  { clave: 'CORRIENTE', nombre: 'Corriente', color: '#10B981' },
  { clave: '1_30', nombre: '1–30', color: '#84CC16' },
  { clave: '31_60', nombre: '31–60', color: '#EAB308' },
  { clave: '61_90', nombre: '61–90', color: '#F59E0B' },
  { clave: '91_180', nombre: '91–180', color: '#F97316' },
  { clave: '181_360', nombre: '181–360', color: '#EF4444' },
  { clave: 'MAS_360', nombre: '> 360', color: '#991B1B' },
];

/** Cuenta por defecto del drill-down si el servidor no dijo en cuál vive el documento. */
const CUENTA_CARTERA: Record<TipoCartera, string> = { CXC: '1305', CXP: '2205' };

/**
 * Cartera por edades [CXC-*][CXP-*] leída del libro, a una fecha de corte: barras apiladas por rango,
 * tabla por tercero con los rangos como columnas (clic → sus documentos con días de mora; clic en un
 * documento → sus movimientos en el panel lateral), top de deudores/acreedores y Excel.
 */
@Component({
  selector: 'app-fin-cartera',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, NgxEchartsDirective, DeterioroCartera],
  providers: [provideEchartsTema()],
  templateUrl: './cartera.html',
  styleUrls: ['../../styles/fin-comun.css', './cartera.css'],
})
export class Cartera {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private destroyRef = inject(DestroyRef);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly fecha = fechaCorta;
  readonly rangos = RANGOS;

  readonly tipo = signal<TipoCartera>('CXC');
  /** Pestaña: la cartera por edades (CxC / CxP) o el deterioro NIIF 9 de la CxC (?vista=deterioro). */
  readonly vista = signal<'edades' | 'deterioro'>('edades');
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  readonly corte = signal(hoyIso());
  readonly datos = signal<Record<TipoCartera, Edades | null>>({ CXC: null, CXP: null });
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly texto = signal('');
  readonly filtroRango = signal<FiltroRango>(null);
  readonly orden = signal<Orden>('total');
  readonly expandidos = signal<Set<string>>(new Set());
  readonly exportando = signal(false);
  /** Oculta las columnas de rangos sin saldo (la banda de composición sigue mostrando los siete). */
  readonly ocultarVacios = signal(true);
  /** Pantalla angosta (≤ 600 px): la gráfica usa etiquetas cortas y leyenda desplazable. */
  readonly angosto = signal(medir());
  private peticion?: Subscription;

  readonly actual = computed(() => this.datos()[this.tipo()]);
  readonly esCxc = computed(() => this.tipo() === 'CXC');
  readonly nombreTipo = computed(() => (this.esCxc() ? 'Cuentas por cobrar' : 'Cuentas por pagar'));
  readonly rol = computed(() => (this.esCxc() ? 'deudores' : 'acreedores'));

  /** Documentos agrupados por tercero (la clave '' agrupa los que no tienen tercero). */
  private docsPorTercero = computed(() => {
    const m = new Map<string, DocCartera[]>();
    for (const d of this.actual()?.documentos ?? []) {
      const k = d.tercero_id ?? '';
      const l = m.get(k);
      if (l) l.push(d); else m.set(k, [d]);
    }
    for (const l of m.values()) l.sort((a, b) => b.dias_mora - a.dias_mora);
    return m;
  });

  readonly resumen = computed(() => {
    const d = this.actual();
    if (!d) return null;
    const total = Number(d.total ?? 0);
    const corriente = Number(d.totales.CORRIENTE ?? 0);
    const vencida = sumar(RANGOS.filter(r => r.clave !== 'CORRIENTE').map(r => d.totales[r.clave]));
    const aFavor = sumar(d.documentos.filter(x => x.saldo < 0).map(x => x.saldo));
    const peor = d.documentos.reduce<DocCartera | null>((m, x) => (!m || x.dias_mora > m.dias_mora ? x : m), null);
    return {
      total, corriente, vencida, aFavor, peor,
      pctCorriente: total ? (corriente / total) * 100 : 0,
      pctVencida: total ? (vencida / total) * 100 : 0,
      terceros: d.terceros.length, documentos: d.documentos.length,
    };
  });

  /** Mayor mora de la cartera (solo si hay mora real): su fila se resalta. */
  readonly moraMaxima = computed(() => Math.max(0, ...(this.actual()?.terceros ?? []).map(t => Number(t.max_mora ?? 0))));

  /** Composición por rango: barra 100 % y leyenda con cifras. */
  readonly composicion = computed(() => {
    const d = this.actual();
    if (!d) return [];
    const positivos = RANGOS.map(r => Math.max(0, Number(d.totales[r.clave] ?? 0)));
    const base = positivos.reduce((a, b) => a + b, 0) || 1;
    return RANGOS.map((r, i) => ({ ...r, valor: Number(d.totales[r.clave] ?? 0), pct: (positivos[i] / base) * 100 }));
  });

  readonly filas = computed(() => {
    const d = this.actual();
    if (!d) return [];
    const q = normalizar(this.texto());
    const fr = this.filtroRango();
    let fs = d.terceros.filter(t => {
      if (q && !normalizar(`${t.nombre} ${t.documento ?? ''}`).includes(q)) return false;
      if (fr === 'VENCIDA') return RANGOS.some(r => r.clave !== 'CORRIENTE' && Number(t[r.clave]) !== 0);
      if (fr) return Number(t[fr]) !== 0;
      return true;
    });
    const o = this.orden();
    fs = [...fs].sort((a, b) => o === 'mora' ? b.max_mora - a.max_mora || b.total - a.total
      : o === 'nombre' ? a.nombre.localeCompare(b.nombre, 'es') : b.total - a.total);
    return fs;
  });

  /** Totales de lo filtrado (pie de la tabla). */
  readonly totalesFiltrados = computed(() => {
    const fs = this.filas();
    const t = {} as Record<Rango | 'total' | 'documentos', number>;
    for (const r of RANGOS) t[r.clave] = sumar(fs.map(f => f[r.clave]));
    t.total = sumar(fs.map(f => f.total));
    t.documentos = fs.reduce((a, f) => a + Number(f.documentos ?? 0), 0);
    return t;
  });

  readonly top = computed(() => {
    const ts = [...(this.actual()?.terceros ?? [])].filter(t => t.total > 0).sort((a, b) => b.total - a.total).slice(0, 6);
    const total = Math.max(1, this.resumen()?.total ?? 1);
    const max = Math.max(1, ...ts.map(t => t.total));
    return ts.map(t => ({ ...t, participacion: (t.total / total) * 100, ancho: Math.max(3, (t.total / max) * 100) }));
  });

  /** Barras apiladas por rango: los 10 terceros de mayor saldo. */
  /** Rangos que se pintan como columnas: los que tienen saldo (o el filtrado), salvo que se pidan todos. */
  readonly rangosVisibles = computed(() => {
    const d = this.actual();
    if (!d || !this.ocultarVacios()) return RANGOS;
    const fr = this.filtroRango();
    const vis = RANGOS.filter(r => Number(d.totales[r.clave] ?? 0) !== 0 || d.terceros.some(t => Number(t[r.clave]) !== 0) || fr === r.clave);
    return vis.length ? vis : RANGOS.slice(0, 1);
  });
  readonly rangosOcultos = computed(() => RANGOS.filter(r => !this.rangosVisibles().includes(r)).map(r => r.nombre));
  readonly columnas = computed(() => this.rangosVisibles().length + 4);

  readonly grafica = computed<EChartsOption | null>(() => {
    const d = this.actual();
    if (!d || !d.terceros.length) return null;
    const angosto = this.angosto();
    const ts = [...d.terceros].sort((a, b) => b.total - a.total).slice(0, 10).reverse();
    return {
      grid: { left: 4, right: angosto ? 8 : 16, top: angosto ? 34 : 30, bottom: 4, containLabel: true },
      legend: { type: angosto ? 'scroll' : 'plain', top: 0, left: 0, right: 0, itemWidth: 10, itemHeight: 8, textStyle: { fontSize: 11 }, data: RANGOS.map(r => r.nombre) },
      tooltip: {
        trigger: 'axis', axisPointer: { type: 'shadow' },
        valueFormatter: v => pesos(Number(v)),
      },
      xAxis: {
        type: 'value',
        axisLabel: { formatter: (v: number) => compacto(v).replace('$ ', ''), hideOverlap: true },
        splitNumber: angosto ? 3 : 5,
        splitLine: { lineStyle: { type: 'dashed', opacity: 0.5 } },
      },
      yAxis: {
        type: 'category', data: ts.map(t => t.nombre), axisTick: { show: false },
        axisLabel: { width: angosto ? 92 : 150, overflow: 'truncate', fontSize: angosto ? 10 : 11 },
      },
      series: RANGOS.map(r => ({
        name: r.nombre, type: 'bar' as const, stack: 'edad', barMaxWidth: 18, cursor: 'pointer',
        itemStyle: { color: r.color }, emphasis: { focus: 'series' as const },
        data: ts.map(t => Math.round(Number(t[r.clave] ?? 0) * 100) / 100),
      })),
    };
  });

  /** Ids de los terceros en la gráfica, en el mismo orden (para el clic). */
  private idsGrafica = computed(() => [...(this.actual()?.terceros ?? [])].sort((a, b) => b.total - a.total).slice(0, 10).reverse().map(t => t.tercero_id ?? ''));

  constructor() {
    if (this.route.snapshot.queryParamMap.get('vista') === 'deterioro') { this.vista.set('deterioro'); this.mostrarPestanaActiva(); }
    if (typeof matchMedia !== 'undefined') {
      const mq = matchMedia('(max-width: 600px)');
      const oir = () => this.angosto.set(mq.matches);
      mq.addEventListener('change', oir);
      this.destroyRef.onDestroy(() => mq.removeEventListener('change', oir));
    }

    // El corte sigue al período del contexto: hoy si es el mes en curso; si no, el último día del período.
    effect(() => {
      const r = this.ctx.rangoPeriodo();
      untracked(() => {
        const hoy = hoyIso();
        this.corte.set(hoy >= r.desde && hoy <= r.hasta ? hoy : r.hasta);
      });
    });

    effect(() => {
      const empresa = this.ctx.empresaId();
      const corte = this.corte();
      untracked(() => { if (empresa) this.cargar(corte); });
    });

    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  cargar(corte = this.corte()): void {
    if (!corte) return;
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = forkJoin({ CXC: this.api.carteraEdades('CXC', corte), CXP: this.api.carteraEdades('CXP', corte) }).subscribe({
      next: r => {
        this.datos.set({ CXC: normalizarEdades(r.CXC), CXP: normalizarEdades(r.CXP) });
        this.cargando.set(false);
      },
      error: e => { this.error.set(mensajeError(e, 'No se pudo calcular la cartera por edades')); this.cargando.set(false); },
    });
  }

  /** En móvil las pestañas se desplazan de lado: la activa se trae a la vista sin mover la página. */
  private mostrarPestanaActiva(): void {
    if (typeof window === 'undefined') return;
    setTimeout(() => {
      const el = this.host.nativeElement.querySelector<HTMLElement>('.cr-pestana.activa');
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
    }, 60);
  }

  elegirVista(v: 'edades' | 'deterioro'): void {
    this.mostrarPestanaActiva();
    if (v === this.vista()) return;
    this.vista.set(v);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { vista: v === 'deterioro' ? 'deterioro' : null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  elegirTipo(t: TipoCartera): void {
    this.elegirVista('edades');
    this.mostrarPestanaActiva();
    if (t === this.tipo()) return;
    this.tipo.set(t);
    this.expandidos.set(new Set());
    this.filtroRango.set(null);
  }

  cambiarCorte(v: string): void {
    if (v && /^\d{4}-\d{2}-\d{2}$/.test(v)) this.corte.set(v);
  }

  corteHoy(): void { this.corte.set(hoyIso()); }
  corteFinPeriodo(): void { this.corte.set(this.ctx.rangoPeriodo().hasta); }

  alternarRango(r: FiltroRango): void {
    this.filtroRango.update(a => (a === r ? null : r));
  }

  // ── Expandir / drill-down ──────────────────────────────────────────────────

  clave(t: { tercero_id: string | null }): string { return t.tercero_id ?? ''; }

  expandido(t: FilaTercero): boolean { return this.expandidos().has(this.clave(t)); }

  alternar(t: FilaTercero): void {
    const k = this.clave(t);
    this.expandidos.update(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  }

  expandirTodo(abrir: boolean): void {
    this.expandidos.set(abrir ? new Set(this.filas().map(t => this.clave(t))) : new Set());
  }

  docsDe(t: FilaTercero): DocCartera[] {
    const docs = this.docsPorTercero().get(this.clave(t)) ?? [];
    const fr = this.filtroRango();
    if (fr === 'VENCIDA') return docs.filter(d => d.rango !== 'CORRIENTE');
    return fr ? docs.filter(d => d.rango === fr) : docs;
  }

  teclaFila(ev: KeyboardEvent, t: FilaTercero): void {
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); this.alternar(t); }
  }

  verTercero(t: { tercero_id: string | null; nombre: string }, ev?: Event): void {
    ev?.stopPropagation();
    if (t.tercero_id) this.panel.abrir({ tipo: 'tercero', id: t.tercero_id, titulo: t.nombre });
  }

  /** Movimientos de la cuenta del documento para ese tercero, desde el mes del documento hasta el corte. */
  verDocumento(d: DocCartera): void {
    const cuenta = d.cuenta || CUENTA_CARTERA[this.tipo()];
    const [ac, mc] = this.corte().split('-').map(Number);
    const [ad, md] = (d.fecha ?? this.corte()).split('-').map(Number);
    const anio = ad < ac ? ad : ac;
    const desde = ad === anio ? md : 1;
    const hasta = anio === ac ? mc : 12;
    this.panel.abrir({
      tipo: 'movimientos', cuenta, anio, desde, hasta: Math.max(desde, hasta), tercero: d.tercero_id,
      titulo: `${d.documento} · ${cuenta} · ${d.nombre}`,
    });
  }

  /** Comprobante que originó el documento (factura, nota…). */
  verOrigen(d: DocCartera, ev?: Event): void {
    ev?.stopPropagation();
    if (d.entry_id) this.panel.abrir({ tipo: 'comprobante', id: d.entry_id, titulo: `Origen de ${d.documento}` });
  }

  verMayorMora(): void {
    const p = this.resumen()?.peor;
    if (!p) return;
    const t = this.actual()?.terceros.find(x => (x.tercero_id ?? '') === (p.tercero_id ?? ''));
    if (!t) return;
    this.texto.set('');
    this.filtroRango.set(null);
    this.expandidos.update(s => new Set(s).add(this.clave(t)));
    this.irAFila(this.clave(t));
  }

  clicGrafica(ev: ECElementEvent): void {
    const id = this.idsGrafica()[Number(ev.dataIndex)];
    if (id === undefined) return;
    const t = this.actual()?.terceros.find(x => (x.tercero_id ?? '') === id);
    if (!t) return;
    const rango = RANGOS.find(r => r.nombre === ev.seriesName)?.clave ?? null;
    this.texto.set('');
    if (rango && this.filtroRango() && this.filtroRango() !== rango) this.filtroRango.set(null);
    this.expandidos.update(s => new Set(s).add(id));
    this.irAFila(id);
  }

  private irAFila(id: string): void {
    setTimeout(() => {
      const fila = this.host.nativeElement.querySelector<HTMLElement>(`[data-tercero="${CSS.escape(id)}"]`);
      fila?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      fila?.focus({ preventScroll: true });
    }, 30);
  }

  // ── Excel ──────────────────────────────────────────────────────────────────

  async exportar(): Promise<void> {
    const d = this.actual();
    if (!d) return;
    this.exportando.set(true);
    try {
      const filas: FilaExcel[] = [];
      for (const t of this.filas()) {
        filas.push({ celdas: [t.nombre, t.documento ?? '', t.documentos, ...RANGOS.map(r => num(t[r.clave])), num(t.total), t.max_mora], estilo: 'grupo' });
        for (const x of this.docsDe(t)) {
          filas.push({
            celdas: [`${x.documento}${x.cuenta ? ' · ' + x.cuenta : ''} · ${fechaCorta(x.fecha)} → vence ${fechaCorta(x.vencimiento)}`, '', '',
              ...RANGOS.map(r => (r.clave === x.rango ? num(x.saldo) : null)), num(x.saldo), x.dias_mora],
            sangria: 1,
          });
        }
      }
      const tot = this.totalesFiltrados();
      filas.push({ celdas: ['Total', '', tot.documentos, ...RANGOS.map(r => tot[r.clave]), tot.total, null], estilo: 'total' });
      const filtros = [this.texto() ? `búsqueda «${this.texto()}»` : '', this.filtroRango() ? `rango ${this.nombreRango(this.filtroRango())}` : ''].filter(Boolean).join(' · ');
      const emp = this.ctx.empresa();
      await exportarExcel({
        archivo: `Cartera ${d.tipo} ${d.corte}`,
        hoja: 'Edades',
        titulo: `Cartera por edades · ${this.nombreTipo()}`,
        subtitulos: [emp ? `${emp.razon_social} · NIT ${emp.nit}-${emp.dv}` : '', `Corte: ${fechaCorta(d.corte)}`, filtros ? `Filtro: ${filtros}` : ''].filter(Boolean),
        columnas: [
          { titulo: 'Tercero / documento', ancho: 46 }, { titulo: 'NIT', ancho: 16 }, { titulo: 'Docs', ancho: 7 },
          ...RANGOS.map(r => ({ titulo: r.nombre, cifra: true, ancho: 16 })),
          { titulo: 'Total', cifra: true, ancho: 18 }, { titulo: 'Días de mora', ancho: 12 },
        ],
        filas,
        columnaSangria: 0,
      });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo generar el Excel', text: String((e as Error)?.message ?? e) });
    } finally {
      this.exportando.set(false);
    }
  }

  // ── Presentación ───────────────────────────────────────────────────────────

  nombreRango(r: FiltroRango): string {
    if (r === 'VENCIDA') return 'Vencida';
    return RANGOS.find(x => x.clave === r)?.nombre ?? '';
  }

  colorRango(r: Rango): string {
    return RANGOS.find(x => x.clave === r)?.color ?? 'transparent';
  }

  /** Tono del chip de días de mora. */
  tonoMora(dias: number): string {
    if (dias <= 0) return 'fin-chip fin-chip--ok';
    if (dias <= 30) return 'fin-chip fin-chip--info';
    if (dias <= 90) return 'fin-chip fin-chip--warn';
    return 'fin-chip fin-chip--danger';
  }

  textoMora(dias: number): string {
    if (dias < 0) return `vence en ${-dias} d`;
    if (dias === 0) return 'vence hoy';
    return `${dias} d de mora`;
  }

  pct(v: number): string {
    return `${(Math.round(v * 10) / 10).toString().replace('.', ',')} %`;
  }

  pctDe(v: number, total: number): string {
    return total ? this.pct((v / total) * 100) : '—';
  }
}

function medir(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(max-width: 600px)').matches;
}

function num(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** Números seguros (el backend manda BigDecimal como número; el día de mora como entero). */
function normalizarEdades(r: Record<string, any>): Edades {
  const totales = {} as Record<Rango, number>;
  for (const x of RANGOS) totales[x.clave] = num(r?.['totales']?.[x.clave]);
  const terceros = ((r?.['terceros'] ?? []) as FilaTercero[]).map(t => {
    const f = { ...t, total: num(t.total), documentos: num(t.documentos), max_mora: num(t.max_mora) } as FilaTercero;
    for (const x of RANGOS) f[x.clave] = num(t[x.clave]);
    return f;
  });
  const documentos = ((r?.['documentos'] ?? []) as DocCartera[]).map(d => ({ ...d, saldo: num(d.saldo), dias_mora: num(d.dias_mora) }));
  return { tipo: r?.['tipo'] as TipoCartera, corte: String(r?.['corte'] ?? ''), totales, total: num(r?.['total']), terceros, documentos };
}
