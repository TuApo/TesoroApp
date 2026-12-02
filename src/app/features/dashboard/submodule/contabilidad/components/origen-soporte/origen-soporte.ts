import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Observable, Subscription } from 'rxjs';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { Comprobante, Linaje, SoporteLinaje } from '../../core/fincore.models';
import { fechaCorta, fechaHora, pesos, resumenEstructura } from '../../core/formato';

/** Documento o evento del que salió el comprobante, resuelto a partir de su origen (source_system + source_id). */
type Fuente =
  | { tipo: 'factura'; id: string }
  | { tipo: 'lote-pagos'; id: string; entrega: number | null }
  | { tipo: 'nomina'; run: string; grupo: string | null }
  | { tipo: 'activo'; id: string; evento: 'ALTA' | 'BAJA' }
  | { tipo: 'depreciacion'; periodo: string; corrida: string }
  | { tipo: 'migracion'; id: string; sistema: string | null }
  | { tipo: 'sintetico' }
  | { tipo: 'manual' }
  | { tipo: 'otro' };

/** Lo que se pinta de cada soporte: título, datos clave, archivo, aprobaciones y cómo abrirlo. */
interface Soporte {
  icono: string;
  titulo: string;
  subtitulo?: string | null;
  datos: { etiqueta: string; valor: string; mono?: boolean; completo?: string }[];
  archivo?: { nombre: string; sha256: string | null; tamano?: number | null; descargar?: () => void } | null;
  aprobaciones?: { requeridas: number | null; hechas: { quien: string; accion: string | null; cuando: string | null }[] } | null;
  abrir?: { etiqueta: string; ruta: string[]; query?: Record<string, string> } | null;
  nota?: string | null;
  heredado?: boolean;
}

const ICONOS_TIPO: Record<string, string> = {
  FACTURA_ELECTRONICA: 'receipt', FACTURA_COMPRA: 'inventory', LOTE_PAGOS: 'payments', LIQUIDACION_NOMINA: 'badge',
  ACTIVO: 'inventory_2', DEPRECIACION: 'trending_down', DOCUMENTO: 'description', MANUAL: 'edit_note',
};

/** Acciones de aprobación que llegan como código. */
const ACCIONES_APROB: Record<string, string> = {
  FE_EMITIDO: 'Emitió el documento', FE_CONTINGENCIA: 'Emitió en contingencia', CXP_PRIMERA_APROBACION: 'Primera aprobación',
  CXP_CAUSADA: 'Causó la factura', PAGO_LOTE_APROBACION: 'Aprobó el lote', NOMINA_CONTABILIZADA: 'Contabilizó la liquidación',
};

/** Datos del detalle que se muestran (en este orden) y cómo se llaman. Los ids se usan para «Abrir», no se pintan. */
const CAMPOS_DETALLE: { clave: string; etiqueta: string; tipo?: 'pesos' | 'fecha' | 'mono' | 'estado' }[] = [
  { clave: 'numero', etiqueta: 'Número', tipo: 'mono' },
  { clave: 'descripcion', etiqueta: 'Descripción' },
  { clave: 'proveedor', etiqueta: 'Proveedor' },
  { clave: 'cliente', etiqueta: 'Cliente' },
  { clave: 'periodo', etiqueta: 'Período' },
  { clave: 'fecha', etiqueta: 'Fecha', tipo: 'fecha' },
  { clave: 'fecha_pago', etiqueta: 'Fecha de pago', tipo: 'fecha' },
  { clave: 'empleados', etiqueta: 'Trabajadores' },
  { clave: 'sistema', etiqueta: 'Sistema' },
  { clave: 'clase', etiqueta: 'Clase' },
  { clave: 'serial', etiqueta: 'Serial', tipo: 'mono' },
  { clave: 'documento', etiqueta: 'Documento' },
  { clave: 'cufe', etiqueta: 'CUFE', tipo: 'mono' },
  { clave: 'total', etiqueta: 'Total', tipo: 'pesos' },
];

interface ParametroUsado { clave: string; valor: string; norma: string | null; }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RUTA = '/dashboard/contabilidad';

const GRUPOS_NOMINA: Record<string, string> = { PROPIO: 'personal propio' };

