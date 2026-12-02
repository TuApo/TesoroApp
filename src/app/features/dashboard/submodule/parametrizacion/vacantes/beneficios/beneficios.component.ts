import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDialogModule } from '@angular/material/dialog';
import { MatTabsModule } from '@angular/material/tabs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

import { SharedModule } from '@/app/shared/shared.module';
import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { FieldConfig } from '@/app/shared/components/dynamic-form-dialog/dynamic-form-dialog.component';
import { AyudanteParametrizacion } from '../../compartido/ayudante-parametrizacion';
import { ColumnDefinition } from '@/app/shared/models/advanced-table-interface';
import {
  ParametrizacionVacantesService, PerfilVacante, SeguroCentro, SeguroFunerario,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';

import { PaginaParametrizacionComponent } from '../../compartido/pagina-parametrizacion.component';

/** Pestañas de esta pantalla, en orden. El slug es el que se usa en `?pestana=`. */
export const PESTANAS_BENEFICIOS = ['seguros', 'producto-finca'] as const;
export type PestanaBeneficios = typeof PESTANAS_BENEFICIOS[number];

/**
 * /dashboard/parametrizacion/vacantes/beneficios
 *
 * Seguros funerarios (con su asignación a centros) y Producto finca (= perfiles de vacante).
 * Extraído de `ParametrizacionVacantesComponent` (pestañas «Seguros funerarios» y «Producto finca»).
 *
 * Desde la Cadena (eslabón 5 «Producto finca») se entra por ruta: `?pestana=producto-finca`.
 * «Seguros de este centro» (`segurosDeCentro`) NO vive aquí: es una acción de la fila del centro
 * en la pantalla de Centros (vacantes/centros).
 */
@Component({
  selector: 'app-param-vac-beneficios',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SharedModule, StandardFilterTable, MatTabsModule, MatDialogModule, MatSnackBarModule,
    MatIconModule, MatButtonModule, MatTooltipModule, MatSlideToggleModule,
    PaginaParametrizacionComponent,
  ],
  templateUrl: './beneficios.component.html',
  styleUrls: ['./beneficios.component.css'],
})
export class BeneficiosComponent implements OnInit {
  private svc = inject(ParametrizacionVacantesService);
  /** Diálogos y avisos comunes de Parametrización (compartido/ayudante-parametrizacion.ts). */
  private ay = new AyudanteParametrizacion();
  private route = inject(ActivatedRoute);

  readonly pageSizeOptions = [10, 25, 50, 100];
  readonly pestanas = PESTANAS_BENEFICIOS;
  tabActivo = signal(0);

  // ── Seguros funerarios ───────────────────────────────────────────────────
  //
  // El seguro existe por sí mismo (nombre + valor) y los centros se le asocian por una
  // relación N:M, así que un centro puede tener VARIOS seguros. No hay valor por defecto:
  // un centro tiene los que diga la relación y ninguno más.

  seguros = signal<SeguroFunerario[]>([]);
  verSegurosInactivos = signal(false);

