import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subject, Subscription, of } from 'rxjs';
import { catchError, debounceTime, map, switchMap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { PanelLateral } from '../../core/panel-lateral.service';
import { cifra, fechaCorta, fechaHora, nitCompleto, pesos, sumar } from '../../core/formato';
import { SelectorCuenta } from '../../components/selector-cuenta/selector-cuenta';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (CuentasPorPagarService / IngestaService) ──────────

type EstadoCompra = 'RECIBIDA' | 'EN_REVISION' | 'CAUSADA' | 'DESCARTADA' | 'RECLAMADA';
type EstadoRadian = 'SIN_EVENTOS' | 'ACUSE' | 'RECIBO' | 'ACEPTADA' | 'RECLAMADA';
type TipoOperacion = 'COMPRA' | 'SERVICIO' | 'HONORARIO';
type Nivel = 'alta' | 'media' | 'baja';
type FiltroEstado = 'pendientes' | 'EN_REVISION' | 'CAUSADA' | 'RECLAMADA' | 'DESCARTADA' | 'todas';
type ReglaOrigen = 'HISTORIAL' | 'HOMOLOGACION';

interface FacturaCompra {
  id: string;
  canonical_id: string | null;
  proveedor_id: string | null;
  proveedor_nit: string;
  proveedor_nombre: string | null;
  tipo: string;
  numero: string;
  cufe: string | null;
  fecha: string;
  vencimiento: string | null;
  subtotal: number;
  iva: number;
  total: number;
  estado: EstadoCompra;
  radian_estado: EstadoRadian | null;
  cuenta_sugerida: string | null;
  cc_sugerido: string | null;
  tipo_operacion: TipoOperacion | null;
  confianza: number | null;
  explicacion: string | null;
  entry_id: string | null;
  creado_en: string;
  cuenta_nombre?: string | null;
  /** En la bandeja llega como 0/1 (MySQL); en el detalle como booleano. */
  con_regla?: boolean | number | null;
  regla_origen?: ReglaOrigen | null;
  radian_concepto?: string | null;
  /** Primera aprobación (doble aprobación por confianza baja). */
  revision_por?: string | null;
  revision_por_ref?: string | null;
  revision_en?: string | null;
}

interface Canonico {
  id: string;
  quality_score: number | null;
  hallazgos_json: unknown;
  lineage_json: unknown;
  payload_json: unknown;
  estado: string;
  original_file_sha256: string | null;
}

interface DetalleCompra extends FacturaCompra { canonico: Canonico | null; archivo_id?: string | null; requiere_doble_aprobacion?: boolean }

interface HallazgoCalidad { codigo: string; mensaje: string; peso?: number }
interface PasoLinaje { paso: string; [k: string]: unknown }
interface LineaDocumento { linea?: number; descripcion?: string | null; cantidad?: number; precio?: number; subtotal?: number; impuesto?: number }
interface SobreCanonico {
  schema?: string;
  schema_version?: string;
  source_system?: string;
  source_format?: string;
  payload?: { moneda?: string; hora?: string; lineas?: LineaDocumento[]; adquiriente?: { nit?: string; nombre?: string }; referencia?: string | null };
}

interface LineaPrevia {
  cuenta: string;
  tercero_id: string | null;
  cc: string | null;
  descripcion: string | null;
  debito: number;
  credito: number;
  base_impuesto: number | null;
  tax_code: string | null;
  documento_ref: string | null;
  vencimiento: string | null;
}

interface ParametroUsado { clave: string; version_id: string; version: number; alcance: string; valor: string; norma: string | null }

interface LineaRetencion {
  concepto: string;
  nombre: string;
  tipo: string;
  aplica: boolean;
  calculable: boolean;
  base: number;
  base_minima: number | null;
  tarifa: number | null;
  valor: number;
  cuenta: string | null;
  explicacion: string[];
  parametros: ParametroUsado[];
  pendiente: string | null;
}

interface Previa {
  lineas: LineaPrevia[];
  retencion: {
    operacion: { tercero?: { declarante?: boolean; autorretenedor?: boolean; gran_contribuyente?: boolean; tipo_persona?: string } };
    lineas: LineaRetencion[];
    total_retenciones: number;
    advertencias: string[];
  };
  neto_a_pagar: number;
  cuenta: string;
  cc: string | null;
  tipo_operacion: TipoOperacion;
}

interface Recibido {
  archivo_id: string;
  sha256: string;
  nombre: string;
  clasificacion: string;
  estado: string;
  mensaje: string | null;
  documentos: { factura_compra_id?: string; numero?: string; emisor?: string; estado?: string; quality_score?: number }[] | null;
}

interface UsuarioFincore { ref: string; nombre: string; roles: string[]; es_admin: boolean; ve_todo_el_grupo: boolean }

interface EnRevision { id: string; numero: string; proveedor: string; motivo: string }

interface FormCausacion { cuenta: string; cc: string; tipo: TipoOperacion }

const TIPOS_OPERACION: { codigo: TipoOperacion; nombre: string; ayuda: string }[] = [
  { codigo: 'COMPRA', nombre: 'Compra', ayuda: 'Bienes · retención en la fuente por compras' },
  { codigo: 'SERVICIO', nombre: 'Servicio', ayuda: 'Servicios generales · retención por servicios' },
  { codigo: 'HONORARIO', nombre: 'Honorario', ayuda: 'Honorarios y comisiones · retención por honorarios' },
];

/** Eventos RADIAN como receptor [FE-25], en el orden que exige la DIAN. */
const EVENTOS_RADIAN = [
  { codigo: '030', nombre: 'Acuse de recibo', estado: 'ACUSE', requiere: 'SIN_EVENTOS', icono: 'mark_email_read' },
  { codigo: '032', nombre: 'Recibo del bien o servicio', estado: 'RECIBO', requiere: 'ACUSE', icono: 'inventory' },
  { codigo: '033', nombre: 'Aceptación expresa', estado: 'ACEPTADA', requiere: 'RECIBO', icono: 'verified' },
] as const;

const ORDEN_RADIAN: Record<string, number> = { SIN_EVENTOS: 0, ACUSE: 1, RECIBO: 2, ACEPTADA: 3, RECLAMADA: -1 };

const CONCEPTOS_RECLAMO = [
  { codigo: '01', nombre: 'Documento con inconsistencias' },
  { codigo: '02', nombre: 'Mercancía no entregada totalmente' },
  { codigo: '03', nombre: 'Mercancía no entregada parcialmente' },
  { codigo: '04', nombre: 'Servicio no prestado' },
];

const ESTADOS: { id: FiltroEstado; nombre: string }[] = [
  { id: 'pendientes', nombre: 'Por causar' },
  { id: 'EN_REVISION', nombre: 'Segunda aprobación' },
  { id: 'CAUSADA', nombre: 'Causadas' },
  { id: 'RECLAMADA', nombre: 'Reclamadas' },
  { id: 'DESCARTADA', nombre: 'Descartadas' },
  { id: 'todas', nombre: 'Todas' },
];

/**
 * Bandeja de facturas de compra recibidas [§12.2][CXP-*][FE-25]: lista tipo correo a la izquierda y,
 * a la derecha, el documento canónico, la cuenta sugerida con su porqué, el formulario de causación
 * y la vista previa del asiento con la retención que calcula el motor tributario. Nada se causa solo:
 * la persona confirma (o causa en lote SOLO las de alta confianza con regla).
 */
@Component({
  selector: 'app-fin-compras',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, SelectorCuenta],
  templateUrl: './compras.html',
  styleUrls: ['../../styles/fin-comun.css', './compras.css'],
})
export class Compras {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private destroyRef = inject(DestroyRef);

