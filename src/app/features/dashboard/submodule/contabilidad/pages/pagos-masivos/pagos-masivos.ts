import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subject, Subscription, firstValueFrom, forkJoin, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import Swal from 'sweetalert2';
import { FinEscrituraDirective } from '../../components/escritura/fin-escritura.directive';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import {
  CanalLote, DetenidaBreB, DiscrepanciaBreB, EstadoBreB, OrdenBreB, ProveedorCanal, ResultadoBreB, ResumenBreB, ValidacionLote, codigoError, estadoBreB, listaHallazgos, pideAceptarAdvertencias,
  tipoLlaveTexto,
} from '../../core/bancos.models';
import { cifra, compacto, fechaCorta, fechaHora, hoyIso, pesos, sumar } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { SelectorTercero } from '../../components/selector-tercero/selector-tercero';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';
import { normalizar } from '../balance/exportar-excel';
import { EstadoPagoLiquidacion, estadoPagoLiquidacion, estadosPagoPorLiquidacion } from './pagos-util';

// ── Contrato del backend (PagosService) ──────────────────────────────────────

type EstadoLote = 'EN_APROBACION' | 'APROBADO' | 'ENVIADO' | 'PAGADO' | 'PAGADO_PARCIAL' | 'ANULADO';
type TipoLote = 'NOMINA' | 'PROVEEDORES' | 'OTRO';
type EstadoPago = 'PENDIENTE' | 'PAGADA' | 'RECHAZADA';
type PestanaLote = 'pagos' | 'excluidos' | 'aprobaciones' | 'breb';

interface Lote {
  id: string;
  numero: string;
  tipo: TipoLote;
  descripcion: string;
  fecha_pago: string | null;
  estado: EstadoLote;
  total: number;
  ordenes: number;
  origen_ref: string | null;
  /** ARCHIVO (archivo plano o API del banco) o BRE_B (a la llave de cada beneficiario). */
  canal: CanalLote | null;
  aprobaciones_requeridas: number;
  aprobaciones: number;
  excluidos: number;
  entry_id: string | null;
  creado_por: string | null;
  creado_en: string;
  banco_nombre: string | null;
  cuenta_numero: string | null;
  /** V14: lo pagado, pagos sin respuesta, rechazados, n.º de CE, quién lo creó y si yo puedo aprobarlo. */
  pagado: number;
  pendientes: number;
  rechazadas: number;
  comprobantes: number;
  creado_por_ref: string | null;
  puedo_aprobar: boolean;
}

interface Aprobacion { ref: string; nombre: string | null; en: string }
interface Excluido { documento?: string | null; nombre?: string | null; valor?: number | null; motivo: string; tercero_id?: string | null }

interface Pago {
  id: string;
  referencia: string;
  beneficiario: string | null;
  tipo_documento: string | null;
  documento: string | null;
  banco_codigo: string | null;
  banco_nombre: string | null;
  cuenta_tipo: string | null;
  cuenta_numero: string | null;
  valor: number;
  cuenta_debito: string | null;
  documento_ref: string | null;
  concepto: string | null;
  estado: EstadoPago;
  motivo: string | null;
  party_id: string | null;
  /** CE que lo pagó (una entrega de respuesta del banco). */
  entry_id: string | null;
}

interface LoteDetalle extends Omit<Lote, 'aprobaciones' | 'excluidos' | 'comprobantes' | 'pagado' | 'pendientes' | 'rechazadas'> {
  /** Ids de los CE, uno por entrega de respuesta, en orden. */
  comprobantes: string[];
  bank_account_id: string;
  cuenta_contable: string | null;
  plantilla_codigo: string | null;
  archivo_nombre: string | null;
  archivo_sha256: string | null;
  creado_por_ref: string | null;
  aprobaciones: Aprobacion[];
  excluidos: Excluido[];
  puedo_aprobar: boolean;
  pagos: Pago[];
  por_estado: { estado: EstadoPago; n: number; valor: number }[];
}

interface Plantilla { codigo: string; nombre: string; banco_codigo: string | null; version: string; formato: string; extension: string; estado: string; fuente: string | null; definida: boolean | number }

/** Sin plantilla explícita decide el servidor: la del conector de la cuenta o, si no tiene, la genérica. */
const PLANTILLA_CONECTOR: Plantilla = { codigo: '', nombre: 'La del conector de la cuenta', banco_codigo: null, version: '', formato: '', extension: '', estado: 'VIGENTE', fuente: null, definida: true };

interface CuentaBanco { id: string; banco_nombre: string | null; numero: string; tipo: string; cuenta_contable: string; activa: boolean | number; saldo_libro?: number }

interface LiquidacionNomina {
  id: string;
  run_id: string;
  run_type: string;
  period_start: string;
  period_end: string;
  payment_date: string | null;
  empleados: number;
  estado: string;
  totales: { net_amount?: string | number } | null;
}

interface UsuarioFincore { ref: string; nombre: string; es_admin: boolean }

interface Asistente {
  paso: 1 | 2;
  runPk: string | null;
  cuentaId: string;
  fecha: string;
  cuentaNeto: string;
  avanzado: boolean;
  canal: CanalLote;
}

interface OrdenLibre { terceroId: string | null; etiqueta: string | null; valor: string; cuenta: string; concepto: string; documento: string }

interface LoteLibre { tipo: 'PROVEEDORES' | 'OTRO'; descripcion: string; cuentaId: string; fecha: string; canal: CanalLote; ordenes: OrdenLibre[] }

/** Lo último que respondió el proveedor al enviar o actualizar el lote abierto. */
interface UltimoBreB { loteId: string; accion: 'envio' | 'actualizacion'; r: ResumenBreB; advertencias: string[]; en: string }

/** AUTO = sigue a «el resto se pagó» (pagada si está activo; si no, queda sin respuesta para otra entrega). */
type EstadoMarca = 'AUTO' | 'PAGADA' | 'RECHAZADA';
interface MarcaRespuesta { estado: EstadoMarca; motivo: string }

const ESTADOS: { codigo: EstadoLote; nombre: string; chip: string; icono: string }[] = [
  { codigo: 'EN_APROBACION', nombre: 'En aprobación', chip: 'fin-chip fin-chip--warn', icono: 'how_to_reg' },
  { codigo: 'APROBADO', nombre: 'Aprobado · por enviar', chip: 'fin-chip fin-chip--info', icono: 'verified' },
  { codigo: 'ENVIADO', nombre: 'Enviado al banco', chip: 'fin-chip fin-chip--violeta', icono: 'outbox' },
  { codigo: 'PAGADO', nombre: 'Pagado', chip: 'fin-chip fin-chip--ok', icono: 'task_alt' },
  { codigo: 'PAGADO_PARCIAL', nombre: 'Pagado parcial', chip: 'fin-chip fin-chip--ok', icono: 'rule' },
  { codigo: 'ANULADO', nombre: 'Anulado', chip: 'fin-chip', icono: 'block' },
];

const TIPOS: Record<TipoLote, string> = { NOMINA: 'Nómina', PROVEEDORES: 'Proveedores', OTRO: 'Otro' };

const CANALES: { codigo: CanalLote; nombre: string; icono: string }[] = [
  { codigo: 'ARCHIVO', nombre: 'Archivo o API del banco', icono: 'description' },
  { codigo: 'BRE_B', nombre: 'Bre-B (llave)', icono: 'bolt' },
];

/** Orden en que se muestra el resumen del envío Bre-B; lo que no esté aquí va al final. */
const ORDEN_BREB = ['COMPLETADA', 'PAGADA', 'PENDIENTE', 'INCIERTA', 'SIN_ENVIAR', 'RECHAZADA', 'VENCIDA'];

const POR_PAGINA = 50;

/**
 * Pagos masivos [TES]: dispersión de nómina y lotes de pago con doble aprobación (quien arma el lote no
 * lo aprueba), archivo plano por plantilla del banco, respuesta del banco y comprobante CE. Cada lote
 * muestra su ciclo (creado → aprobaciones → archivo → respuesta → contabilizado), quién falta y qué sigue.
 */
@Component({
  selector: 'app-fin-pagos-masivos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FinEscrituraDirective, RouterLink, MatIconModule, MatTooltipModule, SelectorCuenta, SelectorTercero],
  templateUrl: './pagos-masivos.html',
  styleUrls: ['../../styles/fin-comun.css', './pagos-masivos.css'],
})
export class PagosMasivos {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private destroyRef = inject(DestroyRef);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly estados = ESTADOS;
  readonly tipos = TIPOS;
  readonly canales = CANALES;
  readonly estadoBreB = estadoBreB;
  readonly tipoLlave = tipoLlaveTexto;
  readonly rutaComprobante = '/dashboard/contabilidad/comprobantes';
  readonly rutaNomina = '/dashboard/contabilidad/nomina';

