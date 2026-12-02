import { ChangeDetectionStrategy, Component, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { CdkConnectedOverlay, CdkOverlayOrigin, ConnectedPosition } from '@angular/cdk/overlay';
import { Subject, of } from 'rxjs';
import { catchError, debounceTime, switchMap } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { FincoreApi } from '../../core/fincore-api.service';
import { Tercero } from '../../core/fincore.models';
import { nitCompleto } from '../../core/formato';

/**
 * Selector de tercero por NIT/cédula (prefijo) o nombre. Guarda el id del registro dorado y
 * muestra "Nombre · NIT". Emite el tercero completo (declarante, autorretenedor…) para quien lo necesite.
 */
@Component({
  selector: 'app-fin-selector-tercero',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkConnectedOverlay, CdkOverlayOrigin],
  template: `
    <input cdkOverlayOrigin #origen="cdkOverlayOrigin" class="st-input" [class.st-input--error]="error()" type="text" [value]="texto()"
           [placeholder]="placeholder()" autocomplete="off" spellcheck="false" [disabled]="deshabilitado()"
           (input)="escribir($any($event.target).value)" (blur)="alSalir()" (keydown)="tecla($event)" />
    <ng-template cdkConnectedOverlay [cdkConnectedOverlayOrigin]="origen" [cdkConnectedOverlayOpen]="abierto()"
                 [cdkConnectedOverlayPositions]="posiciones" [cdkConnectedOverlayMinWidth]="340" (overlayOutsideClick)="abierto.set(false)">
      <div class="st-lista" role="listbox">
        @for (t of opciones(); track t.id; let i = $index) {
          <button type="button" class="st-op" [class.activo]="i === sel()" (mousedown)="$event.preventDefault()" (click)="elegir(t)" (mouseenter)="sel.set(i)">
            <span class="st-nom">{{ t.nombre }}</span><span class="st-doc">{{ doc(t) }}</span>
          </button>
        } @empty { <div class="st-vacio">Sin terceros para «{{ texto() }}»</div> }
      </div>
    </ng-template>`,
  styles: [`
    :host { display: block; min-width: 0; }
    .st-input { width: 100%; box-sizing: border-box; height: 34px; border: 1px solid var(--border-strong); border-radius: 8px; padding: 0 8px;
      background: var(--surface); color: var(--text); font: 500 13px var(--font-sans); }
    .st-input:focus { outline: none; border-color: var(--primary); box-shadow: var(--ring); }
    .st-input--error { border-color: var(--danger); }
    .st-lista { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; box-shadow: var(--shadow-md); max-height: 300px; overflow-y: auto; padding: 4px; }
    .st-op { display: flex; align-items: center; gap: 8px; width: 100%; border: 0; background: transparent; padding: 7px 8px; border-radius: 8px; cursor: pointer; text-align: left; color: var(--text); min-height: 0 !important; }
    .st-op.activo { background: var(--blue-soft, #EEF2FF); }
    .st-nom { flex: 1; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .st-doc { font: 600 12px var(--font-mono); color: var(--muted); }
    .st-vacio { padding: 12px; color: var(--muted); font-size: 13px; }`],
})
export class SelectorTercero {
  private api = inject(FincoreApi);
  /** Id del tercero elegido (two-way). */
  readonly terceroId = model<string | null>(null);
  /** Texto a mostrar cuando llega un id ya elegido (nombre · NIT). */
  readonly etiqueta = input<string | null>(null);
  readonly rol = input<string | undefined>(undefined);
  readonly placeholder = input('NIT o nombre');
  readonly deshabilitado = input(false);
  readonly error = input(false);
  readonly elegido = output<Tercero | null>();

  readonly texto = signal('');
  readonly opciones = signal<Tercero[]>([]);
  readonly abierto = signal(false);
  readonly sel = signal(0);
  private q = new Subject<string>();
  readonly posiciones: ConnectedPosition[] = [
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
    { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -4 },
  ];

  constructor() {
    effect(() => {
      const e = this.etiqueta();
      untracked(() => { if (e && !this.texto()) this.texto.set(e); });
    });
    this.q.pipe(
      debounceTime(200),
      switchMap(t => t.trim().length >= 2 ? this.api.terceros(t.trim(), this.rol(), 20).pipe(catchError(() => of([]))) : of([])),
      takeUntilDestroyed(),
    ).subscribe(ts => { this.opciones.set(ts); this.sel.set(0); this.abierto.set(this.texto().trim().length >= 2); });
  }

  doc(t: Tercero): string {
    return nitCompleto(t.numero, t.dv);
  }

  escribir(v: string): void {
    this.texto.set(v);
    if (!v.trim()) { this.terceroId.set(null); this.elegido.emit(null); }
    this.q.next(v);
  }

  alSalir(): void {
    setTimeout(() => this.abierto.set(false), 120);
  }

  tecla(ev: KeyboardEvent): void {
    const n = this.opciones().length;
    if (!this.abierto() || !n) return;
    if (ev.key === 'ArrowDown') { ev.preventDefault(); this.sel.set((this.sel() + 1) % n); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); this.sel.set((this.sel() - 1 + n) % n); }
    else if (ev.key === 'Enter' || ev.key === 'Tab') { if (ev.key === 'Enter') ev.preventDefault(); this.elegir(this.opciones()[this.sel()]); }
    else if (ev.key === 'Escape') { this.abierto.set(false); }
  }

  elegir(t: Tercero): void {
    this.texto.set(`${t.nombre} · ${this.doc(t)}`);
    this.terceroId.set(t.id);
    this.elegido.emit(t);
    this.abierto.set(false);
  }
}
