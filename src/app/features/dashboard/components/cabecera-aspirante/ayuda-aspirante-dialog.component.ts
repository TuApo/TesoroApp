import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

export interface DatosAyudaAspirante {
  /** Documento de la sesión ('' si no se pudo leer): se muestra para tenerlo a mano al llamar. */
  documento: string;
}

/**
 * «¿Necesitas ayuda?» del modo aspirante: reemplaza a «Reportar bug» (CONTRATO, decisiones).
 *
 * Solo texto, a propósito: el aspirante no tiene a quién escribir dentro de la plataforma (el
 * chat y el asistente son del personal) y aquí NO se ponen teléfonos ni correos, porque cada
 * oficina tiene los suyos y uno escrito a mano queda viejo sin que nadie lo note. Quien lo puede
 * ayudar de verdad es la oficina donde hizo su proceso o la persona que lo entrevistó.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-ayuda-aspirante-dialog',
  imports: [MatDialogModule, MatButtonModule, MatIconModule],
  template: `
    <h2 mat-dialog-title class="ayuda__titulo">
      <mat-icon aria-hidden="true">support_agent</mat-icon>
      ¿Necesitas ayuda?
    </h2>
    <mat-dialog-content class="ayuda__cuerpo">
      <p>
        Si tienes dudas con tu formulario o algo no te funciona, comunícate con la
        <strong>oficina donde hiciste tu proceso de selección</strong> o con la
        <strong>persona que te entrevistó</strong>. Ellos pueden revisar tu caso y ayudarte a terminarlo.
      </p>
      <p>Cuando te comuniques, ten a mano tu número de documento.</p>
      @if (datos.documento) {
        <p>Tu documento: <strong class="ayuda__doc">{{ datos.documento }}</strong></p>
      }
      <p class="ayuda__nota">
        Si arriba aparece «Sin conexión», revisa tus datos móviles o el wifi antes de seguir.
      </p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-flat-button type="button" class="ayuda__ok" mat-dialog-close>Entendido</button>
    </mat-dialog-actions>
  `,
  styles: `
    .ayuda__titulo {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .ayuda__titulo .mat-icon { color: var(--link); flex: none; }
    .ayuda__cuerpo p {
      margin: 0 0 12px;
      line-height: 1.5;
      color: var(--text);
    }
    .ayuda__cuerpo p:last-child { margin-bottom: 0; }
    .ayuda__doc { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .ayuda__nota { color: var(--text-2) !important; font-size: .9em; }
    .ayuda__ok { min-height: 44px; min-width: 120px; }
  `,
})
export class AyudaAspiranteDialogComponent {
  readonly datos: DatosAyudaAspirante = inject<DatosAyudaAspirante | null>(MAT_DIALOG_DATA, { optional: true }) ?? { documento: '' };
}
