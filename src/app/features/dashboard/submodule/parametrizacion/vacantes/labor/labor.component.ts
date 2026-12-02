import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormControl } from '@angular/forms';
import { MatTabsModule } from '@angular/material/tabs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDialogModule } from '@angular/material/dialog';
import { RouterLink } from '@angular/router';

import { SharedModule } from '@/app/shared/shared.module';
import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { ColumnDefinition } from '@/app/shared/models/advanced-table-interface';
import { FieldConfig, FieldOption } from '@/app/shared/components/dynamic-form-dialog/dynamic-form-dialog.component';
import { SmartSelectComponent } from '@/app/features/dashboard/submodule/vacancies/components/smart-select/smart-select.component';
import {
  AreaOperativa, CargoArea, CargoVacante, CentroOpcion, EsquemaLabor,
  ParametrizacionVacantesService, ReglaLabor, ResolucionLabor, ResumenCadena,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { PaginaParametrizacionComponent } from '../../compartido/pagina-parametrizacion.component';
import { AyudanteParametrizacion, PestanasPorUrl, RAIZ_PARAMETRIZACION, textoError } from '../compartido-vac/vacantes-comun';

/**
 * /dashboard/parametrizacion/vacantes/labor — Labor.
 *
 * Extraído de users/pages/parametrizacion-vacantes (pestañas «Áreas operativas»,
 * «Esquemas de labor», «Reglas de labor» y «Cargo → Área») más «Probar labor», que llama al
 * endpoint `resolver-labor` que ya existía en el servicio (lo usa Crear Vacante) y que la
 * pantalla vieja no exponía. «Cargo → Área» se marca como HEREDADO: es la línea base legacy;
 * la autorización de puesto es la configuración Centro + Cargo (Vacantes › Centros).
 */
@Component({
  selector: 'app-param-vac-labor',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SharedModule, StandardFilterTable, MatTabsModule, MatIconModule, MatButtonModule,
    MatTooltipModule, MatProgressSpinnerModule, MatSlideToggleModule, MatSnackBarModule,
    MatDialogModule, RouterLink, SmartSelectComponent, PaginaParametrizacionComponent,
  ],
  templateUrl: './labor.component.html',
  styleUrls: ['../compartido-vac/vacantes-comun.css', './labor.component.css'],
})
export class LaborComponent implements OnInit {
  private svc = inject(ParametrizacionVacantesService);
  private ay = new AyudanteParametrizacion();
  readonly pestanas = new PestanasPorUrl(['areas', 'esquemas', 'reglas', 'probar', 'cargo-area']);

  readonly pageSizeOptions = [10, 25, 50, 100];
  readonly rutaCentrosCargos = `${RAIZ_PARAMETRIZACION}/vacantes/centros`;

  cargando = signal(false);
  resumen = signal<ResumenCadena | null>(null);
  areas = signal<AreaOperativa[]>([]);
  esquemas = signal<EsquemaLabor[]>([]);
  /** Los CINCO, para los selectores que sí deben poder tocar el legacy. */
  esquemasTodos = signal<EsquemaLabor[]>([]);
  reglas = signal<ReglaLabor[]>([]);
  cargoAreas = signal<CargoArea[]>([]);
  /** Catálogo de cargos del alcance: selector de cargo de Cargo → Área y de «Probar labor». */
  cargos = signal<CargoVacante[]>([]);
  opcionesCentro = signal<CentroOpcion[]>([]);

  /** Ver también las áreas retiradas del alcance (las 15 que no están en el Excel). */
  verAreasRetiradas = signal(false);
  /** El interruptor «Mostrar legacy» de la pestaña de esquemas. */
  verEsquemasLegacy = signal(false);
  /** El interruptor «Ver dados de baja» de la pestaña Cargo → Área. */
  verCargoAreasInactivos = signal(false);
  /** Filtro activo de la pestaña de reglas; null = todos los esquemas. */
  esquemaFiltro = signal<number | null>(null);