  // ── Lotes ──────────────────────────────────────────────────────────────────
  readonly lotes = signal<Lote[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly filtroEstado = signal<EstadoLote | '' | 'ABIERTOS'>('');
  readonly filtroTipo = signal<TipoLote | ''>('');
  readonly texto = signal('');
  readonly usuario = signal<UsuarioFincore | null>(null);
  private peticion?: Subscription;

  // ── Lote seleccionado ──────────────────────────────────────────────────────
  readonly selId = signal<string | null>(null);
  readonly detalle = signal<LoteDetalle | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly errorDetalle = signal<string | null>(null);
  readonly pestana = signal<PestanaLote>('pagos');
  readonly filtroPago = signal<EstadoPago | ''>('');
  readonly textoPago = signal('');
  readonly pagina = signal(0);
  readonly trabajando = signal(false);
  readonly plantillas = signal<Plantilla[]>([]);
  readonly plantillaSel = signal('');
  private detalle$ = new Subject<string | null>();

  // ── Envío Bre-B del lote abierto ───────────────────────────────────────────
  readonly breb = signal<EstadoBreB | null>(null);
  readonly cargandoBreB = signal(false);
  readonly errorBreB = signal<string | null>(null);
  readonly ultimoBreB = signal<UltimoBreB | null>(null);
  private breb$ = new Subject<string | null>();

  // ── Asistentes y diálogos ──────────────────────────────────────────────────
  readonly asistente = signal<Asistente | null>(null);
  readonly liquidaciones = signal<LiquidacionNomina[]>([]);
  readonly cuentas = signal<CuentaBanco[]>([]);
  readonly creando = signal(false);
  readonly libre = signal<LoteLibre | null>(null);
  readonly respuesta = signal<Map<string, MarcaRespuesta> | null>(null);
  readonly restoPagado = signal(true);
  readonly textoRespuesta = signal('');
  readonly pegado = signal('');
  readonly modoPegado = signal<'RECHAZADA' | 'PAGADA'>('RECHAZADA');
  readonly registrando = signal(false);

  // ── Derivados ──────────────────────────────────────────────────────────────
  readonly kpis = computed(() => {
    const ls = this.lotes();
    const r = this.ctx.rangoPeriodo();
    const por = (e: EstadoLote) => ls.filter(l => l.estado === e);
    const enAprob = por('EN_APROBACION');
    const puedo = enAprob.filter(l => l.puedo_aprobar).length;
    // «Esperando al banco»: enviados y pagados parciales con pagos sin respuesta (admiten otra entrega).
    const esperando = ls.filter(l => l.estado === 'ENVIADO' || (l.estado === 'PAGADO_PARCIAL' && l.pendientes > 0));
    const pagadosMes = ls.filter(l => l.pagado > 0 && l.fecha_pago && l.fecha_pago >= r.desde && l.fecha_pago <= r.hasta);
    // Excluidos y rechazados que siguen sin cobrar: los del último lote de cada liquidación (o de cada lote libre).
    const liq = estadosPagoPorLiquidacion(ls);
    const porPagar = [...liq.values()].reduce((a, e) => a + (e.situacion === 'PENDIENTES' ? e.porPagar : e.situacion === 'EN_CURSO' ? Number(e.lote?.excluidos ?? 0) : 0), 0)
      + ls.filter(l => !l.origen_ref && l.estado !== 'ANULADO').reduce((a, l) => a + l.excluidos + l.rechazadas, 0);
    return {
      porAprobar: enAprob.length, puedo, totalPorAprobar: sumar(enAprob.map(l => l.total)),
      porEnviar: por('APROBADO').length, totalPorEnviar: sumar(por('APROBADO').map(l => l.total)),
      enviados: esperando.length, totalEnviados: sumar(esperando.map(l => sumar([l.total, -l.pagado]))),
      pagadoMes: sumar(pagadosMes.map(l => l.pagado)), lotesMes: pagadosMes.length,
      excluidos: porPagar,
    };
  });

  readonly visibles = computed(() => {
    const e = this.filtroEstado(), t = this.filtroTipo(), q = normalizar(this.texto());
    return this.lotes().filter(l => (!e || (e === 'ABIERTOS' ? ['EN_APROBACION', 'APROBADO', 'ENVIADO'].includes(l.estado) : l.estado === e))
      && (!t || l.tipo === t)
      && (!q || normalizar(`${l.numero} ${l.descripcion} ${l.banco_nombre ?? ''} ${l.cuenta_numero ?? ''} ${l.creado_por ?? ''} ${l.canal === 'BRE_B' ? 'Bre-B' : ''}`).includes(q)));
  });

  readonly totalesVisibles = computed(() => ({ total: sumar(this.visibles().map(l => l.total)), ordenes: this.visibles().reduce((a, l) => a + l.ordenes, 0) }));

  readonly pagosFiltrados = computed(() => {
    const d = this.detalle();
    if (!d) return [];
    const e = this.filtroPago(), q = normalizar(this.textoPago());
    return d.pagos.filter(p => (!e || p.estado === e)
      && (!q || normalizar(`${p.referencia} ${p.beneficiario ?? ''} ${p.documento ?? ''} ${p.cuenta_numero ?? ''} ${p.banco_nombre ?? ''} ${p.motivo ?? ''}`).includes(q)));
  });

  readonly paginas = computed(() => Math.max(1, Math.ceil(this.pagosFiltrados().length / POR_PAGINA)));
  readonly pagosPagina = computed(() => { const i = Math.min(this.pagina(), this.paginas() - 1) * POR_PAGINA; return this.pagosFiltrados().slice(i, i + POR_PAGINA); });
  readonly totalPagosFiltrados = computed(() => sumar(this.pagosFiltrados().map(p => p.valor)));
  readonly totalExcluidos = computed(() => sumar((this.detalle()?.excluidos ?? []).map(x => num(x.valor))));

  /** Ciclo del lote: qué está hecho, qué sigue y quién falta. */
  readonly pasos = computed(() => {
    const d = this.detalle();
    if (!d) return [];
    const anulado = d.estado === 'ANULADO';
    const breb = d.canal === 'BRE_B';
    const quien = breb ? 'proveedor' : 'banco';
    const aprobado = ['APROBADO', 'ENVIADO', 'PAGADO', 'PAGADO_PARCIAL'].includes(d.estado);
    const enviado = ['ENVIADO', 'PAGADO', 'PAGADO_PARCIAL'].includes(d.estado) || !!d.archivo_nombre;
    const pendientes = d.pagos.filter(p => p.estado === 'PENDIENTE').length;
    const respondido = (d.estado === 'PAGADO' || d.estado === 'PAGADO_PARCIAL') && pendientes === 0;
    const entregas = d.comprobantes.length;
    const faltan = Math.max(0, d.aprobaciones_requeridas - d.aprobaciones.length);
    const ya = [...new Set([d.creado_por, ...d.aprobaciones.map(a => a.nombre)].filter(Boolean))].join(', ');
    type Estado = 'hecho' | 'actual' | 'pendiente' | 'anulado';
    const est = (hecho: boolean, actual: boolean): Estado => (hecho ? 'hecho' : anulado ? 'anulado' : actual ? 'actual' : 'pendiente');
    return [
      { titulo: 'Creado', icono: 'post_add', estado: 'hecho' as Estado, detalle: `${d.creado_por ?? '—'} · ${fechaHora(d.creado_en)}` },
      { titulo: `Aprobaciones ${d.aprobaciones.length}/${d.aprobaciones_requeridas}`, icono: 'how_to_reg', estado: est(aprobado, d.estado === 'EN_APROBACION'),
        detalle: aprobado ? d.aprobaciones.map(a => a.nombre ?? a.ref).join(' · ') || 'Aprobado'
          : `Falta${faltan === 1 ? '' : 'n'} ${faltan} aprobaci${faltan === 1 ? 'ón' : 'ones'}: cualquier persona distinta de quien lo preparó y de quien ya aprobó (${ya || '—'})` },
      breb
        ? { titulo: 'Envío por Bre-B', icono: 'bolt', estado: est(enviado, d.estado === 'APROBADO'),
          detalle: enviado ? `Proveedor ${proveedorBreB(d.plantilla_codigo) ?? '—'} · cada pago a la llave de su beneficiario`
            : aprobado ? 'Envíelo por Bre-B: cada pago sale a la llave activa de su beneficiario' : 'Se envía con el lote aprobado' }
        : { titulo: 'Archivo al banco', icono: 'description', estado: est(enviado, d.estado === 'APROBADO'),
          detalle: d.archivo_nombre ? `${d.plantilla_codigo ?? ''} · ${d.archivo_nombre}` : aprobado ? 'Genérelo con la plantilla del banco' : 'Se genera con el lote aprobado' },
      { titulo: entregas > 1 ? `Respuesta del ${quien} · ${entregas} entregas` : `Respuesta del ${quien}`, icono: 'mark_email_read',
        estado: est(respondido, d.estado === 'ENVIADO' || (d.estado === 'PAGADO_PARCIAL' && pendientes > 0)),
        detalle: (d.estado === 'PAGADO' || d.estado === 'PAGADO_PARCIAL') && !(breb && pendientes) ? this.resumenRespuesta(d)
          : breb && (d.estado === 'ENVIADO' || d.estado === 'PAGADO_PARCIAL') ? `${pendientes} pago(s) sin respuesta final: «Actualizar Bre-B» le pregunta al proveedor`
          : d.estado === 'ENVIADO' ? 'Registre qué pagó y qué rechazó el banco (puede ser en varias entregas)'
          : breb ? 'Cuando el proveedor responda cada pago' : 'Cuando el banco procese el archivo' },
      { titulo: entregas > 1 ? `Contabilizado · ${entregas} CE` : 'Contabilizado', icono: 'receipt_long', estado: est(entregas > 0 && pendientes === 0, entregas > 0 && pendientes > 0),
        detalle: entregas ? `${entregas} comprobante(s) CE: débito al pasivo de cada pagado, crédito al banco${pendientes ? ' · faltan entregas' : ''}` : 'Un comprobante CE por cada entrega con pagos' },
    ];
  });

  /** Por qué no puedo aprobar (null = puedo o no aplica). */
  readonly motivoNoAprobar = computed<string | null>(() => {
    const d = this.detalle();
    if (!d || d.estado !== 'EN_APROBACION' || d.puedo_aprobar) return null;
    const yo = this.usuario()?.ref;
    if (yo && d.creado_por_ref === yo) return 'Usted preparó este lote: lo aprueba otra persona (segregación de funciones).';
    if (yo && d.aprobaciones.some(a => a.ref === yo)) return 'Usted ya lo aprobó: falta otra persona.';
    return 'No puede aprobar este lote.';
  });

  readonly faltantesAprob = computed(() => {
    const d = this.detalle();
    return d && d.estado === 'EN_APROBACION' ? Array.from({ length: Math.max(0, d.aprobaciones_requeridas - d.aprobaciones.length) }, (_, i) => i) : [];
  });

  /** Las del selector, más aquella con la que ya salió el lote si no está entre ellas (una nativa del conector). */
  readonly plantillasLote = computed(() => {
    const cod = this.detalle()?.plantilla_codigo;
    return cod && !this.plantillas().some(p => p.codigo === cod) ? [...this.plantillas(), { ...PLANTILLA_CONECTOR, codigo: cod, nombre: cod }] : this.plantillas();
  });
  readonly plantillaActual = computed(() => this.plantillasLote().find(p => p.codigo === this.plantillaSel()) ?? null);

  readonly pagoPorLiquidacion = computed(() => estadosPagoPorLiquidacion(this.lotes()));

  /** Lote de nómina cerrado con rechazados o excluidos y sin otro lote en curso: se puede pagar un complementario. */
  readonly complementoPosible = computed(() => {
    const d = this.detalle();
    if (!d || d.tipo !== 'NOMINA' || !d.origen_ref) return false;
    const e = this.pagoPorLiquidacion().get(d.origen_ref);
    return e?.situacion === 'PENDIENTES' && e.lote?.id === d.id;
  });

  /** Pagos sin respuesta del banco en el lote abierto (admite otra entrega). */
  readonly pendientesLote = computed(() => (this.detalle()?.pagos ?? []).filter(p => p.estado === 'PENDIENTE').length);
  readonly respondible = computed(() => {
    const d = this.detalle();
    // En Bre-B la respuesta la da el proveedor («Actualizar Bre-B»): marcarla a mano podría rechazar un pago incierto que sí llegó.
    return !!d && d.canal !== 'BRE_B' && (d.estado === 'ENVIADO' || (d.estado === 'PAGADO_PARCIAL' && this.pendientesLote() > 0));
  });

  /** El lote abierto paga a llaves Bre-B: sin archivo ni plantilla. */
  readonly esBreB = computed(() => this.detalle()?.canal === 'BRE_B');

  /** Enviado (o pagado en parte) con pagos sin respuesta final: se le pregunta al proveedor. */
  readonly puedeActualizarBreB = computed(() => {
    const d = this.detalle();
    return !!d && d.canal === 'BRE_B' && ['ENVIADO', 'PAGADO_PARCIAL'].includes(d.estado) && this.pendientesLote() > 0;
  });

  /** Resumen del envío Bre-B por estado, en un orden fijo. */
  readonly resumenBreB = computed(() => {
    const r = this.breb()?.resumen ?? {};
    const claves = [...ORDEN_BREB.filter(k => r[k]), ...Object.keys(r).filter(k => !ORDEN_BREB.includes(k) && r[k])];
    return claves.map(k => ({ estado: k, n: r[k], info: estadoBreB(k) }));
  });
  readonly nInciertas = computed(() => this.breb()?.resumen['INCIERTA'] ?? 0);
  readonly hayInciertas = computed(() => this.nInciertas() > 0);
  readonly ultimoBreBLote = computed(() => {
    const u = this.ultimoBreB();
    return u && u.loteId === this.detalle()?.id ? u : null;
  });

  /** Una fila por CE (entrega): cuántos pagos y cuánto pagó. */
  readonly entregas = computed(() => {
    const d = this.detalle();
    if (!d) return [];
    return d.comprobantes.map((id, i) => {
      const ps = d.pagos.filter(p => p.entry_id === id);
      return { id, n: i + 1, pagos: ps.length, valor: sumar(ps.map(p => p.valor)) };
    });
  });

  readonly asistenteRun = computed(() => {
    const a = this.asistente();
    return a?.runPk ? this.liquidaciones().find(l => l.id === a.runPk) ?? null : null;
  });

  readonly asistenteCuenta = computed(() => {
    const a = this.asistente();
    return a ? this.cuentas().find(c => c.id === a.cuentaId) ?? null : null;
  });

  readonly totalLibre = computed(() => sumar((this.libre()?.ordenes ?? []).map(o => leer(o.valor))));
  readonly faltantesLibre = computed(() => {
    const l = this.libre();
    if (!l) return [];
    const out: string[] = [];
    if (!l.descripcion.trim()) out.push('descripción');
    if (!l.cuentaId) out.push('cuenta bancaria');
    if (!l.ordenes.length) out.push('al menos un pago');
    l.ordenes.forEach((o, i) => {
      if (!o.terceroId) out.push(`tercero del pago ${i + 1}`);
      if (!(leer(o.valor) > 0)) out.push(`valor del pago ${i + 1}`);
      if (!o.cuenta) out.push(`cuenta del pago ${i + 1}`);
    });
    return out;
  });

  readonly pendientesRespuesta = computed(() => {
    const d = this.detalle();
    const q = normalizar(this.textoRespuesta());
    return (d?.pagos ?? []).filter(p => p.estado === 'PENDIENTE' && (!q || normalizar(`${p.referencia} ${p.beneficiario ?? ''} ${p.documento ?? ''} ${p.cuenta_numero ?? ''}`).includes(q)));
  });

  readonly resumenRespuestaDlg = computed(() => {
    const d = this.detalle(), m = this.respuesta();
    if (!d || !m) return null;
    const pend = d.pagos.filter(p => p.estado === 'PENDIENTE');
    const ef = (ref: string) => this.efectivo(m.get(ref));
    const rech = pend.filter(p => ef(p.referencia) === 'RECHAZADA');
    const pagadas = pend.filter(p => ef(p.referencia) === 'PAGADA');
    const quedan = pend.filter(p => ef(p.referencia) === 'SIN').length;
    const sinMotivo = rech.filter(p => !m.get(p.referencia)?.motivo.trim()).length;
    return {
      pendientes: pend.length, rechazadas: rech.length, valorRechazado: sumar(rech.map(p => p.valor)),
      pagadas: pagadas.length, valorPagado: sumar(pagadas.map(p => p.valor)), quedan, sinMotivo,
    };
  });

  constructor() {
    this.detalle$.pipe(
      switchMap(id => {
        if (!id) return of({ d: null as LoteDetalle | null, e: null as string | null });
        this.cargandoDetalle.set(true);
        return this.api.pagosLote(id).pipe(
          map(d => ({ d: normalizarDetalle(d), e: null as string | null })),
          catchError(e => of({ d: null as LoteDetalle | null, e: mensajeError(e, 'No se pudo cargar el lote') })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(({ d, e }) => {
      this.cargandoDetalle.set(false);
      this.errorDetalle.set(e);
      if (d?.id !== this.detalle()?.id) { this.breb.set(null); this.errorBreB.set(null); }
      this.detalle.set(d);
      // El estado por orden de un lote Bre-B se lee cada vez que se lee el lote; otro canal no lo tiene.
      this.breb$.next(d?.canal === 'BRE_B' ? d.id : null);
      if (d && d.canal !== 'BRE_B' && this.pestana() === 'breb') this.pestana.set('pagos');
      this.pagina.set(0);
      this.filtroPago.set('');
      this.textoPago.set('');
      if (d) {
        // Cada lote con la suya: la selección de uno no pasa al siguiente.
        this.plantillaSel.set(d.plantilla_codigo ?? '');
        if (d.excluidos.length && this.pestana() === 'excluidos') { /* se mantiene */ } else if (!d.pagos.length && d.excluidos.length) this.pestana.set('excluidos');
      }
    });

    this.breb$.pipe(
      switchMap(id => {
        if (!id) return of({ b: null as EstadoBreB | null, e: null as string | null });
        this.cargandoBreB.set(true);
        return this.api.bancosEstadoBreB(id).pipe(
          map(b => ({ b: normalizarBreB(b), e: null as string | null })),
          catchError(e => of({ b: null as EstadoBreB | null, e: mensajeError(e, 'No se pudo leer el envío Bre-B') })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(({ b, e }) => {
      this.cargandoBreB.set(false);
      this.breb.set(b);
      this.errorBreB.set(e);
    });

    this.api.estado().subscribe({ next: e => this.usuario.set((e['usuario'] as UsuarioFincore | undefined) ?? null), error: () => {} });

    // ?run=<run_pk> abre el asistente de dispersión con esa liquidación; ?lote=<id> abre ese lote.
    let primeraVez = true;
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const run = q.get('run'), lote = q.get('lote');
      if (lote) this.pedido = lote;
      if (run) setTimeout(() => this.abrirAsistente(run), primeraVez ? 400 : 0);
      if (!primeraVez && lote && this.lotes().length) this.abrirLote(lote);
      primeraVez = false;
    });

    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        this.selId.set(null);
        this.detalle.set(null);
        this.cargar();
        this.api.pagosPlantillas().subscribe({
          next: ps => this.plantillas.set([PLANTILLA_CONECTOR, ...(ps as unknown as Plantilla[]).map(p => ({ ...p, definida: !!Number(p.definida) || p.definida === true }))]),
          error: () => this.plantillas.set([PLANTILLA_CONECTOR]),
        });
      });
    });

    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  private pedido: string | null = null;

  // ── Carga ──────────────────────────────────────────────────────────────────

  cargar(seleccionar?: string): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = this.api.pagosLotes().subscribe({
      next: ls => {
        const lista = (ls as unknown as Lote[]).map(l => ({ ...l, total: num(l.total), ordenes: num(l.ordenes), aprobaciones: num(l.aprobaciones),
          excluidos: num(l.excluidos), aprobaciones_requeridas: num(l.aprobaciones_requeridas) || 2, pagado: num(l.pagado), pendientes: num(l.pendientes),
          rechazadas: num(l.rechazadas), comprobantes: num(l.comprobantes), puedo_aprobar: !!l.puedo_aprobar }));
        this.lotes.set(lista);
        this.cargando.set(false);
        const pedido = this.pedido;
        this.pedido = null;
        const id = seleccionar ?? pedido ?? this.selId();
        const elegido = lista.find(l => l.id === id)
          ?? lista.find(l => l.estado === 'EN_APROBACION' || l.estado === 'APROBADO' || l.estado === 'ENVIADO') ?? lista[0] ?? null;
        this.seleccionar(elegido?.id ?? null, true);
        if (pedido && elegido?.id === pedido) this.irAlDetalle();
      },
      error: e => { this.error.set(mensajeError(e, 'No se pudieron cargar los lotes de pago')); this.cargando.set(false); },
    });
  }

  seleccionar(id: string | null, forzar = false): void {
    if (!forzar && id === this.selId()) return;
    this.selId.set(id);
    this.detalle$.next(id);
  }

  abrirLote(id: string): void {
    this.seleccionar(id, true);
    this.irAlDetalle();
  }

  private irAlDetalle(): void {
    setTimeout(() => this.host.nativeElement.querySelector('.pm-detalle')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80);
  }

  teclaLote(ev: KeyboardEvent, id: string): void {
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); this.abrirLote(id); }
  }

  private recargarTodo(id: string): void {
    this.cargar(id);
    this.ctx.avisarCambios();
  }

  // ── Acciones del lote ──────────────────────────────────────────────────────

  async aprobar(): Promise<void> {
    const d = this.detalle();
    if (!d || !d.puedo_aprobar || this.trabajando()) return;
    const r = await Swal.fire({
      title: `Aprobar ${escapar(d.numero)}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.6">
        <div>${escapar(d.descripcion)}</div>
        <div><b>${d.ordenes}</b> pagos por <b>${pesos(d.total)}</b> desde ${escapar(d.banco_nombre ?? '')} ${escapar(d.cuenta_numero ?? '')}</div>
        ${d.excluidos.length ? `<div style="color:#B45309">${d.excluidos.length} beneficiario(s) excluido(s) por ${pesos(this.totalExcluidos())}: no se pagan en este lote.</div>` : ''}
        <div style="margin-top:8px;opacity:.8;font-size:12.5px">Aprobación ${d.aprobaciones.length + 1} de ${d.aprobaciones_requeridas}.
        ${d.aprobaciones.length + 1 >= d.aprobaciones_requeridas ? (d.canal === 'BRE_B' ? 'Con esta, el lote queda listo para enviarlo por Bre-B.' : 'Con esta, el lote queda listo para generar el archivo del banco.') : 'Después falta otra persona.'}</div></div>`,
      icon: 'question', showCancelButton: true, confirmButtonText: 'Aprobar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.pagosAprobar(d.id).subscribe({
      next: res => {
        this.trabajando.set(false);
        const nd = normalizarDetalle(res);
        this.detalle.set(nd);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2400, showConfirmButton: false,
          title: nd.estado === 'APROBADO' ? `${nd.numero} aprobado: ${nd.canal === 'BRE_B' ? 'envíelo por Bre-B' : 'genere el archivo'}` : `Aprobación registrada (${nd.aprobaciones.length}/${nd.aprobaciones_requeridas})` });
        this.recargarTodo(nd.id);
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo aprobar', text: mensajeError(e) }); },
    });
  }

  async generarArchivo(): Promise<void> {
    const d = this.detalle(), p = this.plantillaActual();
    if (!d || !p || this.trabajando()) return;
    if (!this.plantillaUsable(p)) {
      void Swal.fire({ icon: 'info', title: 'Plantilla pendiente', text: this.razonPlantilla(p) });
      return;
    }
    // Validación previa: lo que el banco devolvería, antes de generar nada.
    this.trabajando.set(true);
    let v: ValidacionLote | null = null;
    let errorValidacion: string | null = null;
    try {
      v = await firstValueFrom(this.api.bancosLoteValidacion(d.id));
    } catch (e) {
      errorValidacion = mensajeError(e, 'No se pudo hacer la validación previa');
    }
    this.trabajando.set(false);
    const errores = v?.errores ?? [], advertencias = v?.advertencias ?? [];
    if (!p.codigo && v?.plantilla_motivo) {
      void Swal.fire({ icon: 'info', title: 'Plantilla pendiente', text: `${v.plantilla_codigo}: ${v.plantilla_motivo}` });
      return;
    }
    if (errores.length) {
      void Swal.fire({
        icon: 'error', title: `${escapar(d.numero)} no se puede generar`,
        html: `<div style="text-align:left;font-size:13.5px">La validación previa encontró ${errores.length} error(es). Corríjalos primero:${listaHallazgos(errores, escapar)}</div>`,
      });
      return;
    }
    const validacionHtml = errorValidacion
      ? `<div style="margin-top:8px;color:#B45309;font-size:13px">${escapar(errorValidacion)}. El servidor la repite al generar.</div>`
      : advertencias.length
        ? `<div style="margin-top:8px;color:#B45309;font-size:13px"><b>La validación previa dejó ${advertencias.length} advertencia(s)</b>${listaHallazgos(advertencias, escapar)}</div>`
        : '<div style="margin-top:8px;color:#15803D;font-size:13px">Validación previa sin hallazgos.</div>';
    const pend = d.pagos.filter(x => x.estado === 'PENDIENTE');
    const r = await Swal.fire({
      title: `${d.archivo_nombre ? 'Regenerar' : 'Generar'} archivo · ${escapar(d.numero)}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.6">
        <div>Plantilla <b>${escapar(p.codigo ? p.nombre : v?.plantilla_codigo ?? p.nombre)}</b>${p.formato ? ` (${escapar(p.formato)} .${escapar(p.extension)})` : ''}</div>
        <div><b>${pend.length}</b> pagos pendientes por <b>${pesos(sumar(pend.map(x => x.valor)))}</b></div>
        ${validacionHtml}
        <div style="margin-top:8px;opacity:.8;font-size:12.5px">El lote queda <b>ENVIADO</b>: cargue el archivo en el portal del banco y, cuando responda, registre qué pagó.</div></div>`,
      icon: advertencias.length ? 'warning' : 'question',
      ...(advertencias.length ? {
        input: 'checkbox' as const, inputValue: 0, inputPlaceholder: 'Revisé las advertencias y acepto generar el archivo así',
        inputValidator: (x: unknown) => (!x ? 'Para continuar debe aceptar las advertencias' : null),
      } : {}),
      showCancelButton: true, confirmButtonText: 'Generar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.enviarArchivo(d, p, advertencias.length > 0);
  }

  private enviarArchivo(d: LoteDetalle, p: Plantilla, aceptarAdvertencias: boolean): void {
    this.trabajando.set(true);
    this.api.pagosGenerarArchivo(d.id, p.codigo || null, aceptarAdvertencias).subscribe({
      next: res => {
        this.trabajando.set(false);
        const nd = normalizarDetalle(res);
        this.detalle.set(nd);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, title: `Archivo ${nd.archivo_nombre} generado` });
        this.recargarTodo(nd.id);
      },
      error: async e => {
        this.trabajando.set(false);
        if (pideAceptarAdvertencias(e) && !aceptarAdvertencias) {
          // Aparecieron después de la validación (o no se pudo hacer): se reintenta solo con aceptación explícita.
          const c = await Swal.fire({
            icon: 'warning', title: 'El lote tiene advertencias', text: mensajeError(e),
            input: 'checkbox', inputValue: 0, inputPlaceholder: 'Revisé las advertencias y acepto generar el archivo así',
            inputValidator: x => (!x ? 'Para continuar debe aceptar las advertencias' : null),
            showCancelButton: true, confirmButtonText: 'Generar de todas formas', cancelButtonText: 'Cancelar',
          });
          if (c.isConfirmed) this.enviarArchivo(d, p, true);
          return;
        }
        if (codigoError(e) === 'CANAL') { void this.avisoCanal(e, 'No se generó el archivo', d.id); return; }
        void Swal.fire({ icon: 'warning', title: 'No se pudo generar el archivo', text: mensajeError(e) });
      },
    });
  }

  /** El lote va o está en el banco por API: su estado se maneja desde «Lotes en el banco». */
  private async avisoCanal(e: unknown, titulo: string, id: string): Promise<void> {
    const r = await Swal.fire({ icon: 'warning', title: titulo, text: mensajeError(e), showCancelButton: true, confirmButtonText: 'Ver el lote en el banco', cancelButtonText: 'Cerrar' });
    if (r.isConfirmed) void this.router.navigate(['/dashboard/contabilidad/lotes-banco'], { queryParams: { lote: id } });
  }

  descargarArchivo(): void {
    const d = this.detalle();
    if (!d?.archivo_nombre) return;
    this.api.pagosArchivo(d.id).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = d.archivo_nombre || `${d.numero}.txt`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: e => void Swal.fire({ icon: 'error', title: 'No se pudo descargar el archivo', text: mensajeError(e) }),
    });
  }

