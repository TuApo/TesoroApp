import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { catchError, forkJoin, of } from 'rxjs';

import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { ColumnDefinition } from '@/app/shared/models/advanced-table-interface';
import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import { VetadosService } from '../../service/vetados/vetados.service';
import { NoAplicaBloqueoComponent } from '../no-aplica-bloqueo/no-aplica-bloqueo.component';
import {
  FilaVacante, SIN_FECHA_RETIRO, SIN_MOTIVO_RETIRO, VacanteDeProceso, VetoApi,
  filasContratos, filasVacantes, vetosQueBloquean, vetosVista,
} from './historial-laboral.reglas';
import { HistorialLaboralService } from './historial-laboral.service';

export interface HistorialLaboralData {
  /** Cédula de la persona. */
  documento: string;
  nombre?: string | null;
  /** Borra un proceso (la fila de /procesos/by-document-min). Sin esto no hay botón de borrar. */
  onEliminar?: (row: any) => Promise<boolean>;
}

/** Abre el historial; al cerrar devuelve `true` si se borró algún proceso. */
export function abrirHistorialLaboral(dialog: MatDialog, data: HistorialLaboralData) {
  return dialog.open<HistorialLaboralDialogComponent, HistorialLaboralData, boolean>(HistorialLaboralDialogComponent, {
    data,
    width: '1320px',
    maxWidth: '96vw',
    height: '92vh',
    maxHeight: '95vh',
    autoFocus: false,
    restoreFocus: true,
    panelClass: 'table-dialog',
  });
}

const VERDE = { color: '#fff', background: '#2E7D32' };
const ROJO = { color: '#fff', background: '#C62828' };
const NARANJA = { color: '#fff', background: '#EF6C00' };
const AMBAR = { color: '#000', background: '#FFD54F' };
const AZUL = { color: '#fff', background: '#1565C0' };
const GRIS = { color: '#fff', background: '#78909C' };
const TEAL = { color: '#fff', background: '#00897B' };

const RESULTADO_ETAPA = { 'PASÓ': VERDE, 'NO PASÓ': ROJO, 'NO SE PRESENTÓ': NARANJA, 'PENDIENTE': AZUL };

/**
 * Historial laboral (28-nov-2026): lo que hay que mirar ANTES de atender a la persona.
 *
 * - Arriba, los bloqueos: el NO APLICA vigente (con su solicitud a Gestión Humana) y los reportes del
 *   «Reporte 901» (vetados). Los reportes por un dato de salud o personal quedan reservados.
 * - Vacantes: una fila por proceso, con la vacante a la que aspiró, el concepto (APLICA / NO APLICA /
 *   EN ESPERA) con su motivo y hasta dónde llegó.
 * - Contratos: una fila por contrato que existió, con su retiro y motivo.
 *
 * Reemplaza la tabla única de antes, que escondía el NO APLICA cuando el proceso tenía un contrato.
 */
