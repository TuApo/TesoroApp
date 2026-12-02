import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Observable, Subscription, forkJoin, of } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, map, switchMap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { ColumnaTabla, PieTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Cuenta, MESES, MESES_CORTOS } from '../../core/fincore.models';
import { cifra, compacto, fechaCorta, fechaHora, hoyIso, leerMonto, pesos, sumar } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (ActivosService) [ACT] ──────────────────────────────

type EstadoActivo = 'ACTIVO' | 'DEPRECIADO' | 'DADO_DE_BAJA';
type Pestana = 'registro' | 'depreciacion' | 'conciliacion' | 'diferencias' | 'deterioro' | 'clases';
const PESTANAS: Pestana[] = ['registro', 'depreciacion', 'conciliacion', 'diferencias', 'deterioro', 'clases'];

interface Activo {
  id: string;
  codigo: string;
  nombre: string;
  clase: string;
  serial: string | null;
  cc: string | null;
  sede: string | null;
  puesto: string | null;
  usuaria: string | null;
  responsable: string | null;
  fecha_adquisicion: string;
  fecha_inicio_uso: string | null;
  costo: number;
  residual: number;
  vida_niif_meses: number | null;
  dep_acum_niif: number;
  deterioro_acum: number;
  valor_libros_niif: number;
  costo_fiscal: number;
  dep_acum_fiscal: number;
  valor_fiscal: number;
  diferencia: number;
  depreciado_hasta: string | null;
  fiscal_hasta: string | null;
  estado: EstadoActivo;
  critico: boolean;
  origen_alta: 'CONTABILIZADA' | 'EN_LIBROS';
  fecha_baja: string | null;
}

interface Clase {
  id: string;
  company_id: string | null;
  codigo: string;
  nombre: string;
  cuenta_activo: string;
  cuenta_depreciacion: string | null;
  cuenta_gasto: string | null;
  metodo: 'LINEA_RECTA' | 'NO_DEPRECIA';
  vida_niif_meses: number | null;
  residual_pct: number;
  clase_fiscal: string | null;
  critico: boolean;
  estado: 'VIGENTE' | 'PENDIENTE_VALIDACION' | string;
  fuente: string | null;
  alcance: 'GRUPO' | 'EMPRESA';
  cuenta_deterioro?: string | null;
  cuenta_gasto_deterioro?: string | null;
  cuenta_recuperacion_deterioro?: string | null;
}

/** Prueba de deterioro NIC 36 (detalle del activo o listado). */
type TipoDeterioro = 'PERDIDA' | 'REVERSION' | 'SIN_CAMBIO';
interface PruebaDeterioro {
  id: string; fecha: string; tipo: TipoDeterioro; libros_antes: number; valor_razonable_neto: number | null; valor_en_uso: number | null; recuperable: number; valor: number;
  tope_reversion: number | null; libros_despues: number; evidencia: string; archivo_id: string | null; entry_id: string | null; creado_por: string | null;
  asset_id?: string; codigo?: string; nombre?: string; clase?: string;
}
interface PreviaDeterioro {
  fecha: string; costo: number; dep_acum_niif: number; deterioro_acum: number; libros_antes: number; valor_razonable_neto: number | null; valor_en_uso: number | null;
  recuperable: number; tipo: TipoDeterioro; valor: number; tope_reversion: number | null; libros_despues: number; cuenta_deterioro: string | null; cuenta_resultado: string | null;
  explicacion: string;
}
interface FormPrueba { fecha: string; vrn: string; vu: string; evidencia: string; archivo: File | null }

interface ResumenClase { clase: string; activos: number; criticos: number; costo: number; dep_acum_niif: number; valor_libros_niif: number; valor_fiscal: number }

interface Evento { id: number; tipo: string; fecha: string; valor: number | null; detalle: unknown; entry_id: string | null; por: string | null; creado_en: string }
interface DepMes { anio: number; periodo: number; estado: string; entry_id: string | null; niif: number | null; fiscal: number | null; tasa_fiscal: number | null; acum_niif: number | null; acum_fiscal: number | null; meses: number }

interface DetalleActivo extends Activo {
  descripcion: string | null;
  proyecto: string | null;
  documento_ref: string | null;
  metodo: string | null;
  campos: Record<string, unknown> | null;
  clase_detalle: Clase | null;
  eventos: Evento[];
  depreciaciones: DepMes[];
  proveedor: { id: string; nombre: string; numero: string } | null;
  proveedor_id: string | null;
  alta_entry_id: string | null;
  baja_entry_id: string | null;
  deterioros: PruebaDeterioro[];
}

interface HallazgoDep { codigo: string; mensaje: string; activo?: string | null }
interface LineaDep {
  asset_id: string; codigo: string; nombre: string; clase: string; cc: string | null; meses: number; niif: number | null; acum_niif: number | null;
  valor_libros_niif: number | null; tasa_fiscal: number | null; meses_fiscal: number | null; fiscal: number | null; acum_fiscal: number | null;
  cuenta_gasto: string | null; cuenta_depreciacion: string | null; termina?: boolean;
}
interface Corrida {
  id?: string; anio: number; periodo: number; estado?: string; activos: number; total_niif: number; total_fiscal: number;
  hallazgos: HallazgoDep[] | number; detalle?: LineaDep[]; entry_id?: string | null; creado_por?: string | null; creado_en?: string;
  parametros?: { clave: string; estado: string; version: string }[];
}

interface CuentaConciliacion { cuenta: string; cuenta_nombre: string | null; tipo: 'COSTO' | 'DEPRECIACION'; registro: number; libros: number; diferencia: number }
interface Conciliacion { fecha: string; cuadra: boolean; cuentas: CuentaConciliacion[] }

interface DiferenciaActivo { asset_id: string; codigo: string; nombre: string; clase: string; base_contable: number; base_fiscal: number; diferencia: number; tipo: 'IMPONIBLE' | 'DEDUCIBLE' | string; impuesto_diferido: number }
interface Diferencias {
  fecha: string; tarifa_renta: number | null; tarifa_estado: string | null; tarifa_norma: string | null;
  diferencias_imponibles: number; diferencias_deducibles: number; pasivo_diferido: number; activo_diferido: number; activos: DiferenciaActivo[];
}

interface ValorDim { codigo: string; nombre: string }

interface FormActivo {
  modo: 'COMPRA' | 'LIBROS';
  nombre: string; descripcion: string; clase: string; serial: string;
  cc: string; sede: string; proyecto: string; usuaria: string; puesto: string; responsable: string;
  proveedorId: string | null; documento: string;
  fechaAdq: string; fechaUso: string;
  costo: string; costoFiscal: string; residual: string; vida: string;
  acumNiif: string; acumFiscal: string; corte: string;
  contrapartida: string;
  campos: { clave: string; valor: string }[];
}

interface FormTraslado { cc: string; sede: string; proyecto: string; usuaria: string; puesto: string; responsable: string; motivo: string }
interface FormBaja { fecha: string; motivo: string; venta: string; terceroId: string | null; cuentaVenta: string; cuentaPerdida: string; cuentaUtilidad: string }
interface FormClase {
  nuevo: boolean; codigo: string; nombre: string; cuentaActivo: string; cuentaDep: string; cuentaGasto: string;
  cuentaDeterioro: string; cuentaGastoDet: string; cuentaRecupDet: string;
  metodo: 'LINEA_RECTA' | 'NO_DEPRECIA'; vida: string; residual: string; claseFiscal: string; critico: boolean; fuenteAnterior: string | null;
}

const PARAM_TASAS = 'activos.fiscal.tasas_depreciacion';

const EVENTOS: Record<string, { nombre: string; icono: string }> = {
  ALTA: { nombre: 'Alta', icono: 'add_business' },
  DEPRECIACION: { nombre: 'Depreciación', icono: 'trending_down' },
  REVERSION_DEPRECIACION: { nombre: 'Reversión de depreciación', icono: 'undo' },
  TRASLADO: { nombre: 'Traslado', icono: 'swap_horiz' },
  BAJA: { nombre: 'Baja', icono: 'remove_circle' },
  DETERIORO: { nombre: 'Deterioro (NIC 36)', icono: 'heart_broken' },
  REVERSION_DETERIORO: { nombre: 'Reversión de deterioro', icono: 'healing' },
  PRUEBA_DETERIORO: { nombre: 'Prueba de deterioro sin cambio', icono: 'fact_check' },
};

