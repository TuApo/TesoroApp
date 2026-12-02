import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NgxEchartsDirective } from 'ngx-echarts';
import type { ECElementEvent, EChartsOption } from 'echarts';
import { Subscription } from 'rxjs';

import { provideEchartsTema } from '@/app/shared/utils/echarts-tema';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { MESES_CORTOS } from '../../core/fincore.models';
import { cifra, compacto, fechaCorta, pesos, sumar } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import { exportarExcel, FilaExcel } from '../balance/exportar-excel';

type Tipo = 'ENTRADA' | 'SALIDA';

interface Semana { semana: number; desde: string; hasta: string; saldo_inicial: number; entradas: number; salidas: number; neto: number; saldo_final: number; deficit: boolean }
interface Categoria { categoria: string; tipo: Tipo; por_semana: Record<string, number>; total: number }
interface Partida {
  categoria: string; tipo: Tipo; fecha: string; semana: number; valor: number; descripcion: string; referencia: string | null; ruta: string | null;
  vencida: boolean; cuenta_en_flujo: boolean;
  /** Parámetros de la pantalla de origen cuando la referencia sola no basta (impuestos: formulario/año/período o instancia). */
  query: Record<string, string> | null;
}
interface Flujo {
  desde: string; hasta: string; saldo_inicial: number; saldo_final: number; semana_minima: Semana | null; semanas: Semana[];
  categorias: Categoria[]; partidas: Partida[]; supuestos: string[];
}
/** Lo que se abre en el panel de partidas: una celda, una fila, una columna o un subtotal. */
interface Seleccion { categoria: string | null; tipo: Tipo | null; semana: number | null }
interface Enlace { ruta: string; query: Record<string, string> | null; texto: string }

const BASE = '/dashboard/contabilidad/';
const PANTALLAS: Record<string, { texto: string; param: string | null }> = {
  cartera: { texto: 'Cartera', param: null },
  compras: { texto: 'Facturas de compra', param: null },
  'pagos-masivos': { texto: 'Lote de pago', param: 'lote' },
  nomina: { texto: 'Nómina', param: 'liquidacion' },
  calendario: { texto: 'Calendario', param: null },
  declaraciones: { texto: 'Declaración', param: null },
};
const OPCIONES_SEMANAS = [4, 8, 13, 26];

/**
 * Flujo de caja proyectado por semanas [TES-06]: saldo de bancos de hoy más las entradas (cartera) y
 * salidas (proveedores, nómina, impuestos, lotes de pago) en la semana en que caen. Tabla categoría ×
 * semana con drill-down a las partidas y a su pantalla de origen; semanas en déficit resaltadas.
 */
@Component({
  selector: 'app-fin-flujo-caja',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatIconModule, MatTooltipModule, NgxEchartsDirective],
  providers: [provideEchartsTema()],
  templateUrl: './flujo-caja.html',
  styleUrls: ['../../styles/fin-comun.css', './flujo-caja.css'],
})
export class FlujoCaja {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private destroyRef = inject(DestroyRef);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly fecha = fechaCorta;
  readonly opcionesSemanas = OPCIONES_SEMANAS;

  readonly semanas = signal(13);
  readonly incluirVencida = signal(false);
  readonly datos = signal<Flujo | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly supuestosAbiertos = signal(true);
  readonly seleccion = signal<Seleccion | null>(null);
  readonly angosto = signal(false);
  private peticion?: Subscription;

  readonly kpis = computed(() => {
    const d = this.datos();
    if (!d) return null;
    return {
      saldoInicial: d.saldo_inicial,
      entradas: sumar(d.semanas.map(s => s.entradas)),
      salidas: sumar(d.semanas.map(s => s.salidas)),
      saldoFinal: d.saldo_final,
      minima: d.semana_minima,
      deficit: d.semanas.filter(s => s.deficit).length,
    };
  });

  readonly entradas = computed(() => (this.datos()?.categorias ?? []).filter(c => c.tipo === 'ENTRADA'));
  readonly salidas = computed(() => (this.datos()?.categorias ?? []).filter(c => c.tipo === 'SALIDA'));