  readonly pesos = pesos;
  readonly cifra = cifra;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly nit = nitCompleto;
  readonly tipos = TIPOS_OPERACION;
  readonly eventosRadian = EVENTOS_RADIAN;
  readonly estadosFiltro = ESTADOS;
  readonly niveles: Nivel[] = ['alta', 'media', 'baja'];

  private lista = viewChild<ElementRef<HTMLElement>>('lista');
  private archivoInput = viewChild<ElementRef<HTMLInputElement>>('archivoInput');

  // ── Bandeja ────────────────────────────────────────────────────────────────
  readonly facturas = signal<FacturaCompra[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly filtroEstado = signal<FiltroEstado>('pendientes');
  readonly filtroNivel = signal<Nivel | ''>('');
  readonly texto = signal('');
  readonly selId = signal<string | null>(null);
  readonly arrastrando = signal(false);
  readonly subiendo = signal(false);
  readonly trabajando = signal(false);
  /** Última acción sobre una factura (causada → su asiento; primera aprobación → falta otra persona), aunque la bandeja ya avanzó. */
  readonly ultima = signal<{ numero: string; entryId: string | null; texto: string } | null>(null);
  /** Quién está conectado (para la segregación de la doble aprobación y lo que solo hace un administrador). */
  readonly usuario = signal<UsuarioFincore | null>(null);
  /** ?id= de otra pantalla (p. ej. Recepción de archivos): se abre esa factura al cargar. */
  private idPedido = signal<string | null>(null);
  private route = inject(ActivatedRoute);

  /** Umbrales de confianza parametrizados [§12.2]: ≥ contabilizar (con regla) causa en lote; < bandeja pide doble aprobación. */
  readonly umbralContabilizar = signal(0.95);
  readonly umbralBandeja = signal(0.7);

  readonly centrosCosto = signal<{ codigo: string; nombre: string }[]>([]);
  private nombresCuenta = signal<Map<string, string>>(new Map());

  // ── Detalle ────────────────────────────────────────────────────────────────
  readonly detalle = signal<DetalleCompra | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly errorDetalle = signal<string | null>(null);
  readonly form = signal<FormCausacion>({ cuenta: '', cc: '', tipo: 'SERVICIO' });
  readonly nota = signal('');
  readonly previa = signal<Previa | null>(null);
  readonly cargandoPrevia = signal(false);
  readonly errorPrevia = signal<string | null>(null);

  private detalle$ = new Subject<string | null>();
  private previa$ = new Subject<{ id: string; f: FormCausacion }>();
  private peticion?: Subscription;

  // ── Derivados ──────────────────────────────────────────────────────────────
  readonly conteos = computed(() => {
    const fs = this.facturas();
    const c: Record<FiltroEstado, number> = { pendientes: 0, EN_REVISION: 0, CAUSADA: 0, RECLAMADA: 0, DESCARTADA: 0, todas: fs.length };
    for (const f of fs) {
      if (esPendiente(f)) c.pendientes++;
      if (f.estado !== 'RECIBIDA' && f.estado in c) c[f.estado as FiltroEstado]++;
    }
    return c;
  });

  /** Resumen de lo que falta por causar, por nivel de confianza. */
  readonly resumen = computed(() => {
    const pend = this.facturas().filter(esPendiente);
    const r = { alta: 0, media: 0, baja: 0, total: sumar(pend.map(f => f.total)), n: pend.length, lote: 0 };
    for (const f of pend) {
      r[this.nivel(f.confianza)]++;
      if (this.causableEnLote(f)) r.lote++;
    }
    return r;
  });

  readonly visibles = computed(() => {
    const est = this.filtroEstado(), niv = this.filtroNivel(), q = normalizar(this.texto());
    return this.facturas().filter(f => {
      if (est === 'pendientes' ? !esPendiente(f) : est !== 'todas' && f.estado !== est) return false;
      if (niv && this.nivel(f.confianza) !== niv) return false;
      if (q && !normalizar(`${f.proveedor_nombre ?? ''} ${f.proveedor_nit} ${f.numero} ${f.cufe ?? ''}`).includes(q)) return false;
      return true;
    });
  });

  readonly indiceSel = computed(() => this.visibles().findIndex(f => f.id === this.selId()));

  readonly pendiente = computed(() => { const d = this.detalle(); return !!d && esPendiente(d) && !d.entry_id; });

  readonly hallazgos = computed<HallazgoCalidad[]>(() => leerJson<HallazgoCalidad[]>(this.detalle()?.canonico?.hallazgos_json) ?? []);
  readonly linaje = computed<PasoLinaje[]>(() => leerJson<PasoLinaje[]>(this.detalle()?.canonico?.lineage_json) ?? []);
  readonly sobre = computed<SobreCanonico | null>(() => leerJson<SobreCanonico>(this.detalle()?.canonico?.payload_json));
  readonly lineasDocumento = computed<LineaDocumento[]>(() => this.sobre()?.payload?.lineas ?? []);
  readonly archivoOriginal = computed(() => {
    const paso = this.linaje().find(p => p.paso === 'archivo');
    const sha = this.detalle()?.canonico?.original_file_sha256 ?? (paso?.['sha256'] as string | undefined) ?? null;
    if (!sha) return null;
    return { sha, nombre: (paso?.['nombre'] as string | undefined) ?? null, archivoId: this.detalle()?.archivo_id ?? null };
  });

  /** Doble aprobación [§12][P-08]: en qué paso va la factura seleccionada y si quien mira puede darla. */
  readonly aprobacion = computed(() => {
    const d = this.detalle();
    if (!d || !this.pendiente() || !d.requiere_doble_aprobacion) return null;
    const primera = d.revision_por ?? null;
    const yo = this.usuario()?.ref ?? null;
    const misma = !!primera && !!d.revision_por_ref && !!yo && d.revision_por_ref === yo;
    return { paso: primera ? 2 : 1, primera, en: d.revision_en ?? null, misma };
  });

  readonly totalesPrevia = computed(() => {
    const ls = this.previa()?.lineas ?? [];
    const d = sumar(ls.map(l => l.debito)), c = sumar(ls.map(l => l.credito));
    return { debitos: d, creditos: c, cuadra: Math.round(d * 100) === Math.round(c * 100) };
  });

  /** Por qué no se puede causar todavía (null = se puede). */
  readonly bloqueoCausar = computed<string | null>(() => {
    if (!this.pendiente()) return null;
    const p = this.previa();
    if (!this.form().cuenta) return 'Elija la cuenta de gasto';
    const a = this.aprobacion();
    if (a?.misma) return `Usted dio la primera aprobación: la segunda debe hacerla otra persona (segregación de funciones).`;
    if (this.errorPrevia()) return this.errorPrevia();
    if (p && p.retencion.advertencias.length) return 'La retención no se puede calcular: ' + p.retencion.advertencias.join(' · ');
    return null;
  });

  constructor() {
    // Detalle: siempre el de la ÚLTIMA selección (↑/↓ rápidos cancelan las peticiones viejas).
    this.detalle$.pipe(
      switchMap(id => {
        if (!id) return of({ d: null as DetalleCompra | null, e: null as string | null });
        this.cargandoDetalle.set(true);
        return this.api.compra(id).pipe(
          map(d => ({ d: d as unknown as DetalleCompra, e: null as string | null })),
          catchError(e => of({ d: null as DetalleCompra | null, e: mensajeError(e, 'No se pudo cargar la factura') })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(({ d, e }) => {
      this.cargandoDetalle.set(false);
      this.errorDetalle.set(e);
      this.detalle.set(d);
      this.nota.set('');
      if (d) {
        this.form.set({ cuenta: d.cuenta_sugerida ?? '', cc: d.cc_sugerido ?? '', tipo: d.tipo_operacion ?? sugerirTipo(d) });
        // La vista previa solo tiene sentido mientras se puede causar; lo causado se ve en su asiento.
        if (esPendiente(d) && !d.entry_id) this.pedirPrevia(); else this.previa.set(null);
      } else {
        this.previa.set(null);
      }
    });

    this.previa$.pipe(
      debounceTime(220),
      switchMap(({ id, f }) => {
        this.cargandoPrevia.set(true);
        return this.api.compraPrevia(id, { cuenta: f.cuenta || null, cc: f.cc || null, tipo_operacion: f.tipo }).pipe(
          map(p => ({ p: p as unknown as Previa, e: null as string | null })),
          catchError(e => of({ p: null as Previa | null, e: mensajeError(e, 'No se pudo calcular la vista previa') })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(({ p, e }) => {
      this.cargandoPrevia.set(false);
      this.previa.set(p);
      this.errorPrevia.set(e);
    });

    // Al cambiar de empresa: todo se recarga (umbrales, centros de costo, nombres de cuenta, bandeja).
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => { if (empresa) this.reiniciar(); });
    });

    // ?id=<factura_compra_id>: abrir esa factura (aunque no esté en el filtro actual).
    // ?estado=RECIBIDA|EN_REVISION|…: pestaña de la bandeja («Mis pendientes» enlaza así).
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const est = (q.get('estado') ?? '').toUpperCase();
      const pestana: FiltroEstado | null = est === 'RECIBIDA' || est === 'PENDIENTES' ? 'pendientes'
        : (['EN_REVISION', 'CAUSADA', 'RECLAMADA', 'DESCARTADA'] as FiltroEstado[]).includes(est as FiltroEstado) ? est as FiltroEstado
        : est === 'TODAS' ? 'todas' : null;
      if (pestana) this.filtroEstado.set(pestana);
      this.idPedido.set(q.get('id'));
    });
    effect(() => {
      const id = this.idPedido();
      const fs = this.facturas();
      untracked(() => { if (id && !this.cargando() && fs.length) this.abrirPedido(id); });
    });
    this.api.estado().subscribe({ next: e => this.usuario.set((e['usuario'] as UsuarioFincore | undefined) ?? null), error: () => {} });

    // Si el filtro deja fuera a la seleccionada, se pasa a la primera visible.
    effect(() => {
      const vs = this.visibles();
      const id = this.selId();
      untracked(() => {
        if (this.cargando()) return;
        if (!vs.length) { if (id) this.seleccionar(null); return; }
        if (!id || !vs.some(f => f.id === id)) this.seleccionar(vs[0].id);
      });
    });

    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  // ── Carga ──────────────────────────────────────────────────────────────────

  private reiniciar(): void {
    this.ultima.set(null);
    this.selId.set(null);
    this.detalle.set(null);
    this.cargarUmbrales();
    this.api.dimensiones().subscribe({
      next: d => this.centrosCosto.set(d.valores.filter(v => v.dimension.toUpperCase() === 'CC' && v.activa).map(v => ({ codigo: v.codigo, nombre: v.nombre }))),
      error: () => this.centrosCosto.set([]),
    });
    this.api.cuentas().subscribe({
      next: cs => this.nombresCuenta.set(new Map(cs.map(c => [c.codigo, c.nombre]))),
      error: () => this.nombresCuenta.set(new Map()),
    });
    this.cargar();
  }

  private cargarUmbrales(): void {
    this.api.parametro('ia.umbral_contabilizar').subscribe({ next: p => this.umbralContabilizar.set(numero(p.efectivo?.valor, 0.95)), error: () => {} });
    this.api.parametro('ia.umbral_bandeja').subscribe({ next: p => this.umbralBandeja.set(numero(p.efectivo?.valor, 0.7)), error: () => {} });
  }

  cargar(seleccionarId?: string): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = this.api.comprasBandeja().subscribe({
      next: fs => {
        this.facturas.set(fs as unknown as FacturaCompra[]);
        this.cargando.set(false);
        const vs = this.visibles();
        const id = seleccionarId && vs.some(f => f.id === seleccionarId) ? seleccionarId
          : this.selId() && vs.some(f => f.id === this.selId()) ? this.selId() : vs[0]?.id ?? null;
        this.seleccionar(id, true);
      },
      error: e => { this.error.set(mensajeError(e, 'No se pudo cargar la bandeja de facturas')); this.cargando.set(false); },
    });
  }

  /** Abre la factura pedida por ?id=: si el filtro actual la oculta, se muestran todas. */
  private abrirPedido(id: string): void {
    this.idPedido.set(null);
    const f = this.facturas().find(x => x.id === id);
    if (!f) {
      void Swal.fire({ toast: true, position: 'bottom-end', icon: 'info', timer: 2600, showConfirmButton: false,
        title: 'La factura pedida no está en la bandeja de esta empresa' });
      return;
    }
    if (!this.visibles().some(x => x.id === id)) {
      this.filtroNivel.set('');
      this.texto.set('');
      this.filtroEstado.set(esPendiente(f) ? 'pendientes' : 'todas');
    }
    this.seleccionar(id, true);
  }

  // ── Selección y teclado ────────────────────────────────────────────────────

  seleccionar(id: string | null, forzar = false): void {
    if (!forzar && id === this.selId()) return;
    this.selId.set(id);
    this.detalle$.next(id);
    if (id) queueMicrotask(() => this.lista()?.nativeElement.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' }));
  }

  mover(delta: number): void {
    const vs = this.visibles();
    if (!vs.length) return;
    const i = this.indiceSel();
    const j = i < 0 ? 0 : Math.max(0, Math.min(vs.length - 1, i + delta));
    const enLista = !!(document.activeElement as HTMLElement | null)?.closest?.('.cx-item');
    this.seleccionar(vs[j].id);
    // Si el foco estaba en la bandeja, viaja con la selección (lectores de pantalla y Enter/D siguen funcionando).
    if (enLista) queueMicrotask(() => this.lista()?.nativeElement.querySelector<HTMLElement>(`[data-id="${vs[j].id}"]`)?.focus());
  }

  @HostListener('document:keydown', ['$event'])
  atajos(ev: KeyboardEvent): void {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.defaultPrevented) return;
    const t = ev.target as HTMLElement | null;
    if (t?.closest?.('input, textarea, select, [contenteditable="true"], .cdk-overlay-container, app-fin-panel-lateral')) return;
    if (Swal.isVisible()) return;
    switch (ev.key) {
      case 'ArrowDown': ev.preventDefault(); this.mover(1); break;
      case 'ArrowUp': ev.preventDefault(); this.mover(-1); break;
      case 'Enter':
        // Sobre un botón cualquiera, Enter es su clic; sobre un ítem de la bandeja, causa.
        if (t?.closest?.('button, a') && !t.closest('.cx-item')) return;
        ev.preventDefault(); void this.causar(); break;
      case 'd': case 'D': ev.preventDefault(); void this.descartar(); break;
    }
  }

  // ── Formulario y vista previa ──────────────────────────────────────────────

  cambiarForm(cambio: Partial<FormCausacion>): void {
    this.form.update(f => ({ ...f, ...cambio }));
    this.pedirPrevia();
  }

  restaurarSugerencia(): void {
    const d = this.detalle();
    if (!d) return;
    this.cambiarForm({ cuenta: d.cuenta_sugerida ?? '', cc: d.cc_sugerido ?? '', tipo: d.tipo_operacion ?? sugerirTipo(d) });
  }

  readonly difiereDeSugerencia = computed(() => {
    const d = this.detalle(), f = this.form();
    if (!d) return false;
    return f.cuenta !== (d.cuenta_sugerida ?? '') || f.cc !== (d.cc_sugerido ?? '') || f.tipo !== (d.tipo_operacion ?? sugerirTipo(d));
  });

  private pedirPrevia(): void {
    const d = this.detalle();
    if (!d || !esPendiente(d) || d.entry_id) return;
    this.previa$.next({ id: d.id, f: this.form() });
  }

  // ── Acciones ───────────────────────────────────────────────────────────────

  async causar(): Promise<void> {
    const d = this.detalle();
    if (!d || !this.pendiente() || this.trabajando()) return;
    const bloqueo = this.bloqueoCausar();
    if (bloqueo) { void Swal.fire({ icon: 'warning', title: 'Aún no se puede causar', text: bloqueo }); return; }
    if (this.cargandoPrevia()) return;
    const p = this.previa();
    const f = this.form();
    const a = this.aprobacion();
    const pie = !a ? 'Se registra y contabiliza el comprobante FC con el linaje al XML original.'
      : a.paso === 1 ? `Esta factura pide dos personas (confianza por debajo de ${this.porcentaje(this.umbralBandeja())} o propuesta de causación asistida en franja doble): esta es la <b>primera aprobación</b>. No se contabiliza hasta que otra persona dé la segunda.`
      : `Segunda aprobación: la primera la dio <b>${escapar(a.primera ?? '')}</b>. Al confirmar se contabiliza el comprobante FC.`;
    const r = await Swal.fire({
      title: a?.paso === 1 ? `Primera aprobación · ${escapar(d.numero)}` : `Causar ${escapar(d.numero)}`,
      html: `<div style="text-align:left;font-size:14px;line-height:1.6">
        <div><b>${escapar(d.proveedor_nombre ?? d.proveedor_nit)}</b></div>
        <div>Cuenta: <b>${escapar(f.cuenta)}</b> ${escapar(this.nombreCuenta(f.cuenta))}${f.cc ? ` · CC ${escapar(f.cc)}` : ''}</div>
        <div>Operación: ${escapar(TIPOS_OPERACION.find(t => t.codigo === f.tipo)?.nombre ?? f.tipo)}</div>
        <div>Total factura: <b>${pesos(d.total)}</b></div>
        <div>Retención: <b>${pesos(p?.retencion.total_retenciones ?? 0)}</b></div>
        <div>Neto a pagar: <b>${pesos(p?.neto_a_pagar ?? d.total)}</b></div>
        <div style="margin-top:8px;opacity:.8;font-size:12.5px">${pie}</div>
      </div>`,
      icon: 'question', showCancelButton: true, confirmButtonText: a?.paso === 1 ? 'Dar primera aprobación' : 'Causar', cancelButtonText: 'Cancelar', focusConfirm: true,
    });
    if (!r.isConfirmed) return;
    const siguiente = this.siguienteId(d.id);
    this.trabajando.set(true);
    this.api.compraCausar(d.id, { cuenta: f.cuenta, cc: f.cc || null, tipo_operacion: f.tipo, nota: this.nota().trim() || null }).subscribe({
      next: res => {
        this.trabajando.set(false);
        const entryId = res['entry_id'] ? String(res['entry_id']) : null;
        if (entryId) {
          this.ultima.set({ numero: d.numero, entryId, texto: `Factura ${d.numero} causada.` });
          this.ctx.avisarCambios();
          void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', title: `Factura ${d.numero} causada`, timer: 2200, showConfirmButton: false });
        } else {
          // Primera de dos aprobaciones: queda EN_REVISION y la bandeja sigue con la siguiente.
          const quien = String(res['revision_por'] ?? this.usuario()?.nombre ?? 'usted');
          this.ultima.set({ numero: d.numero, entryId: null, texto: `Primera aprobación de ${quien} en ${d.numero} · falta una segunda persona.` });
          void Swal.fire({ toast: true, position: 'bottom-end', icon: 'info', title: `Primera aprobación registrada · falta otra persona`, timer: 2600, showConfirmButton: false });
        }
        this.cargar(siguiente ?? undefined);
      },
      error: e => {
        this.trabajando.set(false);
        const segregacion = e?.error?.codigo === 'SEGREGACION' || e?.error?.code === 'SEGREGACION' || /persona distinta/i.test(mensajeError(e));
        void Swal.fire({ icon: segregacion ? 'warning' : 'error', title: segregacion ? 'Falta otra persona' : 'No se pudo causar', text: mensajeError(e) });
      },
    });
  }

  async descartar(): Promise<void> {
    const d = this.detalle();
    if (!d || !this.pendiente() || this.trabajando()) return;
    const r = await Swal.fire({
      title: `Descartar ${escapar(d.numero)}`,
      html: `<span style="font-size:14px">${escapar(d.proveedor_nombre ?? d.proveedor_nit)} · ${pesos(d.total)}<br>No se contabiliza. El motivo queda en la bitácora.</span>`,
      input: 'textarea', inputLabel: 'Motivo', inputPlaceholder: 'Ej.: factura duplicada, no corresponde a la empresa…',
      showCancelButton: true, confirmButtonText: 'Descartar', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626',
      inputValidator: v => (!v?.trim() ? 'Indique el motivo' : null),
    });
    if (!r.isConfirmed) return;
    const siguiente = this.siguienteId(d.id);
    this.trabajando.set(true);
    this.api.compraDescartar(d.id, String(r.value).trim()).subscribe({
      next: () => {
        this.trabajando.set(false);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', title: `Factura ${d.numero} descartada`, timer: 2000, showConfirmButton: false });
        this.cargar(siguiente ?? undefined);
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo descartar', text: mensajeError(e) }); },
    });
  }

  /** Causación masiva SOLO de las que superan el umbral con regla (historial u homologación) [P-08]; el servidor dice por qué quedó cada una. */
  async causarAltaConfianza(): Promise<void> {
    if (this.trabajando()) return;
    const res = this.resumen();
    const umbral = this.porcentaje(this.umbralContabilizar());
    const r = await Swal.fire({
      title: 'Causar las de alta confianza',
      html: `<div style="text-align:left;font-size:14px;line-height:1.55">
        De <b>${res.n}</b> por causar, <b>${res.lote}</b> ${res.lote === 1 ? 'cumple' : 'cumplen'} las dos condiciones:
        <ul style="margin:8px 0 8px 18px;padding:0"><li>confianza ≥ ${umbral}</li><li>una regla que respalde la cuenta (historial del proveedor u homologación)</li></ul>
        Aun así, el lote no causa ni firma las que la causación asistida tiene pendientes de revisión ni las que piden dos personas: quedan a revisión.
        Las demás se quedan en la bandeja para revisarlas una por una.</div>`,
      icon: 'question', showCancelButton: true, confirmButtonText: 'Causar en lote', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.trabajando.set(true);
    this.api.comprasCausarAltaConfianza().subscribe({
      next: out => {
        this.trabajando.set(false);
        const causadas = Number(out['causadas'] ?? 0), aRevision = Number(out['a_revision'] ?? 0);
        const errores = (out['errores'] as string[] | undefined) ?? [];
        const umbralSrv = numero(out['umbral'], this.umbralContabilizar());
        const revision = (out['revision'] as EnRevision[] | undefined) ?? [];
        const motivos = revision.slice(0, 12)
          .map(x => `<li><b>${escapar(x.numero)}</b> · ${escapar(x.proveedor ?? '')}: ${escapar(x.motivo)}</li>`);
        const resto = aRevision - motivos.length;
        if (causadas > 0) this.ctx.avisarCambios();
        void Swal.fire({
          icon: causadas > 0 ? 'success' : 'info',
          title: causadas > 0 ? `${causadas} ${causadas === 1 ? 'factura causada' : 'facturas causadas'}` : aRevision > 0 || errores.length > 0 ? 'Ninguna se causó en el lote' : 'Ninguna factura cumplió el umbral',
          html: `<div style="text-align:left;font-size:13.5px;line-height:1.5">
            <p style="margin:0 0 6px"><b>${aRevision}</b> ${aRevision === 1 ? 'queda' : 'quedan'} para revisión (umbral ${this.porcentaje(umbralSrv)} con regla):</p>
            ${motivos.length ? `<ul style="margin:0 0 6px 18px;padding:0">${motivos.join('')}${resto > 0 ? `<li>… y ${resto} más</li>` : ''}</ul>` : ''}
            ${errores.length ? `<p style="margin:8px 0 4px;color:#B91C1C"><b>No se pudieron causar:</b></p><ul style="margin:0 0 0 18px;padding:0">${errores.map(x => `<li>${escapar(x)}</li>`).join('')}</ul>` : ''}
          </div>`,
          confirmButtonText: 'Entendido', width: 620,
        });
        this.cargar();
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo causar en lote', text: mensajeError(e) }); },
    });
  }

  // ── RADIAN (receptor) ──────────────────────────────────────────────────────

  radianHabilitado(codigo: string): boolean {
    const d = this.detalle();
    if (!d || this.trabajando() || d.estado === 'DESCARTADA') return false;
    const actual = d.radian_estado ?? 'SIN_EVENTOS';
    if (codigo === '031') return actual !== 'ACEPTADA' && actual !== 'RECLAMADA';
    return EVENTOS_RADIAN.find(e => e.codigo === codigo)?.requiere === actual;
  }

  radianHecho(estado: string): boolean {
    const actual = this.detalle()?.radian_estado ?? 'SIN_EVENTOS';
    if (actual === 'RECLAMADA') return estado === 'RECLAMADA';
    return (ORDEN_RADIAN[actual] ?? 0) >= (ORDEN_RADIAN[estado] ?? 99);
  }

  async radian(codigo: string): Promise<void> {
    const d = this.detalle();
    if (!d || !this.radianHabilitado(codigo)) return;
    let motivo: string | undefined;
    let concepto: string | undefined;
    if (codigo === '031') {
      const opciones = CONCEPTOS_RECLAMO.map(c => `<option value="${c.codigo}">${c.codigo} · ${escapar(c.nombre)}</option>`).join('');
      const r = await Swal.fire({
        title: `Reclamo (031) · ${escapar(d.numero)}`,
        html: `<div style="text-align:left;display:flex;flex-direction:column;gap:8px;font-size:13.5px">
          <label>Concepto del reclamo<select id="rad-concepto" class="swal2-select" style="display:block;width:100%;margin:4px 0 0">${opciones}</select></label>
          <label>Motivo (se envía al emisor)<textarea id="rad-motivo" class="swal2-textarea" style="display:block;width:100%;margin:4px 0 0" placeholder="Describa la inconsistencia"></textarea></label>
          <span style="opacity:.75;font-size:12.5px">El reclamo rechaza la factura como título valor: queda RECLAMADA y no se puede causar.</span></div>`,
        showCancelButton: true, confirmButtonText: 'Enviar reclamo', cancelButtonText: 'Cancelar', confirmButtonColor: '#DC2626', focusConfirm: false,
        preConfirm: () => {
          const c = (document.getElementById('rad-concepto') as HTMLSelectElement | null)?.value ?? '';
          const m = (document.getElementById('rad-motivo') as HTMLTextAreaElement | null)?.value.trim() ?? '';
          if (!m) { Swal.showValidationMessage('Indique el motivo del reclamo'); return false; }
          return { concepto: c, motivo: m };
        },
      });
      if (!r.isConfirmed) return;
      concepto = (r.value as { concepto: string; motivo: string }).concepto;
      motivo = (r.value as { concepto: string; motivo: string }).motivo;
    } else {
      const ev = EVENTOS_RADIAN.find(e => e.codigo === codigo);
      const r = await Swal.fire({
        title: `${ev?.nombre ?? 'Evento'} (${codigo})`,
        html: `<span style="font-size:14px">Se registra el evento RADIAN para la factura <b>${escapar(d.numero)}</b> de ${escapar(d.proveedor_nombre ?? d.proveedor_nit)}.</span>`,
        icon: 'question', showCancelButton: true, confirmButtonText: 'Registrar evento', cancelButtonText: 'Cancelar',
      });
      if (!r.isConfirmed) return;
    }
    this.trabajando.set(true);
    this.api.compraRadian(d.id, codigo, motivo, concepto).subscribe({
      next: out => {
        this.trabajando.set(false);
        const nuevo = out as unknown as DetalleCompra;
        this.detalle.set({ ...d, ...nuevo });
        this.facturas.update(fs => fs.map(f => (f.id === d.id ? { ...f, radian_estado: nuevo.radian_estado, radian_concepto: nuevo.radian_concepto, estado: nuevo.estado } : f)));
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', title: `Evento ${codigo} registrado`, timer: 2000, showConfirmButton: false });
      },
      error: e => { this.trabajando.set(false); void Swal.fire({ icon: 'error', title: 'No se pudo registrar el evento', text: mensajeError(e) }); },
    });
  }

  // ── Subir XML / ZIP (arrastrar y soltar) ───────────────────────────────────

  alArrastrar(ev: DragEvent): void {
    if (!ev.dataTransfer?.types?.includes('Files')) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'copy';
    this.arrastrando.set(true);
  }

  alSalirArrastre(ev: DragEvent): void {
    const actual = ev.currentTarget as HTMLElement, hacia = ev.relatedTarget as Node | null;
    if (!hacia || !actual.contains(hacia)) this.arrastrando.set(false);
  }

  alSoltar(ev: DragEvent): void {
    ev.preventDefault();
    this.arrastrando.set(false);
    this.subir(Array.from(ev.dataTransfer?.files ?? []));
  }

  elegirArchivos(): void {
    this.archivoInput()?.nativeElement.click();
  }

  alElegir(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    this.subir(Array.from(input.files ?? []));
    input.value = '';
  }

  private subir(archivos: File[]): void {
    const validos = archivos.filter(a => /\.(xml|zip)$/i.test(a.name));
    const ignorados = archivos.length - validos.length;
    if (!validos.length) {
      if (archivos.length) {
        void Swal.fire({ icon: 'info', title: 'Solo XML o ZIP',
          text: 'La bandeja recibe facturas electrónicas (XML UBL 2.1) o ZIP con ellas. Los extractos van en Tesorería y las hojas de cálculo en Interoperabilidad.' });
      }
      return;
    }
    this.subiendo.set(true);
    this.api.subirArchivos(validos).subscribe({
      next: rs => {
        this.subiendo.set(false);
        const recibidos = rs as unknown as Recibido[];
        const nuevas = recibidos.flatMap(r => r.documentos ?? []).map(x => x.factura_compra_id).filter((x): x is string => !!x);
        const filas = recibidos.map(r => {
          const docs = r.documentos ?? [];
          const tono = /RECHAZ|ERROR|DUPLIC/i.test(r.estado) ? '#B91C1C' : /CUARENTENA|PENDIENTE/i.test(r.estado) ? '#B45309' : '#047857';
          return `<tr><td style="padding:4px 6px;text-align:left;word-break:break-all">${escapar(r.nombre)}</td>
            <td style="padding:4px 6px;color:${tono};font-weight:700">${escapar(r.estado)}</td>
            <td style="padding:4px 6px;text-align:left">${escapar(r.mensaje ?? '')}${docs.length ? ` · ${docs.map(x => escapar(String(x.numero ?? ''))).join(', ')}` : ''}</td></tr>`;
        }).join('');
        void Swal.fire({
          icon: nuevas.length ? 'success' : 'info',
          title: nuevas.length ? `${nuevas.length} ${nuevas.length === 1 ? 'factura nueva' : 'facturas nuevas'} en la bandeja` : 'Archivos recibidos',
          html: `<div style="max-height:320px;overflow:auto"><table style="width:100%;font-size:12.5px;border-collapse:collapse">${filas}</table></div>
            ${ignorados ? `<p style="font-size:12.5px;opacity:.75">${ignorados} archivo(s) ignorados: no son XML ni ZIP.</p>` : ''}`,
          confirmButtonText: 'Ver en la bandeja', width: 640,
        });
        if (nuevas.length) { this.filtroEstado.set('pendientes'); this.filtroNivel.set(''); this.texto.set(''); }
        this.cargar(nuevas[0]);
      },
      error: e => { this.subiendo.set(false); void Swal.fire({ icon: 'error', title: 'No se pudieron recibir los archivos', text: mensajeError(e) }); },
    });
  }

  descargarOriginal(): void {
    const a = this.archivoOriginal();
    if (!a?.archivoId) return;
    this.api.archivoOriginal(a.archivoId).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const enlace = document.createElement('a');
        enlace.href = url;
        enlace.download = a.nombre || `${a.sha}.xml`;
        document.body.appendChild(enlace);
        enlace.click();
        enlace.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: e => void Swal.fire({ icon: 'error', title: 'No se pudo descargar el original', text: mensajeError(e) }),
    });
  }

  copiar(texto: string | null | undefined, que: string): void {
    if (!texto) return;
    navigator.clipboard?.writeText(texto).then(
      () => void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', title: `${que} copiado`, timer: 1400, showConfirmButton: false }),
      () => {},
    );
  }

  // ── Drill-down ─────────────────────────────────────────────────────────────

  verProveedor(d: FacturaCompra): void {
    if (d.proveedor_id) this.panel.abrir({ tipo: 'tercero', id: d.proveedor_id, titulo: d.proveedor_nombre ?? 'Proveedor' });
  }

  verCuenta(codigo: string | null | undefined): void {
    if (codigo) this.panel.abrir({ tipo: 'cuenta', codigo });
  }

  verParametro(clave: string): void {
    this.panel.abrir({ tipo: 'parametro', clave });
  }

  verAsiento(entryId: string | null | undefined, numero?: string): void {
    if (entryId) this.panel.abrir({ tipo: 'comprobante', id: entryId, titulo: numero ? `Causación ${numero}` : 'Comprobante' });
  }

  // ── Presentación ───────────────────────────────────────────────────────────

  nivel(conf: number | null | undefined): Nivel {
    const c = numero(conf, 0);
    if (c >= this.umbralContabilizar()) return 'alta';
    if (c >= this.umbralBandeja()) return 'media';
    return 'baja';
  }

  nivelTexto(n: Nivel): string {
    return n === 'alta' ? 'Alta' : n === 'media' ? 'Bandeja' : 'Baja';
  }

  nivelAyuda(n: Nivel): string {
    const alta = this.porcentaje(this.umbralContabilizar()), bandeja = this.porcentaje(this.umbralBandeja());
    if (n === 'alta') return `Confianza ≥ ${alta}: con regla del proveedor se puede causar en lote, salvo lo que la causación asistida tenga pendiente`;
    if (n === 'media') return `Confianza entre ${bandeja} y ${alta}: revisar en la bandeja`;
    return `Confianza < ${bandeja}: revisión cuidadosa (doble aprobación según la política)`;
  }

  causableEnLote(f: FacturaCompra): boolean {
    return f.estado === 'RECIBIDA' && numero(f.confianza, 0) >= this.umbralContabilizar() && tieneRegla(f);
  }

  motivoRevision(f: FacturaCompra, umbral = this.umbralContabilizar()): string {
    const c = numero(f.confianza, 0);
    const partes: string[] = [];
    if (c < umbral) partes.push(`confianza ${this.porcentaje(c)} < ${this.porcentaje(umbral)}`);
    if (!tieneRegla(f)) partes.push('sin regla que respalde la cuenta sugerida');
    return partes.join(' y ') || 'revisar';
  }

  conRegla(f: FacturaCompra): boolean { return tieneRegla(f); }

  reglaTexto(o: ReglaOrigen | null | undefined): string {
    return o === 'HOMOLOGACION' ? 'Regla: homologación proveedor → cuenta' : o === 'HISTORIAL' ? 'Regla: historial del proveedor' : 'Con regla';
  }

  conceptoReclamo(codigo: string | null | undefined): string {
    return CONCEPTOS_RECLAMO.find(c => c.codigo === codigo)?.nombre ?? '';
  }

  porcentaje(v: number | null | undefined): string {
    const n = numero(v, 0) * 100;
    return `${(Math.round(n * 10) / 10).toString().replace('.', ',')} %`;
  }

  estadoChip(e: EstadoCompra): string {
    switch (e) {
      case 'CAUSADA': return 'fin-chip fin-chip--ok';
      case 'RECLAMADA': return 'fin-chip fin-chip--danger';
      case 'DESCARTADA': return 'fin-chip';
      case 'EN_REVISION': return 'fin-chip fin-chip--warn';
      default: return 'fin-chip fin-chip--info';
    }
  }

  estadoTexto(e: EstadoCompra): string {
    return ({ RECIBIDA: 'Por causar', EN_REVISION: 'Segunda aprobación pendiente', CAUSADA: 'Causada', DESCARTADA: 'Descartada', RECLAMADA: 'Reclamada' } as Record<string, string>)[e] ?? e;
  }

  radianTexto(e: EstadoRadian | null): string {
    return ({ SIN_EVENTOS: 'RADIAN: sin eventos', ACUSE: 'Acuse 030', RECIBO: 'Recibo 032', ACEPTADA: 'Aceptada 033', RECLAMADA: 'Reclamo 031' } as Record<string, string>)[e ?? 'SIN_EVENTOS'] ?? String(e);
  }

  radianChip(e: EstadoRadian | null): string {
    switch (e) {
      case 'ACEPTADA': return 'fin-chip fin-chip--ok';
      case 'RECLAMADA': return 'fin-chip fin-chip--danger';
      case 'ACUSE': case 'RECIBO': return 'fin-chip fin-chip--violeta';
      default: return 'fin-chip';
    }
  }

  calidadTono(q: number | null | undefined): 'ok' | 'warn' | 'danger' {
    const n = numero(q, 0);
    return n >= 80 ? 'ok' : n >= 50 ? 'warn' : 'danger';
  }

  nombreCuenta(codigo: string | null | undefined): string {
    return codigo ? this.nombresCuenta().get(codigo) ?? '' : '';
  }

  diasParaVencer(f: FacturaCompra): number | null {
    if (!f.vencimiento) return null;
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    const v = new Date(f.vencimiento.substring(0, 10) + 'T00:00:00');
    return Math.round((v.getTime() - hoy.getTime()) / 86400000);
  }

  /** «retencion.honorarios.tarifa_declarante» dentro del aviso del motor → clave del parámetro para abrirlo. */
  clavePendiente(texto: string | null): string | null {
    return texto?.match(/«([a-z0-9_.]+)»/i)?.[1] ?? null;
  }

  pasoTexto(p: PasoLinaje): string {
    return Object.entries(p).filter(([k]) => k !== 'paso' && k !== 'sha256').map(([k, v]) => `${k}: ${v}`).join(' · ');
  }

  corto(s: string | null | undefined, n = 12): string {
    if (!s) return '—';
    return s.length > n * 2 ? `${s.substring(0, n)}…${s.substring(s.length - 6)}` : s;
  }

  private siguienteId(id: string): string | null {
    const vs = this.visibles();
    const i = vs.findIndex(f => f.id === id);
    if (i < 0) return null;
    return vs[i + 1]?.id ?? vs[i - 1]?.id ?? null;
  }
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function esPendiente(f: FacturaCompra): boolean {
  return f.estado === 'RECIBIDA' || f.estado === 'EN_REVISION';
}

/** La sugerencia está respaldada por una regla (historial del proveedor u homologación): `con_regla` del servidor. */
function tieneRegla(f: FacturaCompra): boolean {
  const c = f.con_regla;
  return c === true || Number(c) === 1 || (c === undefined && !!f.regla_origen);
}

/** Tipo de operación por defecto: la cuenta sugerida da una pista (5110/6110 honorarios, 14/15 bienes, lo demás servicios). */
function sugerirTipo(f: FacturaCompra): TipoOperacion {
  const c = f.cuenta_sugerida ?? '';
  if (/^(5110|6110)/.test(c)) return 'HONORARIO';
  if (/^(14|15)/.test(c)) return 'COMPRA';
  return 'SERVICIO';
}

function numero(v: unknown, porDefecto: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  return v !== null && v !== undefined && v !== '' && Number.isFinite(n) ? n : porDefecto;
}

function leerJson<T>(v: unknown): T | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string') return v as T;
  try { return JSON.parse(v) as T; } catch { return null; }
}

function normalizar(t: string | null | undefined): string {
  return (t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}
