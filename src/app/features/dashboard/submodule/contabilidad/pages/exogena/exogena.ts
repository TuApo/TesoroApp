import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';
import { FinEscrituraDirective } from '../../components/escritura/fin-escritura.directive';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { EstadoApi, UltimaPeticion, descargarComo } from '../../core/estado-api.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { PlantillasApi } from '../../core/plantillas-api.service';
import { cifra, fechaCorta, fechaHora, nitCompleto, pesos, sumar } from '../../core/formato';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (ExogenaService, JSON snake_case) ───────────────────

interface VersionCorta { id: string; version: number; estado: string; filas: number; total: number; creado_en: string | null }

/** GET /impuestos/exogena/formatos?anio= */
interface FormatoAnio {
  formato: string;
  clave: string;
  nombre: string;
  definido: boolean;
  estado: string | null;
  norma: string | null;
  version_formato: string | null;
  ultima: VersionCorta | null;
}

interface Columna { codigo: string; nombre: string }

interface TerceroFila {
  party_id: string | null;
  tipo_documento: string | null;
  numero: string | null;
  dv: string | null;
  nombre: string | null;
  razon_social?: string | null;
  primer_apellido?: string | null;
  segundo_apellido?: string | null;
  primer_nombre?: string | null;
  otros_nombres?: string | null;
  direccion?: string | null;
  departamento?: string | null;
  municipio?: string | null;
  pais?: string | null;
}

interface FilaExo {
  concepto: string;
  concepto_nombre: string | null;
  cuantia_menor: boolean;
  terceros_agrupados?: number | null;
  tercero: TerceroFila | null;
  valores: Record<string, number>;
}

interface Hallazgo { codigo: string; mensaje: string; concepto: string | null; party_id: string | null; nivel?: string | null }

interface ParamUsado { clave: string; version: number | null; estado: string | null; norma: string | null }

interface Previa {
  formato: string;
  anio: number;
  version_formato: string | null;
  medida: 'MOVIMIENTO' | 'SALDO' | string;
  columnas: Columna[];
  filas: FilaExo[];
  resumen: { concepto: string; nombre: string | null; filas: number; totales: Record<string, number | undefined> }[];
  terceros: number;
  total: number;
  hallazgos: Hallazgo[];
  parametros: ParamUsado[];
  /** Estado de la plantilla XML_ELECTRONICO del formato para el año gravable. */
  plantilla_xml?: { codigo: string; usable: boolean; estado: string | null; motivo: string | null; version: number | null; alcance: string | null };
  /** Sello del cálculo (igual al que guarda la versión). */
  hash?: string | null;
}

/** GET /impuestos/exogena?anio= */
interface VersionExo {
  id: string;
  formato: string;
  anio: number;
  version: number;
  version_formato: string | null;
  estado: 'BORRADOR' | 'PRESENTADO' | 'REEMPLAZADO' | string;
  filas: number;
  terceros: number;
  total: number;
  hallazgos: number;
  creado_por: string | null;
  creado_en: string | null;
  numero_envio: string | null;
  presentado_en: string | null;
}

/** GET /impuestos/exogena/{id}: la versión con lo que se guardó (columnas, medida y resumen desde V23). */
interface VersionDetalle extends VersionExo {
  hash: string | null;
  detalle: FilaExo[] | null;
  columnas?: Columna[] | null;
  medida?: string | null;
  resumen?: Previa['resumen'] | null;
  parametros: ParamUsado[] | null;
  presentado_por?: string | null;
}

/** Fila de la tabla con su clave y si tiene hallazgos. */
interface FilaVista extends FilaExo { _id: string; _hallazgos: Hallazgo[] }

