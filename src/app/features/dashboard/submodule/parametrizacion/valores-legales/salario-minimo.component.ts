import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';

import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { FieldConfig } from '@/app/shared/components/dynamic-form-dialog/dynamic-form-dialog.component';
import { AyudanteParametrizacion } from '../compartido/ayudante-parametrizacion';
import { ColumnDefinition } from '@/app/shared/models/advanced-table-interface';
import {
  ParametrizacionVacantesService,
  SalarioMinimoAnio,
} from '../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { PaginaParametrizacionComponent } from '../compartido/pagina-parametrizacion.component';

/** Fila de la tabla: el año tal como viene más sus valores ya formateados en pesos. */
export type FilaSalarioMinimo = SalarioMinimoAnio & { salarioTxt: string; auxilioTxt: string };

/**
 * /dashboard/parametrizacion/valores-legales/salario-minimo
 *
 * Extraído de la pestaña «Salario mínimo» de ParametrizacionVacantesComponent
 * (users/pages/parametrizacion-vacantes), con los mismos textos, validaciones y llamadas:
 *   GET …/salario-minimo         → ParametrizacionVacantesService.listarSalarioMinimo()
 *   PUT …/salario-minimo/{anio}  → ParametrizacionVacantesService.guardarSalarioMinimo()
 *
 * Todas las empresas pagan el mínimo. Los documentos de contratación imprimen el del
 * año en que se creó el contrato; un año sin fila usa el último anterior configurado.
 */
@Component({
  selector: 'app-param-salario-minimo',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PaginaParametrizacionComponent, StandardFilterTable, MatTabsModule, MatDialogModule,
    MatSnackBarModule, MatIconModule, MatButtonModule, MatTooltipModule,
  ],
  template: `
    <app-pagina-parametrizacion
      titulo="Salario mínimo y auxilio"
      descripcion="Salario mínimo y auxilio de transporte por año, tal como los imprimen los documentos de contratación."
      icono="request_quote">
      <button acciones mat-icon-button class="btn-recargar" (click)="cargarSalarioMinimo()" matTooltip="Recargar">
        <mat-icon>refresh</mat-icon>
      </button>

      <mat-tab-group mat-stretch-tabs="false">
        <mat-tab label="Salario mínimo y auxilio">
          <div class="tab-body">
            <div class="tab-actions">
              <span class="tab-hint">
                Todas las empresas pagan el <strong>mínimo</strong>. Los documentos de contratación
                imprimen el del <strong>año en que se creó el contrato</strong>: un contrato de 2025
                reimpreso hoy sigue diciendo el de 2025. Un año sin fila usa el último anterior.
              </span>
              <span class="grow"></span>
              <button mat-flat-button class="btn-managerial btn-nuevo-anio" (click)="nuevoSalarioMinimo()">
                <mat-icon>add</mat-icon><span>Nuevo año</span>
              </button>
            </div>

            <app-standard-filter-table
              [data]="salariosMinimos()" [columnDefinitions]="colSalarioMinimo"
              [pageSizeOptions]="pageSizeOptions" tableTitle="Salario mínimo por año"
              storageKey="param-vacantes-salario-minimo">
              <ng-template #actionsTemplate let-row>
                <div class="row-actions">
                  <button mat-icon-button (click)="editarSalarioMinimo(row)" matTooltip="Editar">
                    <mat-icon>edit</mat-icon>
                  </button>
                </div>
              </ng-template>
            </app-standard-filter-table>
          </div>
        </mat-tab>
      </mat-tab-group>
    </app-pagina-parametrizacion>
  `,
  styles: [`
    :host { display: block; }
    .grow { flex: 1 1 auto; }
    .tab-body { padding: 16px 4px 4px; }
    .tab-actions {
      display: flex;
      align-items: center;
      gap: 16px;
      flex-wrap: wrap;
      margin-bottom: 12px;
    }
    .tab-hint {
      flex: 1 1 320px;
      font-size: 12.5px;
      opacity: .75;
      line-height: 1.45;
      max-width: 80ch;
    }
    /* Las acciones van siempre visibles: en táctil no hay hover donde revelarlas. */
    .row-actions { display: flex; align-items: center; gap: 2px; }

    @media (max-width: 600px) {
      .tab-body { padding: 12px 0 0; }
      .tab-actions { gap: 10px; }
      .tab-actions .btn-nuevo-anio { width: 100%; }
    }
  `],
})
export class SalarioMinimoComponent implements OnInit {
  private svc = inject(ParametrizacionVacantesService);
  /** Diálogos y avisos comunes de Parametrización (compartido/ayudante-parametrizacion.ts). */
  private ay = new AyudanteParametrizacion();

