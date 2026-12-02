import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NgxEchartsDirective } from 'ngx-echarts';
import type { EChartsOption } from 'echarts';
import { Subscription } from 'rxjs';
import Swal from 'sweetalert2';

import { ColumnaTabla, PieTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { provideEchartsTema } from '@/app/shared/utils/echarts-tema';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Cuenta, MESES, MESES_CORTOS } from '../../core/fincore.models';
import { cifra, compacto, fechaHora, leerMonto, pesos, sumar } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

type EstadoPpto = 'BORRADOR' | 'APROBADO' | 'REEMPLAZADO';
type Dimension = 'cc' | 'usuaria' | 'puesto' | 'sede' | 'proyecto' | 'unidad';
type Pestana = 'lineas' | 'ejecucion' | 'versiones';
type Alerta = 'SOBREEJECUCION' | 'SUBEJECUCION' | 'SIN_PRESUPUESTO';
type TipoLinea = 'INGRESO' | 'GASTO' | 'COSTO';
type VistaGrafica = 'egresos' | 'ingresos' | 'resultado';

interface PresupuestoFila {
  id: string; anio: number; nombre: string; version: number; dimension: Dimension | null; estado: EstadoPpto;
  lineas: number; ingresos: number; egresos: number; creado_por: string | null; creado_en: string | null; aprobado_por: string | null; aprobado_en: string | null;
}
interface LineaPpto { cuenta: string; nombre: string | null; clave: string | null; meses: number[]; total: number }
interface DetallePpto {
  id: string; anio: number; nombre: string; version: number; dimension: Dimension | null; estado: EstadoPpto; notas: string | null;
  creado_por: string | null; creado_por_ref: string | null; creado_en: string | null; aprobado_por: string | null; aprobado_en: string | null;
  lineas: LineaPpto[]; puedo_aprobar: boolean;
}
interface ErrorCarga { fila: number; motivo: string; linea?: string }
/** Fila editable de la grilla (uid local para el seguimiento). */
interface FilaEdit { uid: number; cuenta: string; nombre: string | null; clave: string; meses: number[] }
interface FilaEjec {
  cuenta: string; nombre: string | null; clave: string | null; tipo: TipoLinea; meses: number[]; real_meses: number[]; presupuesto_acumulado: number; real_acumulado: number;
  variacion: number; ejecucion_pct: number | null; presupuesto_anual: number; alerta: Alerta | null;
}
interface Totales { ingresos_presupuesto: number; ingresos_real: number; egresos_presupuesto: number; egresos_real: number; resultado_presupuesto: number; resultado_real: number }
interface Ejecucion { hasta_mes: number; umbral_alerta_pct: number; filas: FilaEjec[]; totales: Totales; alertas: number }
interface PuntoMes { mes: number; ingP: number; ingR: number; egrP: number; egrR: number }
interface Grupo { clave: string; nombre: string; anio: number; dimension: Dimension | null; vigente: PresupuestoFila; versiones: PresupuestoFila[] }
interface ValorDim { codigo: string; nombre: string }

const DIMENSIONES: { codigo: Dimension; nombre: string; dim: string; ayuda: string }[] = [
  { codigo: 'cc', nombre: 'Centro de costo', dim: 'CC', ayuda: 'Operación, monitoreo, administración…' },
  { codigo: 'usuaria', nombre: 'Empresa usuaria (EST)', dim: 'USUARIA', ayuda: 'Una línea por cliente usuario de la temporal' },
  { codigo: 'puesto', nombre: 'Puesto de vigilancia', dim: 'PUESTO', ayuda: 'Presupuesto por puesto' },
  { codigo: 'sede', nombre: 'Sede', dim: 'SEDE', ayuda: 'Bogotá, Medellín…' },
  { codigo: 'proyecto', nombre: 'Proyecto / contrato', dim: 'PROYECTO', ayuda: 'Por contrato con el cliente' },
  { codigo: 'unidad', nombre: 'Unidad de negocio', dim: 'UNIDAD', ayuda: 'Vigilancia, temporal, tecnología…' },
];
const PARAM_UMBRAL = 'presupuesto.alerta_sobreejecucion_pct';
const ALERTAS: Record<Alerta, string> = { SOBREEJECUCION: 'Sobre-ejecución', SUBEJECUCION: 'Sub-ejecución', SIN_PRESUPUESTO: 'Sin presupuesto' };
const TIPOS: Record<TipoLinea, string> = { INGRESO: 'Ingreso', GASTO: 'Gasto', COSTO: 'Costo' };

/**
 * Presupuesto y ejecución [ACT-03]: presupuestos por año (con dimensión opcional) y versiones; grilla de
 * 12 meses editable en borrador (pegar desde Excel, CSV, «desde lo real»); aprobación con segregación
 * de funciones; ejecución acumulada contra el libro con semáforo por el umbral del parámetro.
 */
@Component({
  selector: 'app-fin-presupuesto',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [...TABLA_ESTANDAR, MatIconModule, MatTooltipModule, NgxEchartsDirective, SelectorCuenta],
  providers: [provideEchartsTema()],
  templateUrl: './presupuesto.html',
  styleUrls: ['../../styles/fin-comun.css', './presupuesto.css'],
})
export class Presupuesto {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly fechaHora = fechaHora;
  readonly meses = MESES;
  readonly mesesCortos = MESES_CORTOS.slice(0, 12);
  readonly indicesMes = Array.from({ length: 12 }, (_, i) => i);
  readonly dimensiones = DIMENSIONES;
  readonly alertasTexto = ALERTAS;
  readonly Math = Math;

  // ── Lista ────────────────────────────────────────────────────────────────
  readonly anio = signal(new Date().getFullYear());
  readonly anios = computed(() => { const a = new Date().getFullYear(); return [a + 1, a, a - 1, a - 2]; });
  readonly lista = signal<PresupuestoFila[]>([]);
  readonly cargandoLista = signal(true);
  readonly errorLista = signal<string | null>(null);
  readonly usuario = signal<{ ref: string | null; nombre: string | null } | null>(null);
  readonly dims = signal<Record<string, ValorDim[]>>({});