const ESTADOS_FE: Record<string, string> = {
  BORRADOR: 'Borrador', EMITIDO: 'Emitida', ACEPTADO: 'Aceptada', RECHAZADO: 'Rechazada', CONTABILIZADO: 'Contabilizada',
  ENTREGADO_CLIENTE: 'Entregada al cliente', ANULADO_NC: 'Anulada con nota crédito',
};

const ESTADOS_LOTE: Record<string, string> = {
  BORRADOR: 'Borrador', EN_APROBACION: 'En aprobación', APROBADO: 'Aprobado', ENVIADO: 'Enviado al banco',
  PAGADO: 'Pagado', PAGADO_PARCIAL: 'Pagado parcialmente', ANULADO: 'Anulado',
};

/**
 * «Origen y soporte» de un comprobante [P-07]: de qué documento o evento salió (factura, lote de
 * pagos con el archivo del banco, liquidación de nómina, activo, migración…), la regla y los
 * parámetros aplicados y las aprobaciones. Trae el documento de origen con una sola consulta y deja
 * abrirlo o descargar el archivo original: el soporte queda a un clic del comprobante.
 */
@Component({
  selector: 'app-fin-origen-soporte',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './origen-soporte.html',
  styleUrls: ['../../styles/fin-comun.css', './origen-soporte.css'],
})
export class OrigenSoporte {
  private api = inject(FincoreApi);
  private router = inject(Router);
  private panel = inject(PanelLateral);
  private destroyRef = inject(DestroyRef);

  readonly comprobante = input.required<Comprobante>();
  /** Linaje ya cargado por la pantalla; sin él, el componente lo pide (trae `soportes` y la bitácora). */
  readonly linaje = input<Linaje | null>(null);
  /** Dentro del panel lateral: al abrir otra pantalla el panel se cierra. */
  readonly enPanel = input(false);
  /** Bitácora del linaje (si se tiene): de ahí salen aprobaciones del comprobante mismo. */
  readonly bitacora = input<{ accion: string; actor: string; occurred_at: string }[] | null>(null);

  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly soportes = signal<Soporte[]>([]);
  private readonly linajeCargado = signal<Linaje | null>(null);
  readonly verReglas = signal(false);
  private peticion?: Subscription;

  readonly fuente = computed<Fuente>(() => fuenteDe(this.comprobante()));

  readonly sistema = computed(() => {
    const c = this.comprobante();
    return [nombreSistema(c.source_system, c.origen), c.source_event_id ? `evento ${c.source_event_id}` : null].filter(Boolean).join(' · ');
  });

  /** Parámetros y reglas guardados con el comprobante (JSON), legibles. */
  private readonly usados = computed(() => leerParametros(this.comprobante().parametros_json));
  readonly parametros = computed(() => this.usados().parametros);
  readonly reglas = computed(() => this.usados().reglas);
  readonly reglaVersion = computed(() => this.comprobante().rule_version_id);

  /** Aprobaciones del comprobante registradas en su bitácora (además de las del documento de origen). */
  readonly aprobacionesBitacora = computed(() =>
    (this.bitacora() ?? (this.linaje() ?? this.linajeCargado())?.bitacora ?? []).filter(b => /APROB/.test(b.accion)));

