import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

import { AspiranteStore } from '../../services/aspirante-store.service';
import { aErrorAspirante } from '../../utils/errores-api';
import { hoyIso } from '../../utils/ruta-ficha';

/**
 * «Confirme que es usted»: la cuenta tiene una ficha con su documento, pero todavía no probó ser
 * la dueña. Se pide la fecha de expedición del documento (la misma que pide el formulario público
 * para retomar la inscripción). Con ella el backend entrega la ficha y un vínculo que el equipo
 * guarda: no se vuelve a pedir en este equipo.
 *
 * Sin intentos disponibles (o sin fecha registrada) solo se indica ir a la oficina.
 */
@Component({
  selector: 'app-aspirante-vincular',
  standalone: true,
  imports: [ReactiveFormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressSpinnerModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="vf" aria-labelledby="asp-vincular-titulo">
      <h2 class="vf__titulo" id="asp-vincular-titulo">
        <mat-icon aria-hidden="true">verified_user</mat-icon>
        Confirme que es usted
      </h2>
      @if (store.vinculoPorFecha()) {
        <p class="vf__texto">
          Ya tenemos una ficha de inscripción con su número de documento. Para protegerla, escriba la
          <strong>fecha de expedición</strong> que aparece en su documento. Solo se pide una vez en este equipo.
        </p>
        <!-- [formGroup] es obligatorio: sin FormsModule ni FormGroupDirective, (ngSubmit) nunca se
             emite y el botón hace el submit nativo (recarga la página y vuelve a pedir la fecha). -->
        <form class="vf__form" [formGroup]="form" (ngSubmit)="confirmar()" novalidate>
          <mat-form-field appearance="outline" class="vf__campo">
            <mat-label>Fecha de expedición del documento</mat-label>
            <input matInput id="asp-vincular-fecha" type="date" [formControl]="fecha" [max]="hoy" required
              autocomplete="off" />
            @if (error(); as e) {
              <mat-error>{{ e }}</mat-error>
            }
          </mat-form-field>
          <button mat-flat-button color="primary" type="submit" [disabled]="store.vinculando()">
            @if (store.vinculando()) {
              <mat-spinner diameter="16" class="vf__spinner" />
            }
            Confirmar
          </button>
        </form>
        @if (mensaje(); as m) {
          <p class="vf__msg" role="alert">
            <mat-icon aria-hidden="true">error_outline</mat-icon>
            <span>{{ m }}</span>
          </p>
        }
      } @else {
        <p class="vf__texto">
          Ya tenemos una ficha de inscripción con su número de documento, pero no la podemos abrir desde
          aquí. Acérquese a la oficina con su documento de identidad para que la revisen.
        </p>
      }
      <p class="vf__ayuda">
        Si esta ficha no es suya (por ejemplo, alguien más se inscribió con su número), no escriba nada:
        acérquese a la oficina.
      </p>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .vf {
      max-width: 560px;
      margin: 8px auto;
      padding: 16px;
      border: 1px solid var(--border, #d9dee7);
      border-radius: 10px;
      background: var(--surface, #fff);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .vf__titulo {
      display: flex;
      align-items: center;
      gap: 8px;
      margin: 0;
      font-size: 17px;
      font-weight: 800;
      color: var(--navy-ink, var(--text));
    }
    .vf__titulo mat-icon { color: var(--primary); }
    .vf__texto, .vf__ayuda { margin: 0; font-size: 13px; color: var(--text-2, var(--text)); }
    .vf__ayuda { color: var(--muted); }
    .vf__form { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px 12px; }
    .vf__campo { flex: 1 1 240px; min-width: 0; }
    .vf__form button { margin-top: 4px; }
    .vf__spinner { display: inline-block; margin-right: 6px; vertical-align: middle; }
    .vf__msg { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; color: var(--danger, #b3261e); }
    @media (max-width: 600px) {
      .vf { padding: 12px; }
      .vf__form button { width: 100%; }
    }
  `],
})
export class VincularFichaComponent {
  readonly store = inject(AspiranteStore);

  readonly fecha = new FormControl<string>('', { nonNullable: true, validators: [Validators.required] });
  /** Solo para que el <form> tenga FormGroupDirective (ngSubmit + preventDefault del submit nativo). */
  readonly form = new FormGroup({ fecha: this.fecha });
  readonly hoy = hoyIso();
  /** Error del campo (fecha que no coincide, vacía...). */
  readonly error = signal<string | null>(null);
  /** Error general (sin conexión, demasiados intentos...). */
  readonly mensaje = signal<string | null>(null);

  async confirmar(): Promise<void> {
    if (this.store.vinculando()) return;
    this.mensaje.set(null);
    const valor = (this.fecha.value ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
      this.marcar('Escriba la fecha completa (día, mes y año).');
      return;
    }
    try {
      await this.store.vincular(valor);
    } catch (e) {
      const err = aErrorAspirante(e);
      if (err.status === 422) {
        this.marcar(err.errores['fecha_expedicion'] ?? err.mensaje);
      } else {
        this.error.set(null);
        this.mensaje.set(err.mensaje);
        if (err.status === 429 || err.status === 409) void this.store.recargar();
      }
    }
  }

  private marcar(texto: string): void {
    this.error.set(texto);
    this.fecha.setErrors({ servidor: true });
    this.fecha.markAsTouched();
  }
}
