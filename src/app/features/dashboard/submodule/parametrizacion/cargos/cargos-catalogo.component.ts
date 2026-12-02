import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDialogModule } from '@angular/material/dialog';
import { MatTabChangeEvent, MatTabsModule } from '@angular/material/tabs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { ActivatedRoute } from '@angular/router';

import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { FieldConfig } from '@/app/shared/components/dynamic-form-dialog/dynamic-form-dialog.component';
import { AyudanteParametrizacion } from '../compartido/ayudante-parametrizacion';
import { ColumnDefinition } from '@/app/shared/models/advanced-table-interface';
import { ManagePositionsComponent } from '../../positions/pages/manage-positions/manage-positions.component';
import {
  CargoVacante,
  ParametrizacionVacantesService,
} from '../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { PaginaParametrizacionComponent } from '../compartido/pagina-parametrizacion.component';

/**
 * /dashboard/parametrizacion/cargos/catalogo (dueño F-CAR).
 *
 * Dos pestañas:
 *  0. «Maestro de cargos»: EMBEBE `ManagePositionsComponent` (/dashboard/positions/manage-positions)
 *     tal cual: alta, edición de ARL, importar/exportar Excel. No se reescribe.
 *  1. «Habilitados para vacantes / % ARL»: la pestaña «Cargos» de la pantalla vieja
 *     (users/pages/parametrizacion-vacantes), extraída sin perder función: listar el alcance,
 *     ver todo el maestro, crear, editar (nombre + % ARL) y habilitar/excluir de vacantes.
 *
 * Diferencia con la pantalla vieja (a propósito): allí cada alta/baja refrescaba también el
 * resumen de la cadena (`cargarResumen()`), que ahora vive en su propia pantalla
 * (vacantes/resumen) y se recarga al entrar en ella.
 */
@Component({
  selector: 'app-param-cargos-catalogo',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PaginaParametrizacionComponent, ManagePositionsComponent, StandardFilterTable,
    MatTabsModule, MatDialogModule, MatSnackBarModule, MatIconModule, MatButtonModule,
    MatTooltipModule, MatSlideToggleModule,
  ],
  templateUrl: './cargos-catalogo.component.html',
  styleUrls: ['./cargos-catalogo.component.css'],
})
export class CargosCatalogoComponent implements OnInit {
  private svc = inject(ParametrizacionVacantesService);
  /** Diálogos y avisos comunes de Parametrización (compartido/ayudante-parametrizacion.ts). */
  private ay = new AyudanteParametrizacion();
  private route = inject(ActivatedRoute);

  /**
   * Pestaña por URL (`?pestana=maestro|habilitados`), convención común del módulo: la Cadena
   * de vacantes/resumen enlaza el eslabón 4 a `cargos/catalogo?pestana=habilitados`.
   */
  static readonly PESTANAS = ['maestro', 'habilitados'] as const;
  tabActivo = signal(0);

  /** Índice de la pestaña «Habilitados para vacantes / % ARL». */
  readonly TAB_HABILITADOS = 1;

  readonly pageSizeOptions = [10, 25, 50, 100];

  /** Catálogo de cargos del alcance (74). Independiente de centros y áreas. */
  cargos = signal<CargoVacante[]>([]);
  verCargosNoHabilitados = signal(false);

  /** Cuántos del alcance siguen sin porcentaje de ARL. */
  cargosSinArl = computed(() =>
    this.cargos().filter(c => c.habilitado_vacantes && !c.porcentaje_arl).length);

