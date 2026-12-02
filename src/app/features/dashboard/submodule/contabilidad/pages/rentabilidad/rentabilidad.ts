import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NgxEchartsDirective } from 'ngx-echarts';
import type { ECElementEvent, EChartsOption } from 'echarts';
import { Subscription } from 'rxjs';
import Swal from 'sweetalert2';

import { ColumnaTabla, TABLA_ESTANDAR, descargarCSV } from '@/app/shared/components/tabla-estandar';
import { provideEchartsTema } from '@/app/shared/utils/echarts-tema';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { MESES, MESES_CORTOS } from '../../core/fincore.models';
import { cifra, compacto, fechaCorta, pesos, sumar } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import { exportarExcel, FilaExcel, normalizar } from '../balance/exportar-excel';

// ── Contrato del backend (GET /reportes/rentabilidad[/tendencia|/detalle]) ──────

export type Dimension = 'usuaria' | 'puesto' | 'cc' | 'sede' | 'proyecto' | 'unidad';
type Rubro = 'ingresos' | 'costos' | 'gastos';
type Atajo = 'mes' | 'mes_anterior' | 'trimestre' | 'anio';
type ColOrden = 'clave' | 'ingresos' | 'costos' | 'gastos' | 'margen_bruto' | 'resultado' | 'resultado_pct' | 'participacion_ingresos_pct';

export interface FilaRentabilidad {
  clave: string;
  ingresos: number;
  costos: number;
  gastos: number;
  margen_bruto: number;
  resultado: number;
  margen_bruto_pct: number | null;
  resultado_pct: number | null;
  participacion_ingresos_pct: number | null;
  comprobantes: number;
  /** Lo que no trae la dimensión: siempre al final. */
  sin_asignar: boolean;
}

interface Totales { ingresos: number; costos: number; gastos: number; margen_bruto: number; resultado: number; /** Comprobantes distintos del período. */ comprobantes: number | null; }
/** Qué % de cada rubro trae la dimensión (null = el rubro no tiene movimientos en el rango). */
interface Cobertura { ingresos: number | null; costos: number | null; gastos: number | null; }

interface Reporte {
  dimension: Dimension;
  desde: string;
  hasta: string;
  filas: FilaRentabilidad[];
  totales: Totales;
  cobertura: Cobertura;
  dimensiones: string[];
}

interface PuntoTendencia { anio: number; mes: number; ingresos: number; costos: number; gastos: number; }

interface CuentaDetalle { cuenta: string; nombre: string; debitos: number; creditos: number; valor: number; lineas: number; rubro: Rubro | null; }

export interface LineaDetalle {
  entry_id: string;
  numero: string | null;
  voucher_type: string | null;
  fecha: string | null;
  account_codigo: string;
  party_id: string | null;
  tercero: string | null;
  descripcion: string | null;
  debito: number;
  credito: number;
  /** Valor en el sentido del rubro (ingreso = crédito − débito; costo/gasto = débito − crédito). */
  valor: number;
  dims: Record<string, string | null>;
}

interface Consulta { dimension: Dimension; desde: string; hasta: string; }

// ── Catálogos de la pantalla ─────────────────────────────────────────────────

interface InfoDimension {
  valor: Dimension;
  etiqueta: string;
  /** Aclaración junto a la etiqueta del botón («EST», «vigilancia»). */
  sufijo?: string;
  ayuda: string;
  /** «la usuaria», «el puesto»: para armar los avisos. */
  articulo: string;
  /** «usuaria», «puesto»: «margen por …». */
  singular: string;
  plural: string;
  /** Dónde se asigna para que los ingresos la traigan. */
  comoAsignar: string;
}

export const DIMENSIONES: InfoDimension[] = [
  { valor: 'usuaria', etiqueta: 'Usuaria', sufijo: 'EST', ayuda: 'Empresa usuaria del servicio temporal (EST)', articulo: 'la usuaria', singular: 'usuaria', plural: 'usuarias',
    comoAsignar: 'Asigne la dimensión en la facturación (las facturas EST por usuaria la traen al emitirse).' },
  { valor: 'puesto', etiqueta: 'Puesto', sufijo: 'vigilancia', ayuda: 'Puesto de vigilancia', articulo: 'el puesto', singular: 'puesto', plural: 'puestos',
    comoAsignar: 'Asigne el puesto en las facturas del servicio de vigilancia para que el ingreso quede en el mismo puesto que su costo.' },
  { valor: 'cc', etiqueta: 'Centro de costo', ayuda: 'Centro de costo de la línea contable', articulo: 'el centro de costo', singular: 'centro de costo', plural: 'centros de costo',
    comoAsignar: 'Asigne el centro de costo en las facturas y comprobantes que lo omiten.' },
  { valor: 'sede', etiqueta: 'Sede', ayuda: 'Sede u oficina', articulo: 'la sede', singular: 'sede', plural: 'sedes',
    comoAsignar: 'Asigne la sede en las facturas y comprobantes que la omiten.' },
  { valor: 'proyecto', etiqueta: 'Proyecto', ayuda: 'Proyecto', articulo: 'el proyecto', singular: 'proyecto', plural: 'proyectos',
    comoAsignar: 'Asigne el proyecto en las facturas y comprobantes que lo omiten.' },
  { valor: 'unidad', etiqueta: 'Unidad', ayuda: 'Unidad de negocio', articulo: 'la unidad', singular: 'unidad', plural: 'unidades',
    comoAsignar: 'Asigne la unidad en las facturas y comprobantes que la omiten.' },
];

const ATAJOS: { valor: Atajo; etiqueta: string }[] = [
  { valor: 'mes', etiqueta: 'Este mes' },
  { valor: 'mes_anterior', etiqueta: 'Mes anterior' },
  { valor: 'trimestre', etiqueta: 'Trimestre' },
  { valor: 'anio', etiqueta: 'Año a la fecha' },
];

const RUBROS: { clave: Rubro; nombre: string; cuentas: string; color: string }[] = [
  { clave: 'ingresos', nombre: 'Ingresos', cuentas: 'clase 4', color: '#2B59F0' },
  { clave: 'costos', nombre: 'Costos', cuentas: 'clases 6 y 7', color: '#F59E0B' },
  { clave: 'gastos', nombre: 'Gastos', cuentas: 'clase 5', color: '#F97316' },
];

/** Dimensiones que traen las líneas del detalle (columnas opcionales de la tabla de líneas). */
const DIMS_LINEA: { clave: string; nombre: string }[] = [
  { clave: 'dim_cc', nombre: 'CC' },
  { clave: 'dim_sede', nombre: 'Sede' },
  { clave: 'dim_usuaria', nombre: 'Usuaria' },
  { clave: 'dim_puesto', nombre: 'Puesto' },
  { clave: 'dim_proyecto', nombre: 'Proyecto' },
  { clave: 'dim_unidad', nombre: 'Unidad' },
];

/** Líneas por página del detalle (el servidor admite `limite` y `offset`). */
const PAGINA_LINEAS = 500;

/** Etiqueta con la que el servidor devuelve lo que no trae la dimensión (y el valor en la URL). */
export const SIN_ASIGNAR = '(sin asignar)';
const VERDE = '#10B981';
const ROJO = '#EF4444';

