import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { DocumentoSevenetComponent } from './documento-sevenet.component';

/** Un documento de Sevenet en diálogo (desde Auditoría): metadatos, etiquetas y PDF en vivo. */
@Component({
  selector: 'app-documento-sevenet-dialog',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, MatIconModule, DocumentoSevenetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="dd__cab">
      <h2 mat-dialog-title>Documento de Sevenet</h2>
      <button mat-icon-button type="button" mat-dialog-close aria-label="Cerrar"><mat-icon>close</mat-icon></button>
    </div>
    <mat-dialog-content><app-documento-sevenet [idArchivo]="d.id" /></mat-dialog-content>`,
  styles: [`
    .dd__cab { display: flex; align-items: center; justify-content: space-between; padding-right: 8px; }
    .dd__cab h2 { margin: 0; }
    mat-dialog-content { max-height: 86vh; }
  `],
})
export class DocumentoSevenetDialog {
  readonly d = inject<{ id: number }>(MAT_DIALOG_DATA);
}
