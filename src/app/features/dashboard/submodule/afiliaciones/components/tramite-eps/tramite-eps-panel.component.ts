import { Component, EventEmitter, Input, OnChanges, Output, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';

import {
  TramiteEpsService, LineaTiempoEps, TramiteDetalle, EtapaTramite, DocumentoTramite,
} from '../../services/tramite-eps.service';
import { TramiteEstadoService, DestinoEstado } from '../../services/tramite-estado.service';
import { VisorDocumentoDialogComponent } from '../../pages/confirmacion-ingresos/visor-documento-dialog.component';
import { ZonaArchivosDirective } from './zona-archivos.directive';

interface Paso { clave: string; titulo: string; estado: 'hecho' | 'curso' | 'pendiente' | 'mal'; detalle: string; }

const ETAPAS: { etapa: EtapaTramite; titulo: string; icono: string; ayuda: string }[] = [
  { etapa: 'REMISION', titulo: 'Remitido', icono: 'outgoing_mail', ayuda: 'Lo enviado a la EPS o al tramitador: correo, pantallazo de la plataforma, acuse.' },
  { etapa: 'RESPUESTA', titulo: 'Respuestas de la EPS', icono: 'mark_email_unread', ayuda: 'Requerimientos, observaciones o devoluciones. Pueden ser varias.' },
  { etapa: 'AFILIACION', titulo: 'Afiliación', icono: 'verified', ayuda: 'El certificado o soporte final de la afiliación.' },
];

/** Botones del control de estado, en el orden del ciclo. */
const ESTADOS: { estado: DestinoEstado; titulo: string; icono: string; ayuda: string }[] = [
  { estado: 'POR_ENVIAR', titulo: 'Por remitir', icono: 'pending_actions', ayuda: 'Listo para enviar a la EPS.' },
  { estado: 'RADICADA', titulo: 'Remitido', icono: 'outgoing_mail', ayuda: 'Ya se envió a la EPS (usa el No. de radicado si lo hay).' },
  { estado: 'CON_RESPUESTA', titulo: 'Respuesta EPS', icono: 'mark_email_unread', ayuda: 'La EPS respondió: requerimiento, observación…' },
  { estado: 'CONFIRMADA', titulo: 'Afiliado', icono: 'verified', ayuda: 'La afiliación quedó en firme.' },
  { estado: 'RECHAZADA', titulo: 'Rechazado', icono: 'block', ayuda: 'La EPS lo devolvió. Escribe el motivo en la nota.' },
  { estado: 'REABIERTO', titulo: 'Reabierto', icono: 'replay', ayuda: 'Vuelve a «Por remitir» para corregir y reenviar.' },
];
const RANGO: Record<string, number> = { POR_ENVIAR: 0, RADICADA: 1, CON_RESPUESTA: 2, CONFIRMADA: 3, RECHAZADA: 3 };

/**
 * Control de la afiliación EPS de un contrato, en la ficha de Confirmación de Ingresos:
 * documento generado → remitido → respuestas de la EPS → afiliado, con VARIOS soportes por
 * etapa (van a gestión documental con la cédula) y todo el histórico.
 */
@Component({
  selector: 'app-tramite-eps-panel',
  standalone: true,
  imports: [CommonModule, FormsModule, MatButtonModule, MatIconModule, MatTooltipModule, MatProgressBarModule, MatSnackBarModule,
    MatDialogModule, ZonaArchivosDirective],
  templateUrl: './tramite-eps-panel.component.html',
  styleUrls: ['./tramite-eps-panel.component.css'],
})
export class TramiteEpsPanelComponent implements OnChanges {
  @Input({ required: true }) procesoId!: number;
  /** Avisa al padre (la tabla) que el trámite cambió, para refrescar el color de la fila. */
  @Output() cambio = new EventEmitter<number>();

  private svc = inject(TramiteEpsService);
  private snack = inject(MatSnackBar);
  private estadoSvc = inject(TramiteEstadoService);
  private dialog = inject(MatDialog);

  readonly etapas = ETAPAS;
  linea = signal<LineaTiempoEps | null>(null);
  cargando = signal(false);
  trabajando = signal<string | null>(null);
  verHistorial = false;
  /** Por qué no se pudo abrir solo el trámite (contrato inactivo, EPS sin parametrizar…). */
  avisoSinTramite: string | null = null;
  /** Para intentar abrirlo solo una vez por contrato. */
  private autoIntentado: number | null = null;
  nota = '';
  radicado = '';
  avanzar = true;

  ngOnChanges() { this.cargar(); }

  cargar() {
    if (!this.procesoId) return;
    this.cargando.set(true);
    this.svc.lineaTiempo(this.procesoId).subscribe({
      next: l => {
        this.linea.set(l);
        this.cargando.set(false);
        // Sin trámite: se abre solo (antes era el botón «Abrir trámite»).
        if (!l.tramites?.length && this.autoIntentado !== this.procesoId) {
          this.autoIntentado = this.procesoId;
          this.iniciar();
        }
      },
      error: () => { this.cargando.set(false); this.snack.open('No se pudo cargar el trámite EPS', 'Cerrar', { duration: 4000 }); },
    });
  }

  get actual(): TramiteDetalle | null { return this.linea()?.tramites?.[0] ?? null; }

  /** Pasos del ciclo con su estado, para la línea de tiempo. */
  pasos(): Paso[] {
    const l = this.linea();
    const t = this.actual?.tramite;
    const docs = this.actual?.documentos ?? [];
    const n = (e: EtapaTramite) => docs.filter(d => d.etapa === e).length;
    const gen = l?.generaciones?.[0];
    const e = t?.estado;
    const orden = ['POR_ENVIAR', 'RADICADA', 'CON_RESPUESTA', 'CONFIRMADA'];
    const llego = (x: string) => !!e && e !== 'RECHAZADA' && orden.indexOf(e) >= orden.indexOf(x);
    return [
      { clave: 'gen', titulo: 'Documento generado', estado: gen ? 'hecho' : 'pendiente',
        detalle: gen ? `${this.fecha(gen.generadoAt)}${l!.generaciones.length > 1 ? ` · ${l!.generaciones.length} veces` : ''}` : 'aún no' },
      { clave: 'datos', titulo: 'Trámite abierto', estado: t ? 'hecho' : 'pendiente', detalle: t ? t.epsNombre : 'sin abrir' },
      { clave: 'rem', titulo: 'Remitido', estado: llego('RADICADA') ? 'hecho' : e === 'POR_ENVIAR' ? 'curso' : 'pendiente',
        detalle: t?.radicadoFecha ? `${this.fecha(t.radicadoFecha)}${t.radicadoNumero ? ' · No. ' + t.radicadoNumero : ''} · ${n('REMISION')} soporte(s)` : `${n('REMISION')} soporte(s)` },
      { clave: 'resp', titulo: 'Respuesta EPS', estado: e === 'CON_RESPUESTA' ? 'curso' : n('RESPUESTA') ? 'hecho' : 'pendiente',
        detalle: n('RESPUESTA') ? `${n('RESPUESTA')} respuesta(s)` : e === 'CON_RESPUESTA' ? 'registrada sin soporte' : 'ninguna' },
      { clave: 'afi', titulo: e === 'RECHAZADA' ? 'Rechazada' : 'Afiliado', estado: e === 'CONFIRMADA' ? 'hecho' : e === 'RECHAZADA' ? 'mal' : 'pendiente',
        detalle: e === 'CONFIRMADA' ? `${t?.confirmacionFecha ? this.fecha(t.confirmacionFecha) : ''} · ${n('AFILIACION')} soporte(s)`
          : e === 'RECHAZADA' ? (t?.rechazoMotivo || 'devuelta') : 'pendiente' },
    ];
  }

  etiquetaEstado(e?: string | null): string {
    return ({ POR_ENVIAR: 'Por remitir', RADICADA: 'Remitido', CON_RESPUESTA: 'Con respuesta de la EPS',
      CONFIRMADA: 'Afiliado', RECHAZADA: 'Rechazado', REABIERTO: 'Reabierto' } as Record<string, string>)[e ?? ''] ?? (e || 'Sin trámite');
  }

  docsDe(etapa: EtapaTramite): DocumentoTramite[] {
    return (this.actual?.documentos ?? []).filter(d => d.etapa === etapa || (etapa === 'RESPUESTA' && d.etapa === 'OTRO'));
  }

  // ── control de estado ────────────────────────────────────────────────────

  /** Estados que se ofrecen: «Reabierto» solo si está rechazado. */
  estados() {
    const e = this.actual?.tramite.estado;
    return ESTADOS.filter(x => x.estado !== 'REABIERTO' || e === 'RECHAZADA');
  }

  /** Por qué un estado no se puede elegir ahora (null = se puede). */
  bloqueo(destino: DestinoEstado): string | null {
    const e = this.actual?.tramite.estado;
    if (!e) return 'Sin trámite';
    if (destino === e) return 'Es el estado actual';
    if (e === 'RECHAZADA' && destino !== 'REABIERTO' && destino !== 'POR_ENVIAR') return 'Primero «Reabierto»';
    if (destino === 'RECHAZADA' && e === 'POR_ENVIAR') return 'Solo se rechaza lo ya remitido';
    if (destino === 'CON_RESPUESTA' && e === 'POR_ENVIAR') return 'Primero «Remitido»';
    return null;
  }

  /** Mover hacia atrás (p. ej. de Afiliado a Remitido) es una corrección: pide nota. */
  private esCorreccion(destino: DestinoEstado): boolean {
    const e = this.actual?.tramite.estado ?? '';
    if (destino === 'REABIERTO' || (destino === 'POR_ENVIAR' && e === 'RECHAZADA')) return false;
    return (RANGO[destino] ?? 0) < (RANGO[e] ?? 0);
  }

  /** Cambio de estado explícito: queda «anterior → nuevo» con la nota y el usuario en la bitácora. */
  cambiarEstado(destino: DestinoEstado) {
    const t = this.actual?.tramite;
    if (!t || this.trabajando() || this.bloqueo(destino)) return;
    let nota = (this.nota || '').trim();
    const titulo = ESTADOS.find(x => x.estado === destino)?.titulo ?? destino;
    const pideNota = destino === 'RECHAZADA' || this.esCorreccion(destino);
    if (pideNota && !nota) {
      const p = prompt(destino === 'RECHAZADA' ? 'Motivo de la devolución de la EPS:'
        : `Vas a devolver el trámite de «${this.etiquetaEstado(t.estado)}» a «${titulo}». Escribe el motivo:`)?.trim();
      if (!p) return;
      nota = p;
    } else if (!confirm(`¿Pasar el trámite de «${this.etiquetaEstado(t.estado)}» a «${titulo}»?${nota ? '\nNota: ' + nota : ''}`)) {
      return;
    }
    this.trabajando.set(`Pasando a «${titulo}»…`);
    this.estadoSvc.cambiarEstado(t.id, destino, nota || null, destino === 'RADICADA' ? this.radicado : null).subscribe({
      next: () => {
        this.trabajando.set(null);
        this.nota = ''; this.radicado = '';
        this.snack.open(`Trámite EPS: ${this.etiquetaEstado(t.estado)} → ${titulo}`, 'Cerrar', { duration: 3500 });
        this.recargar();
      },
      error: err => { this.trabajando.set(null); this.error(err, 'No se pudo cambiar el estado'); },
    });
  }

  // ── Documento EPS (formato por plantilla) ────────────────────────────────

  /** El Documento EPS archivado en el trámite (etapa FORMATO), el más reciente. */
  formato(): DocumentoTramite | null {
    const docs = (this.actual?.documentos ?? []).filter(d => (d.etapa as string) === 'FORMATO');
    return docs.length ? docs[docs.length - 1] : null;
  }

  formatosArchivados(): number {
    return (this.actual?.documentos ?? []).filter(d => (d.etapa as string) === 'FORMATO').length;
  }

  /** Generar (si no hay) o volver a generar (con confirmación). Al terminar lo abre en el visor. */
  generarDocumento(regenerar: boolean) {
    const t = this.actual?.tramite;
    if (!t || this.trabajando()) return;
    if (regenerar && !confirm('¿Volver a generar el Documento EPS con los datos y la plantilla actuales?\n'
      + 'El anterior queda guardado en el histórico.')) return;
    this.trabajando.set(regenerar ? 'Regenerando el Documento EPS…' : 'Generando el Documento EPS…');
    this.estadoSvc.documentoEps(t.id, regenerar).subscribe({
      next: r => {
        this.trabajando.set(null);
        if (r.generado) {
          this.snack.open(`Documento EPS ${r.regenerado ? 'regenerado' : 'generado'}${r.plantilla ? ' · ' + r.plantilla : ''}`, 'Cerrar', { duration: 3500 });
        } else if (r.detalles?.length) {
          this.snack.open(r.detalles.join(' · '), 'Cerrar', { duration: 5000 });
        }
        if (r.documento) this.verFormato(r.documento);
        this.recargar();
      },
      error: err => { this.trabajando.set(null); this.error(err, 'No se pudo generar el Documento EPS'); },
    });
  }

  /** Abre el formato archivado en el visor de Confirmación de ingresos (pdf.js, sirve en web/Electron/Android). */
  verFormato(d: DocumentoTramite | null = this.formato()) {
    if (!d) return;
    const t = this.actual?.tramite;
    this.dialog.open(VisorDocumentoDialogComponent, {
      data: {
        titulo: 'Documento EPS',
        subtitulo: [t?.nombre, t?.cedula, t?.epsNombre, d.nota].filter(Boolean).join(' · '),
        nombreArchivo: d.nombreArchivo || `documento-eps-${t?.cedula ?? ''}.pdf`,
        fuente: this.svc.descargar(d.id),
      },
      width: '1100px', maxWidth: '96vw', panelClass: 'visor-documento-panel', autoFocus: false,
    });
  }

  // ── acciones ─────────────────────────────────────────────────────────────

  /** Abre el trámite del contrato. Lo llama solo {@link cargar} cuando no hay ninguno. */
  private iniciar() {
    this.trabajando.set('Abriendo el trámite EPS…');
    this.avisoSinTramite = null;
    this.svc.iniciar([this.procesoId]).subscribe({
      next: r => {
        this.trabajando.set(null);
        if (r.ok) {
          this.snack.open('Trámite EPS abierto automáticamente', 'Cerrar', { duration: 3000 });
          this.recargar();
        } else {
          // Ya existía (otra pestaña lo abrió) o no se puede abrir: se muestra el motivo.
          this.avisoSinTramite = r.detalles[0] || 'No se pudo abrir el trámite EPS.';
          this.cargar();
        }
      },
      error: err => {
        this.trabajando.set(null);
        const e = (err as { error?: { error?: string } })?.error?.error;
        this.avisoSinTramite = e || 'No se pudo abrir el trámite EPS.';
        this.cargar();   // si otra pestaña lo abrió a la vez, aparece aquí
      },
    });
  }

  /** Varios archivos a una etapa: en tandas de hasta 12 MB; solo la primera mueve el estado. */
  async subir(etapa: EtapaTramite, ev: Event) {
    const input = ev.target as HTMLInputElement;
    const archivos = Array.from(input.files ?? []);
    input.value = '';
    await this.subirArchivos(etapa, archivos);
  }

  /** Lo mismo que «Subir», para lo que llega arrastrado o pegado (Ctrl+V) sobre la tarjeta. */
  async subirArchivos(etapa: EtapaTramite, archivos: File[]) {
    if (this.trabajando()) { this.snack.open('Espera a que termine la operación en curso.', 'Cerrar', { duration: 3000 }); return; }
    const t = this.actual?.tramite;
    if (!t || !archivos.length) return;
    const tandas = TramiteEpsService.tandas(archivos);
    let cargados = 0;
    const detalles: string[] = [];
    try {
      for (let i = 0; i < tandas.length; i++) {
        this.trabajando.set(`Subiendo ${archivos.length} archivo(s)… ${i + 1}/${tandas.length}`);
        const r = await firstValueFrom(this.svc.subir(t.id, etapa, tandas[i], this.nota || null, this.avanzar && i === 0));
        cargados += r.cargados;
        detalles.push(...r.detalles);
      }
      this.snack.open(`${cargados} de ${archivos.length} soporte(s) cargado(s)` + (detalles.length ? ` · ${detalles.join(' · ')}` : ''),
        'Cerrar', { duration: detalles.length ? 9000 : 4000 });
      this.nota = '';
    } catch (err) {
      this.error(err, 'No se pudieron subir los soportes');
    } finally {
      this.trabajando.set(null);
      this.recargar();
    }
  }

  /** Mueve el trámite sin archivo (la EPS respondió por teléfono, se registró en su plataforma…). */
  mover(etapa: EtapaTramite) {
    const t = this.actual?.tramite;
    if (!t) return;
    this.trabajando.set('Actualizando…');
    this.svc.mover(t.id, etapa, this.nota || null, etapa === 'REMISION' ? this.radicado : null).subscribe({
      next: () => { this.trabajando.set(null); this.nota = ''; this.radicado = ''; this.recargar(); },
      error: err => { this.trabajando.set(null); this.error(err, 'No se pudo actualizar el trámite'); },
    });
  }

  rechazar() {
    const t = this.actual?.tramite;
    const motivo = (this.nota || '').trim() || prompt('Motivo de la devolución de la EPS:')?.trim();
    if (!t || !motivo) return;
    this.svc.rechazar(t.id, motivo).subscribe({
      next: r => { if (!r.ok) this.snack.open(r.detalles[0] || 'No se pudo rechazar', 'Cerrar', { duration: 6000 }); this.nota = ''; this.recargar(); },
      error: err => this.error(err, 'No se pudo rechazar'),
    });
  }

  reabrir() {
    const t = this.actual?.tramite;
    if (!t) return;
    this.svc.reabrir(t.id, this.nota || null).subscribe({
      next: r => { if (!r.ok) this.snack.open(r.detalles[0] || 'No se pudo reabrir', 'Cerrar', { duration: 6000 }); this.nota = ''; this.recargar(); },
      error: err => this.error(err, 'No se pudo reabrir'),
    });
  }

  ver(d: DocumentoTramite) {
    this.svc.descargar(d.id).subscribe({
      next: blob => { const url = URL.createObjectURL(blob); window.open(url, '_blank'); setTimeout(() => URL.revokeObjectURL(url), 60_000); },
      error: err => this.error(err, 'No se pudo abrir el soporte'),
    });
  }

  private recargar() { this.cargar(); this.cambio.emit(this.procesoId); }

  private error(err: unknown, porDefecto: string) {
    const e = (err as { error?: { error?: string } })?.error?.error;
    this.snack.open(e || porDefecto, 'Cerrar', { duration: 7000 });
  }

  fecha(s: string | null | undefined): string {
    if (!s) return '';
    const d = new Date(s.length === 10 ? s + 'T12:00:00' : s);
    return isNaN(d.getTime()) ? s : d.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' })
      + (s.length > 10 ? ' ' + d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) : '');
  }

  peso(b: number | null): string {
    if (!b) return '';
    return b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB';
  }
}
