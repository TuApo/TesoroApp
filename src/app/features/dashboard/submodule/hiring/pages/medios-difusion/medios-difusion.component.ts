import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { Observable, firstValueFrom } from 'rxjs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import Swal from 'sweetalert2';
import { environment } from '@/environments/environment';

/**
 * Medios de difusión (26-nov-2026): cada oficina vincula un WhatsApp por QR y ese número avisa a
 * las personas de esa oficina: cuenta creada («listo para entrevista»), contrato enviado a firmar
 * y recordatorios de firma (12:00 y 17:00). API: ms-seguimiento /api/v1/seguimiento/difusion.
 */

interface OficinaResumen {
  oficina: string; vinculado: boolean; activo?: boolean; numero?: string | null; estado?: string | null;
  telefono_prueba?: string | null; enviados_24h: number; pendientes: number; problemas_24h: number;
}
interface Resumen {
  activa: boolean; recordatorio_dias: number; recordatorio_max: number; enlace: string; oficinas: OficinaResumen[];
  sms_activo: boolean; sms_proveedor: string | null;
}
interface Canal {
  oficina: string; cuenta_id: string; activo: boolean; numero: string | null; estado: string | null;
  telefono_prueba: string | null; qr?: string | null; error?: string | null;
}
interface Plantilla {
  evento: string; texto: string; activa: boolean; propia: boolean; texto_general: string | null;
  texto_sms: string | null; sms_respaldo: boolean;
  paso?: number; etapa?: string; titulo?: string; cuando?: string; variables?: string[];
}
interface PreviaSms { texto: string; caracteres: number; partes: number }
interface Envio {
  id: number; evento: string; canal: 'WHATSAPP' | 'SMS'; nombre: string | null; cedula: string | null; telefono: string | null; texto: string | null;
  estado: string; detalle: string | null; creado_en: string; enviado_en: string | null; intentos: number;
}
interface ParaLlamar { cedula: string; nombre: string; telefono: string; recordatorios: number; ultimo: string; correo: string }

const EVENTO: Record<string, { titulo: string; cuando: string; icono: string }> = {
  CUENTA_CREADA: { titulo: 'Listo para entrevista', cuando: 'Cuando la persona termina la primera parte del formulario y se le crea la cuenta.', icono: 'how_to_reg' },
  CONTRATO_ENVIADO: { titulo: 'Contrato enviado', cuando: 'En cuanto sale el correo para firmar el contrato.', icono: 'draw' },
  RECORDATORIO_FIRMA: { titulo: 'Recordatorio de firma', cuando: 'A las 12:00 y 17:00 a quien no ha firmado.', icono: 'alarm' },
  CONTRATO_FIRMADO: { titulo: 'Felicitación: quedó contratado', cuando: 'Solo cuando la persona ya firmó todos sus documentos.', icono: 'celebration' },
};

const ESTADO_ENVIO: Record<string, { texto: string; tono: 'ok' | 'mal' | 'aviso' | 'neutro' }> = {
  ENVIADO: { texto: 'Enviado', tono: 'ok' },
  PENDIENTE: { texto: 'En cola', tono: 'aviso' },
  SIN_CANAL: { texto: 'Sin WhatsApp de oficina', tono: 'mal' },
  SIN_TELEFONO: { texto: 'Sin celular', tono: 'mal' },
  SIN_WHATSAPP: { texto: 'Número sin WhatsApp', tono: 'mal' },
  FALLIDO: { texto: 'Falló', tono: 'mal' },
  APAGADO: { texto: 'Apagado', tono: 'neutro' },
  CANCELADO: { texto: 'Ya no hacía falta', tono: 'neutro' },
  DUPLICADA: { texto: 'Repetido', tono: 'neutro' },
};

