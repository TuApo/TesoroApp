import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { BandejaApiService } from '../bandeja-api.service';
import { Aviso, Cuenta, PropositoCuenta, Vinculacion } from '../bandeja.models';
import { mensajeError } from '../../utils/tareas-ui';
import { PROPOSITOS } from '../peticiones/peticiones-ui';
import { PasosClaveGoogleComponent, limpiarClaveApp } from './clave-app-dialog.component';

export interface VincularData { canal: 'CORREO' | 'WHATSAPP'; cuenta?: Cuenta }

interface Proveedor { clave: string; nombre: string; ayuda: string; enlace?: string }

/**
 * Vincular una cuenta. Correo: IMAP con contraseña de aplicación (solo lectura). WhatsApp:
 * código QR o código de 8 letras, como "Dispositivos vinculados" de WhatsApp. En los dos
 * casos la persona acepta el aviso (ADMIN/GERENCIA pueden consultar el contenido).
 * Correo «buzón de área» (Cartera, Jurídico…): propósito + radicar todo como petición. Se puede
 * registrar sin contraseña (`pendiente`) y queda PENDIENTE_CLAVE hasta que la pongan.
 */
@Component({
  selector: 'app-vincular-dialog',
  standalone: true,
  imports: [FormsModule, MatDialogModule, MatIconModule, MatButtonModule, MatProgressSpinnerModule, PasosClaveGoogleComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>
      <mat-icon>{{ data.canal === 'CORREO' ? (tipo() === 'AREA' ? 'corporate_fare' : 'mail') : 'chat' }}</mat-icon>
      {{ data.canal === 'CORREO' ? (tipo() === 'AREA' ? 'Vincular buzón de área' : 'Vincular mi correo') : 'Vincular mi WhatsApp' }}
    </h2>
    <mat-dialog-content class="vd">
      @if (paso() === 'datos') {
        @if (data.canal === 'CORREO') {
          <div class="vd-tipo" role="radiogroup" aria-label="Tipo de correo">
            <button type="button" role="radio" [attr.aria-checked]="tipo() === 'PERSONAL'" [class.on]="tipo() === 'PERSONAL'" (click)="elegirTipo('PERSONAL')">
              <mat-icon>person</mat-icon><span>Mi correo personal</span></button>
            <button type="button" role="radio" [attr.aria-checked]="tipo() === 'AREA'" [class.on]="tipo() === 'AREA'" (click)="elegirTipo('AREA')">
              <mat-icon>corporate_fare</mat-icon><span>Buzón de área</span></button>
          </div>
          @if (tipo() === 'AREA') {
            <div class="vd-area">
              <p class="vd-ayuda"><mat-icon>corporate_fare</mat-icon><span>El buzón de un área (por ejemplo, el de cartera). Queda a tu nombre:
                compártelo con el equipo desde «Compartir» en la tarjeta de la cuenta.</span></p>
              <label>Propósito
                <select [(ngModel)]="proposito" name="proposito">
                  @for (p of propositos; track p.clave) { <option [value]="p.clave">{{ p.texto }}</option> }
                </select>
              </label>
              <label class="vd-check"><input type="checkbox" [(ngModel)]="radicar" name="radicar" /> Radicar todo lo que llegue como petición</label>
              <p class="vd-sub">Cada correo que entre queda con radicado, término en días hábiles y seguimiento de la respuesta.</p>
            </div>
          }
          <label>Proveedor
            <select [(ngModel)]="proveedor" name="prov">
              @for (p of proveedores; track p.clave) { <option [value]="p.clave">{{ p.nombre }}</option> }
            </select>
          </label>
          @if (proveedor === 'GMAIL') {
            <div class="vd-pasos">
              <p class="vd-ayuda"><mat-icon>info</mat-icon><span>Gmail no deja entrar con la clave normal: pide una <b>contraseña de aplicación</b>.</span></p>
              <app-pasos-clave-google [correo]="correo.trim()" />
            </div>
          } @else {
            <p class="vd-ayuda"><mat-icon>info</mat-icon><span>{{ ayudaProveedor().ayuda }}
              @if (ayudaProveedor().enlace) { <a [href]="ayudaProveedor().enlace" target="_blank" rel="noopener">Crear la contraseña</a> }</span></p>
          }
          <label>Correo <input type="email" [(ngModel)]="correo" name="correo" autocomplete="email"
            [placeholder]="tipo() === 'AREA' ? 'cartera@empresa.com' : 'tucorreo@empresa.com'" /></label>
          <label><span>{{ proveedor === 'IMAP' ? 'Contraseña' : 'Contraseña de aplicación' }}@if (despues) { <span class="vd-opc"> (opcional)</span> }</span>
            <input type="password" [(ngModel)]="clave" name="clave" autocomplete="new-password" spellcheck="false" autocapitalize="off"
              [class.vd-mono]="proveedor === 'GMAIL'" [placeholder]="proveedor === 'GMAIL' ? 'abcd efgh ijkl mnop' : ''" /></label>
          @if (proveedor === 'GMAIL' && clave) {
            <p class="vd-letras" [class.vd-letras-ok]="letras() === 16">{{ letras() }}/16 letras
              @if (letras() > 16) { · sobran letras: ¿pegaste tu clave normal? }</p>
          }
          @if (proveedor === 'IMAP') {
            <div class="vd-fila">
              <label>Servidor IMAP <input [(ngModel)]="imapHost" name="host" placeholder="mail.tuempresa.com" /></label>
              <label class="vd-corto">Puerto <input type="number" [(ngModel)]="imapPuerto" name="puerto" /></label>
              <label class="vd-check"><input type="checkbox" [(ngModel)]="imapSsl" name="ssl" /> SSL</label>
            </div>
            <label>Usuario (si no es el correo) <input [(ngModel)]="usuario" name="usuario" /></label>
          }
          <label class="vd-check" [class.vd-despues]="tipo() === 'AREA'">
            <input type="checkbox" [(ngModel)]="despues" name="despues" />
            <span>Registrar ahora, poner la contraseña de aplicación después
              @if (tipo() === 'AREA') { <small>Útil si aún no tienes la verificación en 2 pasos del buzón. Mientras falte, el buzón no se revisa.</small> }</span>
          </label>
        } @else {
          <p>Vas a vincular tu WhatsApp como un <b>dispositivo más</b> (igual que WhatsApp Web). Tu celular sigue funcionando normal y
            sonando con los mensajes. La plataforma <b>solo lee</b>: no envía nada desde tu número.</p>
          <label class="vd-check"><input type="checkbox" [(ngModel)]="incluirGrupos" name="grupos" /> Incluir los chats de grupo</label>
          <label class="vd-check"><input type="checkbox" [(ngModel)]="transcribir" name="transcribir" /> Transcribir las notas de voz</label>
        }
        <label class="vd-dias">Traer los últimos <input type="number" min="1" max="365" [(ngModel)]="dias" name="dias" /> días</label>
        <label class="vd-check"><input type="checkbox" [(ngModel)]="analisis" name="ia" /> Analizar con IA (resumen, pendientes y compromisos)</label>
        <div class="vd-aviso">
          <strong><mat-icon>shield</mat-icon>Aviso</strong>
          <p>{{ aviso()?.texto ?? 'Cargando…' }}</p>
          <label class="vd-check"><input type="checkbox" [(ngModel)]="acepto" name="acepto" /> Leí y acepto el aviso</label>
        </div>
        @if (error()) {
          <div class="vd-error"><mat-icon>error</mat-icon>
            <span>{{ error() }}
              @if (data.canal === 'CORREO' && !despues) {
                <button type="button" class="vd-link" (click)="despues = true; error.set(null)">Registrar sin contraseña y ponerla después</button>
              }</span>
          </div>
        }
      } @else if (paso() === 'qr') {
        @let v = vinc();
        @if (v?.estado === 'CONECTADO') {
          <div class="vd-ok"><mat-icon>check_circle</mat-icon><p>¡Listo! WhatsApp {{ v?.numero }} quedó vinculado. Los chats empiezan a llegar en unos minutos.</p></div>
        } @else if (v?.estado === 'EXPIRADO' || v?.estado === 'ERROR' || v?.estado === 'DESCONECTADO') {
          <p class="vd-error"><mat-icon>error</mat-icon>{{ v?.error || 'La vinculación no se completó.' }}</p>
          <button mat-stroked-button (click)="reintentar()"><mat-icon>refresh</mat-icon>Generar otro código</button>
        } @else if (modoCodigo()) {
          @if (codigo()) {
            <p>En tu celular: WhatsApp › <b>Dispositivos vinculados</b> › <b>Vincular un dispositivo</b> › <b>Vincular con número de teléfono</b>, y escribe:</p>
            <p class="vd-codigo">{{ codigo() }}</p>
          } @else {
            <label>Tu número de WhatsApp con indicativo <input [(ngModel)]="telefono" name="tel" placeholder="573001234567" inputmode="tel" /></label>
            <button mat-flat-button (click)="pedirCodigo()" [disabled]="ocupado()">Pedir código</button>
          }
          <button mat-button (click)="modoCodigo.set(false)">Mejor escanear el QR</button>
        } @else {
          <p>En tu celular: WhatsApp › <b>Dispositivos vinculados</b> › <b>Vincular un dispositivo</b> y escanea:</p>
          <div class="vd-qr">
            @if (v?.qr) { <img [src]="v!.qr" alt="Código QR para vincular WhatsApp" /> } @else { <mat-spinner diameter="40" /> }
          </div>
          <p class="vd-ayuda"><mat-icon>smartphone</mat-icon><span>¿Estás en el celular y no puedes escanear tu propia pantalla?
            <button type="button" class="vd-link" (click)="modoCodigo.set(true)">Vincula con un código</button></span></p>
        }
        @if (error()) { <p class="vd-error"><mat-icon>error</mat-icon>{{ error() }}</p> }
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (paso() === 'datos') {
        <button mat-button mat-dialog-close>Cancelar</button>
        <button mat-flat-button (click)="vincular()" [disabled]="ocupado() || !acepto || !valido()">
          @if (ocupado()) { <mat-spinner diameter="18" /> } {{ textoBoton() }}
        </button>
      } @else {
        <button mat-flat-button [mat-dialog-close]="true">{{ vinc()?.estado === 'CONECTADO' ? 'Listo' : 'Cerrar' }}</button>
      }
    </mat-dialog-actions>
  `,
  styles: [`
    h2 { display: flex; align-items: center; gap: 8px; }
    /* El ancho lo pone quien abre el diálogo (min(620px, 96vw)); sin min-width para no desbordar a 390 px. */
    .vd { display: flex; flex-direction: column; gap: 10px; }
    .vd > * { flex-shrink: 0; }
    .vd label { display: flex; flex-direction: column; gap: 4px; font: 700 13px var(--font-sans); color: var(--text-2); }
    .vd input:not([type=checkbox]), .vd select { height: 42px; border-radius: 10px; border: 1px solid var(--border-strong); padding: 0 10px;
      background: var(--surface); color: var(--text); font: 600 14px var(--font-sans); min-width: 0; }
    .vd .vd-check { flex-direction: row; align-items: center; gap: 8px; font-weight: 650; color: var(--text); }
    .vd .vd-check input { flex: none; width: 18px; height: 18px; }
    .vd .vd-check > span { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .vd .vd-check small { font-size: 12px; font-weight: 600; color: var(--muted); line-height: 1.35; }
    .vd .vd-despues { align-items: flex-start; padding: 10px 12px; border-radius: 12px; background: var(--info-bg); border: 1px solid var(--info-border); }
    .vd .vd-despues input { margin-top: 1px; }
    .vd .vd-dias { flex-direction: row; flex-wrap: wrap; align-items: center; gap: 8px; font-weight: 650; color: var(--text); }
    .vd .vd-dias input { width: 84px; height: 36px; }
    .vd-opc { font-weight: 600; color: var(--muted); }
    .vd input.vd-mono { font: 650 15px var(--font-mono, ui-monospace, monospace); letter-spacing: .06em; }
    .vd-letras { margin: -6px 0 0; font-size: 12.5px; font-weight: 700; color: var(--muted); }
    .vd-letras-ok { color: var(--ok-fg); }
    .vd-tipo { display: flex; gap: 4px; padding: 3px; border-radius: 12px; background: var(--surface-3); }
    .vd-tipo button { flex: 1 1 0; min-width: 0; display: inline-flex; justify-content: center; align-items: center; gap: 6px; min-height: 36px !important;
      padding: 4px 8px; border: 0; border-radius: 9px; background: transparent; color: var(--text-2); font: 700 13px/1.2 var(--font-sans);
      cursor: pointer; text-align: center; }
    .vd-tipo button mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
    .vd-tipo button.on { background: var(--surface); color: var(--text); box-shadow: var(--shadow-sm); }
    .vd-tipo button:focus-visible { outline: 2px solid var(--primary); outline-offset: 1px; }
    .vd-area { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 12px; border: 1px solid var(--violet-border);
      background: var(--violet-bg); }
    .vd-sub { margin: -4px 0 0 26px; font-size: 12.5px; color: var(--text-2); line-height: 1.4; }
    .vd-pasos { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 12px; border: 1px solid var(--border); background: var(--surface-2); }
    .vd-corto input { max-width: 120px; }
    .vd-fila { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; }
    .vd-fila label:first-child { flex: 1 1 200px; }
    .vd-ayuda { display: flex; gap: 6px; margin: 0; font-size: 13px; color: var(--muted); }
    .vd-ayuda mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
    .vd-ayuda a, .vd-link { color: var(--link); font-weight: 700; }
    .vd-link { border: 0; background: none; padding: 0; min-height: 0 !important; cursor: pointer; font: inherit; font-weight: 700; }
    .vd-aviso { padding: 10px 12px; border-radius: 12px; background: var(--warn-bg); border: 1px solid var(--warn-border); color: var(--text); }
    .vd-aviso strong { display: flex; align-items: center; gap: 6px; color: var(--warn-fg); }
    .vd-aviso p { margin: 6px 0; font-size: 13px; line-height: 1.45; }
    .vd-error { display: flex; gap: 6px; align-items: flex-start; margin: 0; color: var(--danger-fg); font-weight: 650; }
    .vd-error > span { min-width: 0; overflow-wrap: anywhere; }
    .vd-error .vd-link { display: block; margin-top: 4px; text-align: left; }
    .vd-qr { display: grid; place-items: center; min-height: 300px; }
    .vd-qr img { width: min(300px, 70vw); height: auto; border-radius: 12px; background: #fff; padding: 8px; }
    .vd-codigo { text-align: center; font: 850 32px/1.2 ui-monospace, monospace; letter-spacing: .18em; margin: 8px 0; color: var(--text); }
    .vd-ok { display: flex; flex-direction: column; align-items: center; gap: 6px; text-align: center; color: var(--ok-fg); }
    .vd-ok mat-icon { font-size: 52px; width: 52px; height: 52px; }
  `],
})
export class VincularDialogComponent implements OnInit, OnDestroy {
  readonly data = inject<VincularData>(MAT_DIALOG_DATA);
  private readonly api = inject(BandejaApiService);
  private readonly ref = inject(MatDialogRef<VincularDialogComponent>);

  readonly proveedores: Proveedor[] = [
    { clave: 'GMAIL', nombre: 'Gmail / Google Workspace', ayuda: 'Gmail pide una «contraseña de aplicación» (con la verificación en 2 pasos activa). No uses tu clave normal.',
      enlace: 'https://myaccount.google.com/apppasswords' },
    { clave: 'OUTLOOK', nombre: 'Outlook / Microsoft 365', ayuda: 'Microsoft pide una contraseña de aplicación y que IMAP esté habilitado en tu cuenta. Algunas cuentas de empresa lo tienen bloqueado.',
      enlace: 'https://account.live.com/proofs/AppPassword' },
    { clave: 'YAHOO', nombre: 'Yahoo', ayuda: 'Yahoo pide una contraseña de aplicación.', enlace: 'https://login.yahoo.com/account/security' },
    { clave: 'IMAP', nombre: 'Otro (hosting de la empresa)', ayuda: 'Pídele a sistemas el servidor IMAP, el puerto (casi siempre 993 con SSL) y tu usuario.' },
  ];
  readonly propositos = (Object.keys(PROPOSITOS) as PropositoCuenta[]).map(clave => ({ clave, texto: PROPOSITOS[clave].texto }));

  /** Correo: personal (como siempre) o buzón de un área (peticiones). */
  readonly tipo = signal<'PERSONAL' | 'AREA'>('PERSONAL');
  proposito: PropositoCuenta = 'CARTERA';
  radicar = true;
  /** Registrar sin probar IMAP: la cuenta queda PENDIENTE_CLAVE hasta que pongan la contraseña. */
  despues = false;
  proveedor = 'GMAIL';
  correo = '';
  clave = '';
  usuario = '';
  imapHost = '';
  imapPuerto = 993;
  imapSsl = true;
  dias = 30;
  analisis = true;
  incluirGrupos = false;
  transcribir = true;
  acepto = false;
  telefono = '';

  readonly paso = signal<'datos' | 'qr'>('datos');
  readonly aviso = signal<Aviso | null>(null);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly vinc = signal<Vinculacion | null>(null);
  readonly modoCodigo = signal(false);
  readonly codigo = signal<string | null>(null);
  private cuentaId: string | null = null;
  private sondeo: ReturnType<typeof setInterval> | null = null;

  async ngOnInit(): Promise<void> {
    try { this.aviso.set(await this.api.aviso()); } catch { /* el texto vuelve a pedirse al vincular */ }
    if (this.data.cuenta) {
      // Reanudar una vinculación de WhatsApp a medias.
      this.cuentaId = this.data.cuenta.id;
      this.paso.set('qr');
      await this.reintentar();
    }
  }

  ngOnDestroy(): void {
    if (this.sondeo) clearInterval(this.sondeo);
  }

  ayudaProveedor(): Proveedor {
    return this.proveedores.find(p => p.clave === this.proveedor) ?? this.proveedores[0];
  }

  /** Al cambiar de tipo, los días por defecto siguen al tipo (30 personal, 90 buzón de área) si nadie los tocó. */
  elegirTipo(t: 'PERSONAL' | 'AREA'): void {
    if (t === this.tipo()) return;
    if (this.dias === (this.tipo() === 'AREA' ? 90 : 30)) this.dias = t === 'AREA' ? 90 : 30;
    this.tipo.set(t);
    this.error.set(null);
  }

  /** Sin espacios (Google la muestra en 4 grupos); en «Otro (hosting)» la contraseña va tal cual. */
  claveLimpia(): string { return limpiarClaveApp(this.clave, this.proveedor); }
  letras(): number { return this.claveLimpia().length; }

  textoBoton(): string {
    if (this.data.canal !== 'CORREO') return 'Continuar';
    if (!this.despues) return 'Probar y vincular';
    return this.claveLimpia() ? 'Registrar sin probar' : 'Registrar sin contraseña';
  }

  valido(): boolean {
    if (this.data.canal === 'WHATSAPP') return true;
    return /.+@.+\..+/.test(this.correo) && (this.despues || this.claveLimpia().length > 0) && (this.proveedor !== 'IMAP' || !!this.imapHost);
  }

  async vincular(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      if (this.data.canal === 'CORREO') {
        const area = this.tipo() === 'AREA';
        const clave = this.claveLimpia();
        const b: Record<string, unknown> = {
          proveedor: this.proveedor, correo: this.correo.trim(), usuario: this.usuario || null,
          imap_host: this.proveedor === 'IMAP' ? this.imapHost : null, imap_puerto: this.proveedor === 'IMAP' ? this.imapPuerto : null,
          imap_ssl: this.proveedor === 'IMAP' ? this.imapSsl : null, dias: this.dias, analisis_ia: this.analisis, aceptar_aviso: this.acepto,
          proposito: area ? this.proposito : null, radicar_peticiones: area && this.radicar, pendiente: this.despues,
        };
        // Con «después» la clave es opcional: solo se manda si la escribieron (se guarda sin probar).
        if (!this.despues || clave) b['clave'] = clave;
        const c = await this.api.vincularCorreo(b);
        this.ref.close(c);
      } else {
        const c = await this.api.vincularWhatsapp({
          incluir_grupos: this.incluirGrupos, dias: this.dias, analisis_ia: this.analisis, transcribir_audios: this.transcribir, aceptar_aviso: this.acepto,
        });
        this.cuentaId = c.id;
        this.vinc.set(c.vinculacion ?? null);
        this.paso.set('qr');
        this.sondear();
      }
    } catch (e) {
      this.error.set(mensajeError(e, 'No se pudo vincular la cuenta.'));
    } finally {
      this.ocupado.set(false);
    }
  }

  private sondear(): void {
    if (this.sondeo) clearInterval(this.sondeo);
    this.sondeo = setInterval(async () => {
      if (!this.cuentaId) return;
      try {
        const v = await this.api.vinculacion(this.cuentaId);
        this.vinc.set(v);
        if (v.estado === 'CONECTADO' || v.estado === 'EXPIRADO' || v.estado === 'ERROR') {
          if (this.sondeo) clearInterval(this.sondeo);
        }
      } catch { /* se reintenta en el siguiente ciclo */ }
    }, 2500);
  }

  async reintentar(): Promise<void> {
    if (!this.cuentaId) return;
    this.error.set(null);
    this.codigo.set(null);
    try {
      const c = await this.api.reintentar(this.cuentaId);
      this.vinc.set(c.vinculacion ?? null);
      this.sondear();
    } catch (e) {
      this.error.set(mensajeError(e));
    }
  }

  async pedirCodigo(): Promise<void> {
    if (!this.cuentaId) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.codigoVinculacion(this.cuentaId, this.telefono);
      this.codigo.set(r.codigo);
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
