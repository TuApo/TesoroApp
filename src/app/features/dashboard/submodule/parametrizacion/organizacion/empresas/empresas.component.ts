import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { MatTabsModule } from '@angular/material/tabs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { FieldConfig } from '@/app/shared/components/dynamic-form-dialog/dynamic-form-dialog.component';
import { ColumnDefinition } from '@/app/shared/models/advanced-table-interface';
import {
  DatosMaestroEmpresa, EmpresaDocumentos, EmpresaVacante, ParametrizacionVacantesService,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import {
  Temporal, TemporalesService,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/temporales.service';
import { PaginaParametrizacionComponent } from '../../compartido/pagina-parametrizacion.component';
import { crearAccionesOrg } from '../compartido-org/acciones-org';

/**
 * /dashboard/parametrizacion/organizacion/empresas
 *
 * Extraído de la pantalla vieja `ParametrizacionVacantesComponent`:
 * - «Empresas usuarias» (eslabón 2): habilitar del maestro, editar alcance + datos del
 *   maestro (ms-payroll), excluir/devolver de vacantes.
 * - «Datos documentales»: el diálogo «Datos para plantillas» que en la pantalla vieja
 *   estaba dentro del detalle de la pestaña Documentos (código de compañía, documento del
 *   representante y canal de datos personales). La matriz de documentos sigue en
 *   documentos/empresas (F-DOC).
 */
@Component({
  selector: 'app-param-org-empresas',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PaginaParametrizacionComponent, StandardFilterTable, MatTabsModule, MatIconModule,
    MatButtonModule, MatTooltipModule, MatSlideToggleModule, MatProgressSpinnerModule,
  ],
  templateUrl: './empresas.component.html',
  styleUrls: ['../compartido-org/organizacion.css'],
})
export class EmpresasComponent implements OnInit {
  private svc = inject(ParametrizacionVacantesService);
  private temporalesSvc = inject(TemporalesService);
  private route = inject(ActivatedRoute);
  private acc = crearAccionesOrg();

  /** Pestaña por URL (`?pestana=`): `empresas` | `datos-documentales`. */
  tabActivo = signal(0);

  readonly pageSizeOptions = [10, 25, 50, 100];

  temporales = signal<Temporal[]>([]);
  private empresasBase = signal<EmpresaVacante[]>([]);

  /**
   * Empresas con la columna derivada `temporalTxt` (la tabla compartida pinta propiedades
   * planas). La ASIGNADA manda; la deducida de los centros es el respaldo. Si no hay
   * ninguna, se dice por que — 'sin centros' no es lo mismo que 'sin temporal'.
   * Es `computed` (en la vieja se calculaba al llegar la respuesta): así no depende de que
   * las temporales lleguen antes que las empresas.
   */
  empresas = computed<EmpresaVacante[]>(() => this.empresasBase().map(e => ({
    ...e,
    temporalTxt: this.nombreTemporal(e.temporal_config_ref) ?? e.temporal ?? 'Sin asignar',
  } as EmpresaVacante)));

  readonly colEmpresas: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '128px', filterable: false },
    { name: 'nombre', header: 'Empresa (maestro)', type: 'text', filterable: true, stickyStart: true, width: '30%' },
    { name: 'nit', header: 'NIT', type: 'text', filterable: true },
    // La temporal NO es un dato de la empresa: se deriva de sus centros de costo.
    // 'Sin centros' no es lo mismo que 'sin temporal' — es que no hay de donde deducirla.
    { name: 'temporalTxt', header: 'Temporal', type: 'text', filterable: true, width: '22%' },
    // Datos de contacto. Salen del MAESTRO, no del alcance: se editan aquí por comodidad
    // —es donde se administra la empresa usuaria— pero se guardan en ms-payroll.
    { name: 'representante_legal', header: 'Representante legal', type: 'text', filterable: true, width: '18%' },
    { name: 'representante_legal_documento', header: 'Cédula representante', type: 'text', filterable: true, width: '130px' },
    { name: 'direccion', header: 'Dirección', type: 'text', filterable: true, width: '20%' },
    { name: 'telefono', header: 'Teléfono', type: 'text', filterable: true, width: '130px' },
    { name: 'correo', header: 'Correo', type: 'text', filterable: true, width: '18%' },
    { name: 'nombre_excel', header: 'Nombre en origen', type: 'text', filterable: true },
    // Cuándo se tocó por última vez el ALCANCE de esta empresa. Solo el día.
    { name: 'updated_at', header: 'Fecha de actualización', type: 'date',
      filterable: true, width: '160px' },
    { name: 'activo_vacantes', header: 'En alcance', type: 'status',
      statusConfig: { false: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  // ── Datos documentales (antes «Datos para plantillas» del detalle de Documentos) ──

  readonly colDatosDocumentales: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '90px', filterable: false },
    { name: 'nombre', header: 'Empresa (maestro)', type: 'text', filterable: true, stickyStart: true, width: '34%' },
    { name: 'nit', header: 'NIT', type: 'text', filterable: true },
    { name: 'temporalTxt', header: 'Temporal', type: 'text', filterable: true, width: '22%' },
    { name: 'representante_legal_documento', header: 'Documento del representante', type: 'text', filterable: true },
    { name: 'activo_vacantes', header: 'En alcance', type: 'status',
      statusConfig: { false: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  /** `empresa_vacante_id` (= EmpresaVacante.id) de la empresa abierta en el detalle. */
  empresaDatosSel = signal<number | null>(null);
  /** Lo último que devolvió el backend (GET /empresas/{id}/documentos) para esa empresa. */
  detalleDatos = signal<EmpresaDocumentos | null>(null);
  cargandoDatos = signal(false);

  nombreEmpresaDatos = computed(() => {
    const id = this.empresaDatosSel();
    if (id == null) return '';
    const e = this.empresasBase().find(x => x.id === id);
    return e?.nombre ?? e?.nombre_excel ?? this.detalleDatos()?.nombre_excel ?? `Empresa #${id}`;
  });

  ngOnInit(): void {
    if (this.route.snapshot?.queryParamMap.get('pestana') === 'datos-documentales') this.tabActivo.set(1);
    this.cargarTodo();
  }

  cargarTodo(): void {
    this.cargarTemporales();
    this.cargarEmpresas();
    if (this.empresaDatosSel() != null) this.cargarDatosDocumentales();
  }

  /** Para la columna «Temporal» y el select del diálogo. Solo activas (como la vieja al entrar). */
  cargarTemporales(): void {
    this.temporalesSvc.listar(false).subscribe({
      next: r => this.temporales.set(r ?? []),
      error: e => this.acc.error('No se pudieron cargar las temporales', e),
    });
  }

  cargarEmpresas(): void {
    this.svc.listarEmpresas().subscribe({
      next: r => this.empresasBase.set(r ?? []),
      error: e => this.acc.error('No se pudieron cargar las empresas habilitadas', e),
    });
  }

  /** Nombre de la temporal asignada, resuelto contra las ya cargadas. */
  private nombreTemporal(ref: number | null | undefined): string | null {
    if (ref == null) return null;
    return this.temporales().find(t => t.id === ref)?.nombre_display ?? `Temporal #${ref}`;
  }

  /**
   * Mete una empresa del MAESTRO en el alcance de vacantes.
   *
   * No da de alta una empresa nueva —eso es del maestro de ms-payroll—: la elige de las
   * que todavía no están habilitadas.
   */
  nuevaEmpresa(): void {
    this.svc.empresasCandidatas().subscribe({
      next: candidatas => {
        if (!candidatas?.length) {
          this.acc.aviso('Todas las empresas usuarias del maestro ya están en el alcance de vacantes.', 5000);
          return;
        }
        const campos: FieldConfig[] = [
          { name: 'empresa_usuaria_ref', label: 'Empresa del maestro', type: 'select', required: true,
            options: candidatas.map(c => ({
              value: c.empresa_usuaria_ref,
              label: c.nit ? `${c.nombre ?? 'Sin nombre'} — NIT ${c.nit}` : (c.nombre ?? `Ref ${c.empresa_usuaria_ref}`),
            })),
            hint: 'Solo se listan las que aún no están habilitadas para vacantes.' },
          ...this.camposAlcanceEmpresa(false),
        ];
        this.acc.abrirDialogo('Habilitar empresa para vacantes', campos, {}, v =>
          this.svc.habilitarEmpresa({
            empresa_usuaria_ref: Number(v.empresa_usuaria_ref),
            nombre_excel: v.nombre_excel || undefined,
            tipo_conciliacion: v.tipo_conciliacion || undefined,
            temporal_config_ref: v.temporal_config_ref ? Number(v.temporal_config_ref) : undefined,
            activo: true,
            representante_legal_documento: (v.representante_legal_documento ?? '').trim() || undefined,
            ...this.soloMaestro(v),
          }).subscribe({
            next: () => this.acc.ok('Empresa habilitada para vacantes', () => this.cargarEmpresas()),
            error: err => this.acc.error('No se pudo habilitar la empresa', err),
          }));
      },
      error: e => this.acc.error('No se pudieron leer las empresas del maestro', e),
    });
  }

  /**
   * Campos del ALCANCE (+ los del maestro que se editan aquí).
   * @param incluirIdentidad razón social y NIT. Se omiten al habilitar una empresa: ahí ya
   *        se elige del desplegable del maestro.
   */
  private camposAlcanceEmpresa(incluirIdentidad = true): FieldConfig[] {
    return [
      { name: 'temporal_config_ref', label: 'Temporal', type: 'select',
        options: this.temporales().map(t => ({ value: t.id!, label: t.nombre_display })),
        hint: 'Bajo qué temporal opera esta empresa usuaria. Es un dato propio del alcance de vacantes.' },
      ...this.camposMaestroEmpresa(incluirIdentidad),
      { name: 'nombre_excel', label: 'Nombre en la hoja de origen', type: 'text', maxLength: 200,
        hint: 'Cómo venía escrita en el Excel. Es la trazabilidad de la conciliación.' },
      { name: 'tipo_conciliacion', label: 'Tipo de conciliación', type: 'select',
        options: ['EXACTA', 'NORMALIZADA', 'POR_NIT', 'REQUIERE_REVISION', 'MANUAL']
          .map(x => ({ value: x, label: x })),
        hint: 'Cómo se emparejó con el maestro. Pásala a MANUAL cuando la revises a mano.' },
    ];
  }

  /**
   * Los campos que NO son del alcance: viven en el maestro de entidades externas
   * (ms-payroll) y se guardan allá.
   */
  private camposMaestroEmpresa(incluirIdentidad: boolean): FieldConfig[] {
    return [
      ...(incluirIdentidad ? [
        { name: 'nombre', label: 'Empresa (razón social)', type: 'text', maxLength: 150,
          hint: 'Del maestro de entidades externas. Cambiarla aquí la cambia en toda la plataforma.' },
        { name: 'nit', label: 'NIT', type: 'text', maxLength: 20,
          hint: 'Único en el maestro: si ya lo tiene otra entidad, el guardado se rechaza.' },
      ] as FieldConfig[] : []),
      { name: 'representante_legal', label: 'Representante legal', type: 'text', maxLength: 150 },
      // La cédula NO es del maestro: se guarda en la habilitación (db_admin).
      { name: 'representante_legal_documento', label: 'Cédula del representante legal', type: 'text', maxLength: 40,
        hint: 'La imprimen las plantillas de contratación. Vacíala para borrarla.' },
      { name: 'direccion', label: 'Dirección', type: 'text', maxLength: 200 },
      { name: 'telefono', label: 'Teléfono', type: 'text', maxLength: 40 },
      { name: 'correo', label: 'Correo', type: 'text', maxLength: 150 },
    ];
  }

  /**
   * Recorta a los campos del maestro y descarta los vacíos. El backend interpreta ausente
   * como «no lo toques», así que mandar '' borraría el dato en el maestro sin quererlo.
   */
  private soloMaestro(v: Record<string, any>): DatosMaestroEmpresa {
    const out: DatosMaestroEmpresa = {};
    for (const k of ['nombre', 'nit', 'representante_legal', 'direccion', 'telefono', 'correo'] as const) {
      const val = typeof v[k] === 'string' ? v[k].trim() : v[k];
      if (val) out[k] = val;
    }
    return out;
  }

  /** Edita el ALCANCE de la empresa (y los datos del maestro que se ofrecen aquí). */
  editarEmpresa(e: EmpresaVacante): void {
    this.acc.abrirDialogo(`Editar ${e.nombre ?? e.nombre_excel ?? 'la empresa'}`,
      this.camposAlcanceEmpresa(),
      {
        temporal_config_ref: e.temporal_config_ref,
        nombre: e.nombre,
        nit: e.nit,
        representante_legal: e.representante_legal,
        representante_legal_documento: e.representante_legal_documento,
        direccion: e.direccion,
        telefono: e.telefono,
        correo: e.correo,
        nombre_excel: e.nombre_excel,
        tipo_conciliacion: e.tipo_conciliacion,
      },
      v => this.svc.actualizarEmpresa(e.id, {
        temporal_config_ref: v.temporal_config_ref ? Number(v.temporal_config_ref) : undefined,
        nombre_excel: v.nombre_excel ?? undefined,
        tipo_conciliacion: v.tipo_conciliacion ?? undefined,
        representante_legal_documento: typeof v.representante_legal_documento === 'string'
          ? v.representante_legal_documento.trim() : (e.representante_legal_documento ? '' : undefined),
        ...this.soloMaestro(v),
      }).subscribe({
        next: () => this.acc.ok('Empresa actualizada', () => this.cargarEmpresas()),
        error: err => this.acc.error('No se pudo actualizar la empresa', err),
      }));
  }

  /** Saca o devuelve la empresa al alcance de vacantes. NO la toca en el maestro. */
  toggleEmpresa(e: EmpresaVacante): void {
    this.svc.estadoEmpresa(e.id, !e.activo_vacantes).subscribe({
      next: () => this.acc.ok(e.activo_vacantes ? 'Empresa excluida de vacantes' : 'Empresa habilitada',
        () => this.cargarEmpresas()),
      error: err => this.acc.error('No se pudo cambiar el estado', err),
    });
  }

  // ── Datos documentales ────────────────────────────────────────────────────

  /** Abre el detalle de una empresa y lee sus datos documentales actuales. */
  seleccionarEmpresaDatos(e: EmpresaVacante): void {
    if (!e) return;
    if (e.id !== this.empresaDatosSel()) {
      this.empresaDatosSel.set(e.id);
      this.detalleDatos.set(null);
    }
    this.cargarDatosDocumentales();
  }

  cerrarDetalleDatos(): void {
    this.empresaDatosSel.set(null);
    this.detalleDatos.set(null);
  }

  cargarDatosDocumentales(): void {
    const id = this.empresaDatosSel();
    if (id == null) { this.detalleDatos.set(null); return; }
    this.cargandoDatos.set(true);
    this.svc.documentosDeEmpresa(id).subscribe({
      next: r => {
        // Llegó tarde: ya se abrió otra empresa.
        if (id !== this.empresaDatosSel()) return;
        this.detalleDatos.set(r);
        this.cargandoDatos.set(false);
      },
      error: e => {
        if (id === this.empresaDatosSel()) this.cargandoDatos.set(false);
        this.acc.error('No se pudieron cargar los documentos de la empresa', e);
      },
    });
  }

  /**
   * Código de compañía, documento del representante y canal de datos personales: los imprimen
   * las plantillas (el canal, la Autorización de uso de derechos de imagen).
   * Copia de `datosPlantillasDocs()` de la pantalla vieja.
   */
  datosPlantillasDocs(): void {
    const det = this.detalleDatos();
    if (!det) return;
    const campos: FieldConfig[] = [
      { name: 'codigo_compania', label: 'Código de compañía', type: 'text', maxLength: 10,
        hint: 'Lo imprimen las plantillas de contratación. Vacíalo para borrarlo.' },
      { name: 'representante_legal_documento', label: 'Documento del representante legal', type: 'text', maxLength: 40,
        hint: 'De la empresa usuaria. El nombre del representante se edita en «Empresas usuarias».' },
      { name: 'correo_datos_personales', label: 'Correo de protección de datos personales', type: 'text', maxLength: 160,
        pattern: /^\s*([^\s@]+@[^\s@.]+(\.[^\s@.]+)+)?\s*$/,
        hint: 'Canal de atención al titular de la empresa usuaria (Autorización de derechos de imagen). Sin dato sale en blanco.' },
      { name: 'telefono_datos_personales', label: 'Teléfono de protección de datos personales', type: 'text', maxLength: 40,
        hint: 'Canal de atención al titular de la empresa usuaria.' },
    ];
    this.acc.abrirDialogo(`Datos para plantillas · ${this.nombreEmpresaDatos()}`, campos,
      {
        codigo_compania: det.codigo_compania, representante_legal_documento: det.representante_legal_documento,
        correo_datos_personales: det.correo_datos_personales, telefono_datos_personales: det.telefono_datos_personales,
      },
      v => this.svc.actualizarDatosDocumentales(det.empresa_vacante_id, {
        // El diálogo devuelve null en lo que nunca tuvo valor (= no tocar) y '' en lo que se
        // vació (= borrar): es justo la semántica del backend.
        codigo_compania: typeof v.codigo_compania === 'string' ? v.codigo_compania.trim() : null,
        representante_legal_documento: typeof v.representante_legal_documento === 'string'
          ? v.representante_legal_documento.trim() : null,
        correo_datos_personales: typeof v.correo_datos_personales === 'string' ? v.correo_datos_personales.trim() : null,
        telefono_datos_personales: typeof v.telefono_datos_personales === 'string' ? v.telefono_datos_personales.trim() : null,
      }).subscribe({
        next: r => {
          if (r?.empresa_vacante_id === this.empresaDatosSel()) this.detalleDatos.set(r);
          // La cédula del representante también se ve en «Empresas usuarias».
          this.acc.ok('Datos para plantillas guardados', () => this.cargarEmpresas());
        },
        error: e => this.acc.error('No se pudieron guardar los datos para plantillas', e),
      }));
  }
}