@Component({
  selector: 'app-medios-difusion',
  standalone: true,
  imports: [FormsModule, MatIconModule, MatButtonModule, MatProgressSpinnerModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div class="md">
    <!-- Sin título propio: el nombre ya sale en la barra superior, y AccionesPaginaService escondía
         el bloque del título repetido subiendo hasta toda la pantalla (quedaba en blanco).
         data-acciones="propias": que no convierta esta cabecera en barra de acciones. -->
    <header class="md-cab" data-acciones="propias">
      <div>
        <p>El WhatsApp de cada oficina avisa a sus aspirantes y trabajadores. Se vincula leyendo un QR, igual que WhatsApp Web.</p>
      </div>
      @if (resumen(); as r) {
        <span class="md-chip" [class.ok]="r.activa" [class.mal]="!r.activa">
          <mat-icon>{{ r.activa ? 'toggle_on' : 'toggle_off' }}</mat-icon>
          {{ r.activa ? 'Difusión encendida' : 'Difusión apagada en general' }}
        </span>
        <span class="md-chip" [class.ok]="r.sms_activo && r.sms_proveedor" [class.neutro]="!(r.sms_activo && r.sms_proveedor)">
          <mat-icon>sms</mat-icon>
          {{ r.sms_activo && r.sms_proveedor ? 'SMS de respaldo por ' + r.sms_proveedor : r.sms_proveedor ? 'SMS conectado, apagado' : 'SMS sin proveedor' }}
        </span>
      }
    </header>

    @if (cargando()) {
      <div class="md-centro"><mat-spinner diameter="36" /></div>
    } @else if (error()) {
      <p class="md-error"><mat-icon>error</mat-icon>{{ error() }}</p>
      <button mat-stroked-button (click)="reintentarTodo()"><mat-icon>refresh</mat-icon>Reintentar</button>
    } @else {
      <div class="md-cuerpo">
        <nav class="md-lista" aria-label="Oficinas">
          <input class="md-buscar" type="search" placeholder="Buscar oficina" [(ngModel)]="filtro" name="filtro" />
          @for (o of oficinasFiltradas(); track o.oficina) {
            <button type="button" class="md-of" [class.sel]="o.oficina === sel()" (click)="elegir(o.oficina)">
              <span class="md-of-nom">{{ o.oficina }}</span>
              <span class="md-of-est">
                @if (!o.vinculado) { <span class="pt neutro"></span>Sin WhatsApp }
                @else if (o.estado !== 'CONECTADO') { <span class="pt mal"></span>Desconectado }
                @else if (!o.activo) { <span class="pt aviso"></span>Conectado, apagado }
                @else if (o.telefono_prueba) { <span class="pt aviso"></span>En prueba }
                @else { <span class="pt ok"></span>Enviando }
              </span>
              @if (o.pendientes || o.problemas_24h) {
                <span class="md-of-num">{{ o.pendientes ? o.pendientes + ' en cola' : '' }}{{ o.pendientes && o.problemas_24h ? ' · ' : '' }}{{ o.problemas_24h ? o.problemas_24h + ' sin enviar' : '' }}</span>
              }
            </button>
          }
        </nav>

        <section class="md-det">
          @if (!sel()) {
            <p class="md-vacio">Elige una oficina.</p>
          } @else {
            <h2>{{ sel() }}</h2>
            @if (incompleto()) {
              <p class="md-aviso"><mat-icon>sync_problem</mat-icon>Parte de la información no cargó (el servidor pidió esperar).
                <button mat-stroked-button (click)="elegir(sel()!)" [disabled]="ocupado()"><mat-icon>refresh</mat-icon>Reintentar</button></p>
            }

            <!-- Canal -->
            <div class="md-card">
              <h3><mat-icon>chat</mat-icon>WhatsApp de la oficina</h3>
              @let c = canal();
              @if (!c) {
                <p>Esta oficina todavía no tiene un WhatsApp. Usa un número de la oficina (no uno personal): desde él saldrán los avisos.</p>
                <button mat-flat-button (click)="vincular()" [disabled]="ocupado()"><mat-icon>qr_code_2</mat-icon>Vincular WhatsApp</button>
              } @else if (c.estado !== 'CONECTADO') {
                @if (c.qr) {
                  <p>En el celular de la oficina: WhatsApp › <b>Dispositivos vinculados</b> › <b>Vincular un dispositivo</b> y escanea:</p>
                  <div class="md-qr"><img [src]="c.qr" alt="Código QR para vincular el WhatsApp de la oficina" /></div>
                } @else if (c.estado === 'ESPERANDO_QR' || c.estado === 'CONECTANDO') {
                  <div class="md-centro"><mat-spinner diameter="32" /><span>Preparando el código…</span></div>
                } @else {
                  <p class="md-error"><mat-icon>link_off</mat-icon>{{ c.error || 'El WhatsApp de la oficina está desconectado.' }}</p>
                  <button mat-flat-button (click)="vincular()" [disabled]="ocupado()"><mat-icon>qr_code_2</mat-icon>Volver a vincular</button>
                }
              } @else {
                <div class="md-conectado">
                  <mat-icon>check_circle</mat-icon>
                  <div><b>Conectado</b> · +{{ c.numero }}</div>
                </div>
                <label class="md-check">
                  <input type="checkbox" [checked]="c.activo" (change)="cambiarActivo($any($event.target).checked)" [disabled]="ocupado()" />
                  Enviar avisos desde este número
                </label>
                <div class="md-prueba">
                  <label>Modo prueba: mandar todo a este celular (vacío = a cada persona)
                    <input inputmode="tel" placeholder="3001234567" [(ngModel)]="telPrueba" name="tp" />
                  </label>
                  <button mat-stroked-button (click)="guardarPrueba()" [disabled]="ocupado()">Guardar</button>
                </div>
                @if (c.telefono_prueba) {
                  <p class="md-aviso"><mat-icon>science</mat-icon>En prueba: todos los mensajes de {{ sel() }} van a {{ c.telefono_prueba }}, no a las personas.</p>
                }
              }
              @if (c) {
                <button mat-button class="md-quitar" (click)="desvincular()" [disabled]="ocupado()"><mat-icon>delete</mat-icon>Quitar este WhatsApp</button>
              }
              <p class="md-nota"><mat-icon>info</mat-icon>Para que WhatsApp no bloquee el número: se envía uno cada ~25 s, máximo 40 por hora y solo de 7:00 a 19:00. Lo que falte sale en la siguiente ventana. Lo que la gente responda no se guarda: llega al celular de la oficina.</p>
            </div>

            <!-- Mensajes -->
            <div class="md-card">
              <h3><mat-icon>route</mat-icon>Mensajes por momento del proceso</h3>
              <p class="md-nota"><mat-icon>info</mat-icon>Cada mensaje va amarrado a un momento del proceso y el sistema detecta solo cuándo ocurre: no hay que asignarlo a mano. Aquí eliges el texto, si se envía y el SMS de respaldo, para {{ sel() }} o para todas (texto general). Con [[Hola|Buen día]] se elige una al azar.</p>
              <ol class="md-linea">
                @for (p of plantillas(); track p.evento) {
                  <li [class.off]="!p.activa"><span class="md-paso">{{ p.paso ?? $index + 1 }}</span>
                    <span><small>{{ p.etapa }}</small><b>{{ p.titulo ?? evento(p.evento).titulo }}</b></span></li>
                }
              </ol>
              @for (p of plantillas(); track p.evento) {
                <article class="md-pl">
                  <div class="md-pl-cab">
                    <span class="md-paso">{{ p.paso ?? $index + 1 }}</span>
                    <mat-icon>{{ evento(p.evento).icono }}</mat-icon>
                    <div><b>{{ p.titulo ?? evento(p.evento).titulo }}</b><small><b>Se envía:</b> {{ p.cuando ?? evento(p.evento).cuando }}</small></div>
                    <label class="md-check"><input type="checkbox" [(ngModel)]="p.activa" [name]="'a' + p.evento" /> Activo</label>
                  </div>
                  @if (p.variables?.length) {
                    <div class="md-vars"><small>Toca un dato para agregarlo al mensaje:</small>
                      @for (v of p.variables; track v) {
                        <button type="button" class="md-var" (click)="p.texto = (p.texto || '') + '{' + v + '}'">{{ '{' + v + '}' }}</button>
                      }
                    </div>
                  }
                  <textarea rows="9" [(ngModel)]="p.texto" [name]="'t' + p.evento"></textarea>
                  <div class="md-sms">
                    <label class="md-check"><input type="checkbox" [(ngModel)]="p.sms_respaldo" [name]="'r' + p.evento" />
                      <mat-icon>sms</mat-icon> Si no sale por WhatsApp, enviar este SMS</label>
                    <textarea rows="3" [(ngModel)]="p.texto_sms" [name]="'s' + p.evento" [disabled]="!p.sms_respaldo"
                      placeholder="Texto corto, sin tildes ni emojis"></textarea>
                    <small class="md-cont" [class.mal]="(p.texto_sms?.length ?? 0) > 160">
                      {{ p.texto_sms?.length ?? 0 }} caracteres en la plantilla (con los datos puede crecer). Un SMS = 160; más largo cobra 2 o 3.
                    </small>
                    @if (previasSms()[p.evento]; as ps) {
                      <pre class="md-previa sms">{{ ps.texto }}</pre>
                      <small class="md-cont" [class.mal]="ps.partes > 1">Ejemplo: {{ ps.caracteres }} caracteres = {{ ps.partes }} SMS</small>
                    }
                  </div>
                  <div class="md-pl-acc">
                    @if (p.propia) { <span class="md-chip">Texto propio de {{ sel() }}</span> } @else { <span class="md-chip neutro">Texto general</span> }
                    <span class="md-sep"></span>
                    @if (p.propia) { <button mat-button (click)="restaurar(p)" [disabled]="ocupado()">Volver al general</button> }
                    <button mat-stroked-button (click)="previa(p)" [disabled]="ocupado()"><mat-icon>visibility</mat-icon>Ver ejemplo</button>
                    <button mat-flat-button (click)="guardar(p)" [disabled]="ocupado()">Guardar</button>
                  </div>
                  @if (previas()[p.evento]; as pv) { <pre class="md-previa">{{ pv }}</pre> }
                </article>
              }
            </div>

            <!-- Para llamar -->
            @if (paraLlamar().length) {
              <div class="md-card">
                <h3><mat-icon>call</mat-icon>Para llamar ({{ paraLlamar().length }})</h3>
                <p class="md-nota"><mat-icon>info</mat-icon>Recibieron todos los recordatorios y aún no firman.</p>
                <div class="md-tabla">
                  <table>
                    <thead><tr><th>Persona</th><th>Celular</th><th>Correo</th><th>Último aviso</th></tr></thead>
                    <tbody>
                      @for (l of paraLlamar(); track l.cedula) {
                        <tr><td>{{ l.nombre }}<small>{{ l.cedula }}</small></td><td><a [href]="'tel:' + l.telefono">{{ l.telefono }}</a></td><td>{{ l.correo }}</td><td>{{ fecha(l.ultimo) }}</td></tr>
                      }
                    </tbody>
                  </table>
                </div>
              </div>
            }

            <!-- Envíos -->
            <div class="md-card">
              <h3><mat-icon>history</mat-icon>Últimos envíos
                <button mat-icon-button (click)="cargarEnvios()" aria-label="Actualizar"><mat-icon>refresh</mat-icon></button>
              </h3>
              @if (!envios().length) {
                <p class="md-vacio">Todavía no hay envíos de esta oficina.</p>
              } @else {
                <div class="md-tabla">
                  <table>
                    <thead><tr><th>Cuándo</th><th>Aviso</th><th>Por</th><th>Persona</th><th>Estado</th></tr></thead>
                    <tbody>
                      @for (e of envios(); track e.id) {
                        <tr (click)="verEnvio(e)" class="clic">
                          <td>{{ fecha(e.enviado_en || e.creado_en) }}</td>
                          <td>{{ evento(e.evento).titulo }}</td>
                          <td><mat-icon class="md-canal" [title]="e.canal === 'SMS' ? 'SMS' : 'WhatsApp'">{{ e.canal === 'SMS' ? 'sms' : 'chat' }}</mat-icon></td>
                          <td>{{ e.nombre }}<small>{{ e.telefono }}</small></td>
                          <td><span [class]="'md-chip ' + estadoEnvio(e.estado).tono">{{ estadoEnvio(e.estado).texto }}</span>
                            @if (e.detalle) { <small>{{ e.detalle }}</small> }</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              }
            </div>
          }
        </section>
      </div>
    }
  </div>
  `,
  styles: [`
    :host { display: block; }
    .md { padding: 16px; max-width: 1280px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
    .md-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .md-cab h1 { display: flex; align-items: center; gap: 8px; margin: 0; font: 800 22px var(--font-sans); color: var(--text); }
    .md-cab p { margin: 4px 0 0; color: var(--muted); font-size: 14px; }
    .md-cuerpo { display: grid; grid-template-columns: 260px minmax(0, 1fr); gap: 14px; align-items: start; }
    .md-lista { display: flex; flex-direction: column; gap: 6px; position: sticky; top: 8px; max-height: calc(100vh - 120px); overflow: auto; }
    .md-buscar { height: 38px; border-radius: 10px; border: 1px solid var(--border-strong); padding: 0 10px; background: var(--surface); color: var(--text); font: 600 14px var(--font-sans); }
    .md-of { text-align: left; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); padding: 8px 10px; cursor: pointer;
      display: flex; flex-direction: column; gap: 2px; color: var(--text); font: 600 13px var(--font-sans); }
    .md-of.sel { border-color: var(--primary, #2563eb); box-shadow: 0 0 0 2px color-mix(in srgb, var(--primary, #2563eb) 25%, transparent); }
    .md-of-nom { font-weight: 800; }
    .md-of-est, .md-of-num { display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12px; }
    .pt { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); flex: none; }
    .pt.ok { background: var(--ok-fg, #15803d); } .pt.mal { background: var(--danger-fg, #b91c1c); } .pt.aviso { background: var(--warn-fg, #b45309); }
    .md-det { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .md-det h2 { margin: 0; font: 800 20px var(--font-sans); color: var(--text); }
    .md-card { border: 1px solid var(--border); border-radius: 14px; background: var(--surface); padding: 14px; display: flex; flex-direction: column; gap: 10px; }
    .md-card h3 { display: flex; align-items: center; gap: 8px; margin: 0; font: 800 15px var(--font-sans); color: var(--text); }
    .md-card p { margin: 0; color: var(--text); font-size: 14px; }
    .md-qr { display: grid; place-items: center; }
    .md-qr img { width: min(300px, 70vw); border-radius: 12px; background: #fff; padding: 8px; }
    .md-conectado { display: flex; align-items: center; gap: 8px; color: var(--ok-fg, #15803d); }
    .md-check { display: flex; align-items: center; gap: 8px; font: 650 14px var(--font-sans); color: var(--text); }
    .md-check input { width: 18px; height: 18px; }
    .md-prueba { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; }
    .md-prueba label { display: flex; flex-direction: column; gap: 4px; font: 700 13px var(--font-sans); color: var(--text-2); flex: 1 1 260px; }
    .md-prueba input { height: 40px; border-radius: 10px; border: 1px solid var(--border-strong); padding: 0 10px; background: var(--surface); color: var(--text); font: 600 14px var(--font-sans); }
    .md-quitar { align-self: flex-start; color: var(--danger-fg) !important; }
    .md-nota, .md-aviso { display: flex; gap: 6px; align-items: flex-start; font-size: 13px !important; color: var(--muted) !important; }
    .md-aviso { color: var(--warn-fg) !important; font-weight: 650; }
    .md-nota mat-icon, .md-aviso mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
    .md-pl { border: 1px solid var(--border); border-radius: 12px; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
    .md-pl-cab { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .md-pl-cab > div { display: flex; flex-direction: column; flex: 1 1 200px; }
    .md-pl-cab small { color: var(--muted); }
    .md-linea { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
    .md-linea li { display: flex; align-items: center; gap: 6px; padding: 4px 10px 4px 4px; border: 1px solid var(--border); border-radius: 999px; }
    .md-linea li span:last-child { display: flex; flex-direction: column; line-height: 1.1; }
    .md-linea li small { color: var(--muted); font-size: 11px; }
    .md-linea li.off { opacity: .5; }
    .md-paso { display: inline-grid; place-items: center; min-width: 22px; height: 22px; border-radius: 999px; background: var(--primary, #2563eb); color: #fff; font: 700 12px var(--font-sans); }
    .md-vars { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
    .md-vars small { color: var(--muted); margin-right: 4px; }
    .md-var { border: 1px dashed var(--border); background: transparent; border-radius: 6px; padding: 1px 6px; font: 12px ui-monospace, monospace; cursor: pointer; color: inherit; }
    .md-pl textarea { width: 100%; box-sizing: border-box; border-radius: 10px; border: 1px solid var(--border-strong); padding: 8px 10px;
      background: var(--surface); color: var(--text); font: 500 14px/1.45 var(--font-sans); resize: vertical; }
    .md-pl-acc { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .md-sep { flex: 1; }
    .md-previa { white-space: pre-wrap; margin: 0; padding: 10px 12px; border-radius: 12px; background: #dcf8c6; color: #111; font: 500 14px/1.45 var(--font-sans); max-width: 520px; }
    .md-sms { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border-radius: 10px; background: var(--surface-2, #f8fafc); }
    .md-sms textarea { width: 100%; box-sizing: border-box; border-radius: 10px; border: 1px solid var(--border-strong); padding: 8px 10px;
      background: var(--surface); color: var(--text); font: 500 14px/1.45 var(--font-sans); resize: vertical; }
    .md-cont { color: var(--muted); } .md-cont.mal { color: var(--danger-fg); font-weight: 700; }
    .md-previa.sms { background: #e5e7eb; }
    .md-canal { font-size: 18px; width: 18px; height: 18px; color: var(--muted); }
    .md-cab { flex-wrap: wrap; } .md-chip mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .md-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 10px; border-radius: 999px; font: 700 12px var(--font-sans);
      background: var(--surface-2, #f1f5f9); color: var(--text-2); }
    .md-chip.ok { background: var(--ok-bg, #dcfce7); color: var(--ok-fg, #15803d); }
    .md-chip.mal { background: var(--danger-bg, #fee2e2); color: var(--danger-fg, #b91c1c); }
    .md-chip.aviso { background: var(--warn-bg, #fef3c7); color: var(--warn-fg, #b45309); }
    .md-tabla { overflow-x: auto; }
    .md-tabla table { width: 100%; border-collapse: collapse; font-size: 13px; color: var(--text); }
    .md-tabla th { text-align: left; color: var(--muted); font-weight: 700; padding: 6px 8px; border-bottom: 1px solid var(--border); white-space: nowrap; }
    .md-tabla td { padding: 6px 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
    .md-tabla td small { display: block; color: var(--muted); }
    .md-tabla tr.clic { cursor: pointer; }
    .md-centro { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 24px; color: var(--muted); }
    .md-error { display: flex; gap: 6px; color: var(--danger-fg) !important; font-weight: 650; }
    .md-vacio { color: var(--muted) !important; }
    @media (max-width: 900px) {
      .md-cuerpo { grid-template-columns: 1fr; }
      .md-lista { position: static; max-height: 240px; }
    }
    @media (max-width: 600px) { .md { padding: 10px; } }
  `],
})
export class MediosDifusionComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  private readonly base = `${environment.apiUrl}/api/v1/seguimiento/difusion`;

  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  /** Algún bloque de la oficina no cargó (p. ej. 429 del gateway): se avisa en vez de mostrarlo vacío. */
  readonly incompleto = signal(false);
  readonly ocupado = signal(false);
  readonly resumen = signal<Resumen | null>(null);
  readonly sel = signal<string | null>(null);
  readonly canal = signal<Canal | null>(null);
  readonly plantillas = signal<Plantilla[]>([]);
  readonly envios = signal<Envio[]>([]);
  readonly paraLlamar = signal<ParaLlamar[]>([]);
  readonly previas = signal<Record<string, string>>({});
  readonly previasSms = signal<Record<string, PreviaSms>>({});
  readonly filtroSig = signal('');
  telPrueba = '';
  private sondeo: ReturnType<typeof setInterval> | null = null;

  get filtro() { return this.filtroSig(); }
  set filtro(v: string) { this.filtroSig.set(v); }

  readonly oficinasFiltradas = computed(() => {
    const f = this.filtroSig().trim().toUpperCase();
    return (this.resumen()?.oficinas ?? []).filter(o => !f || o.oficina.includes(f));
  });

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.pararSondeo());
    this.cargarResumen(true);
  }

  evento(e: string) { return EVENTO[e] ?? { titulo: e, cuando: '', icono: 'chat' }; }
  estadoEnvio(e: string) { return ESTADO_ENVIO[e] ?? { texto: e, tono: 'neutro' as const }; }

  fecha(s: string | null): string {
    if (!s) return '';
    const d = new Date(String(s).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(s)) ? '' : '-05:00'));
    if (isNaN(d.getTime())) return String(s);
    return d.toLocaleString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  /**
   * GET con reintentos: el gateway limita peticiones por usuario y al abrir la pantalla (más el
   * menú, chat, etc.) a veces responde 429. Se espera y se reintenta hasta 4 veces.
   */
  private async traer<T>(hacer: () => Observable<T>): Promise<T> {
    for (let intento = 0; ; intento++) {
      try {
        return await firstValueFrom(hacer());
      } catch (e) {
        const st = e instanceof HttpErrorResponse ? e.status : 0;
        if (intento >= 4 || !(st === 429 || st === 502 || st === 503 || st === 0)) throw e;
        const ra = e instanceof HttpErrorResponse ? Number(e.headers?.get('Retry-After')) : NaN;
        await new Promise(r => setTimeout(r, Number.isFinite(ra) && ra > 0 ? ra * 1000 : 800 * (intento + 1) + Math.random() * 400));
      }
    }
  }

  reintentarTodo(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.cargarResumen(true);
  }

  private async cargarResumen(elegirPrimera = false): Promise<void> {
    try {
      const r = await this.traer(() => this.http.get<Resumen>(`${this.base}/resumen`));
      this.resumen.set(r);
      this.error.set(null);
      if (elegirPrimera && !this.sel()) {
        const suba = r.oficinas.find(o => o.oficina === 'SUBA') ?? r.oficinas[0];
        if (suba) this.elegir(suba.oficina);
      }
    } catch (e) {
      this.error.set(this.msg(e, 'No se pudo cargar la difusión.'));
    } finally {
      this.cargando.set(false);
    }
  }

  async elegir(oficina: string): Promise<void> {
    this.pararSondeo();
    this.sel.set(oficina);
    this.canal.set(null);
    this.previas.set({});
    this.previasSms.set({});
    this.incompleto.set(false);
    const o = this.resumen()?.oficinas.find(x => x.oficina === oficina);
    // Una tras otra (no en paralelo): menos ráfaga contra el límite del gateway.
    await this.cargarPlantillas();
    if (o?.vinculado) await this.cargarCanal();
    await this.cargarEnvios();
    await this.cargarParaLlamar();
  }

  private async cargarCanal(): Promise<void> {
    const of = this.sel();
    if (!of) return;
    try {
      const c = await this.traer(() => this.http.get<Canal>(`${this.base}/oficinas/${encodeURIComponent(of)}`));
      if (this.sel() !== of) return;
      this.canal.set(c);
      this.telPrueba = c.telefono_prueba ?? '';
      if (c.estado === 'ESPERANDO_QR' || c.estado === 'CONECTANDO') this.iniciarSondeo(); else this.pararSondeo();
    } catch (e) {
      // Un fallo pasajero no debe «desvincular» en pantalla (mostraría «Vincular WhatsApp» sobre un QR vivo).
      if (this.sel() === of && !this.canal()) this.incompleto.set(true);
    }
  }

  private async cargarPlantillas(): Promise<void> {
    const of = this.sel()!;
    const l = await this.traer(() => this.http.get<Plantilla[]>(`${this.base}/oficinas/${encodeURIComponent(of)}/plantillas`))
      .catch(() => { if (this.sel() === of) this.incompleto.set(true); return [] as Plantilla[]; });
    if (this.sel() === of) this.plantillas.set(l);
  }

  async cargarEnvios(): Promise<void> {
    const of = this.sel()!;
    const l = await this.traer(() => this.http.get<Envio[]>(`${this.base}/envios`, { params: { oficina: of, limite: 100 } }))
      .catch(() => { if (this.sel() === of) this.incompleto.set(true); return [] as Envio[]; });
    if (this.sel() === of) this.envios.set(l);
  }

  private async cargarParaLlamar(): Promise<void> {
    const of = this.sel()!;
    const l = await this.traer(() => this.http.get<ParaLlamar[]>(`${this.base}/oficinas/${encodeURIComponent(of)}/para-llamar`))
      .catch(() => { if (this.sel() === of) this.incompleto.set(true); return [] as ParaLlamar[]; });
    if (this.sel() === of) this.paraLlamar.set(l);
  }

  private iniciarSondeo(): void {
    if (this.sondeo) return;
    this.sondeo = setInterval(async () => {
      await this.cargarCanal();
      if (this.canal()?.estado === 'CONECTADO') { this.pararSondeo(); this.cargarResumen(); }
    }, 3000);
  }

  private pararSondeo(): void {
    if (this.sondeo) { clearInterval(this.sondeo); this.sondeo = null; }
  }

  async vincular(): Promise<void> {
    const of = this.sel();
    if (!of) return;
    this.ocupado.set(true);
    try {
      const c = await firstValueFrom(this.http.post<Canal>(`${this.base}/oficinas/${encodeURIComponent(of)}/vincular`, {}));
      this.canal.set(c);
      this.iniciarSondeo();
      this.cargarResumen();
    } catch (e) {
      Swal.fire('No se pudo vincular', this.msg(e, 'Intenta de nuevo.'), 'error');
    } finally {
      this.ocupado.set(false);
    }
  }

  async cambiarActivo(activo: boolean): Promise<void> {
    await this.patch({ activo }, activo ? 'Avisos encendidos' : 'Avisos apagados');
  }

  async guardarPrueba(): Promise<void> {
    await this.patch({ telefono_prueba: this.telPrueba.trim() }, this.telPrueba.trim() ? 'Modo prueba guardado' : 'Modo prueba quitado');
  }

  private async patch(cuerpo: Record<string, unknown>, ok: string): Promise<void> {
    const of = this.sel();
    if (!of) return;
    this.ocupado.set(true);
    try {
      const c = await firstValueFrom(this.http.patch<Canal>(`${this.base}/oficinas/${encodeURIComponent(of)}`, cuerpo));
      this.canal.set(c);
      this.telPrueba = c.telefono_prueba ?? '';
      this.cargarResumen();
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: ok, showConfirmButton: false, timer: 2000 });
    } catch (e) {
      Swal.fire('No se pudo guardar', this.msg(e, 'Intenta de nuevo.'), 'error');
      this.cargarCanal();
    } finally {
      this.ocupado.set(false);
    }
  }

  async desvincular(): Promise<void> {
    const of = this.sel();
    if (!of) return;
    const r = await Swal.fire({
      title: `¿Quitar el WhatsApp de ${of}?`, text: 'Se cierra la sesión y deja de enviar avisos. Para volver habrá que escanear el QR otra vez.',
      icon: 'warning', showCancelButton: true, confirmButtonText: 'Quitar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.ocupado.set(true);
    try {
      await firstValueFrom(this.http.delete(`${this.base}/oficinas/${encodeURIComponent(of)}`));
      this.pararSondeo();
      this.canal.set(null);
      this.cargarResumen();
    } catch (e) {
      Swal.fire('No se pudo quitar', this.msg(e, 'Intenta de nuevo.'), 'error');
    } finally {
      this.ocupado.set(false);
    }
  }

  async guardar(p: Plantilla): Promise<void> {
    const of = this.sel();
    if (!of) return;
    this.ocupado.set(true);
    try {
      const l = await firstValueFrom(this.http.put<Plantilla[]>(
        `${this.base}/oficinas/${encodeURIComponent(of)}/plantillas/${p.evento}`,
        { texto: p.texto, activa: p.activa, texto_sms: p.texto_sms ?? '', sms_respaldo: p.sms_respaldo }));
      this.plantillas.set(l);
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Mensaje guardado', showConfirmButton: false, timer: 2000 });
    } catch (e) {
      Swal.fire('No se pudo guardar', this.msg(e, 'Intenta de nuevo.'), 'error');
    } finally {
      this.ocupado.set(false);
    }
  }

  async restaurar(p: Plantilla): Promise<void> {
    const of = this.sel();
    if (!of) return;
    this.ocupado.set(true);
    try {
      const l = await firstValueFrom(this.http.delete<Plantilla[]>(`${this.base}/oficinas/${encodeURIComponent(of)}/plantillas/${p.evento}`));
      this.plantillas.set(l);
    } finally {
      this.ocupado.set(false);
    }
  }

  async previa(p: Plantilla): Promise<void> {
    try {
      const r = await firstValueFrom(this.http.post<{ texto: string }>(`${this.base}/vista-previa`, { texto: p.texto, oficina: this.sel() }));
      this.previas.update(v => ({ ...v, [p.evento]: r.texto }));
      if (p.sms_respaldo && p.texto_sms?.trim()) {
        const ps = await firstValueFrom(this.http.post<PreviaSms>(`${this.base}/vista-previa-sms`, { texto: p.texto_sms, oficina: this.sel() }));
        this.previasSms.update(v => ({ ...v, [p.evento]: ps }));
      }
    } catch (e) {
      Swal.fire('No se pudo armar el ejemplo', this.msg(e, ''), 'error');
    }
  }

  verEnvio(e: Envio): void {
    Swal.fire({
      title: this.evento(e.evento).titulo + (e.canal === 'SMS' ? ' (SMS)' : ''),
      html: `<p style="text-align:left;margin:0 0 8px"><b>${esc(e.nombre ?? '')}</b> · ${esc(e.telefono ?? 'sin celular')}<br>${esc(this.estadoEnvio(e.estado).texto)}${e.detalle ? ' — ' + esc(e.detalle) : ''}</p>`
        + (e.texto ? `<pre style="text-align:left;white-space:pre-wrap;background:#dcf8c6;color:#111;padding:10px;border-radius:10px;font:500 14px/1.45 sans-serif">${esc(e.texto)}</pre>` : ''),
      confirmButtonText: 'Cerrar',
    });
  }

  private msg(e: unknown, defecto: string): string {
    const err = e as { error?: { message?: string; error?: string; detail?: string }; status?: number };
    if (err?.status === 403) return 'No tienes permiso para los medios de difusión.';
    return err?.error?.message || err?.error?.detail || err?.error?.error || defecto;
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
