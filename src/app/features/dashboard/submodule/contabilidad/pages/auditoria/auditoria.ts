import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subject } from 'rxjs';
import { debounceTime } from 'rxjs/operators';

import { BadgeCelda, ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral, VistaPanel } from '../../core/panel-lateral.service';
import { fechaCorta, fechaHora } from '../../core/formato';

interface Registro {
  seq: number;
  occurred_at: string | number;
  actor: string | null;
  accion: string;
  entidad: string | null;
  entidad_id: string | null;
  resumen: string | null;
  prev_hash: string | null;
  hash: string;
}

interface Sello { fecha: string | number; last_seq: number; hash: string; registros: number; sellado_en: string | number | null; }

interface Verificacion {
  company_id: string;
  integra: boolean;
  registros_revisados: number;
  seq_rota: number | null;
  motivo: string | null;
  hash_final: string | null;
}

/** Entidades de la bitácora con su nombre en español (el backend guarda el código técnico en inglés). */
const ENTIDADES: { codigo: string; nombre: string }[] = [
  { codigo: 'journal_entry', nombre: 'Comprobante' },
  { codigo: 'party', nombre: 'Tercero' },
  { codigo: 'party_bank_account', nombre: 'Cuenta bancaria de tercero' },
  { codigo: 'bank_account_batch', nombre: 'Lote de cuentas' },
  { codigo: 'param_version', nombre: 'Parámetro' },
  { codigo: 'account', nombre: 'Cuenta contable' },
  { codigo: 'fiscal_period', nombre: 'Período' },
  { codigo: 'company', nombre: 'Empresa' },
  { codigo: 'budget', nombre: 'Presupuesto' },
  { codigo: 'tax_return', nombre: 'Declaración' },
  { codigo: 'tax_certificate', nombre: 'Certificado de retención' },
  { codigo: 'exogena', nombre: 'Exógena' },
  { codigo: 'payment_batch', nombre: 'Lote de pagos' },
  { codigo: 'bank_statement', nombre: 'Extracto bancario' },
  { codigo: 'reconciliation_match', nombre: 'Conciliación' },
  { codigo: 'einvoice_document', nombre: 'Factura electrónica' },
  { codigo: 'einvoice_config', nombre: 'Configuración de facturación' },
  { codigo: 'numbering_resolution', nombre: 'Resolución de numeración' },
  { codigo: 'purchase_invoice', nombre: 'Factura de compra' },
  { codigo: 'deterioro_corrida', nombre: 'Deterioro de cartera' },
  { codigo: 'asset', nombre: 'Activo fijo' },
  { codigo: 'asset_class', nombre: 'Clase de activo' },
  { codigo: 'asset_depreciation_run', nombre: 'Depreciación de activos' },
  { codigo: 'payroll_run', nombre: 'Liquidación de nómina' },
  { codigo: 'payroll_rule', nombre: 'Regla de nómina' },
  { codigo: 'source_file', nombre: 'Archivo recibido' },
  { codigo: 'mapping_entry', nombre: 'Homologación' },
  { codigo: 'mapping_pending', nombre: 'Homologación pendiente' },
  { codigo: 'migration_batch', nombre: 'Lote de migración' },
  { codigo: 'obligation', nombre: 'Obligación' },
  { codigo: 'obligation_instance', nombre: 'Vencimiento' },
  { codigo: 'task', nombre: 'Tarea' },
];