const TIPOS_DETERIORO: Record<TipoDeterioro, string> = { PERDIDA: 'Pérdida', REVERSION: 'Reversión', SIN_CAMBIO: 'Sin cambio' };

const HALLAZGOS: Record<string, string> = {
  TASA_FISCAL_PENDIENTE: 'Tasa fiscal pendiente',
  PUESTA_AL_DIA: 'Se pone al día',
  SIN_CC: 'Sin centro de costo',
  CLASE_SIN_CUENTAS: 'Clase sin cuentas',
  SIN_VIDA_UTIL: 'Sin vida útil',
};

/**
 * Activos fijos con doble libro [ACT]: registro con hoja de vida (NIIF y fiscal lado a lado, eventos con su
 * comprobante, depreciación mes a mes), depreciación mensual con previa y hallazgos, conciliación del
 * registro contra los libros, diferencias temporarias con impuesto diferido y la política por clase.
 */
@Component({
  selector: 'app-fin-activos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [...TABLA_ESTANDAR, RouterLink, MatIconModule, MatTooltipModule, SelectorCuenta, SelectorTercero],
  templateUrl: './activos.html',
  styleUrls: ['../../styles/fin-comun.css', './activos.css'],
})
export class Activos {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly meses = MESES;
  readonly mesesCortos = MESES_CORTOS;
  readonly paramTasas = PARAM_TASAS;
  readonly Math = Math;
  readonly rutaParametros = '/dashboard/contabilidad/parametros';
  readonly rutaComprobante = '/dashboard/contabilidad/comprobantes';

  readonly pestana = signal<Pestana>('registro');