  // ── Detalle ──────────────────────────────────────────────────────────────
  readonly seleccion = signal<string | null>(null);
  readonly detalle = signal<DetallePpto | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly pestana = signal<Pestana>('lineas');
  readonly filas = signal<FilaEdit[]>([]);
  readonly sucio = signal(false);
  readonly errores = signal<ErrorCarga[]>([]);
  readonly filtroTexto = signal('');
  readonly filtroTipoLinea = signal<'todos' | 'ingresos' | 'egresos'>('todos');
  readonly trabajando = signal(false);
  private uid = 0;

  // ── Ejecución ────────────────────────────────────────────────────────────
  readonly hasta = signal(1);
  readonly ejecucion = signal<Ejecucion | null>(null);
  readonly cargandoEjec = signal(false);
  readonly errorEjec = signal<string | null>(null);
  readonly filtroTipo = signal<'' | TipoLinea>('');
  readonly filtroAlerta = signal<'' | Alerta | 'CUALQUIERA'>('');
  /** Presupuesto y real por mes (enero … hasta), de `meses` y `real_meses` de cada fila. */
  readonly serie = computed<PuntoMes[] | null>(() => {
    const ej = this.ejecucion();
    if (!ej) return null;
    return Array.from({ length: ej.hasta_mes }, (_, i) => {
      const p: PuntoMes = { mes: i + 1, ingP: 0, ingR: 0, egrP: 0, egrR: 0 };
      for (const f of ej.filas) {
        if (f.tipo === 'INGRESO') { p.ingP = sumar([p.ingP, f.meses[i]]); p.ingR = sumar([p.ingR, f.real_meses[i]]); }
        else { p.egrP = sumar([p.egrP, f.meses[i]]); p.egrR = sumar([p.egrR, f.real_meses[i]]); }
      }
      return p;
    });
  });
  readonly vistaGrafica = signal<VistaGrafica>('egresos');

  // ── Diálogos ─────────────────────────────────────────────────────────────
  readonly formNuevo = signal<{ nombre: string; anio: number; dimension: '' | Dimension; notas: string } | null>(null);
  readonly formReal = signal<{ anioBase: number; ajuste: string } | null>(null);
  readonly formImportar = signal<{ archivo: File | null; reemplazar: boolean } | null>(null);

  private peticionDetalle?: Subscription;
  private peticionEjec?: Subscription;
  private pedido: { id: string; vista: Pestana | null } | null = null;

  // ── Derivados ────────────────────────────────────────────────────────────
  readonly grupos = computed<Grupo[]>(() => {
    const m = new Map<string, PresupuestoFila[]>();
    for (const p of this.lista()) {
      const k = `${p.anio}|${p.nombre}`;
      (m.get(k) ?? m.set(k, []).get(k)!).push(p);
    }
    return [...m.entries()].map(([clave, vs]) => {
      const versiones = [...vs].sort((a, b) => b.version - a.version);
      const vigente = versiones.find(v => v.estado === 'APROBADO') ?? versiones[0];
      return { clave, nombre: vigente.nombre, anio: vigente.anio, dimension: vigente.dimension, vigente, versiones };
    });
  });

  readonly versiones = computed(() => {
    const d = this.detalle();
    if (!d) return [];
    return this.lista().filter(p => p.anio === d.anio && p.nombre === d.nombre).sort((a, b) => b.version - a.version);
  });

  readonly editable = computed(() => this.detalle()?.estado === 'BORRADOR');
  readonly dimDetalle = computed(() => DIMENSIONES.find(x => x.codigo === this.detalle()?.dimension) ?? null);
  readonly valoresDim = computed(() => { const d = this.dimDetalle(); return d ? this.dims()[d.dim] ?? [] : []; });

  readonly filasVisibles = computed(() => {
    const t = normalizarTexto(this.filtroTexto()), tipo = this.filtroTipoLinea();
    return this.filas().filter(f => {
      if (tipo === 'ingresos' && !f.cuenta.startsWith('4')) return false;
      if (tipo === 'egresos' && (f.cuenta.startsWith('4') || !f.cuenta)) return false;
      return !t || normalizarTexto(`${f.cuenta} ${f.nombre ?? ''} ${f.clave}`).includes(t);
    });
  });

  /** Totales por mes de toda la grilla: ingresos (4), egresos (5, 6, 7) y resultado. */
  readonly totalesGrilla = computed(() => {
    const ing = Array(12).fill(0) as number[], egr = Array(12).fill(0) as number[];
    for (const f of this.filas()) {
      if (!/^[4-7]/.test(f.cuenta)) continue;
      const destino = f.cuenta.startsWith('4') ? ing : egr;
      f.meses.forEach((v, i) => (destino[i] = sumar([destino[i], v])));
    }
    const res = ing.map((v, i) => sumar([v, -egr[i]]));
    return { ing, egr, res, ingTotal: sumar(ing), egrTotal: sumar(egr), resTotal: sumar(res) };
  });

  /** Errores locales de la grilla antes de enviar (el servidor descarta las filas inválidas al reemplazar). */
  readonly erroresGrilla = computed(() => {
    const dim = this.detalle()?.dimension, out: { uid: number; motivo: string }[] = [];
    const vistas = new Map<string, number>();
    for (const f of this.filas()) {
      if (!f.cuenta && f.meses.every(v => !v)) continue;
      if (!/^[4-7]\d{0,9}$/.test(f.cuenta)) { out.push({ uid: f.uid, motivo: f.cuenta ? `La cuenta ${f.cuenta} no es de resultados (4, 5, 6 o 7)` : 'Falta la cuenta' }); continue; }
      if (dim && !f.clave.trim()) { out.push({ uid: f.uid, motivo: `Falta el valor de ${this.dimDetalle()?.nombre.toLowerCase() ?? dim}` }); continue; }
      const k = `${f.cuenta}|${dim ? f.clave.trim().toUpperCase() : ''}`;
      if (vistas.has(k)) out.push({ uid: f.uid, motivo: `Repetida: ${f.cuenta}${dim ? ' · ' + f.clave.toUpperCase() : ''}` });
      vistas.set(k, f.uid);
    }
    return out;
  });
  readonly errorPorUid = computed(() => new Map(this.erroresGrilla().map(e => [e.uid, e.motivo])));

