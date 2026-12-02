import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { MatTabsModule } from '@angular/material/tabs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { FieldConfig } from '@/app/shared/components/dynamic-form-dialog/dynamic-form-dialog.component';
import { ColumnDefinition } from '@/app/shared/models/advanced-table-interface';
import {
  ParametrizacionVacantesService, TipoDocumental, TipoDocumentalRequest,
} from '../../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { PaginaParametrizacionComponent } from '../../compartido/pagina-parametrizacion.component';
import { CONDICION_TXT, DocsUi, ETAPA_TXT, NATURALEZA_TXT } from '../documentos-comun';

/**
 * /dashboard/parametrizacion/documentos/tipos — Catálogo de tipos documentales.
 *
 * Extraído del panel plegable «Catálogo de tipos documentales» de la pestaña «Documentos»
 * de la pantalla vieja (parametrizacion-vacantes). Mismas columnas, diálogo, validaciones
 * y mensajes.
 */
@Component({
  selector: 'app-param-doc-tipos',
  standalone: true,
  imports: [
    PaginaParametrizacionComponent, StandardFilterTable, MatTabsModule, MatIconModule, MatButtonModule,
    MatTooltipModule, MatSlideToggleModule,
  ],
  providers: [DocsUi],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tipos.component.html',
  styleUrls: ['../documentos-comun.css'],
})
export class TiposComponent implements OnInit {
  private readonly svc = inject(ParametrizacionVacantesService);
  private readonly ui = inject(DocsUi);

  readonly pageSizeOptions = [10, 25, 50, 100];
  readonly naturalezaTxt = NATURALEZA_TXT;
  readonly etapaTxt = ETAPA_TXT;
  readonly condicionTxt = CONDICION_TXT;

  readonly tiposDocs = signal<TipoDocumental[]>([]);
  readonly cargandoTipos = signal(false);
  readonly tiposDocsInactivos = computed(() => this.tiposDocs().filter(t => t.activo === false).length);