/** Acciones cuyo nombre no sale bien palabra por palabra. */
const ACCIONES: Record<string, string> = {
  FE_EMITIDO: 'Factura electrónica emitida',
  FE_CONTINGENCIA: 'Factura electrónica en contingencia',
  FE_MASIVA_EST: 'Facturación masiva EST',
  FE_BORRADOR_DESCARTADO: 'Borrador de factura descartado',
  FE_CONFIG_SOLICITADA: 'Cambio de configuración de facturación solicitado',
  FE_CONFIG_APLICADA: 'Cambio de configuración de facturación aplicado',
  FE_CONFIG_RECHAZADA: 'Cambio de configuración de facturación rechazado',
  FE_RESOLUCION_REGISTRADA: 'Resolución de numeración registrada',
  FE_RESOLUCION_ACTIVADA: 'Resolución de numeración activada',
  FE_RESOLUCION_DESACTIVADA: 'Resolución de numeración desactivada',
  FE_RANGO_ALERTA: 'Alerta de rango de numeración',
  RADIAN_RECEPTOR: 'Evento RADIAN recibido',
  PARAM_BORRADOR: 'Parámetro en borrador',
  PARAM_APROBACION_1: 'Parámetro con primera aprobación',
  PARAM_PUBLICADO: 'Parámetro publicado',
  PARAM_RECHAZADO: 'Parámetro rechazado',
  CXP_PRIMERA_APROBACION: 'Factura de compra con primera aprobación',
  CXP_CAUSADA: 'Factura de compra causada',
  CXP_DESCARTADA: 'Factura de compra descartada',
  ACTIVO_ALTA: 'Alta de activo',
  ACTIVO_BAJA: 'Baja de activo',
  ACTIVO_TRASLADO: 'Traslado de activo',
  ACTIVO_CLASE: 'Clase de activo actualizada',
  ACTIVOS_DEPRECIACION: 'Depreciación de activos',
  ACTIVOS_DEPRECIACION_REVERSADA: 'Depreciación de activos reversada',
  PAGO_LOTE_CREADO: 'Lote de pagos creado',
  PAGO_LOTE_APROBACION: 'Aprobación del lote de pagos',
  PAGO_LOTE_RESPUESTA: 'Respuesta del banco registrada',
  PAGO_LOTE_ANULADO: 'Lote de pagos anulado',
  PAGO_ARCHIVO_GENERADO: 'Archivo del banco generado',
  CUENTAS_LOTE_CARGADO: 'Lote de cuentas cargado',
  CUENTAS_LOTE_APROBACION: 'Aprobación del lote de cuentas',
  CUENTAS_LOTE_APROBADO: 'Lote de cuentas aprobado',
  CUENTAS_LOTE_RECHAZADO: 'Lote de cuentas rechazado',
  CUENTA_BANCARIA_TERCERO: 'Cuenta bancaria de tercero registrada',
  CUENTA_BANCARIA_APROBADA: 'Cuenta bancaria de tercero aprobada',
  DETERIORO_CARTERA: 'Deterioro de cartera calculado',
  DETERIORO_REVERSADO: 'Deterioro de cartera reversado',
  PAQUETE_APLICADO: 'Paquete de configuración aplicado',
  TERCEROS_CREADOS_EN_LOTE: 'Terceros creados en lote',
  TAREA_PAGO_CONTABILIZADO: 'Pago de la tarea contabilizado',
  CALENDARIO_FECHAS_CARGADAS: 'Fechas del calendario cargadas',
  PRESUPUESTO_VERSION: 'Nueva versión de presupuesto',
  PRESUPUESTO_LINEAS: 'Líneas de presupuesto actualizadas',
};

/** Palabras con tilde o abreviadas en los códigos de acción. */
const PALABRAS: Record<string, string> = {
  declaracion: 'declaración', aprobacion: 'aprobación', nomina: 'nómina', migracion: 'migración', resolucion: 'resolución',
  depreciacion: 'depreciación', conciliacion: 'conciliación', homologacion: 'homologación', obligacion: 'obligación',
  exogena: 'exógena', presentacion: 'presentación', revision: 'revisión', emision: 'emisión', anulacion: 'anulación',
  validacion: 'validación', creacion: 'creación', publicacion: 'publicación', causacion: 'causación', periodo: 'período',
  catalogo: 'catálogo', codigo: 'código', parametro: 'parámetro', config: 'configuración', param: 'parámetro', cxp: 'cuenta por pagar',
  fe: 'factura electrónica', est: 'EST', radian: 'RADIAN', version: 'versión', lineas: 'líneas', linea: 'línea', credito: 'crédito',
  debito: 'débito', categoria: 'categoría', transmision: 'transmisión', numero: 'número',
};

const LIMITES = [200, 500, 1000, 2000];

function iso(v: string | number | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  return typeof v === 'number' ? new Date(v).toISOString() : v;
}

function nombreEntidad(e: string | null): string {
  return ENTIDADES.find(x => x.codigo === e)?.nombre ?? e ?? '—';
}

