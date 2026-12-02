import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, ViewChild, computed, inject, signal,
} from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import type { CarasCedula } from '../../../document-management/components/document-scan-dialog/caras-cedula.util';
import { Encuadre, NITIDEZ_MIN, evaluarEncuadre, mensajeEncuadre, nitidez } from './encuadre-documento';

export interface CapturaCedulaData {
  /** "Cédula de ciudadanía", "Permiso por protección temporal"… */
  nombreDocumento?: string;
}

/** `voltear`: pausa entre caras para que quede claro que toca el reverso. */
type Paso = 'frente' | 'voltear' | 'reverso' | 'revisar';
interface Rect { x: number; y: number; w: number; h: number; }

/**
 * Cámara del documento de identidad de Contratación con la MISMA forma, diseño y criterio que
 * el formulario de vacantes (Tu-Apo-Web, form-vacancies-v2), pedido 2026-11-04:
 *
 * - recuadro con la proporción de la cédula, blanco punteado mientras no encaja y verde cuando
 *   sí, con el resto oscurecido; aviso de qué falta;
 * - "Capturar" deshabilitado hasta que la cédula encaja ~0,5 s (`encuadre-documento.ts`);
 * - se guarda lo que está dentro del recuadro + 10 % (el servidor recorta exacto al borde,
 *   endereza y corrige la luz); video 4K; foto movida u oscura = se repite;
 * - frente → reverso → revisión con las dos fotos ("Volver a tomar" en cada una).
 *
 * Cierra con `{ frente, reverso }` en JPEG (`CarasCedula`) o `undefined` si se cancela. Lo que
 * sigue (subir, IA, hoja al 150 %) lo hace `CedulaCamaraService` como antes.
 */
@Component({
  selector: 'app-captura-cedula-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule],
  templateUrl: './captura-cedula-dialog.component.html',
  styleUrls: ['./captura-cedula-dialog.component.css'],
})
export class CapturaCedulaDialogComponent implements AfterViewInit, OnDestroy {
  private readonly ref = inject(MatDialogRef<CapturaCedulaDialogComponent, CarasCedula | undefined>);
  readonly data = inject<CapturaCedulaData | null>(MAT_DIALOG_DATA, { optional: true });

  @ViewChild('video') private videoRef?: ElementRef<HTMLVideoElement>;
  @ViewChild('guia') private guiaRef?: ElementRef<HTMLElement>;

  readonly paso = signal<Paso>('frente');
  readonly fotos = signal<{ frente?: string; reverso?: string }>({});
  readonly encuadreOk = signal(false);
  readonly avisoEncuadre = signal('');
  readonly avisoError = signal('');
  readonly errorCamara = signal('');
  readonly espejo = signal(false);
  readonly procesando = signal(false);
  /**
   * Qué documento trae la persona (pedido 2026-11-27): la cédula (tarjeta) o la CONTRASEÑA de la
   * Registraduría, que es una hoja CUADRADA con QR. Con contraseña el recuadro es cuadrado, no se
   * exige el encuadre de tarjeta (papel blanco sobre mesa clara no se detecta bien) y el servidor
   * la guarda sin recortarla a ID-1.
   */
  readonly contrasena = signal(false);
  /** Se puede cambiar de documento solo antes de la primera foto. */
  readonly puedeElegir = computed(() => this.paso() === 'frente' && !this.fotos().frente && !this.fotos().reverso);
  /** Desde la revisión se puede repetir UNA cara y volver a la revisión. */
  private repitiendo = false;