  readonly motivoNoAprobar = computed(() => {
    const d = this.detalle();
    if (!d) return 'Elija un presupuesto';
    if (d.estado !== 'BORRADOR') return `Está ${d.estado === 'APROBADO' ? 'aprobado' : 'reemplazado'}`;
    if (this.sucio()) return 'Guarde los cambios antes de aprobar';
    if (!d.lineas.length) return 'No tiene líneas';
    if (!d.puedo_aprobar) {
      const yo = this.usuario()?.ref;
      return yo && d.creado_por_ref === yo ? 'Usted lo preparó: lo aprueba otra persona (segregación de funciones)' : 'No puede aprobarlo (segregación de funciones)';
    }
    return null;
  });

  readonly hayBorrador = computed(() => this.versiones().find(v => v.estado === 'BORRADOR') ?? null);

  readonly kpisEjec = computed(() => {
    const t = this.ejecucion()?.totales;
    if (!t) return null;
    const pct = (r: number, p: number) => (p ? (r / p) * 100 : null);
    return [
      { id: 'ing', titulo: 'Ingresos', real: t.ingresos_real, ppto: t.ingresos_presupuesto, pct: pct(t.ingresos_real, t.ingresos_presupuesto), bueno: t.ingresos_real >= t.ingresos_presupuesto },
      { id: 'egr', titulo: 'Egresos', real: t.egresos_real, ppto: t.egresos_presupuesto, pct: pct(t.egresos_real, t.egresos_presupuesto), bueno: t.egresos_real <= t.egresos_presupuesto },
      { id: 'res', titulo: 'Resultado', real: t.resultado_real, ppto: t.resultado_presupuesto, pct: t.resultado_presupuesto ? (t.resultado_real / Math.abs(t.resultado_presupuesto)) * 100 : null,
        bueno: t.resultado_real >= t.resultado_presupuesto },
    ];
  });

  readonly conteoAlertas = computed(() => {
    const c: Record<Alerta, number> = { SOBREEJECUCION: 0, SUBEJECUCION: 0, SIN_PRESUPUESTO: 0 };
    for (const f of this.ejecucion()?.filas ?? []) if (f.alerta) c[f.alerta]++;
    return c;
  });

  readonly filasEjec = computed(() => {
    const tipo = this.filtroTipo(), al = this.filtroAlerta();
    return (this.ejecucion()?.filas ?? []).filter(f => (!tipo || f.tipo === tipo) && (!al || (al === 'CUALQUIERA' ? !!f.alerta : f.alerta === al)));
  });