  constructor() {
    // Fuente principal: `soportes` del linaje (el backend ya resuelve documento, archivo y aprobaciones).
    // Si el linaje no trae soportes (backend anterior), se resuelve por tipo de origen como antes.
    effect(() => {
      const c = this.comprobante();
      const l = this.linaje();
      untracked(() => {
        this.peticion?.unsubscribe();
        this.error.set(null);
        if (l) { this.usarLinaje(l, c); return; }
        this.cargando.set(true);
        this.peticion = this.api.linaje(c.id).subscribe({
          next: r => { this.linajeCargado.set(r); this.cargando.set(false); this.usarLinaje(r, c); },
          error: () => { this.cargando.set(false); this.resolver(this.fuente(), c); },
        });
      });
    });
    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  private usarLinaje(l: Linaje, c: Comprobante): void {
    const api = l.soportes;
    if (Array.isArray(api) && api.length) this.soportes.set(api.map(s => this.desdeApi(s, c)));
    else this.resolver(this.fuente(), c);
  }

  /** Una tarjeta por soporte del backend, con la acción «Abrir» según su tipo. */
  private desdeApi(s: SoporteLinaje, c: Comprobante): Soporte {
    const d = (s.detalle ?? {}) as Record<string, unknown>;
    const txt = (k: string) => { const v = d[k]; return v === null || v === undefined || v === '' || v === 'null' ? null : String(v); };
    const datos: Soporte['datos'] = [];
    for (const campo of CAMPOS_DETALLE) {
      const v = txt(campo.clave);
      if (v === null) continue;
      if (campo.tipo === 'pesos') datos.push({ etiqueta: campo.etiqueta, valor: pesos(Number(v)) });
      else if (campo.tipo === 'fecha') datos.push({ etiqueta: campo.etiqueta, valor: fechaCorta(v) });
      else if (campo.clave === 'cufe') datos.push({ etiqueta: campo.etiqueta, valor: corto(v), mono: true, completo: v });
      else if (campo.clave === 'periodo') datos.push({ etiqueta: campo.etiqueta, valor: v.replace(/\d{4}-\d{2}-\d{2}/g, f => fechaCorta(f)) });
      else datos.push({ etiqueta: campo.etiqueta, valor: v, mono: campo.tipo === 'mono' });
    }
    const estado = txt('estado');
    const a = s.archivo;
    const descarga = a?.descarga ?? null;
    const nombreArchivo = a ? nombreDescarga(a.nombre, descarga, txt('numero')) : null;
    const abrir = abrirDe(s.tipo, d, c);
    return {
      heredado: !!s.heredado_de,
      icono: ICONOS_TIPO[s.tipo] ?? 'description',
      titulo: s.titulo ?? nombreSistema(c.source_system, c.origen),
      subtitulo: estado ? (ESTADOS_FE[estado] ?? ESTADOS_LOTE[estado] ?? capital(estado)) : null,
      datos,
      archivo: a ? {
        nombre: a.nombre ?? nombreArchivo ?? 'Archivo original', sha256: a.sha256 ?? null, tamano: a.tamano ?? null,
        descargar: descarga ? () => this.bajar(this.api.descargar(descarga), nombreArchivo ?? 'soporte', 'el archivo') : undefined,
      } : null,
      aprobaciones: s.aprobaciones && s.aprobaciones.length
        ? { requeridas: null, hechas: s.aprobaciones.map(x => ({ quien: x.quien ?? '—', accion: x.accion ? ACCIONES_APROB[x.accion] ?? x.accion : null, cuando: x.cuando })) }
        : null,
      abrir,
      nota: txt('nota'),
    };
  }

  private resolver(f: Fuente, c: Comprobante): void {
    this.peticion?.unsubscribe();
    this.error.set(null);
    this.soportes.set([]);
    const uno = (s: Soporte) => this.soportes.set([s]);
    const cargar = <T>(obs: Observable<T>, armar: (r: T) => Soporte, fallo: string) => {
      this.cargando.set(true);
      this.peticion = obs.subscribe({
        next: r => { uno(armar(r)); this.cargando.set(false); },
        error: () => { this.error.set(fallo); this.cargando.set(false); },
      });
    };
    switch (f.tipo) {
      case 'factura':
        cargar(this.api.feDocumento(f.id), d => this.soporteFactura(f.id, d), 'No se pudo leer la factura de origen.');
        return;
      case 'lote-pagos':
        cargar(this.api.pagosLote(f.id), d => this.soporteLote(f.id, f.entrega, d), 'No se pudo leer el lote de pagos de origen.');
        return;
      case 'nomina':
        cargar(this.api.nominaLiquidaciones(100), ls => this.soporteNomina(f.run, f.grupo, ls), 'No se pudo leer la liquidación de nómina de origen.');
        return;
      case 'activo':
        cargar(this.api.activo(f.id), a => this.soporteActivo(f.evento, a), 'No se pudo leer el activo de origen.');
        return;
      case 'depreciacion':
        uno({
          icono: 'trending_down', titulo: `Corrida de depreciación ${f.periodo}`,
          datos: [{ etiqueta: 'Corrida', valor: corto(f.corrida), mono: true, completo: f.corrida }],
          abrir: { etiqueta: 'Abrir la depreciación', ruta: [RUTA, 'activos'], query: { vista: 'depreciacion' } },
          nota: 'La corrida calcula la depreciación de todos los activos del período; el detalle por activo está en Activos fijos · Depreciación.',
        });
        return;
      case 'migracion':
        uno({
          icono: 'move_up', titulo: `Lote de migración${f.sistema ? ' · ' + f.sistema : ''}`,
          datos: [{ etiqueta: 'Lote', valor: corto(f.id), mono: true, completo: f.id }],
          abrir: { etiqueta: 'Abrir el lote de migración', ruta: [RUTA, 'migracion'], query: { lote: f.id } },
          nota: 'El archivo original (Excel o CSV del sistema anterior) y su validación están en el lote.',
        });
        return;
      case 'sintetico':
        uno({
          icono: 'science', titulo: 'Datos de prueba generados', datos: [{ etiqueta: 'Referencia', valor: c.source_id ?? '—', mono: true }],
          nota: 'Lo generó el sembrador de la sandbox: no tiene un documento de soporte real.',
        });
        return;
      case 'manual':
        uno({
          icono: 'edit_note', titulo: 'Registro manual', datos: [],
          nota: c.nota ? 'El soporte es la nota del comprobante (abajo) y los documentos citados en sus líneas.' : 'No trae documento ni evento de origen: el soporte debe citarse en la descripción, la nota o el documento de cada línea.',
        });
        return;
      default:
        uno({
          icono: 'input', titulo: nombreSistema(c.source_system, c.origen),
          datos: [{ etiqueta: 'Id en la fuente', valor: c.source_id ?? '—', mono: true }],
        });
    }
  }

  private soporteFactura(id: string, d: Record<string, any>): Soporte {
    const cliente = d['cliente'] && typeof d['cliente'] === 'object' ? (d['cliente']['nombre'] ?? d['cliente']['razon_social'] ?? null) : null;
    const tipo = String(d['tipo'] ?? 'FACTURA');
    const nombre = tipo === 'NOTA_CREDITO' ? 'Nota crédito' : tipo === 'NOTA_DEBITO' ? 'Nota débito' : tipo === 'DOCUMENTO_SOPORTE' ? 'Documento soporte' : 'Factura electrónica';
    const numero = String(d['numero'] ?? '—');
    return {
      icono: 'receipt', titulo: `${nombre} ${numero}`,
      subtitulo: [ESTADOS_FE[String(d['estado'])] ?? d['estado'], d['modo'] === 'SIMULADO' ? 'modo simulado' : null].filter(Boolean).join(' · '),
      datos: [
        ...(cliente ? [{ etiqueta: 'Cliente', valor: String(cliente) }] : []),
        { etiqueta: 'Emitida', valor: fechaCorta(d['fecha_emision']) },
        { etiqueta: 'Total', valor: pesos(Number(d['total'] ?? 0)) },
        ...(d['cufe_cude'] ? [{ etiqueta: 'CUFE', valor: corto(String(d['cufe_cude'])), mono: true, completo: String(d['cufe_cude']) }] : []),
      ],
      archivo: d['xml_sha256'] || d['estado'] !== 'BORRADOR'
        ? { nombre: `${numero}.xml`, sha256: d['xml_sha256'] ?? null, descargar: () => this.bajar(this.api.feXml(id), `${numero}.xml`, 'el XML') }
        : null,
      abrir: { etiqueta: 'Abrir el documento', ruta: [RUTA, 'facturacion', 'documentos', id] },
    };
  }

  private soporteLote(id: string, entrega: number | null, d: Record<string, any>): Soporte {
    const aprob = Array.isArray(d['aprobaciones']) ? d['aprobaciones'] as Record<string, any>[] : [];
    const nombreArchivo = d['archivo_nombre'] ? String(d['archivo_nombre']) : null;
    return {
      icono: 'payments', titulo: `Lote de pagos ${d['numero'] ?? ''}`.trim(),
      subtitulo: [ESTADOS_LOTE[String(d['estado'])] ?? d['estado'], entrega ? `entrega ${entrega}` : null].filter(Boolean).join(' · '),
      datos: [
        ...(d['descripcion'] ? [{ etiqueta: 'Descripción', valor: String(d['descripcion']) }] : []),
        { etiqueta: 'Fecha de pago', valor: fechaCorta(d['fecha_pago']) },
        { etiqueta: 'Total', valor: pesos(Number(d['total'] ?? 0)) },
        ...(d['banco_nombre'] ? [{ etiqueta: 'Cuenta de origen', valor: `${d['banco_nombre']} · ${d['cuenta_numero'] ?? ''}`.trim() }] : []),
        ...(d['creado_por'] ? [{ etiqueta: 'Lo armó', valor: `${d['creado_por']} · ${fechaHora(d['creado_en'])}` }] : []),
      ],
      archivo: nombreArchivo
        ? { nombre: nombreArchivo, sha256: d['archivo_sha256'] ?? null, descargar: () => this.bajar(this.api.pagosArchivo(id), nombreArchivo, 'el archivo del banco') }
        : null,
      aprobaciones: { requeridas: Number(d['aprobaciones_requeridas'] ?? aprob.length), hechas: aprob.map(a => ({ quien: String(a['nombre'] ?? a['ref'] ?? '—'), accion: 'Aprobó el lote', cuando: a['en'] ?? null })) },
      abrir: { etiqueta: 'Abrir el lote', ruta: [RUTA, 'pagos-masivos'], query: { lote: id } },
    };
  }

  private soporteNomina(run: string, grupo: string | null, ls: Record<string, any>[]): Soporte {
    const l = (ls ?? []).find(x => String(x['run_id']) === run) ?? null;
    const quien = grupo ? GRUPOS_NOMINA[grupo] ?? `usuaria ${grupo}` : null;
    if (!l) {
      return {
        icono: 'badge', titulo: `Liquidación de nómina ${run}`, subtitulo: quien, datos: [],
        nota: 'La liquidación ya no está entre las 100 más recientes: búsquela en Nómina contable.', abrir: { etiqueta: 'Abrir Nómina contable', ruta: [RUTA, 'nomina'] },
      };
    }
    return {
      icono: 'badge', titulo: `Liquidación de nómina ${run}`, subtitulo: [quien, l['payroll_system'] ? `recibida de ${l['payroll_system']}` : null].filter(Boolean).join(' · '),
      datos: [
        { etiqueta: 'Período', valor: `${fechaCorta(l['period_start'])} a ${fechaCorta(l['period_end'])}` },
        { etiqueta: 'Trabajadores', valor: String(l['empleados'] ?? '—') },
        { etiqueta: 'Recibida', valor: fechaHora(l['recibido_en']) },
        ...(l['contabilizado_en'] ? [{ etiqueta: 'Contabilizada', valor: fechaHora(l['contabilizado_en']) }] : []),
      ],
      abrir: { etiqueta: 'Abrir la liquidación', ruta: [RUTA, 'nomina'], query: { liquidacion: String(l['id']) } },
      nota: 'El archivo recibido (con su huella sha256) y el detalle por trabajador están en la liquidación.',
    };
  }

  private soporteActivo(evento: 'ALTA' | 'BAJA', a: Record<string, any>): Soporte {
    return {
      icono: 'inventory_2', titulo: `${evento === 'BAJA' ? 'Baja' : 'Alta'} del activo ${a['codigo'] ?? ''}`.trim(),
      subtitulo: String(a['nombre'] ?? ''),
      datos: [
        ...(a['documento_ref'] ? [{ etiqueta: 'Documento', valor: String(a['documento_ref']) }] : []),
        ...(a['fecha_adquisicion'] ? [{ etiqueta: 'Adquirido', valor: fechaCorta(a['fecha_adquisicion']) }] : []),
        ...(evento === 'BAJA' && a['fecha_baja'] ? [{ etiqueta: 'Baja', valor: fechaCorta(a['fecha_baja']) }] : []),
        { etiqueta: 'Costo', valor: pesos(Number(a['costo'] ?? 0)) },
        ...(a['responsable'] ? [{ etiqueta: 'Responsable', valor: String(a['responsable']) }] : []),
      ],
      abrir: { etiqueta: 'Abrir la hoja de vida', ruta: [RUTA, 'activos'], query: { activo: String(a['id'] ?? '') } },
      nota: 'La hoja de vida del activo (con sus eventos y soportes) está en Activos fijos.',
    };
  }

  private bajar(obs: Observable<Blob>, nombre: string, que: string): void {
    obs.subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = nombre;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: () => void Swal.fire({ icon: 'error', title: `No se pudo descargar ${que}` }),
    });
  }

  abrir(s: Soporte): void {
    if (!s.abrir) return;
    if (this.enPanel()) this.panel.cerrar();
    void this.router.navigate(s.abrir.ruta, s.abrir.query ? { queryParams: s.abrir.query } : {});
  }

  verParametro(clave: string): void {
    const v = { tipo: 'parametro' as const, clave };
    if (this.enPanel()) this.panel.apilar(v); else this.panel.abrir(v);
  }

  copiar(texto: string): void {
    void navigator.clipboard?.writeText(texto).catch(() => {});
  }

  readonly corto = corto;
  readonly tamano = tamanoLegible;
  readonly fechaHora = fechaHora;
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function corto(t: string | null | undefined): string {
  if (!t) return '—';
  return t.length > 18 ? `${t.slice(0, 8)}…${t.slice(-6)}` : t;
}

