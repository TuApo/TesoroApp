import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { BandejaApiService } from '../bandeja-api.service';
import { Cuenta } from '../bandeja.models';
import { mensajeError } from '../../utils/tareas-ui';
import { PROPOSITOS } from '../peticiones/peticiones-ui';

export const URL_VERIFICACION_2_PASOS = 'https://myaccount.google.com/signinoptions/two-step-verification';
export const URL_CLAVES_APLICACION = 'https://myaccount.google.com/apppasswords';

/** Google muestra la contraseña de aplicación en 4 grupos de 4 letras; IMAP la quiere seguida. */
export function limpiarClaveApp(clave: string, proveedor: string | null | undefined): string {
  return proveedor === 'IMAP' ? clave : clave.replace(/\s+/g, '');
}

/**
 * Los 3 pasos para sacar una contraseña de aplicación de Google (Gmail no deja entrar por IMAP
 * con la clave normal). Se usa en «Vincular correo», en este diálogo y en la tarjeta de una
 * cuenta que quedó sin contraseña.
 */
@Component({
  selector: 'app-pasos-clave-google',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol class="pg">
      <li><span class="pg-n">1</span>
        <span>Activa la <a [href]="url2Pasos" target="_blank" rel="noopener">verificación en 2 pasos</a> de la cuenta
          @if (correo()) { <b class="pg-correo">{{ correo() }}</b> }
          <small>Hazlo con esa cuenta abierta en Google, no con la tuya personal.</small></span></li>
      <li><span class="pg-n">2</span>
        <span>Entra a <a [href]="urlClaves" target="_blank" rel="noopener">myaccount.google.com/apppasswords</a> y crea una contraseña
          llamada <b>«Tu Apo»</b>.</span></li>
      <li><span class="pg-n">3</span>
        <span>{{ enTarjeta() ? 'Pulsa «Poner contraseña de aplicación» y pega las 16 letras.' : 'Pega aquí las 16 letras, sin espacios.' }}</span></li>
    </ol>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .pg { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: 13px; line-height: 1.4; color: var(--text); }
    .pg li { display: flex; gap: 8px; align-items: flex-start; min-width: 0; }
    .pg li > span:last-child { min-width: 0; overflow-wrap: anywhere; }
    .pg-n { flex: none; display: grid; place-items: center; width: 20px; height: 20px; margin-top: 0; border-radius: 999px;
      background: var(--info-bg); color: var(--info-fg); border: 1px solid var(--info-border); font: 800 11.5px var(--font-sans); }
    .pg a { color: var(--link); font-weight: 700; }
    .pg small { display: block; color: var(--muted); font-size: 12px; }
    .pg-correo { overflow-wrap: anywhere; }
  `],
})
export class PasosClaveGoogleComponent {
  readonly correo = input<string | null | undefined>(null);
  /** En la tarjeta de la cuenta el último paso apunta al botón, no a un campo. */
  readonly enTarjeta = input(false);
  readonly url2Pasos = URL_VERIFICACION_2_PASOS;
  readonly urlClaves = URL_CLAVES_APLICACION;
}

export interface ClaveAppData { cuenta: Cuenta }

interface AyudaProveedor { ayuda: string; enlace?: string }

const AYUDA_OTROS: Record<string, AyudaProveedor> = {
  OUTLOOK: { ayuda: 'Microsoft pide una contraseña de aplicación y que IMAP esté habilitado en la cuenta.', enlace: 'https://account.live.com/proofs/AppPassword' },
  YAHOO: { ayuda: 'Yahoo pide una contraseña de aplicación.', enlace: 'https://login.yahoo.com/account/security' },
  IMAP: { ayuda: 'Escribe la contraseña del correo (la que te dio sistemas).' },
};

/**
 * Poner (o cambiar) la contraseña de aplicación de una cuenta de correo ya registrada.
 * El servidor la prueba por IMAP: si entra, la cuenta queda CONECTADA y trae los últimos N días;
 * si no, responde 400 con el motivo, que se muestra aquí sin cerrar. Devuelve la Cuenta actualizada.
 */
@Component({
  selector: 'app-clave-app-dialog',
  standalone: true,
  imports: [FormsModule, MatDialogModule, MatIconModule, MatButtonModule, MatProgressSpinnerModule, PasosClaveGoogleComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title><mat-icon>key</mat-icon><span>{{ titulo }}</span></h2>
    <mat-dialog-content class="ca">
      <p class="ca-cuenta">
        <mat-icon>mail</mat-icon>
        <b class="ca-dir">{{ data.cuenta.direccion || data.cuenta.etiqueta || 'Correo' }}</b>
        @if (proposito) { <span class="ca-chip"><mat-icon>{{ proposito.icono }}</mat-icon>{{ proposito.texto }}</span> }
      </p>

      @if (esGoogle) {
        <app-pasos-clave-google [correo]="data.cuenta.direccion" />
      } @else {
        <p class="ca-ayuda"><mat-icon>info</mat-icon><span>{{ ayudaOtro.ayuda }}
          @if (ayudaOtro.enlace) { <a [href]="ayudaOtro.enlace" target="_blank" rel="noopener">Crear la contraseña</a> }</span></p>
      }

      <label class="ca-campo">{{ esGoogle ? 'Contraseña de aplicación (16 letras)' : data.cuenta.proveedor === 'IMAP' ? 'Contraseña' : 'Contraseña de aplicación' }}
        <span class="ca-input">
          <input [type]="ver() ? 'text' : 'password'" [(ngModel)]="clave" name="clave" autocomplete="off" spellcheck="false"
                 autocapitalize="off" [placeholder]="esGoogle ? 'abcd efgh ijkl mnop' : ''" (keydown.enter)="guardar()" />
          <button type="button" class="ca-ver" (click)="ver.set(!ver())" [attr.aria-label]="ver() ? 'Ocultar la contraseña' : 'Mostrar la contraseña'">
            <mat-icon>{{ ver() ? 'visibility_off' : 'visibility' }}</mat-icon></button>
        </span>
      </label>
      @if (esGoogle) {
        <p class="ca-letras" [attr.data-tono]="letras() === 16 ? 'ok' : letras() > 16 ? 'peligro' : 'neutro'">
          <mat-icon>{{ letras() === 16 ? 'check_circle' : 'pin' }}</mat-icon>
          <span>{{ letras() }}/16 letras
            @if (letras() > 16) { · sobran letras: ¿pegaste tu clave normal? } @else if (letras() > 0 && letras() < 16) { · faltan {{ 16 - letras() }} }</span>
        </p>
      }

      @if (pideDias) {
        <label class="ca-dias">Traer los últimos
          <input type="number" min="1" max="365" [(ngModel)]="dias" name="dias" /> días</label>
        <p class="ca-nota">Al conectar se traen los correos de esos días hacia atrás@if (data.cuenta.radicar_peticiones) { y cada uno queda radicado como petición }.</p>
      }

      @if (error()) { <p class="ca-error" role="alert"><mat-icon>error</mat-icon><span>{{ error() }}</span></p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close [disabled]="ocupado()">Cancelar</button>
      <button mat-flat-button (click)="guardar()" [disabled]="ocupado() || !valida()">
        @if (ocupado()) { <mat-spinner diameter="18" /> } Probar y conectar
      </button>
    </mat-dialog-actions>
  `,
  styles: [`
    h2 { display: flex; align-items: center; gap: 8px; }
    h2 span { min-width: 0; overflow-wrap: anywhere; }
    .ca { display: flex; flex-direction: column; gap: 10px; }
    .ca > * { flex-shrink: 0; }
    .ca-cuenta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; margin: 0; font-size: 14px; color: var(--text); }
    .ca-cuenta > mat-icon { flex: none; font-size: 20px; width: 20px; height: 20px; color: var(--info-fg); }
    .ca-dir { min-width: 0; overflow-wrap: anywhere; }
    .ca-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 750;
      background: var(--violet-bg); color: var(--violet-fg); border: 1px solid var(--violet-border); line-height: 18px; }
    .ca-chip mat-icon { font-size: 14px; width: 14px; height: 14px; }
    .ca-ayuda { display: flex; gap: 6px; margin: 0; font-size: 13px; color: var(--muted); }
    .ca-ayuda mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
    .ca-ayuda a { color: var(--link); font-weight: 700; }
    .ca label { display: flex; flex-direction: column; gap: 4px; font: 700 13px var(--font-sans); color: var(--text-2); }
    .ca-input { display: flex; align-items: center; height: 42px; border-radius: 10px; border: 1px solid var(--border-strong); background: var(--surface); min-width: 0; }
    .ca-input:focus-within { border-color: var(--primary); box-shadow: var(--ring); }
    .ca-input input { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: transparent; padding: 0 10px; color: var(--text);
      font: 650 15px var(--font-mono, ui-monospace, monospace); letter-spacing: .06em; }
    .ca-ver { flex: none; display: grid; place-items: center; width: 40px; height: 40px; min-height: 0 !important; border: 0; background: none;
      color: var(--muted); cursor: pointer; border-radius: 8px; }
    .ca-ver mat-icon { font-size: 20px; width: 20px; height: 20px; }
    .ca-letras { display: flex; align-items: center; gap: 6px; margin: -4px 0 0; font-size: 12.5px; font-weight: 700; color: var(--muted); }
    .ca-letras mat-icon { flex: none; font-size: 16px; width: 16px; height: 16px; }
    .ca-letras[data-tono="ok"] { color: var(--ok-fg); }
    .ca-letras[data-tono="peligro"] { color: var(--danger-fg); }
    .ca .ca-dias { flex-direction: row; flex-wrap: wrap; align-items: center; gap: 8px; font-weight: 650; color: var(--text); }
    .ca-dias input { width: 84px; height: 36px; border-radius: 10px; border: 1px solid var(--border-strong); padding: 0 8px;
      background: var(--surface); color: var(--text); font: 650 14px var(--font-sans); }
    .ca-nota { margin: -4px 0 0; font-size: 12.5px; color: var(--muted); }
    .ca-error { display: flex; gap: 6px; align-items: flex-start; margin: 0; padding: 8px 10px; border-radius: 10px; background: var(--danger-bg);
      border: 1px solid var(--danger-border); color: var(--danger-fg); font-size: 13px; font-weight: 650; }
    .ca-error mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
    .ca-error span { min-width: 0; overflow-wrap: anywhere; }
  `],
})
export class ClaveAppDialogComponent {
  readonly data = inject<ClaveAppData>(MAT_DIALOG_DATA);
  private readonly api = inject(BandejaApiService);
  private readonly ref = inject(MatDialogRef<ClaveAppDialogComponent, Cuenta>);

