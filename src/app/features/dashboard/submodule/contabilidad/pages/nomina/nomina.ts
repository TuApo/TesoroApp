import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subject, Subscription, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { cifra, compacto, fechaCorta, fechaHora, pesos, sumar } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';
import { normalizar } from '../balance/exportar-excel';
import { EstadoPagoLiquidacion, LoteResumen, estadosPagoPorLiquidacion } from '../pagos-masivos/pagos-util';

// ── Contrato del backend (NominaService) [INT-12] ────────────────────────────

type EstadoRun = 'RECIBIDA' | 'CON_PENDIENTES' | 'CONTABILIZADA' | 'REVERSADA';
type TipoConcepto = 'DEVENGADO' | 'DEDUCCION' | 'APORTE_EMPLEADOR' | 'PROVISION' | 'INFORMATIVO';
type Personal = 'MISION' | 'PROPIO' | 'TODOS';
type LadoTercero = 'EMPLEADO' | 'ENTIDAD' | 'NINGUNO';
type Vista = 'liquidaciones' | 'reglas';
type Pestana = 'concepto' | 'usuaria' | 'previa' | 'comprobantes' | 'facturar';

interface Totales {
  earnings_amount?: string | number;
  deductions_amount?: string | number;
  net_amount?: string | number;
  employer_contributions_amount?: string | number;
  provisions_amount?: string | number;
}

interface Liquidacion {
  id: string;
  payroll_system: string;
  run_id: string;
  run_type: string;
  period_start: string;
  period_end: string;
  payment_date: string | null;
  empleados: number;
  lineas: number;
  estado: EstadoRun;
  totales: Totales | null;
  recibido_en: string;
  contabilizado_en: string | null;
  duracion_ms: number | null;
}

interface HallazgoNomina {
  codigo: 'SIN_REGLA' | 'CUENTA' | 'SIN_ENTIDAD' | 'SIN_CC' | 'SIN_USUARIA' | 'EXIGE_TERCERO' | 'TOTALES' | string;
  mensaje: string;
  concepto?: string | null;
  tipo?: TipoConcepto | null;
  personal?: Personal | null;
  lineas?: number | null;
  valor?: number | null;
  ejemplo_empleado?: string | null;
}

interface ComprobanteNomina { id: string; numero: string; grupo: string; lineas: number; total: number }
interface PorConcepto { concepto: string; tipo: TipoConcepto; personal: Personal; lineas: number; empleados: number; valor: number; rule_id: string | null }
interface PorUsuaria { grupo: string; empleados: number; devengado: number; deducido: number; carga: number }

interface DetalleLiquidacion extends Liquidacion {
  status_origen?: string | null;
  canonical_sha256?: string | null;
  recibido_por?: string | null;
  contabilizado_por?: string | null;
  hallazgos: HallazgoNomina[] | null;
  comprobantes: ComprobanteNomina[] | null;
  por_concepto: PorConcepto[];
  por_usuaria: PorUsuaria[];
}

interface PreviaNomina {
  comprobantes: { grupo: string; descripcion: string; lineas: number; total: number; empleados: number; por_cuenta: { cuenta: string; debito: number; credito: number }[] }[];
  hallazgos: HallazgoNomina[] | null;
  /** Líneas omitidas por no tener regla (la vista previa es parcial; contabilizar sí las exige). */
  lineas_sin_regla?: number;
  parcial?: boolean;
}

interface LineaEmpleado {
  id: number;
  empleado_numero: string;
  empleado_nombre: string | null;
  concepto: string;
  concepto_origen: string | null;
  concepto_nombre: string | null;
  tipo: TipoConcepto;
  personal: Personal;
  cantidad: number | null;
  base: number | null;
  valor: number;
  entidad_nombre: string | null;
  entidad_numero: string | null;
  usuaria: string | null;
  cc: string | null;
  sede: string | null;
  rule_id: string | null;
}

interface Regla {
  id: string;
  company_id: string | null;
  concepto: string;
  tipo: TipoConcepto;
  personal: Personal;
  cuenta_debito: string;
  tercero_debito: LadoTercero;
  cuenta_credito: string;
  tercero_credito: LadoTercero;
  valid_from: string;
  valid_to: string | null;
  estado: string;
  nota: string | null;
  fuente: string | null;
}

interface FormRegla {
  concepto: string;
  tipo: TipoConcepto;
  personal: Personal;
  cuentaDebito: string;
  terceroDebito: LadoTercero;
  cuentaCredito: string;
  terceroCredito: LadoTercero;
  desde: string;
  nota: string;
  /** Liquidación desde la que se abrió (para reanalizar y volver a ella). */
  origen: string | null;
}

// ── Facturación masiva a usuarias (EST) [FE-07] ──────────────────────────────

interface FacturaEst { id: string; numero: string | null; estado: string; total: number }

interface UsuariaEst {
  usuaria: string;
  trabajadores: number;
  devengado: number;
  aportes: number;
  provisiones: number;
  costo: number;
  contrato?: { id: string; codigo: string; cliente_id: string; cliente: string; producto_id?: string | null; cuenta_ingreso?: string | null; cuenta_aiu?: string | null } | null;
  aiu?: { base: number; administracion_pct: number; imprevistos_pct: number; utilidad_pct: number; administracion: number; imprevistos: number; utilidad: number; total: number } | null;
  iva?: number | null;
  total?: number | null;
  factura?: FacturaEst | null;
  problemas: string[];
}

interface PreviaEst {
  liquidacion: { id: string; run_id: string; periodo: string; estado: string };
  usuarias: UsuariaEst[];
  totales: { costo: number; aiu: number; iva: number; total: number };
  iva: { sobre: 'AIU' | 'TOTAL'; tarifa: number; pendiente: boolean; nota: string | null };
}

interface ResultadoEst {
  creadas: { usuaria: string; id: string; total: number; trabajadores: number }[];
  omitidas: { usuaria: string; motivo: string; factura?: FacturaEst }[];
  iva_pendiente: boolean;
}

interface AnexoEst {
  documento: { id: string; numero: string; usuaria: string };
  trabajadores: number;
  filas: { documento: string; nombre: string | null; cc: string | null; sede: string | null; devengado: number; aportes: number; prestaciones: number; costo: number; aiu: number; total: number }[];
  totales: { costo: number; aiu: number; total: number };
}