  // ── Datos base ─────────────────────────────────────────────────────────────
  readonly activos = signal<Activo[]>([]);
  readonly resumen = signal<ResumenClase[]>([]);
  readonly clases = signal<Clase[]>([]);
  readonly corridas = signal<Corrida[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly filtroClase = signal('');
  readonly filtroEstado = signal<EstadoActivo | ''>('');
  readonly soloCriticos = signal(false);
  private dims = signal<Record<string, ValorDim[]>>({});
  private peticion?: Subscription;

  // ── Hoja de vida ───────────────────────────────────────────────────────────
  readonly hoja = signal<DetalleActivo | null>(null);
  readonly cargandoHoja = signal(false);
  readonly trabajando = signal(false);

  // ── Depreciación ───────────────────────────────────────────────────────────
  readonly anioDep = signal(new Date().getFullYear());
  readonly periodoDep = signal(new Date().getMonth() + 1);
  readonly previa = signal<Corrida | null>(null);
  readonly cargandoPrevia = signal(false);
  readonly errorPrevia = signal<string | null>(null);
  readonly vistaCorrida = signal<'previa' | 'corrida'>('previa');

  // ── Conciliación y diferencias ─────────────────────────────────────────────
  readonly fechaCorte = signal(hoyIso());
  readonly conciliacion = signal<Conciliacion | null>(null);
  readonly diferencias = signal<Diferencias | null>(null);
  readonly cargandoAnalisis = signal(false);
  readonly errorAnalisis = signal<string | null>(null);

  // ── Diálogos ───────────────────────────────────────────────────────────────
  readonly formActivo = signal<FormActivo | null>(null);
  readonly formTraslado = signal<FormTraslado | null>(null);
  readonly formBaja = signal<FormBaja | null>(null);
  readonly formClase = signal<FormClase | null>(null);
  readonly guardando = signal(false);

  // ── Deterioro (NIC 36) ─────────────────────────────────────────────────────
  readonly deterioros = signal<PruebaDeterioro[]>([]);
  readonly cargandoDeterioros = signal(false);
  readonly errorDeterioros = signal<string | null>(null);
  readonly filtroDeterioro = signal<TipoDeterioro | ''>('');
  readonly formPrueba = signal<FormPrueba | null>(null);
  readonly previaPrueba = signal<PreviaDeterioro | null>(null);
  readonly errorPrueba = signal<string | null>(null);
  readonly calculandoPrueba = signal(false);
  readonly tiposDeterioro = TIPOS_DETERIORO;
  readonly deteriorosVisibles = computed(() => { const t = this.filtroDeterioro(); return this.deterioros().filter(d => !t || d.tipo === t); });
  readonly totalesDeterioro = computed(() => {
    const ds = this.deterioros();
    return {
      perdidas: sumar(ds.filter(d => d.tipo === 'PERDIDA').map(d => d.valor)), reversiones: sumar(ds.filter(d => d.tipo === 'REVERSION').map(d => d.valor)),
      pruebas: ds.length, activos: new Set(ds.map(d => d.asset_id)).size, sinCambio: ds.filter(d => d.tipo === 'SIN_CAMBIO').length,
    };
  });

  // ── Derivados ──────────────────────────────────────────────────────────────
  readonly clasesPorCodigo = computed(() => new Map(this.clases().map(c => [c.codigo, c])));

  readonly kpis = computed(() => {
    const rs = this.resumen();
    const costo = sumar(rs.map(r => r.costo)), dep = sumar(rs.map(r => r.dep_acum_niif));
    const libros = sumar(rs.map(r => r.valor_libros_niif)), fiscal = sumar(rs.map(r => r.valor_fiscal));
    const activos = rs.reduce((a, r) => a + r.activos, 0), criticos = rs.reduce((a, r) => a + r.criticos, 0);
    const ultima = this.ultimaCorrida();
    return { costo, dep, libros, fiscal, diferencia: sumar([libros, -fiscal]), activos, criticos, ultima, pctDep: costo ? (dep / costo) * 100 : 0 };
  });

  readonly ultimaCorrida = computed(() => this.corridas().filter(c => c.estado === 'CONTABILIZADA').sort((a, b) => b.anio * 100 + b.periodo - (a.anio * 100 + a.periodo))[0] ?? null);

  readonly tarjetasClase = computed(() => {
    const rs = this.resumen();
    const max = Math.max(1, ...rs.map(r => r.costo));
    return rs.map(r => ({ ...r, nombre: this.clasesPorCodigo().get(r.clase)?.nombre ?? r.clase, pctDep: r.costo ? (r.dep_acum_niif / r.costo) * 100 : 0, ancho: (r.costo / max) * 100 }))
      .sort((a, b) => b.costo - a.costo);
  });

  readonly clasesPendientes = computed(() => this.clases().filter(c => c.estado !== 'VIGENTE').length);

  readonly hojaVida = computed(() => {
    const h = this.hoja();
    if (!h) return null;
    const depreciable = Math.max(0, h.costo - h.residual);
    return {
      consumida: depreciable ? Math.min(100, (h.dep_acum_niif / depreciable) * 100) : 0,
      mesesRestantes: h.vida_niif_meses && depreciable ? Math.max(0, Math.round((depreciable - h.dep_acum_niif) / (depreciable / h.vida_niif_meses))) : null,
      cuota: h.vida_niif_meses ? depreciable / h.vida_niif_meses : null,
      campos: Object.entries(h.campos ?? {}).map(([k, v]) => ({ clave: etiqueta(k), valor: String(v ?? ''), vence: /vence|venc/i.test(k) ? String(v ?? '') : null })),
    };
  });

  readonly depPorCuenta = computed(() => {
    const p = this.previa();
    const m = new Map<string, { gasto: string; dep: string; niif: number; n: number }>();
    for (const l of p?.detalle ?? []) {
      const k = `${l.cuenta_gasto}|${l.cuenta_depreciacion}`;
      const x = m.get(k) ?? { gasto: l.cuenta_gasto ?? '—', dep: l.cuenta_depreciacion ?? '—', niif: 0, n: 0 };
      x.niif = sumar([x.niif, l.niif ?? 0]);
      x.n++;
      m.set(k, x);
    }
    return [...m.values()].sort((a, b) => b.niif - a.niif);
  });

  /** El resumen por cuenta sale en la previa y en corridas guardadas cuando el detalle trae las cuentas. */
  readonly hayDepPorCuenta = computed(() => this.depPorCuenta().some(c => c.gasto !== '—' || c.dep !== '—'));

  readonly hallazgosPrevia = computed<HallazgoDep[]>(() => { const h = this.previa()?.hallazgos; return Array.isArray(h) ? h : []; });
  readonly mesYaDepreciado = computed(() => this.corridas().some(c => c.estado === 'CONTABILIZADA' && c.anio === this.anioDep() && c.periodo === this.periodoDep()));
  readonly corridaDelMes = computed(() => this.corridas().find(c => c.estado === 'CONTABILIZADA' && c.anio === this.anioDep() && c.periodo === this.periodoDep()) ?? null);

  readonly conciliacionTotales = computed(() => {
    const c = this.conciliacion();
    const por = (t: string) => sumar((c?.cuentas ?? []).filter(x => x.tipo === t).map(x => x.diferencia));
    return { costo: por('COSTO'), dep: por('DEPRECIACION') };
  });

  readonly anios = computed(() => { const a = new Date().getFullYear(); return [a - 1, a, a + 1]; });

  // ── Columnas de las tablas estándar ────────────────────────────────────────
  readonly idActivo = (a: Activo) => a.id;
  readonly columnas: ColumnaTabla<Activo>[] = [
    { id: 'codigo', header: 'Activo', valor: a => `${a.codigo} ${a.nombre}`, tarjeta: 'titulo', minAncho: '240px' },
    { id: 'clase', header: 'Clase', valor: a => this.nombreClase(a.clase), prioridad: 2, tarjeta: 'subtitulo' },
    { id: 'ubicacion', header: 'Ubicación', valor: a => [a.cc, a.sede, a.puesto].filter(Boolean).join(' · '), prioridad: 3, tarjeta: 'meta' },
    { id: 'responsable', header: 'Responsable', valor: a => a.responsable ?? '', prioridad: 3 },
    { id: 'costo', header: 'Costo', align: 'right', valor: a => a.costo, formato: a => cifra(a.costo), prioridad: 2 },
    { id: 'dep', header: 'Dep. acum. NIIF', align: 'right', valor: a => a.dep_acum_niif, formato: a => cifra(a.dep_acum_niif), prioridad: 3 },
    { id: 'libros', header: 'Libros NIIF', align: 'right', valor: a => a.valor_libros_niif, formato: a => cifra(a.valor_libros_niif), tarjeta: 'cuerpo' },
    { id: 'fiscal', header: 'Valor fiscal', align: 'right', valor: a => a.valor_fiscal, formato: a => cifra(a.valor_fiscal), prioridad: 3 },
    { id: 'vida', header: 'Vida consumida', valor: a => Math.round(this.consumida(a)), formato: a => `${Math.round(this.consumida(a))} %`, prioridad: 2, minAncho: '130px' },
    { id: 'estado', header: 'Estado', valor: a => this.estadoTexto(a.estado), tarjeta: 'badge',
      badge: a => ({ texto: this.estadoTexto(a.estado), tono: a.estado === 'ACTIVO' ? 'ok' : a.estado === 'DEPRECIADO' ? 'info' : 'neutro' }) },
  ];
  readonly pieActivos: PieTabla<Activo> = fs => ({
    codigo: `${fs.length} activos`, costo: cifra(sumar(fs.map(a => a.costo))), dep: cifra(sumar(fs.map(a => a.dep_acum_niif))),
    libros: cifra(sumar(fs.map(a => a.valor_libros_niif))), fiscal: cifra(sumar(fs.map(a => a.valor_fiscal))),
  });
  readonly claseFila = (a: Activo) => (a.estado === 'DADO_DE_BAJA' ? 'af-fila--baja' : '');

  readonly idLineaDep = (l: LineaDep) => l.asset_id;
  readonly columnasDep: ColumnaTabla<LineaDep>[] = [
    { id: 'codigo', header: 'Activo', valor: l => `${l.codigo} ${l.nombre}`, tarjeta: 'titulo', minAncho: '220px' },
    { id: 'clase', header: 'Clase', valor: l => this.nombreClase(l.clase), prioridad: 2 },
    { id: 'cc', header: 'CC', valor: l => l.cc ?? '', prioridad: 3 },
    { id: 'meses', header: 'Meses', align: 'right', valor: l => l.meses, prioridad: 2 },
    { id: 'niif', header: 'NIIF del mes', align: 'right', valor: l => l.niif ?? 0, formato: l => cifra(l.niif ?? 0), tarjeta: 'cuerpo' },
    { id: 'acum', header: 'Acum. NIIF', align: 'right', valor: l => l.acum_niif ?? 0, formato: l => cifra(l.acum_niif ?? 0), prioridad: 3 },
    { id: 'libros', header: 'Libros NIIF', align: 'right', valor: l => l.valor_libros_niif ?? 0, formato: l => cifra(l.valor_libros_niif ?? 0), prioridad: 3 },
    { id: 'fiscal', header: 'Fiscal del mes', align: 'right', valor: l => l.fiscal ?? '', formato: l => (l.fiscal === null || l.fiscal === undefined ? 'pendiente' : cifra(l.fiscal)), prioridad: 2 },
    { id: 'cuentas', header: 'Gasto / Dep.', valor: l => `${l.cuenta_gasto ?? '—'} / ${l.cuenta_depreciacion ?? '—'}`, prioridad: 3 },
  ];
  readonly pieDep: PieTabla<LineaDep> = fs => ({ codigo: `${fs.length} activos`, niif: cifra(sumar(fs.map(l => l.niif ?? 0))), fiscal: cifra(sumar(fs.map(l => l.fiscal ?? 0))) });

  readonly idDif = (d: DiferenciaActivo) => d.asset_id;
  readonly columnasDif: ColumnaTabla<DiferenciaActivo>[] = [
    { id: 'codigo', header: 'Activo', valor: d => `${d.codigo} ${d.nombre}`, tarjeta: 'titulo', minAncho: '220px' },
    { id: 'clase', header: 'Clase', valor: d => this.nombreClase(d.clase), prioridad: 2 },
    { id: 'contable', header: 'Base contable', align: 'right', valor: d => d.base_contable, formato: d => cifra(d.base_contable), prioridad: 2 },
    { id: 'fiscal', header: 'Base fiscal', align: 'right', valor: d => d.base_fiscal, formato: d => cifra(d.base_fiscal), prioridad: 2 },
    { id: 'diferencia', header: 'Diferencia', align: 'right', valor: d => d.diferencia, formato: d => cifra(d.diferencia), tarjeta: 'cuerpo' },
    { id: 'tipo', header: 'Tipo', valor: d => d.tipo, tarjeta: 'badge', badge: d => ({ texto: d.tipo === 'IMPONIBLE' ? 'Imponible' : 'Deducible', tono: d.tipo === 'IMPONIBLE' ? 'warn' : 'info' }) },
    { id: 'impuesto', header: 'Impuesto diferido', align: 'right', valor: d => d.impuesto_diferido, formato: d => cifra(d.impuesto_diferido) },
  ];
  readonly pieDif: PieTabla<DiferenciaActivo> = fs => ({ codigo: `${fs.length} activos`, diferencia: cifra(sumar(fs.map(d => d.diferencia))), impuesto: cifra(sumar(fs.map(d => d.impuesto_diferido))) });

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        this.hoja.set(null);
        this.cuentasInfo.set(new Map());
        this.cuentasPedidas.clear();
        this.cargarTodo();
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
    // Exigencias (tercero / CC) de las cuentas que usarán el alta y la baja.
    effect(() => {
      const fa = this.formActivo(), fb = this.formBaja(), h = this.hoja();
      const cuentas: (string | null | undefined)[] = [];
      if (fa?.modo === 'COMPRA') cuentas.push(fa.contrapartida, this.clasesPorCodigo().get(fa.clase)?.cuenta_activo);
      if (fb) cuentas.push(fb.cuentaVenta, fb.cuentaPerdida, fb.cuentaUtilidad, h?.clase_detalle?.cuenta_activo);
      untracked(() => cuentas.forEach(c => this.conocerCuenta(c)));
    });
    // Enlaces directos (soporte del comprobante, «Mis pendientes»): ?vista=registro|depreciacion|conciliacion|diferencias|clases
    // elige la pestaña y ?activo=<id> abre su hoja de vida. La primera vez solo se fija la pestaña: cargarTodo() la carga.
    let primera = true;
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const v = q.get('vista') as Pestana | null;
      if (v && PESTANAS.includes(v)) {
        if (primera) this.pestana.set(v); else if (v !== this.pestana()) this.elegirPestana(v);
      }
      const a = q.get('activo');
      if (a && a !== this.hoja()?.id) this.abrirHoja(a);
      primera = false;
    });
    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());

    // Vista previa en vivo de la prueba de deterioro.
    toObservable(computed(() => {
      const f = this.formPrueba(), h = this.hoja();
      if (!f || !h) return '';
      const vrn = f.vrn.trim() ? leerMonto(f.vrn) : null, vu = f.vu.trim() ? leerMonto(f.vu) : null;
      return vrn === null && vu === null ? '' : JSON.stringify({ id: h.id, fecha: f.fecha || null, valor_razonable_neto: vrn, valor_en_uso: vu });
    })).pipe(
      debounceTime(400),
      distinctUntilChanged(),
      switchMap(txt => {
        if (!txt) { this.previaPrueba.set(null); this.errorPrueba.set(null); return of(null); }
        const x = JSON.parse(txt) as { id: string; fecha: string | null; valor_razonable_neto: number | null; valor_en_uso: number | null };
        this.calculandoPrueba.set(true);
        return this.api.activoDeterioroPrevia(x.id, { fecha: x.fecha, valor_razonable_neto: x.valor_razonable_neto, valor_en_uso: x.valor_en_uso, evidencia: '' }).pipe(
          map(r => ({ ok: normalizarPrevia(r) as PreviaDeterioro | null, error: null as string | null })),
          catchError(e => of({ ok: null, error: mensajeError(e) })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(r => {
      this.calculandoPrueba.set(false);
      if (!r) return;
      this.previaPrueba.set(r.ok);
      this.errorPrueba.set(r.error);
    });
  }

  // ── Carga ──────────────────────────────────────────────────────────────────

  cargarTodo(): void {
    this.cargando.set(true);
    this.error.set(null);
    forkJoin({ cl: this.api.activosClases(), rs: this.api.activosResumen(), co: this.api.activosCorridas() }).subscribe({
      next: ({ cl, rs, co }) => {
        this.clases.set((cl as unknown as Clase[]).map(c => ({ ...c, critico: !!c.critico, residual_pct: num(c.residual_pct), vida_niif_meses: c.vida_niif_meses === null ? null : num(c.vida_niif_meses) })));
        this.resumen.set((rs as unknown as ResumenClase[]).map(r => ({ ...r, activos: num(r.activos), criticos: num(r.criticos), costo: num(r.costo), dep_acum_niif: num(r.dep_acum_niif),
          valor_libros_niif: num(r.valor_libros_niif), valor_fiscal: num(r.valor_fiscal) })));
        this.corridas.set((co as unknown as Corrida[]).map(normalizarCorrida));
        // Mes de depreciación por defecto: el siguiente al último contabilizado.
        const u = this.ultimaCorrida();
        if (u && !this.previa()) {
          const sig = u.periodo === 12 ? { a: u.anio + 1, p: 1 } : { a: u.anio, p: u.periodo + 1 };
          this.anioDep.set(sig.a);
          this.periodoDep.set(sig.p);
        }
        if (this.pestana() === 'depreciacion') this.cargarPrevia();
        if (this.pestana() === 'conciliacion' || this.pestana() === 'diferencias') this.cargarAnalisis();
        if (this.pestana() === 'deterioro') this.cargarDeterioros();
      },
      error: e => this.error.set(mensajeError(e, 'No se pudo cargar el módulo de activos')),
    });
    this.cargarActivos();
  }

  cargarActivos(): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.peticion = this.api.activos({ clase: this.filtroClase() || undefined, estado: this.filtroEstado() || undefined, critico: this.soloCriticos() || undefined }).subscribe({
      next: ls => { this.activos.set((ls as unknown as Activo[]).map(normalizarActivo)); this.cargando.set(false); },
      error: e => { this.error.set(mensajeError(e, 'No se pudo cargar el registro de activos')); this.cargando.set(false); },
    });
  }

  filtrar(cambio: { clase?: string; estado?: EstadoActivo | ''; criticos?: boolean }): void {
    if (cambio.clase !== undefined) this.filtroClase.set(cambio.clase);
    if (cambio.estado !== undefined) this.filtroEstado.set(cambio.estado);
    if (cambio.criticos !== undefined) this.soloCriticos.set(cambio.criticos);
    this.cargarActivos();
  }

  verClase(codigo: string): void {
    this.pestana.set('registro');
    this.filtrar({ clase: this.filtroClase() === codigo ? '' : codigo });
  }

  elegirPestana(p: Pestana): void {
    this.pestana.set(p);
    if (p === 'depreciacion' && !this.previa() && !this.cargandoPrevia()) this.cargarPrevia();
    if ((p === 'conciliacion' && !this.conciliacion()) || (p === 'diferencias' && !this.diferencias())) this.cargarAnalisis();
    if (p === 'deterioro') this.cargarDeterioros();
  }

  // ── Deterioro (NIC 36) ─────────────────────────────────────────────────────

  cargarDeterioros(): void {
    this.cargandoDeterioros.set(true);
    this.errorDeterioros.set(null);
    this.api.activosDeterioros().subscribe({
      next: ds => { this.deterioros.set(ds.map(normalizarPrueba)); this.cargandoDeterioros.set(false); },
      error: e => { this.cargandoDeterioros.set(false); this.errorDeterioros.set(mensajeError(e, 'No se pudieron cargar las pruebas de deterioro')); },
    });
  }

  abrirPrueba(): void {
    if (!this.hoja()) return;
    this.previaPrueba.set(null);
    this.errorPrueba.set(null);
    this.formPrueba.set({ fecha: hoyIso(), vrn: '', vu: '', evidencia: '', archivo: null });
  }
  cambiarPrueba(c: Partial<FormPrueba>): void { this.formPrueba.update(f => (f ? { ...f, ...c } : f)); }
  elegirArchivoPrueba(ev: Event): void { this.cambiarPrueba({ archivo: (ev.target as HTMLInputElement).files?.[0] ?? null }); }

  readonly faltantesPrueba = computed(() => {
    const f = this.formPrueba();
    if (!f) return [];
    const out: string[] = [];
    if (!f.fecha) out.push('fecha');
    if (!f.vrn.trim() && !f.vu.trim()) out.push('valor razonable neto o valor en uso');
    if (!f.evidencia.trim()) out.push('evidencia');
    return out;
  });

  guardarPrueba(): void {
    const h = this.hoja(), f = this.formPrueba(), p = this.previaPrueba();
    if (!h || !f || !p || this.faltantesPrueba().length || this.guardando()) return;
    this.guardando.set(true);
    const subir$: Observable<string | null> = f.archivo
      ? this.api.subirArchivos([f.archivo], 'SOPORTE').pipe(map(rs => { const x = (rs ?? [])[0] ?? {}; return ((x['archivo_id'] ?? x['archivoId'] ?? x['id']) as string) ?? null; }))
      : of(null);
    subir$.pipe(switchMap(archivo => this.api.activoDeterioro(h.id, {
      fecha: f.fecha || null, valor_razonable_neto: f.vrn.trim() ? leerMonto(f.vrn) : null, valor_en_uso: f.vu.trim() ? leerMonto(f.vu) : null,
      evidencia: f.evidencia.trim(), archivo_id: archivo,
    }))).subscribe({
      next: r => {
        this.guardando.set(false);
        this.formPrueba.set(null);
        const entry = (r['entry_id'] as string) ?? null, tipo = r['tipo'] as TipoDeterioro, valor = num(r['valor']);
        if (entry) this.ctx.avisarCambios();
        this.abrirHoja(h.id);
        this.cargarTodo();
        if (this.pestana() === 'deterioro' || this.deterioros().length) this.cargarDeterioros();
        void Swal.fire({
          icon: 'success', title: tipo === 'PERDIDA' ? `Deterioro de ${pesos(valor)} registrado` : tipo === 'REVERSION' ? `Reversión de ${pesos(valor)} registrada` : 'Prueba registrada sin cambio',
          html: `${escapar(h.codigo)} · valor en libros ${pesos(num(r['libros_despues']))}`,
          showCancelButton: !!entry, confirmButtonText: entry ? 'Ver el comprobante' : 'Listo', cancelButtonText: 'Cerrar',
        }).then(x => { if (x.isConfirmed && entry) this.verComprobante(entry, `Deterioro ${h.codigo}`); });
      },
      error: e => { this.guardando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo registrar la prueba', text: mensajeError(e) }); },
    });
  }

  textoTipoDeterioro(t: string): string { return TIPOS_DETERIORO[t as TipoDeterioro] ?? t; }
  claseTipoDeterioro(t: string): string { return t === 'PERDIDA' ? 'fin-chip fin-chip--danger' : t === 'REVERSION' ? 'fin-chip fin-chip--ok' : 'fin-chip'; }

  // ── Hoja de vida ───────────────────────────────────────────────────────────

  abrirHoja(id: string): void {
    this.cargandoHoja.set(true);
    if (this.hoja()?.id !== id) this.hoja.set(null);
    this.api.activo(id).subscribe({
      next: d => { this.hoja.set(normalizarDetalle(d)); this.cargandoHoja.set(false); },
      error: e => { this.cargandoHoja.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo abrir la hoja de vida', text: mensajeError(e) }); },
    });
  }

  cerrarHoja(): void {
    this.hoja.set(null);
  }

  /** Esc: si el panel lateral (un comprobante) está encima, lo cierra el shell; la hoja de vida sigue abierta. */
  escHoja(): void {
    if (!this.panel.abierto()) this.cerrarHoja();
  }

  // ── Registrar activo ───────────────────────────────────────────────────────

  abrirRegistro(modo: 'COMPRA' | 'LIBROS' = 'COMPRA'): void {
    const clase = this.clases().find(c => c.estado === 'VIGENTE')?.codigo ?? '';
    this.formActivo.set({
      modo, nombre: '', descripcion: '', clase, serial: '', cc: '', sede: '', proyecto: '', usuaria: '', puesto: '', responsable: '',
      proveedorId: null, documento: '', fechaAdq: hoyIso(), fechaUso: hoyIso(), costo: '', costoFiscal: '', residual: '', vida: '',
      acumNiif: '', acumFiscal: '', corte: '', contrapartida: '220505', campos: [],
    });
  }

  cambiarActivo(cambio: Partial<FormActivo>): void {
    this.formActivo.update(f => (f ? { ...f, ...cambio } : f));
  }

  cambiarCampo(i: number, cambio: Partial<{ clave: string; valor: string }>): void {
    this.formActivo.update(f => (f ? { ...f, campos: f.campos.map((c, j) => (j === i ? { ...c, ...cambio } : c)) } : f));
  }

  agregarCampo(clave = ''): void {
    this.formActivo.update(f => (f ? { ...f, campos: [...f.campos, { clave, valor: '' }] } : f));
  }

  quitarCampo(i: number): void {
    this.formActivo.update(f => (f ? { ...f, campos: f.campos.filter((_, j) => j !== i) } : f));
  }

  /** Previa del alta y cuota NIIF estimada con la política de la clase. */
  readonly previaAlta = computed(() => {
    const f = this.formActivo();
    if (!f) return null;
    const cl = this.clasesPorCodigo().get(f.clase) ?? null;
    const costo = monto(f.costo);
    const residual = f.residual.trim() ? monto(f.residual) : Math.round(costo * num(cl?.residual_pct) / 100 * 100) / 100;
    const vida = f.vida.trim() ? Math.round(monto(f.vida)) : num(cl?.vida_niif_meses);
    const acum = f.modo === 'LIBROS' ? monto(f.acumNiif) : 0;
    const cuota = vida > 0 && cl?.metodo !== 'NO_DEPRECIA' ? (costo - residual) / vida : 0;
    const restantes = cuota > 0 ? Math.max(0, Math.ceil((costo - residual - acum) / cuota)) : null;
    const faltan: string[] = [];
    if (!f.nombre.trim()) faltan.push('nombre');
    if (!f.clase) faltan.push('clase');
    if (!(costo > 0)) faltan.push('costo');
    if (!f.fechaAdq) faltan.push('fecha de adquisición');
    if (f.modo === 'COMPRA' && !f.contrapartida) faltan.push('cuenta contrapartida');
    if (f.modo === 'COMPRA') faltan.push(...this.exigencias([cl?.cuenta_activo, f.contrapartida], !!f.proveedorId, !!f.cc, 'proveedor'));
    if (f.modo === 'LIBROS' && (acum > 0 || monto(f.acumFiscal) > 0) && !f.corte) faltan.push('fecha de corte');
    if (residual >= costo && costo > 0) faltan.push('residual menor que el costo');
    if (acum > costo - residual && costo > 0) faltan.push('acumulada ≤ valor depreciable');
    const pideProveedor = f.modo === 'COMPRA' && !f.proveedorId && faltan.some(x => x.startsWith('proveedor'));
    return { clase: cl, costo, residual, vida, acum, cuota, restantes, faltan, pideProveedor };
  });

  guardarActivo(): void {
    const f = this.formActivo(), p = this.previaAlta();
    if (!f || !p || p.faltan.length || this.guardando()) return;
    const campos: Record<string, string> = {};
    for (const c of f.campos) if (c.clave.trim()) campos[claveCampo(c.clave)] = c.valor.trim();
    const activo: Record<string, unknown> = {
      nombre: f.nombre.trim(), descripcion: f.descripcion.trim() || null, clase: f.clase, serial: f.serial.trim() || null,
      cc: f.cc || null, sede: f.sede || null, proyecto: f.proyecto || null, usuaria: f.usuaria || null, puesto: f.puesto || null, responsable: f.responsable.trim() || null,
      proveedor_id: f.proveedorId, documento_ref: f.documento.trim() || null,
      fecha_adquisicion: f.fechaAdq, fecha_inicio_uso: f.fechaUso || f.fechaAdq, costo: p.costo,
      costo_fiscal: f.costoFiscal.trim() ? monto(f.costoFiscal) : null, residual: f.residual.trim() ? p.residual : null,
      vida_niif_meses: f.vida.trim() ? p.vida : null, campos: Object.keys(campos).length ? campos : null,
    };
    if (f.modo === 'LIBROS') {
      activo['dep_acum_niif'] = f.acumNiif.trim() ? monto(f.acumNiif) : null;
      activo['dep_acum_fiscal'] = f.acumFiscal.trim() ? monto(f.acumFiscal) : null;
      activo['depreciado_hasta'] = f.corte || null;
    }
    const alta = f.modo === 'COMPRA' ? { cuenta_contrapartida: f.contrapartida, tercero_id: f.proveedorId, documento_ref: f.documento.trim() || null } : null;
    this.guardando.set(true);
    this.api.activoRegistrar(activo, alta).subscribe({
      next: r => {
        this.guardando.set(false);
        this.formActivo.set(null);
        const d = normalizarDetalle(r);
        if (alta) this.ctx.avisarCambios();
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2800, showConfirmButton: false,
          title: `${d.codigo} registrado${alta ? ' · alta contabilizada' : ' · en libros'}` });
        this.cargarTodo();
        this.hoja.set(d);
      },
      error: e => { this.guardando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo registrar el activo', text: mensajeError(e) }); },
    });
  }

  // ── Traslado y baja ────────────────────────────────────────────────────────

  abrirTraslado(): void {
    const h = this.hoja();
    if (!h) return;
    this.formTraslado.set({ cc: h.cc ?? '', sede: h.sede ?? '', proyecto: h.proyecto ?? '', usuaria: h.usuaria ?? '', puesto: h.puesto ?? '', responsable: h.responsable ?? '', motivo: '' });
  }

  cambiarTraslado(c: Partial<FormTraslado>): void { this.formTraslado.update(f => (f ? { ...f, ...c } : f)); }

  guardarTraslado(): void {
    const h = this.hoja(), f = this.formTraslado();
    if (!h || !f || !f.motivo.trim() || this.guardando()) return;
    this.guardando.set(true);
    this.api.activoTrasladar(h.id, { cc: f.cc || null, sede: f.sede || null, proyecto: f.proyecto || null, usuaria: f.usuaria || null, puesto: f.puesto || null,
      responsable: f.responsable.trim() || null, motivo: f.motivo.trim() }).subscribe({
      next: r => {
        this.guardando.set(false);
        this.formTraslado.set(null);
        this.hoja.set(normalizarDetalle(r));
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2200, showConfirmButton: false, title: 'Traslado registrado en la hoja de vida' });
        this.cargarActivos();
      },
      error: e => { this.guardando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo trasladar', text: mensajeError(e) }); },
    });
  }

  abrirBaja(): void {
    if (!this.hoja()) return;
    this.formBaja.set({ fecha: hoyIso(), motivo: '', venta: '', terceroId: null, cuentaVenta: '', cuentaPerdida: '', cuentaUtilidad: '' });
  }

  cambiarBaja(c: Partial<FormBaja>): void { this.formBaja.update(f => (f ? { ...f, ...c } : f)); }

  // ── Exigencias de las cuentas (tercero / centro de costo) ───────────────
  /** Cuentas consultadas, para saber si piden tercero o centro de costo antes de enviar. */
  readonly cuentasInfo = signal<ReadonlyMap<string, Cuenta>>(new Map());
  private cuentasPedidas = new Set<string>();

  conocerCuenta(codigo: string | null | undefined): void {
    const c = (codigo ?? '').trim();
    if (!c || this.cuentasPedidas.has(c)) return;
    this.cuentasPedidas.add(c);
    this.api.buscarCuentas(c, false, 5).subscribe({
      next: cs => { const cu = cs.find(x => x.codigo === c); if (cu) this.cuentasInfo.update(m => new Map(m).set(c, cu)); },
      error: () => this.cuentasPedidas.delete(c),
    });
  }

  /** Lo que falta para que el asiento pase las exigencias de sus cuentas. */
  private exigencias(cuentas: (string | null | undefined)[], hayTercero: boolean, hayCc: boolean, queTercero: string): string[] {
    const info = this.cuentasInfo(), faltan: string[] = [];
    for (const c of cuentas) {
      const cu = c ? info.get(c) : undefined;
      if (!cu) continue;
      if (cu.exige_tercero && !hayTercero) faltan.push(`${queTercero} (la cuenta ${c} exige tercero)`);
      if (cu.exige_cc && !hayCc) faltan.push(`centro de costo (la cuenta ${c} lo exige)`);
    }
    return [...new Set(faltan)];
  }

  /** Asiento de la baja: débito a la depreciación acumulada, a la venta y a la pérdida; crédito al activo (y a la utilidad). */
  readonly previaBaja = computed(() => {
    const h = this.hoja(), f = this.formBaja();
    if (!h || !f) return null;
    const cl = h.clase_detalle;
    const venta = monto(f.venta);
    const libros = sumar([h.costo, -h.dep_acum_niif, -h.deterioro_acum]);
    const resultado = sumar([libros, -venta]);   // > 0 pérdida, < 0 utilidad
    const lineas: { cuenta: string; texto: string; debito: number; credito: number }[] = [];
    if (h.dep_acum_niif > 0) lineas.push({ cuenta: cl?.cuenta_depreciacion ?? '—', texto: 'Depreciación acumulada', debito: h.dep_acum_niif, credito: 0 });
    if (venta > 0) lineas.push({ cuenta: f.cuentaVenta || '¿cuenta de la venta?', texto: 'Venta', debito: venta, credito: 0 });
    if (resultado > 0) lineas.push({ cuenta: f.cuentaPerdida || '¿cuenta de pérdida?', texto: 'Pérdida en baja', debito: resultado, credito: 0 });
    if (resultado < 0) lineas.push({ cuenta: f.cuentaUtilidad || '¿cuenta de utilidad?', texto: 'Utilidad en venta', debito: 0, credito: -resultado });
    lineas.push({ cuenta: cl?.cuenta_activo ?? '—', texto: 'Costo del activo', debito: 0, credito: h.costo });
    const faltan: string[] = [];
    if (!f.motivo.trim()) faltan.push('motivo');
    if (venta > 0 && !f.cuentaVenta) faltan.push('cuenta de la venta');
    if (resultado > 0 && !f.cuentaPerdida) faltan.push('cuenta de pérdida');
    if (resultado < 0 && !f.cuentaUtilidad) faltan.push('cuenta de utilidad');
    // Las líneas de venta/pérdida/utilidad llevan el tercero elegido (o el proveedor del activo) y el CC del activo.
    const proveedor = h.proveedor?.id ?? h.proveedor_id ?? null;
    const tercero = f.terceroId ?? proveedor;
    // La línea del costo también lleva ese tercero.
    const conTercero = [venta > 0 ? f.cuentaVenta : null, resultado > 0 ? f.cuentaPerdida : null, resultado < 0 ? f.cuentaUtilidad : null, cl?.cuenta_activo];
    faltan.push(...this.exigencias(conTercero, !!tercero, !!h.cc, 'tercero'));
    const pideTercero = conTercero.some(c => !!c && !!this.cuentasInfo().get(c)?.exige_tercero);
    return { libros, venta, resultado, lineas, faltan, pideTercero, proveedor: h.proveedor, debitos: sumar(lineas.map(l => l.debito)), creditos: sumar(lineas.map(l => l.credito)) };
  });

  async guardarBaja(): Promise<void> {
    const h = this.hoja(), f = this.formBaja(), p = this.previaBaja();
    if (!h || !f || !p || p.faltan.length || this.guardando()) return;
    const r = await Swal.fire({
      title: `Dar de baja ${escapar(h.codigo)}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.6"><div>${escapar(h.nombre)}</div>
        <div>Valor en libros NIIF <b>${pesos(p.libros)}</b>${p.venta ? ` · venta ${pesos(p.venta)}` : ''}</div>
        <div>${p.resultado > 0 ? `Pérdida <b>${pesos(p.resultado)}</b>` : p.resultado < 0 ? `Utilidad <b>${pesos(-p.resultado)}</b>` : 'Sin pérdida ni utilidad'}</div>
        <div style="margin-top:8px;opacity:.8;font-size:12.5px">Se contabiliza un comprobante CC el ${fechaCorta(f.fecha)} y el activo queda DADO DE BAJA. No se deshace desde aquí.</div></div>`,
      icon: 'warning', showCancelButton: true, confirmButtonText: 'Dar de baja', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
    });
    if (!r.isConfirmed) return;
    this.guardando.set(true);
    this.api.activoBaja(h.id, { fecha: f.fecha || null, motivo: f.motivo.trim(), valor_venta: p.venta || null, tercero_id: f.terceroId,
      cuenta_venta: f.cuentaVenta || null, cuenta_perdida: f.cuentaPerdida || null, cuenta_utilidad: f.cuentaUtilidad || null }).subscribe({
      next: res => {
        this.guardando.set(false);
        this.formBaja.set(null);
        const d = normalizarDetalle(res);
        this.hoja.set(d);
        this.ctx.avisarCambios();
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, title: `${d.codigo} dado de baja · comprobante contabilizado` });
        this.cargarTodo();
      },
      error: e => { this.guardando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo dar de baja', text: mensajeError(e) }); },
    });
  }

  // ── Depreciación ───────────────────────────────────────────────────────────

  cambiarMes(anio: number, periodo: number): void {
    this.anioDep.set(anio);
    this.periodoDep.set(periodo);
    this.cargarPrevia();
  }

  cargarPrevia(): void {
    this.cargandoPrevia.set(true);
    this.errorPrevia.set(null);
    const hecha = this.corridaDelMes();
    const obs = hecha?.id ? this.api.activosCorrida(hecha.id) : this.api.activosDepreciacionPrevia(this.anioDep(), this.periodoDep());
    this.vistaCorrida.set(hecha ? 'corrida' : 'previa');
    obs.subscribe({
      next: r => { this.previa.set(normalizarCorrida(r as Record<string, any>)); this.cargandoPrevia.set(false); },
      error: e => { this.previa.set(null); this.errorPrevia.set(mensajeError(e, 'No se pudo calcular la previa')); this.cargandoPrevia.set(false); },
    });
  }

  async contabilizarDepreciacion(): Promise<void> {
    const p = this.previa();
    if (!p || this.vistaCorrida() !== 'previa' || this.trabajando()) return;
    const cuentas = this.depPorCuenta().map(c => `<tr><td style="padding:2px 8px">Débito ${escapar(c.gasto)}</td><td style="padding:2px 8px">Crédito ${escapar(c.dep)}</td>
      <td style="padding:2px 8px;text-align:right"><b>${pesos(c.niif)}</b></td><td style="padding:2px 8px;opacity:.7">${c.n} activos</td></tr>`).join('');
    const r = await Swal.fire({
      title: `Contabilizar depreciación de ${MESES[p.periodo - 1]} ${p.anio}`,
      html: `<div style="text-align:left;font-size:13.5px;line-height:1.5">
        <div><b>${p.activos}</b> activos · NIIF <b>${pesos(p.total_niif)}</b> · fiscal ${p.total_fiscal ? pesos(p.total_fiscal) : 'pendiente'}</div>
        <table style="margin:8px 0;border-collapse:collapse;font-size:13px">${cuentas}</table>
        ${this.hallazgosPrevia().length ? `<div style="color:#B45309">${this.hallazgosPrevia().length} hallazgo(s): revíselos antes (p. ej. la tasa fiscal pendiente deja el libro fiscal para después).</div>` : ''}
        <div style="margin-top:6px;opacity:.8;font-size:12.5px">Se registra un comprobante de depreciación por cuenta (gasto contra depreciación acumulada, con el centro de costo de cada activo).
        Los meses se deprecian en orden y solo se reversa el último.</div></div>`,
      icon: 'question', showCancelButton: true, confirmButtonText: 'Contabilizar', cancelButtonText: 'Cancelar', width: 620,
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.activosDepreciar(p.anio, p.periodo).subscribe({
      next: res => {
        this.trabajando.set(false);
        this.ctx.avisarCambios();
        const c = normalizarCorrida(res);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2800, showConfirmButton: false, title: `Depreciación de ${MESES[c.periodo - 1]} contabilizada · ${pesos(c.total_niif)}` });
        this.previa.set(null);
        this.cargarTodo();
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo contabilizar', text: mensajeError(e) }); },
    });
  }

  esUltima(c: Corrida): boolean {
    return c.estado === 'CONTABILIZADA' && this.ultimaCorrida()?.id === c.id;
  }

  async reversarCorrida(c: Corrida): Promise<void> {
    if (!c.id || !this.esUltima(c) || this.trabajando()) return;
    const r = await Swal.fire({
      title: `Reversar depreciación de ${MESES[c.periodo - 1]} ${c.anio}`,
      html: `<span style="font-size:14px">Se reversa el comprobante (${pesos(c.total_niif)}) y los ${c.activos} activos vuelven a quedar depreciados hasta el mes anterior.
        No se puede si algún activo de esta corrida ya se dio de baja.</span>`,
      input: 'textarea', inputLabel: 'Motivo (queda en la bitácora)', showCancelButton: true, confirmButtonText: 'Reversar', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
      inputValidator: v => (!v?.trim() ? 'Indique el motivo' : null),
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.activosReversarCorrida(c.id, String(r.value).trim()).subscribe({
      next: () => {
        this.trabajando.set(false);
        this.ctx.avisarCambios();
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2400, showConfirmButton: false, title: 'Corrida reversada' });
        this.previa.set(null);
        this.cargarTodo();
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo reversar', text: mensajeError(e) }); },
    });
  }

  verCorrida(c: Corrida): void {
    this.cambiarMes(c.anio, c.periodo);
  }

  // ── Conciliación y diferencias ─────────────────────────────────────────────

  cargarAnalisis(): void {
    this.cargandoAnalisis.set(true);
    this.errorAnalisis.set(null);
    forkJoin({ c: this.api.activosConciliacion(this.fechaCorte()), d: this.api.activosDiferencias(this.fechaCorte()) }).subscribe({
      next: ({ c, d }) => {
        this.conciliacion.set({ fecha: String(c['fecha']), cuadra: !!c['cuadra'],
          cuentas: ((c['cuentas'] ?? []) as CuentaConciliacion[]).map(x => ({ ...x, registro: num(x.registro), libros: num(x.libros), diferencia: num(x.diferencia) })) });
        const dd = d as unknown as Diferencias;
        this.diferencias.set({ ...dd, diferencias_imponibles: num(dd.diferencias_imponibles), diferencias_deducibles: num(dd.diferencias_deducibles),
          pasivo_diferido: num(dd.pasivo_diferido), activo_diferido: num(dd.activo_diferido),
          activos: (dd.activos ?? []).map(x => ({ ...x, base_contable: num(x.base_contable), base_fiscal: num(x.base_fiscal), diferencia: num(x.diferencia), impuesto_diferido: num(x.impuesto_diferido) })) });
        this.cargandoAnalisis.set(false);
      },
      error: e => { this.errorAnalisis.set(mensajeError(e, 'No se pudo calcular la conciliación')); this.cargandoAnalisis.set(false); },
    });
  }

  cambiarCorte(v: string): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
    this.fechaCorte.set(v);
    this.cargarAnalisis();
  }

  verMovimientos(cuenta: string): void {
    const [a, m] = this.fechaCorte().split('-').map(Number);
    this.panel.abrir({ tipo: 'movimientos', cuenta, anio: a, desde: 1, hasta: m, titulo: `Movimientos ${cuenta} · ${a}` });
  }

  // ── Clases y política ──────────────────────────────────────────────────────

  editarClase(c?: Clase): void {
    this.formClase.set(c ? {
      nuevo: false, codigo: c.codigo, nombre: c.nombre, cuentaActivo: c.cuenta_activo, cuentaDep: c.cuenta_depreciacion ?? '', cuentaGasto: c.cuenta_gasto ?? '',
      cuentaDeterioro: c.cuenta_deterioro ?? '', cuentaGastoDet: c.cuenta_gasto_deterioro ?? '', cuentaRecupDet: c.cuenta_recuperacion_deterioro ?? '',
      metodo: c.metodo, vida: c.vida_niif_meses ? String(c.vida_niif_meses) : '', residual: String(c.residual_pct ?? 0), claseFiscal: c.clase_fiscal ?? '', critico: c.critico,
      fuenteAnterior: c.alcance === 'GRUPO' ? c.fuente : null,
    } : { nuevo: true, codigo: '', nombre: '', cuentaActivo: '', cuentaDep: '', cuentaGasto: '', cuentaDeterioro: '', cuentaGastoDet: '', cuentaRecupDet: '', metodo: 'LINEA_RECTA', vida: '', residual: '0', claseFiscal: '', critico: false, fuenteAnterior: null });
  }

  cambiarClase(c: Partial<FormClase>): void { this.formClase.update(f => (f ? { ...f, ...c } : f)); }

  readonly faltantesClase = computed(() => {
    const f = this.formClase();
    if (!f) return [];
    const out: string[] = [];
    if (!f.codigo.trim()) out.push('código');
    if (!f.nombre.trim()) out.push('nombre');
    if (!f.cuentaActivo) out.push('cuenta del activo');
    if (f.metodo === 'LINEA_RECTA') {
      if (!f.cuentaDep) out.push('cuenta de depreciación');
      if (!f.cuentaGasto) out.push('cuenta de gasto');
      if (!(monto(f.vida) > 0)) out.push('vida útil (meses)');
    }
    return out;
  });

  readonly clasesFiscales = computed(() => [...new Set(this.clases().map(c => c.clase_fiscal).filter((x): x is string => !!x))].sort());

  guardarClase(): void {
    const f = this.formClase();
    if (!f || this.faltantesClase().length || this.guardando()) return;
    this.guardando.set(true);
    this.api.activosGuardarClase({
      codigo: f.codigo.trim().toUpperCase(), nombre: f.nombre.trim(), cuenta_activo: f.cuentaActivo, cuenta_depreciacion: f.cuentaDep || null, cuenta_gasto: f.cuentaGasto || null,
      metodo: f.metodo, vida_niif_meses: f.metodo === 'LINEA_RECTA' ? Math.round(monto(f.vida)) : null, residual_pct: monto(f.residual), clase_fiscal: f.claseFiscal.trim() || null,
      critico: f.critico,
      cuenta_deterioro: f.cuentaDeterioro || null, cuenta_gasto_deterioro: f.cuentaGastoDet || null, cuenta_recuperacion_deterioro: f.cuentaRecupDet || null,
    }).subscribe({
      next: () => {
        this.guardando.set(false);
        this.formClase.set(null);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, title: `Política de ${f.codigo.toUpperCase()} guardada para esta empresa` });
        this.cargarTodo();
      },
      error: e => { this.guardando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo guardar la clase', text: mensajeError(e) }); },
    });
  }

  // ── Drill-down ─────────────────────────────────────────────────────────────

  verComprobante(id: string | null | undefined, titulo = 'Comprobante'): void {
    if (id) this.panel.abrir({ tipo: 'comprobante', id, titulo });
  }

  verCuenta(codigo: string | null | undefined): void {
    if (codigo) this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  verTercero(id: string | null | undefined, nombre?: string): void {
    if (id) this.panel.abrir({ tipo: 'tercero', id, titulo: nombre ?? 'Tercero' });
  }

  verParametro(clave: string): void {
    this.panel.abrir({ tipo: 'parametro', clave });
  }

  // ── Presentación ───────────────────────────────────────────────────────────

  dim(codigo: string): ValorDim[] { return this.dims()[codigo] ?? []; }

  nombreClase(codigo: string | null | undefined): string {
    return codigo ? this.clasesPorCodigo().get(codigo)?.nombre ?? codigo : '—';
  }

  consumida(a: { costo: number; residual: number; dep_acum_niif: number }): number {
    const d = a.costo - a.residual;
    return d > 0 ? Math.min(100, (a.dep_acum_niif / d) * 100) : 0;
  }

  estadoTexto(e: string): string {
    return e === 'ACTIVO' ? 'Activo' : e === 'DEPRECIADO' ? 'Depreciado' : e === 'DADO_DE_BAJA' ? 'Dado de baja' : e;
  }

  estadoChip(e: string): string {
    return e === 'ACTIVO' ? 'fin-chip fin-chip--ok' : e === 'DEPRECIADO' ? 'fin-chip fin-chip--info' : 'fin-chip';
  }

  eventoInfo(t: string): { nombre: string; icono: string } { return EVENTOS[t] ?? { nombre: t, icono: 'history' }; }

  eventoTexto(e: Evento): string {
    const d = e.detalle;
    if (!d || typeof d !== 'object') return typeof d === 'string' ? d : '';
    const o = d as Record<string, unknown>;
    switch (e.tipo) {
      case 'ALTA': return o['origen'] === 'CONTABILIZADA' ? 'Compra con alta contabilizada' : `En libros (migración)${num(o['dep_acum_niif']) ? ` · acumulada ${pesos(num(o['dep_acum_niif']))}` : ''}`;
      case 'DEPRECIACION': return `${o['meses'] ?? 1} mes(es)${o['fiscal'] === 'null' || o['fiscal'] === null ? ' · fiscal pendiente' : ` · fiscal ${pesos(num(o['fiscal']))}`}`;
      case 'TRASLADO': {
        const antes = objeto(o['antes']), despues = objeto(o['despues']);
        const cambios = antes || despues
          ? [...new Set([...Object.keys(antes ?? {}), ...Object.keys(despues ?? {})])].map(k => `${etiqueta(k)}: ${antes?.[k] ?? '—'} → ${despues?.[k] ?? '—'}`)
          : Object.entries(o).filter(([k]) => k !== 'motivo').map(([k, v]) => `${etiqueta(k)}: ${typeof v === 'object' && v ? JSON.stringify(v) : v}`);
        return cambios.join(' · ') + (o['motivo'] ? ` · ${o['motivo']}` : '');
      }
      case 'DETERIORO':
      case 'REVERSION_DETERIORO':
      case 'PRUEBA_DETERIORO':
        return `Recuperable ${pesos(num(o['recuperable']))} vs libros ${pesos(num(o['libros_antes']))}${o['evidencia'] ? ' · ' + o['evidencia'] : ''}`;
      case 'BAJA': {
        const r = num(o['resultado']);   // negativo = pérdida, positivo = utilidad
        return `${o['motivo'] ?? ''}${num(o['venta']) ? ` · venta ${pesos(num(o['venta']))}` : ''}${r < 0 ? ` · pérdida ${pesos(-r)}` : r > 0 ? ` · utilidad ${pesos(r)}` : ''}`;
      }
      default: return Object.entries(o).map(([k, v]) => `${etiqueta(k)}: ${v}`).join(' · ');
    }
  }

  hallazgoTexto(c: string): string { return HALLAZGOS[c] ?? c; }

  semaforo(dif: number): string {
    const a = Math.abs(dif);
    return a < 1 ? 'fin-chip fin-chip--ok' : 'fin-chip fin-chip--danger';
  }

  pct(v: number, decimales = 1): string {
    return `${(Math.round(v * 10 ** decimales) / 10 ** decimales).toString().replace('.', ',')} %`;
  }

  mesTexto(anio: number, periodo: number): string { return `${MESES_CORTOS[periodo - 1]} ${anio}`; }

  numCorrida(c: Corrida): number { return Array.isArray(c.hallazgos) ? c.hallazgos.length : num(c.hallazgos); }
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function objeto(v: unknown): Record<string, unknown> | null {
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return null; } }
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function monto(t: string): number {
  return leerMonto(t) ?? 0;
}

function etiqueta(k: string): string {
  const s = k.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function claveCampo(t: string): string {
  return t.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

function normalizarActivo(a: Activo): Activo {
  return {
    ...a, costo: num(a.costo), residual: num(a.residual), dep_acum_niif: num(a.dep_acum_niif), deterioro_acum: num(a.deterioro_acum), valor_libros_niif: num(a.valor_libros_niif),
    costo_fiscal: num(a.costo_fiscal), dep_acum_fiscal: num(a.dep_acum_fiscal), valor_fiscal: num(a.valor_fiscal), diferencia: num(a.diferencia),
    vida_niif_meses: a.vida_niif_meses === null || a.vida_niif_meses === undefined ? null : num(a.vida_niif_meses), critico: !!a.critico,
  };
}

function normalizarDetalle(r: Record<string, any>): DetalleActivo {
  const d = r as unknown as DetalleActivo;
  let campos = d.campos as unknown;
  if (typeof campos === 'string') { try { campos = JSON.parse(campos); } catch { campos = null; } }
  return {
    ...(normalizarActivo(d) as DetalleActivo),
    campos: (campos as Record<string, unknown> | null) ?? null,
    eventos: (d.eventos ?? []).map(e => {
      let det = e.detalle;
      if (typeof det === 'string') { try { det = JSON.parse(det); } catch { /* texto */ } }
      return { ...e, valor: e.valor === null || e.valor === undefined ? null : num(e.valor), detalle: det };
    }),
    depreciaciones: (d.depreciaciones ?? []).map(x => ({ ...x, niif: x.niif === null ? null : num(x.niif), fiscal: x.fiscal === null ? null : num(x.fiscal),
      acum_niif: x.acum_niif === null ? null : num(x.acum_niif), acum_fiscal: x.acum_fiscal === null ? null : num(x.acum_fiscal) }))
      .sort((a, b) => b.anio * 100 + b.periodo - (a.anio * 100 + a.periodo)),
    deterioros: ((r['deterioros'] ?? []) as Record<string, any>[]).map(normalizarPrueba),
  };
}

function numONull(v: unknown): number | null {
  return v === null || v === undefined ? null : num(v);
}

function normalizarPrueba(r: Record<string, any>): PruebaDeterioro {
  return {
    id: String(r['id']), fecha: String(r['fecha']), tipo: r['tipo'] as TipoDeterioro, libros_antes: num(r['libros_antes']), valor_razonable_neto: numONull(r['valor_razonable_neto']),
    valor_en_uso: numONull(r['valor_en_uso']), recuperable: num(r['recuperable']), valor: num(r['valor']), tope_reversion: numONull(r['tope_reversion']),
    libros_despues: num(r['libros_despues']), evidencia: String(r['evidencia'] ?? ''), archivo_id: r['archivo_id'] ?? null, entry_id: r['entry_id'] ?? null,
    creado_por: r['creado_por'] ?? null, asset_id: r['asset_id'], codigo: r['codigo'], nombre: r['nombre'], clase: r['clase'],
  };
}

function normalizarPrevia(r: Record<string, any>): PreviaDeterioro {
  return {
    fecha: String(r['fecha']), costo: num(r['costo']), dep_acum_niif: num(r['dep_acum_niif']), deterioro_acum: num(r['deterioro_acum']), libros_antes: num(r['libros_antes']),
    valor_razonable_neto: numONull(r['valor_razonable_neto']), valor_en_uso: numONull(r['valor_en_uso']), recuperable: num(r['recuperable']), tipo: r['tipo'] as TipoDeterioro,
    valor: num(r['valor']), tope_reversion: numONull(r['tope_reversion']), libros_despues: num(r['libros_despues']), cuenta_deterioro: r['cuenta_deterioro'] ?? null,
    cuenta_resultado: r['cuenta_resultado'] ?? null, explicacion: String(r['explicacion'] ?? ''),
  };
}

function normalizarCorrida(r: Record<string, any>): Corrida {
  const c = r as unknown as Corrida;
  return {
    ...c, anio: num(c.anio), periodo: num(c.periodo), activos: num(c.activos), total_niif: num(c.total_niif), total_fiscal: num(c.total_fiscal),
    detalle: (c.detalle ?? []).map(l => ({ ...l, niif: l.niif === null ? null : num(l.niif), fiscal: l.fiscal === null || l.fiscal === undefined ? null : num(l.fiscal),
      acum_niif: l.acum_niif === null ? null : num(l.acum_niif), valor_libros_niif: l.valor_libros_niif === null || l.valor_libros_niif === undefined ? null : num(l.valor_libros_niif) })),
  };
}
