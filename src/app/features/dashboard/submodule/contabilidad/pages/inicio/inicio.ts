import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NgxEchartsDirective } from 'ngx-echarts';
import type { ECElementEvent, EChartsOption } from 'echarts';
import { Subscription } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { provideEchartsTema } from '@/app/shared/utils/echarts-tema';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { EstadoComprobante, EstadoPeriodo, Inicio as DatosInicio, MESES, MESES_CORTOS } from '../../core/fincore.models';
import { compacto, fechaCorta, pesos, variacion } from '../../core/formato';
import { Pendiente, PendientesFincore, SEVERIDADES } from '../../shell/pendientes';

/** KPI ya preparado para pintar: prefijos separados, variación y si el cambio es "bueno". */
interface KpiVista {
  id: string;
  nombre: string;
  icono: string;
  cuentas: string[];
  valor: number;
  anterior: number;
  variacion: number | null;
  /** true = el cambio favorece a la empresa; false = la perjudica; null = neutro. */
  favorable: boolean | null;
}

interface Subledger { clave: string; nombre: string; estado: EstadoPeriodo | null; }

interface Aviso {
  tono: 'warn' | 'info' | 'ok';
  icono: string;
  texto: string;
  accion?: { etiqueta: string; ruta: string; query?: Record<string, string> };
}

const ICONOS_KPI: Record<string, string> = {
  efectivo: 'account_balance_wallet', cartera: 'request_quote', proveedores: 'storefront', impuestos: 'gavel', laborales: 'badge',
};

/** Qué dirección del cambio es favorable: activos que suben (+1) o pasivos que bajan (−1). La cartera es neutra. */
const SENTIDO_KPI: Record<string, number> = { efectivo: 1, proveedores: -1, impuestos: -1, laborales: -1 };

const SUBLEDGERS: { clave: string; nombre: string }[] = [
  { clave: 'estado_gl', nombre: 'Contabilidad general' },
  { clave: 'estado_cxc', nombre: 'Cuentas por cobrar' },
  { clave: 'estado_cxp', nombre: 'Cuentas por pagar' },
  { clave: 'estado_tes', nombre: 'Tesorería' },
  { clave: 'estado_fact', nombre: 'Facturación' },
  { clave: 'estado_nom', nombre: 'Nómina' },
  { clave: 'estado_act', nombre: 'Activos fijos' },
];

const ORIGENES: Record<string, string> = {
  MANUAL: 'Manual', NOMINA: 'Nómina', FACTURACION: 'Facturación', TESORERIA: 'Tesorería', INTEGRACION: 'Integración',
  MIGRACION: 'Migración', CIERRE: 'Cierre', REVERSION: 'Reversión', IMPORTACION: 'Importación', API: 'API',
};

/**
 * Inicio de Contabilidad: el panorama de la empresa y el período del contexto. Cada cifra abre su
 * detalle en el panel lateral (movimientos → comprobante → linaje) sin salir de la pantalla.
 */
@Component({
  selector: 'app-fin-inicio',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, RouterLink, NgxEchartsDirective],
  providers: [provideEchartsTema()],
  templateUrl: './inicio.html',
  styleUrls: ['../../styles/fin-comun.css', './inicio.css'],
})
export class Inicio {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private destroyRef = inject(DestroyRef);
  /** «Mis pendientes»: la misma bandeja que muestra la campana del shell. */
  readonly bandeja = inject(PendientesFincore);

  readonly pesos = pesos;
  readonly compacto = compacto;
  readonly fecha = fechaCorta;

  readonly datos = signal<DatosInicio | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  private peticion?: Subscription;

  // ── Mis pendientes ─────────────────────────────────────────────────────────
  /** true = solo lo que esta persona puede resolver; false = todos (lo ajeno, atenuado). */
  readonly soloMios = signal(true);
  readonly moduloPend = signal<string | null>(null);

  private readonly basePend = computed(() => (this.soloMios() ? this.bandeja.paraMi() : this.bandeja.datos()?.items ?? []));

  /** Chips por módulo con su conteo (sobre «Para mí» o «Todos», según el filtro). */
  readonly modulosPend = computed(() => {
    const m = new Map<string, { modulo: string; icono: string; n: number }>();
    for (const p of this.basePend()) {
      const x = m.get(p.modulo);
      if (x) x.n++; else m.set(p.modulo, { modulo: p.modulo, icono: p.icono, n: 1 });
    }
    return [...m.values()].sort((a, b) => b.n - a.n || a.modulo.localeCompare(b.modulo, 'es'));
  });