  readonly colTiposDocs: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '128px', filterable: false },
    { name: 'codigo', header: 'Código', type: 'text', filterable: true, stickyStart: true, width: '210px' },
    { name: 'nombre', header: 'Nombre', type: 'text', filterable: true, width: '26%' },
    { name: 'naturalezaTxt', header: 'Naturaleza', type: 'text', filterable: true },
    { name: 'plantillaTxt', header: 'Plantilla', type: 'text', filterable: true },
    { name: 'etapaTxt', header: 'Etapa', type: 'text', filterable: true },
    { name: 'vigenciaTxt', header: 'Vigencia', type: 'text', width: '120px' },
    { name: 'condicionTxt', header: 'Condición', type: 'text', filterable: true },
    { name: 'asignadasTxt', header: 'Empresas asignadas', type: 'text', width: '160px' },
    { name: 'activo', header: 'Activo', type: 'status',
      statusConfig: { false: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  ngOnInit(): void {
    this.cargarTiposDocs();
  }

  cargarTiposDocs(): void {
    // Sin `activo`: esta pantalla administra, así que también ve los inactivos.
    this.cargandoTipos.set(true);
    this.svc.listarTiposDocumentales().subscribe({
      next: r => {
        this.tiposDocs.set((r ?? []).map(t => ({
          ...t,
          naturalezaTxt: this.naturalezaTxt[t.naturaleza] ?? t.naturaleza,
          etapaTxt: this.etapaTxt[t.etapa] ?? t.etapa,
          condicionTxt: t.condicion ? (this.condicionTxt[t.condicion] ?? t.condicion) : this.condicionTxt.NINGUNA,
          plantillaTxt: t.plantilla_codigo ?? '—',
          vigenciaTxt: t.vigencia_dias ? `${t.vigencia_dias} días` : 'Sin vigencia',
          asignadasTxt: t.empresas_asignadas ? `${t.empresas_asignadas} empresa(s)` : 'Ninguna',
        } as TipoDocumental)));
        this.cargandoTipos.set(false);
      },
      error: e => {
        this.cargandoTipos.set(false);
        this.ui.error('No se pudo cargar el catálogo de tipos documentales', e);
      },
    });
  }

  /** @param inicial lo ya escrito, para reabrir el diálogo sin perderlo si falta la plantilla. */
  nuevoTipoDoc(inicial: any = { condicion: 'NINGUNA' }): void {
    this.ui.abrirDialogo('Nuevo tipo documental', this.camposTipoDoc(true), inicial, v => {
      if (!this.plantillaSiGeneradoDoc(v)) { this.nuevoTipoDoc(v); return; }
      this.svc.crearTipoDocumental(this.limpiarTipoDoc(v, true)).subscribe({
        next: () => this.ui.ok('Tipo documental creado', () => this.cargarTiposDocs()),
        error: e => this.ui.error('No se pudo crear el tipo documental', e),
      });
    });
  }

  /**
   * En la pantalla vieja, además, recargaba el detalle de la empresa abierta (pinta nombre,
   * chips y observación del tipo). Ahora la matriz vive en «Documentos por empresa» y lo
   * vuelve a leer al entrar en ella.
   */
  editarTipoDoc(t: TipoDocumental, valor?: any): void {
    this.ui.abrirDialogo(`Editar «${t.nombre}»`, this.camposTipoDoc(false), valor ?? t, v => {
      if (!this.plantillaSiGeneradoDoc(v)) { this.editarTipoDoc(t, v); return; }
      this.svc.actualizarTipoDocumental(t.id!, this.limpiarTipoDoc(v, false)).subscribe({
        next: () => this.ui.ok('Tipo documental actualizado', () => this.cargarTiposDocs()),
        error: e => this.ui.error('No se pudo actualizar el tipo documental', e),
      });
    });
  }

  /** El backend rechaza (EN_USO) desactivar un tipo que lleva alguna empresa. */
  toggleTipoDoc(t: TipoDocumental): void {
    this.svc.estadoTipoDocumental(t.id!, !t.activo).subscribe({
      next: () => this.ui.ok(t.activo ? 'Tipo documental desactivado' : 'Tipo documental activado',
        () => this.cargarTiposDocs()),
      error: e => {
        this.ui.error('No se pudo cambiar el estado', e);
        // El interruptor ya se movió en pantalla: recargar lo devuelve a la verdad.
        this.cargarTiposDocs();
      },
    });
  }

  private camposTipoDoc(creando: boolean): FieldConfig[] {
    const opciones = <T extends string>(txt: Record<T, string>) =>
      (Object.keys(txt) as T[]).map(k => ({ value: k, label: txt[k] }));
    return [
      ...(creando ? [
        { name: 'codigo', label: 'Código', type: 'text', required: true, maxLength: 60,
          pattern: /^[A-Za-z0-9_]{2,60}$/,
          parse: (x: any) => (typeof x === 'string' ? x.trim().toUpperCase() : x),
          hint: 'MAYÚSCULAS, dígitos y guion bajo. Lo comparten gestión documental y plantillas: no se cambia después.' },
      ] as FieldConfig[] : []),
      { name: 'nombre', label: 'Nombre', type: 'text', required: true, maxLength: 200 },
      { name: 'nombre_listado', label: 'Nombre en el listado', type: 'text', maxLength: 300,
        hint: 'Como aparece en el listado de documentos de la temporal, si es distinto.' },
      { name: 'naturaleza', label: 'Naturaleza', type: 'select', required: true, options: opciones(this.naturalezaTxt) },
      { name: 'plantilla_codigo', label: 'Código de plantilla', type: 'text', maxLength: 80,
        hint: 'Obligatorio si la naturaleza es «Generado».' },
      { name: 'etapa', label: 'Etapa', type: 'select', required: true, options: opciones(this.etapaTxt) },
      { name: 'vigencia_dias', label: 'Vigencia (días)', type: 'number', min: 1,
        hint: creando ? 'Vacío = sin vigencia.'
                      : 'Vacío = sin vigencia. Una vigencia ya guardada no se puede vaciar desde aquí.' },
      { name: 'condicion', label: 'Condición', type: 'select', options: opciones(this.condicionTxt),
        hint: 'Cuándo puede no aplicar a un trabajador concreto.' },
      { name: 'observacion', label: 'Observación', type: 'textarea', maxLength: 500 },
    ];
  }

  private plantillaSiGeneradoDoc(v: any): boolean {
    if (v?.naturaleza !== 'GENERADO') return true;
    if (typeof v.plantilla_codigo === 'string' && v.plantilla_codigo.trim()) return true;
    this.ui.snack('Un documento «Generado» necesita código de plantilla: sin plantilla no hay nada que generar.',
      'Cerrar', 6000);
    return false;
  }

  /**
   * En la edición el backend lee null como «no tocar» y '' como «borrar». El diálogo ya
   * devuelve null en lo que nunca tuvo valor y '' en lo que se vació, así que basta con
   * recortar sin convertir '' en null.
   */
  private limpiarTipoDoc(v: any, creando: boolean): TipoDocumentalRequest {
    const txt = (x: any): string | null => (typeof x === 'string' ? x.trim() : null);
    const vig = v?.vigencia_dias;
    const body: TipoDocumentalRequest = {
      nombre: (v.nombre ?? '').trim(),
      nombre_listado: txt(v.nombre_listado),
      naturaleza: v.naturaleza,
      plantilla_codigo: txt(v.plantilla_codigo),
      etapa: v.etapa,
      condicion: v.condicion || 'NINGUNA',
      vigencia_dias: vig === '' || vig == null || !Number.isFinite(Number(vig)) ? null : Math.trunc(Number(vig)),
      observacion: txt(v.observacion),
    };
    if (creando) body.codigo = (v.codigo ?? '').trim().toUpperCase();
    return body;
  }
}