  readonly grafica = computed<EChartsOption | null>(() => {
    const s = this.serie();
    if (!s?.length || s.every(p => !p.ingP && !p.ingR && !p.egrP && !p.egrR)) return null;
    const vista = this.vistaGrafica();
    const ppto = s.map(p => (vista === 'egresos' ? p.egrP : vista === 'ingresos' ? p.ingP : sumar([p.ingP, -p.egrP])));
    const real = s.map(p => (vista === 'egresos' ? p.egrR : vista === 'ingresos' ? p.ingR : sumar([p.ingR, -p.egrR])));
    const malo = (i: number) => (vista === 'egresos' ? real[i] > ppto[i] : real[i] < ppto[i]);
    return {
      grid: { left: 4, right: 12, top: 34, bottom: 4, containLabel: true },
      legend: { top: 0, left: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11 }, data: ['Presupuesto', 'Real'] },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: v => pesos(Number(v)) },
      xAxis: { type: 'category', data: s.map(p => MESES_CORTOS[p.mes - 1]), axisTick: { show: false } },
      yAxis: { type: 'value', splitNumber: 4, axisLabel: { formatter: (v: number) => compacto(v).replace('$ ', ''), hideOverlap: true }, splitLine: { lineStyle: { type: 'dashed', opacity: 0.5 } } },
      series: [
        { name: 'Presupuesto', type: 'bar', barMaxWidth: 22, barGap: '15%', itemStyle: { color: '#94A3B8', borderRadius: [3, 3, 0, 0] }, data: ppto.map(v => Math.round(v)) },
        { name: 'Real', type: 'bar', barMaxWidth: 22, data: real.map((v, i) => ({ value: Math.round(v), itemStyle: { color: malo(i) ? '#DC2626' : '#16A34A', borderRadius: [3, 3, 0, 0] } })) },
      ],
    };
  });

  // ── Tabla de ejecución ──────────────────────────────────────────────────
  readonly idEjec = (f: FilaEjec) => `${f.cuenta}|${f.clave ?? ''}`;
  readonly columnasEjec: ColumnaTabla<FilaEjec>[] = [
    { id: 'cuenta', header: 'Cuenta', valor: f => `${f.cuenta} ${f.nombre ?? ''}`, tarjeta: 'titulo', minAncho: '220px' },
    { id: 'clave', header: 'Valor', valor: f => f.clave ?? '', prioridad: 2, tarjeta: 'subtitulo' },
    { id: 'tipo', header: 'Tipo', valor: f => TIPOS[f.tipo], prioridad: 3 },
    { id: 'ppto', header: 'Presupuesto acum.', align: 'right', valor: f => f.presupuesto_acumulado, formato: f => cifra(f.presupuesto_acumulado), prioridad: 2 },
    { id: 'real', header: 'Real acum.', align: 'right', valor: f => f.real_acumulado, formato: f => cifra(f.real_acumulado), tarjeta: 'cuerpo' },
    { id: 'variacion', header: 'Variación', align: 'right', valor: f => f.variacion, formato: f => cifra(f.variacion), prioridad: 2 },
    { id: 'ejecucion', header: 'Ejecución', valor: f => f.ejecucion_pct ?? -1, formato: f => (f.ejecucion_pct === null ? '—' : this.pct(f.ejecucion_pct)), minAncho: '170px' },
    { id: 'anual', header: 'Presupuesto anual', align: 'right', valor: f => f.presupuesto_anual, formato: f => cifra(f.presupuesto_anual), prioridad: 3 },
    { id: 'alerta', header: 'Alerta', valor: f => (f.alerta ? ALERTAS[f.alerta] : ''), tarjeta: 'badge',
      badge: f => (f.alerta ? { texto: ALERTAS[f.alerta], tono: 'danger' } : { texto: 'En rango', tono: 'ok' }) },
  ];
  readonly pieEjec: PieTabla<FilaEjec> = fs => ({
    cuenta: `${fs.length} líneas`, ppto: cifra(sumar(fs.map(f => f.presupuesto_acumulado))), real: cifra(sumar(fs.map(f => f.real_acumulado))),
    variacion: cifra(sumar(fs.map(f => f.variacion))), anual: cifra(sumar(fs.map(f => f.presupuesto_anual))),
  });
  readonly claseFilaEjec = (f: FilaEjec) => (f.alerta ? 'pp-fila--alerta' : '');

  constructor() {
    // Mes de corte por defecto: el anterior al de hoy (en el año del presupuesto).
    this.hasta.set(mesPorDefecto(this.anio()));

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const id = q.get('id');
      if (!id) return;
      if (id === this.seleccion()) return;   // la URL la puso la propia pantalla
      const v = q.get('vista') as Pestana | null;
      const vista = v && ['lineas', 'ejecucion', 'versiones'].includes(v) ? v : null;
      if (this.cargandoLista()) this.pedido = { id, vista };   // la lista lo abre al llegar
      else this.abrir(id, vista ?? undefined);
    });

    effect(() => {
      const empresa = this.ctx.empresaId();
      const anio = this.anio();
      untracked(() => {
        if (!empresa) return;
        this.cargarLista(anio);
      });
    });

    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        this.api.estado().subscribe({ next: e => this.usuario.set((e['usuario'] as { ref: string | null; nombre: string | null } | undefined) ?? null), error: () => {} });
        this.api.dimensiones().subscribe({
          next: d => {
            const m: Record<string, ValorDim[]> = {};
            for (const v of d.valores.filter(x => x.activa)) (m[v.dimension.toUpperCase()] ??= []).push({ codigo: v.codigo, nombre: v.nombre });
            this.dims.set(m);
          },
          error: () => this.dims.set({}),
        });
      });
    });

    this.destroyRef.onDestroy(() => { this.peticionDetalle?.unsubscribe(); this.peticionEjec?.unsubscribe(); });
  }

  // ── Lista ────────────────────────────────────────────────────────────────
  cargarLista(anio = this.anio(), seleccionar?: string): void {
    this.cargandoLista.set(true);
    this.errorLista.set(null);
    this.api.presupuestos(anio).subscribe({
      next: ps => {
        const lista = (ps as unknown as PresupuestoFila[]).map(normalizarPpto);
        this.lista.set(lista);
        this.cargandoLista.set(false);
        const pedidoUrl = this.pedido;
        this.pedido = null;
        const pedido = seleccionar ?? pedidoUrl?.id ?? null;
        const vista = pedidoUrl && pedidoUrl.id === pedido ? pedidoUrl.vista ?? undefined : undefined;
        const actual = this.seleccion();
        if (pedido && (pedido !== actual || !this.detalle() || seleccionar)) {
          this.abrir(pedido, vista, true);
        } else if (!actual || !lista.some(p => p.id === actual)) {
          const primero = this.grupos()[0]?.vigente;
          if (primero) this.abrir(primero.id, undefined, true);
          else { this.seleccion.set(null); this.detalle.set(null); this.filas.set([]); }
        }
      },
      error: e => { this.cargandoLista.set(false); this.errorLista.set(mensajeError(e)); },
    });
  }

  cambiarAnio(v: string): void {
    const a = Number(v);
    if (!a || a === this.anio()) return;
    if (!this.confirmarDescarte()) return;
    this.anio.set(a);
    this.hasta.set(mesPorDefecto(a));
    this.seleccion.set(null);
    this.detalle.set(null);
  }

  // ── Detalle ──────────────────────────────────────────────────────────────
  abrir(id: string, vista?: Pestana, forzar = false): void {
    if (!forzar && id === this.seleccion()) { if (vista) this.elegirPestana(vista); return; }
    if (!forzar && !this.confirmarDescarte()) return;
    this.seleccion.set(id);
    this.cargandoDetalle.set(true);
    this.ejecucion.set(null);
    this.peticionDetalle?.unsubscribe();
    this.peticionDetalle = this.api.presupuesto(id).subscribe({
      next: d => {
        this.aplicarDetalle(d, true);
        this.cargandoDetalle.set(false);
        const det = this.detalle()!;
        if (det.anio !== this.anio()) { this.anio.set(det.anio); }
        this.hasta.set(mesPorDefecto(det.anio));
        const p = vista ?? (det.estado === 'BORRADOR' ? 'lineas' : this.pestana() === 'versiones' ? 'versiones' : 'ejecucion');
        this.elegirPestana(p);
        this.router.navigate([], { relativeTo: this.route, queryParams: { id, vista: p === 'lineas' ? null : p }, queryParamsHandling: 'merge', replaceUrl: true });
      },
      error: e => {
        this.cargandoDetalle.set(false);
        this.detalle.set(null);
        void Swal.fire({ icon: 'warning', title: 'No se pudo abrir el presupuesto', text: mensajeError(e) });
      },
    });
  }

  private aplicarDetalle(d: Record<string, any>, limpiarErrores: boolean): void {
    const det = normalizarDetalle(d);
    this.detalle.set(det);
    this.filas.set(det.lineas.map(l => ({ uid: ++this.uid, cuenta: l.cuenta, nombre: l.nombre, clave: l.clave ?? '', meses: [...l.meses] })));
    this.sucio.set(false);
    if (limpiarErrores) this.errores.set([]);
  }

  elegirPestana(p: Pestana): void {
    this.pestana.set(p);
    if (p === 'ejecucion' && this.detalle()?.lineas.length && !this.ejecucion() && !this.cargandoEjec()) this.cargarEjecucion();
    const id = this.detalle()?.id;
    if (id) this.router.navigate([], { relativeTo: this.route, queryParams: { id, vista: p === 'lineas' ? null : p }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  private confirmarDescarte(): boolean {
    return !this.sucio() || confirm('Hay cambios sin guardar en las líneas. ¿Descartarlos?');
  }

  // ── Grilla ───────────────────────────────────────────────────────────────
  agregarFila(): void {
    this.filas.update(fs => [...fs, { uid: ++this.uid, cuenta: '', nombre: null, clave: '', meses: Array(12).fill(0) }]);
    this.sucio.set(true);
    this.filtroTexto.set('');
  }

  quitarFila(uid: number): void {
    this.filas.update(fs => fs.filter(f => f.uid !== uid));
    this.sucio.set(true);
  }

  private cambiarFila(uid: number, cambio: (f: FilaEdit) => FilaEdit): void {
    this.filas.update(fs => fs.map(f => (f.uid === uid ? cambio(f) : f)));
    this.sucio.set(true);
  }

  cambiarCuenta(uid: number, codigo: string): void { this.cambiarFila(uid, f => ({ ...f, cuenta: (codigo ?? '').trim() })); }
  cuentaElegida(uid: number, c: Cuenta | null): void { if (c) this.filas.update(fs => fs.map(f => (f.uid === uid ? { ...f, nombre: c.nombre } : f))); }
  cambiarClave(uid: number, v: string): void { this.cambiarFila(uid, f => ({ ...f, clave: (v ?? '').trim().toUpperCase() })); }
  cambiarMes(uid: number, mes: number, texto: string): void {
    const v = leerMonto(texto) ?? 0;
    this.cambiarFila(uid, f => { const m = [...f.meses]; m[mes] = v; return { ...f, meses: m }; });
  }

  /** Reparte un total anual en partes iguales (el redondeo se le carga a diciembre). */
  async repartir(f: FilaEdit): Promise<void> {
    const r = await Swal.fire({
      title: `Repartir ${escapar(f.cuenta || 'la línea')}`, input: 'text', inputLabel: 'Total del año', inputValue: cifra(sumar(f.meses)),
      showCancelButton: true, confirmButtonText: 'Repartir en 12 meses', cancelButtonText: 'Cancelar',
      inputValidator: v => ((leerMonto(v) ?? -1) < 0 ? 'Escriba un valor' : null),
    });
    if (!r.isConfirmed) return;
    const total = leerMonto(String(r.value)) ?? 0;
    const cuota = Math.floor((total / 12) * 100) / 100;
    const meses = Array(12).fill(cuota) as number[];
    meses[11] = Math.round((total - cuota * 11) * 100) / 100;
    this.cambiarFila(f.uid, x => ({ ...x, meses }));
  }

  /**
   * Pegar desde Excel: un bloque (tabulado, varias filas) se reparte desde la celda donde se pega;
   * las filas que sobran se agregan. Columnas: cuenta, (valor de la dimensión), ene … dic.
   */
  pegar(ev: ClipboardEvent, uid: number, columna: number): void {
    const texto = ev.clipboardData?.getData('text/plain') ?? '';
    if (!/[\t\n]/.test(texto.replace(/\r?\n$/, ''))) return;   // un valor suelto: pegado normal
    ev.preventDefault();
    const bloque = texto.replace(/\r/g, '').replace(/\n$/, '').split('\n').map(l => l.split('\t'));
    const conDim = !!this.detalle()?.dimension;
    const visibles = this.filasVisibles().map(f => f.uid);
    let pos = visibles.indexOf(uid);
    if (pos < 0) pos = visibles.length;
    const nuevas: FilaEdit[] = [];
    const cambios = new Map<number, FilaEdit>();
    const actuales = new Map(this.filas().map(f => [f.uid, f]));
    bloque.forEach((celdas, r) => {
      const destinoUid = visibles[pos + r];
      const base: FilaEdit = destinoUid !== undefined ? { ...(cambios.get(destinoUid) ?? actuales.get(destinoUid)!) }
        : { uid: ++this.uid, cuenta: '', nombre: null, clave: '', meses: Array(12).fill(0) };
      base.meses = [...base.meses];
      celdas.forEach((valor, c) => {
        const col = columna + c;
        const v = valor.trim();
        if (col === 0) { base.cuenta = v.replace(/\s/g, ''); base.nombre = null; }
        else if (conDim && col === 1) base.clave = v.toUpperCase();
        else {
          const mes = col - (conDim ? 2 : 1);
          if (mes >= 0 && mes < 12) base.meses[mes] = leerMonto(v) ?? 0;
        }
      });
      if (destinoUid !== undefined) cambios.set(destinoUid, base); else nuevas.push(base);
    });
    this.filas.update(fs => [...fs.map(f => cambios.get(f.uid) ?? f), ...nuevas]);
    this.sucio.set(true);
    void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2200, showConfirmButton: false,
      title: `${bloque.length} fila(s) pegadas${nuevas.length ? ` · ${nuevas.length} nuevas` : ''}` });
  }

  descartar(): void {
    const d = this.detalle();
    if (!d) return;
    this.filas.set(d.lineas.map(l => ({ uid: ++this.uid, cuenta: l.cuenta, nombre: l.nombre, clave: l.clave ?? '', meses: [...l.meses] })));
    this.sucio.set(false);
    this.errores.set([]);
  }

  guardar(): void {
    const d = this.detalle();
    if (!d || !this.editable() || this.trabajando()) return;
    if (this.erroresGrilla().length) {
      void Swal.fire({ icon: 'warning', title: 'Revise las líneas marcadas', text: `${this.erroresGrilla().length} línea(s) con problemas: ${this.erroresGrilla()[0].motivo}` });
      return;
    }
    const enviadas = this.filas().filter(f => f.cuenta || f.meses.some(v => v));
    if (!enviadas.length) { void Swal.fire({ icon: 'info', title: 'No hay líneas para guardar' }); return; }
    const conDim = !!d.dimension;
    this.trabajando.set(true);
    this.api.presupuestoLineas(d.id, enviadas.map(f => ({ cuenta: f.cuenta, clave: conDim ? f.clave : null, meses: f.meses })), true).subscribe({
      next: r => {
        this.trabajando.set(false);
        const errs = normalizarErrores(r['errores']).map(e => ({ ...e, linea: this.etiquetaFila(enviadas[e.fila - 1]) }));
        this.aplicarDetalle(r, true);
        // El servidor descarta las filas rechazadas: se devuelven a la grilla para corregirlas.
        const rechazadas = errs.map(e => enviadas[e.fila - 1]).filter((f): f is FilaEdit => !!f);
        if (rechazadas.length) { this.filas.update(fs => [...fs, ...rechazadas.map(f => ({ ...f, uid: ++this.uid }))]); this.sucio.set(true); }
        this.errores.set(errs);
        this.ctx.avisarCambios();
        this.actualizarEnLista();
        void Swal.fire({ toast: true, position: 'bottom-end', icon: errs.length ? 'warning' : 'success', timer: 2800, showConfirmButton: false,
          title: errs.length ? `Guardado con ${errs.length} línea(s) rechazada(s)` : `${this.detalle()?.lineas.length ?? 0} líneas guardadas` });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo guardar', text: mensajeError(e) }); },
    });
  }

  private etiquetaFila(f: FilaEdit | undefined): string {
    return f ? `${f.cuenta || '(sin cuenta)'}${f.clave ? ' · ' + f.clave : ''}` : '';
  }

  /** Refresca la fila de la lista (líneas, ingresos, egresos) sin recargar la pantalla. */
  private actualizarEnLista(): void {
    const d = this.detalle();
    if (!d) return;
    const ing = sumar(d.lineas.filter(l => l.cuenta.startsWith('4')).map(l => l.total));
    const egr = sumar(d.lineas.filter(l => !l.cuenta.startsWith('4')).map(l => l.total));
    this.lista.update(ls => ls.map(p => (p.id === d.id ? { ...p, estado: d.estado, lineas: d.lineas.length, ingresos: ing, egresos: egr, aprobado_por: d.aprobado_por, aprobado_en: d.aprobado_en } : p)));
  }

  // ── Plantilla e importación ──────────────────────────────────────────────
  descargarPlantilla(): void {
    const d = this.detalle();
    const conDim = !!d?.dimension;
    const enc = ['cuenta', ...(conDim ? ['clave'] : []), ...MESES_CORTOS.slice(0, 12).map(m => m.toLowerCase())];
    const numero = (v: number) => (v ? String(Math.round(v * 100) / 100).replace('.', ',') : '0');
    const filas = this.filas().filter(f => f.cuenta).map(f => [f.cuenta, ...(conDim ? [f.clave] : []), ...f.meses.map(numero)]);
    if (!filas.length) {
      const clave = this.valoresDim()[0]?.codigo ?? 'OPE';
      filas.push(['41', ...(conDim ? [clave] : []), ...Array(12).fill('1.000.000')]);
      filas.push(['5105', ...(conDim ? [clave] : []), ...Array(12).fill('600.000')]);
    }
    const csv = '﻿' + [enc, ...filas].map(f => f.join(';')).join('\r\n') + '\r\n';
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `presupuesto-${d ? `${d.anio}-${slug(d.nombre)}-v${d.version}` : 'plantilla'}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  abrirImportar(): void { if (this.editable()) this.formImportar.set({ archivo: null, reemplazar: true }); }

  elegirArchivo(ev: Event): void {
    const f = (ev.target as HTMLInputElement).files?.[0] ?? null;
    this.formImportar.update(x => (x ? { ...x, archivo: f } : x));
  }

  importar(): void {
    const d = this.detalle(), f = this.formImportar();
    if (!d || !f?.archivo || this.trabajando()) return;
    if (!this.confirmarDescarte()) return;
    this.trabajando.set(true);
    this.api.presupuestoArchivo(d.id, f.archivo, f.reemplazar).subscribe({
      next: r => {
        this.trabajando.set(false);
        this.formImportar.set(null);
        this.aplicarDetalle(r, true);
        const errs = normalizarErrores(r['errores']).map(e => ({ ...e, linea: `línea ${e.fila + 1} del archivo` }));
        this.errores.set(errs);
        this.actualizarEnLista();
        void Swal.fire({ toast: true, position: 'bottom-end', icon: errs.length ? 'warning' : 'success', timer: 3000, showConfirmButton: false,
          title: `${this.detalle()?.lineas.length ?? 0} líneas cargadas${errs.length ? ` · ${errs.length} con error` : ''}` });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo importar', text: mensajeError(e) }); },
    });
  }

  // ── Desde lo real ────────────────────────────────────────────────────────
  abrirDesdeReal(): void {
    const d = this.detalle();
    if (!d || !this.editable()) return;
    this.formReal.set({ anioBase: Math.min(d.anio - 1, new Date().getFullYear()), ajuste: '' });
  }

  desdeReal(): void {
    const d = this.detalle(), f = this.formReal();
    if (!d || !f || this.trabajando()) return;
    if (!this.confirmarDescarte()) return;
    this.trabajando.set(true);
    this.api.presupuestoDesdeReal(d.id, f.anioBase, leerMonto(f.ajuste) ?? 0).subscribe({
      next: r => {
        this.trabajando.set(false);
        this.formReal.set(null);
        this.aplicarDetalle(r, true);
        this.errores.set(normalizarErrores(r['errores']));
        this.actualizarEnLista();
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 3000, showConfirmButton: false,
          title: `${this.detalle()?.lineas.length ?? 0} líneas desde lo real de ${f.anioBase}` });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo armar desde lo real', text: mensajeError(e) }); },
    });
  }

  // ── Aprobación y versiones ───────────────────────────────────────────────
  async aprobar(): Promise<void> {
    const d = this.detalle();
    if (!d || this.motivoNoAprobar() || this.trabajando()) return;
    const t = this.totalesGrilla();
    const r = await Swal.fire({
      title: `Aprobar ${escapar(this.conAnio(d.nombre, d.anio))} v${d.version}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.6"><div>${d.lineas.length} líneas · ingresos <b>${pesos(t.ingTotal)}</b> · egresos <b>${pesos(t.egrTotal)}</b></div>
        <div>Resultado presupuestado <b>${pesos(t.resTotal)}</b></div>
        <div style="margin-top:8px;opacity:.8;font-size:12.5px">Queda como la versión vigente${this.versiones().some(v => v.estado === 'APROBADO') ? ' y la aprobada anterior pasa a REEMPLAZADO' : ''}. Ya no se edita: para cambiarla, cree una versión nueva.</div></div>`,
      icon: 'question', showCancelButton: true, confirmButtonText: 'Aprobar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.presupuestoAprobar(d.id).subscribe({
      next: res => {
        this.trabajando.set(false);
        this.aplicarDetalle(res, true);
        this.ctx.avisarCambios();
        this.cargarLista(this.anio(), d.id);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, title: `${d.nombre} v${d.version} aprobado` });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo aprobar', text: mensajeError(e) }); },
    });
  }

  async nuevaVersion(): Promise<void> {
    const d = this.detalle();
    if (!d || this.trabajando()) return;
    const borrador = this.hayBorrador();
    if (borrador) {
      const r = await Swal.fire({ icon: 'info', title: 'Ya hay un borrador', text: `La versión ${borrador.version} de «${d.nombre}» está en borrador: siga en ella.`,
        showCancelButton: true, confirmButtonText: `Abrir la v${borrador.version}`, cancelButtonText: 'Cerrar' });
      if (r.isConfirmed) this.abrir(borrador.id, 'lineas');
      return;
    }
    const r = await Swal.fire({
      title: `Nueva versión de ${escapar(this.conAnio(d.nombre, d.anio))}`,
      html: `<div style="font-size:14px">Copia las ${d.lineas.length} líneas de la v${d.version} a una v${Math.max(...this.versiones().map(v => v.version), d.version) + 1} en BORRADOR. La versión aprobada sigue vigente hasta que se apruebe la nueva.</div>`,
      icon: 'question', showCancelButton: true, confirmButtonText: 'Crear versión', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.presupuestoNuevaVersion(d.id).subscribe({
      next: res => {
        this.trabajando.set(false);
        const nuevo = normalizarDetalle(res);
        this.cargarLista(this.anio(), nuevo.id);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, title: `Versión ${nuevo.version} en borrador` });
      },
      error: async e => {
        this.trabajando.set(false);
        const msg = mensajeError(e);
        if (/borrador/i.test(msg)) {
          this.cargarLista(this.anio());
          void Swal.fire({ icon: 'info', title: 'Ya hay un borrador', text: msg });
        } else void Swal.fire({ icon: 'warning', title: 'No se pudo crear la versión', text: msg });
      },
    });
  }

  // ── Nuevo presupuesto ────────────────────────────────────────────────────
  abrirNuevo(): void {
    this.formNuevo.set({ nombre: '', anio: this.anio(), dimension: '', notas: '' });
  }

  cambiarNuevo(c: Partial<{ nombre: string; anio: number; dimension: '' | Dimension; notas: string }>): void {
    this.formNuevo.update(f => (f ? { ...f, ...c } : f));
  }

  crear(): void {
    const f = this.formNuevo();
    if (!f || !f.nombre.trim() || this.trabajando()) return;
    if (!this.confirmarDescarte()) return;
    this.trabajando.set(true);
    this.api.presupuestoCrear({ anio: f.anio, nombre: f.nombre.trim(), dimension: f.dimension || null, notas: f.notas.trim() || null }).subscribe({
      next: r => {
        this.trabajando.set(false);
        this.formNuevo.set(null);
        const d = normalizarDetalle(r);
        this.sucio.set(false);
        if (f.anio !== this.anio()) this.anio.set(f.anio);
        this.cargarLista(f.anio, d.id);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 3200, showConfirmButton: false,
          title: `«${d.nombre}» creado: cargue las líneas (grilla, CSV o desde lo real)` });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo crear', text: mensajeError(e) }); },
    });
  }

  // ── Ejecución ────────────────────────────────────────────────────────────
  cambiarHasta(v: string): void {
    const m = Number(v);
    if (m < 1 || m > 12) return;
    this.hasta.set(m);
    this.cargarEjecucion();
  }

  cargarEjecucion(): void {
    const d = this.detalle();
    if (!d) return;
    const hasta = this.hasta();
    this.cargandoEjec.set(true);
    this.errorEjec.set(null);
    this.peticionEjec?.unsubscribe();
    this.peticionEjec = this.api.presupuestoEjecucion(d.id, hasta).subscribe({
      next: r => {
        this.ejecucion.set(normalizarEjecucion(r));
        this.cargandoEjec.set(false);
      },
      error: e => { this.cargandoEjec.set(false); this.ejecucion.set(null); this.errorEjec.set(mensajeError(e)); },
    });
  }

  verMovimientos(f: FilaEjec): void {
    const d = this.detalle();
    if (!d) return;
    const cc = d.dimension === 'cc' ? f.clave : null;
    const otra = d.dimension && d.dimension !== 'cc' ? ` · sin filtrar por ${this.dimDetalle()?.nombre.toLowerCase()}` : '';
    this.panel.abrir({ tipo: 'movimientos', cuenta: f.cuenta, anio: d.anio, desde: 1, hasta: this.hasta(), cc,
      titulo: `${f.cuenta}${f.clave ? ' · ' + f.clave : ''} · ene–${MESES_CORTOS[this.hasta() - 1].toLowerCase()} ${d.anio}${otra}` });
  }

  verCuenta(codigo: string): void { if (codigo) this.panel.abrir({ tipo: 'cuenta', codigo }); }
  verUmbral(): void { this.panel.abrir({ tipo: 'parametro', clave: PARAM_UMBRAL }); }

  // ── Presentación ─────────────────────────────────────────────────────────
  conAnio(nombre: string, anio: number): string { return nombre.includes(String(anio)) ? nombre : `${nombre} ${anio}`; }
  nombreDimension(d: Dimension | null | string): string { return DIMENSIONES.find(x => x.codigo === d)?.nombre ?? 'Toda la empresa'; }
  nombreValor(clave: string | null): string {
    if (!clave) return '';
    return this.valoresDim().find(v => v.codigo.toUpperCase() === clave.toUpperCase())?.nombre ?? '';
  }
  claseEstado(e: EstadoPpto): string { return e === 'APROBADO' ? 'fin-chip fin-chip--ok' : e === 'BORRADOR' ? 'fin-chip fin-chip--warn' : 'fin-chip'; }
  textoEstado(e: EstadoPpto): string { return e === 'APROBADO' ? 'Aprobado' : e === 'BORRADOR' ? 'Borrador' : 'Reemplazado'; }
  resultado(p: PresupuestoFila): number { return sumar([p.ingresos, -p.egresos]); }
  totalFila(f: FilaEdit): number { return sumar(f.meses); }
  mesInput(v: number): string { return v ? cifra(v) : ''; }

  pct(v: number | null | undefined, decimales = 1): string {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    return `${(Math.round(v * 10 ** decimales) / 10 ** decimales).toLocaleString('es-CO', { maximumFractionDigits: decimales })} %`;
  }

  /** Barra de ejecución (escala 0–150 %; la marca de 100 % queda a 2/3). */
  anchoBarra(f: FilaEjec): number { return f.ejecucion_pct === null ? (f.real_acumulado ? 100 : 0) : Math.max(0, Math.min(150, f.ejecucion_pct)) / 1.5; }

  /** Verde, ámbar o rojo según la alerta y el umbral. */
  tonoBarra(f: FilaEjec): 'ok' | 'warn' | 'mal' {
    if (f.alerta) return 'mal';
    const p = f.ejecucion_pct;
    if (p === null) return 'ok';
    // Dentro del umbral pero del lado malo del 100 %: ámbar.
    return (f.tipo === 'INGRESO' ? p < 100 : p > 100) ? 'warn' : 'ok';
  }

  esResultado(c: string): boolean { return /^[4-7]/.test(c ?? ''); }
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function mesPorDefecto(anio: number): number {
  const hoy = new Date();
  if (anio < hoy.getFullYear()) return 12;
  if (anio > hoy.getFullYear()) return 1;
  return Math.max(1, hoy.getMonth());   // el mes anterior (enero → enero)
}

function normalizarTexto(t: string): string {
  return (t ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
}

function slug(t: string): string {
  return normalizarTexto(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function normalizarPpto(p: PresupuestoFila): PresupuestoFila {
  return { ...p, anio: num(p.anio), version: num(p.version), lineas: num(p.lineas), ingresos: num(p.ingresos), egresos: num(p.egresos),
    dimension: (p.dimension as string) === 'null' || !p.dimension ? null : p.dimension };
}

function normalizarDetalle(r: Record<string, any>): DetallePpto {
  const d = r as unknown as DetallePpto;
  return {
    ...d, anio: num(d.anio), version: num(d.version), dimension: (d.dimension as string) === 'null' || !d.dimension ? null : d.dimension,
    puedo_aprobar: !!d.puedo_aprobar,
    lineas: (d.lineas ?? []).map(l => ({ ...l, clave: l.clave ?? null, meses: Array.from({ length: 12 }, (_, i) => num(l.meses?.[i])), total: num(l.total) })),
  };
}

function normalizarEjecucion(r: Record<string, any>): Ejecucion {
  const t = (r['totales'] ?? {}) as Record<string, unknown>;
  return {
    hasta_mes: num(r['hasta_mes']), umbral_alerta_pct: num(r['umbral_alerta_pct'] ?? 10), alertas: num(r['alertas']),
    totales: {
      ingresos_presupuesto: num(t['ingresos_presupuesto']), ingresos_real: num(t['ingresos_real']), egresos_presupuesto: num(t['egresos_presupuesto']),
      egresos_real: num(t['egresos_real']), resultado_presupuesto: num(t['resultado_presupuesto']), resultado_real: num(t['resultado_real']),
    },
    filas: ((r['filas'] ?? []) as FilaEjec[]).map(f => ({
      ...f, clave: f.clave ?? null, meses: Array.from({ length: 12 }, (_, i) => num(f.meses?.[i])),
      real_meses: Array.from({ length: 12 }, (_, i) => num(f.real_meses?.[i])), presupuesto_acumulado: num(f.presupuesto_acumulado), real_acumulado: num(f.real_acumulado),
      variacion: num(f.variacion), ejecucion_pct: f.ejecucion_pct === null || f.ejecucion_pct === undefined ? null : num(f.ejecucion_pct),
      presupuesto_anual: num(f.presupuesto_anual), alerta: (f.alerta ?? null) as Alerta | null,
    })),
  };
}

function normalizarErrores(v: unknown): ErrorCarga[] {
  return Array.isArray(v) ? v.map(e => ({ fila: num((e as ErrorCarga).fila), motivo: String((e as ErrorCarga).motivo ?? '') })) : [];
}