const HALLAZGOS: Record<string, { titulo: string; icono: string; ayuda: string }> = {
  SIN_TERCERO: { titulo: 'Movimientos sin tercero', icono: 'person_off', ayuda: 'Asigne el tercero en el comprobante: sin él la fila no se puede reportar.' },
  NEGATIVO: { titulo: 'Valores negativos', icono: 'trending_down', ayuda: 'Revise reversiones o notas: el formato no admite valores negativos.' },
  DV: { titulo: 'Dígito de verificación', icono: 'pin', ayuda: 'Corrija el DV en la ficha del tercero.' },
  DIRECCION: { titulo: 'Dirección', icono: 'home_pin', ayuda: 'Complete la dirección en la ficha del tercero.' },
  MUNICIPIO: { titulo: 'Municipio', icono: 'location_city', ayuda: 'Asigne el municipio (código DANE) en la ficha del tercero.' },
  NOMBRES: { titulo: 'Nombres y apellidos', icono: 'badge', ayuda: 'Las personas naturales se reportan con apellidos y nombres separados.' },
  TIPO_DOCUMENTO: { titulo: 'Tipo de documento', icono: 'badge', ayuda: 'Corrija el tipo de documento en la ficha del tercero.' },
  NUMERO: { titulo: 'Número de documento', icono: 'pin', ayuda: 'Corrija el número en la ficha del tercero: solo dígitos para NIT y cédula.' },
  RAZON_SOCIAL: { titulo: 'Razón social', icono: 'badge', ayuda: 'Complete la razón social en la ficha del tercero.' },
  PAIS: { titulo: 'País', icono: 'public', ayuda: 'Indique el país en la ficha del tercero.' },
  CONCEPTO_NO_ADMITIDO: { titulo: 'Concepto fuera del catálogo', icono: 'block', ayuda: 'El formato no admite ese concepto este año: revise la homologación.' },
  CUANTIA_MENOR_INCOMPLETA: { titulo: 'Regla de cuantías menores incompleta', icono: 'rule', ayuda: 'Complete alcance, tercero genérico y columnas que obligan a identificar: mientras tanto no se agrupa.' },
  UVT_PENDIENTE: { titulo: 'UVT del año pendiente', icono: 'event_busy', ayuda: 'Sin UVT vigente no se agrupan cuantías menores.' },
  XML_PLANTILLA: { titulo: 'Plantilla XML no lista', icono: 'data_object', ayuda: 'Hay hoja de trabajo; el XML espera la plantilla del formato.' },
  SIN_CUANTIA_MENOR: { titulo: 'Cuantía menor sin definir', icono: 'rule', ayuda: 'La definición no trae el umbral ni el tercero genérico de cuantías menores.' },
  CUANTIA_MENOR_UMBRAL: { titulo: 'Umbral de cuantías menores distinto al de la norma', icono: 'gavel', ayuda: 'La definición debe usar el umbral en UVT del paquete normativo. Con la norma vigente, impide el XML.' },
  CUANTIA_MENOR_TERCERO: { titulo: 'Tercero genérico distinto al de la norma', icono: 'gavel', ayuda: 'Tipo, número y nombre del tercero de cuantías menores deben ser los de la norma.' },
  CUANTIA_MENOR_SIN_NORMA: { titulo: 'Cuantías menores sin umbral en la norma', icono: 'help', ayuda: 'El paquete normativo no trae umbral para este formato: confirme que se pueden agrupar.' },
  TDOC43_FUERA_DE_RANGO: { titulo: 'Exterior sin identificación fuera de rango', icono: 'public_off', ayuda: 'El tipo 43 sin identificación usa los números que reserva la norma (444444001–444449999).' },
  VERSION_FORMATO: { titulo: 'Versión del formato distinta a la de la norma', icono: 'gavel', ayuda: 'La definición dice otra versión del formato para el año gravable.' },
};
const ESTADOS_VERSION: Record<string, { texto: string; tono: 'ok' | 'warn' | 'neutro' }> = {
  BORRADOR: { texto: 'Borrador', tono: 'warn' },
  PRESENTADO: { texto: 'Presentado', tono: 'ok' },
  REEMPLAZADO: { texto: 'Reemplazado', tono: 'neutro' },
  ANULADO: { texto: 'Descartado', tono: 'neutro' },
};
const TIPOS_DOC: Record<string, string> = { '13': 'CC', '31': 'NIT', '22': 'CE', '41': 'PA', '12': 'TI' };
/** Esqueleto de la definición que se carga en el parámetro exogena.<formato>.definicion (sin valores normativos). */
const ESTRUCTURA = `{
  "version": "<versión del formato según la DIAN>",
  "medida": "MOVIMIENTO | SALDO",
  "columnas": [
    { "codigo": "<col>", "nombre": "<nombre de la columna>" }
  ],
  "conceptos": [
    {
      "codigo": "<código de concepto DIAN>",
      "nombre": "<nombre del concepto>",
      "columnas": {
        "<col>": { "cuentas": ["<prefijo PUC>", "..."], "lado": "DEBITO | CREDITO", "solo_lado": true }
      }
    }
  ],
  "llave": ["cpt", "tdoc", "nid"],
  "cuantia_menor": { "umbral_uvt": 0, "alcance": "CONCEPTO | BENEFICIARIO", "identificar_si": ["<col>"], "sin_tercero": false, "tipo_documento": "<tipo>", "numero": "<número genérico>", "nombre": "<nombre>" }
}`;

/** Resumen por concepto armado con las filas (versiones guardadas antes de V23). */
function resumenDe(filas: FilaExo[], columnas: Columna[]): Previa['resumen'] {
  const m = new Map<string, Previa['resumen'][number]>();
  for (const f of filas) {
    const r = m.get(f.concepto) ?? { concepto: f.concepto, nombre: f.concepto_nombre, filas: 0, totales: {} };
    r.filas++;
    for (const c of columnas) r.totales[c.codigo] = Number(r.totales[c.codigo] ?? 0) + Number(f.valores?.[c.codigo] ?? 0);
    m.set(f.concepto, r);
  }
  return [...m.values()];
}

/**
 * Información exógena [IMP-05]: por año gravable, los formatos (1001, 1007, 1008, 1009…) armados desde el libro con
 * la especificación de la DIAN cargada como parámetro (exogena.<formato>.definicion). Previa con resumen por concepto,
 * filas por tercero, hallazgos para corregir antes de enviar y el XML; versiones selladas y registro del envío.
 * Si la especificación está pendiente, la pantalla explica qué falta y cómo se carga.
 */
