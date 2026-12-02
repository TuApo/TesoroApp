import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';

import { SharedModule } from '@/app/shared/shared.module';
import { StandardFilterTable } from '@/app/shared/components/standard-filter-table/standard-filter-table';
import { GestionParametrizacionComponent } from '../../users/pages/gestion-parametrizacion/gestion-parametrizacion.component';
import {
  GestionParametrizacionService,
  MetaTabla,
} from '../../users/services/gestion-parametrizacion/gestion-parametrizacion.service';
import { TemaCatalogoId, temaDeCodigo } from './temas-catalogos';

/**
 * Envoltorio de GestionParametrizacionComponent (users/pages/gestion-parametrizacion) que
 * muestra SOLO las metatablas de un tema.
 *
 * El componente original no admite filtrar por códigos y no se modifica (CONTRATO §3): esta
 * clase lo EXTIENDE y reutiliza su MISMA plantilla y su MISMO CSS, así que conserva todo:
 * botones «Descargar Backup Completo (Excel)», «Descargar Backup Crudo (ZIP)», «Nueva Tabla»,
 * clic de fila para editar, «Configurar campos» / «Gestionar valores» (MetaConfigDialogComponent),
 * columnas, validación del código y mensajes. Solo se sustituye `cargarTablas()` para filtrar:
 * misma llamada (`listMetaTablas()`), mismo mensaje de error.
 *
 * `tema = null` → todas las metatablas (comportamiento original).
 */
@Component({
  selector: 'app-param-metatablas-tema',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SharedModule,
    StandardFilterTable,
    MatSnackBarModule,
    MatDialogModule,
    MatIconModule,
    MatButtonModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
  ],
  templateUrl: '../../users/pages/gestion-parametrizacion/gestion-parametrizacion.component.html',
  styleUrls: ['../../users/pages/gestion-parametrizacion/gestion-parametrizacion.component.css'],
  // Dentro de una pestaña la tarjeta original sobra (ya hay marco) y su alto fijo de pantalla
  // completa no aplica: se aplana y se deja crecer con el contenido.
  styles: [`
    :host(.mt-tema) { height: auto; overflow: visible; }
    :host .premium-card {
      border: 0 !important;
      border-radius: 0 !important;
      box-shadow: none !important;
      background: transparent !important;
      overflow: visible !important;
    }
  `],
  host: { class: 'mt-tema' },
})
export class MetatablasPorTemaComponent extends GestionParametrizacionComponent {
  // Nombres distintos a los privados del padre (svc/snack): TS no deja redeclararlos.
  private readonly svcTema = inject(GestionParametrizacionService);
  private readonly snackTema = inject(MatSnackBar);

  /** Tema a mostrar; null = todas. */
  readonly tema = input<TemaCatalogoId | null>(null);

  /** Lista COMPLETA recibida en cada carga (la página la usa para los conteos de las pestañas). */
  readonly cargadas = output<MetaTabla[]>();

  override cargarTablas(): void {
    this.svcTema.listMetaTablas().subscribe({
      next: res => {
        const todas = res || [];
        const tema = this.tema();
        this.data.set(tema ? todas.filter(t => temaDeCodigo(t.codigo) === tema) : todas);
        this.cargadas.emit(todas);
      },
      error: () => this.snackTema.open('No se pudieron cargar las MetaTablas', 'Cerrar', { duration: 3500 }),
    });
  }
}