  readonly nombre = computed(() => this.contrasena() ? 'Contraseña'
    : (this.data?.nombreDocumento || 'Documento de identidad'));
  readonly ayudaRevision = computed(() => this.contrasena()
    ? 'Que se lean el número, los nombres y, atrás, las fechas y el código QR.'
    : 'Que se lean el número, los nombres y, atrás, las líneas con <<<.');
  /** Cómo se llama el papel en los textos: "la cédula" o "la contraseña". */
  readonly elDoc = computed(() => this.contrasena() ? 'la contraseña' : 'la cédula');
  readonly titulo = computed(() => this.paso() === 'frente' ? 'Cara 1 de 2 · Frente'
    : this.paso() === 'voltear' ? 'Frente listo'
    : this.paso() === 'reverso' ? 'Cara 2 de 2 · Reverso' : 'Revise las dos fotos');
  /** Error al preparar las fotos: se muestra en vez de quedarse sin hacer nada. */
  readonly errorUsar = signal('');
  readonly ayuda = computed(() => this.contrasena()
    ? (this.paso() === 'frente'
      ? 'El lado de la foto y el número. Sobre una mesa, con buena luz, que la hoja llene el recuadro.'
      : 'El lado del código QR y las fechas. Igual: sobre una mesa, que llene el recuadro.')
    : (this.paso() === 'frente'
      ? 'El lado de la foto y el número. Póngalo sobre una mesa, con buena luz, y que llene el recuadro.'
      : 'El lado de las huellas y la fecha de expedición. Igual: sobre una mesa, que llene el recuadro.'));

  /** Cédula o contraseña. Solo antes de la primera foto; vuelve a vigilar con el recuadro nuevo. */
  elegir(contrasena: boolean): void {
    if (!this.puedeElegir() || this.contrasena() === contrasena) return;
    this.contrasena.set(contrasena);
    this.avisoError.set('');
    // El recuadro cambia de forma en el siguiente pintado: se vigila de nuevo después.
    setTimeout(() => this.vigilar(), 0);
  }

  private stream: MediaStream | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private seguidos = 0;
  private fallos = 0;
  private desde = 0;
  private lienzo: HTMLCanvasElement | null = null;

  ngAfterViewInit(): void {
    void this.abrirCamara();
  }

  ngOnDestroy(): void {
    this.cerrarCamara();
  }

  // ─────────────────────────── cámara ───────────────────────────

  private async abrirCamara(): Promise<void> {
    this.errorCamara.set('');
    try {
      // 4K donde la cámara lo dé: con 1080 en un celular vertical la cédula quedaba en ~930 px
      // y la letra pequeña no se leía. facingMode como preferencia (un portátil no tiene trasera).
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
        audio: false,
      });
      const pista: any = this.stream.getVideoTracks()[0];
      try { await pista?.applyConstraints?.({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* sin soporte */ }
      const real = pista?.getSettings?.().facingMode;
      this.espejo.set(real === 'user');
      const v = this.videoRef?.nativeElement;
      if (v) {
        v.srcObject = this.stream;
        await v.play().catch(() => { });
      }
      this.vigilar();
    } catch {
      this.errorCamara.set('No se pudo abrir la cámara. Revisa el permiso del navegador o usa "Reemplazar" para subir la hoja escaneada.');
    }
  }

  private cerrarCamara(): void {
    this.parar();
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
  }

  // ─────────────────────────── encuadre ───────────────────────────

  private vigilar(): void {
    this.parar();
    this.encuadreOk.set(false);
    this.seguidos = 0;
    this.fallos = 0;
    this.desde = Date.now();
    this.avisoEncuadre.set(mensajeEncuadre(null, 0));
    this.timer = setInterval(() => this.revisar(), 250);
  }

