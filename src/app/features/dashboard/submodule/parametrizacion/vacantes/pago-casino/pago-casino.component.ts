import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatTabsModule } from '@angular/material/tabs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { catchError, forkJoin, of } from 'rxjs';

import { SharedModule } from '@/app/shared/shared.module';
import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { FieldConfig } from '@/app/shared/components/dynamic-form-dialog/dynamic-form-dialog.component';
import { AyudanteParametrizacion } from '../../compartido/ayudante-parametrizacion';
import { ColumnDefinition } from '@/app/shared/models/advanced-table-interface';
// Buscador inteligente de Crear Vacante (standalone): se reutiliza tal cual.
import { SmartSelectComponent } from '@/app/features/dashboard/submodule/vacancies/components/smart-select/smart-select.component';
import {
  CalendarioPago, CentroGrupoPago, CentroOpcion, EmpresaVacante, GrupoPago, OrigenCasino, PagoModoCentro,
  ParametrizacionVacantesService, PoliticaCasino, ResolucionPagoCasino,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { Temporal, TemporalesService } from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/temporales.service';
// Diálogos existentes: se IMPORTAN desde su ubicación actual (CONTRATO §3), no se mueven.
import {
  CalendarioPagoDialogComponent, CalendarioPagoDialogData,
} from '../../compartido/dialogos/calendario-pago-dialog.component';
import {
  PoliticaCasinoDialogComponent, PoliticaCasinoDialogData,
} from '../../compartido/dialogos/politica-casino-dialog.component';

import { PaginaParametrizacionComponent } from '../../compartido/pagina-parametrizacion.component';
import {
  FiltrosCentroJerarquicos, OpcionFiltroCentro, OpcionFiltroEmpresa, OpcionFiltroTemporal,
} from '../compartido-vac/filtros-centro-jerarquicos'; // común de vacantes (una sola copia en el módulo)

/**
 * Una fila de la edición LOCAL de «Centro + Casino». `grupo_pago_id` null = todo el centro.
 *
 * `politica_defecto_*` es el casino por defecto del grupo: si lo tiene, el centro no puede
 * darle otro (el backend responde CASINO_CONTRADICE_GRUPO).
 */
export interface FilaCasinoCentro {
  grupo_pago_id: number | null;
  etiqueta: string;
  politica_defecto_id: number | null;
  politica_defecto_codigo: string | null;
  /** null = sin fila: el centro/grupo no queda con ninguna política propia. */
  politica_casino_id: number | null;
}

/** Pestañas de esta pantalla, en orden. El slug es el que se usa en `?pestana=`. */
export const PESTANAS_PAGO_CASINO = [
  'calendarios', 'grupos', 'politicas', 'centro-pago', 'centro-casino', 'probar',
] as const;
export type PestanaPagoCasino = typeof PESTANAS_PAGO_CASINO[number];

/**
 * /dashboard/parametrizacion/vacantes/pago-casino
 *
 * Grupos de pago, fechas de pago y casino. Tres catálogos y dos relaciones por centro:
 *   calendario_pago → CUÁNDO se paga. El texto del documento y el estado VIGENTE/VENCIDO
 *                     los calcula el BACKEND; aquí solo se muestran.
 *   politica_casino → si hay casino, qué comidas y cuánto vale cada una.
 *   grupo_pago      → el grupo, con su casino POR DEFECTO.
 *   centro + grupos → qué grupos tiene el centro y con qué calendario cada uno.
 *   centro + casino → la política del centro entero o la de uno de sus grupos.
 *
 * Precedencia del casino (la resuelve el backend): CENTRO_GRUPO → GRUPO → CENTRO.
 *
 * Extraído de `ParametrizacionVacantesComponent` (pestañas 13-18). Ya NO hay índices de pestaña
 * cableados (TAB_CENTRO_PAGO / TAB_CENTRO_CASINO): el resumen de la Cadena entra por RUTA con
 * `?pestana=centro-pago&centro=<id>` o `?pestana=centro-casino&centro=<id>`.
 */
@Component({
  selector: 'app-param-vac-pago-casino',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SharedModule, StandardFilterTable, MatTabsModule, MatDialogModule, MatSnackBarModule,
    MatIconModule, MatButtonModule, MatTooltipModule, MatProgressSpinnerModule, MatSlideToggleModule,
    SmartSelectComponent, PaginaParametrizacionComponent,
  ],
  templateUrl: './pago-casino.component.html',
  styleUrls: ['./pago-casino.component.css'],
})
export class PagoCasinoComponent implements OnInit {
  private svc = inject(ParametrizacionVacantesService);
  private temporalesSvc = inject(TemporalesService);
  private dialog = inject(MatDialog);
  /** Diálogos y avisos comunes de Parametrización (compartido/ayudante-parametrizacion.ts). */
  private ay = new AyudanteParametrizacion();
  private route = inject(ActivatedRoute);

  readonly pageSizeOptions = [10, 25, 50, 100];
  readonly pestanas = PESTANAS_PAGO_CASINO;

  /** Pestaña activa (índice en `PESTANAS_PAGO_CASINO`). */
  tabActivo = signal(0);

  // ── Datos de apoyo de los filtros encadenados ────────────────────────────
  temporales = signal<Temporal[]>([]);
  empresas = signal<EmpresaVacante[]>([]);
  opcionesCentro = signal<CentroOpcion[]>([]);

  // ── Catálogos ─────────────────────────────────────────────────────────────
  calendarios = signal<CalendarioPago[]>([]);
  verCalendariosInactivos = signal(false);
  politicasCasino = signal<PoliticaCasino[]>([]);
  verPoliticasInactivas = signal(false);
  gruposPago = signal<GrupoPago[]>([]);
  verGruposPagoInactivos = signal(false);

