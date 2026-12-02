import { ChangeDetectionStrategy, Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormControl } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatTabsModule } from '@angular/material/tabs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDialogModule } from '@angular/material/dialog';

import { SharedModule } from '@/app/shared/shared.module';
import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { ColumnDefinition } from '@/app/shared/models/advanced-table-interface';
import { FieldConfig, FieldOption } from '@/app/shared/components/dynamic-form-dialog/dynamic-form-dialog.component';
import { SmartSelectComponent } from '@/app/features/dashboard/submodule/vacancies/components/smart-select/smart-select.component';
import {
  AreaOperativa, CargoVacante, CentroArea, CentroOpcion, CentroSeguro, CentroVacante,
  ConfiguracionCentroCargo, EmpresaVacante, EsquemaLabor, ParametrizacionVacantesService,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { PaginaParametrizacionComponent } from '../../compartido/pagina-parametrizacion.component';
import { AyudanteParametrizacion, PestanasPorUrl, RAIZ_PARAMETRIZACION } from '../compartido-vac/vacantes-comun';

/** Opción «todos» del filtro de centro de la pestaña «Cargos del centro». */
interface OpcionCentroFiltro { id: number | null; etiqueta: string; }

/**
 * /dashboard/parametrizacion/vacantes/centros — Centros para vacantes.
 *
 * Extraído de users/pages/parametrizacion-vacantes:
 *  - «Centros habilitados» = la vieja pestaña «Centros de costo» (selector multi-empresa con
 *    buscador, no habilitados, nuevo/editar, habilitar/excluir, áreas y seguros de la fila).
 *    Gestor y correos y su carga masiva se administran en Organización › Centros (F-ORG).
 *  - «Áreas del centro» = las áreas permitidas de un centro (antes solo un diálogo de la fila).
 *  - «Cargos del centro» = la vieja pestaña «Centro + Cargo» (configuraciones).
 */
@Component({
  selector: 'app-param-vac-centros',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SharedModule, StandardFilterTable, MatTabsModule, MatIconModule, MatButtonModule,
    MatTooltipModule, MatProgressSpinnerModule, MatSlideToggleModule, MatSnackBarModule,
    MatDialogModule, RouterLink, SmartSelectComponent, PaginaParametrizacionComponent,
  ],
  templateUrl: './centros.component.html',
  styleUrls: ['../compartido-vac/vacantes-comun.css', './centros.component.css'],
})
export class CentrosComponent implements OnInit {
  private svc = inject(ParametrizacionVacantesService);
  private ay = new AyudanteParametrizacion();
  readonly pestanas = new PestanasPorUrl(['habilitados', 'areas', 'cargos']);

  readonly pageSizeOptions = [10, 25, 50, 100];
  readonly rutaOrgCentros = `${RAIZ_PARAMETRIZACION}/organizacion/centros`;
  readonly rutaCargos = `${RAIZ_PARAMETRIZACION}/cargos/catalogo`;
  readonly rutaBeneficios = `${RAIZ_PARAMETRIZACION}/vacantes/beneficios`;

  // ── Datos ─────────────────────────────────────────────────────────────────
  empresas = signal<EmpresaVacante[]>([]);
  /** Centros para los selectores (configuración, áreas del centro). */
  opcionesCentro = signal<CentroOpcion[]>([]);
  cargos = signal<CargoVacante[]>([]);
  areas = signal<AreaOperativa[]>([]);
  /** Los CINCO esquemas; el diálogo de configuración filtra los del alcance. */
  esquemasTodos = signal<EsquemaLabor[]>([]);
  configuraciones = signal<ConfiguracionCentroCargo[]>([]);

  // ══ Pestaña «Centros habilitados» (vieja «Centros de costo») ═════════════

  // Cascada EMPRESA -> CENTRO. Multi-selección; el filtro va por REFERENCIA, nunca por nombre.
  empresasSel = signal<number[]>([]);
  /** Texto del buscador del selector. Filtra la lista mientras se escribe. */
  buscadorEmpresa = signal('');
  centros = signal<CentroVacante[]>([]);
  verNoHabilitados = signal(false);
  cargandoCentros = signal(false);