  private parar(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** El recuadro en píxeles del video crudo (deshace el `object-fit: cover` y el espejo). */
  private guiaEnVideo(v: HTMLVideoElement): Rect | null {
    const g = this.guiaRef?.nativeElement;
    if (!g || !v.videoWidth || !v.videoHeight) return null;
    const vr = v.getBoundingClientRect(), gr = g.getBoundingClientRect();
    if (!vr.width || !vr.height || !gr.width || !gr.height) return null;
    const s = Math.max(vr.width / v.videoWidth, vr.height / v.videoHeight);
    const offX = vr.left + (vr.width - v.videoWidth * s) / 2;
    const offY = vr.top + (vr.height - v.videoHeight * s) / 2;
    const w = gr.width / s, h = gr.height / s;
    let x = (gr.left - offX) / s;
    if (this.espejo()) x = v.videoWidth - x - w;
    return { x, y: (gr.top - offY) / s, w, h };
  }

  private expandir(r: Rect, f: number, vw: number, vh: number): Rect {
    const x = Math.max(0, r.x - r.w * f), y = Math.max(0, r.y - r.h * f);
    return { x, y, w: Math.min(vw, r.x + r.w * (1 + f)) - x, h: Math.min(vh, r.y + r.h * (1 + f)) - y };
  }

  private gris(fuente: CanvasImageSource, r: Rect, W: number, H: number): Float32Array {
    const l = this.lienzo ??= document.createElement('canvas');
    l.width = W; l.height = H;
    const ctx = l.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('sin 2d');
    ctx.drawImage(fuente, r.x, r.y, r.w, r.h, 0, 0, W, H);
    const d = ctx.getImageData(0, 0, W, H).data;
    const g = new Float32Array(W * H);
    for (let i = 0, p = 0; p < g.length; i += 4, p++) g[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    return g;
  }

  /** Un cuadro: región del recuadro + 20 %, a 360 px de ancho (~10 ms). */
  private revisar(): void {
    if (this.paso() === 'revisar' || this.paso() === 'voltear' || this.procesando()) return;
    const v = this.videoRef?.nativeElement;
    if (!v || !v.videoWidth) return;
    // Contraseña: hoja de papel, el detector de tarjeta no aplica. Se captura cuando la persona
    // quiera; lo borroso u oscuro se sigue frenando al capturar (nitidez).
    if (this.contrasena()) {
      this.encuadreOk.set(true);
      this.avisoEncuadre.set('Ponga la contraseña dentro del recuadro y pulse Capturar.');
      return;
    }
    const g = this.guiaEnVideo(v);
    if (!g) return;
    const r = this.expandir(g, 0.2, v.videoWidth, v.videoHeight);
    const W = 360, H = Math.max(40, Math.round(W * r.h / r.w)), k = W / r.w;
    let e: Encuadre;
    try {
      e = evaluarEncuadre(this.gris(v, r, W, H), W, H, { x: (g.x - r.x) * k, y: (g.y - r.y) * k, w: g.w * k, h: g.h * k });
    } catch {
      // El navegador no deja leer el video: no se puede comprobar y no se bloquea (el servidor
      // revisa cada cara con IA de todos modos).
      this.parar();
      this.encuadreOk.set(true);
      this.avisoEncuadre.set('');
      return;
    }
    if (e.ok) { this.seguidos++; this.fallos = 0; }
    else if (++this.fallos >= 2) this.seguidos = 0;
    const ok = this.seguidos >= 2;
    if (ok && !this.encuadreOk()) this.avisoError.set('');
    this.encuadreOk.set(ok);
    this.avisoEncuadre.set(mensajeEncuadre(e, (Date.now() - this.desde) / 1000));
  }

  // ─────────────────────────── captura ───────────────────────────

  async capturar(): Promise<void> {
    if (!this.encuadreOk() || this.procesando() || this.paso() === 'revisar' || this.paso() === 'voltear') return;
    const v = this.videoRef?.nativeElement;
    if (!v || !v.videoWidth) return;
    const g = this.guiaEnVideo(v);
    if (!g) return;
    this.procesando.set(true);
    try {
      // Recuadro + 10 %: entran las cuatro esquinas aunque la tarjeta sobresalga un poco.
      const m = this.expandir(g, 0.10, v.videoWidth, v.videoHeight);
      const tope = Math.min(1, 2400 / Math.max(m.w, m.h));
      const lienzo = document.createElement('canvas');
      lienzo.width = Math.round(m.w * tope);
      lienzo.height = Math.round(m.h * tope);
      const ctx = lienzo.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(v, m.x, m.y, m.w, m.h, 0, 0, lienzo.width, lienzo.height);

      const W = 640, H = Math.max(3, Math.round(lienzo.height * W / lienzo.width));
      let nit: number | null = null;
      try { nit = nitidez(this.gris(lienzo, { x: 0, y: 0, w: lienzo.width, h: lienzo.height }, W, H), W, H); } catch { nit = null; }
      if (nit !== null && nit < NITIDEZ_MIN) {
        this.avisoError.set('La foto salió borrosa u oscura. Apoye el documento en una mesa con buena luz, quédese quieto y tómela de nuevo.');
        return;
      }

      const url = lienzo.toDataURL('image/jpeg', 0.92);
      const cara = this.paso() as 'frente' | 'reverso';
      this.fotos.update(f => ({ ...f, [cara]: url }));
      const f = this.fotos();
      if (this.repitiendo || (f.frente && f.reverso)) {
        this.repitiendo = false;
        this.paso.set('revisar');
        this.parar();
      } else if (cara === 'frente') {
        // Pausa explícita: antes pasaba al reverso en un instante y no se notaba el cambio.
        this.parar();
        this.encuadreOk.set(false);
        this.paso.set('voltear');
        try { navigator.vibrate?.(120); } catch { /* sin vibración */ }
      } else {
        this.paso.set('frente');
        this.vigilar();
      }
    } finally {
      this.procesando.set(false);
    }
  }

  /** Desde la pausa: otra vez el frente, y de nuevo a la pausa (todavía falta el reverso). */
  repetirFrente(): void {
    this.repitiendo = false;
    this.avisoError.set('');
    this.paso.set('frente');
    this.vigilar();
  }

  /** Tras la pausa: ahora sí, el reverso. */
  continuarReverso(): void {
    this.avisoError.set('');
    this.paso.set('reverso');
    this.vigilar();
  }

  /** Desde la revisión: repetir una cara y volver a la revisión. */
  repetir(cara: 'frente' | 'reverso'): void {
    this.repitiendo = true;
    this.avisoError.set('');
    this.paso.set(cara);
    if (!this.stream) void this.abrirCamara(); else this.vigilar();
  }

  usar(): void {
    const f = this.fotos();
    if (!f.frente || !f.reverso) return;
    this.errorUsar.set('');
    try {
      const base = this.nombre().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_');
      const caras: CarasCedula = {
        frente: aArchivo(f.frente, `${base}_frente.jpg`),
        reverso: aArchivo(f.reverso, `${base}_reverso.jpg`),
        ...(this.contrasena() ? { contrasena: true } : {}),
      };
      this.cerrarCamara();
      this.ref.close(caras);
    } catch {
      this.errorUsar.set('No se pudieron preparar las fotos. Vuelva a tomarlas.');
    }
  }

  cancelar(): void {
    this.cerrarCamara();
    this.ref.close(undefined);
  }
}

/**
 * dataURL → File decodificando el base64 aquí mismo. NO con `fetch(dataUrl)`: la CSP de
 * TesoroApp (meta en index.html) no permite `data:` en connect-src; el fetch se rechazaba y
 * "Usar estas fotos" no hacía nada (2026-11-04).
 */
export function aArchivo(dataUrl: string, nombre: string): File {
  const coma = dataUrl.indexOf(',');
  const cabecera = coma > 0 ? dataUrl.slice(0, coma) : '';
  if (!cabecera.startsWith('data:') || !cabecera.endsWith(';base64')) throw new Error('dataURL no válida');
  const tipo = cabecera.slice(5, -7) || 'image/jpeg';
  const bin = atob(dataUrl.slice(coma + 1));
  const bytes = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
  return new File([bytes], nombre, { type: tipo });
}