  /** Solo los vivos: es lo que se puede asignar a un centro o poner de casino por defecto. */
  calendariosActivos = computed(() => this.calendarios().filter(c => c.activo !== false));
  politicasActivas = computed(() => this.politicasCasino().filter(p => p.activo !== false));

  calendariosInactivos = computed(() => this.calendarios().filter(c => !c.activo).length);
  politicasInactivas = computed(() => this.politicasCasino().filter(p => !p.activo).length);
  gruposPagoInactivos = computed(() => this.gruposPago().filter(g => !g.activo).length);

  readonly colCalendarios: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '128px', filterable: false },
    { name: 'codigo', header: 'Código', type: 'text', filterable: true, stickyStart: true, width: '20%' },
    { name: 'tipoTxt', header: 'Tipo', type: 'text', filterable: true, width: '160px' },
    { name: 'cuandoTxt', header: 'Cuándo paga', type: 'text', width: '220px' },
    // Lo arma el backend: si aquí se compusiera otra frase habría dos versiones del mismo texto.
    { name: 'texto_documento', header: 'Texto del documento', type: 'text', width: '30%' },
    { name: 'estado', header: 'Estado', type: 'status',
      statusConfig: { VENCIDO: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
    { name: 'centrosTxt', header: 'En uso', type: 'text', width: '170px' },
    { name: 'activo', header: 'Activo', type: 'status',
      statusConfig: { false: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  colCalendariosVisibles = computed<ColumnDefinition[]>(() =>
    this.verCalendariosInactivos()
      ? this.colCalendarios
      : this.colCalendarios.filter(c => c.name !== 'activo'));

  readonly colPoliticasCasino: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '128px', filterable: false },
    { name: 'codigo', header: 'Código', type: 'text', filterable: true, stickyStart: true, width: '22%' },
    { name: 'servicioTxt', header: 'Servicio', type: 'status',
      statusConfig: { 'No ofrece': { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
    { name: 'comidasTxt', header: 'Comidas', type: 'text', width: '26%' },
    { name: 'texto_documento', header: 'Texto del documento', type: 'text', width: '28%' },
    { name: 'usoTxt', header: 'En uso', type: 'text', width: '200px' },
    { name: 'activo', header: 'Activo', type: 'status',
      statusConfig: { false: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  colPoliticasVisibles = computed<ColumnDefinition[]>(() =>
    this.verPoliticasInactivas()
      ? this.colPoliticasCasino
      : this.colPoliticasCasino.filter(c => c.name !== 'activo'));

  readonly colGruposPago: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '128px', filterable: false },
    { name: 'numero', header: 'Número', type: 'text', filterable: true, stickyStart: true, width: '100px' },
    { name: 'nombre', header: 'Nombre', type: 'text', filterable: true, width: '26%' },
    { name: 'casinoTxt', header: 'Casino por defecto', type: 'text', filterable: true, width: '24%' },
    { name: 'centrosTxt', header: 'Centros asignados', type: 'text', width: '170px' },
    { name: 'descripcion', header: 'Descripción', type: 'text' },
    { name: 'activo', header: 'Activo', type: 'status',
      statusConfig: { false: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  colGruposPagoVisibles = computed<ColumnDefinition[]>(() =>
    this.verGruposPagoInactivos()
      ? this.colGruposPago
      : this.colGruposPago.filter(c => c.name !== 'activo'));

  // ── Centro + Pago (edición local hasta «Guardar») ────────────────────────

  centroPagoSel = signal<number | null>(null);
  cargandoCentroPago = signal(false);
  guardandoCentroPago = signal(false);
  /** TODOS los grupos activos frente al centro; se editan `asignada` y su calendario. */
  filasPago = signal<CentroGrupoPago[]>([]);
  private firmaPagoOriginal = signal('');
  /** Si Crear Vacante exigirá grupo de pago en este centro. Lo deciden los datos. */
  pagoModo = signal<PagoModoCentro | null>(null);

  pagoSucio = computed(() => this.firmaPago(this.filasPago()) !== this.firmaPagoOriginal());
  /** Un grupo marcado sin calendario no se puede guardar: el PUT exige los dos. */
  gruposSinCalendario = computed(() => this.filasPago().filter(f => f.asignada && f.calendario_pago_id == null));
  gruposDelCentro = computed(() => this.filasPago().filter(f => f.asignada).length);

  centroPagoNombre = computed(() =>
    this.opcionesCentro().find(c => c.id === this.centroPagoSel())?.etiqueta ?? '');

  // ── Centro + Casino (edición local hasta «Guardar») ──────────────────────

  centroCasinoSel = signal<number | null>(null);
  cargandoCentroCasino = signal(false);
  guardandoCentroCasino = signal(false);
  filasCasino = signal<FilaCasinoCentro[]>([]);
  private firmaCasinoOriginal = signal('');

  casinoSucio = computed(() => this.firmaCasino(this.filasCasino()) !== this.firmaCasinoOriginal());

  /**
   * Filas que el backend rechazaría con CASINO_CONTRADICE_GRUPO: el grupo trae casino por
   * defecto y aquí se le está poniendo otro. Se bloquea antes de mandarlo.
   */
  casinoContradice = computed(() => this.filasCasino().filter(f =>
    f.grupo_pago_id !== null && f.politica_defecto_id != null
    && f.politica_casino_id != null && f.politica_casino_id !== f.politica_defecto_id));

  centroCasinoNombre = computed(() =>
    this.opcionesCentro().find(c => c.id === this.centroCasinoSel())?.etiqueta ?? '');

  /**
   * Lo que de verdad le aplica a cada grupo, resuelto POR EL BACKEND.
   *
   * La tabla enseña las EXCEPCIONES guardadas, y eso confunde: un grupo «sin política
   * propia» sí tiene casino, el del centro o el de su grupo. Aquí se guarda el resultado de
   * `resolver-pago-casino` —el mismo que usará Crear Vacante— para poder enseñarlo al lado.
   */
  casinoResuelto = signal<Map<number, ResolucionPagoCasino>>(new Map());
  casinoSinResolver = signal<Map<number, string>>(new Map());

  /** De dónde salió el casino de cada grupo. El enum crudo no dice nada al usuario. */
  readonly origenCasinoTxt: Record<OrigenCasino, string> = {
    CENTRO_GRUPO: 'Centro + grupo',
    GRUPO: 'Por defecto del grupo',
    CENTRO: 'Todo el centro',
  };

  // ── Probar (resolver-pago-casino para un centro y un grupo) ──────────────

  centroProbarSel = signal<number | null>(null);
  /** Solo los grupos ASIGNADOS al centro: los demás no se pueden resolver. */
  gruposProbar = signal<CentroGrupoPago[]>([]);
  grupoProbarSel = signal<number | null>(null);
  cargandoGruposProbar = signal(false);
  probando = signal(false);
  resultadoProbar = signal<ResolucionPagoCasino | null>(null);
  errorProbar = signal<{ mensaje: string; codigo: string | null } | null>(null);

  centroProbarNombre = computed(() =>
    this.opcionesCentro().find(c => c.id === this.centroProbarSel())?.etiqueta ?? '');

  // ── Filtros encadenados con buscador (temporal → empresa → centro) ───────
  // Una instancia por pestaña: compartir el estado haría que moverse de pestaña cambiara lo que
  // el usuario estaba mirando en la otra.

  opcionesTemporalFiltro = computed<OpcionFiltroTemporal[]>(() =>
    this.temporales()
      .filter(t => t.id != null)
      .map(t => ({ id: t.id!, nombre: t.nombre_display }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')));

  opcionesEmpresaFiltro = computed<OpcionFiltroEmpresa[]>(() =>
    this.empresas()
      .map(e => ({
        ref: e.empresa_usuaria_ref,
        nombre: e.nombre ?? e.nombre_excel ?? `Empresa ${e.empresa_usuaria_ref}`,
        temporalRef: e.temporal_config_ref ?? null,
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')));

  /** ref de empresa -> su temporal y su nombre, para colgar de ahí los centros. */
  private empresaPorRef = computed(() => {
    const m = new Map<number, OpcionFiltroEmpresa>();
    for (const e of this.opcionesEmpresaFiltro()) if (e.ref != null) m.set(e.ref, e);
    return m;
  });

  opcionesCentroFiltro = computed<OpcionFiltroCentro[]>(() => {
    const empresas = this.empresaPorRef();
    return this.opcionesCentro().map(c => ({
      id: c.id,
      etiqueta: c.etiqueta,
      empresaRef: c.empresa_usuaria_ref,
      temporalRef: c.empresa_usuaria_ref == null ? null : empresas.get(c.empresa_usuaria_ref)?.temporalRef ?? null,
    }));
  });

  private nuevoFiltro(conTodos: boolean): FiltrosCentroJerarquicos {
    return new FiltrosCentroJerarquicos(
      () => this.opcionesTemporalFiltro(), () => this.opcionesEmpresaFiltro(),
      () => this.opcionesCentroFiltro(), conTodos);
  }

  /** Temporal y empresa acotan; el centro es la selección de trabajo. */
  filtrosPago = this.nuevoFiltro(false);
  filtrosCasino = this.nuevoFiltro(false);
  filtrosProbar = this.nuevoFiltro(false);

  valorTemporalFiltro = (t: OpcionFiltroTemporal) => t.id;
  etiquetaTemporalFiltro = (t: OpcionFiltroTemporal) => t.nombre;
  valorEmpresaFiltro = (e: OpcionFiltroEmpresa) => e.ref;
  etiquetaEmpresaFiltro = (e: OpcionFiltroEmpresa) => e.nombre;
  valorCentroFiltro = (c: OpcionFiltroCentro) => c.id;
  etiquetaCentroFiltro = (c: OpcionFiltroCentro) => c.etiqueta;
  /** Lo que distingue dos fincas homónimas es su empresa. */
  detalleCentroFiltro = (c: OpcionFiltroCentro) =>
    c.empresaRef == null ? null : this.empresaPorRef().get(c.empresaRef)?.nombre ?? null;

  // ── Arranque ──────────────────────────────────────────────────────────────

  ngOnInit(): void {
    this.cargarTodo();
    this.aplicarQueryParams();
  }

  cargarTodo(): void {
    this.cargarTemporales();
    this.cargarEmpresas();
    this.cargarOpcionesCentro();
    this.cargarCalendariosPago();
    this.cargarPoliticasCasino();
    this.cargarGruposPago();
    // Al recargar, lo que se está editando se vuelve a pedir (descarta cambios locales).
    if (this.centroPagoSel() != null) this.cargarCentroPago();
    if (this.centroCasinoSel() != null) this.cargarCentroCasino();
    if (this.centroProbarSel() != null) this.cargarGruposProbar();
  }

  /**
   * Entrada por ruta desde el resumen de la Cadena (antes `irACentroPago` / `irACentroCasino`
   * con índices cableados): `?pestana=centro-pago&centro=123`.
   */
  private aplicarQueryParams(): void {
    const q = this.route.snapshot.queryParamMap;
    const pestana = q.get('pestana') as PestanaPagoCasino | null;
    const idx = pestana ? this.pestanas.indexOf(pestana) : -1;
    if (idx >= 0) this.tabActivo.set(idx);
    const centroTxt = q.get('centro');
    const centro = centroTxt != null && centroTxt !== '' && Number.isFinite(Number(centroTxt))
      ? Number(centroTxt) : null;
    if (centro == null) return;
    if (pestana === 'centro-pago') this.cambiarCentroPago(centro);
    else if (pestana === 'centro-casino') this.cambiarCentroCasino(centro);
    else if (pestana === 'probar') this.cambiarCentroProbar(centro);
  }

  cambiarTab(indice: number): void {
    this.tabActivo.set(indice);
  }

  // ── Carga de apoyo ────────────────────────────────────────────────────────

  cargarTemporales(): void {
    this.temporalesSvc.listar(false).subscribe({
      next: r => this.temporales.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar las temporales', e),
    });
  }

  cargarEmpresas(): void {
    this.svc.listarEmpresas().subscribe({
      next: r => this.empresas.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar las empresas habilitadas', e),
    });
  }

  cargarOpcionesCentro(): void {
    this.svc.opcionesCentro().subscribe({
      next: r => {
        this.opcionesCentro.set(r ?? []);
        // Si se entró por ruta con un centro, ahora que se conocen los centros se rellenan hacia
        // arriba su empresa y su temporal en los filtros.
        this.resincronizarFiltro(this.filtrosPago, this.centroPagoSel());
        this.resincronizarFiltro(this.filtrosCasino, this.centroCasinoSel());
        this.resincronizarFiltro(this.filtrosProbar, this.centroProbarSel());
      },
      error: e => this.ay.error('No se pudieron cargar los centros de costo', e),
    });
  }

  private resincronizarFiltro(f: FiltrosCentroJerarquicos, id: number | null): void {
    if (id != null) f.elegirCentro(id);
  }

  // ── Calendarios de pago ──────────────────────────────────────────────────

  cargarCalendariosPago(): void {
    // Sin `activo`: esta pantalla administra, así que también ve los retirados.
    this.svc.listarCalendariosPago().subscribe({
      next: r => this.calendarios.set((r ?? []).map(c => ({
        ...c,
        // Columnas derivadas: la tabla compartida pinta propiedades planas.
        tipoTxt: c.tipo === 'RECURRENTE_MENSUAL' ? 'Recurrente mensual' : 'Fechas específicas',
        cuandoTxt: c.tipo === 'RECURRENTE_MENSUAL'
          ? `Días ${c.dia_pago_1 ?? '—'} y ${c.dia_pago_2 ?? '—'} de cada mes`
          : `${(c.fechas ?? []).length} fecha(s) · última: ${c.ultima_fecha ?? '—'}`,
        centrosTxt: c.centros_asignados
          ? `${c.centros_asignados} grupo(s) de centro`
          : 'Sin usar todavía',
      } as CalendarioPago))),
      error: e => this.ay.error('No se pudieron cargar los calendarios de pago', e),
    });
  }

  alternarCalendariosInactivos(ver: boolean): void {
    this.verCalendariosInactivos.set(ver);
  }

  nuevoCalendarioPago(): void { this.abrirCalendarioPago(null); }

  editarCalendarioPago(c: CalendarioPago): void { this.abrirCalendarioPago(c); }

  /**
   * Diálogo propio: un calendario de FECHAS_ESPECIFICAS lleva una LISTA de fechas y
   * `DynamicFormDialogComponent` solo pinta campos sueltos.
   */
  private abrirCalendarioPago(c: CalendarioPago | null,
                              opts: { duplicar?: boolean; alGuardar?: (nuevo: CalendarioPago) => void } = {}): void {
    const modo = opts.duplicar ? 'duplicar' : (c ? 'edicion' : 'alta');
    const data: CalendarioPagoDialogData = { calendario: c, modo, enUso: c?.centros_asignados ?? 0 };
    const ref = this.dialog.open(CalendarioPagoDialogComponent, { width: 'min(640px, 95vw)', data });
    ref.afterClosed().subscribe(body => {
      if (!body) return;
      // El PUT es reemplazo completo: el cuerpo del diálogo ya trae solo lo del tipo elegido.
      // Duplicar SIEMPRE crea, aunque el diálogo venga relleno de otro calendario.
      const edita = !!c?.id && !opts.duplicar;
      const peticion = edita
        ? this.svc.actualizarCalendarioPago(c!.id!, body)
        : this.svc.crearCalendarioPago(body);
      peticion.subscribe({
        next: (guardado) => this.ay.ok(edita ? 'Calendario actualizado' : 'Calendario creado', () => {
          this.cargarCalendariosPago();
          if (!edita && guardado) opts.alGuardar?.(guardado);
        }),
        error: e => this.ay.error('No se pudo guardar el calendario de pago', e),
      });
    });
  }

  // ── Tocar el catálogo SIN salir del centro ───────────────────────────────
  // En Centro + PAGO no se editan las fechas a propósito (decisión del usuario, 2026-09-17):
  // desde aquí solo se ELIGE el calendario, y para cambiar sus fechas se va a la pestaña
  // «Calendarios de pago». Queda la copia, que no toca nada existente.
  // En Centro + CASINO vale lo mismo (2026-09-17): el valor se cambia en «Políticas de casino».

  /** Copia ese calendario en uno nuevo y lo deja elegido en la fila (sin guardar todavía). */
  duplicarCalendarioDeFila(f: CentroGrupoPago): void {
    const cal = this.calendarios().find(c => c.id === f.calendario_pago_id);
    if (!cal) return;
    this.abrirCalendarioPago(cal, {
      duplicar: true,
      alGuardar: nuevo => this.cambiarCalendarioDeGrupo(f, nuevo.id ?? null),
    });
  }

  /** Copia esa política en una nueva y la deja elegida en la fila (sin guardar todavía). */
  duplicarPoliticaDeFilaCasino(f: FilaCasinoCentro): void {
    const pol = this.politicasCasino().find(p => p.id === f.politica_casino_id);
    if (!pol) return;
    this.abrirPoliticaCasino(pol, {
      duplicar: true,
      alGuardar: nueva => this.cambiarPoliticaDeFila(f, nueva.id ?? null),
    });
  }

  /** El backend lo rechaza con CALENDARIO_EN_USO si algún grupo de centro lo usa. */
  toggleCalendarioPago(c: CalendarioPago): void {
    this.svc.estadoCalendarioPago(c.id!, !c.activo).subscribe({
      next: () => this.ay.ok(c.activo ? 'Calendario retirado' : 'Calendario activado',
                          () => this.cargarCalendariosPago()),
      error: e => this.ay.error('No se pudo cambiar el estado del calendario', e),
    });
  }

  // ── Políticas de casino ──────────────────────────────────────────────────

  cargarPoliticasCasino(): void {
    this.svc.listarPoliticasCasino().subscribe({
      next: r => this.politicasCasino.set((r ?? []).map(p => ({
        ...p,
        servicioTxt: p.ofrece_servicio ? 'Ofrece casino' : 'No ofrece',
        comidasTxt: (p.comidas ?? []).length
          ? (p.comidas ?? []).map(c => `${this.comidaTxt(c.comida)} ${this.pesos(c.valor)}`).join(' · ')
          : '—',
        usoTxt: this.usoPolitica(p),
      } as PoliticaCasino))),
      error: e => this.ay.error('No se pudieron cargar las políticas de casino', e),
    });
  }

  /** Dónde se está usando la política: es lo que impide retirarla (POLITICA_EN_USO). */
  private usoPolitica(p: PoliticaCasino): string {
    const partes: string[] = [];
    if (p.centros_asignados) partes.push(`${p.centros_asignados} centro(s)`);
    if (p.grupos_por_defecto?.length) partes.push(`defecto de ${p.grupos_por_defecto.join(', ')}`);
    return partes.length ? partes.join(' · ') : 'Sin usar todavía';
  }

  private comidaTxt(c: string): string {
    return c.charAt(0) + c.slice(1).toLowerCase();
  }

  alternarPoliticasInactivas(ver: boolean): void {
    this.verPoliticasInactivas.set(ver);
  }

  nuevaPoliticaCasino(): void { this.abrirPoliticaCasino(null); }

  editarPoliticaCasino(p: PoliticaCasino): void { this.abrirPoliticaCasino(p); }

  /** Diálogo propio: la política lleva la LISTA de comidas con su valor. */
  private abrirPoliticaCasino(p: PoliticaCasino | null,
                              opts: { duplicar?: boolean; alGuardar?: (nueva: PoliticaCasino) => void } = {}): void {
    const modo = opts.duplicar ? 'duplicar' : (p ? 'edicion' : 'alta');
    const data: PoliticaCasinoDialogData = { politica: p, modo, enUso: p?.centros_asignados ?? 0 };
    const ref = this.dialog.open(PoliticaCasinoDialogComponent, { width: 'min(640px, 95vw)', data });
    ref.afterClosed().subscribe(body => {
      if (!body) return;
      // El PUT reemplaza también las comidas: las que no viajen se dan de baja.
      const edita = !!p?.id && !opts.duplicar;
      const peticion = edita
        ? this.svc.actualizarPoliticaCasino(p!.id!, body)
        : this.svc.crearPoliticaCasino(body);
      peticion.subscribe({
        next: (guardada) => this.ay.ok(edita ? 'Política actualizada' : 'Política creada', () => {
          this.cargarPoliticasCasino();
          if (!edita && guardada) opts.alGuardar?.(guardada);
        }),
        error: e => this.ay.error('No se pudo guardar la política de casino', e),
      });
    });
  }

  /** Rechazada (POLITICA_EN_USO) si la usa un centro o es el casino por defecto de un grupo. */
  togglePoliticaCasino(p: PoliticaCasino): void {
    this.svc.estadoPoliticaCasino(p.id!, !p.activo).subscribe({
      next: () => this.ay.ok(p.activo ? 'Política retirada' : 'Política activada',
                          () => this.cargarPoliticasCasino()),
      error: e => this.ay.error('No se pudo cambiar el estado de la política', e),
    });
  }

  // ── Grupos de pago ───────────────────────────────────────────────────────

  cargarGruposPago(): void {
    this.svc.listarGruposPago().subscribe({
      next: r => this.gruposPago.set((r ?? []).map(g => ({
        ...g,
        casinoTxt: g.politica_casino_codigo ?? 'Sin casino por defecto',
        centrosTxt: g.centros_asignados ? `${g.centros_asignados} centro(s)` : 'Ninguno todavía',
      } as GrupoPago))),
      error: e => this.ay.error('No se pudieron cargar los grupos de pago', e),
    });
  }

  alternarGruposPagoInactivos(ver: boolean): void {
    this.verGruposPagoInactivos.set(ver);
  }

  nuevoGrupoPago(): void {
    this.ay.abrirDialogo('Nuevo grupo de pago', this.camposGrupoPago(), { politica_casino_id: null }, v =>
      this.svc.crearGrupoPago(this.limpiarGrupoPago(v)).subscribe({
        next: () => this.ay.ok('Grupo creado. Ahora asígnalo a los centros que lo usan.',
                            () => this.cargarGruposPago()),
        error: e => this.ay.error('No se pudo crear el grupo de pago', e),
      }));
  }

  editarGrupoPago(g: GrupoPago): void {
    this.ay.abrirDialogo(`Editar grupo ${g.numero}`, this.camposGrupoPago(),
      { ...g, politica_casino_id: g.politica_casino_id ?? null }, v =>
        this.svc.actualizarGrupoPago(g.id!, this.limpiarGrupoPago(v)).subscribe({
          next: () => this.ay.ok('Grupo actualizado', () => this.cargarGruposPago()),
          error: e => this.ay.error('No se pudo actualizar el grupo de pago', e),
        }));
  }

  /** El backend lo rechaza con GRUPO_EN_USO si algún centro lo tiene. */
  toggleGrupoPago(g: GrupoPago): void {
    this.svc.estadoGrupoPago(g.id!, !g.activo).subscribe({
      next: () => this.ay.ok(g.activo ? 'Grupo retirado' : 'Grupo activado',
                          () => this.cargarGruposPago()),
      error: e => this.ay.error('No se pudo cambiar el estado del grupo', e),
    });
  }

  /**
   * El NÚMERO no se pide: lo asigna el backend con el siguiente libre. Es la clave del grupo,
   * no un dato que nadie deba recordar, y pedirlo solo daba pie a dejarlo vacío y llevarse un
   * 400. Al editar tampoco se toca: el grupo ya tiene el suyo y renumerar movería el histórico.
   */
  private camposGrupoPago(): FieldConfig[] {
    return [
      { name: 'nombre', label: 'Nombre', type: 'text', maxLength: 120,
        hint: 'Si lo dejas vacío se llama GRUPO n, con el número que le toque.' },
      { name: 'descripcion', label: 'Descripción', type: 'text', maxLength: 400 },
      { name: 'politica_casino_id', label: 'Casino por defecto', type: 'select',
        options: [
          { value: null, label: 'Sin casino por defecto' },
          ...this.politicasActivas().map(p => ({ value: p.id, label: p.codigo })),
        ],
        hint: 'Un centro con este grupo no puede quedar con otra política: el backend '
            + 'responde CASINO_CONTRADICE_GRUPO.' },
    ];
  }

  /**
   * El diálogo devuelve '' para los vacíos; el backend espera null.
   *
   * `numero` NO viaja: en el alta lo pone el backend y en la edición se conserva el que ya
   * tiene (el PUT solo cambia lo que recibe).
   */
  private limpiarGrupoPago(v: any): Partial<GrupoPago> {
    return {
      nombre: v.nombre || null,
      descripcion: v.descripcion || null,
      politica_casino_id: v.politica_casino_id === '' || v.politica_casino_id == null
        ? null : Number(v.politica_casino_id),
    };
  }

  // ── Centro + Pago ────────────────────────────────────────────────────────

  cambiarCentroPago(id: number | null): void {
    // El filtro encadenado rellena hacia arriba temporal y empresa del centro elegido.
    this.centroPagoSel.set(this.filtrosPago.elegirCentro(id));
    this.cargarCentroPago();
  }

  /** Acotar por temporal o empresa puede soltar el centro elegido: entonces se deja de editar. */
  acotarPago(nivel: 'temporal' | 'empresa', valor: number | null): void {
    if (nivel === 'temporal') this.filtrosPago.elegirTemporal(valor);
    else this.filtrosPago.elegirEmpresa(valor);
    if (this.filtrosPago.centro() !== this.centroPagoSel()) {
      this.centroPagoSel.set(this.filtrosPago.centro());
      this.cargarCentroPago();
    }
  }

  /**
   * Los grupos del centro y si Crear Vacante va a exigir grupo de pago aquí. El GET
   * devuelve TODOS los grupos activos con `asignada`, igual que las áreas del centro.
   */
  cargarCentroPago(): void {
    const id = this.centroPagoSel();
    if (id == null) { this.filasPago.set([]); this.pagoModo.set(null); this.firmaPagoOriginal.set(''); return; }
    this.cargandoCentroPago.set(true);
    forkJoin({
      grupos: this.svc.gruposPagoDeCentro(id),
      // El modo es informativo: si falla no debe tumbar la pantalla.
      modo: this.svc.pagoModoDeCentro(id).pipe(catchError(() => of(null as PagoModoCentro | null))),
    }).subscribe({
      next: r => {
        const filas = (r.grupos ?? []).map(g => ({ ...g }));
        this.filasPago.set(filas);
        this.firmaPagoOriginal.set(this.firmaPago(filas));
        this.pagoModo.set(r.modo);
        this.cargandoCentroPago.set(false);
      },
      error: e => {
        this.cargandoCentroPago.set(false);
        this.ay.error('No se pudieron cargar los grupos de pago del centro', e);
      },
    });
  }

  /**
   * El calendario del catálogo, para pintar su texto y su estado mientras se edita.
   * Es una BÚSQUEDA por id: el texto y el VENCIDO siguen siendo del backend.
   */
  calendarioPorId(id: number | null | undefined): CalendarioPago | null {
    if (id == null) return null;
    return this.calendarios().find(c => c.id === id) ?? null;
  }

  politicaPorId(id: number | null | undefined): PoliticaCasino | null {
    if (id == null) return null;
    return this.politicasCasino().find(p => p.id === id) ?? null;
  }

  alternarGrupoCentro(f: CentroGrupoPago, asignada: boolean): void {
    this.filasPago.set(this.filasPago().map(x => x.grupo_pago_id === f.grupo_pago_id
      ? { ...x, asignada, calendario_pago_id: asignada ? x.calendario_pago_id ?? null : null }
      : x));
  }

  cambiarCalendarioDeGrupo(f: CentroGrupoPago, calendarioId: number | null): void {
    this.filasPago.set(this.filasPago().map(x => x.grupo_pago_id === f.grupo_pago_id
      ? { ...x, calendario_pago_id: calendarioId }
      : x));
  }

  descartarCentroPago(): void { this.cargarCentroPago(); }

  /** Reemplazo EXACTO: los grupos que no viajan se dan de baja en el centro. */
  guardarCentroPago(): void {
    const id = this.centroPagoSel();
    if (id == null || this.gruposSinCalendario().length) return;
    const items = this.filasPago()
      .filter(f => f.asignada && f.calendario_pago_id != null)
      .map(f => ({ grupo_pago_id: f.grupo_pago_id, calendario_pago_id: f.calendario_pago_id! }));
    this.guardandoCentroPago.set(true);
    this.svc.fijarGruposPagoDeCentro(id, items).subscribe({
      next: () => {
        this.guardandoCentroPago.set(false);
        this.ay.ok('Grupos de pago del centro actualizados', () => {
          this.cargarCentroPago();
          this.cargarCalendariosPago();
          this.cargarGruposPago();
        });
      },
      error: e => {
        this.guardandoCentroPago.set(false);
        this.ay.error('No se pudieron guardar los grupos de pago del centro', e);
      },
    });
  }

  /** Solo lo editable: qué grupos quedan y con qué calendario cada uno. */
  private firmaPago(filas: CentroGrupoPago[]): string {
    return JSON.stringify(filas
      .filter(f => f.asignada)
      .map(f => [f.grupo_pago_id, f.calendario_pago_id ?? null])
      .sort((a, b) => Number(a[0]) - Number(b[0])));
  }

  // ── Centro + Casino ──────────────────────────────────────────────────────

  cambiarCentroCasino(id: number | null): void {
    this.centroCasinoSel.set(this.filtrosCasino.elegirCentro(id));
    this.cargarCentroCasino();
  }

  acotarCasino(nivel: 'temporal' | 'empresa', valor: number | null): void {
    if (nivel === 'temporal') this.filtrosCasino.elegirTemporal(valor);
    else this.filtrosCasino.elegirEmpresa(valor);
    if (this.filtrosCasino.centro() !== this.centroCasinoSel()) {
      this.centroCasinoSel.set(this.filtrosCasino.centro());
      this.cargarCentroCasino();
    }
  }

  /** El casino que aplica a un grupo, ya resuelto. */
  resueltoDe(f: FilaCasinoCentro): ResolucionPagoCasino | null {
    return f.grupo_pago_id == null ? null : this.casinoResuelto().get(f.grupo_pago_id) ?? null;
  }

  errorResueltoDe(f: FilaCasinoCentro): string | null {
    return f.grupo_pago_id == null ? null : this.casinoSinResolver().get(f.grupo_pago_id) ?? null;
  }

  /** De dónde sale, en palabras. El enum crudo no le dice nada a nadie. */
  origenResueltoDe(f: FilaCasinoCentro): string | null {
    const r = this.resueltoDe(f);
    return r ? this.origenCasinoTxt[r.casino_origen] ?? r.casino_origen : null;
  }

  /** Pregunta al backend el casino de cada grupo del centro, uno por grupo. */
  private resolverCasinoDeLosGrupos(centroId: number, grupos: number[]): void {
    this.casinoResuelto.set(new Map());
    this.casinoSinResolver.set(new Map());
    for (const grupoPagoId of grupos) {
      this.svc.resolverPagoCasino({ centroId, grupoPagoId }).subscribe({
        next: r => this.casinoResuelto.update(m => new Map(m).set(grupoPagoId, r)),
        // 409 con código estable: el grupo se queda sin casino y hay que verlo aquí.
        error: e => this.casinoSinResolver.update(m =>
          new Map(m).set(grupoPagoId, e?.error?.codigo ?? 'ERROR_RESOLUCION')),
      });
    }
  }

  /**
   * Se piden las dos cosas: los grupos del centro (para saber a qué se le puede poner
   * casino y cuál trae el suyo por defecto) y las filas ACTIVAS de casino del centro.
   */
  cargarCentroCasino(): void {
    const id = this.centroCasinoSel();
    if (id == null) { this.filasCasino.set([]); this.firmaCasinoOriginal.set(''); return; }
    this.cargandoCentroCasino.set(true);
    forkJoin({
      grupos: this.svc.gruposPagoDeCentro(id),
      casino: this.svc.casinoDeCentro(id),
    }).subscribe({
      next: r => {
        const actual = new Map<string, number>();
        for (const c of r.casino ?? []) actual.set(this.claveCasino(c.grupo_pago_id), c.politica_casino_id);
        const filas: FilaCasinoCentro[] = [
          {
            grupo_pago_id: null,
            etiqueta: 'Todo el centro',
            politica_defecto_id: null,
            politica_defecto_codigo: null,
            politica_casino_id: actual.get(this.claveCasino(null)) ?? null,
          },
          ...(r.grupos ?? []).filter(g => g.asignada).map(g => ({
            grupo_pago_id: g.grupo_pago_id,
            etiqueta: `Grupo ${g.numero} · ${g.nombre}`,
            politica_defecto_id: g.politica_defecto_id ?? null,
            politica_defecto_codigo: g.politica_defecto_codigo ?? null,
            politica_casino_id: actual.get(this.claveCasino(g.grupo_pago_id)) ?? null,
          })),
        ];
        this.filasCasino.set(filas);
        this.firmaCasinoOriginal.set(this.firmaCasino(filas));
        this.resolverCasinoDeLosGrupos(id, filas.filter(f => f.grupo_pago_id != null).map(f => f.grupo_pago_id!));
        this.cargandoCentroCasino.set(false);
      },
      error: e => {
        this.cargandoCentroCasino.set(false);
        this.ay.error('No se pudo cargar el casino del centro', e);
      },
    });
  }

  cambiarPoliticaDeFila(f: FilaCasinoCentro, politicaId: number | null): void {
    this.filasCasino.set(this.filasCasino().map(x => x.grupo_pago_id === f.grupo_pago_id
      ? { ...x, politica_casino_id: politicaId }
      : x));
  }

  descartarCentroCasino(): void { this.cargarCentroCasino(); }

  /** Reemplazo EXACTO: las filas sin política se dan de baja. */
  guardarCentroCasino(): void {
    const id = this.centroCasinoSel();
    if (id == null || this.casinoContradice().length) return;
    const items = this.filasCasino()
      .filter(f => f.politica_casino_id != null)
      .map(f => ({ grupo_pago_id: f.grupo_pago_id, politica_casino_id: f.politica_casino_id! }));
    this.guardandoCentroCasino.set(true);
    this.svc.fijarCasinoDeCentro(id, items).subscribe({
      next: () => {
        this.guardandoCentroCasino.set(false);
        this.ay.ok('Casino del centro actualizado', () => {
          this.cargarCentroCasino();
          this.cargarPoliticasCasino();
        });
      },
      error: e => {
        this.guardandoCentroCasino.set(false);
        this.ay.error('No se pudo guardar el casino del centro', e);
      },
    });
  }

  /** `null` (todo el centro) y el id de un grupo tienen que dar claves distintas. */
  private claveCasino(grupoId: number | null): string {
    return grupoId === null ? 'CENTRO' : `G${grupoId}`;
  }

  private firmaCasino(filas: FilaCasinoCentro[]): string {
    return JSON.stringify(filas
      .filter(f => f.politica_casino_id != null)
      .map(f => [this.claveCasino(f.grupo_pago_id), f.politica_casino_id])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
  }

  // ── Probar: lo mismo que pedirá Crear Vacante ────────────────────────────

  cambiarCentroProbar(id: number | null): void {
    this.centroProbarSel.set(this.filtrosProbar.elegirCentro(id));
    this.cargarGruposProbar();
  }

  acotarProbar(nivel: 'temporal' | 'empresa', valor: number | null): void {
    if (nivel === 'temporal') this.filtrosProbar.elegirTemporal(valor);
    else this.filtrosProbar.elegirEmpresa(valor);
    if (this.filtrosProbar.centro() !== this.centroProbarSel()) {
      this.centroProbarSel.set(this.filtrosProbar.centro());
      this.cargarGruposProbar();
    }
  }

  /** Solo los grupos asignados al centro: son los únicos que Crear Vacante puede elegir. */
  cargarGruposProbar(): void {
    const id = this.centroProbarSel();
    this.resultadoProbar.set(null);
    this.errorProbar.set(null);
    if (id == null) { this.gruposProbar.set([]); this.grupoProbarSel.set(null); return; }
    this.cargandoGruposProbar.set(true);
    this.svc.gruposPagoDeCentro(id).subscribe({
      next: r => {
        const asignados = (r ?? []).filter(g => g.asignada);
        this.gruposProbar.set(asignados);
        // Con un solo grupo no hay nada que elegir.
        const sel = this.grupoProbarSel();
        this.grupoProbarSel.set(asignados.some(g => g.grupo_pago_id === sel)
          ? sel : (asignados.length === 1 ? asignados[0].grupo_pago_id : null));
        this.cargandoGruposProbar.set(false);
      },
      error: e => {
        this.cargandoGruposProbar.set(false);
        this.ay.error('No se pudieron cargar los grupos de pago del centro', e);
      },
    });
  }

  elegirGrupoProbar(id: number | null): void {
    this.grupoProbarSel.set(id);
    this.resultadoProbar.set(null);
    this.errorProbar.set(null);
  }

  /** GET resolver-pago-casino: el error de negocio ({error, codigo}) se enseña tal cual. */
  probarPagoCasino(): void {
    const centroId = this.centroProbarSel();
    const grupoPagoId = this.grupoProbarSel();
    if (centroId == null || grupoPagoId == null) return;
    this.probando.set(true);
    this.resultadoProbar.set(null);
    this.errorProbar.set(null);
    this.svc.resolverPagoCasino({ centroId, grupoPagoId }).subscribe({
      next: r => { this.resultadoProbar.set(r); this.probando.set(false); },
      error: e => {
        this.probando.set(false);
        this.errorProbar.set({
          mensaje: e?.error?.error ?? e?.error?.detail ?? 'No se pudo resolver el pago y casino.',
          codigo: e?.error?.codigo ?? null,
        });
      },
    });
  }

  /** Formato de pesos para las columnas derivadas. */
  private pesos(v: number | null | undefined): string {
    if (v == null) return 'Sin valor';
    return '$' + Number(v).toLocaleString('es-CO', { maximumFractionDigits: 0 });
  }
}