  readonly gruposPend = computed(() => {
    const mod = this.moduloPend();
    const items = this.basePend().filter(p => !mod || p.modulo === mod);
    return SEVERIDADES.map(s => ({ ...s, items: items.filter(p => p.severidad === s.valor) })).filter(g => g.items.length);
  });

  readonly hayPend = computed(() => this.gruposPend().length > 0);

  /** La empresa aún no registra ningún comprobante (ni borradores). */
  readonly sinMovimientos = computed(() => {
    const d = this.datos();
    return !!d && Number(d.actividad?.total ?? 0) === 0;
  });

  readonly mesAnterior = computed(() => {
    const p = Math.min(this.ctx.periodo(), 12);
    return p > 1 ? MESES[p - 2] : `Diciembre ${this.ctx.anio() - 1}`;
  });

  readonly kpis = computed<KpiVista[]>(() => (this.datos()?.kpis ?? []).map(k => {
    const valor = Number(k.valor ?? 0), anterior = Number(k.anterior ?? 0);
    const sentido = SENTIDO_KPI[k.id] ?? 0;
    const delta = valor - anterior;
    return {
      id: k.id, nombre: k.nombre, icono: ICONOS_KPI[k.id] ?? 'insights',
      cuentas: (k.cuentas ?? '').split(',').map(c => c.trim()).filter(Boolean),
      valor, anterior, variacion: variacion(valor, anterior),
      favorable: sentido === 0 || delta === 0 ? null : (delta > 0) === (sentido > 0),
    };
  }));

  readonly resultado = computed(() => {
    const r = this.datos()?.resultado_acumulado;
    const ingresos = Number(r?.ingresos ?? 0), costos = Number(r?.costos ?? 0), gastos = Number(r?.gastos ?? 0), utilidad = Number(r?.utilidad ?? 0);
    const margen = ingresos ? (utilidad / ingresos) * 100 : null;
    const max = Math.max(Math.abs(ingresos), Math.abs(costos), Math.abs(gastos), 1);
    return { ingresos, costos, gastos, utilidad, margen, max };
  });

  readonly subledgers = computed<Subledger[]>(() => {
    const pe = (this.datos()?.periodo_estado ?? {}) as Record<string, EstadoPeriodo | undefined>;
    return SUBLEDGERS.map(s => ({ ...s, estado: pe[s.clave] ?? null }));
  });
  readonly periodoCreado = computed(() => this.subledgers().some(s => s.estado !== null));
  readonly abiertos = computed(() => this.subledgers().filter(s => s.estado === 'ABIERTO').length);

  readonly actividad = computed(() => {
    const a = this.datos()?.actividad;
    return { borradores: Number(a?.borradores ?? 0), delMes: Number(a?.del_mes ?? 0), reversados: Number(a?.reversados ?? 0), total: Number(a?.total ?? 0) };
  });

  readonly porOrigen = computed(() => {
    const filas = (this.datos()?.por_origen ?? []).map(o => ({
      origen: o.origen, etiqueta: ORIGENES[o.origen] ?? titulo(o.origen), n: Number(o.n ?? 0), valor: Number(o.valor ?? 0),
    }));
    const max = Math.max(1, ...filas.map(f => f.n));
    return filas.map(f => ({ ...f, pct: Math.max(4, (f.n / max) * 100) }));
  });

  readonly avisos = computed<Aviso[]>(() => {
    const d = this.datos();
    if (!d) return [];
    const out: Aviso[] = [];
    const pendientes = Number(d.parametros_pendientes ?? 0);
    if (pendientes > 0) {
      out.push({ tono: 'warn', icono: 'tune', texto: `${pendientes} ${pendientes === 1 ? 'parámetro espera' : 'parámetros esperan'} validación o aprobación.`,
        accion: { etiqueta: 'Revisar parámetros', ruta: 'parametros', query: { vista: 'bandeja' } } });
    }
    const b = this.actividad().borradores;
    if (b > 0) {
      out.push({ tono: 'info', icono: 'edit_note', texto: `${b} ${b === 1 ? 'comprobante sigue' : 'comprobantes siguen'} en borrador: no afectan saldos hasta contabilizarlos.`,
        accion: { etiqueta: 'Ver borradores', ruta: 'comprobantes', query: { estado: 'BORRADOR' } } });
    }
    if (!this.periodoCreado()) {
      out.push({ tono: 'warn', icono: 'event_busy', texto: `El período ${this.ctx.etiquetaPeriodo()} no está creado para esta empresa.`,
        accion: { etiqueta: 'Ir a períodos', ruta: 'periodos' } });
    } else if (this.subledgers()[0]?.estado === 'CERRADO') {
      out.push({ tono: 'info', icono: 'lock', texto: `${this.ctx.etiquetaPeriodo()} está cerrado en contabilidad general: registre en un período abierto.`,
        accion: { etiqueta: 'Ver períodos', ruta: 'periodos' } });
    }
    if (!out.length) out.push({ tono: 'ok', icono: 'task_alt', texto: 'Todo al día: sin parámetros pendientes ni borradores.' });
    return out;
  });