@Component({
  selector: 'app-fin-exogena',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FinEscrituraDirective, ...TABLA_ESTANDAR, MatIconModule, MatTooltipModule],
  templateUrl: './exogena.html',
  styleUrls: ['../../styles/fin-comun.css', './exogena.css'],
})
export class Exogena {
  private api = inject(FincoreApi);
  private estado = inject(EstadoApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);
  private plantillasApi = inject(PlantillasApi);
  /** Rol de solo lectura en la empresa (CONSULTA, REVISOR_FISCAL): el servidor rechaza la vista previa con datos (es un POST que no es «/previa»). */
  readonly soloLecturaEmpresa = signal(false);
  private pedidoSesion?: Subscription;
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly hallazgosInfo = HALLAZGOS;
  readonly estructura = ESTRUCTURA;
  readonly anios = (() => { const a = new Date().getFullYear(); return [a, a - 1, a - 2, a - 3]; })();

  readonly anio = signal(new Date().getFullYear() - 1);
  /** Formato abierto (null = la lista de formatos del año). */
  readonly formato = signal<string | null>(null);

  // ── Formatos del año ──────────────────────────────────────────────────────
  readonly formatos = signal<FormatoAnio[]>([]);
  /** ¿Obligada a reportar el año? Lo que se ve en el libro contra el art. 1.3.1.1. */
  readonly obligacion = signal<Record<string, any> | null>(null);
  readonly cargandoFormatos = signal(true);
  readonly errorFormatos = signal<string | null>(null);
  readonly versiones = signal<VersionExo[]>([]);

  // ── Formato abierto ───────────────────────────────────────────────────────
  readonly previa = signal<Previa | null>(null);
  readonly cargandoPrevia = signal(false);
  readonly errorPrevia = signal<{ codigo: string | null; mensaje: string } | null>(null);
  readonly filtroConcepto = signal('');
  readonly soloHallazgos = signal(false);
  readonly archivos = signal<Record<string, any>[]>([]);
  readonly numEnvio = signal('');
  private turnoArchivos = new UltimaPeticion();
  readonly ocupado = signal<string | null>(null);
  private pedidoPrevia?: Subscription;
  private pedidoFormatos?: Subscription;

  // ── Versión guardada abierta (solo lectura) ───────────────────────────────
  readonly vista = signal<'previa' | 'version'>('previa');
  readonly version = signal<VersionDetalle | null>(null);
  readonly cargandoVersion = signal(false);
  /** Hallazgos guardados con la versión (la API los trae como `hallazgos`, pisando el conteo de la lista). */
  private readonly hallazgosVersion = signal<Hallazgo[]>([]);
  private versionPedida: string | null = null;
  private pedidoVersion?: Subscription;

  /**
   * Lo que se pinta: la previa del libro o la versión guardada. Las versiones anteriores a V23 no traen columnas,
   * medida ni resumen: se toman las columnas de la definición vigente y el resumen se arma con sus filas.
   */
  readonly mostrado = computed<Previa | null>(() => {
    const p = this.previa();
    if (this.vista() !== 'version') return p;
    const v = this.version();
    if (!v) return null;
    const filas = (v.detalle ?? []) as FilaExo[];
    const columnas = (v.columnas ?? p?.columnas ?? []) as Columna[];
    return {
      formato: v.formato, anio: v.anio, version_formato: v.version_formato, medida: v.medida ?? p?.medida ?? 'MOVIMIENTO', columnas, filas,
      resumen: v.resumen ?? resumenDe(filas, columnas), terceros: Number(v.terceros ?? 0), total: Number(v.total ?? 0),
      hallazgos: this.hallazgosVersion(), parametros: v.parametros ?? [],
    };
  });
  readonly soloLectura = computed(() => this.vista() === 'version' && !!this.version());
  /** La versión antigua no guardó su estructura: se muestra con la de la definición vigente. */
  readonly sinMeta = computed(() => this.soloLectura() && !this.version()!.columnas);
  /** «El libro cambió»: el sello de la previa difiere del que guardó la versión. */
  readonly cambioLibro = computed(() => {
    const v = this.version(), p = this.previa();
    if (!this.soloLectura() || !v || !p || !p.hash || !v.hash || p.hash === v.hash) return null;
    return { filas: p.filas.length, total: Number(p.total) };
  });

  readonly info = computed(() => this.formatos().find(f => f.formato === this.formato()) ?? null);
  readonly pendiente = computed(() => this.errorPrevia()?.codigo === 'DEFINICION_PENDIENTE' || (this.info() ? !this.info()!.definido : false));
  readonly versionesFormato = computed(() => this.versiones().filter(v => v.formato === this.formato()).sort((a, b) => b.version - a.version));
  readonly borrador = computed(() => this.versionesFormato().find(v => v.estado === 'BORRADOR') ?? null);
  readonly presentada = computed(() => this.versionesFormato().find(v => v.estado === 'PRESENTADO') ?? null);
  /** 1 inserción, 2 reemplazo: lo decide si ya se presentó, no el usuario. */
  readonly conceptoEnvio = computed(() => (this.presentada() ? 2 : 1));
  /** La previa difiere de la versión vigente (borrador) en filas o total. */
  readonly cambioDesdeVersion = computed(() => {
    const p = this.previa(), b = this.borrador();
    if (!p || !b) return false;
    return Number(b.filas) !== p.filas.length || Math.abs(Number(b.total) - Number(p.total)) > 0.5;
  });