/** Adónde lleva «Abrir» cada tipo de soporte (y los orígenes sin documento que sí tienen pantalla: migración). */
function abrirDe(tipo: string, d: Record<string, unknown>, c: Comprobante): Soporte['abrir'] {
  const id = (k: string) => (typeof d[k] === 'string' && UUID.test(d[k] as string) ? (d[k] as string) : null);
  switch (tipo) {
    case 'FACTURA_ELECTRONICA': { const x = id('documento_id'); return x ? { etiqueta: 'Abrir el documento', ruta: [RUTA, 'facturacion', 'documentos', x] } : null; }
    case 'FACTURA_COMPRA': { const x = id('factura_id') ?? id('documento_id') ?? id('id'); return { etiqueta: 'Abrir la factura de compra', ruta: [RUTA, 'compras'], query: x ? { id: x } : undefined }; }
    case 'LOTE_PAGOS': { const x = id('lote_id'); return x ? { etiqueta: 'Abrir el lote', ruta: [RUTA, 'pagos-masivos'], query: { lote: x } } : null; }
    case 'LIQUIDACION_NOMINA': { const x = id('liquidacion_id'); return { etiqueta: 'Abrir la liquidación', ruta: [RUTA, 'nomina'], query: x ? { liquidacion: x } : undefined }; }
    case 'ACTIVO': { const x = id('activo_id'); return { etiqueta: 'Abrir la hoja de vida', ruta: [RUTA, 'activos'], query: x ? { activo: x } : undefined }; }
    case 'DEPRECIACION': return { etiqueta: 'Abrir la depreciación', ruta: [RUTA, 'activos'], query: { vista: 'depreciacion' } };
  }
  const f = fuenteDe(c);
  if (f.tipo === 'migracion') return { etiqueta: 'Abrir el lote de migración', ruta: [RUTA, 'migracion'], query: { lote: f.id } };
  return null;
}