  async anular(): Promise<void> {
    const d = this.detalle();
    if (!d || !this.anulable(d) || this.trabajando()) return;
    const r = await Swal.fire({
      title: `Anular ${escapar(d.numero)}`,
      html: `<span style="font-size:14px">${escapar(d.descripcion)} · ${pesos(d.total)}.<br>${d.estado === 'ENVIADO'
        ? (d.canal === 'BRE_B' ? '<b>Ya se envió por Bre-B:</b> solo se anula si el proveedor ya dio respuesta definitiva de cada pago.' : '<b>El archivo ya se generó:</b> confirme con el banco que no lo procesó.') : 'No se pagará.'}
        ${d.tipo === 'NOMINA' ? '<br>La liquidación queda libre para armar otro lote.' : ''}</span>`,
      input: 'textarea', inputLabel: 'Motivo (queda en la bitácora)', inputPlaceholder: 'Ej.: se cambió la cuenta de origen',
      showCancelButton: true, confirmButtonText: 'Anular', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
      inputValidator: v => (!v?.trim() ? 'Indique el motivo' : null),
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.pagosAnular(d.id, String(r.value).trim()).subscribe({
      next: res => {
        this.trabajando.set(false);
        this.detalle.set(normalizarDetalle(res));
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2000, showConfirmButton: false, title: `${d.numero} anulado` });
        this.recargarTodo(d.id);
      },
      error: async e => {
        this.trabajando.set(false);
        // Anulación atómica: si el lote está en el banco por API, el servidor la niega y explica qué hacer.
        if (codigoError(e) === 'EN_EL_BANCO') { void this.avisoCanal(e, 'No se pudo anular', d.id); return; }
        // Un pago Bre-B sin respuesta definitiva pudo haber salido: se muestra el mensaje del servidor tal cual.
        if (codigoError(e) === 'BRE_B_SIN_RESPUESTA') {
          const c = await Swal.fire({ icon: 'warning', title: 'No se pudo anular', text: mensajeError(e), showCancelButton: this.puedeActualizarBreB(),
            confirmButtonText: this.puedeActualizarBreB() ? 'Actualizar Bre-B' : 'Entendido', cancelButtonText: 'Cerrar' });
          if (c.isConfirmed && this.puedeActualizarBreB()) void this.actualizarBreB();
          return;
        }
        void Swal.fire({ icon: 'warning', title: 'No se pudo anular', text: mensajeError(e) });
      },
    });
  }

