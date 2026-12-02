import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { MatTabsModule } from '@angular/material/tabs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { FieldConfig } from '@/app/shared/components/dynamic-form-dialog/dynamic-form-dialog.component';
import { ColumnDefinition } from '@/app/shared/models/advanced-table-interface';
import {
  Temporal, TemporalRequest, TemporalesService,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/temporales.service';
import { PaginaParametrizacionComponent } from '../../compartido/pagina-parametrizacion.component';
import { crearAccionesOrg } from '../compartido-org/acciones-org';

/**
 * /dashboard/parametrizacion/organizacion/temporales
 *
 * Pestaña «Temporales» extraída de la pantalla vieja `ParametrizacionVacantesComponent`
 * (eslabón 1 de la cadena): listado, ver retiradas, alta, edición (con datos documentales
 * V60) y retirar/devolver por el mismo PUT de upsert.
 */
@Component({
  selector: 'app-param-org-temporales',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PaginaParametrizacionComponent, StandardFilterTable, MatTabsModule, MatIconModule,
    MatButtonModule, MatTooltipModule, MatSlideToggleModule,
  ],
  templateUrl: './temporales.component.html',
  styleUrls: ['../compartido-org/organizacion.css'],
})
export class TemporalesComponent implements OnInit {
  private temporalesSvc = inject(TemporalesService);
  private acc = crearAccionesOrg();

  readonly pageSizeOptions = [10, 25, 50, 100];

  temporales = signal<Temporal[]>([]);
  /** El interruptor «Ver retiradas» de la pestaña de temporales. */
  verTemporalesInactivas = signal(false);