/** "COMPROBANTE_CONTABILIZADO" → "Comprobante contabilizado"; "DECLARACION_PRESENTADA" → "Declaración presentada". */
function nombreAccion(a: string): string {
  if (ACCIONES[a]) return ACCIONES[a];
  const t = a.replace(/_1$/, ' (1.ª)').split('_').map(w => PALABRAS[w.toLowerCase()] ?? w.toLowerCase()).join(' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function tonoAccion(a: string): BadgeCelda['tono'] {
  if (/RECHAZADO|REABIERTO|DESCARTADO/.test(a)) return 'danger';
  if (/REVERSADO|BORRADOR/.test(a)) return 'violet';
  if (/FUSIONADO|CUENTA_BANCARIA/.test(a)) return 'warn';
  if (/CONTABILIZADO|PUBLICADO|APROBADA|CREAD/.test(a)) return 'ok';
  return 'info';
}

function mensaje(e: unknown, defecto: string): string {
  const x = e as { status?: number; error?: { message?: string } | string | null };
  if (x?.status === 0) return 'No hay conexión con el servicio de contabilidad';
  if (x?.error && typeof x.error === 'object' && x.error.message) return x.error.message;
  return defecto;
}

/**
 * Bitácora inmutable [P-02]: cada cambio de la empresa encadenado por hash con el anterior.
 * Consulta con la tabla estándar, verificación de la cadena completa (T-17) y sellos diarios.
 * Un clic en un registro abre su entidad en el panel (comprobante, tercero, parámetro, cuenta).
 */
@Component({
  selector: 'app-fin-auditoria',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, ...TABLA_ESTANDAR],
  templateUrl: './auditoria.html',
  styleUrls: ['../../styles/fin-comun.css', './auditoria.css'],
})
export class Auditoria {
  private api = inject(FincoreApi);
  readonly ctx = inject(FincoreContexto);
  private panel = inject(PanelLateral);

  readonly entidades = ENTIDADES;
  readonly limites = LIMITES;
  readonly fechaHora = fechaHora;
  readonly fechaCorta = fechaCorta;
  readonly iso = iso;
  readonly nombreEntidad = nombreEntidad;
  readonly nombreAccion = nombreAccion;

  readonly q = signal('');
  readonly entidad = signal('');
  readonly limite = signal(200);
  readonly filas = signal<Registro[]>([]);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  private consulta = new Subject<void>();

  readonly verificacion = signal<Verificacion | null>(null);
  readonly verificando = signal(false);
  readonly errorVerificar = signal<string | null>(null);

  readonly sellos = signal<Sello[]>([]);
  readonly verTodosSellos = signal(false);
  readonly sellosVisibles = computed(() => (this.verTodosSellos() ? this.sellos() : this.sellos().slice(0, 10)));

  readonly seleccionado = signal<Registro | null>(null);
  readonly copiado = signal<string | null>(null);
  readonly avisoRota = signal<string | null>(null);

  readonly columnas: ColumnaTabla<Registro>[] = [
    { id: 'seq', header: '#', valor: r => r.seq, align: 'right', ancho: '80px', tarjeta: 'meta', interactiva: true },
    { id: 'fecha', header: 'Fecha y hora', valor: r => new Date(iso(r.occurred_at) ?? 0), formato: r => fechaHora(iso(r.occurred_at)), minAncho: '150px', tarjeta: 'subtitulo' },
    { id: 'actor', header: 'Actor', valor: r => r.actor ?? '', prioridad: 2, minAncho: '140px' },
    { id: 'accion', header: 'Acción', valor: r => nombreAccion(r.accion), badge: r => ({ texto: nombreAccion(r.accion), tono: tonoAccion(r.accion) }), tarjeta: 'badge', minAncho: '170px' },
    { id: 'entidad', header: 'Entidad', valor: r => nombreEntidad(r.entidad), prioridad: 2 },
    { id: 'resumen', header: 'Resumen', valor: r => r.resumen ?? '', tarjeta: 'titulo', minAncho: '260px' },
    { id: 'hash', header: 'Hash', valor: r => r.hash, prioridad: 3, ancho: '150px', interactiva: true, filtrable: false },
  ];

