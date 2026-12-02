import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { BandejaApiService } from '../../bandeja-api.service';
import { PeticionResumen } from '../../bandeja.models';
import { mensajeError } from '../../../utils/tareas-ui';
import { aInputLocal, deInputLocal, diaTexto } from '../peticiones-ui';

export interface RespuestaManualData {
  peticion: Pick<PeticionResumen, 'id' | 'radicado' | 'vence_en' | 'recibido_primera_vez_en' | 'cuenta_direccion'>;
}

const CORREO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * «Marcar respondida» cuando la respuesta salió de OTRO correo (el del asesor): la bandeja no la ve.
 * Fecha (hora de Bogotá, por defecto ahora), desde qué correo y una nota. Cierra con `true` si se guardó.
 */
@Component({
  selector: 'app-respuesta-manual-dialog',
  standalone: true,
  imports: [FormsModule, MatDialogModule, MatIconModule, MatButtonModule, MatProgressSpinnerModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title><mat-icon>mark_email_read</mat-icon>Marcar respondida · {{ p.radicado }}</h2>
    <mat-dialog-content class="pq">
      <p class="pq-aviso"><mat-icon>info</mat-icon>
        <span>Úsalo cuando la respuesta salió de <b>otro correo</b> (por ejemplo, el del asesor).
          @if (p.cuenta_direccion) { Si salió de <b class="pq-correo">{{ p.cuenta_direccion }}</b>, la sincronización la detecta sola. }</span></p>

      <label>Fecha y hora en que se envió la respuesta (hora de Colombia)
        <input type="datetime-local" name="fecha" [max]="maximo" [ngModel]="valor()" (ngModelChange)="valor.set($event)" required />
      </label>
      @if (problemaFecha(); as pf) { <p class="pq-mal"><mat-icon>error</mat-icon>{{ pf }}</p> }
      @else if (aTiempo() !== null) {
        <p class="pq-plazo" [attr.data-tono]="aTiempo() ? 'ok' : 'peligro'">
          <mat-icon>{{ aTiempo() ? 'check_circle' : 'running_with_errors' }}</mat-icon>
          {{ aTiempo() ? 'Queda a tiempo' : 'Queda fuera de término' }} (vence {{ diaTexto(p.vence_en) }})
        </p>
      }

      <label>¿Desde qué correo se respondió? (obligatorio)
        <input type="email" name="desde" autocomplete="off" [ngModel]="desde()" (ngModelChange)="desde.set($event)" placeholder="asesor@empresa.com" />
      </label>
      @if (desde().trim() && !correoValido()) { <p class="pq-mal"><mat-icon>error</mat-icon>Revisa el correo.</p> }
      @else if (mismoBuzon()) {
        <p class="pq-nota"><mat-icon>sync</mat-icon>Ese es el mismo buzón: si la respuesta ya se sincronizó, aparecerá como detectada.</p>
      }

      <label>Nota (opcional)
        <textarea name="nota" rows="3" maxlength="1000" [ngModel]="nota()" (ngModelChange)="nota.set($event)"
          placeholder="Ej.: respondió Laura desde su correo; se adjuntó el certificado."></textarea>
      </label>

      @if (error()) { <p class="pq-mal"><mat-icon>error</mat-icon>{{ error() }}</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close [disabled]="ocupado()">Cancelar</button>
      <button mat-flat-button (click)="guardar()" [disabled]="!valido() || ocupado()">
        @if (ocupado()) { <mat-spinner diameter="18" /> } Marcar respondida
      </button>
    </mat-dialog-actions>
  `,
  styles: [`
    h2 { display: flex; align-items: center; gap: 8px; }
    .pq { display: flex; flex-direction: column; gap: 10px; }
    .pq > * { flex-shrink: 0; }
    .pq label { display: flex; flex-direction: column; gap: 4px; font: 700 12.5px var(--font-sans); color: var(--text-2); }
    .pq input, .pq textarea { border-radius: 10px; border: 1px solid var(--border-strong); padding: 0 10px; background: var(--surface);
      color: var(--text); font: 600 13.5px var(--font-sans); min-width: 0; box-sizing: border-box; width: 100%; }
    .pq input { height: 38px; }
    .pq textarea { padding: 8px 10px; resize: vertical; font-weight: 500; line-height: 1.4; }
    .pq input:focus, .pq textarea:focus { outline: none; border-color: var(--primary); box-shadow: var(--ring); }
    .pq-aviso { display: flex; gap: 6px; margin: 0; padding: 8px 10px; border-radius: 10px; background: var(--info-bg); color: var(--info-fg);
      border: 1px solid var(--info-border); font-size: 12.5px; line-height: 1.4; }
    .pq-correo { overflow-wrap: anywhere; }
    .pq mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
    .pq-mal { display: flex; gap: 6px; align-items: flex-start; margin: 0; color: var(--danger-fg); font-size: 13px; font-weight: 650; }
    .pq-nota { display: flex; gap: 6px; align-items: flex-start; margin: 0; color: var(--muted); font-size: 12.5px; }
    .pq-plazo { display: flex; gap: 6px; align-items: center; margin: 0; font-size: 13px; font-weight: 700; color: var(--text-2); }
    .pq-plazo[data-tono="ok"] { color: var(--ok-fg); }
    .pq-plazo[data-tono="peligro"] { color: var(--danger-fg); }
  `],
})
export class RespuestaManualDialogComponent {
  readonly data = inject<RespuestaManualData>(MAT_DIALOG_DATA);
  private readonly api = inject(BandejaApiService);
  private readonly ref = inject(MatDialogRef<RespuestaManualDialogComponent, boolean>);

  readonly p = this.data.peticion;
  readonly diaTexto = diaTexto;
  /** Ahora, en hora de pared de Bogotá ('YYYY-MM-DDTHH:mm'). */
  readonly maximo = aInputLocal(new Date().toISOString());
  private readonly minimo = aInputLocal(this.p.recibido_primera_vez_en);

  readonly valor = signal(this.maximo);
  readonly desde = signal('');
  readonly nota = signal('');
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);

  readonly correoValido = computed(() => CORREO.test(this.desde().trim()));
  readonly mismoBuzon = computed(() => !!this.p.cuenta_direccion && this.desde().trim().toLowerCase() === this.p.cuenta_direccion.trim().toLowerCase());
  readonly problemaFecha = computed(() => {
    const v = this.valor()?.slice(0, 16);
    if (!v || v.length < 16) return 'Escribe la fecha y la hora.';
    if (v > this.maximo) return 'No puede ser una fecha futura.';
    if (this.minimo && v < this.minimo.slice(0, 16)) return 'Es anterior a la fecha en que se recibió la petición.';
    return null;
  });
  /** null si la petición no tiene término. */
  readonly aTiempo = computed(() => (this.p.vence_en && this.valor() ? this.valor().slice(0, 10) <= this.p.vence_en.slice(0, 10) : null));
  readonly valido = computed(() => !this.problemaFecha() && this.correoValido());

  async guardar(): Promise<void> {
    if (!this.valido()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.responderPeticion(this.p.id, {
        accion: 'MANUAL',
        fecha: deInputLocal(this.valor()),
        desde: this.desde().trim(),
        ...(this.nota().trim() ? { nota: this.nota().trim() } : {}),
      });
      this.ref.close(true);
    } catch (e) {
      this.error.set(mensajeError(e, 'No se pudo marcar como respondida.'));
    } finally {
      this.ocupado.set(false);
    }
  }
}