  readonly colTemporales: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '170px', filterable: false },
    { name: 'temporal_key', header: 'Clave', type: 'text', filterable: true, stickyStart: true },
    { name: 'nombre_display', header: 'Nombre para documentos', type: 'text', filterable: true, width: '30%' },
    { name: 'nit', header: 'NIT', type: 'text', filterable: true },
    { name: 'direccion', header: 'Dirección', type: 'text' },
    { name: 'email', header: 'Correo', type: 'text' },
    { name: 'activa', header: 'Activa', type: 'status',
      statusConfig: { false: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  ngOnInit(): void {
    this.cargarTodo();
  }

  cargarTodo(): void {
    this.cargarTemporales();
  }

  alternarTemporalesInactivas(ver: boolean): void {
    this.verTemporalesInactivas.set(ver);
    this.cargarTemporales();
  }

  /**
   * Retira o devuelve una temporal.
   *
   * El alta y la baja pasan por el MISMO PUT de upsert, así que basta con reenviar la
   * fila cambiando `activa`. Hay que mandar el resto de campos: el backend solo
   * conserva lo que no se le manda en las dos imágenes, todo lo demás lo pisa.
   *
   * (La pantalla vieja recargaba además las empresas para refrescar su columna
   * «Temporal»; ese listado vive ahora en organizacion/empresas, que lo resuelve al entrar.)
   */
  toggleTemporal(t: Temporal): void {
    const activa = !(t.activa !== false);
    this.temporalesSvc.guardar(t.temporal_key, {
      temporal_key: t.temporal_key,
      nombre_display: t.nombre_display,
      nit: t.nit ?? null,
      direccion: t.direccion ?? null,
      email: t.email ?? null,
      activa,
    }).subscribe({
      next: () => this.acc.ok(activa ? 'Temporal reactivada' : 'Temporal retirada',
        () => this.cargarTemporales()),
      error: err => this.acc.error('No se pudo cambiar el estado de la temporal', err),
    });
  }

  cargarTemporales(): void {
    this.temporalesSvc.listar(this.verTemporalesInactivas()).subscribe({
      next: r => this.temporales.set(r ?? []),
      error: e => this.acc.error('No se pudieron cargar las temporales', e),
    });
  }

  nuevaTemporal(): void {
    this.acc.abrirDialogo('Nueva temporal', this.camposTemporal(false), {}, v => {
      // La clave la deriva del nombre si no la escriben, con la misma normalizacion
      // que espera el backend, para no crear "TU ALIANZA SAS" y "TU_ALIANZA" a la vez.
      const key = TemporalesService.normalizarKey(v.temporal_key || v.nombre_display);
      if (!key) {
        this.acc.aviso('Indica la clave o al menos el nombre.', 4000);
        return;
      }
      if (this.temporales().some(t => t.temporal_key === key)) {
        this.acc.aviso(`Ya existe una temporal con la clave ${key}.`, 5000);
        return;
      }
      this.svcTemporalGuardar(key, v, 'Temporal creada');
    });
  }

  editarTemporal(t: Temporal): void {
    // temporal_key NO se edita: es con la que el resto de la plataforma referencia a
    // esta temporal (centros_costos.temporal es texto, sin FK que proteja el renombrado).
    this.acc.abrirDialogo(`Editar ${t.nombre_display}`, this.camposTemporal(true), t, v =>
      this.svcTemporalGuardar(t.temporal_key, v, 'Temporal actualizada', t.activa !== false, t));
  }

  /** Datos documentales de la temporal (ms-hr V60). Los imprimen las plantillas de contratación. */
  private static readonly CAMPOS_DOCUMENTALES_TEMPORAL = [
    'representante_legal_nombre', 'representante_legal_tipo_doc', 'representante_legal_documento',
    'direccion_coordinador', 'telefono_coordinador', 'arl_por_defecto', 'ccf_por_defecto',
  ] as const;

  /**
   * Solo lo que el usuario CAMBIÓ. En estos campos el backend lee null/omitido como «no
   * tocar» y '' como «borrar», al revés que nit/dirección/correo. Mandar todo el formulario
   * haría que un valor que no llegó en el listado se borrara al editar el NIT; por eso se
   * compara contra la fila original y lo que no cambió se omite (undefined no viaja).
   */
  private datosDocumentalesTemporal(v: any, original?: Temporal): Partial<TemporalRequest> {
    const out: Partial<TemporalRequest> = {};
    for (const k of TemporalesComponent.CAMPOS_DOCUMENTALES_TEMPORAL) {
      const nuevo = typeof v?.[k] === 'string' ? v[k].trim() : '';
      const antes = (original?.[k] ?? '').trim();
      if (nuevo === antes) continue;
      // '' solo llega aquí si antes había algo y el usuario lo vació: eso sí es borrar.
      out[k] = nuevo;
    }
    return out;
  }

  /**
   * El backend hace upsert por clave: mismo PUT para alta y edicion.
   *
   * `activa` se ARRASTRA en vez de fijarse en true. Estaba cableado a true, así que
   * editar el NIT de una temporal retirada la reactivaba sin decirlo.
   */
  private svcTemporalGuardar(key: string, v: any, mensaje: string, activa = true, original?: Temporal): void {
    this.temporalesSvc.guardar(key, {
      temporal_key: key,
      nombre_display: (v.nombre_display ?? '').trim(),
      nit: v.nit || null,
      direccion: v.direccion || null,
      email: v.email || null,
      // null = no tocar las imagenes ya cargadas (firma y sello se suben aparte).
      firma_imagen: null,
      sello_imagen: null,
      activa,
      // Los logos (logo_principal/carne/borde/referenciacion) NO se mandan: sin ellos el
      // backend no los toca. Ver el TODO de camposTemporal.
      ...this.datosDocumentalesTemporal(v, original),
    }).subscribe({
      next: () => this.acc.ok(mensaje, () => this.cargarTemporales()),
      error: e => this.acc.error('No se pudo guardar la temporal', e),
    });
  }

  private camposTemporal(editando: boolean): FieldConfig[] {
    const campos: FieldConfig[] = [];
    if (!editando) {
      campos.push({ name: 'temporal_key', label: 'Clave (opcional)', type: 'text', maxLength: 100,
        hint: 'Se normaliza sola (TU_ALIANZA). Si la dejas vacía se deriva del nombre. No se puede cambiar después.' });
    }
    campos.push(
      { name: 'nombre_display', label: 'Nombre para documentos', type: 'text', required: true, maxLength: 300,
        hint: 'Razón social tal como debe imprimirse en contratos y formularios.' },
      { name: 'nit', label: 'NIT', type: 'text', maxLength: 30 },
      { name: 'direccion', label: 'Dirección', type: 'text', maxLength: 400 },
      { name: 'email', label: 'Correo', type: 'text', maxLength: 200 },
      // Datos documentales (V60). Largos = columnas de afiliacion_temporal_config.
      { name: 'representante_legal_nombre', label: 'Representante legal: nombre', type: 'text', maxLength: 200,
        hint: 'Tal como se imprime en contratos y formularios.' },
      { name: 'representante_legal_tipo_doc', label: 'Representante legal: tipo de documento', type: 'text',
        maxLength: 20, hint: 'Ej: C.C, C.E, P.P.T.' },
      { name: 'representante_legal_documento', label: 'Representante legal: documento', type: 'text', maxLength: 40 },
      { name: 'direccion_coordinador', label: 'Dirección del coordinador', type: 'text', maxLength: 300,
        hint: 'Sale en el reverso del carné.' },
      { name: 'telefono_coordinador', label: 'Teléfono del coordinador', type: 'text', maxLength: 60,
        hint: 'Sale en el reverso del carné.' },
      { name: 'arl_por_defecto', label: 'ARL por defecto', type: 'text', maxLength: 120,
        hint: 'Se usa si el trabajador no tiene ARL registrada.' },
      { name: 'ccf_por_defecto', label: 'Caja de compensación por defecto', type: 'text', maxLength: 120,
        hint: 'Se usa si el trabajador no tiene CCF registrada.' },
      // TODO(logos): el backend ya acepta logo_principal, logo_carne, logo_borde y
      // logo_referenciacion (data URI; null = no tocar, '' = quitar) y el listado trae
      // tiene_logo_*. No se ofrecen aquí porque DynamicFormDialogComponent no tiene campo de
      // imagen y la firma/sello tampoco se suben desde este diálogo. Hace falta un cargador
      // de imagen propio antes de exponerlos.
    );
    return campos;
  }
}