/**
 * Rentabilidad por dimensión [REP-RENT]: ingresos (4), costos (6-7) y gastos (5) repartidos por
 * usuaria, puesto, centro de costo, sede, proyecto o unidad. La cobertura dice qué parte de cada
 * rubro trae la dimensión (lo demás cae en «(sin asignar)», siempre al final). Drill-down en tres
 * clics: valor → cuenta → comprobante (panel lateral o su página). Todo vive en la URL.
 */
@Component({
  selector: 'app-fin-rentabilidad',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, RouterLink, NgxEchartsDirective, ...TABLA_ESTANDAR],
  providers: [provideEchartsTema()],
  templateUrl: './rentabilidad.html',
  styleUrls: ['../../styles/fin-comun.css', './rentabilidad.css'],
})
export class Rentabilidad {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private destroyRef = inject(DestroyRef);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly fecha = fechaCorta;
  readonly dimensiones = DIMENSIONES;
  readonly atajos = ATAJOS;
  readonly rubros = RUBROS;
  readonly SIN = SIN_ASIGNAR;
  readonly rutaComprobante = '/dashboard/contabilidad/comprobantes';

  // ── Controles (desde la URL o el contexto) ─────────────────────────────────
  private qp = this.route.snapshot.queryParamMap;
  readonly dimension = signal<Dimension>(dimensionValida(this.qp.get('dimension')));
  private rangoInicial = rangoDeUrl(this.qp.get('desde'), this.qp.get('hasta')) ?? rangoAtajo('anio', this.ctx.anio(), this.ctx.periodo());
  readonly desde = signal(this.rangoInicial.desde);
  readonly hasta = signal(this.rangoInicial.hasta);
  /** Último atajo usado: al mover el período del módulo se vuelve a aplicar. */
  private ultimoAtajo: Atajo = 'anio';
  readonly clave = signal<string | null>(this.qp.get('clave') || null);
  readonly cuenta = signal<string | null>(this.qp.get('cuenta') || null);
  readonly texto = signal('');
  readonly orden = signal<{ col: ColOrden; dir: 'asc' | 'desc' }>({ col: 'resultado', dir: 'desc' });
  readonly exportando = signal(false);
  /** Pantalla angosta (≤ 700 px): las gráficas usan etiquetas cortas. */
  readonly angosto = signal(medir());

  readonly consulta = computed<Consulta>(() => {
    const d = this.desde(), h = this.hasta();
    return { dimension: this.dimension(), desde: d <= h ? d : h, hasta: d <= h ? h : d };
  });

  readonly info = computed(() => DIMENSIONES.find(d => d.valor === this.dimension()) ?? DIMENSIONES[0]);

  // ── Reporte ────────────────────────────────────────────────────────────────
  readonly reporte = signal<Reporte | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  private peticion?: Subscription;

  // ── Detalle del valor elegido ──────────────────────────────────────────────
  readonly tendencia = signal<PuntoTendencia[] | null>(null);
  readonly cuentas = signal<CuentaDetalle[] | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly errorDetalle = signal<string | null>(null);
  readonly lineas = signal<LineaDetalle[] | null>(null);
  readonly totalLineas = signal<number | null>(null);
  readonly truncado = signal(false);
  readonly cargandoMas = signal(false);
  /** Tendencia de toda la empresa en el rango (clave «*»). */
  readonly tendenciaEmpresa = signal<PuntoTendencia[] | null>(null);
  private petEmpresa?: Subscription;
  readonly cargandoLineas = signal(false);
  readonly errorLineas = signal<string | null>(null);
  private petDetalle?: Subscription;
  private petTendencia?: Subscription;
  private petLineas?: Subscription;

  /** Descripción del rango: «1 ene. 2026 – 30 sep. 2026». */
  readonly rangoTexto = computed(() => textoRango(this.consulta().desde, this.consulta().hasta));

  readonly atajoActivo = computed<Atajo | null>(() => {
    const c = this.consulta();
    for (const a of ATAJOS) {
      const r = rangoAtajo(a.valor, this.ctx.anio(), this.ctx.periodo());
      if (r.desde === c.desde && r.hasta === c.hasta) return a.valor;
    }
    return null;
  });

  readonly filasAsignadas = computed(() => (this.reporte()?.filas ?? []).filter(f => !f.sin_asignar));
  readonly filaSinAsignar = computed(() => (this.reporte()?.filas ?? []).find(f => f.sin_asignar) ?? null);

  /** Filas de la tabla: filtro por texto, orden elegido y «(sin asignar)» siempre al final. */
  readonly filas = computed(() => {
    const q = normalizar(this.texto());
    const o = this.orden();
    const signo = o.dir === 'asc' ? 1 : -1;
    const todas = (this.reporte()?.filas ?? []).filter(f => !q || normalizar(f.clave).includes(q));
    const valor = (f: FilaRentabilidad): number | string | null => (o.col === 'clave' ? f.clave : f[o.col]);
    const asignadas = todas.filter(f => !f.sin_asignar).sort((a, b) => {
      const va = valor(a), vb = valor(b);
      if (typeof va === 'string' && typeof vb === 'string') return va.localeCompare(vb, 'es', { numeric: true }) * signo;
      // Los porcentajes sin base (null) van al final en cualquier dirección.
      if (va === null && vb !== null) return 1;
      if (vb === null && va !== null) return -1;
      return (Number(va ?? 0) - Number(vb ?? 0)) * signo || a.clave.localeCompare(b.clave, 'es');
    });
    return [...asignadas, ...todas.filter(f => f.sin_asignar)];
  });

  readonly filtroActivo = computed(() => !!this.texto().trim());

  readonly totalesVisibles = computed(() => {
    const fs = this.filas();
    const t = {
      ingresos: sumar(fs.map(f => f.ingresos)), costos: sumar(fs.map(f => f.costos)), gastos: sumar(fs.map(f => f.gastos)),
      margen_bruto: sumar(fs.map(f => f.margen_bruto)), resultado: sumar(fs.map(f => f.resultado)), n: fs.length,
    };
    return t;
  });

  /** Escala de las mini-barras: el mayor |resultado| de la tabla. */
  readonly escalaBarra = computed(() => Math.max(1, ...(this.reporte()?.filas ?? []).map(f => Math.abs(f.resultado))));

  readonly kpis = computed(() => {
    const r = this.reporte();
    if (!r) return null;
    const t = r.totales;
    const pct = (v: number) => (t.ingresos ? (v / t.ingresos) * 100 : null);
    return {
      ingresos: t.ingresos, costos: t.costos, gastos: t.gastos, margen: t.margen_bruto, resultado: t.resultado,
      pctCostos: pct(t.costos), pctGastos: pct(t.gastos), pctMargen: pct(t.margen_bruto), pctResultado: pct(t.resultado),
      valores: this.filasAsignadas().length,
      comprobantes: r.totales.comprobantes,
    };
  });

  /** Barras de cobertura: % del rubro que trae la dimensión, con lo asignado y lo que falta. */
  readonly cobertura = computed(() => {
    const r = this.reporte();
    if (!r) return [];
    const asignadas = this.filasAsignadas();
    return RUBROS.map(x => {
      const pct = r.cobertura[x.clave];
      const total = r.totales[x.clave];
      const asignado = sumar(asignadas.map(f => f[x.clave]));
      return { ...x, pct, total, asignado, falta: sumar([total, -asignado]), tono: tonoCobertura(pct) };
    });
  });