  readonly esGoogle = this.data.cuenta.proveedor === 'GMAIL';
  readonly titulo = this.esGoogle ? 'Contraseña de aplicación de Google'
    : this.data.cuenta.proveedor === 'IMAP' ? 'Contraseña del correo' : 'Contraseña de aplicación';
  readonly ayudaOtro: AyudaProveedor = AYUDA_OTROS[this.data.cuenta.proveedor] ?? { ayuda: 'Escribe la contraseña de aplicación del correo.' };
  readonly proposito = this.data.cuenta.proposito ? PROPOSITOS[this.data.cuenta.proposito] ?? null : null;
  /** Solo si la cuenta nunca ha sincronizado (registrada sin contraseña): las demás siguen desde donde iban. */
  readonly pideDias = this.data.cuenta.estado === 'PENDIENTE_CLAVE' || !this.data.cuenta.ultimo_ok_en;

  readonly clave = signal('');
  readonly dias = signal(this.data.cuenta.proposito ? 90 : 30);
  readonly ver = signal(false);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);

  readonly limpia = computed(() => limpiarClaveApp(this.clave(), this.data.cuenta.proveedor));
  readonly letras = computed(() => this.limpia().length);
  readonly valida = computed(() => {
    const d = Number(this.dias());
    const diasOk = !this.pideDias || (Number.isFinite(d) && d >= 1 && d <= 365);
    return diasOk && (this.esGoogle ? this.letras() === 16 : this.limpia().length > 0);
  });

  async guardar(): Promise<void> {
    if (this.ocupado() || !this.valida()) return;
    this.ocupado.set(true);
    this.error.set(null);
    this.ref.disableClose = true;
    try {
      const b: Record<string, unknown> = { clave: this.limpia() };
      if (this.pideDias) b['dias'] = Math.round(Number(this.dias()));
      const c = await this.api.ajustarCuenta(this.data.cuenta.id, b);
      this.ref.close(c);
    } catch (e) {
      this.error.set(mensajeError(e, this.esGoogle
        ? 'Google no aceptó la contraseña. Revisa que sea la de aplicación (16 letras) y no tu clave normal.'
        : 'El servidor de correo no aceptó la contraseña.'));
    } finally {
      this.ocupado.set(false);
      this.ref.disableClose = false;
    }
  }
}
