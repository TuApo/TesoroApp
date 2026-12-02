import { ChangeDetectionStrategy, Component, OnInit, inject, signal, computed } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';
import { BandejaApiService } from '../bandeja-api.service';
import { BandejaEstadoService } from '../bandeja-estado.service';
import { AccesoSupervision, Cuenta, PropositoCuenta } from '../bandeja.models';
import { cuando, escapar, fechaHora } from '../bandeja-ui';
import { mensajeError } from '../../utils/tareas-ui';
import { VincularDialogComponent, VincularData } from './vincular-dialog.component';
import { CompartirDialogComponent, CompartirData } from './compartir-dialog.component';
import { ClaveAppData, ClaveAppDialogComponent, PasosClaveGoogleComponent } from './clave-app-dialog.component';
import { PROPOSITOS, dia } from '../peticiones/peticiones-ui';
import { RouterLink } from '@angular/router';
import { AvisoDialogComponent, AvisoDialogData } from '@/app/shared/components/confirm-dialog/confirm-dialog.component';

type CampoBooleano = 'analisis_ia' | 'incluir_grupos' | 'transcribir_audios' | 'radicar_peticiones';

/**
 * Cuentas vinculadas (correo y WhatsApp), sus ajustes, con quién las comparto, las que me
 * compartieron y quién ha abierto mi bandeja. Vive en la Bandeja y en Configuración ›
 * Correo y WhatsApp (las dos proveen BandejaEstadoService).
 * Buzones de área: propósito (Cartera/Jurídico/General), «radicar todo como petición» y el
 * estado PENDIENTE_CLAVE (registrado sin contraseña de aplicación; no se revisa hasta ponerla).
 */