  /**
   * Aviso cuando la cobertura está descompensada: si los ingresos no traen la dimensión pero los
   * costos sí, el margen por valor sale negativo (y al revés, inflado).
   */
  readonly aviso = computed<{ tono: 'warn' | 'info'; titulo: string; texto: string; detalle: string } | null>(() => {
    const r = this.reporte();
    if (!r || !r.filas.length) return null;
    const d = this.info();
    const c = r.cobertura;
    const detalle = `Cobertura: ingresos ${pctTexto(c.ingresos)} · costos ${pctTexto(c.costos)} · gastos ${pctTexto(c.gastos)}. Lo que no trae la dimensión queda en «${SIN_ASIGNAR}».`;
    const asignadas = this.filasAsignadas();
    if (!asignadas.length) {
      return { tono: 'info', titulo: `Ningún movimiento del rango trae ${d.articulo}`, texto: `Todo queda en «${SIN_ASIGNAR}»: no hay rentabilidad por ${d.singular} que mostrar. ${d.comoAsignar}`, detalle };
    }
    const egresos = sumar([r.totales.costos, r.totales.gastos]);
    const cubEgresos = egresos ? (sumar(asignadas.map(f => f.costos + f.gastos)) / egresos) * 100 : null;
    const ci = c.ingresos;
    if (ci !== null && cubEgresos !== null && cubEgresos - ci >= 25 && ci < 75) {
      const resultadoAsignado = sumar(asignadas.map(f => f.resultado));
      const efecto = resultadoAsignado < 0 ? `el margen por ${d.singular} sale negativo` : `el margen por ${d.singular} queda subestimado`;
      const quien = ci === 0 ? `Los ingresos no traen ${d.articulo}` : `Solo el ${pctTexto(ci)} de los ingresos trae ${d.articulo}`;
      return { tono: 'warn', titulo: `${quien}: ${efecto}.`, texto: d.comoAsignar, detalle };
    }
    if (ci !== null && cubEgresos !== null && ci - cubEgresos >= 25) {
      const quien = cubEgresos === 0 ? `Los costos y gastos no traen ${d.articulo}` : `Solo el ${pctTexto(cubEgresos)} de los costos y gastos trae ${d.articulo}`;
      return { tono: 'warn', titulo: `${quien}: el margen por ${d.singular} sale inflado.`,
        texto: `Asigne ${d.articulo} en la nómina, las compras y los comprobantes de costo y gasto.`, detalle };
    }
    const max = Math.max(ci ?? 0, c.costos ?? 0, c.gastos ?? 0);
    if (max < 50) {
      return { tono: 'info', titulo: `La dimensión cubre poco del rango`, texto: `La mayor parte de los movimientos no trae ${d.articulo} y queda en «${SIN_ASIGNAR}». ${d.comoAsignar}`, detalle };
    }
    return null;
  });

  // ── Gráfica: resultado por valor (top 10 por magnitud) ─────────────────────
  private readonly top = computed(() =>
    [...this.filasAsignadas()].sort((a, b) => Math.abs(b.resultado) - Math.abs(a.resultado)).slice(0, 10).sort((a, b) => a.resultado - b.resultado));

  readonly altoGrafica = computed(() => Math.max(180, this.top().length * 34 + 40));

  readonly grafica = computed<EChartsOption | null>(() => {
    const ts = this.top();
    if (!ts.length) return null;
    const angosto = this.angosto();
    const sel = this.clave();
    return {
      grid: { left: 4, right: angosto ? 10 : 18, top: 8, bottom: 4, containLabel: true },
      tooltip: {
        trigger: 'axis', axisPointer: { type: 'shadow' },
        formatter: (ps: any) => {
          const p = Array.isArray(ps) ? ps[0] : ps;
          const f = ts[p?.dataIndex ?? -1];
          if (!f) return '';
          return `<b>${escaparHtml(f.clave)}</b><br/>Ingresos: ${pesos(f.ingresos)}<br/>Costos + gastos: ${pesos(f.costos + f.gastos)}<br/>Resultado: <b>${pesos(f.resultado)}</b>`;
        },
      },
      xAxis: {
        type: 'value',
        axisLabel: { formatter: (v: number) => compacto(v).replace('$ ', ''), hideOverlap: true },
        splitNumber: angosto ? 3 : 5,
        splitLine: { lineStyle: { type: 'dashed', opacity: 0.5 } },
      },
      yAxis: {
        type: 'category', data: ts.map(t => t.clave), axisTick: { show: false },
        // El eje de categorías queda a la izquierda aunque haya negativos: si no, las etiquetas pisan las barras.
        axisLine: { onZero: false },
        axisLabel: { width: angosto ? 96 : 170, overflow: 'truncate', fontSize: angosto ? 10 : 11.5 },
      },
      series: [{
        type: 'bar', barMaxWidth: 20, cursor: 'pointer',
        data: ts.map(t => ({
          value: Math.round(t.resultado * 100) / 100,
          itemStyle: {
            color: t.resultado < 0 ? ROJO : VERDE,
            opacity: sel && sel !== t.clave ? 0.45 : 1,
            borderRadius: t.resultado < 0 ? [4, 0, 0, 4] : [0, 4, 4, 0],
          },
        })),
      }],
    };
  });

  // ── Detalle ────────────────────────────────────────────────────────────────
  readonly filaSel = computed(() => {
    const k = this.clave();
    if (!k) return null;
    return (this.reporte()?.filas ?? []).find(f => (k === SIN_ASIGNAR ? f.sin_asignar : f.clave === k)) ?? null;
  });

  readonly graficaTendencia = computed<EChartsOption | null>(() => {
    const t = this.tendencia();
    return t ? opcionesTendencia(t, this.consulta(), this.angosto()) : null;
  });

  /** Tendencia de toda la empresa (clave «*»): ingresos contra costos y gastos, mes a mes. */
  readonly graficaEmpresa = computed<EChartsOption | null>(() => {
    const t = this.tendenciaEmpresa();
    return t && t.length ? opcionesTendencia(t, this.consulta(), this.angosto()) : null;
  });

  /** Cuentas agrupadas por rubro, con subtotal (el resultado de abajo cuadra con la fila). */
  readonly gruposCuentas = computed(() => {
    const cs = this.cuentas();
    if (!cs) return [];
    const grupos = RUBROS.map(r => {
      const items = cs.filter(c => c.rubro === r.clave).sort((a, b) => b.valor - a.valor);
      return { ...r, items, total: sumar(items.map(c => c.valor)), lineas: items.reduce((a, c) => a + c.lineas, 0), prefijo: prefijoComun(items.map(c => c.cuenta)) };
    }).filter(g => g.items.length);
    const otros = cs.filter(c => !c.rubro);
    if (otros.length) grupos.push({ clave: 'gastos' as Rubro, nombre: 'Otras cuentas', cuentas: '', color: '#94A3B8', items: otros, total: sumar(otros.map(c => c.valor)), lineas: otros.reduce((a, c) => a + c.lineas, 0), prefijo: '' });
    return grupos;
  });

  readonly resultadoCuentas = computed(() => {
    const cs = this.cuentas() ?? [];
    return sumar(cs.map(c => (c.rubro === 'ingresos' ? c.valor : c.rubro ? -c.valor : 0)));
  });

