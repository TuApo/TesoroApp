import {
  AfterViewInit, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, input, output, signal, viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/** Lo que entrega el lienzo al guardar: el trazo recortado, en PNG con fondo transparente. */
export interface TrazoFirma {
  png: Blob;
  ancho: number;
  alto: number;
}

/**
 * Recuadro para firmar con el dedo (celular, tablet) o con el mouse. Dibuja con eventos de puntero (sirve igual para
 * dedo, lápiz y mouse) y `touch-action: none` para que firmar no desplace la página. Al guardar recorta el trazo a lo
 * que se dibujó, con un margen, para que en la libranza quede del tamaño de la línea de firma.
 *
 * El recuadro es blanco también en tema oscuro: es un papel. El PNG sale con fondo transparente y tinta oscura.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-lienzo-firma',
  standalone: true,
  imports: [MatIconModule],
  styleUrls: ['../../treasury/styles/tesoreria-comun.css'],
  template: `
    <div class="lf">
      <p class="lf-indicacion" [id]="idAyuda">{{ indicacion() }}</p>
      <div class="lf-papel" [class.lf-vacio]="vacio()">
        <canvas #lienzo class="lf-lienzo" role="img" [attr.aria-label]="'Recuadro para firmar. ' + indicacion()"
                [attr.aria-describedby]="idAyuda"
                (pointerdown)="empezar($event)" (pointermove)="mover($event)" (pointerup)="terminar($event)"
                (pointercancel)="terminar($event)" (pointerleave)="terminar($event)"></canvas>
        <span class="lf-linea" aria-hidden="true"></span>
        @if (vacio()) { <span class="lf-marca" aria-hidden="true">Firme aquí</span> }
      </div>
      <div class="lf-acciones">
        <button type="button" class="tsr-boton pequeno" (click)="cancelar.emit()" [disabled]="ocupado()">
          <mat-icon>close</mat-icon> Cancelar
        </button>
        <button type="button" class="tsr-boton pequeno" (click)="limpiar()" [disabled]="vacio() || ocupado()">
          <mat-icon>restart_alt</mat-icon> Borrar y volver a firmar
        </button>
        <button type="button" class="tsr-boton principal pequeno" (click)="guardar()" [disabled]="!suficiente() || ocupado()">
          <mat-icon>draw</mat-icon> {{ ocupado() ? 'Guardando…' : 'Guardar firma' }}
        </button>
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .lf-indicacion { margin: 0 0 6px; font-size: 0.85rem; color: var(--text-2, inherit); }
    .lf-papel {
      position: relative; width: 100%; height: 180px; border-radius: 10px;
      border: 1px solid var(--border-strong, #CBD5E1); background: #ffffff; overflow: hidden;
      box-shadow: inset 0 1px 2px rgba(15, 27, 45, 0.06);
    }
    .lf-lienzo { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; cursor: crosshair; }
    .lf-linea { position: absolute; left: 6%; right: 6%; bottom: 38px; border-bottom: 1px solid #94A3B8; pointer-events: none; }
    .lf-marca { position: absolute; left: 6%; bottom: 16px; font-size: 0.75rem; color: #64748B; pointer-events: none; }
    .lf-acciones { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; margin-top: 8px; }
    @media (max-width: 480px) { .lf-papel { height: 200px; } .lf-acciones .tsr-boton { flex: 1 1 auto; } }
  `],
})
export class LienzoFirma implements AfterViewInit {

  private readonly destroyRef = inject(DestroyRef);
  private readonly lienzo = viewChild.required<ElementRef<HTMLCanvasElement>>('lienzo');

  /** Lo que se le dice a quien firma. */
  readonly indicacion = input('Pídale a la persona que firme con el dedo dentro del recuadro.');
  /** Mientras quien usa el lienzo guarda. */
  readonly ocupado = input(false);

  readonly guardado = output<TrazoFirma>();
  readonly cancelar = output<void>();

  readonly vacio = signal(true);
  /** Un punto o una rayita no es una firma: se pide un recorrido mínimo. */
  readonly suficiente = signal(false);

  readonly idAyuda = `lf-ayuda-${Math.random().toString(36).slice(2, 8)}`;

  private ctx: CanvasRenderingContext2D | null = null;
  private escala = 1;
  private dibujando = false;
  private ultimo: { x: number; y: number } | null = null;
  private recorrido = 0;
  private caja = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };

  ngAfterViewInit(): void {
    this.preparar();
    const alCambiar = () => this.preparar();
    window.addEventListener('resize', alCambiar);
    this.destroyRef.onDestroy(() => window.removeEventListener('resize', alCambiar));
  }

  /** Ajusta el tamaño interno al de la pantalla (nítido en celulares). Cambiar de tamaño borra: se firma de nuevo. */
  private preparar(): void {
    const c = this.lienzo().nativeElement;
    const r = c.getBoundingClientRect();
    this.escala = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const ancho = Math.max(1, Math.round(r.width * this.escala));
    const alto = Math.max(1, Math.round(r.height * this.escala));
    if (c.width === ancho && c.height === alto && this.ctx) return;
    c.width = ancho;
    c.height = alto;
    this.ctx = c.getContext('2d');
    if (this.ctx) {
      this.ctx.lineCap = 'round';
      this.ctx.lineJoin = 'round';
      this.ctx.strokeStyle = '#0F1B2D';
      this.ctx.lineWidth = 2.4 * this.escala;
    }
    this.reiniciarEstado();
  }

  private punto(e: PointerEvent): { x: number; y: number } {
    const r = this.lienzo().nativeElement.getBoundingClientRect();
    return { x: (e.clientX - r.left) * this.escala, y: (e.clientY - r.top) * this.escala };
  }

  empezar(e: PointerEvent): void {
    if (this.ocupado() || !this.ctx) return;
    e.preventDefault();
    this.lienzo().nativeElement.setPointerCapture?.(e.pointerId);
    this.dibujando = true;
    const p = this.punto(e);
    this.ultimo = p;
    this.ctx.beginPath();
    this.ctx.arc(p.x, p.y, this.ctx.lineWidth / 2, 0, Math.PI * 2);
    this.ctx.fillStyle = '#0F1B2D';
    this.ctx.fill();
    this.ampliarCaja(p);
    this.vacio.set(false);
  }

  mover(e: PointerEvent): void {
    if (!this.dibujando || !this.ctx || !this.ultimo) return;
    e.preventDefault();
    const p = this.punto(e);
    this.ctx.beginPath();
    this.ctx.moveTo(this.ultimo.x, this.ultimo.y);
    this.ctx.lineTo(p.x, p.y);
    this.ctx.stroke();
    this.recorrido += Math.hypot(p.x - this.ultimo.x, p.y - this.ultimo.y) / this.escala;
    this.ultimo = p;
    this.ampliarCaja(p);
    if (this.recorrido >= 40) this.suficiente.set(true);
  }

  terminar(e: PointerEvent): void {
    if (!this.dibujando) return;
    this.dibujando = false;
    this.ultimo = null;
    this.lienzo().nativeElement.releasePointerCapture?.(e.pointerId);
  }

  limpiar(): void {
    const c = this.lienzo().nativeElement;
    this.ctx?.clearRect(0, 0, c.width, c.height);
    this.reiniciarEstado();
  }

  /** Recorta lo dibujado (con margen) y lo entrega en PNG. */
  async guardar(): Promise<void> {
    if (!this.suficiente() || this.ocupado()) return;
    const c = this.lienzo().nativeElement;
    const margen = 12 * this.escala;
    const x0 = Math.max(0, Math.floor(this.caja.x0 - margen));
    const y0 = Math.max(0, Math.floor(this.caja.y0 - margen));
    const x1 = Math.min(c.width, Math.ceil(this.caja.x1 + margen));
    const y1 = Math.min(c.height, Math.ceil(this.caja.y1 + margen));
    const recorte = document.createElement('canvas');
    recorte.width = Math.max(1, x1 - x0);
    recorte.height = Math.max(1, y1 - y0);
    recorte.getContext('2d')?.drawImage(c, x0, y0, recorte.width, recorte.height, 0, 0, recorte.width, recorte.height);
    const png = await new Promise<Blob | null>(r => recorte.toBlob(b => r(b), 'image/png'));
    if (png) this.guardado.emit({ png, ancho: recorte.width, alto: recorte.height });
  }

  private ampliarCaja(p: { x: number; y: number }): void {
    this.caja.x0 = Math.min(this.caja.x0, p.x);
    this.caja.y0 = Math.min(this.caja.y0, p.y);
    this.caja.x1 = Math.max(this.caja.x1, p.x);
    this.caja.y1 = Math.max(this.caja.y1, p.y);
  }

  private reiniciarEstado(): void {
    this.vacio.set(true);
    this.suficiente.set(false);
    this.recorrido = 0;
    this.caja = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  }
}