@Component({
  selector: 'app-bandeja-cuentas',
  standalone: true,
  imports: [RouterLink, MatIconModule, MatButtonModule, MatTooltipModule, MatProgressSpinnerModule, PasosClaveGoogleComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!estado.supervisando()) {
      <section class="cu-nuevo">
        <button type="button" class="tarjeta cu-opcion" (click)="vincular('CORREO')">
          <mat-icon data-canal="CORREO">mail</mat-icon>
          <span><strong>Vincular mi correo</strong><small>Gmail, Outlook o el correo de la empresa; también el buzón de un área (Cartera, Jurídico). Solo lectura, con contraseña de aplicación.</small></span>
        </button>
        <button type="button" class="tarjeta cu-opcion" (click)="vincular('WHATSAPP')">
          <mat-icon data-canal="WHATSAPP">qr_code_2</mat-icon>
          <span><strong>Vincular mi WhatsApp</strong><small>Con código QR, como WhatsApp Web. Tu celular sigue igual; la plataforma no envía nada.</small></span>
        </button>
      </section>
    }

    @if (error()) { <div class="error"><mat-icon>error</mat-icon>{{ error() }}</div> }
    @if (cargando()) { <div class="centro"><mat-spinner diameter="34" /></div> }
    <div class="cu-lista">
      @for (c of cuentas(); track c.id) {
        <article class="tarjeta cu">
          <header class="cu-cab">
            <mat-icon [attr.data-canal]="c.canal">{{ c.canal === 'CORREO' ? 'mail' : 'chat' }}</mat-icon>
            <div class="cu-tit">
              <strong class="ellipsis">{{ c.etiqueta || c.direccion || (c.canal === 'WHATSAPP' ? 'WhatsApp (sin vincular)' : 'Correo') }}</strong>
              <span class="muted ellipsis">{{ c.direccion }} @if (c.servidores) { · {{ c.servidores.imap }} }</span>
            </div>
            <div class="cu-chips">
              <span class="chip" [attr.data-tono]="tono(c.estado)">{{ textoEstado(c.estado) }}</span>
              @if (c.proposito && propositos[c.proposito]; as p) {
                <span class="chip" data-tono="violeta" matTooltip="Buzón de área"><mat-icon>{{ p.icono }}</mat-icon>{{ p.texto }}</span>
              }
              @if (c.radicar_peticiones) { <span class="chip" data-tono="info"><mat-icon>gavel</mat-icon>Radica peticiones</span> }
              @if (c.compartida_con) {
                <span class="chip" data-tono="info" [matTooltip]="'Compartida con ' + c.compartida_con + (c.compartida_con === 1 ? ' persona' : ' personas')">
                  <mat-icon>group</mat-icon>{{ c.compartida_con }}</span>
              }
            </div>
          </header>
          @if (c.estado === 'PENDIENTE_CLAVE') {
            <div class="cu-pendiente">
              <strong><mat-icon>key_off</mat-icon>{{ c.proveedor === 'GMAIL' ? 'Falta la contraseña de aplicación de Google' : 'Falta la contraseña del correo' }}</strong>
              @if (c.proveedor === 'GMAIL' && !estado.supervisando()) {
                <app-pasos-clave-google [correo]="c.direccion" [enTarjeta]="true" />
              }
              <p class="cu-pend-nota"><mat-icon>pause_circle</mat-icon>
                <span>Mientras tanto no se revisa este buzón.@if (c.tiene_clave) { Hay una contraseña guardada sin probar: vuelve a ponerla para conectar. }</span></p>
              @if (!estado.supervisando()) {
                <button mat-flat-button class="btn-chico" (click)="ponerClave(c)"><mat-icon>key</mat-icon>Poner contraseña de aplicación</button>
              }
            </div>
          }
          @if (c.ultimo_error) { <p class="cu-err"><mat-icon>warning</mat-icon>{{ c.ultimo_error }}</p> }
          <dl class="cu-datos">
            <div><dt>Última sincronización</dt><dd>{{ c.ultimo_ok_en ? cuando(c.ultimo_ok_en) : '—' }}</dd></div>
            <div><dt>Mensajes importados</dt><dd>{{ c.mensajes_importados }}</dd></div>
            <div><dt>Desde</dt><dd>{{ c.sincronizar_desde || '—' }}</dd></div>
            <div><dt>Aviso aceptado</dt><dd>{{ fechaHora(c.aviso_aceptado_en) }}</dd></div>
          </dl>
          @if (!estado.supervisando()) {
            <div class="cu-ajustes">
              <label><input type="checkbox" [checked]="c.analisis_ia" [disabled]="ajustando() === c.id" (change)="alternar(c, 'analisis_ia', $event)" /> Analizar con IA</label>
              @if (c.canal === 'WHATSAPP') {
                <label><input type="checkbox" [checked]="c.incluir_grupos" [disabled]="ajustando() === c.id" (change)="alternar(c, 'incluir_grupos', $event)" /> Incluir grupos</label>
                <label><input type="checkbox" [checked]="c.transcribir_audios" [disabled]="ajustando() === c.id" (change)="alternar(c, 'transcribir_audios', $event)" /> Transcribir notas de voz</label>
              }
              @if (c.canal === 'CORREO') {
                <label class="cu-uso">Uso del buzón
                  <select [disabled]="ajustando() === c.id" (change)="cambiarProposito(c, $event)" aria-label="Uso del buzón">
                    <option value="" [selected]="!c.proposito">Personal</option>
                    @for (p of opcionesProposito; track p.clave) { <option [value]="p.clave" [selected]="c.proposito === p.clave">{{ p.texto }}</option> }
                  </select>
                </label>
                <label><input type="checkbox" [checked]="!!c.radicar_peticiones" [disabled]="ajustando() === c.id" (change)="alternar(c, 'radicar_peticiones', $event)" />
                  Radicar todo lo que llegue como petición</label>
              }
            </div>
            <div class="acciones">
              @if (c.canal === 'WHATSAPP' && c.estado !== 'CONECTADO') {
                <button mat-flat-button class="btn-chico" (click)="revincular(c)"><mat-icon>qr_code_2</mat-icon>Vincular de nuevo</button>
              } @else if (c.estado !== 'PENDIENTE_CLAVE') {
                <button mat-stroked-button class="btn-chico" (click)="sincronizar(c)" [disabled]="ocupado() === c.id">
                  <mat-icon>sync</mat-icon>{{ c.canal === 'CORREO' ? 'Revisar ahora' : 'Reconectar' }}</button>
              }
              <!-- En PENDIENTE_CLAVE «Cambiar contraseña» se vuelve el botón «Poner contraseña de aplicación» del aviso de arriba. -->
              @if (c.canal === 'CORREO' && c.estado !== 'PENDIENTE_CLAVE') {
                <button mat-stroked-button class="btn-chico" (click)="cambiarClave(c)"><mat-icon>key</mat-icon>Cambiar contraseña</button>
              }
              @if (c.radicar_peticiones) {
                <a mat-stroked-button class="btn-chico" [routerLink]="['/dashboard/tareas/bandeja/peticiones']" [queryParams]="{ cuenta: c.id }">
                  <mat-icon>gavel</mat-icon>Ver peticiones</a>
              }
              <button mat-stroked-button class="btn-chico" (click)="compartir(c)"><mat-icon>group_add</mat-icon>Compartir</button>
              <button mat-button class="btn-chico cu-quitar" (click)="desvincular(c)"><mat-icon>link_off</mat-icon>Desvincular</button>
            </div>
          }
        </article>
      } @empty {
        @if (!cargando()) {
          <div class="vacio"><mat-icon>link</mat-icon><p>{{ estado.supervisando() ? 'Esta persona no tiene cuentas vinculadas.' : 'Todavía no vinculas ninguna cuenta.' }}</p></div>
        }
      }
    </div>

    @if (!estado.supervisando()) {
      <section class="tarjeta">
        <h3><mat-icon>group</mat-icon>Compartidas conmigo</h3>
        <p class="muted cu-nota">Cuentas de otras personas que te dieron acceso. Las ves en el CRM, en el selector de bandejas.
          @if (hayPorRol()) { Como administrador ves también todos los buzones de área (cartera, jurídico…), de cualquier empresa. }</p>
        <ul class="cu-accesos">
          @for (c of compartidas(); track c.id) {
            <li>
              <mat-icon [attr.data-canal]="c.canal" class="cu-mini">{{ c.canal === 'CORREO' ? 'mail' : 'chat' }}</mat-icon>
              <b>{{ c.etiqueta || c.direccion }}</b>
              @if (c.etiqueta && c.direccion) { <span class="muted cu-dir">{{ c.direccion }}</span> }
              <span class="muted">de {{ c.dueno_nombre }}</span>
              <span class="chip" [attr.data-tono]="c.nivel === 'GESTIONAR' ? 'ok' : 'neutro'">{{ c.nivel === 'GESTIONAR' ? 'Gestionar' : 'Ver' }}</span>
              @if (c.proposito && propositos[c.proposito]; as p) {
                <span class="chip" data-tono="violeta"><mat-icon>{{ p.icono }}</mat-icon>{{ p.texto }}</span>
              }
              @if (c.por_rol) { <span class="chip" data-tono="info" matTooltip="Lo ves por ser administrador: es un buzón de la empresa"><mat-icon>admin_panel_settings</mat-icon>Admin</span> }
              @if (c.estado !== 'CONECTADO') { <span class="chip" [attr.data-tono]="tono(c.estado)">{{ textoEstado(c.estado) }}</span> }
              <span class="cu-acciones-fila">
                @if (c.puede_clave && c.canal === 'CORREO' && c.estado !== 'CONECTADO') {
                  <button mat-flat-button class="btn-chico" (click)="ponerClave(c)"><mat-icon>key</mat-icon>Poner contraseña</button>
                }
                <a class="cu-abrir" [routerLink]="['/dashboard/tareas/bandeja']" [queryParams]="{ compartida: c.id }">Abrir en el CRM</a>
              </span>
            </li>
          } @empty { <li class="muted">Nadie te ha compartido una cuenta.</li> }
        </ul>
      </section>
    }

    <section class="tarjeta">
      <h3><mat-icon>policy</mat-icon>{{ estado.supervisando() ? 'Accesos de supervisión a esta bandeja' : 'Accesos a mi bandeja' }}</h3>
      <p class="muted cu-nota">ADMIN y GERENCIA pueden consultar tu bandeja; cada consulta queda aquí.</p>
      <ul class="cu-accesos">
        @for (a of accesos(); track $index) {
          <li><time>{{ fechaHora(a.creado_en) }}</time><b>{{ a.supervisor_nombre }}</b><span class="muted">({{ a.supervisor_rol }})</span>
            abrió {{ recurso(a.recurso) }}@if (a.detalle) { «{{ a.detalle }}» }</li>
        } @empty { <li class="muted">Nadie ha abierto tu bandeja.</li> }
      </ul>
    </section>
  `,
  styleUrls: ['../bandeja-comun.css'],
  styles: [`
    :host { display: flex; flex-direction: column; gap: 12px; }
    .cu-nuevo { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 10px; }
    .cu-opcion { display: flex; gap: 12px; align-items: center; text-align: left; cursor: pointer; font-family: var(--font-sans); color: var(--text); }
    .cu-opcion:hover { border-color: var(--primary); box-shadow: var(--ring); }
    .cu-opcion > mat-icon, .cu-cab > mat-icon { flex: none; width: 44px; height: 44px; font-size: 26px; display: grid; place-items: center; border-radius: 14px;
      background: var(--info-bg); color: var(--info-fg); }
    mat-icon[data-canal="WHATSAPP"] { background: var(--ok-bg) !important; color: var(--ok-fg) !important; }
    .cu-opcion span { display: flex; flex-direction: column; gap: 3px; }
    .cu-opcion small { color: var(--muted); font-size: 12.5px; line-height: 1.35; }
    .cu-lista { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr)); gap: 10px; }
    .cu { display: flex; flex-direction: column; gap: 10px; }
    /* Con propósito y «Radica peticiones» los chips no caben al lado del título: bajan a otra línea. */
    .cu-cab { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
    .cu-tit { flex: 1 1 160px; min-width: 0; display: flex; flex-direction: column; }
    .cu-chips { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; margin-left: auto; min-width: 0; }
    .cu-pendiente { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 12px; background: var(--warn-bg);
      border: 1px solid var(--warn-border); color: var(--text); }
    .cu-pendiente > strong { display: flex; align-items: center; gap: 6px; color: var(--warn-fg); font-size: 14px; font-weight: 800; }
    .cu-pendiente > strong mat-icon { flex: none; font-size: 20px; width: 20px; height: 20px; }
    .cu-pend-nota { display: flex; gap: 6px; align-items: flex-start; margin: 0; font-size: 12.5px; font-weight: 650; color: var(--text-2); }
    .cu-pend-nota mat-icon { flex: none; font-size: 17px; width: 17px; height: 17px; }
    .cu-pendiente button { align-self: flex-start; max-width: 100%; }
    .cu-uso { gap: 8px; }
    .cu-uso select { height: 32px; max-width: 100%; min-width: 0; border-radius: 8px; border: 1px solid var(--border-strong); padding: 0 8px;
      background: var(--surface); color: var(--text); font: 650 13px var(--font-sans); cursor: pointer; }
    .cu-uso select:disabled, .cu-ajustes input:disabled { cursor: progress; opacity: .6; }
    .cu-err { display: flex; gap: 6px; margin: 0; padding: 8px 10px; border-radius: 10px; background: var(--danger-bg); color: var(--danger-fg); font-size: 13px; }
    .cu-err mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
    .cu-datos { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 12px; margin: 0; }
    .cu-datos dt { font-size: 11.5px; font-weight: 750; color: var(--muted); }
    .cu-datos dd { margin: 0; font-size: 13.5px; font-weight: 650; color: var(--text); }
    .cu-ajustes { display: flex; flex-wrap: wrap; gap: 14px; font-size: 13.5px; font-weight: 650; color: var(--text); }
    .cu-ajustes label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
    .cu-ajustes input { flex: none; width: 17px; height: 17px; }
    .cu-quitar { color: var(--danger-fg) !important; }
    .cu-nota { margin: -4px 0 8px; font-size: 13px; }
    .cu-accesos { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: 13.5px; max-height: 320px; overflow-y: auto; }
    .cu-accesos li { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; }
    .cu-accesos time { font-size: 12px; color: var(--muted); font-weight: 700; min-width: 120px; }
    .cu-accesos li { align-items: center; }
    .cu-mini { font-size: 18px; width: 18px; height: 18px; color: var(--info-fg); }
    .cu-mini[data-canal="WHATSAPP"] { color: var(--ok-fg); }
    .cu-abrir { color: var(--link); font-weight: 700; }
    .cu-acciones-fila { margin-left: auto; display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    /* El área táctil de 48 px del botón (más alta que la fila de 34 px) desbordaba la lista y sacaba una barra de scroll. */
    :host ::ng-deep .cu-acciones-fila .mat-mdc-button-touch-target { height: 100%; }
    .cu-dir { font-size: 12.5px; overflow-wrap: anywhere; }
  `],
})
export class CuentasComponent implements OnInit {
  private readonly api = inject(BandejaApiService);
  readonly estado = inject(BandejaEstadoService);
  private readonly dialog = inject(MatDialog);
  private readonly snack = inject(MatSnackBar);

  readonly cuentas = signal<Cuenta[]>([]);
  readonly accesos = signal<AccesoSupervision[]>([]);
  readonly compartidas = signal<Cuenta[]>([]);
  /** Algún buzón llega por ser administrador (buzones de área), no porque lo compartieran. */
  readonly hayPorRol = computed(() => this.compartidas().some(c => c.por_rol));
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly ocupado = signal<string | null>(null);
  /** Cuenta con un ajuste en vuelo (sus casillas y el select quedan deshabilitados). */
  readonly ajustando = signal<string | null>(null);
  readonly cuando = cuando;
  readonly fechaHora = fechaHora;
  readonly propositos: Record<string, { texto: string; icono: string } | undefined> = PROPOSITOS;
  readonly opcionesProposito = (Object.keys(PROPOSITOS) as PropositoCuenta[]).map(clave => ({ clave, texto: PROPOSITOS[clave].texto }));

  ngOnInit(): void { void this.cargar(); }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    const usuario = this.estado.supervisando() ? this.estado.usuario() : null;
    try {
      const [c, a, k] = await Promise.all([this.api.cuentas(usuario), this.api.accesos(usuario),
        usuario ? Promise.resolve([] as Cuenta[]) : this.api.compartidas()]);
      this.cuentas.set(c);
      this.accesos.set(a);
      this.compartidas.set(k);
    } catch (e) {
      this.error.set(mensajeError(e, 'No se pudieron cargar las cuentas.'));
    } finally {
      this.cargando.set(false);
    }
  }

  async vincular(canal: 'CORREO' | 'WHATSAPP', cuenta?: Cuenta): Promise<void> {
    // maxWidth: el 80vw por defecto de MatDialog dejaba el formulario desbordado a 390 px.
    const ref = this.dialog.open<VincularDialogComponent, VincularData, Cuenta | boolean>(VincularDialogComponent, {
      data: { canal, cuenta }, width: 'min(620px, 96vw)', maxWidth: '96vw', autoFocus: false, disableClose: canal === 'WHATSAPP',
    });
    const r = await firstValueFrom(ref.afterClosed());
    if (r) {
      const sinClave = typeof r === 'object' && r.estado === 'PENDIENTE_CLAVE';
      this.snack.open(canal === 'WHATSAPP' ? 'WhatsApp en proceso de vinculación'
        : sinClave ? 'Buzón registrado: falta la contraseña de aplicación para empezar a revisarlo'
        : 'Correo vinculado: los mensajes empiezan a llegar en un momento', undefined, { duration: 4000 });
    }
    await this.cargar();
    void this.estado.refrescar();
  }

  revincular(c: Cuenta): void { void this.vincular('WHATSAPP', c); }

  async compartir(c: Cuenta): Promise<void> {
    const ref = this.dialog.open<CompartirDialogComponent, CompartirData>(CompartirDialogComponent, {
      data: { cuenta: c }, width: 'min(620px, 96vw)', maxWidth: '96vw', autoFocus: false,
    });
    await firstValueFrom(ref.afterClosed());
    await this.cargar();
  }

  /** PATCH de la cuenta; refresca la tarjeta con la respuesta. Devuelve si se guardó (para devolver el control si no). */
  async ajustar(c: Cuenta, b: Record<string, unknown>): Promise<boolean> {
    this.ajustando.set(c.id);
    try {
      const nueva = await this.api.ajustarCuenta(c.id, b);
      // Se mezcla con la anterior: la respuesta del PATCH puede no traer campos de la lista (compartida_con).
      this.cuentas.update(l => l.map(x => x.id === c.id ? { ...x, ...nueva } : x));
      return true;
    } catch (e) {
      this.snack.open(mensajeError(e), 'Cerrar', { duration: 4500 });
      return false;
    } finally {
      this.ajustando.set(null);
    }
  }

  /** Casillas de la tarjeta. Si el servidor no acepta el cambio, la casilla vuelve a como estaba. */
  async alternar(c: Cuenta, campo: CampoBooleano, ev: Event): Promise<void> {
    const el = ev.target as HTMLInputElement;
    const valor = el.checked;
    if (campo === 'radicar_peticiones' && valor && !(await this.confirmarRadicar(c))) {
      el.checked = false;
      return;
    }
    if (!(await this.ajustar(c, { [campo]: valor }))) { el.checked = !valor; return; }
    if (campo === 'radicar_peticiones') {
      this.snack.open(valor ? 'Listo: lo que llegue (y lo ya sincronizado) queda radicado como petición' : 'Este buzón ya no radica peticiones nuevas',
        undefined, { duration: 4000 });
    }
  }

  /** «Uso del buzón»: '' = personal (el servidor lo guarda como NULL). */
  async cambiarProposito(c: Cuenta, ev: Event): Promise<void> {
    const el = ev.target as HTMLSelectElement;
    if (!(await this.ajustar(c, { proposito: el.value || '' }))) el.value = c.proposito ?? '';
  }

  private async confirmarRadicar(c: Cuenta): Promise<boolean> {
    const ya = c.mensajes_importados ? ` (${c.mensajes_importados} ${c.mensajes_importados === 1 ? 'mensaje importado' : 'mensajes importados'})` : '';
    const ref = this.dialog.open<AvisoDialogComponent, AvisoDialogData, boolean>(AvisoDialogComponent, {
      data: {
        icono: 'info', titulo: 'Radicar como peticiones',
        html: `Desde ahora, cada correo que llegue a <b>${escapar(c.direccion || c.etiqueta || 'este buzón')}</b> queda radicado como petición,
               con término en días hábiles y seguimiento de la respuesta.<br><br>
               También se radica <b>lo que ya está sincronizado</b> en este buzón${ya}. Los correos masivos (boletines, notificaciones automáticas)
               no se radican.`,
        textoConfirmar: 'Activar', textoCancelar: 'Cancelar',
      },
      autoFocus: false, maxWidth: '96vw',
    });
    return !!(await firstValueFrom(ref.afterClosed()));
  }

  /** Poner la contraseña de aplicación (cuenta PENDIENTE_CLAVE) o cambiarla: el servidor la prueba antes de guardarla. */
  async ponerClave(c: Cuenta): Promise<void> {
    const conectando = c.estado === 'PENDIENTE_CLAVE' || !c.ultimo_ok_en;
    const ref = this.dialog.open<ClaveAppDialogComponent, ClaveAppData, Cuenta>(ClaveAppDialogComponent, {
      data: { cuenta: c }, width: 'min(560px, 96vw)', maxWidth: '96vw', autoFocus: false,
    });
    const nueva = await firstValueFrom(ref.afterClosed());
    if (!nueva) return;
    this.cuentas.update(l => l.map(x => x.id === c.id ? { ...x, ...nueva } : x));
    if (conectando) {
      const n = diasHastaHoy(nueva.sincronizar_desde);
      this.snack.open(n ? `Conectada: trayendo los correos de los últimos ${n} días` : 'Conectada: trayendo los correos', undefined, { duration: 4500 });
    } else {
      this.snack.open('Contraseña actualizada', undefined, { duration: 2500 });
    }
    await this.cargar();
    void this.estado.refrescar();
  }

  async sincronizar(c: Cuenta): Promise<void> {
    this.ocupado.set(c.id);
    try {
      const r = await this.api.reintentar(c.id);
      this.snack.open(r.nuevos != null ? `${r.nuevos} mensaje(s) nuevo(s)` : 'Reconectando…', undefined, { duration: 2500 });
      await this.cargar();
      void this.estado.refrescar();
    } catch (e) {
      this.snack.open(mensajeError(e), 'Cerrar', { duration: 4500 });
    } finally {
      this.ocupado.set(null);
    }
  }

  cambiarClave(c: Cuenta): Promise<void> { return this.ponerClave(c); }

  async desvincular(c: Cuenta): Promise<void> {
    const ref = this.dialog.open(AvisoDialogComponent, {
      data: {
        icono: 'warning', titulo: 'Desvincular cuenta',
        html: `Se deja de sincronizar <b>${escapar(c.direccion || c.etiqueta || c.canal)}</b>. Las conversaciones, compromisos y tareas que ya están en
               la bandeja <b>se conservan</b> (para borrarlas también, desvincula y luego pide a un administrador que las elimine).`,
        textoConfirmar: 'Desvincular', textoCancelar: 'Cancelar',
      },
      autoFocus: false,
    });
    if (!(await firstValueFrom(ref.afterClosed()))) return;
    try {
      await this.api.desvincular(c.id, false);
      this.snack.open('Cuenta desvinculada', undefined, { duration: 2500 });
      await this.cargar();
      void this.estado.refrescar();
    } catch (e) {
      this.snack.open(mensajeError(e), 'Cerrar', { duration: 4500 });
    }
  }

  tono(e: string): string {
    return e === 'CONECTADO' ? 'ok' : e === 'ESPERANDO_QR' || e === 'CONECTANDO' || e === 'PENDIENTE' || e === 'PENDIENTE_CLAVE' ? 'aviso' : 'peligro';
  }

  textoEstado(e: string): string {
    return ({ CONECTADO: 'Conectada', ESPERANDO_QR: 'Esperando el QR', CONECTANDO: 'Conectando', PENDIENTE: 'Pendiente',
      PENDIENTE_CLAVE: 'Falta la contraseña', ERROR: 'Con error', DESCONECTADO: 'Desconectada', EXPIRADO: 'QR vencido' } as Record<string, string>)[e] ?? e;
  }

  recurso(r: string): string {
    return ({ HILO: 'la conversación', LISTA: 'la lista de conversaciones', RESUMEN: 'el resumen', CUENTAS: 'las cuentas',
      COMPROMISOS: 'los compromisos', CONTACTOS: 'los contactos', CONTACTO: 'el contacto', ADJUNTO: 'el adjunto',
      MENSAJE: 'el correo original', ACCESOS: 'los accesos', COMPROMISO: 'el compromiso' } as Record<string, string>)[r] ?? r.toLowerCase();
  }
}

/** Días entre `sincronizar_desde` (YYYY-MM-DD, día local) y hoy; null si no hay fecha. */
function diasHastaHoy(desde: string | null | undefined): number | null {
  const d = dia(desde);
  if (isNaN(d.getTime())) return null;
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  const n = Math.round((hoy.getTime() - d.getTime()) / 86_400_000);
  return n > 0 ? n : null;
}