/** Nombre con extensión para guardar el archivo («XML firmado» → «SETT10.xml»). */
function nombreDescarga(nombre: string | null, descarga: string | null, numero: string | null): string | null {
  if (nombre && /\.[a-z0-9]{2,5}$/i.test(nombre)) return nombre;
  if (descarga && /\/xml$/.test(descarga)) return `${numero ?? 'documento'}.xml`;
  return nombre;
}

function tamanoLegible(b: number | null | undefined): string | null {
  if (b === null || b === undefined || !Number.isFinite(b)) return null;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 }).format(b / 1024)} KB`;
  return `${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 }).format(b / 1024 / 1024)} MB`;
}

function capital(t: string): string {
  const x = t.replace(/_/g, ' ').toLowerCase();
  return x.charAt(0).toUpperCase() + x.slice(1);
}

function nombreSistema(sistema: string | null, origen: string): string {
  const s = (sistema ?? '').toLowerCase();
  if (s === 'facturacion') return 'Facturación electrónica';
  if (s === 'fincore.pagos') return 'Pagos masivos';
  if (s === 'fincore.activos') return 'Activos fijos';
  if (s === 'ms-payroll') return 'Nómina (ms-payroll)';
  if (s === 'sintetico') return 'Datos de prueba de la sandbox';
  if (s.startsWith('migracion')) return 'Migración';
  const o: Record<string, string> = { MANUAL: 'Registro manual', FACTURA: 'Facturación', TESORERIA: 'Tesorería', NOMINA: 'Nómina', ACTIVOS: 'Activos fijos', REGLA: 'Motor de reglas', MIGRACION: 'Migración' };
  return sistema ? `${o[origen] ?? origen} · ${sistema}` : o[origen] ?? origen;
}

export function fuenteDe(c: Comprobante): Fuente {
  const sis = (c.source_system ?? '').toLowerCase();
  const sid = c.source_id ?? '';
  if ((sis === 'facturacion' || c.origen === 'FACTURA') && c.canonical_document_id) return { tipo: 'factura', id: c.canonical_document_id };
  if (sis === 'fincore.pagos') {
    const [id, n] = sid.split(':');
    if (UUID.test(id)) return { tipo: 'lote-pagos', id, entrega: n ? Number(n) : null };
  }
  if (sis === 'ms-payroll' || (c.origen === 'NOMINA' && /^Q\d{4}-\d{2}-\d/.test(sid))) {
    const [run, grupo] = sid.split(':');
    return { tipo: 'nomina', run, grupo: grupo ?? null };
  }
  if (sis === 'fincore.activos') {
    const dep = sid.match(/^DEP:(\d{4}-\d{2}):(.+)$/);
    if (dep) return { tipo: 'depreciacion', periodo: dep[1], corrida: dep[2] };
    const baja = sid.match(/^BAJA:(.+)$/);
    if (baja && UUID.test(baja[1])) return { tipo: 'activo', id: baja[1], evento: 'BAJA' };
    if (UUID.test(sid)) return { tipo: 'activo', id: sid, evento: 'ALTA' };
  }
  if (sis.startsWith('migracion')) {
    const id = sid.split(':')[0];
    if (UUID.test(id)) return { tipo: 'migracion', id, sistema: (c.source_system ?? '').split(':')[1] ?? null };
  }
  if (sis === 'sintetico') return { tipo: 'sintetico' };
  if (!sis && !sid && !c.canonical_document_id && !c.source_event_id) return { tipo: 'manual' };
  return { tipo: 'otro' };
}

/** «52374» → 52374 (se muestra con separador de miles); lo demás igual. */
function numerico(v: unknown): unknown {
  return typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : v;
}

/** Lee el JSON de parámetros del comprobante: versiones de parámetros (con su norma) y reglas de contabilización. */
function leerParametros(raw: string | null): { parametros: ParametroUsado[]; reglas: string[] } {
  const vacio = { parametros: [] as ParametroUsado[], reglas: [] as string[] };
  if (!raw) return vacio;
  let p: unknown;
  try { p = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return vacio; }
  if (!p || typeof p !== 'object') return vacio;
  const parametros: ParametroUsado[] = [];
  let reglas: string[] = [];
  // Referencias al documento de origen (ya se muestran arriba como soporte), no son parámetros.
  const ignorar = new Set(['documento', 'corrida', 'activo', 'lote', 'entrega', 'liquidacion', 'contrato', 'archivo']);
  for (const [clave, v] of Object.entries(p as Record<string, unknown>)) {
    if (ignorar.has(clave)) continue;
    if (clave === 'reglas' && v && typeof v === 'object') { reglas = Object.values(v as Record<string, unknown>).map(String).sort(); continue; }
    if (v && typeof v === 'object' && !Array.isArray(v) && 'valor' in (v as Record<string, unknown>)) {
      const r = v as Record<string, unknown>;
      parametros.push({ clave, valor: resumenEstructura(numerico(r['valor'])), norma: r['norma'] ? String(r['norma']) : null });
    } else {
      parametros.push({ clave, valor: resumenEstructura(numerico(v)), norma: null });
    }
  }
  return { parametros, reglas };
}