  /** Cuántos mapeos legacy siguen sin enlazar con tabla_cargos. */
  sinConciliar = computed(() => this.cargoAreas().filter(c => !c.conciliado).length);
  /** Esquemas declarados pero todavía sin ninguna regla (HMVE / JARDINES). */
  esquemasVacios = computed(() => this.esquemas().filter(e => !e.reglas_activas));
  codigosEsquemasVacios = computed(() => this.esquemasVacios().map(e => e.codigo).join(', '));
  /** Esquemas del alcance con reglas pero SIN ninguna configuración que las alcance. */
  esquemasSinConectar = computed(() =>
    this.esquemas().filter(e => (e.reglas_activas ?? 0) > 0 && !(e.configuraciones_activas ?? 0)));

  /**
   * Cuántas quedaron fuera del alcance. Los dos números salen del backend: restar contra
   * un 21 escrito a mano dejaría de ser cierto en cuanto alguien cree o retire un área.
   */
  areasRetiradas = computed(() => {
    const r = this.resumen();
    return r ? Math.max(0, r.areas_totales - r.areas_activas) : 0;
  });

  // ── Columnas ──────────────────────────────────────────────────────────────

  readonly colAreas: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '128px', filterable: false },
    { name: 'codigo', header: 'Código', type: 'text', filterable: true, stickyStart: true, width: '110px' },
    { name: 'nombre', header: 'Nombre', type: 'text', filterable: true, width: '40%' },
    { name: 'descripcion', header: 'Descripción', type: 'text' },
    // Solo tienen sentido al mirar las retiradas.
    { name: 'estado', header: 'Estado', type: 'status',
      statusConfig: { PENDIENTE_PARAMETRIZACION: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
    { name: 'activo', header: 'Activo', type: 'status',
      statusConfig: { false: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  colAreasVisibles = computed<ColumnDefinition[]>(() =>
    this.verAreasRetiradas()
      ? this.colAreas
      : this.colAreas.filter(c => c.name !== 'estado' && c.name !== 'activo'));

  readonly colEsquemas: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '128px', filterable: false },
    { name: 'nombre', header: 'Nombre', type: 'text', filterable: true, stickyStart: true },
    { name: 'codigo', header: 'Código', type: 'text', filterable: true },
    { name: 'resolucionTxt', header: 'Resolución', type: 'text', filterable: true },
    { name: 'reglas_activas', header: 'Reglas activas', type: 'text' },
    // Con reglas > 0 y esto en 0 el esquema es INALCANZABLE desde el flujo nuevo.
    { name: 'configsTxt', header: 'Configuraciones', type: 'status',
      statusConfig: { 'Sin conectar': { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
    { name: 'estadoTxt', header: 'Estado', type: 'status',
      statusConfig: { 'Fuera de alcance': { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
    { name: 'origen', header: 'Origen', type: 'status',
      statusConfig: { LEGACY_TS: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
    { name: 'descripcion', header: 'Descripción', type: 'text', width: '30%' },
  ];

  /** Etiquetas legibles del tipo de resolución. El enum crudo no dice nada al usuario. */
  static readonly RESOLUCION_TXT: Record<string, string> = {
    MES_AREA: 'MES + ÁREA',
    MES: 'MES',
    MES_RANGO_DIA: 'MES + RANGO DE DÍA',
    MES_DIA: 'MES + DÍA',
    FIJA: 'FIJA',
  };

  readonly colReglas: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '128px', filterable: false },
    { name: 'esquema_codigo', header: 'Esquema', type: 'text', filterable: true, stickyStart: true },
    { name: 'area_codigo', header: 'Área', type: 'text', filterable: true },
    { name: 'mes', header: 'Mes', type: 'text', filterable: true },
    { name: 'rangoDias', header: 'Días', type: 'text' },
    { name: 'codigo_eq', header: 'Código EQ', type: 'text', filterable: true },
    { name: 'descripcion_labor', header: 'Labor', type: 'text', width: '40%', filterable: true },
    { name: 'origen', header: 'Origen', type: 'text' },
    { name: 'activo', header: 'Activo', type: 'status',
      statusConfig: { false: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  readonly colCargoAreas: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '170px', filterable: false },
    { name: 'cargo_nombre_origen', header: 'Cargo', type: 'text', filterable: true, stickyStart: true, width: '40%' },
    { name: 'esquema_codigo', header: 'Esquema', type: 'text', filterable: true },
    { name: 'area_codigo', header: 'Área', type: 'text', filterable: true },
    { name: 'conciliadoTxt', header: 'Conciliado', type: 'status',
      statusConfig: { No: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
    { name: 'origen', header: 'Origen', type: 'text' },
    { name: 'activo', header: 'Activo', type: 'status',
      statusConfig: { false: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  // ── Probar labor (resolver-labor) ─────────────────────────────────────────

  readonly ctrlProbarCentro = new FormControl<number | null>(null);
  readonly ctrlProbarCargo = new FormControl<string | null>(null);
  probarCentro = signal<number | null>(null);
  probarCargo = signal<string | null>(null);
  probarFecha = signal<string>(LaborComponent.hoyIso());
  probarEsquemaFallback = signal<number | null>(null);
  probando = signal(false);
  resolucion = signal<ResolucionLabor | null>(null);
  errorResolucion = signal<string | null>(null);

  puedeProbar = computed(() => this.probarCentro() !== null && !!this.probarCargo() && !!this.probarFecha());

  cargosProbar = computed(() => this.cargos().filter(c => c.habilitado_vacantes));

  valorCentro = (c: CentroOpcion) => c.id;
  etiquetaCentro = (c: CentroOpcion) => c.etiqueta;
  valorCargo = (c: CargoVacante) => c.nombre;
  etiquetaCargo = (c: CargoVacante) => c.nombre;

  /** Qué significa cada `origen_resolucion` del backend. */
  readonly origenResolucionTxt: Record<string, string> = {
    REGLA_LABOR: 'Regla de labor del esquema (mes / área / días)',
    OVERRIDE_CONFIGURACION: 'Labor fija escrita en la configuración Centro + Cargo',
    LABOR_FIJA_CENTRO: 'Labor fija del centro de costo (sublabor)',
    FALLBACK_CARGO_AREA: 'Respaldo heredado Cargo → Área (sin configuración Centro + Cargo)',
  };

  private static hoyIso(): string {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  // ── Carga ─────────────────────────────────────────────────────────────────

  ngOnInit(): void {
    this.cargarTodo();
  }

  cargarTodo(): void {
    this.cargarResumen();
    this.cargarAreas();
    this.cargarEsquemas();
    this.cargarReglas();
    this.cargarCargoAreas();
    this.cargarCargos();
    this.cargarOpcionesCentro();
  }

  /** Conteos de la cadena: de aquí sale cuántas áreas quedaron retiradas. */
  cargarResumen(): void {
    this.svc.resumenCadena().subscribe({
      next: r => this.resumen.set(r),
      error: e => this.ay.error('No se pudo cargar el resumen de la cadena', e),
    });
  }

  /**
   * Por defecto SOLO las 6 del Excel. Las otras 15 siguen en la tabla porque 228 reglas
   * de labor y 60 mapeos cargo→área las referencian (la FK impide borrarlas).
   */
  cargarAreas(): void {
    this.svc.listarAreas(this.verAreasRetiradas() ? undefined : true).subscribe({
      next: r => this.areas.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar las áreas operativas', e),
    });
  }

  alternarAreasRetiradas(ver: boolean): void {
    this.verAreasRetiradas.set(ver);
    this.cargarAreas();
  }

  alternarEsquemasLegacy(ver: boolean): void {
    this.verEsquemasLegacy.set(ver);
    this.cargarEsquemas();
  }

  /**
   * DOS listas: `esquemas()` es el ALCANCE (por defecto ALIANZA, HMVE, JARDINES) y
   * `esquemasTodos()` son los cinco, para los selectores de REGLAS y de CARGO→ÁREA.
   */
  cargarEsquemas(): void {
    this.svc.listarEsquemas(undefined, this.verEsquemasLegacy()).subscribe({
      next: r => this.esquemas.set((r ?? []).map(e => this.decorarEsquema(e))),
      error: e => this.ay.error('No se pudieron cargar los esquemas de labor', e),
    });
    this.svc.listarEsquemas(undefined, true).subscribe({
      next: r => this.esquemasTodos.set(r ?? []),
      error: () => this.esquemasTodos.set([]),
    });
  }

  /** Columnas derivadas: la tabla compartida pinta propiedades planas, no expresiones. */
  private decorarEsquema(e: EsquemaLabor): EsquemaLabor {
    const configs = e.configuraciones_activas ?? 0;
    return {
      ...e,
      resolucionTxt: LaborComponent.RESOLUCION_TXT[e.tipo_resolucion] ?? e.tipo_resolucion,
      configsTxt: configs > 0 ? `${configs}` : 'Sin conectar',
      estadoTxt: e.habilitado_vacantes ? (e.activo ? 'Activo' : 'Inactivo') : 'Fuera de alcance',
    } as EsquemaLabor;
  }

  cargarReglas(): void {
    this.cargando.set(true);
    this.svc.listarReglas({ esquemaId: this.esquemaFiltro() ?? undefined }).subscribe({
      next: r => {
        this.reglas.set((r ?? []).map(x => ({ ...x, rangoDias: this.rango(x) } as ReglaLabor)));
        this.cargando.set(false);
      },
      error: e => { this.cargando.set(false); this.ay.error('No se pudieron cargar las reglas de labor', e); },
    });
  }

  filtrarPorEsquema(id: number | null): void {
    this.esquemaFiltro.set(id);
    this.cargarReglas();
  }

  alternarCargoAreasInactivos(ver: boolean): void {
    this.verCargoAreasInactivos.set(ver);
    this.cargarCargoAreas();
  }

  cargarCargoAreas(): void {
    this.svc.listarCargoAreas({ incluirInactivos: this.verCargoAreasInactivos() }).subscribe({
      next: r => this.cargoAreas.set((r ?? []).map(x => ({
        ...x, conciliadoTxt: x.conciliado ? 'Sí' : 'No',
      } as CargoArea))),
      error: e => this.ay.error('No se pudieron cargar los mapeos cargo/área', e),
    });
  }

  cargarCargos(): void {
    this.svc.cargosHabilitados(false).subscribe({
      next: r => this.cargos.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar los cargos', e),
    });
  }

  cargarOpcionesCentro(): void {
    this.svc.opcionesCentro().subscribe({
      next: r => this.opcionesCentro.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar los centros de costo', e),
    });
  }

  /** Igual que `ok()` de la vieja: cualquier alta o baja cambia algún conteo de la cadena. */
  private ok(msg: string, recargar: () => void): void {
    this.ay.ok(msg, () => { recargar(); this.cargarResumen(); });
  }

  // ── Áreas operativas ──────────────────────────────────────────────────────

  nuevaArea(): void {
    this.ay.abrirDialogo('Nueva área operativa', this.camposArea(), {}, v =>
      this.svc.crearArea(v).subscribe({
        next: () => this.ok('Área creada', () => this.cargarAreas()),
        error: e => this.ay.error('No se pudo crear el área', e),
      }));
  }

  editarArea(a: AreaOperativa): void {
    this.ay.abrirDialogo(`Editar área ${a.codigo}`, this.camposArea(), a, v =>
      this.svc.actualizarArea(a.id!, v).subscribe({
        next: () => this.ok('Área actualizada', () => this.cargarAreas()),
        error: e => this.ay.error('No se pudo actualizar el área', e),
      }));
  }

  toggleArea(a: AreaOperativa): void {
    this.svc.estadoArea(a.id!, !a.activo).subscribe({
      next: () => this.ok(a.activo ? 'Área desactivada' : 'Área activada', () => this.cargarAreas()),
      error: e => this.ay.error('No se pudo cambiar el estado', e),
    });
  }

  private camposArea(): FieldConfig[] {
    return [
      { name: 'codigo', label: 'Código', type: 'text', required: true, maxLength: 16,
        hint: 'Ej: CU, PO, AD. Se guarda en mayúsculas.' },
      { name: 'nombre', label: 'Nombre', type: 'text', maxLength: 120,
        hint: 'Déjalo vacío si negocio aún no confirmó el nombre oficial.' },
      { name: 'descripcion', label: 'Descripción', type: 'text', maxLength: 300 },
    ];
  }

  // ── Esquemas de labor ─────────────────────────────────────────────────────

  nuevoEsquema(): void {
    this.ay.abrirDialogo('Nuevo esquema de labor', this.camposEsquema(), { tipo_resolucion: 'MES_AREA' }, v =>
      this.svc.crearEsquema(v).subscribe({
        next: () => this.ok('Esquema creado', () => this.cargarEsquemas()),
        error: e => this.ay.error('No se pudo crear el esquema', e),
      }));
  }

  editarEsquema(e: EsquemaLabor): void {
    this.ay.abrirDialogo(`Editar esquema ${e.codigo}`, this.camposEsquema(), e, v =>
      this.svc.actualizarEsquema(e.id!, v).subscribe({
        next: () => this.ok('Esquema actualizado', () => this.cargarEsquemas()),
        error: err => this.ay.error('No se pudo actualizar el esquema', err),
      }));
  }

  toggleEsquema(e: EsquemaLabor): void {
    this.svc.estadoEsquema(e.id!, !e.activo).subscribe({
      next: () => this.ok(e.activo ? 'Esquema desactivado' : 'Esquema activado', () => this.cargarEsquemas()),
      error: err => this.ay.error('No se pudo cambiar el estado', err),
    });
  }

  private camposEsquema(): FieldConfig[] {
    return [
      { name: 'codigo', label: 'Código', type: 'text', required: true, maxLength: 32 },
      { name: 'nombre', label: 'Nombre', type: 'text', maxLength: 120 },
      { name: 'tipo_resolucion', label: 'Tipo de resolución', type: 'select', required: true, options: [
        { value: 'MES_AREA', label: 'Mes + área' },
        { value: 'MES', label: 'Solo mes' },
        { value: 'MES_DIA', label: 'Mes + día exacto' },
        { value: 'MES_RANGO_DIA', label: 'Mes + rango de días' },
        { value: 'FIJA', label: 'Labor fija (sin reglas)' },
      ], hint: 'Decide qué campos exige cada regla. No se puede cambiar si el esquema ya tiene reglas.' },
      { name: 'descripcion', label: 'Descripción', type: 'text', maxLength: 400 },
    ];
  }

  // ── Reglas de labor ───────────────────────────────────────────────────────

  nuevaRegla(): void {
    this.ay.abrirDialogo('Nueva regla de labor', this.camposRegla(), { prioridad: 0 }, v =>
      this.svc.crearRegla(this.limpiarRegla(v)).subscribe({
        next: () => this.ok('Regla creada', () => this.cargarReglas()),
        error: e => this.ay.error('No se pudo crear la regla', e),
      }));
  }

  editarRegla(r: ReglaLabor): void {
    this.ay.abrirDialogo(`Editar regla ${r.codigo_eq ?? r.id}`, this.camposRegla(), r, v =>
      this.svc.actualizarRegla(r.id!, this.limpiarRegla(v)).subscribe({
        next: () => this.ok('Regla actualizada', () => this.cargarReglas()),
        error: e => this.ay.error('No se pudo actualizar la regla', e),
      }));
  }

  toggleRegla(r: ReglaLabor): void {
    this.svc.estadoRegla(r.id!, !r.activo).subscribe({
      next: () => this.ok(r.activo ? 'Regla desactivada' : 'Regla activada', () => this.cargarReglas()),
      error: e => this.ay.error('No se pudo cambiar el estado', e),
    });
  }

  private camposRegla(): FieldConfig[] {
    return [
      // Los CINCO: una regla de APOYO o BLU tiene que seguir siendo editable.
      { name: 'esquema_id', label: 'Esquema', type: 'select', required: true,
        options: this.esquemasTodos().map(e => ({ value: e.id!, label: `${e.codigo} (${e.tipo_resolucion})` })) },
      { name: 'area_id', label: 'Área operativa', type: 'select',
        options: [{ value: null as any, label: '— Sin área (solo esquemas por mes) —' },
                  ...this.areas().filter(a => a.activo).map(a => ({ value: a.id!, label: `${a.codigo} · ${a.nombre ?? 'sin nombre'}` }))] },
      { name: 'mes', label: 'Mes (1-12)', type: 'number', min: 1, max: 12 },
      { name: 'dia_desde', label: 'Día desde (1-31)', type: 'number', min: 1, max: 31,
        hint: 'Solo para esquemas por día/rango. Inclusivo.' },
      { name: 'dia_hasta', label: 'Día hasta (1-31)', type: 'number', min: 1, max: 31, hint: 'Inclusivo.' },
      { name: 'codigo_eq', label: 'Código EQ', type: 'text', maxLength: 32, hint: 'Clave del Excel origen, p.ej. 1CU.' },
      { name: 'descripcion_labor', label: 'Labor', type: 'text', required: true,
        hint: 'Texto que se escribirá en la vacante.' },
      { name: 'vigencia_desde', label: 'Vigente desde', type: 'date' },
      { name: 'vigencia_hasta', label: 'Vigente hasta', type: 'date' },
      { name: 'prioridad', label: 'Prioridad', type: 'number',
        hint: 'A mayor número, gana. Permite una excepción sin borrar la regla general.' },
    ];
  }

  /** El diálogo devuelve '' para los numéricos vacíos; el backend espera null. */
  private limpiarRegla(v: any): Partial<ReglaLabor> {
    const num = (x: any) => (x === '' || x === null || x === undefined ? null : Number(x));
    // Las claves van en snake_case: es lo que espera Jackson en ms-auth-admin.
    return {
      ...v,
      area_id: v.area_id === '' || v.area_id === undefined ? null : v.area_id,
      mes: num(v.mes),
      dia_desde: num(v.dia_desde),
      dia_hasta: num(v.dia_hasta),
      prioridad: v.prioridad === '' || v.prioridad == null ? 0 : Number(v.prioridad),
    };
  }

  private rango(r: ReglaLabor): string {
    if (r.dia_desde == null && r.dia_hasta == null) return 'mes completo';
    return `${r.dia_desde ?? 1}–${r.dia_hasta ?? 31}`;
  }

  // ── Cargo ↔ área (heredado) ───────────────────────────────────────────────

  nuevoCargoArea(): void {
    this.ay.abrirDialogo('Nuevo mapeo cargo → área', this.camposCargoArea(), {}, v =>
      this.svc.crearCargoArea(v).subscribe({
        next: () => this.ok('Mapeo creado', () => this.cargarCargoAreas()),
        error: e => this.ay.error('No se pudo crear el mapeo', e),
      }));
  }

  editarCargoArea(c: CargoArea): void {
    this.ay.abrirDialogo(`Editar ${c.cargo_nombre_origen}`, this.camposCargoArea(c), c, v =>
      this.svc.actualizarCargoArea(c.id!, v).subscribe({
        next: () => this.ok('Mapeo actualizado', () => this.cargarCargoAreas()),
        error: e => this.ay.error('No se pudo actualizar el mapeo', e),
      }));
  }

  /** Retira o devuelve un mapeo. No se borra: es la línea base de la migración legacy. */
  toggleCargoArea(c: CargoArea): void {
    this.svc.estadoCargoArea(c.id!, !c.activo).subscribe({
      next: () => this.ok(c.activo ? 'Mapeo dado de baja' : 'Mapeo reactivado',
        () => this.cargarCargoAreas()),
      error: err => this.ay.error('No se pudo cambiar el estado del mapeo', err),
    });
  }

  conciliar(c: CargoArea): void {
    this.svc.conciliarCargoArea(c.id!).subscribe({
      next: () => this.ok('Cargo conciliado con el maestro', () => this.cargarCargoAreas()),
      error: e => this.ay.error('No se pudo conciliar', e),
    });
  }

  private opcionesCargo(actual?: string | null): FieldOption[] {
    const opciones: FieldOption[] = this.cargos()
      .filter(c => c.habilitado_vacantes)
      .map(c => ({ value: c.nombre, label: c.nombre }));
    if (actual && !opciones.some(o => o.value === actual)) {
      opciones.unshift({ value: actual, label: `${actual} (no está en la lista de cargos)` });
    }
    return opciones;
  }

  private camposCargoArea(actual?: CargoArea): FieldConfig[] {
    return [
      // Bloqueado al editar: el PUT de cargo-areas no cambia el cargo (solo área, esquema y estado).
      { name: 'cargo_nombre_origen', label: 'Cargo', type: 'select', required: true, searchable: true,
        options: this.opcionesCargo(actual?.cargo_nombre_origen), disabled: !!actual,
        hint: actual
          ? 'El cargo no se cambia al editar: para otro cargo crea un mapeo nuevo.'
          : 'Cargos habilitados para vacantes (Cargos › Habilitados). Escribe en el buscador para filtrar.' },
      // Los CINCO: los 218 mapeos legacy cuelgan de APOYO y BLU.
      { name: 'esquema_id', label: 'Esquema', type: 'select', required: true,
        options: this.esquemasTodos().map(e => ({ value: e.id!, label: e.codigo })) },
      { name: 'area_id', label: 'Área operativa', type: 'select', required: true,
        options: this.areas().filter(a => a.activo).map(a => ({ value: a.id!, label: `${a.codigo} · ${a.nombre ?? 'sin nombre'}` })) },
    ];
  }

  // ── Probar labor ──────────────────────────────────────────────────────────

  elegirProbarCentro(id: number | null): void { this.probarCentro.set(id); this.limpiarResolucion(); }
  elegirProbarCargo(nombre: string | null): void { this.probarCargo.set(nombre); this.limpiarResolucion(); }
  cambiarProbarFecha(v: string): void { this.probarFecha.set(v ?? ''); this.limpiarResolucion(); }
  cambiarProbarFallback(id: number | null): void { this.probarEsquemaFallback.set(id); this.limpiarResolucion(); }

  private limpiarResolucion(): void {
    this.resolucion.set(null);
    this.errorResolucion.set(null);
  }

  /** Llama a GET resolver-labor tal cual lo hace Crear Vacante. El backend decide la labor. */
  probarLabor(): void {
    const centro = this.probarCentro();
    const cargo = this.probarCargo();
    const fecha = this.probarFecha();
    if (centro === null || !cargo || !fecha) {
      this.ay.aviso('Elige centro, cargo y fecha de ingreso para probar.');
      return;
    }
    this.probando.set(true);
    this.limpiarResolucion();
    this.svc.resolverLabor({
      centroCostoId: centro,
      cargoNombre: cargo,
      fechaIngreso: fecha,
      esquemaIdFallback: this.probarEsquemaFallback() ?? undefined,
    }).subscribe({
      next: r => { this.resolucion.set(r); this.probando.set(false); },
      error: e => {
        this.probando.set(false);
        this.errorResolucion.set(textoError('No se pudo resolver la labor', e));
      },
    });
  }
}