  /** Cuenta elegida: una cuenta exacta o un prefijo (clic en el grupo: «4155» trae sus subcuentas). */
  readonly cuentaSel = computed<{ cuenta: string; nombre: string; lineas: number; prefijo: boolean } | null>(() => {
    const k = this.cuenta();
    if (!k) return null;
    const cs = this.cuentas() ?? [];
    const exacta = cs.find(c => c.cuenta === k);
    if (exacta) return { cuenta: exacta.cuenta, nombre: exacta.nombre, lineas: exacta.lineas, prefijo: false };
    const hijas = cs.filter(c => c.cuenta.startsWith(k));
    if (!hijas.length) return null;
    const g = this.gruposCuentas().find(x => x.prefijo === k);
    return { cuenta: k, nombre: `${g?.nombre ?? 'Subcuentas'} · ${hijas.length} ${hijas.length === 1 ? 'cuenta' : 'cuentas'}`, lineas: hijas.reduce((a, c) => a + c.lineas, 0), prefijo: true };
  });

  /** El servidor pagina las líneas (`truncado`, `total_lineas`): «Cargar más» trae la siguiente página. */
  readonly lineasTruncadas = computed(() => this.truncado() && !!this.lineas());

  /** Comprobantes de la cuenta elegida: acceso directo al tercer clic. */
  readonly comprobantes = computed(() => {
    const ls = this.lineas() ?? [];
    const m = new Map<string, { id: string; numero: string; tipo: string; fecha: string | null; valor: number; lineas: number }>();
    for (const l of ls) {
      const x = m.get(l.entry_id);
      if (x) { x.valor += l.valor; x.lineas++; }
      else m.set(l.entry_id, { id: l.entry_id, numero: l.numero ?? 'Sin número', tipo: l.voucher_type ?? '', fecha: l.fecha, valor: l.valor, lineas: 1 });
    }
    return [...m.values()].map(x => ({ ...x, valor: Math.round(x.valor * 100) / 100 }))
      .sort((a, b) => (b.fecha ?? '').localeCompare(a.fecha ?? '') || Math.abs(b.valor) - Math.abs(a.valor));
  });
  readonly verTodosComprobantes = signal(false);
  readonly comprobantesVisibles = computed(() => (this.verTodosComprobantes() ? this.comprobantes() : this.comprobantes().slice(0, 8)));

  readonly columnasLineas = computed<ColumnaTabla<LineaDetalle>[]>(() => {
    const ls = this.lineas() ?? [];
    const propia = `dim_${this.dimension()}`;
    const dims = DIMS_LINEA.filter(d => d.clave !== propia && ls.some(l => !!l.dims[d.clave]));
    return [
      { id: 'fecha', header: 'Fecha', valor: l => l.fecha ?? '', formato: l => fechaCorta(l.fecha), ancho: '104px', tarjeta: 'meta' },
      { id: 'numero', header: 'Comprobante', valor: l => l.numero ?? '', minAncho: '150px', tarjeta: 'titulo', interactiva: true },
      { id: 'tipo', header: 'Tipo', valor: l => l.voucher_type ?? '', prioridad: 3, ancho: '70px' },
      ...(this.cuentaSel()?.prefijo ? [{ id: 'cuenta', header: 'Cuenta', valor: (l: LineaDetalle) => l.account_codigo, ancho: '90px', tarjeta: 'meta' as const }] : []),
      { id: 'tercero', header: 'Tercero', valor: l => l.tercero ?? '', minAncho: '170px', tarjeta: 'subtitulo', interactiva: true },
      { id: 'descripcion', header: 'Descripción', valor: l => l.descripcion ?? '', prioridad: 2, minAncho: '200px', tarjeta: 'cuerpo' },
      ...dims.map<ColumnaTabla<LineaDetalle>>(d => ({ id: d.clave, header: d.nombre, valor: l => l.dims[d.clave] ?? '', prioridad: 3, tarjeta: 'meta' })),
      { id: 'debito', header: 'Débito', align: 'right', valor: l => l.debito, formato: l => cifra(l.debito, true), copiaTexto: l => String(l.debito), minAncho: '110px', tarjeta: 'meta' },
      { id: 'credito', header: 'Crédito', align: 'right', valor: l => l.credito, formato: l => cifra(l.credito, true), copiaTexto: l => String(l.credito), minAncho: '110px', tarjeta: 'meta' },
    ];
  });
  readonly idLinea = (l: LineaDetalle, i: number) => `${l.entry_id}|${i}`;
  readonly pieLineas = (ls: LineaDetalle[]) => ({ debito: cifra(sumar(ls.map(l => l.debito))), credito: cifra(sumar(ls.map(l => l.credito))) });

