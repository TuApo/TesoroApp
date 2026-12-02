import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, Output,
  SimpleChanges, ViewChild, computed, inject, signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';

import {
  ArchivoCaso, CasoAfiliacionService, CasoExpediente, DocumentoCheck, EventoCaso, PasoCaso,
} from '../../services/caso-afiliacion.service';
import { ZonaArchivosDirective } from '../tramite-eps/zona-archivos.directive';

type Filtro = 'todo' | 'notas' | 'sistema';
type KindVista = 'pdf' | 'imagen' | 'otro';

interface Vista { clave: string; archivo: ArchivoCaso; cargando: boolean; error: boolean; url?: string; segura?: SafeResourceUrl; kind: KindVista; }
interface Pendiente { file: File; url: string | null; }
interface Grupo { dia: string; eventos: EventoCaso[]; }

/** Ícono por categoría de evento del sistema. */
const ICONO: Record<string, string> = {
  CONTRATACION: 'handshake', CONFIRMACION: 'verified_user', CONTACTO: 'call', EDICION: 'edit_note',
  GENERACION: 'picture_as_pdf', TRAMITE: 'swap_horiz', ENVIO: 'outgoing_mail', DOCUMENTO: 'upload_file', NOTA: 'chat',
};

/** Pasos que se pintan como un solo bloque «Validadores». */
const VALIDADORES = ['afiliaciones', 'coordinador', 'nomina', 'pago_seguridad'];

const MAX_MENSAJE_BYTES = 12 * 1024 * 1024;   // ms-hr acepta 15 MB por petición

/**
 * EXPEDIENTE DEL CASO de afiliación de un contrato (ms-hr V82), reutilizable en Confirmación de
 * ingresos y en Gestión de afiliaciones:
 *
 *  - Stepper del proceso completo (contratación → validadores → documento EPS → trámite →
 *    remitido → respuesta → afiliado) con fecha y quién en cada paso.
 *  - Checklist de documentos (cédula, ADRES, documento EPS, remisión, respuesta, confirmaciones,
 *    adjuntos del chat) con vista previa en línea.
 *  - Bitácora (chat) fija arriba a la derecha: notas, pantallazos pegados o arrastrados, archivos
 *    y los eventos del sistema intercalados, con fecha, hora y usuario.
 *
 * El trámite EPS se abre solo al cargar (ms-hr), así que ya no hace falta «Abrir trámite».
 * Las acciones del trámite (subir soportes por etapa, remitir, rechazar…) se proyectan con
 * `<ng-content>` para no duplicar `app-tramite-eps-panel`.
 */
@Component({
  selector: 'app-caso-afiliacion',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, MatButtonModule, MatIconModule, MatTooltipModule, MatProgressBarModule, MatSnackBarModule,
    ZonaArchivosDirective],
  templateUrl: './caso-afiliacion.component.html',
  styleUrls: ['./caso-afiliacion.component.css'],
})
export class CasoAfiliacionComponent implements OnChanges, OnDestroy {
  @Input({ required: true }) procesoId!: number;
  /** Súbelo (p. ej. tras un `(cambio)` del panel del trámite) para recargar el expediente. */
  @Input() version = 0;
  /** false = solo lectura: no abre el trámite EPS al cargar. */
  @Input() abrirTramite = true;
  /** Algo cambió en el caso (se abrió el trámite, se publicó en la bitácora). Emite el procesoId. */
  @Output() cambio = new EventEmitter<number>();

  @ViewChild('hilo') hilo?: ElementRef<HTMLElement>;

  private svc = inject(CasoAfiliacionService);
  private snack = inject(MatSnackBar);
  private sanitizer = inject(DomSanitizer);

  caso = signal<CasoExpediente | null>(null);
  cargando = signal(false);
  enviando = signal(false);
  filtro = signal<Filtro>('todo');
  abierto = signal<string | null>(null);          // fila del checklist desplegada
  vista = signal<Vista | null>(null);
  pendientes = signal<Pendiente[]>([]);
  arrastrando = signal(false);
  mensaje = '';

  private blobs = new Map<string, string>();       // clave → objectURL, para no pedir dos veces