const TIPOS: { codigo: TipoConcepto; nombre: string; chip: string }[] = [
  { codigo: 'DEVENGADO', nombre: 'Devengado', chip: 'fin-chip fin-chip--info' },
  { codigo: 'DEDUCCION', nombre: 'Deducción', chip: 'fin-chip fin-chip--warn' },
  { codigo: 'APORTE_EMPLEADOR', nombre: 'Aporte del empleador', chip: 'fin-chip fin-chip--violeta' },
  { codigo: 'PROVISION', nombre: 'Provisión', chip: 'fin-chip fin-chip--ok' },
  { codigo: 'INFORMATIVO', nombre: 'Informativo', chip: 'fin-chip' },
];

const TERCEROS: { codigo: LadoTercero; nombre: string }[] = [
  { codigo: 'EMPLEADO', nombre: 'Empleado' },
  { codigo: 'ENTIDAD', nombre: 'Entidad (EPS/AFP/ARL/CCF)' },
  { codigo: 'NINGUNO', nombre: 'Ninguno' },
];

const HALLAZGOS: Record<string, { titulo: string; icono: string; ayuda: string }> = {
  SIN_REGLA: { titulo: 'Concepto sin regla', icono: 'rule', ayuda: 'Cree la regla (concepto × tipo × personal → cuentas) y la liquidación se reanaliza sola.' },
  CUENTA: { titulo: 'Cuenta inexistente o de agrupación', icono: 'account_tree', ayuda: 'Corrija la regla o cree la cuenta en el plan de cuentas.' },
  SIN_ENTIDAD: { titulo: 'Línea sin entidad', icono: 'domain_disabled', ayuda: 'El motor de nómina debe enviar la EPS/AFP/ARL/CCF de esas líneas.' },
  SIN_CC: { titulo: 'Línea sin centro de costo', icono: 'hub', ayuda: 'La cuenta exige centro de costo: complételo en el motor de nómina.' },
  SIN_USUARIA: { titulo: 'Línea sin usuaria', icono: 'business', ayuda: 'El personal en misión debe traer la empresa usuaria.' },
  EXIGE_TERCERO: { titulo: 'La cuenta exige tercero', icono: 'badge', ayuda: 'Ajuste en la regla qué tercero lleva ese lado (empleado o entidad).' },
  TOTALES: { titulo: 'Los totales no cuadran', icono: 'functions', ayuda: 'Los totales que declara la nómina no son la suma de sus líneas: corrija en el origen y vuelva a enviar.' },
};

/**
 * Contabilización de nómina [INT-12][T-13]: el motor de nómina entrega la liquidación canónica
 * (PayrollRun); aquí se revisa (hallazgos accionables), se ve el asiento previo por usuaria y personal
 * propio, se contabiliza (comprobantes NO) o se reversa, y se administran las reglas
 * concepto × tipo × personal → cuentas.
 */
@Component({
  selector: 'app-fin-nomina',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatIconModule, MatTooltipModule, SelectorCuenta],
  templateUrl: './nomina.html',
  styleUrls: ['../../styles/fin-comun.css', './nomina.css'],
})
export class Nomina {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private destroyRef = inject(DestroyRef);
  private route = inject(ActivatedRoute);
  /** ?liquidacion=<run_pk>[&vista=est]: se abre esa liquidación (y esa pestaña) al cargar. */
  private pedida: { id: string; vista: Pestana | null } | null = null;
  /** Situación de pago por liquidación (sin lote, en curso, con pendientes, pagada), para «Dispersar pago» / «Pagar pendientes» / «Ver pago». */
  readonly lotesPago = signal<Map<string, EstadoPagoLiquidacion>>(new Map());
  readonly rutaPagos = '/dashboard/contabilidad/pagos-masivos';
  readonly rutaFeConfig = '/dashboard/contabilidad/facturacion/configuracion';

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly compacto = compacto;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly tipos = TIPOS;
  readonly tiposRegla = TIPOS.filter(t => t.codigo !== 'INFORMATIVO');
  readonly terceros = TERCEROS;

  private archivoInput = viewChild<ElementRef<HTMLInputElement>>('archivoInput');
  private buscadorInput = viewChild<ElementRef<HTMLInputElement>>('buscadorInput');

  readonly vista = signal<Vista>('liquidaciones');