  /** Hallazgos por fila: los del concepto y tercero, y los del tercero sin concepto. */
  private readonly hallazgosPorClave = computed(() => {
    const m = new Map<string, Hallazgo[]>();
    for (const h of this.mostrado()?.hallazgos ?? []) {
      const k = `${h.concepto ?? '*'}|${h.party_id ?? '-'}`;
      m.set(k, [...(m.get(k) ?? []), h]);
    }
    return m;
  });
  readonly filas = computed<FilaVista[]>(() => {
    const p = this.mostrado();
    if (!p) return [];
    const hk = this.hallazgosPorClave();
    return p.filas.map((f, i) => {
      const pid = f.tercero?.party_id ?? '-';
      const hs = [...(hk.get(`${f.concepto}|${pid}`) ?? []), ...(hk.get(`*|${pid}`) ?? [])];
      return { ...f, _id: `${f.concepto}|${pid}|${i}`, _hallazgos: hs };
    });
  });
  readonly filasVisibles = computed(() => {
    const c = this.filtroConcepto(), solo = this.soloHallazgos();
    return this.filas().filter(f => (!c || f.concepto === c) && (!solo || f._hallazgos.length > 0));
  });
  readonly conHallazgos = computed(() => this.filas().filter(f => f._hallazgos.length).length);
  readonly menores = computed(() => this.filas().filter(f => f.cuantia_menor));

  /** Hallazgos agrupados por tipo, con sus terceros. */
  readonly grupos = computed(() => {
    const m = new Map<string, Hallazgo[]>();
    for (const h of this.mostrado()?.hallazgos ?? []) m.set(h.codigo, [...(m.get(h.codigo) ?? []), h]);
    return [...m.entries()].map(([codigo, items]) => ({ codigo, items, info: HALLAZGOS[codigo] ?? { titulo: codigo, icono: 'info', ayuda: '' } }))
      .sort((a, b) => b.items.length - a.items.length);
  });
  /** Nombre del tercero de un hallazgo (lo busca en las filas). */
  private readonly nombresTercero = computed(() => {
    const m = new Map<string, string>();
    for (const f of this.mostrado()?.filas ?? []) if (f.tercero?.party_id) m.set(f.tercero.party_id, this.nombreTercero(f.tercero));
    return m;
  });

  /** Columnas de la tabla: concepto, tercero, una por columna del formato. */
  readonly columnasTabla = computed<ColumnaTabla<FilaVista>[]>(() => {
    const cols = this.mostrado()?.columnas ?? [];
    return [
      { id: 'concepto', header: 'Concepto', valor: f => f.concepto, formato: f => f.concepto, tarjeta: 'meta', ancho: '110px', interactiva: true },
      { id: 'tercero', header: 'Tercero', valor: f => `${this.nombreTercero(f.tercero)} ${f.tercero?.numero ?? ''}`, tarjeta: 'titulo', minAncho: '260px', interactiva: true },
      ...cols.map<ColumnaTabla<FilaVista>>(c => ({
        id: 'v_' + c.codigo, header: c.nombre, align: 'right', valor: f => Number(f.valores?.[c.codigo] ?? 0), formato: f => cifra(Number(f.valores?.[c.codigo] ?? 0)),
        tarjeta: 'cuerpo', minAncho: '130px',
      })),
      { id: 'hallazgos', header: 'Revisar', align: 'center', valor: f => f._hallazgos.length, tarjeta: 'badge', ancho: '96px', interactiva: true },
    ];
  });
  readonly idFila = (f: FilaVista) => f._id;
  readonly claseFila = (f: FilaVista) => (f.cuantia_menor ? 'te-fila--info' : '');
  readonly pieFilas = (fs: FilaVista[]) => {
    const out: Record<string, string> = { tercero: `${fs.length} fila(s)` };
    for (const c of this.mostrado()?.columnas ?? []) out['v_' + c.codigo] = cifra(sumar(fs.map(f => Number(f.valores?.[c.codigo] ?? 0))));
    return out;
  };