  // ── Envío Bre-B ────────────────────────────────────────────────────────────

  /**
   * Lote BRE_B aprobado: validación previa (errores impiden, advertencias se aceptan con la casilla), proveedor de la
   * lista del estado y envío orden por orden. Cada orden lleva su clave: reintentar nunca paga dos veces.
   */
  async enviarBreB(): Promise<void> {
    const d = this.detalle();
    if (!d || d.canal !== 'BRE_B' || d.estado !== 'APROBADO' || this.trabajando()) return;
    this.trabajando.set(true);
    let v: ValidacionLote | null = null;
    let errorValidacion: string | null = null;
    try {
      v = await firstValueFrom(this.api.bancosLoteValidacion(d.id));
    } catch (e) {
      errorValidacion = mensajeError(e, 'No se pudo hacer la validación previa');
    }
    let proveedores: ProveedorCanal[] = this.breb()?.lote_id === d.id ? this.breb()!.proveedores : [];
    if (!proveedores.length) {
      try {
        const b = normalizarBreB(await firstValueFrom(this.api.bancosEstadoBreB(d.id)));
        this.breb.set(b);
        proveedores = b.proveedores;
      } catch { /* sin lista: se informa abajo */ }
    }
    this.trabajando.set(false);
    proveedores = proveedores.filter(p => (p.capacidades ?? []).includes('PAGO_LLAVE'));
    if (!proveedores.length) {
      void Swal.fire({ icon: 'info', title: 'No hay proveedor de pagos inmediatos', text: 'Ningún proveedor configurado ofrece pago a llave: el lote no se puede enviar por Bre-B.' });
      return;
    }
    const errores = v?.errores ?? [], advertencias = v?.advertencias ?? [];
    if (errores.length) {
      void Swal.fire({
        icon: 'error', title: `${escapar(d.numero)} no se puede enviar`,
        html: `<div style="text-align:left;font-size:13.5px">La validación previa encontró ${errores.length} error(es). Corríjalos primero:${listaHallazgos(errores, escapar)}</div>`,
      });
      return;
    }
    const validacionHtml = errorValidacion
      ? `<div style="margin-top:8px;color:#B45309;font-size:13px">${escapar(errorValidacion)}. El servidor la repite al enviar.</div>`
      : advertencias.length
        ? `<div style="margin-top:8px;color:#B45309;font-size:13px"><b>La validación previa dejó ${advertencias.length} advertencia(s)</b>${listaHallazgos(advertencias, escapar)}</div>`
        : '<div style="margin-top:8px;color:#15803D;font-size:13px">Validación previa sin hallazgos.</div>';
    const pend = d.pagos.filter(x => x.estado === 'PENDIENTE');
    const opciones = proveedores.map(p => `<option value="${escapar(p.codigo)}">${escapar(p.nombre)}</option>`).join('');
    const r = await Swal.fire({
      title: `Enviar por Bre-B · ${escapar(d.numero)}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.6">
        <div><b>${pend.length}</b> pagos por <b>${pesos(sumar(pend.map(x => x.valor)))}</b>, cada uno a la llave activa de su beneficiario.</div>
        <label for="pm-breb-proveedor" style="display:block;margin-top:10px;font-size:12.5px;font-weight:700">Proveedor de pagos inmediatos</label>
        <select id="pm-breb-proveedor" class="swal2-select" style="display:block;margin:4px 0 0;width:100%;max-width:100%;font-size:14px">${opciones}</select>
        ${validacionHtml}
        ${advertencias.length ? `<label style="display:flex;gap:8px;align-items:flex-start;margin-top:10px;font-size:13px;cursor:pointer">
          <input type="checkbox" id="pm-breb-acepto" style="margin-top:4px"> Revisé las advertencias y acepto enviar el lote así</label>` : ''}
        <div style="margin-top:8px;opacity:.8;font-size:12.5px">El lote queda <b>ENVIADO</b>. Si un pago no responde o no se sabe si llegó, «Actualizar Bre-B» pregunta antes de
        reenviarlo con la misma clave: nunca se paga dos veces.</div></div>`,
      icon: advertencias.length ? 'warning' : 'question',
      showCancelButton: true, confirmButtonText: 'Enviar por Bre-B', cancelButtonText: 'Cancelar', focusConfirm: false,
      preConfirm: () => {
        const popup = Swal.getPopup();
        const proveedor = (popup?.querySelector('#pm-breb-proveedor') as HTMLSelectElement | null)?.value ?? '';
        const acepto = !!(popup?.querySelector('#pm-breb-acepto') as HTMLInputElement | null)?.checked;
        if (!proveedor) { Swal.showValidationMessage('Elija el proveedor'); return false; }
        if (advertencias.length && !acepto) { Swal.showValidationMessage('Para continuar debe aceptar las advertencias'); return false; }
        return { proveedor };
      },
    });
    if (!r.isConfirmed || !r.value) return;
    this.mandarBreB(d, (r.value as { proveedor: string }).proveedor, advertencias.length > 0, v?.huella_advertencias);
  }