  /** Partidas que no suman en el flujo (cartera vencida cuando no se cuenta). */
  readonly noCuentan = computed(() => (this.datos()?.partidas ?? []).filter(p => !p.cuenta_en_flujo));
  readonly valorNoCuentan = computed(() => sumar(this.noCuentan().map(p => p.valor)));

  readonly partidasSel = computed(() => {
    const s = this.seleccion(), d = this.datos();
    if (!s || !d) return [];
    return d.partidas
      .filter(p => (!s.categoria || p.categoria === s.categoria) && (!s.tipo || p.tipo === s.tipo) && (s.semana === null || p.semana === s.semana))
      .sort((a, b) => a.fecha.localeCompare(b.fecha) || b.valor - a.valor);
  });

  readonly tituloSel = computed(() => {
    const s = this.seleccion(), d = this.datos();
    if (!s || !d) return '';
    const sem = s.semana !== null ? d.semanas.find(x => x.semana === s.semana) : null;
    const que = s.categoria ?? (s.tipo === 'ENTRADA' ? 'Entradas' : s.tipo === 'SALIDA' ? 'Salidas' : 'Todas las partidas');
    return `${que}${sem ? ` · semana ${sem.semana} (${this.rango(sem)})` : ` · ${d.semanas.length} semanas`}`;
  });

  readonly totalSel = computed(() => {
    const ps = this.partidasSel().filter(p => p.cuenta_en_flujo);
    return { entradas: sumar(ps.filter(p => p.tipo === 'ENTRADA').map(p => p.valor)), salidas: sumar(ps.filter(p => p.tipo === 'SALIDA').map(p => p.valor)), n: this.partidasSel().length };
  });