@Component({
  selector: 'app-historial-laboral-dialog',
  standalone: true,
  imports: [
    DatePipe, MatDialogModule, MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatTabsModule,
    MatTooltipModule, StandardFilterTable, NoAplicaBloqueoComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './historial-laboral.dialog.html',
  styleUrl: './historial-laboral.dialog.css',
})
export class HistorialLaboralDialogComponent {
  readonly data = inject<HistorialLaboralData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<HistorialLaboralDialogComponent, boolean>>(MatDialogRef);
  private readonly procesosApi = inject(RegistroProcesoContratacion);
  private readonly historialApi = inject(HistorialLaboralService);
  private readonly vetadosApi = inject(VetadosService);
  private readonly destroyRef = inject(DestroyRef);

  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  /** Filas de /procesos/by-document-min, del más reciente al más antiguo. */
  readonly procesos = signal<any[]>([]);
  readonly vacantes = signal<VacanteDeProceso[] | null>(null);
  readonly vacantesSinDatos = signal(false);
  private readonly vetosApi = signal<VetoApi[]>([]);
  readonly vetosError = signal<string | null>(null);
  readonly borrando = signal<number | null>(null);
  private huboBorrados = false;

  readonly vetos = computed(() => vetosVista(this.vetosApi()));
  readonly vetosBloqueo = computed(() => vetosQueBloquean(this.vetos()));
  readonly vetosReservados = computed(() => this.vetos().length - this.vetosBloqueo().length);
  readonly filasVac = computed(() => filasVacantes(this.procesos(), this.vacantes(), this.vetos()));
  readonly filasCon = computed(() => filasContratos(this.procesos(), this.vetos()));
  readonly noAplicaEnVacantes = computed(() => this.filasVac().filter(f => f.concepto === 'NO APLICA').length);
  readonly contratosSinRetiro = computed(() =>
    this.filasCon().filter(f => f.retiro_vista === SIN_FECHA_RETIRO || f.motivo_retiro === SIN_MOTIVO_RETIRO).length);

  readonly columnasVacantes: ColumnDefinition[] = [
    { name: 'fecha_entrevista', header: 'Entrevista', type: 'date', width: '100px' },
    { name: 'oficina', header: 'Oficina', type: 'text', width: '100px' },
    { name: 'empresa', header: 'Empresa', type: 'text', width: '150px' },
    { name: 'finca', header: 'Finca', type: 'text', width: '130px' },
    { name: 'cargo', header: 'Cargo', type: 'text', width: '150px' },
    {
      name: 'concepto', header: 'Concepto', type: 'status', width: '110px',
      statusConfig: { 'APLICA': VERDE, 'NO APLICA': ROJO, 'RECHAZADO': ROJO, 'EN ESPERA': AMBAR },
    },
    { name: 'motivo_concepto', header: 'Motivo del concepto', type: 'text', width: '200px' },
    { name: 'evaluador', header: 'Evaluó', type: 'text', width: '140px' },
    {
      name: 'resultado', header: 'Cómo terminó', type: 'status', width: '150px',
      statusConfig: {
        'CONTRATADO': VERDE, 'CONTRATO TERMINADO': GRIS, 'NO APLICA': ROJO, 'NO PASÓ EXAMEN': ROJO,
        'NO PASÓ PRUEBA': ROJO, 'NO SE PRESENTÓ': NARANJA, 'PASÓ PRUEBA': VERDE, 'PRUEBA TÉCNICA': AZUL,
        'ESPERA VACANTE': AMBAR, 'EN PROGRESO': TEAL,
      },
    },
    { name: 'prueba', header: 'Prueba técnica', type: 'status', width: '120px', statusConfig: RESULTADO_ETAPA },
    { name: 'fecha_prueba', header: 'Fecha prueba', type: 'date', dateFormat: 'dd/MM/yyyy', width: '105px' },
    { name: 'motivo_prueba', header: 'Motivo prueba', type: 'text', width: '160px' },
    { name: 'examen', header: 'Examen médico', type: 'status', width: '120px', statusConfig: RESULTADO_ETAPA },
    { name: 'motivo_examen', header: 'Motivo examen', type: 'text', width: '160px' },
    { name: 'veto', header: 'Veto en la finca', type: 'status', width: '110px', statusConfig: { 'VETO': ROJO } },
    { name: 'veto_detalle', header: 'Detalle del veto', type: 'text', width: '200px' },
  ];

  readonly columnasContratos: ColumnDefinition[] = [
    { name: 'estado', header: 'Estado', type: 'status', width: '105px', statusConfig: { 'VIGENTE': VERDE, 'TERMINADO': GRIS } },
    { name: 'codigo_contrato', header: 'Código contrato', type: 'text', width: '125px' },
    { name: 'temporal', header: 'Temporal', type: 'text', width: '90px' },
    { name: 'empresa', header: 'Empresa usuaria', type: 'text', width: '150px' },
    { name: 'finca', header: 'Finca', type: 'text', width: '130px' },
    { name: 'centro_costo', header: 'Centro de costo', type: 'text', width: '140px' },
    { name: 'labor', header: 'Labor / obra', type: 'text', width: '170px' },
    { name: 'cargo', header: 'Cargo', type: 'text', width: '140px' },
    { name: 'ingreso', header: 'Ingreso', type: 'date', width: '100px' },
    { name: 'retiro_vista', header: 'Retiro', type: 'text', width: '130px' },
    { name: 'motivo_retiro', header: 'Motivo de retiro', type: 'text', width: '200px' },
    { name: 'no_aplica', header: 'NO APLICA del proceso', type: 'text', width: '170px' },
    { name: 'contratado_por', header: 'Contratado por', type: 'text', width: '150px' },
    { name: 'veto', header: 'Veto en la finca', type: 'status', width: '110px', statusConfig: { 'VETO': ROJO } },
    { name: 'veto_detalle', header: 'Detalle del veto', type: 'text', width: '200px' },
  ];

  readonly columnasVacantesConAcciones: ColumnDefinition[] = this.data.onEliminar
    ? [...this.columnasVacantes,
       { name: 'actions', header: '', type: 'custom', width: '64px', sortable: false, stickyEnd: true }]
    : this.columnasVacantes;

  constructor() {
    this.cargar();
  }

  cargar(): void {
    const doc = String(this.data.documento ?? '').trim();
    this.cargando.set(true);
    this.error.set(null);
    this.vetosError.set(null);
    this.vacantesSinDatos.set(false);
    forkJoin({
      procesos: this.procesosApi.listProcesosMiniByDocumento(doc),
      // Sin los datos de la vacante el historial sigue: empresa y finca salen del contrato.
      vacantes: this.historialApi.vacantes(doc).pipe(catchError(err => {
        console.warn('[historial-laboral] vacantes', err?.status, err?.error);
        this.vacantesSinDatos.set(true);
        return of(null);
      })),
      // Que falle el Reporte 901 no puede leerse como «sin vetos»: se avisa.
      vetos: this.vetadosApi.listarReportesVetadosPorCedula(doc).pipe(catchError(err => {
        this.vetosError.set(err?.codigo === 'LISTA_VETADOS_NO_DISPONIBLE'
          ? 'Sin conexión y sin la lista de vetados en este equipo: no se puede saber si tiene reportes.'
          : 'No se pudo consultar el Reporte 901 (vetados). Vuelva a abrir el historial antes de seguir.');
        return of([]);
      })),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ procesos, vacantes, vetos }) => {
        this.procesos.set(Array.isArray(procesos) ? procesos : []);
        this.vacantes.set(vacantes);
        this.vetosApi.set(Array.isArray(vetos) ? vetos : []);
        this.cargando.set(false);
      },
      error: err => {
        console.error('[historial-laboral] procesos', err);
        this.error.set('No fue posible cargar el historial laboral.');
        this.cargando.set(false);
      },
    });
  }

  async eliminar(fila: FilaVacante): Promise<void> {
    if (!this.data.onEliminar || this.borrando() != null) return;
    this.borrando.set(fila.id);
    try {
      if (await this.data.onEliminar(fila._raw)) {
        this.huboBorrados = true;
        this.procesos.set(this.procesos().filter(r => r !== fila._raw));
      }
    } finally {
      this.borrando.set(null);
    }
  }

  cerrar(): void {
    this.ref.close(this.huboBorrados);
  }
}