  private mandarBreB(d: LoteDetalle, proveedor: string, aceptarAdvertencias: boolean, huella?: string): void {
    this.trabajando.set(true);
    this.api.bancosEnviarBreB(d.id, proveedor, aceptarAdvertencias, huella).subscribe({
      next: res => { this.trabajando.set(false); this.aplicarResultadoBreB(res, 'envio'); },
      error: async e => {
        this.trabajando.set(false);
        if (pideAceptarAdvertencias(e) && !aceptarAdvertencias) {
          // Aparecieron después de la validación (o no se pudo hacer): se reintenta solo con aceptación explícita.
          const c = await Swal.fire({
            icon: 'warning', title: 'El lote tiene advertencias', text: mensajeError(e),
            input: 'checkbox', inputValue: 0, inputPlaceholder: 'Revisé las advertencias y acepto enviar el lote así',
            inputValidator: x => (!x ? 'Para continuar debe aceptar las advertencias' : null),
            showCancelButton: true, confirmButtonText: 'Enviar de todas formas', cancelButtonText: 'Cancelar',
          });
          if (c.isConfirmed) this.mandarBreB(d, proveedor, true);
          return;
        }
        void Swal.fire({ icon: 'warning', title: 'No se pudo enviar por Bre-B', text: mensajeError(e) });
        this.recargarTodo(d.id);
      },
    });
  }