  readonly pageSizeOptions = [10, 25, 50, 100];

  readonly salariosMinimos = signal<FilaSalarioMinimo[]>([]);

  readonly colSalarioMinimo: ColumnDefinition[] = [
    { name: 'actions', header: 'Acciones', type: 'custom', stickyStart: true, width: '96px', filterable: false },
    { name: 'anio', header: 'Año', type: 'text', filterable: true, width: '90px' },
    { name: 'salarioTxt', header: 'Salario mínimo', type: 'text', width: '160px' },
    { name: 'auxilioTxt', header: 'Auxilio de transporte', type: 'text', width: '180px' },
    { name: 'observacion', header: 'Observación', type: 'text' },
  ];

  ngOnInit(): void {
    this.cargarSalarioMinimo();
  }

  cargarSalarioMinimo(): void {
    this.svc.listarSalarioMinimo().subscribe({
      next: r => this.salariosMinimos.set((r ?? []).map(v => ({
        ...v,
        salarioTxt: this.pesos(v.salario_minimo),
        auxilioTxt: this.pesos(v.auxilio_transporte),
      }))),
      error: e => this.ay.error('No se pudo cargar el salario mínimo por año', e),
    });
  }

  nuevoSalarioMinimo(): void {
    const ultimo = this.salariosMinimos()[0];
    const anio = Math.max(new Date().getFullYear(), (ultimo?.anio ?? 0) + 1);
    this.ay.abrirDialogo('Nuevo año', this.camposSalarioMinimo(true), { anio }, v =>
      this.guardarSalarioMinimo(Number(v.anio), v, 'Año agregado'));
  }

  editarSalarioMinimo(v: SalarioMinimoAnio): void {
    this.ay.abrirDialogo(`Salario mínimo ${v.anio}`, this.camposSalarioMinimo(false), v, r =>
      this.guardarSalarioMinimo(v.anio, r, 'Año actualizado'));
  }

  private guardarSalarioMinimo(anio: number, v: any, msg: string): void {
    this.svc.guardarSalarioMinimo(anio, {
      salario_minimo: Number(v.salario_minimo),
      auxilio_transporte: Number(v.auxilio_transporte),
      observacion: v.observacion ?? null,
    }).subscribe({
      next: () => this.ay.ok(msg, () => this.cargarSalarioMinimo()),
      error: e => this.ay.error('No se pudo guardar el salario mínimo', e),
    });
  }

  private camposSalarioMinimo(nuevo: boolean): FieldConfig[] {
    return [
      { name: 'anio', label: 'Año', type: 'number', required: true, min: 2000, max: 2100, disabled: !nuevo,
        hint: 'Año de creación del contrato al que aplica.' },
      { name: 'salario_minimo', label: 'Salario mínimo', type: 'number', required: true, min: 1, prefix: '$',
        hint: 'Es el salario que imprimen los documentos de los contratos creados ese año.' },
      { name: 'auxilio_transporte', label: 'Auxilio de transporte', type: 'number', required: true, min: 0, prefix: '$' },
      { name: 'observacion', label: 'Observación', type: 'text', maxLength: 200 },
    ];
  }

  /** Formato de pesos para las columnas derivadas. */
  private pesos(v: number | null | undefined): string {
    if (v == null) return 'Sin valor';
    return '$' + Number(v).toLocaleString('es-CO', { maximumFractionDigits: 0 });
  }
}