  readonly idFila = (r: Registro) => r.seq;
  readonly claseFila = (r: Registro) => {
    const v = this.verificacion();
    return v && !v.integra && v.seq_rota === r.seq ? 'te-fila--peligro' : this.seleccionado()?.seq === r.seq ? 'te-fila--destacada' : '';
  };

  constructor() {
    this.consulta.pipe(debounceTime(300), takeUntilDestroyed()).subscribe(() => this.cargar());

    effect(() => {
      const id = this.ctx.empresaId();
      untracked(() => {
        if (!id) return;
        this.verificacion.set(null);
        this.seleccionado.set(null);
        this.cargar();
        this.cargarSellos();
      });
    });
  }

  // ── Consulta ─────────────────────────────────────────────────────────────

  buscar(v: string): void {
    this.q.set(v);
    this.consulta.next();
  }

  filtrarEntidad(v: string): void {
    this.entidad.set(v);
    this.cargar();
  }

  cambiarLimite(v: string): void {
    this.limite.set(Number(v) || 200);
    this.cargar();
  }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.auditoria({ q: this.q().trim(), entidad: this.entidad(), limite: this.limite() }).subscribe({
      next: rs => { this.filas.set(rs as unknown as Registro[]); this.cargando.set(false); },
      error: e => { this.error.set(mensaje(e, 'No se pudo consultar la bitácora')); this.cargando.set(false); },
    });
  }

  private cargarSellos(): void {
    this.api.sellos().subscribe({ next: s => this.sellos.set(s as unknown as Sello[]), error: () => this.sellos.set([]) });
  }

  // ── Verificación ─────────────────────────────────────────────────────────

  verificar(): void {
    if (this.verificando()) return;
    this.verificando.set(true);
    this.errorVerificar.set(null);
    this.avisoRota.set(null);
    this.api.verificarAuditoria().subscribe({
      next: v => { this.verificacion.set(v); this.verificando.set(false); this.cargarSellos(); },
      error: e => { this.errorVerificar.set(mensaje(e, 'No se pudo verificar la cadena')); this.verificando.set(false); },
    });
  }

  /** Lleva al registro donde se rompió la cadena (si está entre los cargados). */
  irARota(seq: number): void {
    const r = this.filas().find(x => x.seq === seq);
    if (r) { this.verDetalle(r); return; }
    this.avisoRota.set(`El registro #${seq} no está entre los ${this.filas().length} cargados: quite los filtros o aumente el límite.`);
  }

  // ── Detalle y drill-down ─────────────────────────────────────────────────

  /** Vista del panel para la entidad del registro, si la hay. */
  vistaDe(r: Registro): VistaPanel | null {
    const id = r.entidad_id;
    const primera = (r.resumen ?? '').trim().split(/\s+/)[0] ?? '';
    switch (r.entidad) {
      case 'journal_entry': return id && r.accion !== 'BORRADOR_DESCARTADO' ? { tipo: 'comprobante', id, titulo: primera || 'Comprobante' } : null;
      case 'party': return id ? { tipo: 'tercero', id } : null;
      case 'param_version': return primera ? { tipo: 'parametro', clave: primera } : null;
      case 'account': return /^\d+$/.test(primera) ? { tipo: 'cuenta', codigo: primera } : null;
      default: return null;
    }
  }

  abrir(r: Registro): void {
    const v = this.vistaDe(r);
    if (v) this.panel.abrir(v);
    else this.verDetalle(r);
  }

  verDetalle(r: Registro): void {
    this.seleccionado.set(r);
    setTimeout(() => document.getElementById('aud-detalle')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  }

  abrirEntidad(r: Registro): void {
    const v = this.vistaDe(r);
    if (v) this.panel.abrir(v);
  }

  corto(h: string | null | undefined): string {
    return h ? `${h.substring(0, 10)}…` : '—';
  }

  async copiar(texto: string | null | undefined): Promise<void> {
    if (!texto) return;
    try {
      await navigator.clipboard.writeText(texto);
      this.copiado.set(texto);
      setTimeout(() => { if (this.copiado() === texto) this.copiado.set(null); }, 1500);
    } catch { /* sin permiso de portapapeles */ }
  }
}