  /**
   * Pregunta al proveedor por lo pendiente o incierto y reenvía, con la misma clave, lo que nunca salió. Lo que la
   * validación de hoy detiene con advertencias solo sale si una persona las acepta: entonces se repite aceptando.
   */
  async actualizarBreB(aceptarAdvertencias = false, huella?: string): Promise<void> {
    const d = this.detalle();
    if (!d || !this.puedeActualizarBreB() || this.trabajando()) return;
    this.trabajando.set(true);
    let res: ResultadoBreB;
    try {
      res = await firstValueFrom(this.api.bancosActualizarBreB(d.id, aceptarAdvertencias, huella));
    } catch (e) {
      this.trabajando.set(false);
      void Swal.fire({ icon: 'warning', title: 'No se pudo actualizar el envío Bre-B', text: mensajeError(e) });
      return;
    }
    this.trabajando.set(false);
    const r = this.aplicarResultadoBreB(res, 'actualizacion');
    if (!r.requiere_aceptar || aceptarAdvertencias) return;
    const c = await Swal.fire({
      icon: 'warning', title: 'Hay pagos que esperan su aceptación',
      html: `<div style="text-align:left;font-size:13.5px">Estos pagos no salieron. Los detenidos por una advertencia de hoy salen si usted la acepta;
        los detenidos por un error, no:${listaDetenidas(r.detenidas)}${avisoDiscrepancias(r.discrepancias)}</div>`,
      input: 'checkbox', inputValue: 0, inputPlaceholder: 'Revisé las advertencias y acepto enviar esos pagos así',
      inputValidator: x => (!x ? 'Para continuar debe aceptar las advertencias' : null),
      showCancelButton: true, confirmButtonText: 'Aceptar y enviar', cancelButtonText: 'Ahora no',
    });
    if (c.isConfirmed) await this.actualizarBreB(true, r.huella_advertencias);
  }

  /** Una orden que se sabe que no salió: sin operación con el proveedor, o con una que él rechazó o venció. */
  noSalio(o: OrdenBreB): boolean {
    return o.estado_orden === 'PENDIENTE' && (!o.estado_operacion || o.estado_operacion === 'RECHAZADA' || o.estado_operacion === 'VENCIDA');
  }

  /**
   * Da por no pagada una orden que nunca salió (p. ej. su destino cambió y ya no es pagable): queda RECHAZADA y su pasivo
   * sigue abierto para pagarla en otro lote. Lo que salió o pudo salir solo lo resuelve el proveedor (el servidor lo impide).
   */
  async darPorNoPagada(o: OrdenBreB): Promise<void> {
    const d = this.detalle();
    if (!d || !this.noSalio(o) || this.trabajando()) return;
    const c = await Swal.fire({
      icon: 'question', title: `Dar por no pagada · ${escapar(o.referencia)}`,
      html: `<div style="text-align:left;font-size:13.5px">${escapar(o.beneficiario ?? 'El beneficiario')} · ${pesos(o.valor)}. Esta orden no salió al proveedor:
        queda rechazada y se le sigue debiendo, para pagarla en otro lote.</div>`,
      input: 'text', inputPlaceholder: 'Motivo (obligatorio)',
      inputValidator: (x: unknown) => (!String(x ?? '').trim() ? 'Escriba el motivo' : null),
      showCancelButton: true, confirmButtonText: 'Dar por no pagada', cancelButtonText: 'Cancelar',
    });
    if (!c.isConfirmed) return;
    this.trabajando.set(true);
    try {
      await firstValueFrom(this.api.pagosRespuesta(d.id, [{ referencia: o.referencia, pagada: false, motivo: String(c.value).trim() }], false));
      this.recargarTodo(d.id);
      this.consultarBreB();
    } catch (e) {
      void Swal.fire({ icon: 'warning', title: 'No se pudo dar por no pagada', text: mensajeError(e) });
    } finally {
      this.trabajando.set(false);
    }
  }

  /** Vuelve a leer el estado por orden (no le pregunta nada al proveedor). */
  consultarBreB(): void {
    const d = this.detalle();
    if (d?.canal === 'BRE_B') this.breb$.next(d.id);
  }

  private aplicarResultadoBreB(res: ResultadoBreB, accion: 'envio' | 'actualizacion'): ResumenBreB {
    const nd = normalizarDetalle(res);
    const r = normalizarResumenBreB(res.bre_b);
    this.detalle.set(nd);
    this.ultimoBreB.set({ loteId: nd.id, accion, r, advertencias: Array.isArray(res.advertencias) ? res.advertencias.map(String) : [], en: new Date().toISOString() });
    this.pestana.set('breb');
    const sinFinal = r.pendientes + r.inciertas;
    // Una contradicción del proveedor no se tapa con un aviso que se va solo (si hay aceptación pendiente, va en ese diálogo).
    if (r.discrepancias.length && !r.requiere_aceptar) {
      void Swal.fire({ icon: 'warning', title: 'El proveedor contradice lo registrado',
        html: `<div style="text-align:left;font-size:13.5px">${avisoDiscrepancias(r.discrepancias)}</div>` });
      this.recargarTodo(nd.id);
      return r;
    }
    void Swal.fire({ toast: true, position: 'bottom-end', icon: r.inciertas || r.no_enviadas ? 'warning' : 'success', timer: 3200, showConfirmButton: false,
      title: `${nd.numero}: ${r.resueltas} resuelta(s)${sinFinal ? ` · ${sinFinal} sin respuesta final` : ''}${r.no_enviadas ? ` · ${r.no_enviadas} sin salir` : ''}` });
    this.recargarTodo(nd.id);
    return r;
  }

  // ── Respuesta del banco ────────────────────────────────────────────────────

  abrirRespuesta(): void {
    const d = this.detalle();
    if (!d || !this.respondible()) return;
    this.respuesta.set(new Map(d.pagos.filter(p => p.estado === 'PENDIENTE').map(p => [p.referencia, { estado: 'AUTO' as EstadoMarca, motivo: '' }])));
    this.restoPagado.set(true);
    this.textoRespuesta.set('');
    this.pegado.set('');
  }

  cerrarRespuesta(): void {
    this.respuesta.set(null);
  }

  marcar(ref: string, cambio: Partial<MarcaRespuesta>): void {
    this.respuesta.update(m => {
      if (!m) return m;
      const n = new Map(m);
      const a = n.get(ref) ?? { estado: 'AUTO' as EstadoMarca, motivo: '' };
      n.set(ref, { ...a, ...cambio });
      return n;
    });
  }

  /** Estado que tendrá el pago al registrar: explícito, o según «el resto se pagó». */
  efectivo(m: MarcaRespuesta | undefined): 'PAGADA' | 'RECHAZADA' | 'SIN' {
    if (m?.estado === 'PAGADA' || m?.estado === 'RECHAZADA') return m.estado;
    return this.restoPagado() ? 'PAGADA' : 'SIN';
  }

  /** «referencia[;motivo]» por línea: marca esas como rechazadas (o como pagadas, según el modo). */
  aplicarPegado(): void {
    const m = this.respuesta();
    if (!m) return;
    const lineas = this.pegado().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const n = new Map(m);
    let marcadas = 0;
    const desconocidas: string[] = [];
    for (const l of lineas) {
      const [ref, ...resto] = l.split(/[;\t,]/);
      const r = ref.trim();
      if (!n.has(r)) { desconocidas.push(r); continue; }
      n.set(r, this.modoPegado() === 'RECHAZADA' ? { estado: 'RECHAZADA', motivo: resto.join(' ').trim() || n.get(r)?.motivo || '' } : { estado: 'PAGADA', motivo: '' });
      marcadas++;
    }
    this.respuesta.set(n);
    this.pegado.set('');
    void Swal.fire({ toast: true, position: 'bottom-end', icon: desconocidas.length ? 'warning' : 'success', timer: 3200, showConfirmButton: false,
      title: `${marcadas} marcada(s) como ${this.modoPegado() === 'RECHAZADA' ? 'rechazadas' : 'pagadas'}${desconocidas.length ? ` · ${desconocidas.length} referencia(s) no están pendientes en el lote` : ''}` });
  }

