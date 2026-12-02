import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, NgZone, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';

import { detectarGama, movimientoReducido } from '@/app/core/utils/gama-dispositivo';

import type { EscenaVelitas } from './velitas-3d.escena';

/** Velas para el 7 y 8 de diciembre. Se prenden con clic o con el botón. */
@Component({
  selector: 'app-velitas-3d',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-html2canvas-ignore': 'true' },
  template: `
    @if (imagenFija()) {
      <svg class="fija" viewBox="0 0 640 360" role="img" aria-label="Velas de colores sobre un andén">
        <rect x="0" y="282" width="640" height="78" fill="#5A6A62" />
        @for (v of velasFijas; track v.x; let i = $index) {
          <rect [attr.x]="v.x" [attr.y]="v.y" width="20" [attr.height]="282 - v.y" rx="3" [attr.fill]="v.color" />
          @if (i < encendidas()) {
            <circle [attr.cx]="v.x + 10" [attr.cy]="v.y - 24" r="26" fill="var(--lime)" fill-opacity=".22" />
            <path [attr.d]="llama(v.x + 10, v.y - 6)" fill="var(--lime)" />
          }
        }
      </svg>
    } @else {
      <canvas #lienzo class="lienzo" aria-hidden="true"></canvas>
    }
    <div class="barra">
      <p class="cuenta" aria-live="polite">{{ cuenta() }}</p>
      <div class="acciones">
        <button type="button" (click)="prenderUna()" [disabled]="encendidas() === total()">Prender una vela</button>
        @if (encendidas() > 0) { <button type="button" class="suave" (click)="apagar()">Apagar todas</button> }
      </div>
    </div>
  `,
  styles: [`
    :host {
      position: relative; display: block; width: 100%; aspect-ratio: 16 / 9; overflow: hidden;
      border-radius: 18px; background: linear-gradient(180deg, var(--navy-deep) 0%, var(--navy) 100%);
    }
    .lienzo, .fija { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .lienzo { cursor: pointer; touch-action: pan-y; }
    .barra {
      position: absolute; left: 12px; right: 12px; bottom: 12px; display: flex; flex-wrap: wrap; align-items: center;
      justify-content: space-between; gap: 8px;
    }
    .cuenta { margin: 0; padding: 7px 12px; border-radius: 10px; font-size: 13px; color: #fff; background: rgba(0, 0, 0, .5); }
    .acciones { display: flex; gap: 8px; }
    button {
      min-height: 40px !important; padding: 0 14px; border-radius: 10px; border: 0; cursor: pointer;
      font: 700 13px var(--font-sans); color: var(--navy-deep); background: var(--lime);
    }
    button.suave { background: rgba(0, 0, 0, .5); color: #fff; font-weight: 600; }
    button:disabled { opacity: .55; cursor: default; }
    button:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
    @media (max-width: 640px) { :host { aspect-ratio: 4 / 3; } }
    @media print { :host { display: none; } }
  `],
})
export class Velitas3dComponent {
  private readonly lienzo = viewChild<ElementRef<HTMLCanvasElement>>('lienzo');
  private readonly zona = inject(NgZone);
  private escena: EscenaVelitas | null = null;
  private destruido = false;

  protected readonly imagenFija = signal(movimientoReducido());
  protected readonly encendidas = signal(0);
  protected readonly total = signal(10);
  protected readonly cuenta = computed(() => {
    const n = this.encendidas();
    return n === 0 ? 'Toca una vela para prenderla.' : `${n} de ${this.total()} velas prendidas`;
  });
  protected readonly velasFijas = Array.from({ length: 10 }, (_, i) => ({
    x: 62 + i * 54,
    y: 186 + ((i * 7) % 5) * 9,
    color: ['#F3EBD8', '#E8BC63', '#E0525E', '#5FCF9B', '#8FB5E8'][i % 5],
  }));

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destruido = true;
      this.escena?.destruir();
      this.escena = null;
    });
    afterNextRender(() => {
      if (!this.imagenFija()) this.zona.runOutsideAngular(() => void this.montar());
    });
  }

  protected llama(x: number, y: number): string {
    return `M${x} ${y} q-11 -14 0 -34 q11 20 0 34Z`;
  }

  private async montar(): Promise<void> {
    try {
      const [THREE, { crearEscenaVelitas, velasPorGama }] = await Promise.all([import('three'), import('./velitas-3d.escena')]);
      const canvas = this.lienzo()?.nativeElement;
      if (this.destruido || !canvas) return;
      const gama = detectarGama();
      this.zona.run(() => this.total.set(velasPorGama(gama)));
      this.escena = crearEscenaVelitas(THREE, {
        canvas,
        gama,
        alCambiar: n => this.zona.run(() => this.encendidas.set(n)),
        alDetener: motivo => {
          if (motivo !== 'movimiento') return; // sigue prendiendo con clic, sin animación
          this.zona.run(() => {
            this.escena?.destruir();
            this.escena = null;
            this.total.set(10);
            this.encendidas.update(n => Math.min(n, 10));
            this.imagenFija.set(true);
          });
        },
      });
      this.escena.iniciar();
    } catch {
      this.imagenFija.set(true); // sin WebGL: queda la imagen fija
    }
  }

  protected prenderUna(): void {
    if (this.escena) this.escena.encenderSiguiente();
    else this.encendidas.update(n => Math.min(n + 1, this.total()));
  }

  protected apagar(): void {
    if (this.escena) this.escena.apagarTodas();
    else this.encendidas.set(0);
  }
}
