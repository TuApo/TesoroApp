import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { BandejaApiService } from '../../bandeja-api.service';
import { PeticionResumen } from '../../bandeja.models';
import { mensajeError } from '../../../utils/tareas-ui';
import { FUENTES_FECHA, aInputLocal, deInputLocal, fechaLarga, fechasDifieren } from '../peticiones-ui';

export interface FechaPrimeraData {
  peticion: Pick<PeticionResumen, 'id' | 'radicado' | 'recibido_primera_vez_en' | 'llego_al_buzon_en' | 'fuente_fecha' | 'dias_habiles'>;
}

/**
 * Corregir la fecha en que la petición se recibió LA PRIMERA VEZ (la que cuenta para el término de la
 * Ley 1755/2015). El motivo es obligatorio: queda en la línea de tiempo con el valor anterior.
 * Cierra con `true` si se guardó.
 */
@Component({
  selector: 'app-fecha-primera-dialog',
  standalone: true,
  imports: [FormsModule, MatDialogModule, MatIconModule, MatButtonModule, MatProgressSpinnerModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title><mat-icon>edit_calendar</mat-icon>Corregir fecha · {{ p.radicado }}</h2>
    <mat-dialog-content class="pq">
      <div class="pq-actual">
        <span class="pq-et">Hoy cuenta</span>
        <b>{{ fechaLarga(p.recibido_primera_vez_en) }}</b>
        <small class="muted">{{ FUENTES_FECHA[p.fuente_fecha] }}</small>
        @if (difiere) { <small class="muted">Llegó a este buzón: {{ fechaLarga(p.llego_al_buzon_en) }}</small> }
      </div>

      <label>Fecha y hora en que se recibió la primera vez (hora de Colombia)
        <input type="datetime-local" name="fecha" [max]="maximo" [ngModel]="valor()" (ngModelChange)="valor.set($event)" required />
      </label>
      @if (futura()) { <p class="pq-mal"><mat-icon>error</mat-icon>No puede ser una fecha futura.</p> }

      <label>Motivo (obligatorio)
        <textarea name="motivo" rows="3" maxlength="500" [ngModel]="motivo()" (ngModelChange)="motivo.set($event)"
          placeholder="Ej.: la empresa la radicó el 3 de noviembre y nos la reenvió el 10; el correo original lo muestra."></textarea>
      </label>

      <p class="pq-aviso"><mat-icon>info</mat-icon>
        <span>Al guardar se <b>recalcula el término</b> y la fecha de vencimiento (días hábiles desde el día siguiente a esta fecha).
          El cambio queda en la línea de tiempo con la fecha anterior y el motivo.</span></p>

      @if (error()) { <p class="pq-mal"><mat-icon>error</mat-icon>{{ error() }}</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close [disabled]="ocupado()">Cancelar</button>
      <button mat-flat-button (click)="guardar()" [disabled]="!valido() || ocupado()">
        @if (ocupado()) { <mat-spinner diameter="18" /> } Guardar fecha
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
    .pq-actual { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border-radius: 12px; background: var(--surface-2);
      border: 1px solid var(--border); font-size: 13.5px; color: var(--text); }
    .pq-et { font-size: 11.5px; font-weight: 800; color: var(--muted); text-transform: uppercase; letter-spacing: .03em; }
    .pq-actual small { font-size: 12px; }
    .pq-aviso { display: flex; gap: 6px; margin: 0; padding: 8px 10px; border-radius: 10px; background: var(--info-bg); color: var(--info-fg);
      border: 1px solid var(--info-border); font-size: 12.5px; line-height: 1.4; }
    .pq-aviso mat-icon, .pq-mal mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
    .pq-mal { display: flex; gap: 6px; align-items: flex-start; margin: 0; color: var(--danger-fg); font-size: 13px; font-weight: 650; }
    .muted { color: var(--muted); }
  `],
})
export class FechaPrimeraDialogComponent {
  readonly data = inject<FechaPrimeraData>(MAT_DIALOG_DATA);
  private readonly api = inject(BandejaApiService);
  private readonly ref = inject(MatDialogRef<FechaPrimeraDialogComponent, boolean>);

  readonly p = this.data.peticion;
  readonly FUENTES_FECHA = FUENTES_FECHA;
  readonly fechaLarga = fechaLarga;
  readonly difiere = fechasDifieren(this.p.recibido_primera_vez_en, this.p.llego_al_buzon_en);
  /** Ahora, en hora de pared de Bogotá ('YYYY-MM-DDTHH:mm'). */
  readonly maximo = aInputLocal(new Date().toISOString());
  private readonly inicial = aInputLocal(this.p.recibido_primera_vez_en);

  readonly valor = signal(this.inicial);
  readonly motivo = signal('');
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);

  readonly futura = computed(() => !!this.valor() && this.valor().slice(0, 16) > this.maximo);
  readonly valido = computed(() => {
    const v = this.valor();
    return !!v && v.length >= 16 && !this.futura() && v.slice(0, 16) !== this.inicial.slice(0, 16) && !!this.motivo().trim();
  });

  async guardar(): Promise<void> {
    if (!this.valido()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.cambiarPeticion(this.p.id, { recibido_primera_vez_en: deInputLocal(this.valor()), motivo: this.motivo().trim() });
      this.ref.close(true);
    } catch (e) {
      this.error.set(mensajeError(e, 'No se pudo corregir la fecha.'));
    } finally {
      this.ocupado.set(false);
    }
  }
}
