import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, NgZone, afterNextRender, inject, signal, viewChild } from '@angular/core';

import { detectarGama, movimientoReducido } from '@/app/core/utils/gama-dispositivo';

import type { EscenaBelen } from './belen-3d.escena';

const AYUDA = 'Arrastra para mirar alrededor. Toca una figura para saber quién es.';

/**
 * Pesebre colombiano en 3D: figuras de barro, musgo, río de papel aluminio y establo
 * de guadua. Procedural, sin modelos externos. Los Reyes se acercan cada día hasta el
 * 6 de enero y el Niño aparece la noche del 24.
 *
 * Con movimiento reducido, o sin WebGL, se ve una imagen fija. La escena y `three` se
 * cargan solo cuando este componente entra a la pantalla.
 */
@Component({
  selector: 'app-belen-3d',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-html2canvas-ignore': 'true' },
  template: `
    @if (imagenFija()) {
      <svg class="fija" viewBox="0 0 640 360" role="img" aria-label="Pesebre con establo de guadua bajo la Estrella">
        <polygon points="0,250 90,170 180,235 280,150 380,235 470,160 560,240 640,190 640,360 0,360" fill="#1C4B3C" />
        <path d="M0 300 Q 160 262 320 290 T 640 280 V360 H0Z" fill="#2F6B3F" />
        <path d="M60 360 Q 110 318 92 292 L 118 288 Q 150 322 112 360Z" fill="#B8CBDD" />
        <polygon points="196,158 320,102 444,158 430,170 320,122 210,170" fill="#A8843F" />
        <g stroke="#B9A35C" stroke-width="7" stroke-linecap="round">
          <line x1="222" y1="168" x2="222" y2="300" /><line x1="418" y1="168" x2="418" y2="300" />
        </g>
        <g stroke="#8F7C42" stroke-width="4">
          @for (x of canasFondo; track x) { <line [attr.x1]="x" y1="168" [attr.x2]="x" y2="296" /> }
        </g>
        <ellipse cx="320" cy="300" rx="104" ry="14" fill="#6E5526" />
        <rect x="290" y="270" width="60" height="18" rx="2" fill="#6B4A2B" />
        <ellipse cx="320" cy="270" rx="26" ry="7" fill="#A8843F" />
        <path d="M262 298 q-2 -44 14 -48 q16 4 14 48Z" fill="#3F6EA8" /><circle cx="276" cy="244" r="10" fill="#C98A5E" />
        <path d="M352 298 q-2 -66 14 -70 q16 4 14 70Z" fill="#8A5A2B" /><circle cx="366" cy="222" r="10" fill="#7C4F33" />
        <polygon [attr.points]="estrellaFija" fill="var(--lime)" />
      </svg>
    } @else {
      <canvas #lienzo class="lienzo" tabindex="0" role="img"
        aria-label="Pesebre en 3D. Flechas para girar, Enter para pasar de figura."
        (keydown)="alTeclear($event)"></canvas>
    }
    @if (!imagenFija()) {
      <p class="rotulo" aria-live="polite">{{ rotulo() }}</p>
    }
    @if (!imagenFija() && !detenida()) {
      <button type="button" class="pausa" (click)="alternarPausa()">{{ pausada() ? 'Reanudar' : 'Pausar' }}</button>
    }
  `,
  styles: [`
    :host {
      position: relative; display: block; width: 100%; aspect-ratio: 16 / 9; overflow: hidden;
      border-radius: 18px; background: linear-gradient(180deg, var(--navy-deep) 0%, var(--navy) 100%);
    }
    .lienzo, .fija { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .lienzo { cursor: grab; touch-action: pan-y; outline: none; }
    .lienzo:focus-visible { box-shadow: inset 0 0 0 3px var(--lime); border-radius: 18px; }
    .rotulo {
      position: absolute; left: 12px; bottom: 12px; right: 96px; margin: 0; width: fit-content; max-width: calc(100% - 108px);
      padding: 7px 12px; border-radius: 10px; font-size: 13px; line-height: 1.35; color: #fff; background: rgba(0, 0, 0, .5);
    }
    .pausa {
      position: absolute; right: 12px; bottom: 12px; min-height: 40px !important; padding: 0 14px; border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, .3); background: rgba(0, 0, 0, .5); color: #fff; font: 600 13px var(--font-sans); cursor: pointer;
    }
    .pausa:hover { background: rgba(0, 0, 0, .7); }
    .pausa:focus-visible { outline: 3px solid var(--lime); outline-offset: 2px; }
    @media (max-width: 640px) { :host { aspect-ratio: 4 / 3; } .rotulo { font-size: 12px; } }
    @media print { :host { display: none; } }
  `],
})
export class Belen3dComponent {
  private readonly lienzo = viewChild<ElementRef<HTMLCanvasElement>>('lienzo');
  private readonly zona = inject(NgZone);
  private escena: EscenaBelen | null = null;
  private destruido = false;

  protected readonly imagenFija = signal(movimientoReducido());
  protected readonly rotulo = signal(AYUDA);
  protected readonly pausada = signal(false);
  protected readonly detenida = signal(false);
  protected readonly canasFondo = [246, 268, 290, 312, 334, 356, 378, 400];
  protected readonly estrellaFija = (() => {
    const radios = [1, 0.2, 0.55, 0.2];
    return Array.from({ length: 16 }, (_, i) => {
      const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
      const r = radios[i % 4] * 42;
      return `${(320 + Math.cos(a) * r).toFixed(1)},${(52 + Math.sin(a) * r).toFixed(1)}`;
    }).join(' ');
  })();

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

  private async montar(): Promise<void> {
    try {
      const [THREE, { crearEscenaBelen }] = await Promise.all([import('three'), import('./belen-3d.escena')]);
      const canvas = this.lienzo()?.nativeElement;
      if (this.destruido || !canvas) return;
      this.escena = crearEscenaBelen(THREE, {
        canvas,
        gama: detectarGama(),
        fecha: new Date(),
        alRotular: texto => this.zona.run(() => this.rotulo.set(texto)),
        alDetener: motivo => this.zona.run(() => {
          if (motivo === 'movimiento') {
            this.escena?.destruir();
            this.escena = null;
            this.imagenFija.set(true);
          } else {
            this.detenida.set(true);
            this.rotulo.set('La animación se detuvo para no cargar este equipo.');
          }
        }),
      });
      this.escena.iniciar();
    } catch {
      this.imagenFija.set(true); // sin WebGL: queda la imagen fija
    }
  }

  protected alternarPausa(): void {
    if (!this.escena) return;
    if (this.pausada()) this.escena.iniciar();
    else this.escena.pausar();
    this.pausada.update(v => !v);
  }

  protected alTeclear(e: KeyboardEvent): void {
    if (!this.escena) return;
    if (e.key === 'ArrowLeft') this.escena.girar(-0.12);
    else if (e.key === 'ArrowRight') this.escena.girar(0.12);
    else if (e.key === 'Enter' || e.key === ' ') this.escena.siguienteFigura();
    else return;
    e.preventDefault();
  }
}