  // ── Liquidaciones ──────────────────────────────────────────────────────────
  readonly liquidaciones = signal<Liquidacion[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly selId = signal<string | null>(null);
  readonly detalle = signal<DetalleLiquidacion | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly errorDetalle = signal<string | null>(null);
  readonly pestana = signal<Pestana>('concepto');
  readonly previa = signal<PreviaNomina | null>(null);
  readonly cargandoPrevia = signal(false);
  readonly errorPrevia = signal<string | null>(null);
  readonly previaBloqueada = signal(false);
  readonly reglaAbierta = signal<string | null>(null);
  readonly trabajando = signal(false);
  readonly cargandoArchivo = signal(false);
  private detalle$ = new Subject<string | null>();
  private peticion?: Subscription;

  // ── Facturar a usuarias (EST) ──────────────────────────────────────────────
  readonly est = signal<PreviaEst | null>(null);
  readonly cargandoEst = signal(false);
  readonly errorEst = signal<string | null>(null);
  readonly estSel = signal<Set<string>>(new Set());
  readonly estResultado = signal<ResultadoEst | null>(null);
  readonly generandoEst = signal(false);
  readonly anexo = signal<AnexoEst | null>(null);
  readonly cargandoAnexo = signal<string | null>(null);
  readonly rutaFactura = '/dashboard/contabilidad/facturacion/documentos';

  // ── Trabajador ─────────────────────────────────────────────────────────────
  readonly documento = signal('');
  readonly lineasEmpleado = signal<LineaEmpleado[] | null>(null);
  readonly buscandoEmpleado = signal(false);
  readonly errorEmpleado = signal<string | null>(null);

  // ── Reglas ─────────────────────────────────────────────────────────────────
  readonly reglas = signal<Regla[]>([]);
  readonly cargandoReglas = signal(false);
  readonly textoRegla = signal('');
  readonly filtroTipo = signal<TipoConcepto | ''>('');
  readonly filtroAlcance = signal<'' | 'GRUPO' | 'EMPRESA'>('');
  readonly soloVigentes = signal(true);
  readonly formRegla = signal<FormRegla | null>(null);
  readonly guardandoRegla = signal(false);
  private nombresCuenta = signal<Map<string, string>>(new Map());

  // ── Derivados ──────────────────────────────────────────────────────────────
  readonly reglasPorId = computed(() => new Map(this.reglas().map(r => [r.id, r])));

  readonly kpis = computed(() => {
    const t = this.detalle()?.totales ?? {};
    const dev = num(t.earnings_amount), ded = num(t.deductions_amount), neto = num(t.net_amount);
    const apo = num(t.employer_contributions_amount), pro = num(t.provisions_amount);
    return { dev, ded, neto, apo, pro, costo: sumar([dev, apo, pro]) };
  });

  readonly hallazgos = computed(() => this.detalle()?.hallazgos ?? []);

  /** Por concepto agrupado por tipo, con subtotal de cada tipo. */
  readonly conceptosPorTipo = computed(() => {
    const cs = this.detalle()?.por_concepto ?? [];
    return TIPOS.map(t => {
      const filas = cs.filter(c => c.tipo === t.codigo);
      return { ...t, filas, total: sumar(filas.map(f => f.valor)) };
    }).filter(g => g.filas.length);
  });

  readonly usuarias = computed(() => {
    const us = this.detalle()?.por_usuaria ?? [];
    const filas = us.map(u => ({ ...u, neto: sumar([u.devengado, -u.deducido]), costo: sumar([u.devengado, u.carga]) }));
    return {
      filas,
      total: {
        empleados: filas.reduce((a, f) => a + Number(f.empleados ?? 0), 0),
        devengado: sumar(filas.map(f => f.devengado)), deducido: sumar(filas.map(f => f.deducido)),
        carga: sumar(filas.map(f => f.carga)), neto: sumar(filas.map(f => f.neto)), costo: sumar(filas.map(f => f.costo)),
      },
    };
  });

  /** Se factura a usuarias una liquidación sin pendientes (recibida o ya contabilizada). */
  readonly facturable = computed(() => { const e = this.detalle()?.estado; return e === 'RECIBIDA' || e === 'CONTABILIZADA'; });

  /** Usuarias que se pueden generar: con contrato y sin factura vigente. */
  readonly estGenerables = computed(() => (this.est()?.usuarias ?? []).filter(u => !!u.contrato && !u.factura));

  readonly estTotalTrab = computed(() => (this.est()?.usuarias ?? []).reduce((a, u) => a + u.trabajadores, 0));

  readonly estSeleccion = computed(() => {
    const sel = this.estSel();
    const us = this.estGenerables().filter(u => sel.has(u.usuaria));
    return { n: us.length, trabajadores: us.reduce((a, u) => a + u.trabajadores, 0), total: sumar(us.map(u => u.total ?? 0)), aiu: sumar(us.map(u => u.aiu?.total ?? 0)) };
  });

  readonly resumenEmpleado = computed(() => {
    const ls = this.lineasEmpleado();
    if (!ls?.length) return null;
    const de = (t: TipoConcepto) => sumar(ls.filter(l => l.tipo === t).map(l => l.valor));
    const dev = de('DEVENGADO'), ded = de('DEDUCCION');
    return { nombre: ls[0].empleado_nombre, numero: ls[0].empleado_numero, usuaria: ls.find(l => l.usuaria)?.usuaria ?? null, dev, ded, neto: sumar([dev, -ded]),
      carga: sumar([de('APORTE_EMPLEADOR'), de('PROVISION')]) };
  });

  readonly reglasFiltradas = computed(() => {
    const q = normalizar(this.textoRegla()), t = this.filtroTipo(), a = this.filtroAlcance(), vig = this.soloVigentes();
    const hoy = new Date().toISOString().substring(0, 10);
    const rs = this.reglas().filter(r => (!t || r.tipo === t)
      && (!a || (a === 'GRUPO' ? !r.company_id : !!r.company_id))
      && (!vig || (r.estado === 'VIGENTE' && (!r.valid_to || r.valid_to >= hoy)))
      && (!q || normalizar(`${r.concepto} ${r.cuenta_debito} ${r.cuenta_credito} ${r.nota ?? ''} ${r.personal}`).includes(q)));
    return TIPOS.map(x => ({ ...x, filas: rs.filter(r => r.tipo === x.codigo) })).filter(g => g.filas.length);
  });

  readonly totalReglasFiltradas = computed(() => this.reglasFiltradas().reduce((a, g) => a + g.filas.length, 0));

  /** Reglas del mismo tipo y personal: de ahí se pueden copiar las cuentas al crear una nueva. */
  readonly reglasParecidas = computed(() => {
    const f = this.formRegla();
    if (!f) return [];
    return this.reglas().filter(r => r.tipo === f.tipo && r.estado === 'VIGENTE' && (r.personal === f.personal || r.personal === 'TODOS' || f.personal === 'TODOS'))
      .slice(0, 30);
  });

  readonly faltantesRegla = computed(() => {
    const f = this.formRegla();
    if (!f) return [];
    const out: string[] = [];
    if (!f.concepto.trim()) out.push('concepto');
    if (!f.cuentaDebito) out.push('cuenta débito');
    if (!f.cuentaCredito) out.push('cuenta crédito');
    if (!f.desde) out.push('fecha desde');
    return out;
  });

  constructor() {
    this.detalle$.pipe(
      switchMap(id => {
        if (!id) return of({ d: null as DetalleLiquidacion | null, e: null as string | null });
        this.cargandoDetalle.set(true);
        return this.api.nominaLiquidacion(id).pipe(
          map(d => ({ d: normalizarDetalle(d), e: null as string | null })),
          catchError(e => of({ d: null as DetalleLiquidacion | null, e: mensajeError(e, 'No se pudo cargar la liquidación') })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(({ d, e }) => {
      this.cargandoDetalle.set(false);
      this.errorDetalle.set(e);
      this.detalle.set(d);
      this.previa.set(null);
      this.errorPrevia.set(null);
      this.reglaAbierta.set(null);
      this.est.set(null);
      this.errorEst.set(null);
      this.estResultado.set(null);
      this.anexo.set(null);
      if (this.pestana() === 'facturar') {
        if (d && (d.estado === 'RECIBIDA' || d.estado === 'CONTABILIZADA')) this.cargarEst(); else this.pestana.set('concepto');
      }
      if (d && this.lineasEmpleado() && this.documento()) this.buscarEmpleado();
      if (this.pestana() === 'previa') this.cargarPrevia();
      if (this.pestana() === 'comprobantes' && !(d?.comprobantes?.length)) this.pestana.set('concepto');
    });

    // ?liquidacion=<run_pk>&vista=est: abrir esa liquidación (y pestaña). Si llega estando ya cargada la lista, se aplica de una vez.
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const id = q.get('liquidacion');
      if (!id) return;
      const v = (q.get('vista') ?? '').toLowerCase();
      const vista: Pestana | null = v === 'est' || v === 'facturar' ? 'facturar' : (['concepto', 'usuaria', 'previa', 'comprobantes'] as Pestana[]).includes(v as Pestana) ? v as Pestana : null;
      this.pedida = { id, vista };
      if (this.liquidaciones().length && !this.cargando()) {
        this.pedida = null;
        if (!this.liquidaciones().some(l => l.id === id)) return;
        this.vista.set('liquidaciones');
        if (vista) this.pestana.set(vista);
        this.seleccionar(id, true);
      }
    });

    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        if (!empresa) return;
        this.selId.set(null);
        this.detalle.set(null);
        this.lineasEmpleado.set(null);
        this.documento.set('');
        this.cargar();
        this.cargarReglas();
        this.api.cuentas().subscribe({ next: cs => this.nombresCuenta.set(new Map(cs.map(c => [c.codigo, c.nombre]))), error: () => {} });
      });
    });

    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  // ── Carga ──────────────────────────────────────────────────────────────────

  cargar(seleccionar?: string): void {
    this.cargarLotesPago();
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = this.api.nominaLiquidaciones(200).subscribe({
      next: ls => {
        const lista = (ls as unknown as Liquidacion[]).map(l => ({ ...l, empleados: num(l.empleados), lineas: num(l.lineas) }));
        this.liquidaciones.set(lista);
        this.cargando.set(false);
        const pedida = this.pedida;
        this.pedida = null;
        if (pedida && !lista.some(l => l.id === pedida.id)) {
          void Swal.fire({ toast: true, position: 'bottom-end', icon: 'info', timer: 2600, showConfirmButton: false, title: 'La liquidación pedida no es de esta empresa' });
        }
        const id = seleccionar ?? (pedida && lista.some(l => l.id === pedida.id) ? pedida.id : null) ?? this.selId();
        if (pedida?.vista && pedida.id === id) this.pestana.set(pedida.vista);
        // Por defecto: la primera con pendientes o por contabilizar; si no, la más reciente.
        const elegida = lista.find(l => l.id === id) ?? lista.find(l => l.estado === 'CON_PENDIENTES' || l.estado === 'RECIBIDA') ?? lista[0] ?? null;
        this.seleccionar(elegida?.id ?? null, true);
      },
      error: e => { this.error.set(mensajeError(e, 'No se pudieron cargar las liquidaciones de nómina')); this.cargando.set(false); },
    });
  }

  private cargarLotesPago(): void {
    this.api.pagosLotes().subscribe({
      next: ls => this.lotesPago.set(estadosPagoPorLiquidacion(ls as unknown as LoteResumen[])),
      error: () => this.lotesPago.set(new Map()),
    });
  }

  /** A dónde lleva un problema de la facturación EST: contrato o producto en la configuración de facturación. */
  enlaceProblema(texto: string): Record<string, string> {
    return { tab: /producto|cuenta de ingreso|centro de costo/i.test(texto) ? 'productos' : 'contratos' };
  }

  cargarReglas(): void {
    this.cargandoReglas.set(true);
    this.api.nominaReglas().subscribe({
      next: rs => { this.reglas.set(rs as unknown as Regla[]); this.cargandoReglas.set(false); },
      error: e => { this.cargandoReglas.set(false); void Swal.fire({ toast: true, position: 'bottom-end', icon: 'error', timer: 3000, showConfirmButton: false, title: mensajeError(e, 'No se pudieron cargar las reglas') }); },
    });
  }

  seleccionar(id: string | null, forzar = false): void {
    if (!forzar && id === this.selId()) return;
    this.selId.set(id);
    this.detalle$.next(id);
  }

  elegirPestana(p: Pestana): void {
    this.pestana.set(p);
    if (p === 'previa' && !this.previa() && !this.cargandoPrevia()) this.cargarPrevia();
    if (p === 'facturar' && !this.est() && !this.cargandoEst()) this.cargarEst();
  }

  // ── Facturar a usuarias (EST) [FE-07] ──────────────────────────────────────

  cargarEst(mantenerResultado = false): void {
    const d = this.detalle();
    if (!d) return;
    this.cargandoEst.set(true);
    this.errorEst.set(null);
    if (!mantenerResultado) this.estResultado.set(null);
    this.api.feEstPrevia(d.id).subscribe({
      next: r => {
        const p = r as unknown as PreviaEst;
        const usuarias = (p.usuarias ?? []).map(u => ({
          ...u, trabajadores: num(u.trabajadores), devengado: num(u.devengado), aportes: num(u.aportes), provisiones: num(u.provisiones), costo: num(u.costo),
          iva: u.iva === undefined || u.iva === null ? null : num(u.iva), total: u.total === undefined || u.total === null ? null : num(u.total),
          problemas: u.problemas ?? [],
        }));
        this.est.set({ ...p, usuarias, totales: { costo: num(p.totales?.costo), aiu: num(p.totales?.aiu), iva: num(p.totales?.iva), total: num(p.totales?.total) } });
        // Por defecto se marcan todas las que se pueden generar.
        this.estSel.set(new Set(usuarias.filter(u => !!u.contrato && !u.factura).map(u => u.usuaria)));
        this.cargandoEst.set(false);
      },
      error: e => { this.errorEst.set(mensajeError(e, 'No se pudo armar la facturación a usuarias')); this.cargandoEst.set(false); },
    });
  }

  alternarEst(usuaria: string): void {
    this.estSel.update(s => { const n = new Set(s); if (n.has(usuaria)) n.delete(usuaria); else n.add(usuaria); return n; });
  }

  marcarTodasEst(v: boolean): void {
    this.estSel.set(v ? new Set(this.estGenerables().map(u => u.usuaria)) : new Set());
  }

  async generarEst(): Promise<void> {
    const d = this.detalle(), p = this.est();
    const sel = this.estSeleccion();
    if (!d || !p || !sel.n || this.generandoEst()) return;
    const lista = this.estGenerables().filter(u => this.estSel().has(u.usuaria))
      .map(u => `<li><b>${escapar(u.contrato?.cliente ?? this.grupoTexto(u.usuaria))}</b> · ${u.trabajadores} trabajadores · ${pesos(u.total ?? 0)}</li>`).join('');
    const r = await Swal.fire({
      title: `Generar ${sel.n} ${sel.n === 1 ? 'borrador' : 'borradores'} de factura`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.55">
        <ul style="margin:0 0 8px 18px;padding:0">${lista}</ul>
        <div>Total <b>${pesos(sel.total)}</b> (AIU ${pesos(sel.aiu)})</div>
        <div style="margin-top:8px;opacity:.8;font-size:12.5px">Se crean como <b>borradores</b> (no se emiten) con el anexo por trabajador de ${escapar(d.run_id)}.
        Si ya existe la factura de una usuaria para esta liquidación, se omite.</div>
        ${p.iva.pendiente ? `<div style="margin-top:8px;color:#B45309;font-size:12.5px">La base del IVA con AIU está pendiente de validación: los borradores no se podrán emitir hasta validarla.</div>` : ''}
      </div>`,
      icon: 'question', showCancelButton: true, confirmButtonText: 'Generar borradores', cancelButtonText: 'Cancelar', width: 600,
    });
    if (!r.isConfirmed) return;
    const usuarias = this.estGenerables().filter(u => this.estSel().has(u.usuaria)).map(u => u.usuaria);
    this.generandoEst.set(true);
    this.api.feEstGenerar(d.id, usuarias).subscribe({
      next: res => {
        this.generandoEst.set(false);
        this.estResultado.set({
          creadas: (res.creadas ?? []).map(c => ({ ...c, total: num(c['total']), trabajadores: num(c['trabajadores']) })) as ResultadoEst['creadas'],
          omitidas: (res.omitidas ?? []) as ResultadoEst['omitidas'],
          iva_pendiente: !!res.iva_pendiente,
        });
        if (res.creadas?.length) this.ctx.avisarCambios();
        void Swal.fire({ toast: true, position: 'bottom-end', icon: res.creadas?.length ? 'success' : 'info', timer: 2600, showConfirmButton: false,
          title: res.creadas?.length ? `${res.creadas.length} borrador(es) creados` : 'No se creó ningún borrador' });
        this.cargarEst(true);
      },
      error: e => { this.generandoEst.set(false); void Swal.fire({ icon: 'error', title: 'No se pudieron generar los borradores', text: mensajeError(e) }); },
    });
  }

  descargarAnexo(docId: string, nombre: string): void {
    this.api.feAnexoCsv(docId).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `anexo-${nombre.replace(/[^\w-]+/g, '_')}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: e => void Swal.fire({ icon: 'error', title: 'No se pudo descargar el anexo', text: mensajeError(e) }),
    });
  }

  verAnexo(docId: string): void {
    if (this.anexo()?.documento.id === docId) { this.anexo.set(null); return; }
    this.cargandoAnexo.set(docId);
    this.api.feAnexo(docId).subscribe({
      next: r => {
        const a = r as unknown as AnexoEst;
        this.anexo.set({
          ...a,
          filas: (a.filas ?? []).map(f => ({ ...f, devengado: num(f.devengado), aportes: num(f.aportes), prestaciones: num(f.prestaciones), costo: num(f.costo), aiu: num(f.aiu), total: num(f.total) })),
          totales: { costo: num(a.totales?.costo), aiu: num(a.totales?.aiu), total: num(a.totales?.total) },
        });
        this.cargandoAnexo.set(null);
      },
      error: e => { this.cargandoAnexo.set(null); void Swal.fire({ icon: 'error', title: 'No se pudo cargar el anexo', text: mensajeError(e) }); },
    });
  }

  verParametroIva(): void {
    this.panel.abrir({ tipo: 'parametro', clave: 'facturacion.aiu.base_iva' });
  }

  estadoFactura(e: string | null | undefined): { texto: string; chip: string } {
    const m: Record<string, { texto: string; chip: string }> = {
      BORRADOR: { texto: 'Borrador', chip: 'fin-chip fin-chip--warn' },
      VALIDADO: { texto: 'Validado', chip: 'fin-chip fin-chip--info' },
      APROBADO: { texto: 'Aprobado', chip: 'fin-chip fin-chip--info' },
      ACEPTADO_DIAN: { texto: 'Aceptado DIAN', chip: 'fin-chip fin-chip--ok' },
      CONTABILIZADO: { texto: 'Contabilizado', chip: 'fin-chip fin-chip--ok' },
      ENTREGADO_CLIENTE: { texto: 'Entregado', chip: 'fin-chip fin-chip--ok' },
      RECHAZADO_DIAN: { texto: 'Rechazado DIAN', chip: 'fin-chip fin-chip--danger' },
    };
    return m[String(e)] ?? { texto: String(e ?? '').toLowerCase().replace(/_/g, ' '), chip: 'fin-chip' };
  }

  pctAiu(v: number | null | undefined): string {
    return String(Math.round(num(v) * 100) / 100).replace('.', ',');
  }

  cargarPrevia(): void {
    const d = this.detalle();
    if (!d) return;
    this.cargandoPrevia.set(true);
    this.errorPrevia.set(null);
    this.previaBloqueada.set(false);
    this.api.nominaPrevia(d.id).subscribe({
      next: p => {
        const pr = p as unknown as PreviaNomina;
        this.previa.set({ ...pr, comprobantes: (pr.comprobantes ?? []).map(c => ({ ...c, por_cuenta: [...(c.por_cuenta ?? [])].sort((a, b) => a.cuenta.localeCompare(b.cuenta)) })) });
        this.cargandoPrevia.set(false);
      },
      error: e => {
        // 422: la liquidación aún tiene líneas que no se pueden contabilizar (p. ej. sin regla): es un aviso, no una falla.
        this.previaBloqueada.set(e?.status === 422);
        this.errorPrevia.set(mensajeError(e, 'No se pudo armar el asiento previo'));
        this.cargandoPrevia.set(false);
      },
    });
  }

  // ── Trabajador ─────────────────────────────────────────────────────────────

  buscarEmpleado(numero = this.documento()): void {
    const d = this.detalle();
    const n = (numero ?? '').replace(/\D/g, '');
    if (!d || !n) return;
    this.documento.set(n);
    this.buscandoEmpleado.set(true);
    this.errorEmpleado.set(null);
    this.api.nominaEmpleado(d.id, n).subscribe({
      next: r => {
        this.buscandoEmpleado.set(false);
        const ls = (r.lineas as unknown as LineaEmpleado[]).map(l => ({ ...l, valor: num(l.valor) }));
        this.lineasEmpleado.set(ls);
        if (!ls.length) this.errorEmpleado.set(`El documento ${n} no tiene líneas en ${d.run_id}.`);
      },
      error: e => { this.buscandoEmpleado.set(false); this.lineasEmpleado.set(null); this.errorEmpleado.set(mensajeError(e, 'No se pudo consultar el trabajador')); },
    });
  }

  verEjemplo(h: HallazgoNomina): void {
    if (!h.ejemplo_empleado) return;
    this.buscarEmpleado(h.ejemplo_empleado);
    setTimeout(() => this.buscadorInput()?.nativeElement.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
  }

  limpiarEmpleado(): void {
    this.documento.set('');
    this.lineasEmpleado.set(null);
    this.errorEmpleado.set(null);
  }

  // ── Acciones ───────────────────────────────────────────────────────────────

  analizar(): void {
    const d = this.detalle();
    if (!d || this.trabajando()) return;
    this.trabajando.set(true);
    this.api.nominaAnalizar(d.id).subscribe({
      next: r => {
        this.trabajando.set(false);
        const nd = normalizarDetalle(r);
        this.detalle.set(nd);
        this.previa.set(null);
        if (this.pestana() === 'previa') this.cargarPrevia();
        this.actualizarEnLista(nd);
        const n = nd.hallazgos?.length ?? 0;
        void Swal.fire({ toast: true, position: 'bottom-end', icon: n ? 'warning' : 'success', timer: 2400, showConfirmButton: false,
          title: n ? `${n} ${n === 1 ? 'hallazgo pendiente' : 'hallazgos pendientes'}` : 'Sin pendientes: lista para contabilizar' });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo analizar', text: mensajeError(e) }); },
    });
  }

  async contabilizar(): Promise<void> {
    const d = this.detalle();
    if (!d || this.trabajando()) return;
    if (d.estado !== 'RECIBIDA') {
      void Swal.fire({ icon: 'warning', title: 'Aún no se puede contabilizar', text: this.bloqueoContabilizar() ?? '' });
      return;
    }
    const k = this.kpis();
    const grupos = d.por_usuaria.length;
    const r = await Swal.fire({
      title: `Contabilizar ${escapar(d.run_id)}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.6">
        <div>${escapar(this.tipoRun(d.run_type))} del ${fechaCorta(d.period_start)} al ${fechaCorta(d.period_end)} · <b>${d.empleados}</b> trabajadores · ${d.lineas} líneas</div>
        <div>Devengado <b>${pesos(k.dev)}</b> · neto a pagar <b>${pesos(k.neto)}</b></div>
        <div>Costo total para la empresa <b>${pesos(k.costo)}</b></div>
        <div style="margin-top:8px;opacity:.8;font-size:12.5px">Se registran y contabilizan <b>${grupos}</b> comprobante(s) NO: uno por usuaria y uno del personal propio,
        con fecha ${fechaCorta(d.period_end)}. El 250505 queda por trabajador.</div></div>`,
      icon: 'question', showCancelButton: true, confirmButtonText: 'Contabilizar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    const t0 = performance.now();
    this.api.nominaContabilizar(d.id).subscribe({
      next: res => {
        this.trabajando.set(false);
        const nd = normalizarDetalle(res);
        this.detalle.set(nd);
        this.actualizarEnLista(nd);
        this.ctx.avisarCambios();
        const ms = nd.duracion_ms ?? Math.round(performance.now() - t0);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 3000, showConfirmButton: false,
          title: `${nd.comprobantes?.length ?? 0} comprobante(s) contabilizados en ${this.duracion(ms)}` });
        this.pestana.set('comprobantes');
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo contabilizar', text: mensajeError(e) }); },
    });
  }

  async reversar(): Promise<void> {
    const d = this.detalle();
    if (!d || d.estado !== 'CONTABILIZADA' || this.trabajando()) return;
    const n = d.comprobantes?.length ?? 0;
    const r = await Swal.fire({
      title: `Reversar ${escapar(d.run_id)}`,
      html: `<span style="font-size:14px">Se registra un comprobante espejo por cada uno de los <b>${n}</b> comprobantes NO. Los originales no se modifican.</span>`,
      input: 'textarea', inputLabel: 'Motivo (queda en la bitácora)', inputPlaceholder: 'Ej.: la nómina se reliquidó en el origen',
      showCancelButton: true, confirmButtonText: 'Reversar', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
      inputValidator: v => (!v?.trim() ? 'Indique el motivo' : null),
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.nominaReversar(d.id, String(r.value).trim()).subscribe({
      next: res => {
        this.trabajando.set(false);
        const nd = normalizarDetalle(res);
        this.detalle.set(nd);
        this.actualizarEnLista(nd);
        this.ctx.avisarCambios();
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2400, showConfirmButton: false, title: `${d.run_id} reversada` });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo reversar', text: mensajeError(e) }); },
    });
  }

  private actualizarEnLista(nd: DetalleLiquidacion): void {
    this.liquidaciones.update(ls => ls.map(l => (l.id === nd.id ? { ...l, estado: nd.estado, contabilizado_en: nd.contabilizado_en, duracion_ms: nd.duracion_ms } : l)));
  }

  /** Por qué no se puede contabilizar (null = se puede). */
  bloqueoContabilizar(): string | null {
    const d = this.detalle();
    if (!d) return null;
    switch (d.estado) {
      case 'CON_PENDIENTES': {
        const n = d.hallazgos?.length ?? 0;
        return `Tiene ${n} ${n === 1 ? 'hallazgo' : 'hallazgos'}: resuélvalos (reglas, cuentas, entidades) y analice de nuevo.`;
      }
      case 'CONTABILIZADA': return 'Ya está contabilizada.';
      case 'REVERSADA': return 'Está reversada: si se reliquidó, el motor de nómina debe enviarla de nuevo.';
      default: return null;
    }
  }

  // ── Cargar liquidación (.json) ─────────────────────────────────────────────

  elegirArchivo(): void {
    this.archivoInput()?.nativeElement.click();
  }

  async alElegir(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = '';
    if (!archivo) return;
    let run: Record<string, any>;
    try {
      run = JSON.parse(await archivo.text());
    } catch {
      void Swal.fire({ icon: 'error', title: 'El archivo no es JSON válido', text: archivo.name });
      return;
    }
    const faltan = ['payroll_system', 'run_id', 'run_type', 'period_start', 'period_end', 'status', 'totals', 'lines'].filter(c => run?.[c] === undefined || run?.[c] === null);
    if (faltan.length) {
      void Swal.fire({ icon: 'error', title: 'No es una liquidación PayrollRun', text: `Faltan los campos: ${faltan.join(', ')}.` });
      return;
    }
    const lineas = Array.isArray(run['lines']) ? run['lines'].length : 0;
    const ya = this.liquidaciones().find(l => l.run_id === run['run_id'] && l.payroll_system === run['payroll_system']);
    const r = await Swal.fire({
      title: `Cargar ${escapar(String(run['run_id']))}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.6">
        <div>${escapar(String(run['payroll_system']))} · ${escapar(this.tipoRun(String(run['run_type'])))} del ${fechaCorta(String(run['period_start']))} al ${fechaCorta(String(run['period_end']))}</div>
        <div><b>${lineas.toLocaleString('es-CO')}</b> líneas · neto ${pesos(num(run['totals']?.['net_amount']))}</div>
        ${ya ? `<div style="margin-top:6px;color:#B45309">Ya existe (${escapar(this.estadoTexto(ya.estado))}). ${ya.estado === 'CONTABILIZADA' || ya.estado === 'REVERSADA' ? 'Contabilizada o reversada: no se reemplaza.' : 'Se reemplaza la recibida.'}</div>` : ''}
        <label style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="nm-contab"> Contabilizar de una vez si no tiene pendientes</label></div>`,
      icon: 'question', showCancelButton: true, confirmButtonText: 'Cargar', cancelButtonText: 'Cancelar',
      preConfirm: () => (document.getElementById('nm-contab') as HTMLInputElement | null)?.checked ?? false,
    });
    if (!r.isConfirmed) return;
    this.cargandoArchivo.set(true);
    const t0 = performance.now();
    this.api.nominaRecibir(run, !!r.value).subscribe({
      next: res => {
        this.cargandoArchivo.set(false);
        const nd = normalizarDetalle(res);
        const seg = this.duracion(Math.round(performance.now() - t0));
        void Swal.fire({
          icon: nd.estado === 'CON_PENDIENTES' ? 'warning' : 'success',
          title: `${nd.run_id}: ${this.estadoTexto(nd.estado).toLowerCase()}`,
          html: `<span style="font-size:14px">${nd.empleados} trabajadores · ${nd.lineas} líneas · recibida en ${seg}${nd.hallazgos?.length ? `<br>${nd.hallazgos.length} hallazgo(s) por resolver.` : ''}</span>`,
          confirmButtonText: 'Ver liquidación',
        });
        if (nd.estado === 'CONTABILIZADA') this.ctx.avisarCambios();
        this.vista.set('liquidaciones');
        this.cargar(nd.id);
      },
      error: e => { this.cargandoArchivo.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo recibir la liquidación', text: mensajeError(e) }); },
    });
  }

  // ── Reglas ─────────────────────────────────────────────────────────────────

  nuevaRegla(h?: HallazgoNomina | PorConcepto): void {
    const d = this.detalle();
    const desde = d ? d.period_start.substring(0, 8) + '01' : new Date().toISOString().substring(0, 10);
    this.formRegla.set({
      concepto: h?.concepto ?? '', tipo: (h?.tipo && h.tipo !== 'INFORMATIVO' ? h.tipo : 'DEVENGADO') as TipoConcepto,
      personal: (h?.personal ?? 'TODOS') as Personal,
      cuentaDebito: '', terceroDebito: 'EMPLEADO', cuentaCredito: '', terceroCredito: 'EMPLEADO',
      desde, nota: '', origen: h ? d?.id ?? null : null,
    });
  }

  cambiarRegla(cambio: Partial<FormRegla>): void {
    this.formRegla.update(f => (f ? { ...f, ...cambio } : f));
  }

  copiarDe(id: string): void {
    const r = this.reglas().find(x => x.id === id);
    if (!r) return;
    this.cambiarRegla({ cuentaDebito: r.cuenta_debito, terceroDebito: r.tercero_debito, cuentaCredito: r.cuenta_credito, terceroCredito: r.tercero_credito });
  }

  cerrarRegla(): void {
    this.formRegla.set(null);
  }

  guardarRegla(): void {
    const f = this.formRegla();
    if (!f || this.faltantesRegla().length || this.guardandoRegla()) return;
    this.guardandoRegla.set(true);
    this.api.nominaCrearRegla({
      concepto: f.concepto.trim().toUpperCase(), tipo: f.tipo, personal: f.personal,
      cuenta_debito: f.cuentaDebito, tercero_debito: f.terceroDebito, cuenta_credito: f.cuentaCredito, tercero_credito: f.terceroCredito,
      desde: f.desde, nota: f.nota.trim() || null,
    }).subscribe({
      next: () => {
        this.guardandoRegla.set(false);
        this.formRegla.set(null);
        this.ctx.avisarCambios();
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 3200, showConfirmButton: false,
          title: `Regla ${f.concepto.toUpperCase()} creada · se reanalizaron las liquidaciones con pendientes` });
        this.cargarReglas();
        this.cargar(f.origen ?? this.selId() ?? undefined);
      },
      error: e => { this.guardandoRegla.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo crear la regla', text: mensajeError(e) }); },
    });
  }

  alternarRegla(c: PorConcepto): void {
    const k = this.claveConcepto(c);
    this.reglaAbierta.update(a => (a === k ? null : k));
  }

  claveConcepto(c: PorConcepto): string {
    return `${c.concepto}|${c.tipo}|${c.personal}`;
  }

  // ── Drill-down ─────────────────────────────────────────────────────────────

  verComprobante(c: ComprobanteNomina): void {
    this.panel.abrir({ tipo: 'comprobante', id: c.id, titulo: `${c.numero} · ${this.grupoTexto(c.grupo)}` });
  }

  verComprobanteDeGrupo(grupo: string): void {
    const c = this.detalle()?.comprobantes?.find(x => x.grupo === grupo);
    if (c) this.verComprobante(c);
  }

  verCuenta(codigo: string | null | undefined, ev?: Event): void {
    ev?.stopPropagation();
    if (codigo) this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  // ── Presentación ───────────────────────────────────────────────────────────

  estadoTexto(e: EstadoRun): string {
    return ({ RECIBIDA: 'Lista para contabilizar', CON_PENDIENTES: 'Con pendientes', CONTABILIZADA: 'Contabilizada', REVERSADA: 'Reversada' } as Record<string, string>)[e] ?? e;
  }

  estadoChip(e: EstadoRun): string {
    switch (e) {
      case 'CONTABILIZADA': return 'fin-chip fin-chip--ok';
      case 'CON_PENDIENTES': return 'fin-chip fin-chip--warn';
      case 'REVERSADA': return 'fin-chip fin-chip--violeta';
      default: return 'fin-chip fin-chip--info';
    }
  }

  estadoIcono(e: EstadoRun): string {
    return ({ RECIBIDA: 'inbox', CON_PENDIENTES: 'report', CONTABILIZADA: 'task_alt', REVERSADA: 'undo' } as Record<string, string>)[e] ?? 'help';
  }

  tipoTexto(t: string | null | undefined): string {
    return TIPOS.find(x => x.codigo === t)?.nombre ?? String(t ?? '');
  }

  tipoChip(t: string | null | undefined): string {
    return TIPOS.find(x => x.codigo === t)?.chip ?? 'fin-chip';
  }

  personalTexto(p: string | null | undefined): string {
    return p === 'MISION' ? 'Misión' : p === 'PROPIO' ? 'Propio' : p === 'TODOS' ? 'Todos' : String(p ?? '');
  }

  terceroTexto(t: string | null | undefined): string {
    return t === 'EMPLEADO' ? 'empleado' : t === 'ENTIDAD' ? 'entidad' : 'sin tercero';
  }

  tipoRun(t: string | null | undefined): string {
    const m: Record<string, string> = { QUINCENAL: 'Nómina quincenal', MENSUAL: 'Nómina mensual', PRIMA: 'Prima', CESANTIAS: 'Cesantías', LIQUIDACION: 'Liquidación', VACACIONES: 'Vacaciones' };
    return m[String(t)] ?? String(t ?? '');
  }

  grupoTexto(g: string | null | undefined): string {
    if (!g || g === 'PROPIO') return 'Personal propio';
    return g.replace(/_/g, ' ');
  }

  hallazgoInfo(c: string): { titulo: string; icono: string; ayuda: string } {
    return HALLAZGOS[c] ?? { titulo: c, icono: 'report', ayuda: '' };
  }

  nombreCuenta(c: string | null | undefined): string {
    return c ? this.nombresCuenta().get(c) ?? '' : '';
  }

  regla(id: string | null | undefined): Regla | null {
    return id ? this.reglasPorId().get(id) ?? null : null;
  }

  vigencia(r: Regla): string {
    return `${fechaCorta(r.valid_from)} → ${r.valid_to ? fechaCorta(r.valid_to) : 'vigente'}`;
  }

  duracion(ms: number | null | undefined): string {
    if (ms === null || ms === undefined) return '—';
    return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
  }

  totalDe(l: Liquidacion, campo: keyof Totales): number {
    return num(l.totales?.[campo]);
  }

  sumaPorCuenta(c: PreviaNomina['comprobantes'][number]): { d: number; c: number } {
    return { d: sumar(c.por_cuenta.map(x => x.debito)), c: sumar(c.por_cuenta.map(x => x.credito)) };
  }

  corto(s: string | null | undefined, n = 10): string {
    if (!s) return '—';
    return s.length > n * 2 ? `${s.substring(0, n)}…${s.substring(s.length - 6)}` : s;
  }
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function normalizarDetalle(r: Record<string, any>): DetalleLiquidacion {
  const d = r as unknown as DetalleLiquidacion;
  return {
    ...d,
    empleados: num(d.empleados), lineas: num(d.lineas),
    hallazgos: Array.isArray(d.hallazgos) ? d.hallazgos : [],
    comprobantes: Array.isArray(d.comprobantes) ? d.comprobantes.map(c => ({ ...c, total: num(c.total), lineas: num(c.lineas) })) : [],
    por_concepto: (d.por_concepto ?? []).map(c => ({ ...c, valor: num(c.valor), lineas: num(c.lineas), empleados: num(c.empleados) })),
    por_usuaria: (d.por_usuaria ?? []).map(u => ({ ...u, devengado: num(u.devengado), deducido: num(u.deducido), carga: num(u.carga), empleados: num(u.empleados) })),
  };
}
