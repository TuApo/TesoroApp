import {
  ChangeDetectionStrategy, Component, DestroyRef, HostListener, computed, inject, input, signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/** Un paso del recorrido: qué parte de la pantalla real se señala (`data-guia`) y qué se explica. */
export interface PasoRecorrido {
  /** Valor del atributo `data-guia` del elemento a resaltar; si no está en pantalla, el paso se explica sin resaltar. */
  ancla: string;
  titulo: string;
  texto: string;
}

interface Marco { top: number; left: number; width: number; height: number }

/**
 * «¿Cómo se hace?» de la comercializadora: recorre la pantalla REAL resaltando cada parte con su explicación
 * (como la guía de Salud, pero sin simular acciones: nunca guarda, envía ni vende). Cada pantalla pasa sus pasos.
 */
@Component({
  selector: 'app-comer-recorrido',
  standalone: true,
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="tsr-boton rc-abrir" (click)="abrir()" [disabled]="!pasos().length">
      <mat-icon aria-hidden="true">help</mat-icon> ¿Cómo se hace?
    </button>
    @if (indice() !== null) {
      <div class="rc-velo" (click)="cerrar()" aria-hidden="true"></div>
      @if (marco(); as m) {
        <div class="rc-foco" [style.top.px]="m.top - 6" [style.left.px]="m.left - 6"
             [style.width.px]="m.width + 12" [style.height.px]="m.height + 12" aria-hidden="true"></div>
      }
      <div class="rc-tarjeta" role="dialog" aria-modal="true" aria-labelledby="rc-titulo" [class.abajo]="tarjetaAbajo()"
           [style.top.px]="tarjetaTop()">
        <div class="rc-progreso">Paso {{ (indice() ?? 0) + 1 }} de {{ pasos().length }}</div>
        <h2 id="rc-titulo">{{ paso()?.titulo }}</h2>
        <p>{{ paso()?.texto }}</p>
        @if (!marco()) { <p class="rc-nota">Esta parte aparece cuando hay datos (por ejemplo, cuando hay un envío en camino).</p> }
        <div class="rc-botones">
          <button type="button" class="tsr-boton" (click)="cerrar()">Cerrar</button>
          <span class="rc-espacio"></span>
          <button type="button" class="tsr-boton" (click)="ir(-1)" [disabled]="indice() === 0">Anterior</button>
          @if ((indice() ?? 0) < pasos().length - 1) {
            <button type="button" class="tsr-boton principal" (click)="ir(1)">Siguiente</button>
          } @else {
            <button type="button" class="tsr-boton principal" (click)="cerrar()">Entendido</button>
          }
        </div>
      </div>
    }
  `,
  styles: [`
    /* Este componente no carga tesoreria-comun.css: sus botones llevan aquí el mismo aspecto que .tsr-boton. */
    .tsr-boton {
      font: inherit; font-weight: 600; font-size: 13.5px; padding: 8px 14px; border-radius: 7px; min-height: 40px;
      border: 1px solid var(--border-strong); background: var(--surface); color: var(--text); cursor: pointer;
      display: inline-flex; align-items: center; gap: 6px;
    }
    .tsr-boton:hover:not(:disabled) { background: var(--surface-2); }
    .tsr-boton:disabled { opacity: .5; cursor: not-allowed; }
    .tsr-boton:focus-visible { outline: 2px solid #0b6b58; outline-offset: 2px; }
    .tsr-boton.principal { background: #0b6b58; border-color: #0b6b58; color: #fff; }
    .tsr-boton.principal:hover:not(:disabled) { background: #095546; }
    :host { display: inline-block; }
    .rc-abrir mat-icon { font-size: 19px; width: 19px; height: 19px; }
    .rc-velo { position: fixed; inset: 0; z-index: 1100; background: rgb(0 0 0 / .18); }
    .rc-foco {
      position: fixed; z-index: 1101; border-radius: 12px; pointer-events: none;
      box-shadow: 0 0 0 4px var(--tsr-verde, #0b6b58), 0 0 0 9999px rgb(0 0 0 / .42);
    }
    .rc-tarjeta {
      position: fixed; z-index: 1102; left: 50%; transform: translateX(-50%); width: min(460px, calc(100vw - 24px));
      background: var(--surface); color: var(--text); border-radius: 14px; padding: 16px 18px;
      box-shadow: 0 12px 34px rgb(0 0 0 / .3); border: 1px solid var(--border);
    }
    .rc-progreso { font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--tsr-verde, #0b6b58); }
    h2 { margin: 4px 0 6px; font-size: 17px; }
    p { margin: 0 0 8px; font-size: 14px; line-height: 1.5; }
    .rc-nota { font-size: 12.5px; color: var(--muted); }
    .rc-botones { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .rc-espacio { flex: 1; }
    @media (prefers-reduced-motion: no-preference) { .rc-foco { transition: all .25s ease; } }
  `],
})
export class RecorridoComer {
  readonly pasos = input<PasoRecorrido[]>([]);

  readonly indice = signal<number | null>(null);
  readonly marco = signal<Marco | null>(null);
  readonly tarjetaTop = signal(80);
  readonly tarjetaAbajo = signal(false);
  readonly paso = computed(() => {
    const i = this.indice();
    return i === null ? null : this.pasos()[i] ?? null;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.indice.set(null));
  }

  abrir(): void {
    if (!this.pasos().length) return;
    this.indice.set(0);
    this.ubicar();
  }

  cerrar(): void {
    this.indice.set(null);
    this.marco.set(null);
  }

  ir(delta: number): void {
    const i = (this.indice() ?? 0) + delta;
    if (i < 0 || i >= this.pasos().length) return;
    this.indice.set(i);
    this.ubicar();
  }

  @HostListener('window:keydown.escape')
  alEscape(): void {
    if (this.indice() !== null) this.cerrar();
  }

  @HostListener('window:resize')
  @HostListener('window:scroll')
  alMoverse(): void {
    if (this.indice() !== null) this.medir();
  }

  private ubicar(): void {
    const el = this.elemento();
    if (el) {
      const suave = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ block: 'center', behavior: suave ? 'smooth' : 'auto' });
      setTimeout(() => this.medir(), suave ? 380 : 0);
    } else {
      this.marco.set(null);
      this.tarjetaTop.set(Math.max(80, window.innerHeight / 3));
    }
  }

  private medir(): void {
    const el = this.elemento();
    if (!el) { this.marco.set(null); return; }
    const r = el.getBoundingClientRect();
    this.marco.set({ top: r.top, left: r.left, width: r.width, height: r.height });
    // La tarjeta va debajo del elemento si cabe; si no, arriba.
    const abajo = r.bottom + 220 < window.innerHeight;
    this.tarjetaAbajo.set(abajo);
    this.tarjetaTop.set(abajo ? Math.min(r.bottom + 16, window.innerHeight - 230) : Math.max(12, r.top - 230));
  }

  private elemento(): HTMLElement | null {
    const p = this.paso();
    if (!p) return null;
    const el = document.querySelector<HTMLElement>(`[data-guia="${CSS.escape(p.ancla)}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? el : null;
  }
}