  readonly grafica = computed<EChartsOption | null>(() => {
    const d = this.datos();
    if (!d?.semanas.length) return null;
    const angosto = this.angosto();
    const ss = d.semanas;
    return {
      grid: { left: 4, right: angosto ? 6 : 14, top: 36, bottom: 4, containLabel: true },
      legend: { top: 0, left: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11 }, data: ['Entradas', 'Salidas', 'Saldo final'] },
      tooltip: {
        trigger: 'axis', axisPointer: { type: 'shadow' },
        formatter: (ps: unknown) => {
          const arr = ps as { dataIndex: number }[];
          const s = ss[arr[0]?.dataIndex ?? 0];
          if (!s) return '';
          return `<b>Semana ${s.semana}</b> · ${this.rango(s)}<br/>Entradas <b>${pesos(s.entradas)}</b><br/>Salidas <b>${pesos(s.salidas)}</b><br/>`
            + `Neto <b>${pesos(s.neto)}</b><br/>Saldo final <b style="color:${s.saldo_final < 0 ? '#DC2626' : 'inherit'}">${pesos(s.saldo_final)}</b>`;
        },
      },
      xAxis: { type: 'category', data: ss.map(s => `S${s.semana}`), axisTick: { show: false }, axisLabel: { fontSize: angosto ? 10 : 11, hideOverlap: true } },
      yAxis: { type: 'value', splitNumber: 4, axisLabel: { formatter: (v: number) => compacto(v).replace('$ ', ''), hideOverlap: true }, splitLine: { lineStyle: { type: 'dashed', opacity: 0.5 } } },
      series: [
        { name: 'Entradas', type: 'bar', stack: 'flujo', barMaxWidth: 26, cursor: 'pointer', itemStyle: { color: '#16A34A', borderRadius: [3, 3, 0, 0] }, data: ss.map(s => Math.round(s.entradas)) },
        { name: 'Salidas', type: 'bar', stack: 'flujo', barMaxWidth: 26, cursor: 'pointer', itemStyle: { color: '#F97316', borderRadius: [0, 0, 3, 3] }, data: ss.map(s => -Math.round(s.salidas)) },
        {
          name: 'Saldo final', type: 'line', smooth: false, symbolSize: 7, lineStyle: { width: 2.5, color: '#2B59F0' }, itemStyle: { color: '#2B59F0' },
          data: ss.map(s => ({ value: Math.round(s.saldo_final), itemStyle: { color: s.saldo_final < 0 ? '#DC2626' : '#2B59F0' }, symbolSize: s.deficit ? 10 : 7 })),
          markLine: { silent: true, symbol: 'none', lineStyle: { color: '#DC2626', type: 'dashed', opacity: 0.7 }, label: { formatter: 'déficit', position: 'insideStartTop', color: '#DC2626', fontSize: 10 }, data: [{ yAxis: 0 }] },
        },
      ],
    };
  });

  constructor() {
    if (typeof matchMedia !== 'undefined') {
      const mq = matchMedia('(max-width: 700px)');
      const oir = () => this.angosto.set(mq.matches);
      oir();
      mq.addEventListener('change', oir);
      this.destroyRef.onDestroy(() => mq.removeEventListener('change', oir));
    }
    effect(() => {
      const empresa = this.ctx.empresaId();
      const semanas = this.semanas();
      const vencida = this.incluirVencida();
      untracked(() => { if (empresa) this.cargar(semanas, vencida); });
    });
    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  cargar(semanas = this.semanas(), vencida = this.incluirVencida()): void {
    this.cargando.set(true);
    this.error.set(null);
    this.peticion?.unsubscribe();
    this.peticion = this.api.flujoCaja(semanas, vencida).subscribe({
      next: r => {
        this.datos.set(normalizar(r));
        this.cargando.set(false);
        const s = this.seleccion();
        if (s?.semana && s.semana > semanas) this.seleccion.set(null);
      },
      error: e => { this.cargando.set(false); this.error.set(mensajeError(e)); },
    });
  }

  // ── Interacción ──────────────────────────────────────────────────────────
  abrir(sel: Seleccion): void { this.seleccion.set(sel); }
  cerrar(): void { this.seleccion.set(null); }
  escPanel(): void { if (!this.panel.abierto()) this.cerrar(); }

  clicGrafica(ev: ECElementEvent): void {
    const s = this.datos()?.semanas[ev.dataIndex];
    if (!s) return;
    const tipo: Tipo | null = ev.seriesName === 'Entradas' ? 'ENTRADA' : ev.seriesName === 'Salidas' ? 'SALIDA' : null;
    this.abrir({ categoria: null, tipo, semana: s.semana });
  }

  valor(c: Categoria, semana: number): number { return c.por_semana[String(semana)] ?? 0; }
  subtotal(tipo: Tipo, semana: number): number {
    const s = this.datos()?.semanas.find(x => x.semana === semana);
    return s ? (tipo === 'ENTRADA' ? s.entradas : s.salidas) : 0;
  }
  totalTipo(tipo: Tipo): number { const k = this.kpis(); return k ? (tipo === 'ENTRADA' ? k.entradas : k.salidas) : 0; }
  esSel(categoria: string | null, tipo: Tipo | null, semana: number | null): boolean {
    const s = this.seleccion();
    return !!s && s.categoria === categoria && s.tipo === tipo && s.semana === semana;
  }

  enlace(p: Partida): Enlace | null {
    const r = p.ruta ? PANTALLAS[p.ruta] : null;
    if (!p.ruta || !r) return null;
    if (p.query && Object.keys(p.query).length) return { ruta: BASE + p.ruta, query: p.query, texto: r.texto };
    return { ruta: BASE + p.ruta, query: r.param && p.referencia ? { [r.param]: p.referencia } : null, texto: r.texto };
  }

  /** En cartera y compras la referencia es el comprobante de origen: se abre en el panel. */
  tieneComprobante(p: Partida): boolean { return !!p.referencia && (p.ruta === 'cartera' || p.ruta === 'compras'); }
  verComprobante(p: Partida): void { if (p.referencia) this.panel.abrir({ tipo: 'comprobante', id: p.referencia, titulo: p.descripcion }); }

  rango(s: Semana): string {
    const d = new Date(s.desde + 'T00:00:00'), h = new Date(s.hasta + 'T00:00:00');
    const md = MESES_CORTOS[d.getMonth()].toLowerCase(), mh = MESES_CORTOS[h.getMonth()].toLowerCase();
    return md === mh ? `${d.getDate()}–${h.getDate()} ${mh}` : `${d.getDate()} ${md}–${h.getDate()} ${mh}`;
  }

  async exportar(): Promise<void> {
    const d = this.datos();
    if (!d) return;
    const emp = this.ctx.empresa();
    const ws = d.semanas;
    const fila = (nombre: string, vals: number[], total: number, estilo?: 'grupo' | 'total', sangria = 0): FilaExcel =>
      ({ celdas: [nombre, ...vals, total], estilo, sangria });
    const filas: FilaExcel[] = [
      fila('Saldo inicial', ws.map(s => s.saldo_inicial), d.saldo_inicial, 'grupo'),
      fila('Entradas', ws.map(s => s.entradas), this.totalTipo('ENTRADA'), 'grupo'),
      ...this.entradas().map(c => fila(c.categoria, ws.map(s => this.valor(c, s.semana)), c.total, undefined, 1)),
      fila('Salidas', ws.map(s => s.salidas), this.totalTipo('SALIDA'), 'grupo'),
      ...this.salidas().map(c => fila(c.categoria, ws.map(s => this.valor(c, s.semana)), c.total, undefined, 1)),
      fila('Neto', ws.map(s => s.neto), sumar(ws.map(s => s.neto)), 'grupo'),
      fila('Saldo final', ws.map(s => s.saldo_final), d.saldo_final, 'total'),
    ];
    await exportarExcel({
      archivo: `Flujo de caja ${d.desde} ${ws.length} semanas`,
      hoja: 'Flujo',
      titulo: 'Flujo de caja proyectado',
      subtitulos: [emp ? `${emp.razon_social} · NIT ${emp.nit}-${emp.dv}` : '', `${fechaCorta(d.desde)} a ${fechaCorta(d.hasta)} · ${ws.length} semanas`,
        this.incluirVencida() ? 'Cuenta la cartera vencida' : 'Sin la cartera vencida'].filter(Boolean),
      columnas: [{ titulo: 'Categoría', ancho: 30 }, ...ws.map(s => ({ titulo: `S${s.semana} ${this.rango(s)}`, cifra: true, ancho: 16 })), { titulo: 'Total', cifra: true, ancho: 18 }],
      filas,
      columnaSangria: 0,
    });
  }
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function normalizarSemana(s: Semana): Semana {
  return { ...s, semana: num(s.semana), saldo_inicial: num(s.saldo_inicial), entradas: num(s.entradas), salidas: num(s.salidas), neto: num(s.neto),
    saldo_final: num(s.saldo_final), deficit: !!s.deficit };
}

function normalizar(r: Record<string, any>): Flujo {
  const f = r as unknown as Flujo;
  const porSemana = (o: Record<string, unknown> | null | undefined) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, num(v)]));
  return {
    desde: f.desde, hasta: f.hasta, saldo_inicial: num(f.saldo_inicial), saldo_final: num(f.saldo_final),
    semana_minima: f.semana_minima ? normalizarSemana(f.semana_minima) : null,
    semanas: (f.semanas ?? []).map(normalizarSemana),
    categorias: (f.categorias ?? []).map(c => ({ ...c, por_semana: porSemana(c.por_semana), total: num(c.total) })),
    partidas: (f.partidas ?? []).map(p => ({ ...p, semana: num(p.semana), valor: num(p.valor), vencida: !!p.vencida, cuenta_en_flujo: p.cuenta_en_flujo !== false,
      query: p.query && typeof p.query === 'object' ? Object.fromEntries(Object.entries(p.query).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => [k, String(v)])) : null })),
    supuestos: Array.isArray(f.supuestos) ? f.supuestos.map(String) : [],
  };
}