  readonly colCargos: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '128px', filterable: false },
    { name: 'nombre', header: 'Cargo', type: 'text', filterable: true, stickyStart: true, width: '55%' },
    { name: 'arlTxt', header: '% ARL', type: 'status',
      // 0 % se resalta: la ARL se copia al contrato como snapshot, así que un cargo con 0
      // arrastra ese valor a nómina. Es un pendiente, no un dato válido.
      statusConfig: { 'Sin ARL': { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
    { name: 'estadoTxt', header: 'En vacantes', type: 'status',
      statusConfig: { 'No habilitado': { color: 'var(--warn-fg)', background: 'var(--warn-bg)' } } },
  ];

  ngOnInit(): void {
    const clave = this.route.snapshot.queryParamMap.get('pestana');
    const i = (CargosCatalogoComponent.PESTANAS as readonly string[]).indexOf(clave ?? '');
    if (i >= 0) this.tabActivo.set(i);
    this.cargarCargos();
  }

  /**
   * El maestro (pestaña 0) se recarga solo: Material destruye y vuelve a crear el contenido
   * de la pestaña al activarla. El alcance vive aquí, así que se refresca al volver a él para
   * que un alta o cambio de ARL hecho en el maestro se vea sin recargar la página.
   */
  alCambiarTab(ev: MatTabChangeEvent): void {
    this.tabActivo.set(ev.index);
    if (ev.index === this.TAB_HABILITADOS) this.cargarCargos();
  }

  // ── Cargos del alcance (catálogo, eslabón 4) ──────────────────────────────

  /**
   * Catálogo de los 74. NO depende de centro_costo_area ni de
   * centro_costo_configuracion: son el nivel siguiente y pueden estar en 0.
   */
  cargarCargos(): void {
    this.svc.cargosHabilitados(this.verCargosNoHabilitados()).subscribe({
      next: r => this.cargos.set((r ?? []).map(c => ({
        ...c,
        arlTxt: c.porcentaje_arl ? `${c.porcentaje_arl} %` : 'Sin ARL',
        estadoTxt: c.habilitado_vacantes ? 'Habilitado' : 'No habilitado',
      } as CargoVacante))),
      error: e => this.ay.error('No se pudieron cargar los cargos', e),
    });
  }

  alternarCargosNoHabilitados(ver: boolean): void {
    this.verCargosNoHabilitados.set(ver);
    this.cargarCargos();
  }

  nuevoCargo(): void {
    this.ay.abrirDialogo('Nuevo cargo', this.camposCargo(), { porcentaje_arl: 2.436 }, v =>
      this.svc.crearCargo(v).subscribe({
        next: () => this.ay.ok('Cargo creado y habilitado para vacantes', () => this.cargarCargos()),
        error: e => this.ay.error('No se pudo crear el cargo', e),
      }));
  }

  editarCargo(c: CargoVacante): void {
    this.ay.abrirDialogo(`Editar ${c.nombre}`, this.camposCargo(), c, v =>
      this.svc.actualizarCargo(c.id, v).subscribe({
        next: () => this.ay.ok('Cargo actualizado', () => this.cargarCargos()),
        error: e => this.ay.error('No se pudo actualizar el cargo', e),
      }));
  }

  private camposCargo(): FieldConfig[] {
    return [
      { name: 'nombre', label: 'Nombre del cargo', type: 'text', required: true, maxLength: 150,
        hint: 'Se guarda en MAYÚSCULAS, como los otros 206 del maestro. Renombrar conserva '
            + 'el cargo: no se rompe lo que ya apunta a él.' },
      // Las tasas reales del maestro son 2,436 y 4,35: tres decimales, no enteros.
      { name: 'porcentaje_arl', label: '% ARL', type: 'number', min: 0, max: 100, step: 0.001,
        inputMode: 'decimal', suffix: '%',
        hint: 'Se copia al contrato como snapshot y llega hasta nómina. Déjalo en 0 solo si '
            + 'negocio aún no lo ha dictado.' },
    ];
  }

  toggleCargo(c: CargoVacante): void {
    this.svc.estadoCargo(c.id, !c.habilitado_vacantes).subscribe({
      next: () => this.ay.ok(c.habilitado_vacantes ? 'Cargo excluido de vacantes' : 'Cargo habilitado',
        () => this.cargarCargos()),
      error: e => this.ay.error('No se pudo cambiar el estado', e),
    });
  }
}