  readonly pasos = computed(() => this.agruparPasos(this.caso()?.pasos ?? []));

  readonly grupos = computed<Grupo[]>(() => {
    const f = this.filtro();
    const evs = (this.caso()?.eventos ?? []).filter(e =>
      f === 'todo' || (f === 'notas' ? e.tipo !== 'SISTEMA' || e.categoria === 'DOCUMENTO' : e.tipo === 'SISTEMA'));
    const out: Grupo[] = [];
    for (const e of evs) {
      const dia = this.dia(e.fecha);
      const g = out[out.length - 1];
      if (g && g.dia === dia) g.eventos.push(e); else out.push({ dia, eventos: [e] });
    }
    return out;
  });

  readonly pesoPendiente = computed(() => this.pendientes().reduce((s, p) => s + p.file.size, 0));

  ngOnChanges(ch: SimpleChanges) {
    if (ch['procesoId'] || ch['version']) this.cargar(!!ch['procesoId']);
  }

  ngOnDestroy() {
    this.blobs.forEach(u => URL.revokeObjectURL(u));
    this.pendientes().forEach(p => p.url && URL.revokeObjectURL(p.url));
  }

  cargar(alFinal = true) {
    if (!this.procesoId) return;
    this.cargando.set(true);
    this.svc.caso(this.procesoId, this.abrirTramite).subscribe({
      next: c => {
        this.caso.set(c);
        this.cargando.set(false);
        this.precargarMiniaturas(c);
        if (c.tramiteCreadoAhora) {
          this.snack.open(`Trámite EPS abierto automáticamente${c.tramite?.epsNombre ? ' · ' + c.tramite.epsNombre : ''}`, 'Cerrar', { duration: 3500 });
          this.cambio.emit(this.procesoId);
        }
        if (alFinal) this.alFinal();
      },
      error: err => { this.cargando.set(false); this.error(err, 'No se pudo cargar el expediente del caso'); },
    });
  }

  // ── stepper ──────────────────────────────────────────────────────────────

  /** Los cuatro validadores se agrupan en un bloque; el resto va tal cual. */
  private agruparPasos(pasos: PasoCaso[]): Array<{ clave: string; titulo: string; estado: string; fecha: string | null; usuario: string | null; detalle: string | null; sub?: PasoCaso[] }> {
    const out: Array<{ clave: string; titulo: string; estado: string; fecha: string | null; usuario: string | null; detalle: string | null; sub?: PasoCaso[] }> = [];
    const vals = pasos.filter(p => VALIDADORES.includes(p.clave));
    for (const p of pasos) {
      if (VALIDADORES.includes(p.clave)) {
        if (p.clave !== VALIDADORES[0]) continue;
        const hechos = vals.filter(v => v.estado === 'hecho').length;
        const ult = vals.filter(v => v.fecha).sort((a, b) => (b.fecha! > a.fecha! ? 1 : -1))[0];
        out.push({ clave: 'validadores', titulo: 'Validadores', estado: hechos === vals.length ? 'hecho' : hechos ? 'curso' : 'pendiente',
          fecha: ult?.fecha ?? null, usuario: ult?.usuario ?? null, detalle: `${hechos} de ${vals.length} confirmados`, sub: vals });
      } else {
        out.push(p);
      }
    }
    return out;
  }

  esActual(clave: string): boolean {
    const c = this.caso()?.estadoClave;
    return c === clave || (clave === 'validadores' && VALIDADORES.includes(c ?? ''));
  }

  icono(estado: string): string {
    return estado === 'hecho' ? 'check' : estado === 'curso' ? 'schedule' : estado === 'mal' ? 'close' : 'radio_button_unchecked';
  }

  // ── checklist y vista previa ─────────────────────────────────────────────

  alternar(d: DocumentoCheck) {
    this.abierto.set(this.abierto() === d.clave ? null : d.clave);
    if (this.abierto() === d.clave && d.archivos.length && !this.vista()) this.previsualizar(d.archivos[0]);
  }

  claveArchivo(a: ArchivoCaso): string { return `${a.fuente}:${a.id ?? ''}:${a.documentId ?? ''}:${a.versionId ?? ''}`; }

