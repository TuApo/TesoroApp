import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { CuentasComponent } from '../../../seguimiento-tareas/bandeja/cuentas/cuentas.component';
import { BandejaEstadoService } from '../../../seguimiento-tareas/bandeja/bandeja-estado.service';

interface Guia { clave: string; titulo: string; icono: string; pasos: string[]; enlace?: { texto: string; url: string } }

/**
 * Configuración › Correo y WhatsApp: cómo funciona el CRM (Bandeja), guías para vincular
 * cada tipo de cuenta, las cuentas propias (varias de cada canal), con quién se comparten
 * y las que otras personas me compartieron. Reutiliza la vista de Cuentas de la Bandeja.
 */
@Component({
  selector: 'app-correo-whatsapp-config',
  standalone: true,
  imports: [RouterLink, MatIconModule, MatButtonModule, CuentasComponent],
  providers: [BandejaEstadoService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="cw">
      <header class="cw-intro">
        <div class="cw-intro__texto">
          <h2><mat-icon>forum</mat-icon>Correo y WhatsApp en el CRM</h2>
          <p>Vincula uno o varios correos y WhatsApp. Sus conversaciones llegan solas a la <b>Bandeja CRM</b> (Seguimiento Tareas › Bandeja CRM),
            donde se organizan en pendientes, compromisos, contactos y tareas. Puedes <b>compartir</b> cada cuenta con tu equipo para que
            también la gestione desde su CRM.</p>
        </div>
        <a mat-flat-button routerLink="/dashboard/tareas/bandeja"><mat-icon>open_in_new</mat-icon>Abrir el CRM</a>
      </header>

      <ol class="cw-pasos">
        <li><mat-icon>link</mat-icon><div><b>1. Vincula</b><span>Correo con contraseña de aplicación; WhatsApp con el código QR, como WhatsApp Web.</span></div></li>
        <li><mat-icon>sync</mat-icon><div><b>2. Se sincroniza</b><span>El correo se revisa cada 2 minutos (entrada y enviados); WhatsApp llega al instante.</span></div></li>
        <li><mat-icon>handshake</mat-icon><div><b>3. Gestiona en el CRM</b><span>Por responder, vencidos, compromisos y tareas, con resumen de IA si lo activas.</span></div></li>
        <li><mat-icon>group_add</mat-icon><div><b>4. Comparte</b><span>Da acceso para <b>ver</b> o para <b>gestionar</b> a quien te ayude; lo quitas cuando quieras.</span></div></li>
      </ol>

      <section class="cw-guias" aria-label="Cómo vincular cada cuenta">
        <h3>Cómo vincular cada cuenta</h3>
        @for (g of guias; track g.clave) {
          <article class="cw-guia" [class.cw-guia--abierta]="abierta() === g.clave">
            <button type="button" class="cw-guia__cab" (click)="alternar(g.clave)" [attr.aria-expanded]="abierta() === g.clave">
              <mat-icon>{{ g.icono }}</mat-icon><span>{{ g.titulo }}</span>
              <mat-icon class="cw-guia__flecha">expand_more</mat-icon>
            </button>
            @if (abierta() === g.clave) {
              <ol class="cw-guia__pasos">
                @for (p of g.pasos; track $index) { <li>{{ p }}</li> }
              </ol>
              @if (g.enlace) { <a class="cw-enlace" [href]="g.enlace.url" target="_blank" rel="noopener">{{ g.enlace.texto }}</a> }
            }
          </article>
        }
        <p class="cw-nota"><mat-icon>shield</mat-icon><span>La plataforma <b>solo lee</b>: no envía correos ni mensajes desde tus cuentas, y leer
          no marca nada como leído. Respondes desde tu correo o tu celular y la respuesta aparece en el CRM.</span></p>
      </section>

      <h3 class="cw-sub">Mis cuentas y accesos</h3>
      <app-bandeja-cuentas />
    </section>
  `,
  styles: [`
    :host { display: block; }
    .cw { display: flex; flex-direction: column; gap: 14px; }
    .cw-intro { display: flex; gap: 14px; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; padding: 16px;
      border-radius: 16px; border: 1px solid var(--border); background: var(--surface); }
    .cw-intro__texto { flex: 1 1 320px; min-width: 0; }
    .cw-intro h2 { display: flex; align-items: center; gap: 8px; margin: 0 0 6px; font-size: 18px; }
    .cw-intro p { margin: 0; color: var(--text-2); font-size: 14px; line-height: 1.5; }
    .cw-pasos { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); gap: 10px; }
    .cw-pasos li { display: flex; gap: 10px; padding: 12px; border-radius: 14px; border: 1px solid var(--border); background: var(--surface); }
    .cw-pasos mat-icon { flex: none; width: 36px; height: 36px; font-size: 20px; display: grid; place-items: center; border-radius: 10px;
      background: var(--info-bg); color: var(--info-fg); }
    .cw-pasos div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .cw-pasos span { font-size: 13px; color: var(--muted); line-height: 1.4; }
    .cw-guias { display: flex; flex-direction: column; gap: 8px; }
    .cw-guias h3, .cw-sub { margin: 4px 0 0; font-size: 15px; }
    .cw-guia { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); overflow: hidden; }
    .cw-guia__cab { width: 100%; display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 0; background: transparent;
      color: var(--text); font: 700 14px var(--font-sans); cursor: pointer; text-align: left; }
    .cw-guia__cab span { flex: 1; }
    .cw-guia__flecha { transition: transform .15s; }
    .cw-guia--abierta .cw-guia__flecha { transform: rotate(180deg); }
    .cw-guia__pasos { margin: 0; padding: 0 16px 10px 40px; display: flex; flex-direction: column; gap: 4px; font-size: 13.5px; color: var(--text-2); }
    .cw-enlace { display: inline-block; margin: 0 0 12px 40px; color: var(--link); font-weight: 700; font-size: 13.5px; }
    .cw-nota { display: flex; gap: 8px; margin: 0; padding: 10px 12px; border-radius: 12px; background: var(--ok-bg); color: var(--ok-fg); font-size: 13px; }
    .cw-nota mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
  `],
})
export class CorreoWhatsappConfigComponent {
  readonly abierta = signal<string | null>(null);

  readonly guias: Guia[] = [
    {
      clave: 'GMAIL', titulo: 'Gmail o Google Workspace', icono: 'mail',
      pasos: [
        'Activa la verificación en 2 pasos en tu cuenta de Google (si no la tienes).',
        'Abre «Contraseñas de aplicaciones», ponle un nombre (por ejemplo, TuApo) y copia la contraseña de 16 letras.',
        'Aquí abajo pulsa «Vincular mi correo», elige Gmail, escribe tu correo y pega esa contraseña (no la de siempre).',
      ],
      enlace: { texto: 'Crear la contraseña de aplicación en Google', url: 'https://myaccount.google.com/apppasswords' },
    },
    {
      clave: 'OUTLOOK', titulo: 'Outlook, Hotmail o Microsoft 365', icono: 'mail',
      pasos: [
        'Activa la verificación en dos pasos en tu cuenta Microsoft.',
        'En «Opciones de seguridad avanzadas» crea una contraseña de aplicación y cópiala.',
        'Pulsa «Vincular mi correo», elige Outlook y pega esa contraseña. Si tu empresa bloquea IMAP, pídele a sistemas que lo habilite.',
      ],
      enlace: { texto: 'Crear la contraseña de aplicación en Microsoft', url: 'https://account.live.com/proofs/AppPassword' },
    },
    {
      clave: 'IMAP', titulo: 'Correo de la empresa (otro servidor)', icono: 'dns',
      pasos: [
        'Pide a sistemas el servidor IMAP, el puerto (normalmente 993 con SSL) y tu usuario.',
        'Pulsa «Vincular mi correo», elige «Otro (hosting de la empresa)» y llena esos datos con tu contraseña.',
        'Antes de guardar se prueba la conexión: si no entra, te dice por qué.',
      ],
    },
    {
      clave: 'WHATSAPP', titulo: 'WhatsApp (personal o Business)', icono: 'qr_code_2',
      pasos: [
        'Pulsa «Vincular mi WhatsApp»: aparece un código QR.',
        'En tu celular abre WhatsApp › Ajustes (o los tres puntos) › Dispositivos vinculados › Vincular un dispositivo.',
        'Escanea el QR. Si no puedes escanear, pulsa «Vincula con un código», escribe tu número con indicativo (57…) y digita en el celular el código de 8 letras.',
        'Tu celular sigue igual. Para vincular otro número, repite con ese otro celular.',
      ],
    },
    {
      clave: 'COMPARTIR', titulo: 'Compartir una cuenta con mi equipo', icono: 'group_add',
      pasos: [
        'En la tarjeta de la cuenta pulsa «Compartir» y busca a la persona.',
        'Elige «Ver» (solo consulta) o «Gestionar» (cambia estados, anota y cierra compromisos, crea tareas).',
        'Esa persona la verá en su CRM, en el selector de bandejas de arriba. Todo lo que haga queda en el historial con su nombre.',
        'Para quitar el acceso, vuelve a «Compartir» y pulsa el ícono de quitar.',
      ],
    },
  ];

  alternar(clave: string): void {
    this.abierta.update(a => a === clave ? null : clave);
  }
}