  @ViewChild('inputBuscador') inputBuscador?: ElementRef<HTMLInputElement>;

  readonly colCentros: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '200px', filterable: false },
    { name: 'empresa_nombre', header: 'Empresa', type: 'text', filterable: true, width: '22%' },
    { name: 'finca', header: 'Centro / Finca', type: 'text', filterable: true, stickyStart: true, width: '24%' },
    { name: 'ccostos', header: 'Cód. costo', type: 'text', filterable: true },
    { name: 'ciudad', header: 'Ciudad', type: 'text', filterable: true },
    { name: 'direccion', header: 'Dirección', type: 'text', width: '26%' },
    // Gestor, teléfono, oficina y # correos: solo lectura aquí; se editan en Organización › Centros.
    { name: 'gestorTxt', header: 'Gestor', type: 'status', filterable: true,
      statusConfig: { 'Sin gestor': { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
    { name: 'telefono_gestor', header: 'Teléfono', type: 'text', filterable: true },
    { name: 'oficina_responsable', header: 'Oficina', type: 'text', filterable: true },
    { name: 'correos_activos', header: '# Correos', type: 'number', align: 'right' },
    { name: 'areasTxt', header: 'Áreas permitidas', type: 'status',
      statusConfig: { 'Sin áreas': { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
    { name: 'estadoTxt', header: 'En vacantes', type: 'status',
      statusConfig: { 'No habilitado': { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  /** Empresas habilitadas, que son las únicas que pueden tener centros de vacantes. */
  empresasHabilitadas = computed(() => this.empresas().filter(e => e.activo_vacantes));

  /**
   * Buscador "inteligente": ignora tildes, mayúsculas y sufijos societarios, y busca
   * tanto en la razón social como en el nombre del Excel y el NIT.
   */
  empresasFiltradas = computed(() => {
    const q = this.normalizar(this.buscadorEmpresa());
    const base = this.empresasHabilitadas();
    if (!q) return base;
    return base.filter(e => {
      const heno = this.normalizar(`${e.nombre ?? ''} ${e.nombre_excel ?? ''} ${e.nit ?? ''}`);
      // Todas las palabras deben aparecer: "flores ipa" encuentra FLORES IPANEMA.
      return q.split(' ').every(palabra => heno.includes(palabra));
    });
  });

  /** Nombres de las empresas seleccionadas, para títulos y avisos. */
  empresaSelNombre = computed(() => {
    const refs = this.empresasSel();
    if (!refs.length) return null;
    const nombres = refs
      .map(r => this.empresas().find(x => x.empresa_usuaria_ref === r))
      .map(e => e?.nombre ?? e?.nombre_excel ?? '—');
    return nombres.length <= 2 ? nombres.join(' y ') : `${nombres.length} empresas`;
  });

  /** Con más de una empresa seleccionada hace falta saber de cuál es cada centro. */
  colCentrosVisibles = computed<ColumnDefinition[]>(() =>
    this.empresasSel().length > 1
      ? this.colCentros
      : this.colCentros.filter(c => c.name !== 'empresa_nombre'));

  /** Resumen que se pinta en el campo cerrado. */
  resumenSeleccion = computed(() => {
    const refs = this.empresasSel();
    if (!refs.length) return '';
    if (refs.length === 1) {
      const e = this.empresas().find(x => x.empresa_usuaria_ref === refs[0]);
      return e?.nombre ?? e?.nombre_excel ?? `Empresa #${refs[0]}`;
    }
    if (refs.length === this.empresasHabilitadas().length) return `Todas (${refs.length})`;
    return `${refs.length} empresas seleccionadas`;
  });

  // ══ Pestaña «Áreas del centro» ═══════════════════════════════════════════

  readonly ctrlCentroAreas = new FormControl<number | null>(null);
  centroAreasSel = signal<number | null>(null);
  areasCentro = signal<CentroArea[]>([]);
  /** Selección LOCAL; solo llega al backend con «Guardar». */
  areasMarcadas = signal<ReadonlySet<number>>(new Set());
  private areasOriginales = signal<ReadonlySet<number>>(new Set());
  cargandoAreasCentro = signal(false);
  guardandoAreasCentro = signal(false);

  areasSucio = computed(() => {
    const a = this.areasMarcadas(); const b = this.areasOriginales();
    return a.size !== b.size || [...a].some(x => !b.has(x));
  });

  centroAreasNombre = computed(() =>
    this.opcionesCentro().find(c => c.id === this.centroAreasSel())?.etiqueta ?? '');

  valorCentro = (c: { id: number | null }) => c.id;
  etiquetaCentro = (c: { etiqueta: string }) => c.etiqueta;

  // ══ Pestaña «Cargos del centro» (vieja «Centro + Cargo») ═════════════════

  readonly colConfig: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '128px', filterable: false },
    { name: 'centro_nombre', header: 'Centro de costo', type: 'text', filterable: true, stickyStart: true, width: '22%' },
    { name: 'cargo_nombre_origen', header: 'Cargo', type: 'text', filterable: true, width: '30%' },
    { name: 'area_codigo', header: 'Área', type: 'text', filterable: true },
    { name: 'esquema_codigo', header: 'Esquema', type: 'text', filterable: true },
    { name: 'tipo_labor', header: 'Tipo labor', type: 'text', filterable: true },
    { name: 'labor_fija_override', header: 'Labor fija', type: 'text', width: '25%' },
    { name: 'activo', header: 'Activo', type: 'status',
      statusConfig: { false: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  readonly TODOS_CENTROS: OpcionCentroFiltro = { id: null, etiqueta: 'Todos los centros' };
  readonly ctrlCentroCargos = new FormControl<number | null>(null);
  /** Filtro (en cliente) de la tabla de configuraciones. null = todos. */
  centroCargosSel = signal<number | null>(null);
  opcionesCentroCargos = computed<OpcionCentroFiltro[]>(() =>
    [this.TODOS_CENTROS, ...this.opcionesCentro().map(c => ({ id: c.id, etiqueta: c.etiqueta }))]);

  configuracionesVisibles = computed(() => {
    const id = this.centroCargosSel();
    return id === null ? this.configuraciones() : this.configuraciones().filter(c => c.centro_costo_id === id);
  });

  // ── Carga ─────────────────────────────────────────────────────────────────

  ngOnInit(): void {
    // `?centro=` preselecciona el centro de «Áreas del centro» y filtra «Cargos del centro».
    const centro = this.pestanas.parametroNumero('centro');
    if (centro !== null) {
      this.centroAreasSel.set(centro);
      this.ctrlCentroAreas.setValue(centro, { emitEvent: false });
      this.centroCargosSel.set(centro);
      this.ctrlCentroCargos.setValue(centro, { emitEvent: false });
    }
    this.cargarTodo();
  }

  cargarTodo(): void {
    this.cargarEmpresas();
    this.cargarCentros();
    this.cargarOpcionesCentro();
    this.cargarCargos();
    this.cargarAreas();
    this.cargarEsquemas();
    this.cargarConfiguraciones();
    if (this.centroAreasSel() !== null) this.cargarAreasCentro();
  }

  cargarEmpresas(): void {
    this.svc.listarEmpresas().subscribe({
      next: r => this.empresas.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar las empresas habilitadas', e),
    });
  }

  /** Centros del desplegable. Se cargan una vez con la pantalla, no al abrir el diálogo:
   *  el formulario se arma de forma síncrona y llegarían tarde. */
  cargarOpcionesCentro(): void {
    this.svc.opcionesCentro().subscribe({
      next: r => this.opcionesCentro.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar los centros de costo', e),
    });
  }

  /** Cargos habilitados: alimentan el selector de cargo de la configuración. */
  cargarCargos(): void {
    this.svc.cargosHabilitados(false).subscribe({
      next: r => this.cargos.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar los cargos', e),
    });
  }

  /** Solo las del alcance (activas): son las que se pueden usar en configuración nueva. */
  cargarAreas(): void {
    this.svc.listarAreas(true).subscribe({
      next: r => this.areas.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar las áreas operativas', e),
    });
  }

  cargarEsquemas(): void {
    this.svc.listarEsquemas(undefined, true).subscribe({
      next: r => this.esquemasTodos.set(r ?? []),
      error: () => this.esquemasTodos.set([]),
    });
  }

  cargarConfiguraciones(): void {
    this.svc.listarConfiguraciones().subscribe({
      next: r => this.configuraciones.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar las configuraciones', e),
    });
  }

  // ── Centros habilitados ───────────────────────────────────────────────────

  private normalizar(v: string): string {
    return (v ?? '')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toUpperCase()
      .replace(/\b(S\.?A\.?S\.?|S\.?A\.?|LTDA\.?|C\.?I\.?)\b/g, ' ')
      .replace(/[^A-Z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Al abrir: limpia la búsqueda anterior y pone el foco en el buscador. */
  alAbrirSelector(abierto: boolean): void {
    this.buscadorEmpresa.set('');
    if (!abierto) return;
    // setTimeout: el panel se monta después de este evento; sin él no hay input al que enfocar.
    setTimeout(() => this.inputBuscador?.nativeElement?.focus(), 0);
  }

  seleccionarTodas(): void {
    this.empresasSel.set(this.empresasFiltradas().map(e => e.empresa_usuaria_ref));
    this.cargarCentros();
  }

  limpiarSeleccion(): void {
    this.empresasSel.set([]);
    this.centros.set([]);
  }

  seleccionarEmpresas(refs: number[]): void {
    this.empresasSel.set(refs ?? []);
    // Se limpia ANTES de pedir: si no, entre la petición y la respuesta se verían los
    // centros de la selección anterior como si fueran de ésta.
    this.centros.set([]);
    this.cargarCentros();
  }

  alternarNoHabilitados(ver: boolean): void {
    this.verNoHabilitados.set(ver);
    this.cargarCentros();
  }

  cargarCentros(): void {
    const refs = this.empresasSel();
    if (!refs.length) { this.centros.set([]); return; }
    this.cargandoCentros.set(true);
    this.svc.listarCentros(refs, this.verNoHabilitados()).subscribe({
      next: r => {
        this.centros.set((r ?? []).map(c => ({
          ...c,
          estadoTxt: c.habilitado_vacantes ? 'Habilitado' : 'No habilitado',
          // 'Sin áreas' se resalta: un centro sin áreas no puede llegar a tener cargos
          // ni resolver labor, así que es un hueco que hay que ver de un vistazo.
          areasTxt: c.areas || 'Sin áreas',
          gestorTxt: c.nombre_gestor || 'Sin gestor',
          correos_activos: c.correos_activos ?? 0,
        } as CentroVacante)));
        this.cargandoCentros.set(false);
      },
      error: e => { this.cargandoCentros.set(false); this.ay.error('No se pudieron cargar los centros', e); },
    });
  }

  nuevoCentro(): void {
    const refs = this.empresasSel();
    // Crear exige UNA empresa concreta: con varias seleccionadas no se sabe de cuál sería.
    if (refs.length !== 1) {
      this.ay.aviso(refs.length ? 'Selecciona una sola empresa para crear un centro.'
                                : 'Selecciona primero una empresa usuaria.');
      return;
    }
    const ref = refs[0];
    this.ay.abrirDialogo(`Nuevo centro de ${this.empresaSelNombre()}`, this.camposCentro(), {}, v =>
      this.svc.crearCentro({ ...v, empresa_usuaria_ref: ref }).subscribe({
        next: () => this.ay.ok('Centro creado', () => { this.cargarCentros(); this.cargarOpcionesCentro(); }),
        error: e => this.ay.error('No se pudo crear el centro', e),
      }));
  }

  editarCentro(c: CentroVacante): void {
    this.ay.abrirDialogo(`Editar ${c.finca}`, this.camposCentro(), c, v =>
      this.svc.actualizarCentro(c.id, v).subscribe({
        next: () => this.ay.ok('Centro actualizado', () => { this.cargarCentros(); this.cargarOpcionesCentro(); }),
        error: e => this.ay.error('No se pudo actualizar el centro', e),
      }));
  }

  /**
   * Asigna las áreas permitidas del centro (diálogo de la fila, igual que la vieja). Se
   * ofrecen solo las 6 activas del catálogo.
   */
  areasDeCentro(c: CentroVacante): void {
    this.svc.areasDeCentro(c.id).subscribe({
      next: (areas: CentroArea[]) => {
        const campos: FieldConfig[] = [
          { name: 'area_ids', label: 'Áreas permitidas', type: 'select', multiple: true,
            options: areas.map(a => ({ value: a.area_id, label: `${a.codigo} · ${a.nombre ?? ''}`.trim() })),
            hint: 'Solo las áreas que este centro trabaja realmente. No las marques todas por defecto.' },
        ];
        const actuales = areas.filter(a => a.asignada).map(a => a.area_id);
        this.ay.abrirDialogo(`Áreas de ${c.finca}`, campos, { area_ids: actuales }, v =>
          this.svc.fijarAreasDeCentro(c.id, v.area_ids ?? []).subscribe({
            next: () => this.ay.ok('Áreas actualizadas', () => {
              this.cargarCentros();
              if (this.centroAreasSel() === c.id) this.cargarAreasCentro();
            }),
            error: e => this.ay.error('No se pudieron guardar las áreas', e),
          }));
      },
      error: e => this.ay.error('No se pudieron cargar las áreas del centro', e),
    });
  }

  /**
   * Seguros funerarios del centro (diálogo de la fila de la vieja «Centros de costo»). El
   * catálogo de seguros se administra en Vacantes › Beneficios.
   */
  segurosDeCentro(c: CentroVacante): void {
    this.svc.segurosDeCentro(c.id).subscribe({
      next: (lista: CentroSeguro[]) => {
        if (!lista.length) {
          this.ay.aviso('No hay seguros funerarios activos. Créalos en la pestaña «Seguros funerarios».', 5000);
          return;
        }
        const campos: FieldConfig[] = [
          { name: 'seguro_ids', label: 'Seguros de este centro', type: 'select', multiple: true,
            options: lista.map(s => ({
              value: s.seguro_funerario_id,
              label: `${s.nombre} · ${this.pesos(s.valor)} ${s.periodicidad.toLowerCase()}`,
            })),
            hint: 'Un centro puede tener varios seguros a la vez. El valor lo manda el seguro, '
                + 'no el centro: si hace falta otro precio, es otro seguro.' },
        ];
        const actuales = lista.filter(s => s.asignada).map(s => s.seguro_funerario_id);
        this.ay.abrirDialogo(`Seguros funerarios de ${c.finca}`, campos, { seguro_ids: actuales }, v =>
          this.svc.fijarSegurosDeCentro(c.id, v.seguro_ids ?? []).subscribe({
            next: () => this.ay.ok('Seguros del centro actualizados', () => undefined),
            error: e => this.ay.error('No se pudieron guardar los seguros', e),
          }));
      },
      error: e => this.ay.error('No se pudieron cargar los seguros del centro', e),
    });
  }

  /** Saca o devuelve el centro al selector de vacantes. No lo toca en otros módulos. */
  toggleCentro(c: CentroVacante): void {
    this.svc.estadoCentro(c.id, !c.habilitado_vacantes).subscribe({
      next: () => this.ay.ok(c.habilitado_vacantes ? 'Centro excluido de vacantes' : 'Centro habilitado',
        () => { this.cargarCentros(); this.cargarOpcionesCentro(); }),
      error: e => this.ay.error('No se pudo cambiar el estado', e),
    });
  }

  /** queryParams del enlace a «Gestor y correos» (Organización › Centros, F-ORG). */
  paramsGestor(c: CentroVacante) {
    return { pestana: 'gestor', centro: c.id, empresa: c.empresa_usuaria_ref };
  }

  private camposCentro(): FieldConfig[] {
    return [
      { name: 'finca', label: 'Nombre del centro', type: 'text', required: true, maxLength: 200,
        hint: 'Puede repetirse entre empresas distintas: la identidad es (empresa, centro).' },
      { name: 'ccostos', label: 'Código de costo', type: 'text', maxLength: 50 },
      { name: 'subcentro', label: 'Subcentro', type: 'text', maxLength: 80 },
      { name: 'ciudad', label: 'Ciudad', type: 'text', maxLength: 120 },
      { name: 'direccion', label: 'Dirección', type: 'text', maxLength: 300,
        hint: 'Gestor, teléfono, oficina y correos se editan en «Gestor y correos» (Organización › Centros).' },
    ];
  }

  private pesos(v: number | null | undefined): string {
    if (v == null) return 'Sin valor';
    return '$' + Number(v).toLocaleString('es-CO', { maximumFractionDigits: 0 });
  }

  // ── Áreas del centro ──────────────────────────────────────────────────────

  elegirCentroAreas(id: number | null): void {
    this.centroAreasSel.set(id);
    if (this.ctrlCentroAreas.value !== id) this.ctrlCentroAreas.setValue(id, { emitEvent: false });
    this.areasCentro.set([]);
    this.areasMarcadas.set(new Set());
    this.areasOriginales.set(new Set());
    if (id !== null) this.cargarAreasCentro();
  }

  cargarAreasCentro(): void {
    const id = this.centroAreasSel();
    if (id === null) return;
    this.cargandoAreasCentro.set(true);
    this.svc.areasDeCentro(id).subscribe({
      next: areas => {
        const lista = areas ?? [];
        const marcadas = new Set(lista.filter(a => a.asignada).map(a => a.area_id));
        this.areasCentro.set(lista);
        this.areasMarcadas.set(marcadas);
        this.areasOriginales.set(new Set(marcadas));
        this.cargandoAreasCentro.set(false);
      },
      error: e => { this.cargandoAreasCentro.set(false); this.ay.error('No se pudieron cargar las áreas del centro', e); },
    });
  }

  marcarArea(areaId: number, marcada: boolean): void {
    const s = new Set(this.areasMarcadas());
    if (marcada) s.add(areaId); else s.delete(areaId);
    this.areasMarcadas.set(s);
  }

  descartarAreasCentro(): void {
    this.areasMarcadas.set(new Set(this.areasOriginales()));
  }

  guardarAreasCentro(): void {
    const id = this.centroAreasSel();
    if (id === null) return;
    this.guardandoAreasCentro.set(true);
    this.svc.fijarAreasDeCentro(id, [...this.areasMarcadas()]).subscribe({
      next: () => {
        this.guardandoAreasCentro.set(false);
        this.ay.ok('Áreas actualizadas', () => { this.cargarAreasCentro(); this.cargarCentros(); });
      },
      error: e => { this.guardandoAreasCentro.set(false); this.ay.error('No se pudieron guardar las áreas', e); },
    });
  }

  // ── Cargos del centro (configuración centro + cargo) ─────────────────────

  filtrarCentroCargos(id: number | null): void {
    this.centroCargosSel.set(id);
  }

  nuevaConfiguracion(): void {
    const inicial: Record<string, unknown> = { tipo_labor: 'PARAMETRIZADA' };
    if (this.centroCargosSel() !== null) inicial['centro_costo_id'] = this.centroCargosSel();
    this.ay.abrirDialogo('Nueva configuración centro + cargo', this.camposConfig(), inicial, v =>
      this.svc.crearConfiguracion({ ...v, centro_costo_id: Number(v.centro_costo_id) }).subscribe({
        next: () => this.ay.ok('Configuración creada', () => this.cargarConfiguraciones()),
        error: e => this.ay.error('No se pudo crear la configuración', e),
      }));
  }

  editarConfiguracion(c: ConfiguracionCentroCargo): void {
    this.ay.abrirDialogo(
      `Editar ${c.centro_nombre ?? `centro ${c.centro_costo_id}`} · ${c.cargo_nombre_origen}`,
      this.camposConfig(c), c, v =>
      this.svc.actualizarConfiguracion(c.id!, v).subscribe({
        next: () => this.ay.ok('Configuración actualizada', () => this.cargarConfiguraciones()),
        error: e => this.ay.error('No se pudo actualizar la configuración', e),
      }));
  }

  toggleConfiguracion(c: ConfiguracionCentroCargo): void {
    this.svc.estadoConfiguracion(c.id!, !c.activo).subscribe({
      next: () => this.ay.ok(c.activo ? 'Configuración desactivada' : 'Configuración activada',
        () => this.cargarConfiguraciones()),
      error: e => this.ay.error('No se pudo cambiar el estado', e),
    });
  }

  /**
   * Cargos que se pueden autorizar en un centro: los habilitados para vacantes. El backend
   * enlaza con el maestro por NOMBRE EXACTO. Al editar, si el cargo guardado no está en la
   * lista (legacy o deshabilitado), se añade para que el campo no salga vacío.
   */
  private opcionesCargoConfig(actual?: string | null): FieldOption[] {
    const opciones: FieldOption[] = this.cargos()
      .filter(c => c.habilitado_vacantes)
      .map(c => ({ value: c.nombre, label: c.nombre }));
    if (actual && !opciones.some(o => o.value === actual)) {
      opciones.unshift({ value: actual, label: `${actual} (no está en la lista de cargos)` });
    }
    return opciones;
  }

  private camposConfig(actual?: ConfiguracionCentroCargo): FieldConfig[] {
    return [
      // El valor sigue siendo el id —es la FK con la que se guarda— pero lo que se elige
      // es el nombre. El backend ya manda las etiquetas desambiguadas.
      { name: 'centro_costo_id', label: 'Centro de costo', type: 'select', required: true,
        options: this.opcionesCentro().map(o => ({ value: o.id, label: o.etiqueta })),
        hint: 'Solo los centros habilitados para vacantes; los demás no pueden resolver labor.' },
      // Al EDITAR va bloqueado: el PUT de configuraciones no cambia el cargo.
      { name: 'cargo_nombre_origen', label: 'Cargo', type: 'select', required: true, searchable: true,
        options: this.opcionesCargoConfig(actual?.cargo_nombre_origen), disabled: !!actual,
        hint: actual
          ? 'El cargo no se cambia al editar: para otro cargo crea una configuración nueva.'
          : 'Cargos habilitados para vacantes (Cargos › Habilitados). Escribe en el buscador para filtrar.' },
      { name: 'area_id', label: 'Área operativa', type: 'select', required: true,
        options: this.areas().filter(a => a.activo).map(a => ({ value: a.id!, label: `${a.codigo} · ${a.nombre ?? 'sin nombre'}` })) },
      // SOLO el alcance: APOYO y BLU no pueden gobernar una configuración nueva. Se
      // filtra aquí por comodidad; quien lo intente por API se lleva un 409 del backend.
      { name: 'esquema_id', label: 'Esquema de labor', type: 'select', required: true,
        options: this.esquemasTodos().filter(e => e.activo && e.habilitado_vacantes)
          .map(e => ({ value: e.id!, label: `${e.codigo} (${e.tipo_resolucion})` })) },
      { name: 'tipo_labor', label: 'Tipo de labor', type: 'select', required: true, options: [
        { value: 'PARAMETRIZADA', label: 'Parametrizada (esquema + reglas)' },
        { value: 'FIJA', label: 'Fija (texto fijo del centro)' },
      ]},
      { name: 'labor_fija_override', label: 'Labor fija (opcional)', type: 'text',
        hint: 'Solo para tipo FIJA. Si se deja vacío se usa el sublabor del centro de costo.' },
    ];
  }
}