  readonly columnasVersiones: ColumnaTabla<VersionExo>[] = [
    { id: 'formato', header: 'Formato', valor: v => v.formato, tarjeta: 'titulo', ancho: '90px', interactiva: true },
    { id: 'version', header: 'Versión', align: 'center', valor: v => v.version, ancho: '80px', tarjeta: 'meta' },
    { id: 'estado', header: 'Estado', align: 'center', valor: v => ESTADOS_VERSION[v.estado]?.texto ?? v.estado, tarjeta: 'badge', ancho: '120px',
      badge: v => ({ texto: ESTADOS_VERSION[v.estado]?.texto ?? v.estado, tono: ESTADOS_VERSION[v.estado]?.tono ?? 'neutro' }) },
    { id: 'filas', header: 'Filas', align: 'right', valor: v => Number(v.filas), ancho: '80px', tarjeta: 'meta' },
    { id: 'total', header: 'Total', align: 'right', valor: v => Number(v.total), formato: v => cifra(Number(v.total)), tarjeta: 'cuerpo', ancho: '140px' },
    { id: 'hallazgos', header: 'Hallazgos', align: 'center', valor: v => Number(v.hallazgos ?? 0), prioridad: 2, ancho: '90px', tarjeta: 'oculto' },
    { id: 'creado', header: 'Guardada', valor: v => v.creado_en ?? '', formato: v => `${fechaCorta(v.creado_en)}${v.creado_por ? ' · ' + v.creado_por : ''}`, prioridad: 2, tarjeta: 'meta' },
    { id: 'envio', header: 'Envío', valor: v => v.numero_envio ?? '', formato: v => (v.numero_envio ? `${v.numero_envio} · ${fechaCorta(v.presentado_en)}` : '—'), tarjeta: 'meta' },
  ];
  readonly idVersion = (v: VersionExo) => v.id;
  readonly claseVersion = (v: VersionExo) => (v.estado === 'REEMPLAZADO' ? 'te-fila--atenuada' : '');

  textoHallazgos(f: FilaVista): string {
    return f._hallazgos.map(h => h.mensaje).join(' · ');
  }