  readonly colSeguros: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '128px', filterable: false },
    { name: 'nombre', header: 'Seguro', type: 'text', filterable: true, stickyStart: true, width: '26%' },
    { name: 'valorTxt', header: 'Valor', type: 'text', width: '130px' },
    { name: 'periodicidad', header: 'Periodicidad', type: 'text', filterable: true, width: '130px' },
    { name: 'descuentoTxt', header: 'Descuento', type: 'text', width: '160px' },
    { name: 'centrosTxt', header: 'Centros asignados', type: 'text', width: '170px' },
    { name: 'descripcion', header: 'Descripción', type: 'text' },
    { name: 'activo', header: 'Activo', type: 'status',
      statusConfig: { false: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  colSegurosVisibles = computed<ColumnDefinition[]>(() =>
    this.verSegurosInactivos()
      ? this.colSeguros
      : this.colSeguros.filter(c => c.name !== 'activo'));

  segurosInactivos = computed(() => this.seguros().filter(s => !s.activo).length);

  // ── Producto finca (perfiles de vacante) ─────────────────────────────────

  perfilesVacante = signal<PerfilVacante[]>([]);
  verPerfilesVacanteInactivos = signal(false);

  readonly colPerfilesVacante: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '128px', filterable: false },
    { name: 'nombre', header: 'Producto', type: 'text', filterable: true, stickyStart: true, width: '28%' },
    { name: 'descripcion', header: 'Descripción', type: 'text', filterable: true },
    { name: 'orden', header: 'Orden', type: 'text', width: '90px' },
    { name: 'activo', header: 'Activo', type: 'status',
      statusConfig: { false: { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  colPerfilesVacanteVisibles = computed<ColumnDefinition[]>(() =>
    this.verPerfilesVacanteInactivos()
      ? this.colPerfilesVacante
      : this.colPerfilesVacante.filter(c => c.name !== 'activo'));

  perfilesVacanteInactivos = computed(() => this.perfilesVacante().filter(p => !p.activo).length);

  // ── Arranque ──────────────────────────────────────────────────────────────

  ngOnInit(): void {
    const pestana = this.route.snapshot.queryParamMap.get('pestana') as PestanaBeneficios | null;
    const idx = pestana ? this.pestanas.indexOf(pestana) : -1;
    if (idx >= 0) this.tabActivo.set(idx);
    this.cargarTodo();
  }

  cargarTodo(): void {
    this.cargarSeguros();
    this.cargarPerfilesVacante();
  }

  cambiarTab(indice: number): void {
    this.tabActivo.set(indice);
  }

  // ── Seguros funerarios ───────────────────────────────────────────────────

  cargarSeguros(): void {
    // Sin `activo`: esta pantalla administra, así que también ve los retirados.
    this.svc.listarSeguros().subscribe({
      next: r => this.seguros.set((r ?? []).map(s => ({
        ...s,
        // Columnas derivadas: la tabla compartida pinta propiedades planas.
        valorTxt: this.pesos(s.valor),
        descuentoTxt: s.descuento_nomina ? 'Por nómina' : 'Lo asume la empresa',
        // Un seguro sin centros no se le cobra a nadie: hay que verlo de un vistazo.
        centrosTxt: s.centros_asignados
          ? `${s.centros_asignados} centro(s)`
          : 'Ninguno todavía',
      } as SeguroFunerario))),
      error: e => this.ay.error('No se pudieron cargar los seguros funerarios', e),
    });
  }

  alternarSegurosInactivos(ver: boolean): void {
    this.verSegurosInactivos.set(ver);
  }

  nuevoSeguro(): void {
    this.ay.abrirDialogo('Nuevo seguro funerario', this.camposSeguro(),
      { periodicidad: 'QUINCENAL', descuento_nomina: true }, v =>
        this.svc.crearSeguro(v).subscribe({
          next: () => this.ay.ok('Seguro creado. Ahora asígnale centros.', () => this.cargarSeguros()),
          error: e => this.ay.error('No se pudo crear el seguro', e),
        }));
  }

  editarSeguro(s: SeguroFunerario): void {
    this.ay.abrirDialogo(`Editar «${s.nombre}»`, this.camposSeguro(s), s, v =>
      this.svc.actualizarSeguro(s.id!, v).subscribe({
        next: () => this.ay.ok('Seguro actualizado', () => this.cargarSeguros()),
        error: e => this.ay.error('No se pudo actualizar el seguro', e),
      }));
  }

  toggleSeguro(s: SeguroFunerario): void {
    this.svc.estadoSeguro(s.id!, !s.activo).subscribe({
      next: () => this.ay.ok(s.activo ? 'Seguro retirado' : 'Seguro activado',
                          () => this.cargarSeguros()),
      error: e => this.ay.error('No se pudo cambiar el estado', e),
    });
  }

  /**
   * Asigna el seguro a varios centros de una vez. Existe porque el quincenal está en 186
   * centros: hacerlo centro a centro no es trabajo que se le pueda pedir a nadie.
   */
  centrosDeSeguro(s: SeguroFunerario): void {
    this.svc.centrosDeSeguro(s.id!).subscribe({
      next: (centros: SeguroCentro[]) => {
        const campos: FieldConfig[] = [
          { name: 'centro_costo_ids', label: 'Centros con este seguro', type: 'select', multiple: true,
            options: centros.map(c => ({
              value: c.centro_costo_id,
              label: `${c.centro_nombre ?? c.centro_codigo} · ${c.empresa_nombre ?? ''}`.trim(),
            })),
            hint: 'Solo centros habilitados para vacantes. Quitar uno da de baja la relación, '
                + 'no la borra: explica un descuento ya aplicado.' },
        ];
        const actuales = centros.filter(c => c.asignada).map(c => c.centro_costo_id);
        this.ay.abrirDialogo(`Centros de «${s.nombre}»`, campos, { centro_costo_ids: actuales }, v =>
          this.svc.fijarCentrosDeSeguro(s.id!, v.centro_costo_ids ?? []).subscribe({
            next: () => this.ay.ok('Centros actualizados', () => this.cargarSeguros()),
            error: e => this.ay.error('No se pudieron guardar los centros', e),
          }));
      },
      error: e => this.ay.error('No se pudieron cargar los centros del seguro', e),
    });
  }

  private camposSeguro(actual?: SeguroFunerario): FieldConfig[] {
    const asignados = actual?.centros_asignados ?? 0;
    return [
      { name: 'nombre', label: 'Nombre del seguro', type: 'text', required: true, maxLength: 160,
        hint: 'Es la clave: dos seguros no pueden llamarse igual.' },
      { name: 'valor', label: 'Valor', type: 'number', required: true, min: 0, prefix: '$',
        hint: asignados
          ? `Cambiarlo lo cambia en los ${asignados} centros que tienen este seguro.`
          : 'El mismo valor para todos los centros que se le asignen. Si un grupo necesita '
            + 'otro precio, créale otro seguro.' },
      { name: 'periodicidad', label: 'Periodicidad', type: 'select', required: true,
        options: [{ value: 'QUINCENAL', label: 'Quincenal' }, { value: 'MENSUAL', label: 'Mensual' }] },
      { name: 'descuento_nomina', label: 'Se descuenta por nómina', type: 'checkbox' },
      { name: 'descripcion', label: 'Descripción', type: 'text', maxLength: 400 },
    ];
  }

  // ── Producto finca (perfiles de vacante) ─────────────────────────────────

  cargarPerfilesVacante(): void {
    // Sin `activo` viene el catálogo entero: esta pantalla administra, así que
    // también tiene que ver los que están fuera del desplegable.
    this.svc.listarPerfilesVacante().subscribe({
      next: r => this.perfilesVacante.set(r ?? []),
      error: e => this.ay.error('No se pudieron cargar los perfiles de vacante', e),
    });
  }

  alternarPerfilesVacanteInactivos(ver: boolean): void {
    this.verPerfilesVacanteInactivos.set(ver);
  }

  nuevoPerfilVacante(): void {
    this.ay.abrirDialogo('Nuevo producto finca', this.camposPerfilVacante(), {}, v =>
      this.svc.crearPerfilVacante(v).subscribe({
        next: () => this.ay.ok('Producto finca creado', () => this.cargarPerfilesVacante()),
        error: e => this.ay.error('No se pudo crear el producto finca', e),
      }));
  }

  editarPerfilVacante(p: PerfilVacante): void {
    this.ay.abrirDialogo(`Editar «${p.nombre}»`, this.camposPerfilVacante(), p, v =>
      this.svc.actualizarPerfilVacante(p.id!, v).subscribe({
        next: () => this.ay.ok('Producto finca actualizado', () => this.cargarPerfilesVacante()),
        error: e => this.ay.error('No se pudo actualizar el producto finca', e),
      }));
  }

  togglePerfilVacante(p: PerfilVacante): void {
    this.svc.estadoPerfilVacante(p.id!, !p.activo).subscribe({
      next: () => this.ay.ok(p.activo ? 'Perfil retirado del desplegable' : 'Perfil activado',
                          () => this.cargarPerfilesVacante()),
      error: e => this.ay.error('No se pudo cambiar el estado', e),
    });
  }

  private camposPerfilVacante(): FieldConfig[] {
    return [
      { name: 'nombre', label: 'Producto', type: 'text', required: true, maxLength: 120,
        hint: 'Tal cual debe salir en el desplegable de la vacante. Ej: Rosa, Clavel, Pompon.' },
      { name: 'descripcion', label: 'Descripción', type: 'text', maxLength: 300 },
      { name: 'orden', label: 'Orden', type: 'number',
        hint: 'Posición en el desplegable. Se numeran de 10 en 10 para poder intercalar.' },
    ];
  }

  /** Formato de pesos para las columnas derivadas. */
  private pesos(v: number | null | undefined): string {
    if (v == null) return 'Sin valor';
    return '$' + Number(v).toLocaleString('es-CO', { maximumFractionDigits: 0 });
  }
}
