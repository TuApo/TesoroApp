import { ChangeDetectionStrategy, Component, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, firstValueFrom, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import Swal from 'sweetalert2';
import { FinEscrituraDirective } from '../../components/escritura/fin-escritura.directive';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { FincoreApi } from '../../core/fincore-api.service';
import { EstadoApi } from '../../core/estado-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { MESES } from '../../core/fincore.models';
import { cifra, fechaCorta, fechaHora, hoyIso, pesos, sumar } from '../../core/formato';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';
import { chipEstadoInstancia, chipEstadoTarea, iconoEstadoTarea, textoEstadoInstancia, textoEstadoTarea } from '../calendario/calendario-util';

// ── Contrato del backend (DeclaracionesService, JSON snake_case) ─────────────

interface GrupoHoja {
  grupo: string;
  /** Solo en formularios por secciones (300): GENERADO, DESCONTABLE, RETENIDO. */
  seccion?: string;
  concepto: string | null;
  nombre: string;
  tipo: string | null;
  cuentas: string[];
  base: number;
  retencion: number;
  /** 300: el impuesto del grupo (el backend repite el valor en `retencion`). */
  impuesto?: number;
  tarifa_efectiva: number | null;
  lineas: number;
  terceros: number;
  sin_base: number;
}

/** Sección de un formulario por secciones (300): lado natural y signo en el saldo. */
interface SeccionDef { codigo: string; nombre: string; cuentas: string[]; lado: 'CREDITO' | 'DEBITO' | string; signo: number }

interface Renglon { renglon: string | number; concepto: string | null; campo: string; valor: number }

interface Controles {
  cuentas_control: string[];
  saldo_inicial: number;
  /** 350 */
  retenciones_del_periodo?: number;
  pagos_y_ajustes: number;
  saldo_final: number;
  pagos: { cuenta: string; cuenta_nombre: string | null; valor: number; lineas: number; seccion?: string }[];
  /** 300 */
  secciones?: SeccionDef[];
  por_seccion?: Record<string, number>;
  movimiento_del_periodo?: number;
}

interface HallazgoDecl { codigo: string; mensaje: string; grupo: string | null; bloquea: boolean }

interface ParamUsado { clave: string; version: number | null; alcance: string | null; estado: string | null; norma: string | null }

/** Lo que comparten la previa y una versión guardada. */
interface Calculo {
  formulario: string;
  anio: number;
  periodo: number;
  desde: string;
  hasta: string;
  hoja: GrupoHoja[];
  renglones: Renglon[] | null;
  controles: Controles;
  hallazgos: HallazgoDecl[];
  total_base: number;
  total_retenciones: number;
  total_a_pagar: number;
  parametros: ParamUsado[];
  /** 300: valor de cada sección, saldo con signo (negativo = a favor) y saldo a favor; los traen la previa y la versión guardada. */
  secciones?: Record<string, number>;
  saldo?: number;
  saldo_a_favor?: number;
  /** Sello del cálculo (la previa lo trae igual al que guarda la versión). */
  hash?: string | null;
}

interface Previa extends Calculo {
  etiqueta: string;
  as_of: string | null;
  obligacion: { id: string; obligacion?: string; etiqueta: string; vencimiento: string | null; estado: string } | null;
  /** Qué falta para declarar: con esto solo hay vista previa marcada y no se guarda versión. */
  bloquea_generar?: string | null;
}

interface VersionDecl { id: string; version: number; estado: string; total_a_pagar: number; creado_por: string | null; creado_en: string | null }
interface TareaCal { id: string; codigo: string; nombre: string; estado: string; vence: string | null; asignado_nombre: string | null }
interface ResultadoPaso { paso: string; estado: string; mensaje?: string | null; nombre?: string | null }
interface ResultadoTarea { estado: 'HECHA' | 'ABIERTA' | 'YA_HECHA' | 'SIN_TAREA' | 'SIN_OBLIGACION' | string; nombre?: string; mensaje?: string; tarea_id?: string }

/** GET /impuestos/declaraciones/{id}/comparacion. */
interface Comparacion {
  comparable: boolean;
  motivo?: string;
  totales?: { concepto: string; actual: number; anterior: number; diferencia: number; variacion_pct: number | null }[];
}

interface Declaracion extends Calculo {
  id: string;
  version: number;
  estado: string;
  /** 300 y 350: qué impide aprobarla o registrarla como presentada (la plantilla pudo retirarse después de guardar). */
  falta_para_declarar?: string | null;
  hash: string | null;
  instance_id: string | null;
  as_of: string | null;
  creado_por: string | null;
  creado_por_ref: string | null;
  creado_en: string | null;
  revisado_por: string | null;
  revisado_por_ref: string | null;
  revisado_en: string | null;
  aprobado_por: string | null;
  aprobado_en: string | null;
  numero_formulario: string | null;
  acuse: string | null;
  presentado_en: string | null;
  presentado_por?: string | null;
  /** Presentaciones registradas por error y revertidas, con su motivo. */
  reversas?: { numero_formulario: string | null; acuse: string | null; motivo: string; revertido_por: string | null; revertido_en: string }[] | null;
  aviso_calendario?: string | null;
  presentado_por_ref?: string | null;
  motivo: string | null;
  etiqueta?: string | null;
  obligacion?: { id: string; obligacion?: string; etiqueta: string; vencimiento: string | null; estado: string } | null;
  sincronizacion?: ResultadoPaso[];
  versiones: VersionDecl[];
  tareas?: TareaCal[];
  puedo_revisar: boolean;
  puedo_aprobar: boolean;
  tarea?: ResultadoTarea;
}

/** Fila de GET /impuestos/declaraciones (historial). */
interface FilaHistorial {
  id: string;
  formulario: string;
  anio: number;
  periodo: number;
  version: number;
  estado: string;
  total_base: number;
  total_retenciones: number;
  total_a_pagar: number;
  hallazgos: number;
  con_renglones: number | boolean;
  creado_por: string | null;
  creado_en: string | null;
  revisado_por: string | null;
  aprobado_por: string | null;
  numero_formulario: string | null;
  presentado_en: string | null;
}

/** Línea del libro que compone un grupo de la hoja. */
interface LineaLibro {
  entry_id: string;
  numero: string | null;
  voucher_type: string | null;
  fecha: string;
  estado_comprobante: string | null;
  account_codigo: string;
  party_id: string | null;
  tercero: string | null;
  tercero_documento: string | null;
  descripcion: string | null;
  documento_ref: string | null;
  base: number | null;
  debito: number;
  credito: number;
  tax_code: string | null;
}

type Tono = 'ok' | 'warn' | 'danger' | 'info' | 'violet' | 'neutro';

const ESTADOS: Record<string, { texto: string; tono: Tono; icono: string }> = {
  BORRADOR: { texto: 'Borrador', tono: 'warn', icono: 'edit_note' },
  REVISADO: { texto: 'Revisado', tono: 'info', icono: 'fact_check' },
  APROBADO: { texto: 'Aprobado', tono: 'violet', icono: 'verified' },
  PRESENTADO: { texto: 'Presentado', tono: 'ok', icono: 'task_alt' },
  ANULADO: { texto: 'Anulado', tono: 'danger', icono: 'block' },
  REEMPLAZADO: { texto: 'Reemplazado', tono: 'neutro', icono: 'history' },
};
const VIGENTES = new Set(['BORRADOR', 'REVISADO', 'APROBADO', 'PRESENTADO']);

type Formulario = '350' | '300';
/** Formularios que se arman desde el libro: nombre y cuántos períodos tiene el año. */
const FORMULARIOS: Record<Formulario, { titulo: string; corto: string; icono: string; periodos: number; texto: string }> = {
  '350': { titulo: 'Formulario 350 · Retención en la fuente', corto: 'Retención en la fuente', icono: 'percent', periodos: 12,
    texto: 'Formulario 350 · retención en la fuente, mensual' },
  '300': { titulo: 'Formulario 300 · IVA', corto: 'IVA', icono: 'receipt_long', periodos: 6,
    texto: 'Formulario 300 · IVA, bimestral' },
};
/** Nombre del período: «Julio 2026» (350) o «Julio–agosto 2026» (300, bimestral). */
function etiquetaPeriodo(f: string, anio: number, periodo: number): string {
  if (f === '300') return `${MESES[(periodo - 1) * 2] ?? '?'}–${(MESES[(periodo - 1) * 2 + 1] ?? '?').toLowerCase()} ${anio}`;
  return `${MESES[periodo - 1] ?? periodo} ${anio}`;
}
const EN_FIRME = new Set(['APROBADO', 'PRESENTADO']);
const LIMITE_LINEAS = 500;

/** Qué hacer con cada hallazgo: a qué parámetro lleva ({f} = el formulario). */
const PARAM_HALLAZGO: Record<string, string> = {
  REDONDEO_PENDIENTE: 'redondeo.declaraciones.multiplo',
  CONCEPTO_FUERA_DE_ALCANCE: 'declaraciones.{f}.alcance',
};

function tonoChip(t: Tono): string {
  switch (t) {
    case 'ok': return 'fin-chip fin-chip--ok';
    case 'warn': return 'fin-chip fin-chip--warn';
    case 'danger': return 'fin-chip fin-chip--danger';
    case 'info': return 'fin-chip fin-chip--info';
    case 'violet': return 'fin-chip fin-chip--violeta';
    default: return 'fin-chip';
  }
}

function mesAnterior(): { anio: number; periodo: number } {
  const h = new Date();
  const m = h.getMonth(); // 0-11: el mes anterior en base 1 es m (o diciembre del año pasado)
  return m === 0 ? { anio: h.getFullYear() - 1, periodo: 12 } : { anio: h.getFullYear(), periodo: m };
}

/** El período que contiene al mes anterior, en la periodicidad del formulario. */
function periodoAnterior(f: Formulario): { anio: number; periodo: number } {
  const m = mesAnterior();
  return f === '300' ? { anio: m.anio, periodo: Math.ceil(m.periodo / 2) } : m;
}

/**
 * Declaraciones · formularios 350 (retención en la fuente, mensual) y 300 (IVA, bimestral, por secciones:
 * generado − descontable − retenido) desde el libro [IMP]: previa del
 * período con la hoja de trabajo por concepto, renglones (cuando el parámetro esté validado),
 * cuadre de las cuentas de control y hallazgos; «Guardar versión» la fija con hash y abre el
 * ciclo Borrador → Revisado → Aprobado → Presentado con segregación de funciones, conectado a
 * las tareas del calendario de esa obligación. Drill-down: concepto → líneas del libro →
 * comprobante (y de ahí al soporte).
 */
@Component({
  selector: 'app-fin-declaraciones',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FinEscrituraDirective, ...TABLA_ESTANDAR, MatIconModule, MatTooltipModule],
  templateUrl: './declaraciones.html',
  styleUrls: ['../../styles/fin-comun.css', './declaraciones.css'],
})
export class Declaraciones {
  private api = inject(FincoreApi);
  private estadoApi = inject(EstadoApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly meses = MESES.slice(0, 12);
  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly hoy = hoyIso();
  readonly textoEstadoInstancia = textoEstadoInstancia;
  readonly chipEstadoInstancia = chipEstadoInstancia;
  readonly chipEstadoTarea = chipEstadoTarea;
  readonly textoEstadoTarea = textoEstadoTarea;
  readonly iconoEstadoTarea = iconoEstadoTarea;
  readonly anios = (() => { const a = new Date().getFullYear(); return [a + 1, a, a - 1, a - 2, a - 3]; })();

  // ── Formulario, período y opciones ─────────────────────────────────────────
  readonly formularios = FORMULARIOS;
  readonly formulario = signal<Formulario>('350');
  readonly es300 = computed(() => this.formulario() === '300');
  readonly infoForm = computed(() => FORMULARIOS[this.formulario()]);
  readonly anio = signal(mesAnterior().anio);
  readonly periodo = signal(mesAnterior().periodo);
  /** Opciones del selector de período: meses (350) o bimestres (300). */
  readonly opcionesPeriodo = computed(() => this.es300()
    ? [1, 2, 3, 4, 5, 6].map(b => `${MESES[(b - 1) * 2]}–${MESES[(b - 1) * 2 + 1].toLowerCase()}`)
    : this.meses);
  readonly unidadPeriodo = computed(() => (this.es300() ? 'Bimestre' : 'Mes'));
  readonly listaFormularios: Formulario[] = ['350', '300'];
  readonly asOf = signal('');
  readonly avanzadas = signal(false);
  readonly pestana = signal<'periodo' | 'historial'>('periodo');

  // ── Datos ──────────────────────────────────────────────────────────────────
  readonly previa = signal<Previa | null>(null);
  readonly cargandoPrevia = signal(true);
  readonly errorPrevia = signal<string | null>(null);
  readonly historial = signal<FilaHistorial[]>([]);
  readonly cargandoHistorial = signal(false);
  private readonly historialCargado = signal(false);
  /** Versión guardada que se muestra (null = la previa). */
  readonly selId = signal<string | null>(null);
  readonly guardada = signal<Declaracion | null>(null);
  readonly descargandoPaquete = signal(false);
  readonly comparacion = signal<Comparacion | null>(null);
  readonly errorComparacion = signal<string | null>(null);
  private peticionComparacion?: Subscription;
  readonly cargandoGuardada = signal(false);
  readonly vista = signal<'previa' | 'guardada'>('previa');
  readonly tareasPrevia = signal<TareaCal[]>([]);
  readonly avisoTarea = signal<ResultadoTarea | null>(null);
  readonly ocupado = signal<string | null>(null);
  /** Resultado de «Sincronizar pasos del calendario», por paso. */
  readonly sincronizacion = signal<ResultadoPaso[] | null>(null);
  readonly usuario = signal<{ ref: string | null; nombre: string | null } | null>(null);

  // ── Drill-down: líneas del libro de un grupo ───────────────────────────────
  readonly drill = signal<{ grupo: string; titulo: string } | null>(null);
  readonly lineas = signal<LineaLibro[]>([]);
  readonly cargandoLineas = signal(false);
  readonly errorLineas = signal<string | null>(null);
  readonly hayMasLineas = signal(false);

  private pedidoPrevia?: Subscription;
  private pedidoGuardada?: Subscription;
  /** Versión pedida por la URL (?v=) o tras una acción: se respeta al cargar el período. */
  private versionPedida: string | null = null;

  readonly etiqueta = computed(() => etiquetaPeriodo(this.formulario(), this.anio(), this.periodo()));
  readonly versionesPeriodo = computed(() => this.historial().filter(h => h.anio === this.anio() && h.periodo === this.periodo())
    .sort((a, b) => b.version - a.version));
  readonly vigente = computed(() => this.versionesPeriodo().find(v => VIGENTES.has(v.estado)) ?? null);
  readonly enFirme = computed(() => this.versionesPeriodo().find(v => EN_FIRME.has(v.estado)) ?? null);

  /** Lo que se pinta: la versión guardada elegida o la previa del libro. */
  readonly mostrado = computed<Calculo | null>(() => (this.vista() === 'guardada' ? this.guardada() : this.previa()));
  readonly esPrevia = computed(() => this.vista() === 'previa');
  readonly soloLectura = computed(() => {
    const g = this.guardada();
    return this.vista() === 'guardada' && !!g && !VIGENTES.has(g.estado);
  });
  /** El libro cambió desde que se guardó la versión que se está mirando. */
  readonly cambioLibro = computed(() => {
    const g = this.guardada(), p = this.previa();
    if (this.vista() !== 'guardada' || !g || !p || !VIGENTES.has(g.estado) || this.asOf()) return null;
    // El sello de la previa es el mismo que guarda la versión: si difiere, el libro (o un parámetro) cambió.
    if (!p.hash || !g.hash || p.hash === g.hash) return null;
    const dif = Math.round((Number(p.total_a_pagar) - Number(g.total_a_pagar)) * 100) / 100;
    return { dif, previa: Number(p.total_a_pagar), previaNeto: Number(p.saldo ?? 0) };
  });

  readonly hallazgos = computed(() => this.mostrado()?.hallazgos ?? []);
  readonly bloquean = computed(() => this.hallazgos().filter(h => h.bloquea).length);
  readonly hojaOrdenada = computed(() => {
    const h = [...(this.mostrado()?.hoja ?? [])];
    return h.sort((a, b) => (a.concepto === null) === (b.concepto === null) ? Number(b.retencion) - Number(a.retencion) : a.concepto === null ? 1 : -1);
  });
  readonly totalesHoja = computed(() => {
    const h = this.mostrado()?.hoja ?? [];
    return { base: sumar(h.map(g => g.base)), retencion: sumar(h.map(g => g.retencion)), lineas: h.reduce((s, g) => s + Number(g.lineas ?? 0), 0) };
  });
  readonly cuadre = computed(() => {
    const c = this.mostrado()?.controles;
    if (!c) return null;
    const calculado = Math.round((Number(c.saldo_inicial) + Number(c.retenciones_del_periodo) - Number(c.pagos_y_ajustes)) * 100) / 100;
    return { ...c, calculado, cuadra: Math.abs(calculado - Number(c.saldo_final)) < 0.005 };
  });
  /** Los renglones son la plantilla DECLARACION del formulario (no un parámetro). */
  readonly claveRenglones = computed(() => `plantilla:DECLARACION:F${this.formulario()}`);
  esPlantilla(clave: string): boolean { return clave.startsWith('plantilla:'); }
  readonly paramRenglones = computed(() => (this.mostrado()?.parametros ?? []).find(p => p.clave === this.claveRenglones()) ?? null);

  // ── 300 · IVA por secciones ────────────────────────────────────────────────
  /** Saldo del período (positivo = a pagar, negativo = a favor), tal como lo traen la previa y la versión guardada. */
  readonly saldo = computed(() => {
    const m = this.mostrado();
    return Number(m?.saldo ?? 0);
  });
  /** Valor de cada sección (generado, descontable, retenido). */
  private readonly porSeccion = computed<Record<string, number>>(() => {
    const m = this.mostrado();
    return (m?.secciones ?? m?.controles?.por_seccion ?? {}) as Record<string, number>;
  });
  /** Hoja agrupada por sección, en el orden del parámetro, con subtotal (una sección sin líneas sale vacía). */
  readonly seccionesHoja = computed(() => {
    const m = this.mostrado();
    if (!m || !this.es300()) return [];
    const defs = m.controles?.secciones ?? [];
    const ps = this.porSeccion();
    return defs.map(sd => {
      const filas = m.hoja.filter(g => g.seccion === sd.codigo)
        .sort((a, b) => (a.concepto === null) === (b.concepto === null) ? Number(b.impuesto ?? b.retencion) - Number(a.impuesto ?? a.retencion) : a.concepto === null ? 1 : -1);
      const subtotal = ps[sd.codigo] ?? sumar(filas.map(f => Number(f.impuesto ?? f.retencion)));
      return { ...sd, filas, subtotal: Number(subtotal), base: sumar(filas.map(f => Number(f.base))), lineas: filas.reduce((s, f) => s + Number(f.lineas ?? 0), 0) };
    });
  });
  /** Liquidación: generado − descontable − retenido = saldo a pagar o a favor. */
  readonly liquidacion = computed(() => {
    const secs = this.seccionesHoja();
    const saldo = this.saldo();
    return {
      lineas: secs.map(s => ({ codigo: s.codigo, nombre: s.nombre, signo: Number(s.signo) >= 0 ? 1 : -1, valor: s.subtotal })),
      saldo, aPagar: Math.max(0, saldo), aFavor: Math.max(0, -saldo),
    };
  });
  /** «IVA generado − IVA descontable − IVA que nos retuvieron». */
  readonly formulaSaldo = computed(() => this.seccionesHoja().map((sd, i) => (i === 0 ? '' : Number(sd.signo) >= 0 ? ' + ' : ' − ') + sd.nombre).join(''));
  readonly generado300 = computed(() => this.liquidacion().lineas.find(l => l.signo > 0) ?? null);
  readonly descuentos300 = computed(() => this.liquidacion().lineas.filter(l => l.signo < 0));
  readonly totalDescuentos300 = computed(() => sumar(this.descuentos300().map(l => l.valor)));
  /**
   * Cuadre de las cuentas de control (2408): saldo inicial + lo que cada sección que vive en ellas mueve (con su signo)
   * − pagos y ajustes = saldo final. El IVA que nos retuvieron (1355) no pasa por la 2408: se descuenta solo en la liquidación.
   */
  readonly cuadre300 = computed(() => {
    const m = this.mostrado();
    const c = m?.controles;
    if (!c || !this.es300()) return null;
    const control = c.cuentas_control ?? [];
    const enControl = (cuentas: string[]) => cuentas.length > 0 && cuentas.every(k => control.some(p => k.startsWith(p)));
    const ps = this.porSeccion();
    const filas = (c.secciones ?? []).map(sd => {
      const pagos = (c.pagos ?? []).filter(p => p.seccion === sd.codigo);
      return { ...sd, dentro: enControl(sd.cuentas), valor: Number(ps[sd.codigo] ?? 0), pagos: sumar(pagos.map(p => Number(p.valor))) };
    });
    let calculado = Number(c.saldo_inicial ?? 0);
    // Un pago al lado contrario de la sección mueve la cuenta al revés que la sección: −signo × valor.
    for (const f of filas) if (f.dentro) calculado += Number(f.signo) * (f.valor - f.pagos);
    calculado = Math.round(calculado * 100) / 100;
    const fuera = filas.filter(f => !f.dentro);
    return { ...c, filas, fuera, calculado, cuadra: Math.abs(calculado - Number(c.saldo_final)) < 0.005 };
  });
  readonly tareas = computed<TareaCal[]>(() => (this.vista() === 'guardada' ? this.guardada()?.tareas ?? [] : this.tareasPrevia()));
  readonly tareaAbierta = computed(() => this.tareas().find(t => t.estado !== 'HECHA') ?? null);
  /** Obligación del calendario: la de la versión guardada (el detalle la trae) o la de la previa. */
  readonly obligacion = computed(() => (this.vista() === 'guardada' ? this.guardada()?.obligacion ?? null : null) ?? this.previa()?.obligacion ?? null);
  /** Pasos del calendario que la versión ya cumplió según su estado pero siguen abiertos (p. ej. esperaban el cierre). */
  readonly pasosDesfasados = computed(() => {
    const g = this.guardada();
    if (this.vista() !== 'guardada' || !g || !VIGENTES.has(g.estado)) return [];
    const cumplidos: Record<string, string[]> = {
      BORRADOR: ['PREPARAR'], REVISADO: ['PREPARAR', 'REVISAR'], APROBADO: ['PREPARAR', 'REVISAR', 'APROBAR'],
      PRESENTADO: ['PREPARAR', 'REVISAR', 'APROBAR', 'PRESENTAR'],
    };
    const pasos = new Set(cumplidos[g.estado] ?? []);
    return (g.tareas ?? []).filter(t => pasos.has(t.codigo) && t.estado !== 'HECHA');
  });

  /** Stepper del ciclo de la versión guardada. */
  readonly pasos = computed(() => {
    const g = this.guardada();
    if (!g || this.vista() !== 'guardada') return [];
    const orden = ['BORRADOR', 'REVISADO', 'APROBADO', 'PRESENTADO'];
    const actual = orden.indexOf(g.estado);
    return [
      { clave: 'BORRADOR', titulo: 'Borrador', quien: g.creado_por, cuando: g.creado_en, extra: `versión ${g.version}` },
      { clave: 'REVISADO', titulo: 'Revisado', quien: g.revisado_por, cuando: g.revisado_en, extra: null },
      { clave: 'APROBADO', titulo: 'Aprobado', quien: g.aprobado_por, cuando: g.aprobado_en, extra: null },
      { clave: 'PRESENTADO', titulo: 'Presentado', quien: g.presentado_por ?? null, cuando: g.presentado_en, extra: g.numero_formulario ? `formulario ${g.numero_formulario}` : null },
    ].map((p, i) => ({ ...p, hecho: actual >= 0 ? i <= actual : !!p.cuando, actual: i === actual }));
  });

  /** Por qué no se puede revisar / aprobar (o null si se puede). */
  readonly motivoNoRevisar = computed(() => {
    const g = this.guardada();
    if (!g || g.estado !== 'BORRADOR' || g.puedo_revisar) return null;
    const yo = this.usuario()?.ref;
    return yo && yo === g.creado_por_ref ? 'Usted preparó esta versión: la revisa otra persona (segregación de funciones)' : 'No puede revisar esta versión';
  });
  readonly motivoNoAprobar = computed(() => {
    const g = this.guardada();
    if (!g || g.estado !== 'REVISADO') return null;
    if (g.hallazgos?.some(h => h.bloquea)) return 'Hay hallazgos que bloquean la aprobación: corrija en el libro y guarde otra versión';
    if (g.falta_para_declarar) return `No se puede aprobar: ${g.falta_para_declarar}`;
    if (g.puedo_aprobar) return null;
    const yo = this.usuario()?.ref;
    if (yo && yo === g.creado_por_ref) return 'Usted preparó esta versión: la aprueba otra persona';
    if (yo && yo === g.revisado_por_ref) return 'Usted la revisó: la aprueba otra persona';
    return 'No puede aprobar esta versión';
  });
  readonly motivoNoPresentar = computed(() => {
    const g = this.guardada();
    return g?.estado === 'APROBADO' && g.falta_para_declarar ? `No se puede registrar como presentada: ${g.falta_para_declarar}` : null;
  });
  /** Qué falta para declarar el período; mientras falte, la previa es solo una vista marcada. */
  readonly soloVistaPrevia = computed(() => this.previa()?.bloquea_generar ?? null);
  readonly motivoNoGuardar = computed(() => {
    const f = this.enFirme();
    if (f) return `La versión ${f.version} está ${ESTADOS[f.estado]?.texto.toLowerCase() ?? f.estado}: anúlela (con motivo) para preparar otra`;
    const falta = this.soloVistaPrevia();
    return falta ? `Solo hay vista previa: ${falta}` : null;
  });

  // ── Tablas ─────────────────────────────────────────────────────────────────
  readonly columnasLineas: ColumnaTabla<LineaLibro>[] = [
    { id: 'fecha', header: 'Fecha', valor: l => l.fecha, formato: l => fechaCorta(l.fecha), ancho: '96px', tarjeta: 'meta' },
    { id: 'numero', header: 'Comprobante', valor: l => l.numero ?? '', tarjeta: 'titulo', interactiva: true, ancho: '140px' },
    { id: 'tercero', header: 'Tercero', valor: l => l.tercero ?? '', tarjeta: 'subtitulo', minAncho: '180px' },
    { id: 'cuenta', header: 'Cuenta', valor: l => l.account_codigo, prioridad: 2, ancho: '84px', tarjeta: 'meta' },
    { id: 'descripcion', header: 'Descripción', valor: l => l.descripcion ?? '', prioridad: 3, tarjeta: 'oculto' },
    { id: 'base', header: 'Base', align: 'right', valor: l => Number(l.base ?? 0), formato: l => (l.base === null ? '—' : cifra(Number(l.base))), tarjeta: 'oculto' },
    { id: 'valor', header: 'Valor', align: 'right', valor: l => Number(l.credito) - Number(l.debito),
      formato: l => (Number(l.debito) > 0 ? `(${cifra(Number(l.debito))})` : cifra(Number(l.credito))), tarjeta: 'cuerpo' },
  ];
  readonly idLinea = (l: LineaLibro) => `${l.entry_id}:${l.account_codigo}:${l.credito}:${l.debito}:${l.party_id ?? ''}`;
  readonly pieLineas = (ls: LineaLibro[]) => ({
    base: cifra(sumar(ls.map(l => Number(l.base ?? 0)))),
    valor: cifra(sumar(ls.map(l => Number(l.credito) - Number(l.debito)))),
  });

  /** Columnas del historial según el formulario (en el 300 el neto es el saldo: negativo = a favor). */
  readonly columnasHistorial = computed<ColumnaTabla<FilaHistorial>[]>(() => {
    const es300 = this.es300();
    return [
      { id: 'periodo', header: 'Período', valor: h => `${h.anio}-${String(h.periodo).padStart(2, '0')}`, formato: h => etiquetaPeriodo(h.formulario, h.anio, h.periodo), tarjeta: 'titulo' },
      { id: 'version', header: 'Versión', align: 'center', valor: h => h.version, ancho: '80px', tarjeta: 'meta' },
      { id: 'estado', header: 'Estado', align: 'center', valor: h => ESTADOS[h.estado]?.texto ?? h.estado, tarjeta: 'badge',
        badge: h => ({ texto: ESTADOS[h.estado]?.texto ?? h.estado, tono: ESTADOS[h.estado]?.tono ?? 'neutro' }) },
      { id: 'base', header: es300 ? 'Base gravada' : 'Base', align: 'right', valor: h => Number(h.total_base), formato: h => cifra(Number(h.total_base)), prioridad: 2, tarjeta: 'oculto' },
      es300
        ? { id: 'retenciones', header: 'Saldo a favor', align: 'right', valor: h => Math.max(0, -Number(h.total_retenciones)),
            formato: h => (Number(h.total_retenciones) < 0 ? cifra(-Number(h.total_retenciones)) : '—'), prioridad: 2, tarjeta: 'oculto' }
        : { id: 'retenciones', header: 'Retenciones', align: 'right', valor: h => Number(h.total_retenciones), formato: h => cifra(Number(h.total_retenciones)), prioridad: 2, tarjeta: 'oculto' },
      { id: 'pagar', header: es300 ? 'Saldo a pagar' : 'Total a pagar', align: 'right', valor: h => Number(h.total_a_pagar), formato: h => cifra(Number(h.total_a_pagar)), tarjeta: 'cuerpo' },
      { id: 'hallazgos', header: 'Hallazgos', align: 'center', valor: h => Number(h.hallazgos ?? 0), prioridad: 3, ancho: '90px', tarjeta: 'oculto' },
      { id: 'preparo', header: 'Preparó', valor: h => h.creado_por ?? '', formato: h => `${h.creado_por ?? '—'}${h.creado_en ? ' · ' + fechaCorta(h.creado_en) : ''}`, prioridad: 3, tarjeta: 'meta' },
      { id: 'presentado', header: 'Presentado', valor: h => h.numero_formulario ?? '', formato: h => (h.numero_formulario ? `N.º ${h.numero_formulario}` : '—'), prioridad: 2, tarjeta: 'meta' },
    ];
  });
  readonly idHistorial = (h: FilaHistorial) => h.id;
  readonly claseHistorial = (h: FilaHistorial) => (h.estado === 'ANULADO' || h.estado === 'REEMPLAZADO' ? 'te-fila--atenuada' : '');

  constructor() {
    // La comparación solo aplica a una versión guardada; se pide al mostrarla.
    effect(() => {
      const g = this.vista() === 'guardada' ? this.guardada() : null;
      untracked(() => {
        this.peticionComparacion?.unsubscribe();
        this.comparacion.set(null);
        this.errorComparacion.set(null);
        if (!g) return;
        this.peticionComparacion = this.api.declaracionComparacion(g.id).subscribe({
          next: c => this.comparacion.set(c as unknown as Comparacion),
          error: e => this.errorComparacion.set(mensajeError(e, 'No se pudo comparar con el período anterior')),
        });
      });
    });
    // ?formulario=&anio=&periodo=(&v=) desde el calendario, el tablero o un enlace compartido; también con la pantalla abierta.
    // Sin formulario en la URL es el 350 (los enlaces viejos del calendario).
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(qp => {
      const f: Formulario = qp.get('formulario') === '300' ? '300' : '350';
      if (f !== this.formulario()) {
        this.formulario.set(f);
        const pa = periodoAnterior(f);
        this.anio.set(pa.anio);
        this.periodo.set(pa.periodo);
      }
      const a = Number(qp.get('anio')), p = Number(qp.get('periodo'));
      if (a >= 2000 && a <= 2100 && p >= 1 && p <= FORMULARIOS[f].periodos && (a !== this.anio() || p !== this.periodo())) {
        // Un enlace a otro período (calendario, historial, «atrás») lo muestra en la pestaña Período.
        this.anio.set(a);
        this.periodo.set(p);
        this.pestana.set('periodo');
      }
      const v = qp.get('v');
      if (v) this.versionPedida = v;
    });

    // Quién soy (para explicar la segregación de funciones).
    this.api.estado().pipe(catchError(() => of(null))).subscribe(e => {
      const u = (e?.['usuario'] ?? null) as { ref?: string; nombre?: string } | null;
      this.usuario.set(u ? { ref: u.ref ?? null, nombre: u.nombre ?? null } : null);
    });

    // Empresa o formulario → historial (todas las versiones de ese formulario); lo mostrado de la otra empresa o formulario se descarta.
    effect(() => {
      const empresa = this.ctx.empresaId();
      this.formulario();
      untracked(() => {
        if (!empresa) return;
        this.periodoCargado = '';
        this.historialCargado.set(false);
        this.historial.set([]);
        this.sincronizacion.set(null);
        this.avisoTarea.set(null);
        this.selId.set(null);
        this.guardada.set(null);
        this.vista.set('previa');
        this.cerrarDrill();
        this.cargarHistorial();
      });
    });

    // Empresa, formulario, período o «como si fuera» → previa del libro.
    effect(() => {
      const empresa = this.ctx.empresaId(), f = this.formulario(), anio = this.anio(), periodo = this.periodo(), asOf = this.asOf();
      untracked(() => { if (empresa) this.cargarPrevia(anio, periodo, asOf, f); });
    });

    // Al cambiar de período (o llegar el historial) se elige la versión a mostrar.
    effect(() => {
      const anio = this.anio(), periodo = this.periodo();
      const versiones = this.versionesPeriodo();
      if (!this.historialCargado()) return;
      untracked(() => this.elegirVersion(anio, periodo, versiones));
    });

    // La URL refleja el período (se comparte y se vuelve con «atrás»).
    effect(() => {
      const formulario = this.formulario(), anio = this.anio(), periodo = this.periodo(), v = this.vista() === 'guardada' ? this.selId() : null;
      untracked(() => void this.router.navigate([], { relativeTo: this.route, queryParams: { formulario, anio, periodo, v }, replaceUrl: true }));
    });
  }

  @HostListener('document:keydown.escape')
  escape(): void {
    if (this.drill() && !this.panel.abierto()) this.drill.set(null);
  }

  // ── Carga ──────────────────────────────────────────────────────────────────
  private periodoCargado = '';

  private elegirVersion(anio: number, periodo: number, versiones: FilaHistorial[]): void {
    const clave = `${this.formulario()}:${anio}-${periodo}`;
    const pedida = this.versionPedida && versiones.find(v => v.id === this.versionPedida);
    if (pedida) {
      this.versionPedida = null;
      this.periodoCargado = clave;
      this.abrirVersion(pedida.id);
      return;
    }
    // Ya elegida para este período: no se cambia sola (tras una acción la lista llega después).
    if (clave === this.periodoCargado) return;
    this.periodoCargado = clave;
    const vig = versiones.find(v => VIGENTES.has(v.estado));
    if (vig) this.abrirVersion(vig.id);
    else { this.selId.set(null); this.guardada.set(null); this.vista.set('previa'); }
  }

  cargarPrevia(anio = this.anio(), periodo = this.periodo(), asOf = this.asOf(), f: Formulario = this.formulario()): void {
    this.pedidoPrevia?.unsubscribe();
    this.cargandoPrevia.set(true);
    this.errorPrevia.set(null);
    // La previa de otro formulario no sirve (otra hoja): se quita mientras llega la nueva.
    if (this.previa() && this.previa()!.formulario !== f) this.previa.set(null);
    this.pedidoPrevia = this.api.declaracionPrevia(anio, periodo, f, asOf || null).subscribe({
      next: p => {
        const previa = p as Previa;
        this.previa.set(previa);
        this.cargandoPrevia.set(false);
        this.tareasPrevia.set([]);
        if (previa.obligacion?.id) {
          this.api.tareas({ instancia: previa.obligacion.id }).pipe(catchError(() => of([]))).subscribe(ts => this.tareasPrevia.set(ts as TareaCal[]));
        }
      },
      error: e => { this.cargandoPrevia.set(false); this.previa.set(null); this.errorPrevia.set(mensajeError(e, 'No se pudo calcular la previa')); },
    });
  }

  private pedidoHistorial?: Subscription;

  cargarHistorial(): void {
    this.pedidoHistorial?.unsubscribe();
    this.cargandoHistorial.set(true);
    this.pedidoHistorial = this.api.declaraciones({ formulario: this.formulario() }).subscribe({
      next: h => { this.historial.set(h as FilaHistorial[]); this.cargandoHistorial.set(false); this.historialCargado.set(true); },
      error: () => { this.historial.set([]); this.cargandoHistorial.set(false); this.historialCargado.set(true); },
    });
  }

  /** Cambia entre 350 y 300 conservando la época: el mes pasa a su bimestre y el bimestre a su último mes. */
  ponerFormulario(f: Formulario): void {
    if (f === this.formulario()) return;
    const p = this.periodo();
    this.formulario.set(f);
    this.periodo.set(f === '300' ? Math.ceil(p / 2) : Math.min(12, p * 2));
    this.asOf.set('');
    this.cerrarDrill();
  }

  abrirVersion(id: string): void {
    if (this.selId() !== id) this.sincronizacion.set(null);
    this.selId.set(id);
    this.vista.set('guardada');
    if (this.guardada()?.id === id) return;
    this.pedidoGuardada?.unsubscribe();
    this.cargandoGuardada.set(true);
    this.pedidoGuardada = this.api.declaracion(id).subscribe({
      next: d => { this.guardada.set(d as Declaracion); this.cargandoGuardada.set(false); },
      error: e => {
        this.cargandoGuardada.set(false);
        void Swal.fire({ icon: 'error', title: 'No se pudo abrir la versión', text: mensajeError(e) });
        this.vista.set('previa');
      },
    });
  }

  verPrevia(): void {
    this.vista.set('previa');
  }

  verGuardada(): void {
    const id = this.selId() ?? this.vigente()?.id;
    if (id) this.abrirVersion(id);
  }

  // ── Período ────────────────────────────────────────────────────────────────
  ponerAnio(v: string): void {
    this.anio.set(Number(v));
    this.cerrarDrill();
    this.avisoTarea.set(null);
  }

  ponerPeriodo(v: string): void {
    this.periodo.set(Number(v));
    this.cerrarDrill();
    this.avisoTarea.set(null);
  }

  mover(delta: number): void {
    const n = this.infoForm().periodos;
    let a = this.anio(), p = this.periodo() + delta;
    if (p < 1) { p = n; a--; }
    if (p > n) { p = 1; a++; }
    this.anio.set(a);
    this.periodo.set(p);
    this.cerrarDrill();
    this.avisoTarea.set(null);
  }

  irAPeriodo(anio: number, periodo: number, id?: string): void {
    const mismo = anio === this.anio() && periodo === this.periodo();
    this.pestana.set('periodo');
    this.cerrarDrill();
    this.avisoTarea.set(null);
    if (mismo) {
      if (id) this.abrirVersion(id);
      return;
    }
    this.versionPedida = id ?? null;
    this.anio.set(anio);
    this.periodo.set(periodo);
  }

  ponerAsOf(v: string): void {
    this.asOf.set(v);
    this.vista.set('previa');
  }

  // ── Acciones del ciclo ─────────────────────────────────────────────────────
  private despues(d: Declaracion, exito: string): void {
    this.guardada.set(d);
    this.selId.set(d.id);
    this.vista.set('guardada');
    this.avisoTarea.set(d.tarea ?? null);
    this.cargarHistorial();
    this.ctx.avisarCambios();
    void Swal.fire({ icon: 'success', title: exito, timer: 1500, showConfirmButton: false });
  }

  private async ejecutar(nombre: string, accion: () => Promise<Declaracion>, exito: string): Promise<Declaracion | null> {
    if (this.ocupado()) return null;
    this.ocupado.set(nombre);
    try {
      const d = await accion();
      this.despues(d, exito);
      return d;
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo', text: mensajeError(e) });
      return null;
    } finally {
      this.ocupado.set(null);
    }
  }

  async guardarVersion(): Promise<Declaracion | null> {
    if (this.motivoNoGuardar()) return null;
    const p = this.previa();
    const vig = this.vigente();
    const r = await Swal.fire({
      icon: 'question', titleText: `Guardar versión · ${this.formulario()} · ${this.etiqueta()}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.5">
        <div>${this.es300() ? this.textoSaldoHtml(Number(p?.saldo ?? 0)) : `<b>Total a pagar:</b> ${escapar(pesos(Number(p?.total_a_pagar ?? 0)))}`} · ${p?.hoja.length ?? 0} concepto(s)</div>
        <p style="margin:8px 0 0">Se fija la hoja de trabajo, los controles y los parámetros usados, con su hash. ${vig
          ? `Reemplaza a la versión ${vig.version} (${escapar(ESTADOS[vig.estado]?.texto.toLowerCase() ?? vig.estado)}) si el cálculo cambió.` : ''}</p>
        ${this.asOf() ? `<p style="margin:8px 0 0">Calculada como si fuera el <b>${escapar(fechaCorta(this.asOf()))}</b>.</p>` : ''}
        <p style="margin:8px 0 0;font-size:12.5px;opacity:.8">Quien la guarda no puede revisarla ni aprobarla.</p></div>`,
      showCancelButton: true, confirmButtonText: 'Guardar versión', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return null;
    return this.ejecutar('generar', async () =>
      (await firstValueFrom(this.api.declaracionGenerar(this.anio(), this.periodo(), this.formulario(), this.asOf() || null))) as Declaracion, 'Versión guardada');
  }

  async revisar(): Promise<void> {
    const g = this.guardada();
    if (!g) return;
    const r = await Swal.fire({
      icon: 'question', titleText: `Marcar como revisada la versión ${g.version}`,
      text: 'Confirma que revisó la hoja de trabajo, el cuadre de las cuentas de control y los hallazgos.',
      showCancelButton: true, confirmButtonText: 'Revisada', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    await this.ejecutar('revisar', async () => (await firstValueFrom(this.api.declaracionRevisar(g.id))) as Declaracion, 'Versión revisada');
  }

  async aprobar(): Promise<void> {
    const g = this.guardada();
    if (!g) return;
    const r = await Swal.fire({
      icon: 'warning', titleText: `Aprobar la versión ${g.version}`,
      html: `<p style="font-size:14px;margin:0">${this.es300() ? this.textoSaldoHtml(Number(g.saldo ?? 0)) : `Total a pagar <b>${escapar(pesos(Number(g.total_a_pagar)))}</b>`}. Una versión aprobada queda en firme: para cambiarla hay que anularla con motivo.</p>`,
      showCancelButton: true, confirmButtonText: 'Aprobar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    await this.ejecutar('aprobar', async () => (await firstValueFrom(this.api.declaracionAprobar(g.id))) as Declaracion, 'Versión aprobada');
  }

  async presentar(): Promise<void> {
    const g = this.guardada();
    if (!g) return;
    const r = await Swal.fire({
      icon: 'question', titleText: 'Registrar la presentación',
      html: `<p style="font-size:13.5px;margin:0 0 10px;text-align:left">Después de presentar el formulario en el portal de la DIAN, registre aquí su número y el acuse.
          Completa el paso «Presentar» del calendario con esa evidencia.</p>
        <label for="dc-num" style="display:block;text-align:left;font-weight:700;font-size:12px;margin:0 0 4px">Número del formulario (obligatorio)</label>
        <input id="dc-num" class="swal2-input" style="margin:0 0 10px;width:100%;box-sizing:border-box" placeholder="${this.formulario()}2600012345" autocomplete="off">
        <label for="dc-acuse" style="display:block;text-align:left;font-weight:700;font-size:12px;margin:0 0 4px">Acuse de recibo (opcional)</label>
        <input id="dc-acuse" class="swal2-input" style="margin:0;width:100%;box-sizing:border-box" placeholder="Número o referencia del acuse" autocomplete="off">`,
      focusConfirm: false, showCancelButton: true, confirmButtonText: 'Registrar', cancelButtonText: 'Cancelar',
      didOpen: () => (Swal.getPopup()?.querySelector('#dc-num') as HTMLInputElement | null)?.focus(),
      preConfirm: () => {
        const pop = Swal.getPopup();
        const numero = (pop?.querySelector('#dc-num') as HTMLInputElement | null)?.value.trim() ?? '';
        const acuse = (pop?.querySelector('#dc-acuse') as HTMLInputElement | null)?.value.trim() ?? '';
        if (!numero) { Swal.showValidationMessage('Escriba el número del formulario presentado'); return false; }
        return { numero, acuse };
      },
    });
    if (!r.isConfirmed || !r.value) return;
    const v = r.value as { numero: string; acuse: string };
    await this.ejecutar('presentar', async () =>
      (await firstValueFrom(this.api.declaracionPresentar(g.id, v.numero, v.acuse || null))) as Declaracion, 'Presentación registrada');
  }

  async anular(): Promise<void> {
    const g = this.guardada();
    if (!g) return;
    const r = await Swal.fire({
      icon: 'warning', titleText: `Anular la versión ${g.version}`,
      html: `<p style="font-size:13.5px;margin:0">Queda en el historial como anulada, con su motivo. ${EN_FIRME.has(g.estado)
        ? 'Después podrá guardar una versión nueva del período (por ejemplo, para una corrección).' : ''}</p>`,
      input: 'textarea', inputLabel: 'Motivo (obligatorio, queda en la auditoría)', inputPlaceholder: 'Ej.: faltaba causar una factura de compra con retención',
      inputValidator: v => (!v?.trim() ? 'Indique el motivo' : null),
      showCancelButton: true, confirmButtonText: 'Anular', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    await this.ejecutar('anular', async () => (await firstValueFrom(this.api.declaracionAnular(g.id, (r.value as string).trim()))) as Declaracion, 'Versión anulada');
  }

  async revertirPresentacion(): Promise<void> {
    const g = this.guardada();
    if (!g) return;
    const r = await Swal.fire({
      icon: 'warning', titleText: `Revertir la presentación de la versión ${g.version}`,
      html: `<p style="font-size:13.5px;margin:0">Úselo si la presentación se registró por error (número o versión equivocados). La versión vuelve a aprobada
        y lo registrado queda en su historial. Lo hace una persona distinta de quien la registró.</p>`,
      input: 'textarea', inputLabel: 'Motivo (obligatorio, queda en la auditoría)', inputPlaceholder: 'Ej.: se escribió el número de otro formulario',
      inputValidator: v => (!v?.trim() ? 'Indique el motivo' : null),
      showCancelButton: true, confirmButtonText: 'Revertir', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    const d = await this.ejecutar('revertir', async () => (await firstValueFrom(this.estadoApi.revertirPresentacion(g.id, (r.value as string).trim()))) as Declaracion,
      'Presentación revertida');
    if (d?.aviso_calendario) void Swal.fire({ icon: 'info', titleText: 'Revise el calendario', text: d.aviso_calendario });
  }

  readonly pasosDesfasadosTexto = computed(() => this.pasosDesfasados().map(t => this.nombrePaso(t.codigo)).join(', '));

  async sincronizarTareas(): Promise<void> {
    const g = this.guardada();
    if (!g || this.ocupado()) return;
    this.ocupado.set('sincronizar');
    this.sincronizacion.set(null);
    try {
      const d = (await firstValueFrom(this.api.declaracionSincronizarTareas(g.id))) as Declaracion;
      this.guardada.set(d);
      this.sincronizacion.set(d.sincronizacion ?? []);
      this.ctx.avisarCambios();
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo sincronizar', text: mensajeError(e) });
    } finally {
      this.ocupado.set(null);
    }
  }

  nombrePaso(codigo: string): string {
    return ({ PREPARAR: 'Preparar', REVISAR: 'Revisar', APROBAR: 'Aprobar', PRESENTAR: 'Presentar', PAGAR: 'Pagar', ARCHIVAR: 'Archivar' } as Record<string, string>)[codigo] ?? codigo;
  }

  iconoPaso(estado: string): string {
    return estado === 'HECHA' ? 'task_alt' : estado === 'YA_HECHA' ? 'done_all' : estado === 'ABIERTA' ? 'lock_clock' : 'info';
  }

  descargarPaquete(): void {
    const g = this.guardada();
    if (!g || this.descargandoPaquete()) return;
    this.descargandoPaquete.set(true);
    this.api.declaracionPaquete(g.id).subscribe({
      next: r => {
        this.descargandoPaquete.set(false);
        if (!r.body) return;
        // Content-Disposition no siempre es legible (CORS): el nombre de respaldo marca igual la vista previa.
        const delServidor = /filename="?([^";]+)"?/i.exec(r.headers.get('Content-Disposition') ?? '')?.[1];
        const previa = ['ANULADO', 'REEMPLAZADO'].includes(String(g.estado)) ? 'SIN-VALIDEZ-' : g.falta_para_declarar ? 'VISTA-PREVIA-' : '';
        const url = URL.createObjectURL(r.body);
        const a = document.createElement('a');
        a.href = url;
        a.download = delServidor ?? `${previa}paquete-${g.formulario ?? this.formulario()}-${g.anio}-${g.periodo}-v${g.version}.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: e => {
        this.descargandoPaquete.set(false);
        void Swal.fire({ icon: 'error', title: 'No se pudo descargar el paquete', text: mensajeError(e) });
      },
    });
  }

  conceptoComparacion(c: string): string {
    // En el 300, total_retenciones guarda el saldo con signo (a pagar o a favor), no retenciones.
    return ({ total_base: 'Base', total_retenciones: this.es300() ? 'Saldo (a pagar / a favor)' : 'Retenciones', total_a_pagar: 'Total a pagar' } as Record<string, string>)[c] ?? c;
  }

  descargarCsv(): void {
    const g = this.guardada();
    if (!g) return;
    this.api.declaracionHojaCsv(g.id).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `hoja-${g.formulario ?? this.formulario()}-${g.anio}-${String(g.periodo).padStart(2, '0')}-v${g.version}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: e => void Swal.fire({ icon: 'error', title: 'No se pudo descargar la hoja', text: mensajeError(e) }),
    });
  }

  // ── Drill-down ─────────────────────────────────────────────────────────────
  abrirGrupo(grupo: string, titulo: string): void {
    this.drill.set({ grupo, titulo });
    this.lineas.set([]);
    this.errorLineas.set(null);
    this.hayMasLineas.set(false);
    if (this.esPrevia()) return;
    this.cargarLineas(0);
  }

  cargarLineas(offset: number): void {
    const g = this.guardada(), d = this.drill();
    if (!g || !d) return;
    this.cargandoLineas.set(true);
    this.api.declaracionLineas(g.id, d.grupo, LIMITE_LINEAS, offset).subscribe({
      next: ls => {
        const filas = ls as LineaLibro[];
        this.lineas.update(prev => (offset ? [...prev, ...filas] : filas));
        this.hayMasLineas.set(filas.length === LIMITE_LINEAS);
        this.cargandoLineas.set(false);
      },
      error: e => { this.cargandoLineas.set(false); this.errorLineas.set(mensajeError(e, 'No se pudieron traer las líneas')); },
    });
  }

  cerrarDrill(): void {
    this.drill.set(null);
  }

  /** Desde la previa: guarda la versión y abre las líneas del grupo en ella. */
  async guardarYVer(): Promise<void> {
    const d = this.drill();
    const g = await this.guardarVersion();
    if (g && d) this.abrirGrupo(d.grupo, d.titulo);
  }

  verEnVigente(): void {
    const v = this.vigente(), d = this.drill();
    if (!v || !d) return;
    this.abrirVersion(v.id);
    // Espera a que llegue la versión para pedir sus líneas.
    const intento = (n: number) => {
      if (this.guardada()?.id === v.id) this.abrirGrupo(d.grupo, d.titulo);
      else if (n < 30) setTimeout(() => intento(n + 1), 100);
    };
    intento(0);
  }

  comprobante(l: LineaLibro): void {
    this.panel.abrir({ tipo: 'comprobante', id: l.entry_id, titulo: l.numero ?? 'Comprobante' });
  }

  abrirComprobantePagina(l: LineaLibro): void {
    void this.router.navigate(['/dashboard/contabilidad/comprobantes', l.entry_id]);
  }

  tercero(id: string | null): void {
    if (id) this.panel.abrir({ tipo: 'tercero', id });
  }

  cuenta(codigo: string): void {
    this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  parametro(clave: string): void {
    this.panel.abrir({ tipo: 'parametro', clave });
  }

  /** Parámetros con la versión nueva de la clave abierta en su editor guiado (&nueva=1). */
  irParametros(clave: string): void {
    void this.router.navigate(['/dashboard/contabilidad/parametros'], { queryParams: { clave, nueva: 1 } });
  }

  irTarea(t: TareaCal | null): void {
    void this.router.navigate(['/dashboard/contabilidad/calendario'], t ? { queryParams: { tarea: t.id } } : {});
  }

  irTareaResultado(): void {
    const id = this.avisoTarea()?.tarea_id;
    void this.router.navigate(['/dashboard/contabilidad/calendario'], id ? { queryParams: { tarea: id } } : {});
  }

  // ── Hallazgos ──────────────────────────────────────────────────────────────
  paramDe(h: HallazgoDecl): string | null {
    return PARAM_HALLAZGO[h.codigo]?.replace('{f}', this.formulario()) ?? null;
  }

  nombreGrupo(grupo: string | null): string {
    if (!grupo) return '';
    if (grupo === 'TOTAL') return 'Total';
    const g = this.mostrado()?.hoja.find(x => x.grupo === grupo);
    if (g) return this.es300() && g.seccion ? this.tituloGrupo(this.nombreSeccion(g.seccion), g.nombre) : g.nombre;
    const m = /^(?:(\w+):)?CUENTA:(.+)$/.exec(grupo);
    return m ? `${m[1] ? this.nombreSeccion(m[1]) + ' · ' : ''}Cuenta ${m[2]}` : grupo;
  }

  /** «Sección · concepto», sin repetir la sección cuando el nombre del concepto ya empieza por ella («IVA descontable · tarifa general»). */
  tituloGrupo(seccion: string, nombre: string): string {
    return nombre.toLowerCase().startsWith(seccion.toLowerCase()) ? nombre : `${seccion} · ${nombre}`;
  }

  nombreSeccion(codigo: string): string {
    return this.mostrado()?.controles?.secciones?.find(s => s.codigo === codigo)?.nombre ?? codigo;
  }

  /** «Saldo a pagar $ X» o «Saldo a favor $ X» (HTML para los diálogos). */
  private textoSaldoHtml(saldo: number): string {
    return saldo < 0 ? `<b>Saldo a favor:</b> ${escapar(pesos(-saldo))}` : `<b>Saldo a pagar:</b> ${escapar(pesos(saldo))}`;
  }

  iconoHallazgo(h: HallazgoDecl): string {
    if (h.bloquea) return 'block';
    if (h.codigo === 'SALDO_A_FAVOR') return 'savings';
    if (['SIN_CONCEPTO', 'SIN_BASE', 'SALDO_ANTERIOR', 'NEGATIVO'].includes(h.codigo)) return 'warning';
    return 'info';
  }

  claseHallazgo(h: HallazgoDecl): string {
    if (h.bloquea) return 'dc-hallazgo dc-hallazgo--error';
    if (h.codigo === 'SALDO_A_FAVOR') return 'dc-hallazgo dc-hallazgo--ok';
    if (['SIN_CONCEPTO', 'SIN_BASE', 'SALDO_ANTERIOR', 'NEGATIVO'].includes(h.codigo)) return 'dc-hallazgo dc-hallazgo--warn';
    return 'dc-hallazgo dc-hallazgo--info';
  }

  // ── Presentación ───────────────────────────────────────────────────────────
  /** Monto de una fila del historial: total a pagar (350) o saldo a pagar / a favor (300; la lista no trae `saldo`: su total_retenciones es el saldo con signo). */
  montoVersion(v: { total_a_pagar: number; total_retenciones?: number }): string {
    if (!this.es300()) return pesos(Number(v.total_a_pagar));
    const neto = Number(v.total_retenciones ?? v.total_a_pagar);
    return neto < 0 ? `${pesos(-neto)} a favor` : `${pesos(neto)} a pagar`;
  }

  estado(e: string | null | undefined) {
    return ESTADOS[e ?? ''] ?? { texto: e ?? '—', tono: 'neutro' as Tono, icono: 'help' };
  }

  chipEstado(e: string | null | undefined): string {
    return tonoChip(this.estado(e).tono);
  }

  tarifa(t: number | null): string {
    return t === null || t === undefined ? '—' : `${String(Math.round(Number(t) * 100) / 100).replace('.', ',')} %`;
  }

  campoRenglon(c: string): string {
    return ({ BASE: 'Base', RETENCION: 'Retención', IMPUESTO: 'Impuesto', TOTAL_RETENCIONES: 'Total retenciones', TOTAL_A_PAGAR: 'Total a pagar',
      SALDO_A_PAGAR: 'Saldo a pagar', SALDO_A_FAVOR: 'Saldo a favor' } as Record<string, string>)[c] ?? c;
  }

  textoTarea(r: ResultadoTarea): string {
    switch (r.estado) {
      case 'HECHA': return `Paso del calendario completado: «${r.nombre ?? ''}».`;
      case 'YA_HECHA': return `El paso «${r.nombre ?? ''}» del calendario ya estaba hecho.`;
      case 'ABIERTA': return `El paso «${r.nombre ?? ''}» del calendario sigue abierto: ${r.mensaje ?? ''}`;
      default: return r.mensaje ?? 'Sin paso del calendario asociado.';
    }
  }

  tonoTarea(r: ResultadoTarea): string {
    return r.estado === 'HECHA' ? 'fin-aviso fin-aviso--ok' : r.estado === 'ABIERTA' ? 'fin-aviso fin-aviso--warn' : 'fin-aviso fin-aviso--info';
  }
}