  /** Tendencia mensual ingresos vs egresos (+ resultado) del año del contexto. */
  readonly grafica = computed<EChartsOption | null>(() => {
    const d = this.datos();
    if (!d) return null;
    const conDatos = (d.tendencia ?? []).map(t => Number(t.periodo)).filter(p => p >= 1 && p <= 12);
    const hasta = Math.max(Math.min(d.periodo, 12), ...conDatos, 1);
    const meses = Array.from({ length: hasta }, (_, i) => i + 1);
    const porMes = new Map((d.tendencia ?? []).map(t => [Number(t.periodo), t]));
    const ingresos = meses.map(m => Number(porMes.get(m)?.ingresos ?? 0));
    const egresos = meses.map(m => Number(porMes.get(m)?.egresos ?? 0));
    const resultado = meses.map((_, i) => Math.round((ingresos[i] - egresos[i]) * 100) / 100);
    return {
      grid: { left: 4, right: 12, top: 34, bottom: 4, containLabel: true },
      legend: { top: 0, left: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 12 } },
      tooltip: { trigger: 'axis', valueFormatter: v => pesos(Number(v)) },
      xAxis: { type: 'category', data: meses.map(m => MESES_CORTOS[m - 1]), axisTick: { show: false } },
      yAxis: {
        type: 'value',
        axisLabel: { formatter: (v: number) => compacto(v).replace('$ ', '') },
        splitLine: { lineStyle: { type: 'dashed', opacity: 0.5 } },
      },
      series: [
        { name: 'Ingresos', type: 'bar', data: ingresos, barMaxWidth: 20, itemStyle: { color: '#2B59F0', borderRadius: [4, 4, 0, 0] }, cursor: 'pointer' },
        { name: 'Egresos', type: 'bar', data: egresos, barMaxWidth: 20, itemStyle: { color: '#F59E0B', borderRadius: [4, 4, 0, 0] }, cursor: 'pointer' },
        { name: 'Resultado', type: 'line', data: resultado, smooth: true, symbolSize: 6, itemStyle: { color: '#10B981' }, lineStyle: { width: 2 } },
      ],
    };
  });

  readonly accesos = [
    { icono: 'post_add', titulo: 'Nuevo comprobante', ruta: 'comprobantes/nuevo', atajo: 'Alt N' },
    { icono: 'forum', titulo: 'Pregúntele a sus libros', ruta: 'asistente', atajo: '' },
    { icono: 'balance', titulo: 'Balance de prueba', ruta: 'balance', atajo: '' },
    { icono: 'monitoring', titulo: 'Estados financieros', ruta: 'estados-financieros', atajo: '' },
    { icono: 'menu_book', titulo: 'Libro auxiliar', ruta: 'auxiliar', atajo: '' },
    { icono: 'groups', titulo: 'Terceros', ruta: 'terceros', atajo: '' },
    { icono: 'calculate', titulo: 'Simulador tributario', ruta: 'impuestos', atajo: '' },
  ];

  constructor() {
    // Recarga al cambiar de empresa o de período en la barra del módulo.
    effect(() => {
      const empresa = this.ctx.empresaId();
      const anio = this.ctx.anio();
      const periodo = this.ctx.periodo();
      untracked(() => { if (empresa) this.cargar(anio, periodo); });
    });
    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());

    // La bandeja la refresca el shell; aquí solo se pide si la última respuesta tiene más de 20 s.
    this.bandeja.cargar(20_000);
    // «Ver todos» desde la campana llega con #mis-pendientes.
    this.route.fragment.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(f => {
      if (f === 'mis-pendientes') setTimeout(() => this.host.nativeElement.querySelector('#mis-pendientes')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
    });
  }

  // ── Mis pendientes ─────────────────────────────────────────────────────────

  filtrarPend(soloMios: boolean): void {
    this.soloMios.set(soloMios);
    // El módulo elegido puede no tener nada en el otro filtro.
    const m = this.moduloPend();
    if (m && !this.modulosPend().some(x => x.modulo === m)) this.moduloPend.set(null);
  }

  alternarModulo(m: string): void {
    this.moduloPend.update(a => (a === m ? null : m));
  }

  irPendiente(p: Pendiente): void {
    this.bandeja.ir(p);
  }

  cargar(anio = this.ctx.anio(), periodo = this.ctx.periodo()): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = this.api.inicio(anio, periodo).subscribe({
      next: d => { this.datos.set(d); this.cargando.set(false); },
      error: e => { this.error.set(e?.error?.message ?? 'No se pudo cargar el panorama de la empresa'); this.cargando.set(false); },
    });
  }

  // ── Drill-down ─────────────────────────────────────────────────────────────

  /** Abre los movimientos del año hasta el período; si el KPI suma varios prefijos, el título dice cuáles. */
  abrirKpi(k: KpiVista, cuenta = k.cuentas[0]): void {
    if (!cuenta) return;
    const detalle = k.cuentas.length > 1 ? `cuenta ${cuenta} de ${k.cuentas.join(' + ')}` : `cuenta ${cuenta}`;
    this.panel.abrir({ tipo: 'movimientos', cuenta, anio: this.ctx.anio(), desde: 1, hasta: this.ctx.periodo(), titulo: `${k.nombre} · ${detalle}` });
  }

  tecla(ev: KeyboardEvent, k: KpiVista): void {
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); this.abrirKpi(k); }
  }

  abrirResultado(cuenta: string, nombre: string): void {
    this.panel.abrir({ tipo: 'movimientos', cuenta, anio: this.ctx.anio(), desde: 1, hasta: this.ctx.periodo(), titulo: `${nombre} ${this.ctx.anio()} · cuenta ${cuenta}` });
  }

  clicGrafica(ev: ECElementEvent): void {
    const mes = Number(ev.dataIndex) + 1;
    if (!mes) return;
    const anio = this.ctx.anio();
    if (ev.seriesName === 'Ingresos') {
      this.panel.abrir({ tipo: 'movimientos', cuenta: '4', anio, desde: mes, hasta: mes, titulo: `Ingresos ${MESES_CORTOS[mes - 1]} ${anio}` });
    } else if (ev.seriesName === 'Egresos') {
      this.panel.abrir({ tipo: 'movimientos', cuenta: '5', anio, desde: mes, hasta: mes, titulo: `Gastos (5) ${MESES_CORTOS[mes - 1]} ${anio}` });
    } else {
      this.ir('estados-financieros', { vista: 'resultados', anio, desde: mes, hasta: mes });
    }
  }

  abrirComprobante(id: string, numero: string | null): void {
    this.panel.abrir({ tipo: 'comprobante', id, titulo: numero ?? 'Borrador' });
  }

  ir(ruta: string, query?: Record<string, string | number>): void {
    void this.router.navigate(['/dashboard/contabilidad', ...ruta.split('/')], query ? { queryParams: query } : {});
  }

  // ── Presentación ───────────────────────────────────────────────────────────

  variacionTexto(v: number | null): string {
    if (v === null) return 'sin base';
    if (v === 0) return 'sin cambio';
    const a = Math.abs(v);
    return `${a >= 100 ? Math.round(a) : a.toFixed(1).replace('.', ',')} %`;
  }

  estadoTexto(e: EstadoPeriodo | null): string {
    return e === 'ABIERTO' ? 'Abierto' : e === 'CERRADO' ? 'Cerrado' : e === 'EN_CIERRE' ? 'En cierre' : 'Sin crear';
  }

  estadoChip(e: EstadoComprobante): string {
    switch (e) {
      case 'CONTABILIZADO': return 'fin-chip fin-chip--ok';
      case 'BORRADOR': return 'fin-chip fin-chip--warn';
      case 'REVERSADO': return 'fin-chip fin-chip--violeta';
      default: return 'fin-chip';
    }
  }

  estadoEtiqueta(e: EstadoComprobante): string {
    return e === 'CONTABILIZADO' ? 'Contabilizado' : e === 'BORRADOR' ? 'Borrador' : e === 'REVERSADO' ? 'Reversado' : 'Anulado';
  }

  ancho(v: number, max: number): number {
    return Math.max(2, Math.min(100, (Math.abs(v) / (max || 1)) * 100));
  }
}

function titulo(t: string): string {
  const s = (t ?? '').toLowerCase().replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