  constructor() {
    // ?anio=&formato= (enlace compartido o «atrás»).
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(qp => {
      const a = Number(qp.get('anio'));
      if (a >= 2000 && a <= 2100 && a !== this.anio()) this.anio.set(a);
      const f = qp.get('formato');
      const v = qp.get('v');
      if (v && v !== this.version()?.id) this.versionPedida = v;
      if ((f ?? null) !== this.formato()) this.formato.set(f);
      else if (v && f && v !== this.version()?.id) this.abrirVersion(v);
    });

    effect(() => {
      const empresa = this.ctx.empresaId(), anio = this.anio();
      untracked(() => { if (empresa) this.cargarFormatos(anio); });
    });

    // Lo mismo que dice /plantillas/sesion para esta empresa: la pantalla deshabilita lo que el servidor rechazaría.
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        this.soloLecturaEmpresa.set(false);
        this.pedidoSesion?.unsubscribe();   // una respuesta tardía de la empresa anterior no pisa la de esta
        if (empresa) this.pedidoSesion = this.plantillasApi.usuario().subscribe({ next: u => this.soloLecturaEmpresa.set(u?.solo_lectura === true), error: () => this.soloLecturaEmpresa.set(false) });
      });
    });

    effect(() => {
      const empresa = this.ctx.empresaId(), anio = this.anio(), formato = this.formato();
      untracked(() => {
        this.filtroConcepto.set('');
        this.soloHallazgos.set(false);
        this.cerrarVersion(false);
        if (empresa && formato) {
          this.cargarPrevia(formato, anio);
          const v = this.versionPedida;
          this.versionPedida = null;
          if (v) this.abrirVersion(v);
        } else { this.pedidoPrevia?.unsubscribe(); this.previa.set(null); this.errorPrevia.set(null); }
      });
    });

    effect(() => {
      const anio = this.anio(), formato = this.formato(), v = this.vista() === 'version' ? this.version()?.id ?? null : null;
      untracked(() => void this.router.navigate([], { relativeTo: this.route, queryParams: { anio, formato, v }, replaceUrl: true }));
    });
  }

  // ── Carga ─────────────────────────────────────────────────────────────────
  cargarFormatos(anio = this.anio()): void {
    this.pedidoFormatos?.unsubscribe();
    this.cargandoFormatos.set(true);
    this.errorFormatos.set(null);
    this.pedidoFormatos = this.api.exogenaFormatos(anio).subscribe({
      next: fs => { this.formatos.set(fs as FormatoAnio[]); this.cargandoFormatos.set(false); },
      error: e => { this.formatos.set([]); this.cargandoFormatos.set(false); this.errorFormatos.set(mensajeError(e, 'No se pudieron leer los formatos del año')); },
    });
    this.api.exogenaLista(anio).subscribe({ next: vs => this.versiones.set(vs as VersionExo[]), error: () => this.versiones.set([]) });
    this.estado.exogenaObligacion(anio).subscribe({
      next: o => { if (this.anio() === anio) this.obligacion.set(o); },
      error: () => { if (this.anio() === anio) this.obligacion.set(null); },
    });
  }

  cargarPrevia(formato = this.formato(), anio = this.anio()): void {
    if (!formato) return;
    this.pedidoPrevia?.unsubscribe();
    this.cargandoPrevia.set(true);
    this.errorPrevia.set(null);
    if (this.previa()?.formato !== formato || this.previa()?.anio !== anio) this.previa.set(null);
    this.pedidoPrevia = this.api.exogenaPrevia(formato, anio).subscribe({
      next: p => { this.previa.set(p as Previa); this.cargandoPrevia.set(false); },
      error: e => {
        this.cargandoPrevia.set(false);
        this.previa.set(null);
        const cuerpo = (e as { error?: { codigo?: string } })?.error;
        this.errorPrevia.set({ codigo: cuerpo?.codigo ?? null, mensaje: mensajeError(e, 'No se pudo armar la previa del formato') });
      },
    });
  }

  recargar(): void {
    this.cargarFormatos();
    if (this.formato()) this.cargarPrevia();
  }

  abrir(formato: string): void {
    this.formato.set(formato);
  }

  /** Desde la lista del año: abre el formato y en él la versión. */
  abrirDeLista(v: VersionExo): void {
    if (this.formato() === v.formato) { this.abrirVersion(v.id); return; }
    this.versionPedida = v.id;
    this.formato.set(v.formato);
  }

  /** Abre una versión guardada en solo lectura (lo que se guardó, no lo recalculado). */
  abrirVersion(id: string): void {
    if (this.version()?.id === id) { this.vista.set('version'); return; }
    this.pedidoVersion?.unsubscribe();
    this.cargandoVersion.set(true);
    this.vista.set('version');
    this.cargarArchivos(id);
    this.pedidoVersion = this.api.exogena(id).subscribe({
      next: d => {
        const raw = d as Record<string, unknown>;
        this.hallazgosVersion.set(Array.isArray(raw['hallazgos']) ? (raw['hallazgos'] as Hallazgo[]) : []);
        const hs = Array.isArray(raw['hallazgos']) ? (raw['hallazgos'] as unknown[]).length : Number(raw['hallazgos'] ?? 0);
        this.version.set({ ...(raw as unknown as VersionDetalle), hallazgos: hs });
        this.cargandoVersion.set(false);
      },
      error: e => {
        this.cargandoVersion.set(false);
        this.vista.set('previa');
        void Swal.fire({ icon: 'error', title: 'No se pudo abrir la versión', text: mensajeError(e) });
      },
    });
  }

  cerrarVersion(limpiar = true): void {
    this.pedidoVersion?.unsubscribe();
    this.vista.set('previa');
    if (limpiar || this.version()?.formato !== this.formato() || this.version()?.anio !== this.anio()) { this.version.set(null); this.hallazgosVersion.set([]); this.archivos.set([]); }
  }

  /** Archivos XML de la versión; los reemplazados quedan en la lista, sin descarga. */
  private cargarArchivos(id: string): void {
    const vale = this.turnoArchivos.nueva();
    this.archivos.set([]);
    this.estado.exogenaArchivos(id).subscribe({
      next: a => { if (vale()) this.archivos.set(a); },
      error: e => { if (vale()) void Swal.fire({ icon: 'error', title: 'No se pudieron leer los archivos', text: mensajeError(e) }); },
    });
  }

  /** XML por la plantilla, con el consecutivo que muestra el MUISCA. Con la plantilla pendiente el servidor no genera nada. */
  async generarXml(v: VersionExo): Promise<void> {
    const n = Number(this.numEnvio().trim());
    if (!Number.isInteger(n) || n < 1 || n > 99999999) { void Swal.fire({ icon: 'warning', title: 'Escriba el consecutivo de envío que muestra el MUISCA' }); return; }
    if (this.ocupado()) return;
    this.ocupado.set('xml');
    try {
      const r = await firstValueFrom(this.estado.exogenaGenerarArchivos(v.id, n, this.conceptoEnvio()));
      this.cargarArchivos(v.id);
      const avisos = (r['avisos'] ?? []) as string[];
      void Swal.fire({ icon: avisos.length ? 'warning' : 'success', titleText: `${(r['archivos'] as unknown[]).length} archivo(s) XML`,
        text: [`El siguiente consecutivo es ${r['siguiente_num_envio']}.`, ...avisos].join(' ') });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se generó el XML', text: mensajeError(e) });
    } finally {
      this.ocupado.set(null);
    }
  }

  descargarArchivo(v: VersionExo, a: Record<string, any>): void {
    descargarComo(this.estado.exogenaArchivo(v.id, a['secuencia']), a['nombre'])
      .catch(e => void Swal.fire({ icon: 'error', title: 'No se pudo descargar el XML', text: mensajeError(e) }));
  }

  /** Corrección de un formato ya presentado: versión nueva, cuyo XML va con concepto 2 (reemplazo). */
  async prepararCorreccion(): Promise<void> {
    const f = this.formato();
    if (!f || this.ocupado()) return;
    const r = await Swal.fire({ icon: 'question', titleText: `Corrección del formato ${f} · ${this.anio()}`,
      text: 'Se guarda una versión nueva desde el libro. La presentada se conserva. Su XML sale como reemplazo (concepto 2).',
      showCancelButton: true, confirmButtonText: 'Preparar corrección', cancelButtonText: 'Volver' });
    if (!r.isConfirmed) return;
    this.ocupado.set('guardar');
    try {
      const d = await firstValueFrom(this.estado.exogenaCorreccion(f, this.anio()));
      this.cargarFormatos();
      this.ctx.avisarCambios();
      void Swal.fire({ icon: 'success', title: `Versión ${d['version']} guardada`, timer: 1500, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se preparó la corrección', text: mensajeError(e) });
    } finally {
      this.ocupado.set(null);
    }
  }

  volver(): void {
    this.formato.set(null);
  }

  ponerAnio(v: string): void {
    this.anio.set(Number(v));
  }

  // ── Especificación pendiente ──────────────────────────────────────────────
  verParametro(clave: string): void {
    this.panel.abrir({ tipo: 'parametro', clave });
  }

  /** Parámetros con la versión nueva de la clave abierta en su editor guiado (&nueva=1). */
  irParametros(clave: string): void {
    void this.router.navigate(['/dashboard/contabilidad/parametros'], { queryParams: { clave, nueva: 1 } });
  }

  copiarEstructura(): void {
    void navigator.clipboard?.writeText(ESTRUCTURA).then(
      () => void Swal.fire({ icon: 'success', title: 'Estructura copiada', timer: 1200, showConfirmButton: false }),
      () => void Swal.fire({ icon: 'info', title: 'Cópiela del recuadro', text: 'El navegador no dejó copiar al portapapeles.' }));
  }

  // ── Ciclo ─────────────────────────────────────────────────────────────────
  async guardarVersion(): Promise<void> {
    const f = this.formato(), p = this.previa();
    if (!f || !p || this.ocupado()) return;
    const r = await Swal.fire({
      icon: 'question', titleText: `Guardar versión · formato ${f} · ${this.anio()}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.5">
        <div><b>${p.filas.length}</b> fila(s) · <b>${p.terceros}</b> tercero(s) · total ${escapar(pesos(Number(p.total)))}</div>
        ${p.hallazgos.length ? `<p style="margin:8px 0 0">Hay <b>${p.hallazgos.length}</b> hallazgo(s): quedan guardados con la versión y los errores impiden generar el XML.</p>` : ''}
        <p style="margin:8px 0 0">Se fijan las filas y los parámetros usados, con su hash. Si nada cambió desde la última versión, no se crea otra.</p></div>`,
      showCancelButton: true, confirmButtonText: 'Guardar versión', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set('guardar');
    try {
      const d = await firstValueFrom(this.api.exogenaGenerar(f, this.anio()));
      this.cargarFormatos();
      this.ctx.avisarCambios();
      void Swal.fire({ icon: 'success', title: `Versión ${d['version']} guardada`, timer: 1500, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se guardó la versión', text: mensajeError(e) });
    } finally {
      this.ocupado.set(null);
    }
  }

  async registrarEnvio(v: VersionExo): Promise<void> {
    if (this.ocupado()) return;
    const r = await Swal.fire({
      icon: 'question', titleText: `Registrar el envío · formato ${v.formato} v${v.version}`,
      html: `<p style="font-size:13.5px;margin:0 0 10px;text-align:left">Después de presentar en el servicio de la DIAN, registre aquí el número del envío (radicado).
        La versión queda <b>presentada</b>: una corrección posterior se prepara como versión nueva.</p>`,
      input: 'text', inputLabel: 'Número del envío (obligatorio)', inputPlaceholder: 'Radicado del envío',
      inputValidator: x => (!x?.trim() ? 'Escriba el número del envío' : null),
      showCancelButton: true, confirmButtonText: 'Registrar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set('presentar');
    try {
      await firstValueFrom(this.api.exogenaPresentar(v.id, (r.value as string).trim()));
      this.cargarFormatos();
      this.ctx.avisarCambios();
      void Swal.fire({ icon: 'success', title: 'Envío registrado', timer: 1500, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se registró el envío', text: mensajeError(e) });
    } finally {
      this.ocupado.set(null);
    }
  }


  /**
   * El XML de la versión con los datos de la empresa y la plantilla que regiría el año (aunque esté pendiente): siempre marcado,
   * con las primeras 200 filas, y queda en la auditoría quién lo vio. Sirve para revisar, no para presentar.
   */
  async vistaPreviaXml(v: VersionExo): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set('vista');
    try {
      const r = await firstValueFrom(this.estado.exogenaVistaPreviaXml(v.id));
      const avisos = [...((r['avisos'] as string[]) ?? []), ...((r['hallazgos'] as { mensaje: string }[]) ?? []).map(h => h.mensaje)];
      // Sin icono, con la × arriba y un solo bloque desplazable (texto, avisos y XML) acotado al visor: título y «Cerrar» quedan
      // siempre a la vista, también en un teléfono y con muchos avisos.
      void Swal.fire({
        titleText: `Vista previa del XML · formato ${v.formato} v${v.version}` + (r['plantilla_version'] != null ? ` · plantilla v${r['plantilla_version']}` : ''),
        width: 'min(960px, 96vw)', showCloseButton: true, closeButtonAriaLabel: 'Cerrar la vista previa',
        html: `<div class="ex-vista-caja" style="max-height:calc(100dvh - 300px);overflow:auto;text-align:left">`
          + `<p style="font-size:13px;margin:0 0 8px;text-align:left"><b>${escapar(String(r['leyenda'] ?? 'VISTA PREVIA'))}</b>.
          ${escapar(String(r['registros_mostrados']))} de ${escapar(String(r['registros_total']))} registro(s). No sirve para presentar: el archivo sale de la plantilla aprobada.
          Queda constancia de que usted lo vio.</p>`
          + (avisos.length ? `<ul style="font-size:12px;text-align:left;margin:0 0 8px;padding-left:18px">${avisos.map(a => `<li>${escapar(a)}</li>`).join('')}</ul>` : '')
          + `<pre class="ex-vista-xml" style="text-align:left;font-size:12px;white-space:pre-wrap;word-break:break-all;margin:0">${escapar(String(r['texto'] ?? ''))}</pre></div>`,
        confirmButtonText: 'Cerrar',
      });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo armar la vista previa', text: mensajeError(e) });
    } finally {
      this.ocupado.set(null);
    }
  }

  /** Envío registrado por error: la versión vuelve a borrador. Lo hace otra persona, con motivo. */
  async revertirEnvio(v: VersionExo): Promise<void> {
    await this.conMotivo(v, 'revertir', `Revertir el envío registrado · formato ${v.formato} v${v.version}`,
      'Úselo si el envío se registró por error. La versión vuelve a borrador y lo registrado queda en su historial. Lo hace una persona distinta de quien lo registró.',
      'Revertir', 'Envío revertido');
  }

  /** Una corrección que no se va a presentar: queda descartada, con su motivo, y sus archivos XML pierden valor. */
  async descartarBorrador(v: VersionExo): Promise<void> {
    await this.conMotivo(v, 'descartar', `Descartar el borrador · formato ${v.formato} v${v.version}`,
      'El borrador queda descartado en el historial, con su motivo. Sus archivos XML dejan de valer.', 'Descartar', 'Borrador descartado');
  }

  private async conMotivo(v: VersionExo, accion: 'revertir' | 'descartar', titulo: string, texto: string, boton: string, exito: string): Promise<void> {
    if (this.ocupado()) return;
    const r = await Swal.fire({
      icon: 'warning', titleText: titulo, html: `<p style="font-size:13.5px;margin:0;text-align:left">${escapar(texto)}</p>`,
      input: 'textarea', inputLabel: 'Motivo (obligatorio, queda en la auditoría)', inputValidator: x => (!x?.trim() ? 'Indique el motivo' : null),
      showCancelButton: true, confirmButtonText: boton, cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    const motivo = (r.value as string).trim();
    this.ocupado.set('motivo');
    try {
      await firstValueFrom(accion === 'revertir' ? this.estado.exogenaRevertir(v.id, motivo) : this.estado.exogenaDescartar(v.id, motivo));
      this.cargarFormatos();
      this.ctx.avisarCambios();
      void Swal.fire({ icon: 'success', title: exito, timer: 1500, showConfirmButton: false });
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo', text: mensajeError(e) });
    } finally {
      this.ocupado.set(null);
    }
  }

  // ── Presentación ──────────────────────────────────────────────────────────
  tercero(id: string | null | undefined): void {
    if (id) this.panel.abrir({ tipo: 'tercero', id });
  }

  nombreFormato(f: FormatoAnio | null): string {
    return (f?.nombre ?? '').replace(/^Exógena\s*·\s*formato\s*\d+\s*·\s*/i, '') || `Formato ${f?.formato ?? ''}`;
  }

  nombreTercero(t: TerceroFila | null | undefined): string {
    if (!t) return 'Sin tercero';
    if (t.razon_social) return t.razon_social;
    const partes = [t.primer_apellido, t.segundo_apellido, t.primer_nombre, t.otros_nombres].filter(Boolean);
    return partes.length ? partes.join(' ') : t.nombre ?? '—';
  }

  documento(t: TerceroFila | null | undefined): string {
    if (!t?.numero) return '—';
    return `${TIPOS_DOC[t.tipo_documento ?? ''] ?? t.tipo_documento ?? ''} ${nitCompleto(t.numero, t.dv)}`.trim();
  }

  terceroDe(h: Hallazgo): string {
    return h.party_id ? this.nombresTercero().get(h.party_id) ?? 'Tercero' : '';
  }

  estadoVersion(e: string) {
    return ESTADOS_VERSION[e] ?? { texto: e, tono: 'neutro' as const };
  }

  chipVersion(e: string): string {
    const t = this.estadoVersion(e).tono;
    return t === 'ok' ? 'fin-chip fin-chip--ok' : t === 'warn' ? 'fin-chip fin-chip--warn' : 'fin-chip';
  }

  totalColumna(c: string): number {
    return sumar((this.mostrado()?.resumen ?? []).map(r => Number(r.totales?.[c] ?? 0)));
  }

  filtrarConcepto(c: string): void {
    this.filtroConcepto.set(this.filtroConcepto() === c ? '' : c);
  }
}
