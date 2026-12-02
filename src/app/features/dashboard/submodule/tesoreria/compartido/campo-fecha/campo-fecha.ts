import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { MatDatepickerModule } from '@angular/material/datepicker';

import { aDia, aFecha, provideFechaTesoreria } from './fecha-dmy';

/**
 * Campo de fecha de tesorería: casilla DD/MM/AAAA con calendario en español (datepicker estándar de
 * TesoroApp, Material), en lugar del `<input type="date">` del navegador, que cambia de formato según
 * el equipo. Se teclea (5/11/2026, 05-11-26…) o se elige en el calendario.
 *
 * Trabaja con días de calendario `YYYY-MM-DD` (lo que esperan los filtros de la API v2): entra
 * `valor`, sale `(cambio)` con el día nuevo, o `''` si se borró o no es una fecha válida.
 *
 *   <app-tes-campo-fecha idCampo="ini-desde" [valor]="desde()" (cambio)="ponerDesde($event)" />
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-campo-fecha',
  standalone: true,
  imports: [MatDatepickerModule],
  providers: [provideFechaTesoreria()],
  template: `
    <span class="cf" [class.cf--invalida]="invalida">
      <input #entrada class="cf-entrada" [id]="idCampo()" [matDatepicker]="calendario" [value]="fecha()"
             [min]="minimo()" [max]="maximo()" placeholder="dd/mm/aaaa" autocomplete="off" inputmode="numeric"
             [attr.aria-label]="etiqueta()" [attr.aria-invalid]="invalida"
             (dateChange)="alCambiar($event.value, entrada.value)" />
      <mat-datepicker-toggle class="cf-boton" [for]="calendario" />
      <mat-datepicker #calendario />
    </span>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .cf {
      display: flex;
      align-items: center;
      min-height: 38px;
      box-sizing: border-box;
      padding: 0 2px 0 10px;
      border: 1px solid var(--border-strong);
      border-radius: 6px;
      background: var(--surface);
    }
    .cf:focus-within { outline: 2px solid var(--tsr-verde, #0b6b58); outline-offset: -1px; border-color: var(--tsr-verde, #0b6b58); }
    .cf--invalida { border-color: var(--danger-fg, #b91c1c); }
    .cf-entrada {
      flex: 1;
      min-width: 0;
      width: 100%;
      padding: 7px 0;
      border: 0;
      outline: 0;
      background: transparent;
      color: var(--text);
      font: inherit;
      font-variant-numeric: tabular-nums;
    }
    .cf-boton { flex: none; color: var(--muted); --mat-icon-button-state-layer-size: 32px; --mdc-icon-button-state-layer-size: 32px; }
    .cf-boton ::ng-deep .mat-mdc-icon-button { width: 32px; height: 32px; padding: 4px; }
    .cf-boton ::ng-deep svg { width: 20px; height: 20px; }
  `],
})
export class CampoFecha {

  /** Día `YYYY-MM-DD` (vacío = sin fecha). */
  readonly valor = input<string | null>('');
  /** `id` de la casilla, para su `<label for>` y las pruebas. */
  readonly idCampo = input<string | null>(null);
  readonly min = input<string | null>(null);
  readonly max = input<string | null>(null);
  /** Nombre accesible cuando no hay `<label for>`. */
  readonly etiqueta = input<string | null>(null);

  /** Día nuevo `YYYY-MM-DD`, o `''` si se borró o lo escrito no es una fecha. */
  readonly cambio = output<string>();

  readonly fecha = computed(() => aFecha(this.valor()));
  readonly minimo = computed(() => aFecha(this.min()));
  readonly maximo = computed(() => aFecha(this.max()));

  /** Lo escrito no se pudo leer como fecha (se pinta el borde en rojo). */
  invalida = false;

  alCambiar(fecha: Date | null, texto: string): void {
    this.invalida = !fecha && !!texto.trim();
    this.cambio.emit(aDia(fecha));
  }
}
