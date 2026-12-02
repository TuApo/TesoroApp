import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, inject, signal, ViewChild,
} from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { SharedModule } from '@/app/shared/shared.module';
import { CapturaBiometricaService } from '@/app/core/documentos-offline/captura/captura-biometrica.service';

/**
 * Firma manuscrita sobre un lienzo propio.
 *
 * Sin librería y con pointer events: en el mostrador se firma con el dedo en
 * una tablet, con el ratón en un escritorio y a veces con lápiz óptico, y
 * `pointerdown/move/up` cubre los tres sin ramas por dispositivo.
 *
 * El lienzo se dimensiona por `devicePixelRatio`: a 1x el trazo sale pixelado
 * en pantallas retina y una firma borrosa no sirve para un contrato.
 */
@Component({
  selector: 'app-firma-dialog',
  standalone: true,
  imports: [SharedModule, MatDialogModule, MatIconModule],
  templateUrl: './firma.dialog.html',
  styleUrls: ['./firma.dialog.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FirmaDialogComponent implements AfterViewInit {
  private readonly ref = inject<MatDialogRef<FirmaDialogComponent, File | undefined>>(MatDialogRef);
  /** Textos opcionales: la firma propia (Cuenta > Perfil) no es "de la persona". */
  readonly datos = inject<{
    titulo?: string;
    pista?: string;
    /** Con caso, la firma queda cifrada en el equipo y encolada antes de cerrar (sin red). */
    casoLocal?: { casoId: string; cedula: string };
  } | null>(MAT_DIALOG_DATA, { optional: true });
  private readonly capturas = inject(CapturaBiometricaService);
  /** Falló el guardado en el equipo: no se cierra, para no perder el trazo. */
  readonly errorGuardar = signal<string | null>(null);

  @ViewChild('lienzo') private lienzo?: ElementRef<HTMLCanvasElement>;

  /** Hay trazo: sin esto se podría guardar una firma en blanco. */
  readonly firmado = signal(false);

  private ctx: CanvasRenderingContext2D | null = null;
  private trazando = false;
  /**
   * Trazos en px CSS del lienzo. Cada movimiento repinta todo y cada trazo se pinta UNA vez: antes
   * se volvía a trazar el camino entero en cada movimiento y el borde suavizado se sumaba decenas
   * de veces, así la línea salía más gruesa y más negra de lo que se dibujó (oficina APOYO, 2026-11-10).
   */
  private trazos: { x: number; y: number }[][] = [];
  private ancho = 560;
  private alto = 200;

  ngAfterViewInit(): void {
    this.preparar();
  }

  private preparar(): void {
    const c = this.lienzo?.nativeElement;
    if (!c) return;
    const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 3));
    const ancho = c.clientWidth || 560;
    const alto = c.clientHeight || 200;
    c.width = Math.round(ancho * dpr);
    c.height = Math.round(alto * dpr);
    this.ancho = ancho;
    this.alto = alto;

    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    // Grosor fijo de 2,2 px CSS: el PNG va entero (sin recorte) al documento, y una firma que ocupa
    // la mitad del lienzo (~100 px) queda con la línea en ~2 % de su alto, la misma proporción de la
    // firma electrónica (6 px en 300, FirmaPaginas de ms-templates). Tinta azul-negra de bolígrafo,
    // la misma de la firma electrónica.
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1b2233';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, ancho, alto);
    this.ctx = ctx;
  }

  /** Fondo blanco y cada trazo una sola vez (ver `trazos`). */
  private repintar(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, this.ancho, this.alto);
    for (const t of this.trazos) {
      if (t.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(t[0].x, t[0].y);
      for (let i = 1; i < t.length; i++) ctx.lineTo(t[i].x, t[i].y);
      ctx.stroke();
    }
  }

  private punto(ev: PointerEvent): { x: number; y: number } {
    const r = (ev.target as HTMLCanvasElement).getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  alBajar(ev: PointerEvent): void {
    if (!this.ctx) return;
    ev.preventDefault();
    // Captura el puntero: si el dedo se sale del lienzo a media firma, el
    // trazo se corta y hay que volver a empezar.
    (ev.target as HTMLCanvasElement).setPointerCapture(ev.pointerId);
    this.trazos.push([this.punto(ev)]);
    this.trazando = true;
    this.firmado.set(true);
  }

  alMover(ev: PointerEvent): void {
    if (!this.trazando || !this.ctx) return;
    ev.preventDefault();
    this.trazos[this.trazos.length - 1]?.push(this.punto(ev));
    this.repintar();
  }

  alSoltar(ev: PointerEvent): void {
    if (!this.trazando) return;
    this.trazando = false;
    try { (ev.target as HTMLCanvasElement).releasePointerCapture(ev.pointerId); } catch { /* ya soltado */ }
  }

  limpiar(): void {
    this.trazos = [];
    this.preparar();
    this.firmado.set(false);
  }

  guardar(): void {
    const c = this.lienzo?.nativeElement;
    if (!c || !this.firmado()) return;
    c.toBlob(async (blob) => {
      if (!blob) return;
      const caso = this.datos?.casoLocal;
      if (caso) {
        try {
          await this.capturas.registrar({
            ...caso, tipo: 'firma', mime: 'image/png', bytes: new Uint8Array(await blob.arrayBuffer()),
          });
        } catch {
          this.errorGuardar.set('No se pudo guardar la firma en este equipo. Vuelve a intentar.');
          return;
        }
      }
      this.ref.close(new File([blob], 'firma.png', { type: 'image/png' }));
    }, 'image/png');
  }

  cancelar(): void {
    this.ref.close();
  }
}
