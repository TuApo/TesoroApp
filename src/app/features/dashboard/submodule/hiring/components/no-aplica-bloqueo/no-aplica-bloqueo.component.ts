import {
  ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';
import {
  CambioConcepto, DetalleSolicitud, EstadoNoAplica, LevantamientoNoAplica, RegistroNoAplica, SolicitudesAprobacionService,
} from '../../service/solicitudes/solicitudes-aprobacion.service';
import {
  SolicitudAprobacionData, SolicitudAprobacionDialogComponent, SolicitudAprobacionResultado,
} from '../solicitud-aprobacion/solicitud-aprobacion.dialog';

/** Una fila de la línea de tiempo: un cambio del concepto o una solicitud de levantamiento. */
interface FilaHistorial {
  clave: string;
  fecha: string | null;
  quien: string | null;
  titulo: string;
  texto: string | null;
  antes: string | null;
  tono: 'rojo' | 'verde' | 'ambar' | 'gris';
}

const ETIQUETA: Record<string, string> = { APLICA: 'APLICA', NO_APLICA: 'NO APLICA', EN_ESPERA: 'EN ESPERA' };

/**
 * NO APLICA con trazabilidad (REQ-001, 28-nov-2026).
 *
 * Caso: CC 1000459291 quedó NO APLICA en oct-2025; el 28-nov una usuaria registró que no lo reciben en
 * la finca La Primavera, otra lo pasó a APLICA, la observación se perdió y se pudo seguir hacia la
 * contratación. Ahora ms-hr (`NoAplicaListener`) bloquea a la persona —en cualquier oficina, sede o
 * usuario— y guarda cada cambio del concepto sin pisar el anterior.
 *
 * Este bloque lo muestra: por qué está bloqueada (cada NO APLICA con motivo, quién y cuándo), la
 * solicitud a Gestión Humana si ya hay una, el botón para pedirla (o levantarla, si quien mira es de
 * GH) y el historial completo del concepto. No muestra nada si la persona nunca quedó NO APLICA.
 */
@Component({
  selector: 'app-no-aplica-bloqueo',
  standalone: true,
  imports: [MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (estado(); as st) {
      @if (st.bloqueado) {
        <div class="nab nab-bloqueo" role="alert">
          <mat-icon aria-hidden="true">gpp_bad</mat-icon>
          <div class="nab-txt">
            <strong>Candidato bloqueado por NO APLICA.</strong>
            No puede avanzar a un proceso de contratación (APLICA, remisión, exámenes, contratación) sin autorización
            de Gestión Humana, sin importar la oficina, la sede o el usuario.
            @for (r of st.no_aplica; track r.proceso_id) {
              <div class="nab-reg">
                <b>Proceso {{ r.proceso_id }}</b>{{ quienCuando(r) }}:
                «{{ r.motivo || 'sin motivo registrado' }}»
                @if (r.motivo_actual && r.motivo_actual !== r.motivo) { <span class="nab-tenue"> · hoy dice: «{{ r.motivo_actual }}»</span> }
                @if (r.proceso_eliminado) { <span class="nab-tenue"> (proceso eliminado)</span> }
              </div>
            }
            @if (st.pendiente; as p) {
              <div class="nab-pend">
                <mat-icon aria-hidden="true">hourglass_top</mat-icon>
                <span>{{ p.solicitante_nombre || 'Alguien' }} pidió levantarlo {{ cuando(p.creada_at) }}
                  @if (p.destinatarios.length) { · le llegó a {{ nombres(p.destinatarios) }} }.
                  Sigue bloqueado hasta que Gestión Humana responda.</span>
                <button mat-stroked-button type="button" (click)="abrirSolicitud(p)">
                  {{ p.puede_responder ? 'Responder' : 'Ver solicitud' }}
                </button>
              </div>
            } @else if (documento()) {
              <div class="nab-acciones">
                <button mat-flat-button color="warn" type="button" [disabled]="ocupado()" (click)="pedir()">
                  <mat-icon>{{ st.puede_levantar ? 'lock_open' : 'forward_to_inbox' }}</mat-icon>
                  {{ st.puede_levantar ? 'Levantar restricción' : 'Solicitar autorización a Gestión Humana' }}
                </button>
              </div>
            }
          </div>
        </div>
      } @else if (st.levantamiento_vigente; as l) {
        <div class="nab nab-levantado" role="note">
          <mat-icon aria-hidden="true">verified_user</mat-icon>
          <div class="nab-txt">
            <strong>Restricción por NO APLICA levantada</strong>
            por {{ l.respondido_por_nombre || 'Gestión Humana' }}@if (l.respondido_por_rol) { ({{ l.respondido_por_rol }})} {{ cuando(l.respondida_at) }}:
            «{{ l.respuesta }}». El NO APLICA anterior se conserva en el historial.
          </div>
        </div>
      }
      @if (filas().length) {
        <button type="button" class="nab-toggle" (click)="abierto.set(!abierto())" [attr.aria-expanded]="abierto()">
          <mat-icon>{{ abierto() ? 'expand_less' : 'history' }}</mat-icon>
          Historial del concepto de evaluación ({{ filas().length }})
        </button>
        @if (abierto()) {
          <ol class="nab-hist">
            @for (f of filas(); track f.clave) {
              <li [attr.data-tono]="f.tono">
                <div class="nab-hist-cab">
                  <b>{{ f.titulo }}</b>
                  <span class="nab-tenue">{{ fechaHora(f.fecha) }}@if (f.quien) { · {{ f.quien }}}</span>
                </div>
                @if (f.texto) { <div class="nab-hist-txt">«{{ f.texto }}»</div> }
                @if (f.antes) { <div class="nab-hist-antes">Antes decía: «{{ f.antes }}»</div> }
              </li>
            }
          </ol>
        }
      }
    }
  `,
  styles: [`
    :host { display: block; }
    .nab { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border-radius: 10px; margin: 8px 0;
      font-size: .88rem; line-height: 1.45; }
    .nab > mat-icon { flex: none; margin-top: 1px; }
    .nab-bloqueo { background: rgba(220, 38, 38, .09); border: 1px solid rgba(220, 38, 38, .38); color: inherit; }
    .nab-bloqueo > mat-icon { color: #dc2626; }
    .nab-levantado { background: rgba(22, 163, 74, .08); border: 1px solid rgba(22, 163, 74, .35); }
    .nab-levantado > mat-icon { color: #16a34a; }
    .nab-txt { flex: 1; min-width: 0; }
    .nab-reg { margin-top: 4px; padding-left: 8px; border-left: 3px solid rgba(220, 38, 38, .45); }
    .nab-pend { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
    .nab-pend mat-icon { color: #d97706; font-size: 18px; width: 18px; height: 18px; }
    .nab-pend span { flex: 1; min-width: 200px; }
    .nab-acciones { margin-top: 8px; }
    .nab-tenue { opacity: .72; }
    .nab-toggle { display: inline-flex; align-items: center; gap: 4px; margin: 2px 0 4px; padding: 2px 6px;
      background: none; border: 0; color: inherit; opacity: .85; cursor: pointer; font: inherit; font-size: .82rem;
      text-decoration: underline; text-underline-offset: 2px; }
    .nab-toggle mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .nab-hist { list-style: none; margin: 0 0 8px; padding: 0 0 0 10px; border-left: 2px solid rgba(127, 127, 127, .3);
      font-size: .84rem; max-height: 320px; overflow: auto; }
    .nab-hist li { position: relative; padding: 4px 0 6px 10px; }
    .nab-hist li::before { content: ''; position: absolute; left: -15px; top: 9px; width: 8px; height: 8px; border-radius: 50%;
      background: #9ca3af; }
    .nab-hist li[data-tono='rojo']::before { background: #dc2626; }
    .nab-hist li[data-tono='verde']::before { background: #16a34a; }
    .nab-hist li[data-tono='ambar']::before { background: #d97706; }
    .nab-hist-cab { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; }
    .nab-hist-txt { margin-top: 2px; }
    .nab-hist-antes { margin-top: 2px; opacity: .7; text-decoration: line-through; text-decoration-thickness: 1px; }
  `],
})
export class NoAplicaBloqueoComponent {
  private api = inject(SolicitudesAprobacionService);
  private dialog = inject(MatDialog);

  /** Documento de la persona en pantalla. */
  readonly documento = input<string | null | undefined>(null);
  /** Proceso con el que se quiere seguir (va en la solicitud). */
  readonly procesoId = input<number | string | null | undefined>(null);
  /** Abrir el historial de entrada (en el detalle del pipeline). */
  readonly historialAbierto = input(false);
  /** Lo último que se leyó de ms-hr (null mientras carga o sin documento). */
  readonly estadoCambio = output<EstadoNoAplica | null>();

  readonly estado = signal<EstadoNoAplica | null>(null);
  readonly abierto = signal(false);
  readonly ocupado = signal(false);
  private clave = '';
  private version = -1;

  readonly filas = computed<FilaHistorial[]>(() => {
    const st = this.estado();
    if (!st) return [];
    const l: FilaHistorial[] = [
      ...(st.historial ?? []).map((h) => this.filaConcepto(h)),
      ...(st.levantamientos ?? []).flatMap((s) => this.filasLevantamiento(s)),
    ];
    return l.sort((a, b) => String(b.fecha ?? '').localeCompare(String(a.fecha ?? '')));
  });

  constructor() {
    effect(() => {
      const doc = String(this.documento() ?? '').trim();
      // Una solicitud enviada o respondida en otra parte (campana, pill): se relee.
      const v = this.api.version();
      untracked(() => {
        const forzar = v !== this.version;
        this.version = v;
        void this.cargar(doc, forzar);
      });
    });
    effect(() => {
      const abrir = this.historialAbierto();
      untracked(() => { if (abrir) this.abierto.set(true); });
    });
  }

  /** Relee el estado (tras un 409 del guardado, por ejemplo). */
  async recargar(): Promise<EstadoNoAplica | null> {
    return this.cargar(String(this.documento() ?? '').trim(), true);
  }

  private async cargar(doc: string, forzar = false): Promise<EstadoNoAplica | null> {
    if (!forzar && doc === this.clave && this.estado()) return this.estado();
    this.clave = doc;
    if (!doc) {
      this.estado.set(null);
      this.estadoCambio.emit(null);
      return null;
    }
    try {
      const e = await firstValueFrom(this.api.estadoNoAplica(doc));
      if (this.clave !== doc) return null;
      this.estado.set(e);
      this.estadoCambio.emit(e);
      return e;
    } catch {
      // Sin el bloque, ms-hr igual frena y explica el 409.
      if (this.clave === doc) { this.estado.set(null); this.estadoCambio.emit(null); }
      return null;
    }
  }

  /**
   * Pide el levantamiento (o lo hace, si quien mira es de Gestión Humana) con el motivo obligatorio.
   * @returns true si quedó enviada o levantada.
   */
  async pedir(): Promise<boolean> {
    const doc = String(this.documento() ?? '').trim();
    let st = this.estado();
    if (!doc) return false;
    if (!st) st = await this.recargar();
    if (!st?.bloqueado) return false;
    if (st.pendiente) { await this.abrirSolicitud(st.pendiente); return false; }
    const min = st.minimo_justificacion || 15;
    const esc = escaparHtml;
    const registros = (st.no_aplica ?? []).map((r) =>
      `<li><b>Proceso ${esc(r.proceso_id)}</b>${esc(this.quienCuando(r))}: «${esc(r.motivo || 'sin motivo registrado')}»</li>`).join('');
    const r = await Swal.fire({
      icon: 'warning',
      title: st.puede_levantar ? 'Levantar la restricción por NO APLICA' : 'Solicitar autorización a Gestión Humana',
      html: `<div style="text-align:left;font-size:.92rem;line-height:1.45">
        <p style="margin:0 0 .4rem">El candidato está bloqueado por:</p>
        <ul style="margin:0 0 .6rem;padding-left:1.1rem">${registros}</ul>
        <p style="margin:0">${st.puede_levantar
          ? 'Usted es de Gestión Humana: la restricción se levanta ahora y queda registrado que usted la autorizó, con la fecha y el motivo.'
          : 'La solicitud le llega a Gestión Humana de su oficina por la campana y el correo. Mientras no respondan, el candidato sigue bloqueado.'}
        El NO APLICA no se borra: queda en el historial.</p></div>`,
      input: 'textarea',
      inputPlaceholder: st.puede_levantar
        ? `Por qué autoriza que siga (mínimo ${min} caracteres)`
        : `Por qué debe continuar en el proceso (mínimo ${min} caracteres)`,
      inputAttributes: { maxlength: '2000', 'aria-label': 'Motivo' },
      showCancelButton: true,
      confirmButtonText: st.puede_levantar ? 'Levantar restricción' : 'Enviar solicitud',
      cancelButtonText: 'Cancelar',
      reverseButtons: true,
      allowOutsideClick: false,
      inputValidator: (v) => limpiar(v).length >= min ? null
        : `Escriba al menos ${min} caracteres (lleva ${limpiar(v).length}).`,
    });
    if (!r.isConfirmed) return false;
    this.ocupado.set(true);
    try {
      const pid = Number(this.procesoId());
      const res = await firstValueFrom(this.api.pedirLevantamientoNoAplica({
        numero_documento: doc,
        proceso_id: Number.isFinite(pid) && pid > 0 ? pid : null,
        motivo: limpiar(r.value),
      }));
      this.api.avisarCambio(res?.estado === 'APROBADA');
      await this.recargar();
      void Swal.fire({
        icon: 'success',
        title: res?.estado === 'APROBADA' ? 'Restricción levantada' : 'Solicitud enviada',
        text: res?.detail, timer: 4200, showConfirmButton: false,
      });
      return true;
    } catch (e: any) {
      const c = e?.error ?? {};
      await Swal.fire({ icon: 'error', title: 'No se pudo', text: c.detail || c.error || 'Intente de nuevo.' });
      if (e?.status === 409) await this.recargar();
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  async abrirSolicitud(p: DetalleSolicitud): Promise<void> {
    const r = await firstValueFrom(this.dialog.open<SolicitudAprobacionDialogComponent, SolicitudAprobacionData,
      SolicitudAprobacionResultado>(SolicitudAprobacionDialogComponent, {
        data: { tipo: 'no-aplica', id: p.id }, width: '640px', maxWidth: '96vw', autoFocus: false,
        panelClass: 'solicitud-aprobacion-panel',
      }).afterClosed());
    if (r === 'cambio') await this.recargar();
  }

  // ── Textos ────────────────────────────────────────────────────────────────

  quienCuando(r: RegistroNoAplica): string {
    const partes: string[] = [];
    if (r.registrado_por) partes.push(r.registrado_por);
    if (r.fecha) partes.push((r.anterior_al_historial ? 'última modificación ' : '') + this.fechaHora(r.fecha));
    return partes.length ? ' · ' + partes.join(' · ') : '';
  }

  nombres(l: { nombre: string }[]): string {
    const n = l.map((x) => x.nombre).filter(Boolean);
    if (n.length <= 1) return n[0] ?? '';
    return n.slice(0, -1).join(', ') + ' y ' + n[n.length - 1];
  }

  /** «hoy 10:42», «ayer 16:05» o «el 27/11/2026 09:10», en hora de Colombia. */
  cuando(iso: string | null | undefined): string {
    if (!iso) return '';
    const t = new Date(iso);
    if (Number.isNaN(t.getTime())) return '';
    const hora = t.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota' });
    const dia = (x: Date) => x.toLocaleDateString('es-CO', { timeZone: 'America/Bogota' });
    const hoy = new Date();
    if (dia(t) === dia(hoy)) return `hoy ${hora}`;
    if (dia(t) === dia(new Date(hoy.getTime() - 86_400_000))) return `ayer ${hora}`;
    return `el ${this.fechaHora(iso)}`;
  }

  /** dd/mm/aaaa hh:mm en hora de Colombia. */
  fechaHora(iso: string | null | undefined): string {
    if (!iso) return '';
    const t = new Date(iso);
    if (Number.isNaN(t.getTime())) return '';
    return t.toLocaleString('es-CO', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota',
    });
  }

  private filaConcepto(h: CambioConcepto): FilaHistorial {
    const antes = ETIQUETA[h.concepto_anterior ?? ''] ?? h.concepto_anterior;
    const ahora = ETIQUETA[h.concepto ?? ''] ?? h.concepto;
    let titulo: string;
    if (h.accion === 'ELIMINAR') titulo = `Se eliminó el proceso ${h.proceso_id}${antes ? ` (estaba ${antes})` : ''}`;
    else if (h.concepto_anterior === h.concepto) titulo = `Cambió el motivo${ahora ? ` (${ahora})` : ''} · proceso ${h.proceso_id}`;
    else titulo = `${antes ? `${antes} → ` : ''}${ahora ?? 'sin concepto'} · proceso ${h.proceso_id}`;
    const motivo = h.concepto === 'EN_ESPERA' ? h.motivo_espera : h.motivo_no_aplica;
    const motivoAntes = h.concepto_anterior === 'EN_ESPERA' ? h.motivo_espera_anterior : h.motivo_no_aplica_anterior;
    const texto = h.accion === 'ELIMINAR' ? motivoAntes : motivo;
    const tono: FilaHistorial['tono'] = h.concepto === 'NO_APLICA' || h.accion === 'ELIMINAR' ? 'rojo'
      : h.concepto === 'APLICA' ? 'verde' : h.concepto === 'EN_ESPERA' ? 'ambar' : 'gris';
    const quien = [h.usuario_nombre || (h.usuario_correo ? h.usuario_correo : null) || (h.origen === 'SISTEMA' ? 'Sistema' : null),
      h.usuario_rol].filter(Boolean).join(' · ');
    return {
      clave: `c${h.id}`, fecha: h.fecha, quien: quien || null, titulo, texto: texto || null,
      antes: h.accion !== 'ELIMINAR' && motivoAntes && motivoAntes !== texto ? motivoAntes : null, tono,
    };
  }

  private filasLevantamiento(s: LevantamientoNoAplica): FilaHistorial[] {
    const l: FilaHistorial[] = [];
    const directo = s.directo === true || s.directo === 1;
    if (!directo) {
      l.push({
        clave: `s${s.id}`, fecha: s.creada_at, quien: s.solicitante_nombre,
        titulo: 'Pidió levantar el NO APLICA', texto: s.motivo, antes: null, tono: 'ambar',
      });
    }
    if (s.estado !== 'PENDIENTE') {
      const titulo = s.estado === 'APROBADA' ? (directo ? 'Levantó la restricción (Gestión Humana)' : 'Autorizó el levantamiento')
        : s.estado === 'RECHAZADA' ? 'Rechazó el levantamiento' : 'Retiró la solicitud';
      l.push({
        clave: `r${s.id}`, fecha: s.respondida_at,
        quien: [s.respondido_por_nombre, s.respondido_por_rol].filter(Boolean).join(' · ') || null,
        titulo, texto: s.respuesta, antes: null, tono: s.estado === 'APROBADA' ? 'verde' : 'gris',
      });
    }
    return l;
  }
}

function limpiar(v: unknown): string {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}

function escaparHtml(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}
