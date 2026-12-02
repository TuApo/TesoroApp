import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';

import { LienzoFirma, TrazoFirma } from '../../tesoreria/libranza-firmada/lienzo-firma';
import { comoDataUrl } from '../../tesoreria/libranza-firmada/firmas-libranza-api';
import { FirmaEnvio } from '../servicios/mercados-api';

/**
 * Firma de la encargada al recibir o devolver un envío (C-A1, reunión del 24-nov): firma con el dedo en la pantalla
 * (el mismo lienzo de la libranza de tesorería) o aprueba con su usuario, cuando no hay dónde firmar. Emite la firma
 * lista para enviar, o `null` mientras falte.
 */
@Component({
  selector: 'app-comer-firma-recibido',
  standalone: true,
  imports: [FormsModule, MatIconModule, LienzoFirma],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/mercados.css'],
  template: `
    <fieldset class="fr">
      <legend>Firma de quien {{ accion() }} <span class="fr-oblig">*</span></legend>
      <div class="fr-modos" role="radiogroup" [attr.aria-label]="'Cómo firma quien ' + accion()">
        <button type="button" role="radio" class="fr-modo" [class.activo]="modo() === 'TRAZO'" [attr.aria-checked]="modo() === 'TRAZO'"
                (click)="elegir('TRAZO')" [disabled]="deshabilitado()">
          <mat-icon aria-hidden="true">draw</mat-icon><span><b>Firmar en pantalla</b><small>con el dedo o el mouse</small></span>
        </button>
        <button type="button" role="radio" class="fr-modo" [class.activo]="modo() === 'APROBACION'" [attr.aria-checked]="modo() === 'APROBACION'"
                (click)="elegir('APROBACION')" [disabled]="deshabilitado()">
          <mat-icon aria-hidden="true">verified_user</mat-icon><span><b>Aprobar con mi usuario</b><small>queda quién y cuándo</small></span>
        </button>
      </div>

      @if (modo() === 'TRAZO') {
        @if (imagen(); as src) {
          <div class="fr-lista">
            <img [src]="src" alt="Firma guardada" class="fr-img">
            <button type="button" class="tsr-boton pequeno" (click)="imagen.set(null)" [disabled]="deshabilitado()">
              <mat-icon aria-hidden="true">restart_alt</mat-icon> Volver a firmar
            </button>
          </div>
        } @else {
          <app-tes-lienzo-firma [indicacion]="'Firme con el dedo dentro del recuadro y toque «Guardar firma».'"
                                [ocupado]="guardando()" (guardado)="alGuardar($event)" (cancelar)="modo.set(null)" />
        }
      } @else if (modo() === 'APROBACION') {
        <label class="fr-check">
          <input type="checkbox" [ngModel]="aprobado()" (ngModelChange)="aprobado.set(!!$event)" [disabled]="deshabilitado()">
          <span>{{ textoAprobacion() }}</span>
        </label>
      }

      @if (modo()) {
        <label class="tsr-campo fr-nombre">
          <span>Nombre de quien firma (opcional)</span>
          <input type="text" maxlength="160" autocomplete="name" [ngModel]="nombre()" (ngModelChange)="nombre.set($event)"
                 [disabled]="deshabilitado()" placeholder="Si no es la persona de este usuario">
        </label>
      }
      @if (error()) { <p class="mc-error" role="alert">{{ error() }}</p> }
    </fieldset>
  `,
  styles: [`
    :host { display: block; }
    .fr { border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px 12px; margin: 10px 0 0; min-width: 0; }
    .fr legend { padding: 0 6px; font-weight: 700; font-size: 0.9rem; color: var(--text); }
    .fr-oblig { color: var(--danger-fg, #B91C1C); }
    .fr-modos { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 8px; margin-bottom: 10px; }
    .fr-modo {
      display: flex; align-items: center; gap: 10px; text-align: left; padding: 10px 12px; border-radius: 10px;
      border: 1px solid var(--border-strong); background: var(--surface); color: var(--text); cursor: pointer; font: inherit;
    }
    .fr-modo span { display: flex; flex-direction: column; line-height: 1.25; }
    .fr-modo small { color: var(--muted); font-size: 0.78rem; }
    .fr-modo.activo { border-color: var(--tsr-verde, #15803D); box-shadow: 0 0 0 2px color-mix(in srgb, var(--tsr-verde, #15803D) 25%, transparent); }
    .fr-modo:focus-visible { outline: 2px solid var(--info-fg, #1D4ED8); outline-offset: 2px; }
    .fr-lista { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .fr-img { max-height: 90px; max-width: min(320px, 100%); background: #fff; border: 1px solid var(--border); border-radius: 8px; padding: 4px; }
    .fr-check { display: flex; gap: 10px; align-items: flex-start; font-size: 0.92rem; color: var(--text); cursor: pointer; }
    .fr-check input { width: 20px; height: 20px; flex: none; margin-top: 1px; }
    .fr-nombre { margin-top: 10px; }
  `],
})
export class FirmaRecibido {
  /** «recibe» o «devuelve»: va en la leyenda. */
  readonly accion = input('recibe');
  readonly textoAprobacion = input('Apruebo el recibido de esta remisión con mi usuario.');
  readonly deshabilitado = input(false);
  readonly cambio = output<FirmaEnvio | null>();

  readonly modo = signal<'TRAZO' | 'APROBACION' | null>(null);
  readonly imagen = signal<string | null>(null);
  readonly aprobado = signal(false);
  readonly nombre = signal('');
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);

  readonly firma = computed<FirmaEnvio | null>(() => {
    const nombre = this.nombre().trim() || null;
    if (this.modo() === 'TRAZO' && this.imagen()) return { clase: 'TRAZO', imagen: this.imagen(), nombre };
    if (this.modo() === 'APROBACION' && this.aprobado()) return { clase: 'APROBACION', aprobado: true, nombre };
    return null;
  });

  constructor() {
    effect(() => this.cambio.emit(this.firma()));
  }

  elegir(m: 'TRAZO' | 'APROBACION'): void {
    this.modo.set(m);
    this.error.set(null);
  }

  async alGuardar(t: TrazoFirma): Promise<void> {
    this.guardando.set(true);
    this.error.set(null);
    try {
      const url = await comoDataUrl(t.png);
      if (!url.startsWith('data:image/png;base64,')) throw new Error('formato');
      this.imagen.set(url);
    } catch {
      this.error.set('No se pudo leer la firma: vuelve a firmar.');
    } finally {
      this.guardando.set(false);
    }
  }

  /** Para que la pantalla la limpie después de usarla. */
  reiniciar(): void {
    this.modo.set(null);
    this.imagen.set(null);
    this.aprobado.set(false);
    this.nombre.set('');
    this.error.set(null);
  }
}