  constructor() {
    if (typeof matchMedia !== 'undefined') {
      const mq = matchMedia('(max-width: 700px)');
      const oir = () => this.angosto.set(mq.matches);
      mq.addEventListener('change', oir);
      this.destroyRef.onDestroy(() => mq.removeEventListener('change', oir));
    }

    if (typeof document !== 'undefined') {
      const alTeclear = (ev: KeyboardEvent) => this.escape(ev);
      document.addEventListener('keydown', alTeclear, true);
      this.destroyRef.onDestroy(() => document.removeEventListener('keydown', alTeclear, true));
    }

    // El período de la barra del módulo mueve el rango con el último atajo (salvo la primera vez).
    let primera = true;
    effect(() => {
      const a = this.ctx.anio(), p = this.ctx.periodo();
      untracked(() => {
        if (primera) { primera = false; return; }
        const r = rangoAtajo(this.ultimoAtajo, a, p);
        this.desde.set(r.desde);
        this.hasta.set(r.hasta);
      });
    });

    // Reporte: cambia la dimensión, el rango o la empresa.
    effect(() => {
      const q = this.consulta();
      const empresa = this.ctx.empresaId();
      untracked(() => { if (empresa) this.cargar(q); });
    });

    // Detalle del valor elegido: tendencia + cuentas.
    effect(() => {
      const q = this.consulta(), k = this.clave(), empresa = this.ctx.empresaId();
      untracked(() => { if (empresa && k) this.cargarDetalle(q, k); else this.limpiarDetalle(); });
    });

    // Líneas de la cuenta elegida.
    effect(() => {
      const q = this.consulta(), k = this.clave(), c = this.cuenta(), empresa = this.ctx.empresaId();
      untracked(() => {
        if (empresa && k && c) { this.cargarLineas(q, k, c); return; }
        this.petLineas?.unsubscribe();
        this.lineas.set(null);
        this.totalLineas.set(null);
        this.truncado.set(false);
        this.errorLineas.set(null);
        this.cargandoLineas.set(false);
        this.cargandoMas.set(false);
      });
    });

    // Controles → URL (compartible), con una pequeña espera para no reescribirla en cada cambio.
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      this.consulta(); this.clave(); this.cuenta();
      untracked(() => {
        clearTimeout(temporizador);
        temporizador = setTimeout(() => this.escribirUrl(), 250);
      });
    });

    // URL → controles: atrás/adelante, un enlace con otros parámetros o el menú (sin parámetros).
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(qp => this.leerUrl(qp));

    this.destroyRef.onDestroy(() => {
      clearTimeout(temporizador);
      this.peticion?.unsubscribe();
      this.petDetalle?.unsubscribe();
      this.petTendencia?.unsubscribe();
      this.petLineas?.unsubscribe();
      this.petEmpresa?.unsubscribe();
    });
  }

  // ── URL ────────────────────────────────────────────────────────────────────

  /** Última URL que escribió la pantalla: su eco en queryParamMap no se vuelve a aplicar. */
  private urlEscrita = '';

  private parametrosUrl(): Record<string, string | null> {
    const c = this.consulta(), k = this.clave(), cu = this.cuenta();
    return { dimension: c.dimension, desde: c.desde, hasta: c.hasta, clave: k || null, cuenta: k && cu ? cu : null };
  }

  private escribirUrl(): void {
    const q = this.parametrosUrl();
    this.urlEscrita = claveUrl(q);
    void this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: q });
  }

  private leerUrl(qp: ParamMap): void {
    const q = { dimension: qp.get('dimension'), desde: qp.get('desde'), hasta: qp.get('hasta'), clave: qp.get('clave') || null, cuenta: qp.get('clave') ? qp.get('cuenta') || null : null };
    if (claveUrl(q) === this.urlEscrita) return;
    // Entrada sin parámetros (el menú): se conserva lo que se estaba viendo y se reescribe la URL.
    if (!q.dimension && !q.desde && !q.hasta && !q.clave) { this.escribirUrl(); return; }
    if (q.dimension && DIMENSIONES.some(d => d.valor === q.dimension) && q.dimension !== this.dimension()) this.dimension.set(q.dimension as Dimension);
    const r = rangoDeUrl(q.desde, q.hasta);
    if (r && (r.desde !== this.consulta().desde || r.hasta !== this.consulta().hasta)) { this.desde.set(r.desde); this.hasta.set(r.hasta); }
    if (q.clave !== this.clave()) this.clave.set(q.clave);
    if (q.cuenta !== this.cuenta()) this.cuenta.set(q.cuenta);
  }

  // ── Carga ──────────────────────────────────────────────────────────────────

  cargar(q: Consulta = this.consulta()): void {
    this.peticion?.unsubscribe();
    // Otra dimensión: las filas viejas no dicen nada de la nueva (esqueleto en vez de atenuarlas).
    if (this.reporte() && this.reporte()!.dimension !== q.dimension) this.reporte.set(null);
    this.cargando.set(true);
    this.error.set(null);
    this.petEmpresa?.unsubscribe();
    this.tendenciaEmpresa.set(null);
    this.petEmpresa = this.api.rentabilidadTendencia(q.dimension, '*', q.desde, q.hasta).subscribe({
      next: t => this.tendenciaEmpresa.set((t ?? []).map(normalizarPunto)),
      error: () => this.tendenciaEmpresa.set([]),
    });
    this.peticion = this.api.rentabilidad(q.dimension, q.desde, q.hasta).subscribe({
      next: r => {
        const rep = normalizarReporte(r, q);
        this.reporte.set(rep);
        this.cargando.set(false);
        // El valor de la URL ya no existe en este rango: se cierra el detalle.
        const k = this.clave();
        if (k && !rep.filas.some(f => (k === SIN_ASIGNAR ? f.sin_asignar : f.clave === k))) {
          this.clave.set(null);
          this.cuenta.set(null);
        }
      },
      error: e => {
        this.error.set(mensajeError(e, 'No se pudo calcular la rentabilidad'));
        // No se deja a la vista un reporte de otro rango como si fuera el pedido.
        const r = this.reporte();
        if (r && (r.dimension !== q.dimension || r.desde !== q.desde || r.hasta !== q.hasta)) this.reporte.set(null);
        this.cargando.set(false);
      },
    });
  }

  private cargarDetalle(q: Consulta, k: string): void {
    const clave = k === SIN_ASIGNAR ? null : k;
    this.petDetalle?.unsubscribe();
    this.petTendencia?.unsubscribe();
    this.cargandoDetalle.set(true);
    this.errorDetalle.set(null);
    this.cuentas.set(null);
    this.tendencia.set(null);
    let pendientes = 2;
    const fin = () => { if (--pendientes === 0) this.cargandoDetalle.set(false); };
    this.petDetalle = this.api.rentabilidadDetalle(q.dimension, clave, q.desde, q.hasta).subscribe({
      next: r => {
        const cs = ((r?.['cuentas'] ?? []) as Record<string, any>[]).map(normalizarCuenta);
        this.cuentas.set(cs);
        // La cuenta de la URL ya no está en este valor: se suelta.
        const c = this.cuenta();
        if (c && !cs.some(x => x.cuenta.startsWith(c))) this.cuenta.set(null);
        fin();
      },
      error: e => { this.errorDetalle.set(mensajeError(e, 'No se pudo cargar el detalle por cuenta')); this.cuentas.set([]); fin(); },
    });
    this.petTendencia = this.api.rentabilidadTendencia(q.dimension, clave, q.desde, q.hasta).subscribe({
      next: t => { this.tendencia.set((t ?? []).map(normalizarPunto)); fin(); },
      error: () => { this.tendencia.set([]); fin(); },
    });
  }

  private cargarLineas(q: Consulta, k: string, cuenta: string): void {
    this.petLineas?.unsubscribe();
    this.cargandoLineas.set(true);
    this.cargandoMas.set(false);
    this.errorLineas.set(null);
    this.lineas.set(null);
    this.totalLineas.set(null);
    this.truncado.set(false);
    this.verTodosComprobantes.set(false);
    this.petLineas = this.api.rentabilidadDetalle(q.dimension, k === SIN_ASIGNAR ? null : k, q.desde, q.hasta, cuenta, PAGINA_LINEAS, 0).subscribe({
      next: r => {
        const ls = ((r?.['lineas'] ?? []) as Record<string, any>[]).map(normalizarLinea);
        this.lineas.set(ls);
        this.totalLineas.set(numONulo(r?.['total_lineas']) ?? ls.length);
        this.truncado.set(r?.['truncado'] === true);
        this.cargandoLineas.set(false);
      },
      error: e => { this.errorLineas.set(mensajeError(e, 'No se pudieron cargar las líneas de la cuenta')); this.lineas.set([]); this.cargandoLineas.set(false); },
    });
  }

  /** Siguiente página de líneas (se agregan a las ya cargadas). */
  cargarMas(): void {
    const k = this.clave(), c = this.cuenta(), actuales = this.lineas();
    if (!k || !c || !actuales || this.cargandoMas()) return;
    const q = this.consulta();
    this.cargandoMas.set(true);
    this.errorLineas.set(null);
    this.petLineas?.unsubscribe();
    this.petLineas = this.api.rentabilidadDetalle(q.dimension, k === SIN_ASIGNAR ? null : k, q.desde, q.hasta, c, PAGINA_LINEAS, actuales.length).subscribe({
      next: r => {
        const nuevas = ((r?.['lineas'] ?? []) as Record<string, any>[]).map(normalizarLinea);
        this.lineas.set([...actuales, ...nuevas]);
        this.totalLineas.set(numONulo(r?.['total_lineas']) ?? this.totalLineas());
        this.truncado.set(r?.['truncado'] === true && nuevas.length > 0);
        this.cargandoMas.set(false);
      },
      error: e => { this.errorLineas.set(mensajeError(e, 'No se pudieron cargar más líneas')); this.cargandoMas.set(false); },
    });
  }

  /** Cuántas líneas trae el siguiente «Cargar más». */
  readonly siguientePagina = computed(() => {
    const total = this.totalLineas(), n = this.lineas()?.length ?? 0;
    return total === null ? PAGINA_LINEAS : Math.max(0, Math.min(PAGINA_LINEAS, total - n));
  });

  private limpiarDetalle(): void {
    this.petDetalle?.unsubscribe();
    this.petTendencia?.unsubscribe();
    this.cuentas.set(null);
    this.tendencia.set(null);
    this.errorDetalle.set(null);
    this.cargandoDetalle.set(false);
  }

  reintentarDetalle(): void {
    const k = this.clave();
    if (k) this.cargarDetalle(this.consulta(), k);
  }

  reintentarLineas(): void {
    const k = this.clave(), c = this.cuenta();
    if (k && c) this.cargarLineas(this.consulta(), k, c);
  }

  // ── Controles ──────────────────────────────────────────────────────────────

  elegirDimension(d: Dimension): void {
    if (d === this.dimension()) return;
    this.dimension.set(d);
    this.clave.set(null);
    this.cuenta.set(null);
    this.texto.set('');
  }

  dimensionDisponible(d: Dimension): boolean {
    const ds = this.reporte()?.dimensiones;
    return !ds || !ds.length || ds.includes(d);
  }

  aplicarAtajo(a: Atajo): void {
    this.ultimoAtajo = a;
    const r = rangoAtajo(a, this.ctx.anio(), this.ctx.periodo());
    this.desde.set(r.desde);
    this.hasta.set(r.hasta);
  }

  ayudaAtajo(a: Atajo): string {
    const r = rangoAtajo(a, this.ctx.anio(), this.ctx.periodo());
    return textoRango(r.desde, r.hasta);
  }

  cambiarDesde(v: string): void {
    if (!esFecha(v)) return;
    this.desde.set(v);
    if (v > this.hasta()) this.hasta.set(v);
  }

  cambiarHasta(v: string): void {
    if (!esFecha(v)) return;
    this.hasta.set(v);
    if (v < this.desde()) this.desde.set(v);
  }

  ordenar(col: ColOrden): void {
    this.orden.update(o => (o.col === col ? { col, dir: o.dir === 'desc' ? 'asc' : 'desc' } : { col, dir: col === 'clave' ? 'asc' : 'desc' }));
  }

  ariaOrden(col: ColOrden): 'ascending' | 'descending' | 'none' {
    const o = this.orden();
    return o.col !== col ? 'none' : o.dir === 'asc' ? 'ascending' : 'descending';
  }

  iconoOrden(col: ColOrden): string {
    const o = this.orden();
    return o.col !== col ? 'unfold_more' : o.dir === 'asc' ? 'arrow_upward' : 'arrow_downward';
  }

  // ── Drill-down ─────────────────────────────────────────────────────────────

  claveDe(f: FilaRentabilidad): string { return f.sin_asignar ? SIN_ASIGNAR : f.clave; }

  esSel(f: FilaRentabilidad): boolean { return this.clave() === this.claveDe(f); }

  elegir(f: FilaRentabilidad): void {
    const k = this.claveDe(f);
    if (this.clave() === k) { this.irADetalle(); return; }
    this.clave.set(k);
    this.cuenta.set(null);
    this.irADetalle();
  }

  teclaFila(ev: KeyboardEvent, f: FilaRentabilidad): void {
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); this.elegir(f); }
  }

  cerrarDetalle(): void {
    this.clave.set(null);
    this.cuenta.set(null);
  }

  verSinAsignar(): void {
    const f = this.filaSinAsignar();
    if (f) this.elegir(f);
  }

  clicGrafica(ev: ECElementEvent): void {
    const f = this.top()[Number(ev.dataIndex)];
    if (f) this.elegir(f);
  }

  elegirCuenta(c: CuentaDetalle): void {
    this.cuenta.set(this.cuenta() === c.cuenta ? null : c.cuenta);
    if (this.cuenta()) this.irA('rt-lineas');
  }

  /** Clic en el grupo: líneas de todas sus subcuentas por el prefijo común («4155», «5»…). */
  elegirGrupo(prefijo: string): void {
    if (!prefijo) return;
    this.cuenta.set(this.cuenta() === prefijo ? null : prefijo);
    if (this.cuenta()) this.irA('rt-lineas');
  }

  teclaGrupo(ev: KeyboardEvent, prefijo: string): void {
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); this.elegirGrupo(prefijo); }
  }

  teclaCuenta(ev: KeyboardEvent, c: CuentaDetalle): void {
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); this.elegirCuenta(c); }
  }

  verCuenta(c: CuentaDetalle, ev?: Event): void {
    ev?.stopPropagation();
    this.panel.abrir({ tipo: 'cuenta', codigo: c.cuenta, titulo: `${c.cuenta} ${c.nombre}` });
  }

  verComprobante(id: string, numero?: string | null, ev?: Event): void {
    ev?.stopPropagation();
    if (id) this.panel.abrir({ tipo: 'comprobante', id, titulo: numero ?? 'Comprobante' });
  }

  verTercero(l: LineaDetalle, ev?: Event): void {
    ev?.stopPropagation();
    if (l.party_id) this.panel.abrir({ tipo: 'tercero', id: l.party_id, titulo: l.tercero ?? 'Tercero' });
  }

  /** Movimientos completos de la cuenta en el auxiliar (meses completos del rango, mismo año). */
  readonly movimientosPosibles = computed(() => this.consulta().desde.slice(0, 4) === this.consulta().hasta.slice(0, 4));

  verMovimientos(): void {
    const c = this.cuentaSel();
    if (!c || !this.movimientosPosibles()) return;
    const q = this.consulta();
    const anio = Number(q.desde.slice(0, 4));
    const desde = Number(q.desde.slice(5, 7)), hasta = Number(q.hasta.slice(5, 7));
    const k = this.clave();
    const cc = q.dimension === 'cc' && k && k !== SIN_ASIGNAR ? k : null;
    this.panel.abrir({
      tipo: 'movimientos', cuenta: c.cuenta, anio, desde, hasta, cc,
      titulo: `${c.cuenta} ${c.nombre}${cc ? ' · CC ' + cc : ''} · ${MESES_CORTOS[desde - 1]}–${MESES_CORTOS[hasta - 1]} ${anio}`,
    });
  }

  private irADetalle(): void { this.irA('rt-detalle'); }

  private irA(id: string): void {
    setTimeout(() => {
      const el = this.host.nativeElement.querySelector<HTMLElement>(`#${id}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }

  /**
   * Esc cierra de a una capa: el panel lateral (lo cierra el shell), luego las líneas y por último
   * el detalle. Se escucha en captura para leer el panel ANTES de que el shell lo cierre.
   */
  private escape(ev: KeyboardEvent): void {
    if (ev.key !== 'Escape' || ev.defaultPrevented || this.panel.abierto()) return;
    const t = ev.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    // Tabla a pantalla completa, diálogos y menús manejan su propio Esc.
    if (document.querySelector('app-tabla-estandar.te-completa, .mat-mdc-dialog-container, .mat-mdc-menu-panel, .swal2-container')) return;
    if (this.cuenta()) this.cuenta.set(null);
    else if (this.clave()) this.cerrarDetalle();
  }

  // ── Presentación ───────────────────────────────────────────────────────────

  pct(v: number | null | undefined): string { return pctTexto(v); }

  /** Mini-barra divergente del resultado: ancho relativo al mayor |resultado| de la tabla. */
  anchoBarra(v: number): number { return Math.min(50, (Math.abs(v) / this.escalaBarra()) * 50); }

  nombreRubro(r: Rubro | null): string { return RUBROS.find(x => x.clave === r)?.nombre ?? 'Otras'; }

  etiquetaClave(f: FilaRentabilidad): string { return f.sin_asignar ? `Sin ${this.info().singular}` : f.clave; }

  // ── Exportar ───────────────────────────────────────────────────────────────

  private filasExportables(): { encabezados: string[]; filas: (string | number | null)[][]; total: (string | number | null)[] } | null {
    const r = this.reporte();
    if (!r) return null;
    const info = this.info();
    const encabezados = [info.etiqueta + (info.sufijo ? ` (${info.sufijo})` : ''), 'Ingresos', 'Costos', 'Gastos', 'Margen bruto', 'Resultado',
      'Margen bruto %', 'Resultado %', 'Participación en ingresos %', 'Comprobantes'];
    const filas = this.filas().map(f => [f.clave, f.ingresos, f.costos, f.gastos, f.margen_bruto, f.resultado,
      f.margen_bruto_pct, f.resultado_pct, f.participacion_ingresos_pct, f.comprobantes]);
    const t = r.totales;
    const total = ['Total', t.ingresos, t.costos, t.gastos, t.margen_bruto, t.resultado,
      t.ingresos ? redondear((t.margen_bruto / t.ingresos) * 100) : null, t.ingresos ? redondear((t.resultado / t.ingresos) * 100) : null, t.ingresos ? 100 : null, null];
    return { encabezados, filas, total };
  }

  private nombreArchivo(): string {
    const c = this.consulta();
    return `Rentabilidad por ${this.info().singular} ${this.ctx.empresa()?.nombre_corto ?? ''} ${c.desde} a ${c.hasta}`.replace(/\s+/g, ' ').trim();
  }

  async exportarXlsx(): Promise<void> {
    const x = this.filasExportables();
    if (!x || this.exportando()) return;
    this.exportando.set(true);
    try {
      const emp = this.ctx.empresa();
      const r = this.reporte()!;
      const filas: FilaExcel[] = x.filas.map((celdas, i) => ({ celdas, estilo: this.filas()[i]?.sin_asignar ? 'grupo' : undefined }));
      if (this.filtroActivo()) {
        const v = this.totalesVisibles();
        filas.push({ celdas: [`Visibles con el filtro (${v.n})`, v.ingresos, v.costos, v.gastos, v.margen_bruto, v.resultado, null, null, null, null], estilo: 'total' });
      }
      filas.push({ celdas: x.total, estilo: 'total' });
      await exportarExcel({
        archivo: this.nombreArchivo(),
        hoja: 'Rentabilidad',
        titulo: `Rentabilidad por ${this.info().singular} · ${emp?.razon_social ?? emp?.nombre_corto ?? ''}`,
        subtitulos: [
          emp ? `NIT ${emp.nit}${emp.dv ? '-' + emp.dv : ''} · ${this.rangoTexto()}` : this.rangoTexto(),
          `Cobertura de la dimensión: ingresos ${pctTexto(r.cobertura.ingresos)} · costos ${pctTexto(r.cobertura.costos)} · gastos ${pctTexto(r.cobertura.gastos)}`,
          `Ingresos = clase 4 · costos = clases 6 y 7 · gastos = clase 5${this.texto().trim() ? ' · Filtro: «' + this.texto().trim() + '»' : ''} · Generado ${new Date().toLocaleString('es-CO')}`,
        ],
        columnas: [
          { titulo: x.encabezados[0], ancho: 32 },
          ...x.encabezados.slice(1, 6).map(t => ({ titulo: t, cifra: true, ancho: 18 })),
          ...x.encabezados.slice(6, 9).map(t => ({ titulo: t, ancho: 14 })),
          { titulo: 'Comprobantes', ancho: 13 },
        ],
        filas,
      });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo generar el Excel', text: String((e as Error)?.message ?? e) });
    } finally {
      this.exportando.set(false);
    }
  }

  exportarCsv(): void {
    const x = this.filasExportables();
    if (!x) return;
    const num = (v: string | number | null) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v).replace('.', ',') : v);
    descargarCSV({ encabezados: x.encabezados, filas: [...x.filas, x.total].map(f => f.map(num)) }, this.nombreArchivo().replace(/[^\w\-áéíóúñÁÉÍÓÚÑ ]+/g, '_'));
  }
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function medir(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(max-width: 700px)').matches;
}

/** Opciones de la gráfica de tendencia: ingresos contra costos + gastos (apilados) y la línea del resultado. */
function opcionesTendencia(t: PuntoTendencia[], c: Consulta, angosto: boolean): EChartsOption | null {
  const meses = mesesDelRango(c.desde, c.hasta);
  if (!meses.length) return null;
  const porMes = new Map(t.map(p => [`${p.anio}-${p.mes}`, p]));
  const variosAnios = meses[0].anio !== meses[meses.length - 1].anio;
  const etiquetas = meses.map(m => `${MESES_CORTOS[m.mes - 1]}${variosAnios ? ' ' + String(m.anio).slice(2) : ''}`);
  const serie = (k: Rubro) => meses.map(m => Math.round(Number(porMes.get(`${m.anio}-${m.mes}`)?.[k] ?? 0) * 100) / 100);
  const ing = serie('ingresos'), cos = serie('costos'), gas = serie('gastos');
  const res = meses.map((_, i) => Math.round((ing[i] - cos[i] - gas[i]) * 100) / 100);
  return {
    grid: { left: 4, right: 10, top: 34, bottom: 4, containLabel: true },
    legend: { type: angosto ? 'scroll' : 'plain', top: 0, left: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11.5 } },
    tooltip: { trigger: 'axis', valueFormatter: v => pesos(Number(v)) },
    xAxis: { type: 'category', data: etiquetas, axisTick: { show: false } },
    yAxis: {
      type: 'value', splitNumber: angosto ? 3 : 5,
      axisLabel: { formatter: (v: number) => compacto(v).replace('$ ', '') },
      splitLine: { lineStyle: { type: 'dashed', opacity: 0.5 } },
    },
    series: [
      { name: 'Ingresos', type: 'bar', data: ing, barMaxWidth: 18, itemStyle: { color: RUBROS[0].color, borderRadius: [4, 4, 0, 0] } },
      { name: 'Costos', type: 'bar', stack: 'egresos', data: cos, barMaxWidth: 18, itemStyle: { color: RUBROS[1].color } },
      { name: 'Gastos', type: 'bar', stack: 'egresos', data: gas, barMaxWidth: 18, itemStyle: { color: RUBROS[2].color, borderRadius: [4, 4, 0, 0] } },
      { name: 'Resultado', type: 'line', data: res, smooth: true, symbolSize: 6, itemStyle: { color: VERDE }, lineStyle: { width: 2 } },
    ],
  };
}

/** Prefijo común de un grupo de cuentas («415515», «415520» → «4155»); '' si no hay. */
function prefijoComun(cuentas: string[]): string {
  if (!cuentas.length) return '';
  let p = cuentas[0];
  for (const c of cuentas) { while (p && !c.startsWith(p)) p = p.slice(0, -1); }
  // Una sola cuenta: su propio código ya se elige desde su fila.
  return cuentas.length > 1 ? p : '';
}

function claveUrl(q: Record<string, string | null>): string {
  return ['dimension', 'desde', 'hasta', 'clave', 'cuenta'].map(k => q[k] ?? '').join('|');
}

function num(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function numONulo(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function redondear(v: number): number { return Math.round(v * 100) / 100; }

function dimensionValida(v: string | null): Dimension {
  return DIMENSIONES.some(d => d.valor === v) ? (v as Dimension) : 'usuaria';
}

function esFecha(v: string | null | undefined): v is string {
  return !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(v + 'T00:00:00').getTime());
}

function rangoDeUrl(d: string | null, h: string | null): { desde: string; hasta: string } | null {
  if (!esFecha(d) || !esFecha(h)) return null;
  return d <= h ? { desde: d, hasta: h } : { desde: h, hasta: d };
}

function iso(a: number, m: number, d: number): string {
  return `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function finDeMes(a: number, m: number): number { return new Date(a, m, 0).getDate(); }

/** Rangos de los atajos, relativos al período de la barra del módulo. */
export function rangoAtajo(a: Atajo, anio: number, periodo: number): { desde: string; hasta: string } {
  const p = Math.min(Math.max(periodo, 1), 12);
  switch (a) {
    case 'mes': return { desde: iso(anio, p, 1), hasta: iso(anio, p, finDeMes(anio, p)) };
    case 'mes_anterior': {
      const aa = p === 1 ? anio - 1 : anio, pp = p === 1 ? 12 : p - 1;
      return { desde: iso(aa, pp, 1), hasta: iso(aa, pp, finDeMes(aa, pp)) };
    }
    case 'trimestre': {
      const ini = Math.floor((p - 1) / 3) * 3 + 1;
      return { desde: iso(anio, ini, 1), hasta: iso(anio, ini + 2, finDeMes(anio, ini + 2)) };
    }
    case 'anio': return { desde: iso(anio, 1, 1), hasta: iso(anio, p, finDeMes(anio, p)) };
  }
}

function textoRango(desde: string, hasta: string): string {
  const [ad, md, dd] = desde.split('-').map(Number);
  const [ah, mh, dh] = hasta.split('-').map(Number);
  const mesCompleto = dd === 1 && dh === finDeMes(ah, mh);
  if (mesCompleto) {
    if (ad === ah && md === mh) return `${MESES[md - 1]} ${ad}`;
    if (ad === ah) return `${MESES[md - 1]} a ${MESES[mh - 1].toLowerCase()} ${ad}`;
    return `${MESES[md - 1]} ${ad} a ${MESES[mh - 1].toLowerCase()} ${ah}`;
  }
  return `${fechaCorta(desde)} a ${fechaCorta(hasta)}`;
}

function mesesDelRango(desde: string, hasta: string): { anio: number; mes: number }[] {
  let a = Number(desde.slice(0, 4)), m = Number(desde.slice(5, 7));
  const af = Number(hasta.slice(0, 4)), mf = Number(hasta.slice(5, 7));
  const out: { anio: number; mes: number }[] = [];
  while ((a < af || (a === af && m <= mf)) && out.length < 60) {
    out.push({ anio: a, mes: m });
    m++;
    if (m > 12) { m = 1; a++; }
  }
  return out;
}

export function pctTexto(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  return `${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 }).format(Number(v))} %`;
}

function tonoCobertura(p: number | null): 'ok' | 'warn' | 'danger' | 'nulo' {
  if (p === null) return 'nulo';
  if (p >= 90) return 'ok';
  if (p >= 50) return 'warn';
  return 'danger';
}

function rubroDe(cuenta: string): Rubro | null {
  const c = (cuenta ?? '').charAt(0);
  if (c === '4') return 'ingresos';
  if (c === '5') return 'gastos';
  if (c === '6' || c === '7') return 'costos';
  return null;
}

function escaparHtml(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function normalizarReporte(r: Record<string, any>, q: Consulta): Reporte {
  const t = r?.['totales'] ?? {};
  const c = r?.['cobertura_pct'] ?? {};
  const filas = ((r?.['filas'] ?? []) as Record<string, any>[]).map(f => ({
    clave: String(f['clave'] ?? SIN_ASIGNAR),
    ingresos: num(f['ingresos']), costos: num(f['costos']), gastos: num(f['gastos']),
    margen_bruto: num(f['margen_bruto']), resultado: num(f['resultado']),
    margen_bruto_pct: numONulo(f['margen_bruto_pct']), resultado_pct: numONulo(f['resultado_pct']),
    participacion_ingresos_pct: numONulo(f['participacion_ingresos_pct']),
    comprobantes: num(f['comprobantes']), sin_asignar: f['sin_asignar'] === true,
  }));
  return {
    dimension: (r?.['dimension'] ?? q.dimension) as Dimension,
    desde: String(r?.['desde'] ?? q.desde), hasta: String(r?.['hasta'] ?? q.hasta),
    filas,
    totales: { ingresos: num(t['ingresos']), costos: num(t['costos']), gastos: num(t['gastos']), margen_bruto: num(t['margen_bruto']), resultado: num(t['resultado']), comprobantes: numONulo(t['comprobantes']) },
    cobertura: { ingresos: numONulo(c['ingresos']), costos: numONulo(c['costos']), gastos: numONulo(c['gastos']) },
    dimensiones: ((r?.['dimensiones'] ?? []) as unknown[]).map(String),
  };
}

function normalizarPunto(p: Record<string, any>): PuntoTendencia {
  return { anio: num(p['anio']), mes: num(p['mes']), ingresos: num(p['ingresos']), costos: num(p['costos']), gastos: num(p['gastos']) };
}

function normalizarCuenta(c: Record<string, any>): CuentaDetalle {
  const cuenta = String(c['cuenta'] ?? '');
  return { cuenta, nombre: String(c['nombre'] ?? ''), debitos: num(c['debitos']), creditos: num(c['creditos']), valor: num(c['valor']), lineas: num(c['lineas']), rubro: rubroDe(cuenta) };
}

function normalizarLinea(l: Record<string, any>): LineaDetalle {
  const cuenta = String(l['account_codigo'] ?? '');
  const debito = num(l['debito']), credito = num(l['credito']);
  const dims: Record<string, string | null> = {};
  for (const d of DIMS_LINEA) dims[d.clave] = l[d.clave] ?? null;
  return {
    entry_id: String(l['entry_id'] ?? ''), numero: l['numero'] ?? null, voucher_type: l['voucher_type'] ?? null, fecha: l['fecha'] ?? null,
    account_codigo: cuenta, party_id: l['party_id'] ?? null, tercero: l['tercero'] ?? null, descripcion: l['descripcion'] ?? null,
    debito, credito, valor: rubroDe(cuenta) === 'ingresos' ? credito - debito : debito - credito, dims,
  };
}