  async registrarRespuesta(): Promise<void> {
    const d = this.detalle(), m = this.respuesta(), r = this.resumenRespuestaDlg();
    if (!d || !m || !r || this.registrando()) return;
    if (r.sinMotivo) {
      void Swal.fire({ icon: 'info', title: 'Falta el motivo', text: `Indique el motivo de ${r.sinMotivo} rechazo(s): queda en la bitácora y en el reporte al beneficiario.` });
      return;
    }
    const c = await Swal.fire({
      title: 'Registrar la respuesta del banco',
      html: `<div style="text-align:left;font-size:14px;line-height:1.6">
        <div>Pagadas: <b>${r.pagadas}</b> por <b>${pesos(r.valorPagado)}</b></div>
        <div>Rechazadas: <b>${r.rechazadas}</b> por ${pesos(r.valorRechazado)}</div>
        ${r.quedan ? `<div style="color:#B45309">Quedan ${r.quedan} sin respuesta: el lote queda PAGADO PARCIAL y podrá registrarlas en otra entrega.</div>` : ''}
        <div style="margin-top:8px;opacity:.85;font-size:12.5px">Se contabiliza <b>un comprobante CE para esta entrega</b>${d.comprobantes.length ? ` (el n.º ${d.comprobantes.length + 1} del lote)` : ''}: débito al pasivo de cada beneficiario pagado
        y crédito a la cuenta ${escapar(d.cuenta_contable ?? '')} (${escapar(d.banco_nombre ?? '')}) por ${pesos(r.valorPagado)}, lo que debe aparecer en el extracto.</div></div>`,
      icon: 'question', showCancelButton: true, confirmButtonText: 'Registrar y contabilizar', cancelButtonText: 'Volver',
    });
    if (!c.isConfirmed) return;
    // Explícitas: pagadas y rechazadas (con motivo); las AUTO las decide «el resto se pagó».
    const respuestas = [...m.entries()].filter(([, v]) => v.estado !== 'AUTO')
      .map(([referencia, v]) => ({ referencia, pagada: v.estado === 'PAGADA', motivo: v.estado === 'RECHAZADA' ? v.motivo.trim() || null : null }));
    this.registrando.set(true);
    this.api.pagosRespuesta(d.id, respuestas, this.restoPagado()).subscribe({
      next: res => {
        this.registrando.set(false);
        this.respuesta.set(null);
        const nd = normalizarDetalle(res);
        this.detalle.set(nd);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 3000, showConfirmButton: false,
          title: `${nd.numero}: ${this.estadoTexto(nd.estado).toLowerCase()}${r.pagadas ? ` · CE n.º ${nd.comprobantes.length} contabilizado` : ''}` });
        this.recargarTodo(nd.id);
      },
      error: e => { this.registrando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo registrar la respuesta', text: mensajeError(e) }); },
    });
  }

  // ── Asistente: dispersar nómina ────────────────────────────────────────────

  abrirAsistente(runPk: string | null = null): void {
    this.asistente.set({ paso: 1, runPk: null, cuentaId: '', fecha: hoyIso(), cuentaNeto: '250505', avanzado: false, canal: 'ARCHIVO' });
    forkJoin({ ls: this.api.nominaLiquidaciones(200), cs: this.api.bancos() }).subscribe({
      next: ({ ls, cs }) => {
        this.liquidaciones.set((ls as unknown as LiquidacionNomina[]).map(l => ({ ...l, empleados: num(l.empleados) })));
        const cuentas = (cs as unknown as CuentaBanco[]).filter(c => c.activa === true || Number(c.activa) === 1);
        this.cuentas.set(cuentas);
        const pre = runPk ? this.liquidaciones().find(l => l.id === runPk) : null;
        const elegible = pre && this.liquidacionElegible(pre) ? pre : null;
        this.asistente.update(a => a ? {
          ...a, runPk: elegible?.id ?? null, cuentaId: cuentas[0]?.id ?? '',
          fecha: elegible?.payment_date ?? a.fecha,
        } : a);
        if (pre && !elegible) {
          const ep = this.pagoLiquidacion(pre.id);
          void Swal.fire({ icon: 'info', title: `${pre.run_id} no se puede dispersar`,
            text: pre.estado !== 'CONTABILIZADA' ? `Está ${pre.estado.toLowerCase().replace('_', ' ')}: solo se dispersa una nómina contabilizada.`
              : ep.situacion === 'EN_CURSO' ? `Tiene el lote ${ep.lote?.numero} en curso (${this.estadoTexto(ep.lote?.estado ?? '').toLowerCase()}): termínelo o anúlelo.`
              : 'Todos sus trabajadores ya tienen su pago.' });
        }
      },
      error: e => void Swal.fire({ icon: 'error', title: 'No se pudieron cargar las liquidaciones', text: mensajeError(e) }),
    });
  }

  cambiarAsistente(cambio: Partial<Asistente>): void {
    this.asistente.update(a => (a ? { ...a, ...cambio } : a));
  }

  elegirLiquidacion(l: LiquidacionNomina): void {
    if (!this.liquidacionElegible(l)) return;
    this.cambiarAsistente({ runPk: l.id, fecha: l.payment_date ?? this.asistente()?.fecha ?? hoyIso() });
  }

  liquidacionElegible(l: LiquidacionNomina): boolean {
    const s = this.pagoLiquidacion(l.id).situacion;
    return l.estado === 'CONTABILIZADA' && (s === 'LIBRE' || s === 'PENDIENTES');
  }

  pagoLiquidacion(runPk: string): EstadoPagoLiquidacion {
    return this.pagoPorLiquidacion().get(runPk) ?? estadoPagoLiquidacion([], runPk);
  }

  /** Detalle de un lote de nómina cerrado con rechazados/excluidos → asistente con esa liquidación. */
  pagarPendientes(): void {
    const d = this.detalle();
    if (d?.origen_ref && this.complementoPosible()) this.abrirAsistente(d.origen_ref);
  }

  cerrarAsistente(): void {
    this.asistente.set(null);
    this.limpiarQuery();
  }

  crearLoteNomina(): void {
    const a = this.asistente();
    if (!a?.runPk || !a.cuentaId || this.creando()) return;
    this.creando.set(true);
    this.api.pagosLoteNomina({ run_pk: a.runPk, cuenta_bancaria_id: a.cuentaId, fecha_pago: a.fecha || null, cuenta_neto: a.cuentaNeto || null, canal: a.canal }).subscribe({
      next: res => {
        this.creando.set(false);
        this.asistente.set(null);
        this.limpiarQuery();
        const nd = normalizarDetalle(res);
        void Swal.fire({
          icon: 'success', title: `Lote ${nd.numero} creado`,
          html: `<span style="font-size:14px"><b>${nd.ordenes}</b> pagos por <b>${pesos(nd.total)}</b>.
            ${nd.excluidos.length ? `<br><span style="color:#B45309">${nd.excluidos.length} excluido(s): revise la pestaña «Excluidos».</span>` : ''}
            <br>Falta${nd.aprobaciones_requeridas === 1 ? '' : 'n'} ${nd.aprobaciones_requeridas} aprobación(es) de otra(s) persona(s).</span>`,
          confirmButtonText: 'Ver el lote',
        });
        this.pestana.set(nd.excluidos.length ? 'excluidos' : 'pagos');
        this.recargarTodo(nd.id);
        this.irAlDetalle();
      },
      error: e => { this.creando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo crear el lote', text: mensajeError(e) }); },
    });
  }

  private limpiarQuery(): void {
    if (this.route.snapshot.queryParamMap.has('run')) {
      void this.router.navigate([], { relativeTo: this.route, queryParams: { run: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
  }

  // ── Lote libre: pago a proveedores ─────────────────────────────────────────

  abrirLibre(): void {
    this.libre.set({ tipo: 'PROVEEDORES', descripcion: '', cuentaId: '', fecha: hoyIso(), canal: 'ARCHIVO', ordenes: [ordenVacia()] });
    this.api.bancos().subscribe({
      next: cs => {
        const cuentas = (cs as unknown as CuentaBanco[]).filter(c => c.activa === true || Number(c.activa) === 1);
        this.cuentas.set(cuentas);
        this.libre.update(l => (l && !l.cuentaId ? { ...l, cuentaId: cuentas[0]?.id ?? '' } : l));
      },
      error: () => {},
    });
  }

  cambiarLibre(cambio: Partial<LoteLibre>): void {
    this.libre.update(l => (l ? { ...l, ...cambio } : l));
  }

  cambiarOrden(i: number, cambio: Partial<OrdenLibre>): void {
    this.libre.update(l => (l ? { ...l, ordenes: l.ordenes.map((o, j) => (j === i ? { ...o, ...cambio } : o)) } : l));
  }

  agregarOrden(): void {
    this.libre.update(l => (l ? { ...l, ordenes: [...l.ordenes, { ...ordenVacia(), cuenta: l.ordenes.at(-1)?.cuenta ?? '220505', concepto: l.ordenes.at(-1)?.concepto ?? '' }] } : l));
  }

  quitarOrden(i: number): void {
    this.libre.update(l => (l ? { ...l, ordenes: l.ordenes.filter((_, j) => j !== i) } : l));
  }

  crearLoteLibre(): void {
    const l = this.libre();
    if (!l || this.faltantesLibre().length || this.creando()) return;
    this.creando.set(true);
    this.api.pagosLoteLibre({
      tipo: l.tipo, descripcion: l.descripcion.trim(), cuenta_bancaria_id: l.cuentaId, fecha_pago: l.fecha || null, canal: l.canal,
      ordenes: l.ordenes.map(o => ({ tercero_id: o.terceroId as string, valor: leer(o.valor), cuenta_debito: o.cuenta,
        documento_ref: o.documento.trim() || null, concepto: o.concepto.trim() || null })),
    }).subscribe({
      next: res => {
        this.creando.set(false);
        this.libre.set(null);
        const nd = normalizarDetalle(res);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false,
          title: `Lote ${nd.numero} creado · ${nd.ordenes} pago(s)${nd.excluidos.length ? ` · ${nd.excluidos.length} excluido(s)` : ''}` });
        this.recargarTodo(nd.id);
        this.irAlDetalle();
      },
      error: e => { this.creando.set(false); void Swal.fire({ icon: 'warning', title: 'No se pudo crear el lote', text: mensajeError(e) }); },
    });
  }

  // ── Drill-down ─────────────────────────────────────────────────────────────

  verTercero(id: string | null | undefined, nombre?: string | null, ev?: Event): void {
    ev?.stopPropagation();
    if (id && !id.startsWith('?')) this.panel.abrir({ tipo: 'tercero', id, titulo: nombre ?? 'Beneficiario' });
  }

  verComprobante(id: string | null): void {
    if (id) this.panel.abrir({ tipo: 'comprobante', id, titulo: 'Comprobante de egreso (CE)' });
  }

  verCuenta(codigo: string | null | undefined): void {
    if (codigo) this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  verParametro(clave: string): void {
    this.panel.abrir({ tipo: 'parametro', clave });
  }

  copiar(texto: string | null | undefined, que: string): void {
    if (!texto) return;
    navigator.clipboard?.writeText(texto).then(
      () => void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', title: `${que} copiado`, timer: 1400, showConfirmButton: false }),
      () => {},
    );
  }

  // ── Presentación ───────────────────────────────────────────────────────────

  estadoTexto(e: string): string { return ESTADOS.find(x => x.codigo === e)?.nombre ?? e; }
  /** Un lote Bre-B enviado no está en el banco: está con el proveedor de pagos inmediatos. */
  estadoTextoLote(e: string, canal: CanalLote | null | undefined): string { return canal === 'BRE_B' && e === 'ENVIADO' ? 'Enviado por Bre-B' : this.estadoTexto(e); }
  estadoChip(e: string): string { return ESTADOS.find(x => x.codigo === e)?.chip ?? 'fin-chip'; }
  estadoIcono(e: string): string { return ESTADOS.find(x => x.codigo === e)?.icono ?? 'help'; }

  pagoChip(e: EstadoPago): string {
    return e === 'PAGADA' ? 'fin-chip fin-chip--ok' : e === 'RECHAZADA' ? 'fin-chip fin-chip--danger' : 'fin-chip fin-chip--warn';
  }

  pagoTexto(e: EstadoPago): string {
    return e === 'PAGADA' ? 'Pagada' : e === 'RECHAZADA' ? 'Rechazada' : 'Pendiente';
  }

  anulable(d: { estado: string }): boolean {
    return !['PAGADO', 'PAGADO_PARCIAL', 'ANULADO'].includes(d.estado);
  }

  plantillaUsable(p: Plantilla): boolean {
    return p.estado === 'VIGENTE' && !!p.definida;
  }

  razonPlantilla(p: Plantilla): string {
    if (this.plantillaUsable(p)) return '';
    return `Pendiente: ${p.fuente ?? 'falta la especificación oficial del banco'}`;
  }

  progreso(l: { aprobaciones: number | Aprobacion[]; aprobaciones_requeridas: number }): number {
    const n = Array.isArray(l.aprobaciones) ? l.aprobaciones.length : l.aprobaciones;
    return Math.min(100, (n / Math.max(1, l.aprobaciones_requeridas)) * 100);
  }

  cuentaTexto(c: CuentaBanco): string {
    return `${c.banco_nombre ?? 'Banco'} · ${c.tipo === 'AHORROS' ? 'Ahorros' : 'Corriente'} ${c.numero} (${c.cuenta_contable})`;
  }

  canalTexto(c: CanalLote | null | undefined): string {
    return CANALES.find(x => x.codigo === (c ?? 'ARCHIVO'))?.nombre ?? String(c);
  }

  esLlave(tipo: string | null | undefined): boolean {
    return !!tipo && tipo.startsWith('LLAVE');
  }

  numeroCuenta(n: string | null): string {
    if (!n) return '—';
    const d = n.replace(/\D/g, '');
    return d.length > 4 ? `•••• ${d.slice(-4)}` : n;
  }

  netoLiquidacion(l: LiquidacionNomina): number {
    return num(l.totales?.net_amount);
  }

  resumenRespuesta(d: LoteDetalle): string {
    const pag = d.por_estado.find(x => x.estado === 'PAGADA'), rech = d.por_estado.find(x => x.estado === 'RECHAZADA'), pen = d.por_estado.find(x => x.estado === 'PENDIENTE');
    const pl = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
    return [`${pl(num(pag?.n), 'pagada', 'pagadas')} (${compacto(num(pag?.valor))})`, rech ? pl(num(rech.n), 'rechazada', 'rechazadas') : '',
      pen ? `${num(pen.n)} sin respuesta` : ''].filter(Boolean).join(' · ');
  }

  porEstado(e: EstadoPago): { n: number; valor: number } {
    const x = this.detalle()?.por_estado.find(p => p.estado === e);
    return { n: num(x?.n), valor: num(x?.valor) };
  }

  corto(s: string | null | undefined, n = 10): string {
    if (!s) return '—';
    return s.length > n * 2 ? `${s.substring(0, n)}…${s.substring(s.length - 6)}` : s;
  }

  irPagina(delta: number): void {
    this.pagina.update(p => Math.max(0, Math.min(this.paginas() - 1, p + delta)));
  }
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function leer(t: string): number {
  const s = (t ?? '').replace(/\s|\$/g, '');
  if (!s) return 0;
  const norm = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const n = Number(norm);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function ordenVacia(): OrdenLibre {
  return { terceroId: null, etiqueta: null, valor: '', cuenta: '220505', concepto: '', documento: '' };
}

/** «BRE_B:SIMULADO» → «SIMULADO». */
function proveedorBreB(plantilla: string | null | undefined): string | null {
  return plantilla?.startsWith('BRE_B:') ? plantilla.substring(6) : null;
}

function normalizarBreB(b: EstadoBreB): EstadoBreB {
  const resumen: Record<string, number> = {};
  for (const [k, v] of Object.entries(b?.resumen ?? {})) resumen[k] = num(v);
  return {
    ...b, resumen, proveedores: Array.isArray(b?.proveedores) ? b.proveedores : [],
    ordenes: (b?.ordenes ?? []).map(o => ({ ...o, valor: num(o.valor) })),
  };
}

function normalizarResumenBreB(x: Partial<ResumenBreB> | null | undefined): ResumenBreB {
  const detenidas = x?.detenidas;
  return {
    proveedor: String(x?.proveedor ?? ''), resueltas: num(x?.resueltas), pendientes: num(x?.pendientes), inciertas: num(x?.inciertas),
    no_enviadas: num(x?.no_enviadas), detenidas: Array.isArray(detenidas) ? detenidas : [], requiere_aceptar: x?.requiere_aceptar === true,
    discrepancias: Array.isArray(x?.discrepancias) ? x.discrepancias : [],
    huella_advertencias: x?.huella_advertencias, interrumpido: x?.interrumpido === true,
  };
}

function avisoDiscrepancias(ds: DiscrepanciaBreB[]): string {
  if (!ds.length) return '';
  return `<p style="margin:10px 0 0">Estas órdenes ya estaban resueltas y el proveedor dice otra cosa. No se cambió nada: quedó en la auditoría para que alguien lo revise.</p>
    <ul style="margin:4px 0 0;padding-left:18px;max-height:160px;overflow:auto">${ds.map(x =>
    `<li><b>${escapar(String(x.referencia ?? ''))}</b>: el proveedor dice ${escapar(String(x.proveedor_dice ?? ''))}</li>`).join('')}</ul>`;
}

function listaDetenidas(ds: DetenidaBreB[]): string {
  return `<ul style="margin:4px 0 0;padding-left:18px;max-height:180px;overflow:auto">${ds.map(x =>
    `<li><b>${escapar(String(x.referencia ?? ''))}</b>: ${escapar(String(x.motivo ?? ''))}</li>`).join('')}</ul>`;
}

function normalizarDetalle(r: Record<string, any>): LoteDetalle {
  const d = r as unknown as LoteDetalle;
  return {
    ...d,
    total: num(d.total), ordenes: num(d.ordenes), aprobaciones_requeridas: num(d.aprobaciones_requeridas) || 2,
    aprobaciones: Array.isArray(d.aprobaciones) ? d.aprobaciones : [],
    excluidos: Array.isArray(d.excluidos) ? d.excluidos.map(x => ({ ...x, valor: x.valor === undefined || x.valor === null ? null : num(x.valor) })) : [],
    puedo_aprobar: !!d.puedo_aprobar,
    pagos: (d.pagos ?? []).map(p => ({ ...p, valor: num(p.valor), entry_id: p.entry_id ?? null })),
    comprobantes: Array.isArray(d.comprobantes) ? d.comprobantes.map(String) : d.entry_id ? [d.entry_id] : [],
    por_estado: (d.por_estado ?? []).map(p => ({ ...p, n: num(p.n), valor: num(p.valor) })),
  };
}