  enVista(a: ArchivoCaso): boolean { return this.vista()?.clave === this.claveArchivo(a); }

  previsualizar(a: ArchivoCaso) {
    const clave = this.claveArchivo(a);
    if (this.vista()?.clave === clave) { this.vista.set(null); return; }
    const kind = this.kind(a.mime, a.nombre);
    const ya = this.blobs.get(clave);
    if (ya) { this.vista.set({ clave, archivo: a, cargando: false, error: false, url: ya, segura: this.seguro(ya), kind }); return; }
    this.vista.set({ clave, archivo: a, cargando: true, error: false, kind });
    this.svc.descargar(a).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        this.blobs.set(clave, url);
        if (this.vista()?.clave !== clave) return;
        this.vista.set({ clave, archivo: a, cargando: false, error: false, url, segura: this.seguro(url),
          kind: blob.type ? this.kind(blob.type, a.nombre) : kind });
      },
      error: () => { if (this.vista()?.clave === clave) this.vista.set({ clave, archivo: a, cargando: false, error: true, kind }); },
    });
  }

  abrirPestana(a: ArchivoCaso) {
    const ya = this.blobs.get(this.claveArchivo(a));
    if (ya) { window.open(ya, '_blank'); return; }
    this.svc.descargar(a).subscribe({
      next: blob => { const u = URL.createObjectURL(blob); this.blobs.set(this.claveArchivo(a), u); window.open(u, '_blank'); },
      error: err => this.error(err, 'No se pudo abrir el archivo'),
    });
  }

  descargar(a: ArchivoCaso) {
    const disparar = (u: string) => { const el = document.createElement('a'); el.href = u; el.download = a.nombre || 'documento'; el.click(); };
    const ya = this.blobs.get(this.claveArchivo(a));
    if (ya) { disparar(ya); return; }
    this.svc.descargar(a).subscribe({
      next: blob => { const u = URL.createObjectURL(blob); this.blobs.set(this.claveArchivo(a), u); disparar(u); },
      error: err => this.error(err, 'No se pudo descargar el archivo'),
    });
  }

  private seguro(url: string): SafeResourceUrl { return this.sanitizer.bypassSecurityTrustResourceUrl(url); }

  private kind(mime: string | null, nombre: string | null): KindVista {
    const m = (mime || '').toLowerCase(), n = (nombre || '').toLowerCase();
    if (m.includes('pdf') || n.endsWith('.pdf')) return 'pdf';
    if (m.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp)$/.test(n)) return 'imagen';
    return 'otro';
  }

  esImagen(a: ArchivoCaso): boolean { return this.kind(a.mime, a.nombre) === 'imagen'; }

  /** Miniaturas de los pantallazos del chat: clave → objectURL. */
  miniaturas = signal<Record<string, string>>({});
  private pidiendo = new Set<string>();

  /** Precarga las imágenes adjuntas de la bitácora (las 40 más recientes) para pintarlas en el hilo. */
  private precargarMiniaturas(c: CasoExpediente) {
    const imgs = c.eventos.flatMap(e => e.adjuntos ?? []).filter(a => a.fuente === 'BITACORA' && this.esImagen(a)).slice(-40);
    for (const a of imgs) {
      const clave = this.claveArchivo(a);
      const ya = this.blobs.get(clave);
      if (ya) { this.miniaturas.update(m => ({ ...m, [clave]: ya })); continue; }
      if (this.pidiendo.has(clave)) continue;
      this.pidiendo.add(clave);
      this.svc.descargar(a).subscribe({
        next: blob => {
          const u = URL.createObjectURL(blob);
          this.blobs.set(clave, u);
          this.miniaturas.update(m => ({ ...m, [clave]: u }));
          this.alFinal();
        },
        error: () => this.pidiendo.delete(clave),
      });
    }
  }

  // ── chat ─────────────────────────────────────────────────────────────────

  /**
   * Archivos soltados o pegados sobre la bitácora (directiva {@link ZonaArchivosDirective}):
   * Ctrl+V funciona con el foco en la nota o con el ratón sobre el chat, y el pantallazo llega
   * ya renombrado con fecha y hora. Quedan como adjuntos pendientes hasta «Enviar».
   */
  recibir(files: File[]) {
    if (this.enviando()) return;
    this.agregar(files);
  }

  elegir(ev: Event) {
    const input = ev.target as HTMLInputElement;
    this.agregar(Array.from(input.files ?? []));
    input.value = '';
  }

  private agregar(files: File[]) {
    if (!files.length) return;
    const nuevos = files.map(f => ({ file: f, url: f.type.startsWith('image/') ? URL.createObjectURL(f) : null }));
    this.pendientes.set([...this.pendientes(), ...nuevos]);
  }

  quitar(p: Pendiente) {
    if (p.url) URL.revokeObjectURL(p.url);
    this.pendientes.set(this.pendientes().filter(x => x !== p));
  }

  teclado(ev: KeyboardEvent) {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); this.enviar(); }
  }

  enviar() {
    const texto = this.mensaje.trim();
    const files = this.pendientes().map(p => p.file);
    if ((!texto && !files.length) || this.enviando()) return;
    if (this.pesoPendiente() > MAX_MENSAJE_BYTES) {
      this.snack.open('Los adjuntos pasan de 12 MB: envíalos en varios mensajes.', 'Cerrar', { duration: 5000 });
      return;
    }
    this.enviando.set(true);
    this.svc.publicar(this.procesoId, texto || null, files).subscribe({
      next: r => {
        this.enviando.set(false);
        this.mensaje = '';
        this.pendientes().forEach(p => p.url && URL.revokeObjectURL(p.url));
        this.pendientes.set([]);
        if (r.detalles?.length) this.snack.open(r.detalles.join(' · '), 'Cerrar', { duration: 8000 });
        this.cambio.emit(this.procesoId);
        this.cargar(true);   // recarga: el checklist de adjuntos y los participantes también cambian
      },
      error: err => { this.enviando.set(false); this.error(err, 'No se pudo publicar en la bitácora'); },
    });
  }

  private alFinal() {
    setTimeout(() => { const el = this.hilo?.nativeElement; if (el) el.scrollTop = el.scrollHeight; }, 0);
  }

  iconoEvento(e: EventoCaso): string { return ICONO[e.categoria] ?? 'info'; }

  // ── formato ──────────────────────────────────────────────────────────────

  /** Parte local del correo: «ana.perez@x.co» → «ana.perez». */
  quien(u: string | null | undefined): string {
    if (!u) return '';
    return u.includes('@') ? u.split('@')[0] : u;
  }

  iniciales(u: string | null | undefined): string {
    const q = this.quien(u).replace(/[._-]+/g, ' ').trim();
    const partes = q.split(/\s+/).filter(Boolean);
    return ((partes[0]?.[0] ?? '?') + (partes[1]?.[0] ?? '')).toUpperCase();
  }

  /** Color estable por usuario para el avatar. */
  tono(u: string | null | undefined): number {
    let h = 0;
    for (const c of u || '') h = (h * 31 + c.charCodeAt(0)) % 360;
    return h;
  }

  private parse(s: string | null | undefined): Date | null {
    if (!s) return null;
    const d = new Date(s.length === 10 ? s + 'T12:00:00' : s);
    return isNaN(d.getTime()) ? null : d;
  }

  fecha(s: string | null | undefined): string {
    const d = this.parse(s);
    if (!d) return '';
    const dia = d.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: '2-digit' });
    return s!.length === 10 ? dia : `${dia} ${d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}`;
  }

  hora(s: string | null | undefined): string {
    const d = this.parse(s);
    return d ? d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) : '';
  }

  private dia(s: string | null | undefined): string {
    const d = this.parse(s);
    if (!d) return 'Sin fecha';
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const x = new Date(d); x.setHours(0, 0, 0, 0);
    const dif = Math.round((hoy.getTime() - x.getTime()) / 86_400_000);
    if (dif === 0) return 'Hoy';
    if (dif === 1) return 'Ayer';
    return d.toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }

  peso(b: number | null | undefined): string {
    if (!b) return '';
    return b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
  }

  private error(err: unknown, porDefecto: string) {
    const e = (err as { error?: { error?: string } })?.error?.error;
    this.snack.open(e || porDefecto, 'Cerrar', { duration: 7000 });
  }
}
