import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, input, model, output, signal, untracked, viewChild } from '@angular/core';
import { CdkConnectedOverlay, CdkOverlayOrigin, ConnectedPosition } from '@angular/cdk/overlay';
import { Subject } from 'rxjs';
import { debounceTime, switchMap, catchError } from 'rxjs/operators';
import { of } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { FincoreApi } from '../../core/fincore-api.service';
import { Cuenta } from '../../core/fincore.models';

/**
 * Selector de cuenta con autocompletado por código (prefijo) o nombre. Escribir "1305" o "clientes"
 * muestra las cuentas; ↑/↓ y Enter eligen; Tab acepta la primera. Emite la cuenta completa para que
 * la pantalla sepa sus exigencias (tercero, centro de costo, documento, base).
 */
@Component({
  selector: 'app-fin-selector-cuenta',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkConnectedOverlay, CdkOverlayOrigin],
  template: `
    <input #caja cdkOverlayOrigin #origen="cdkOverlayOrigin" class="sc-input" [class.sc-input--error]="error()" type="text"
           [value]="texto()" [placeholder]="placeholder()" [disabled]="deshabilitado()" autocomplete="off" spellcheck="false"
           (input)="escribir($any($event.target).value)" (focus)="abrirSiHay()" (blur)="alSalir()" (keydown)="tecla($event)" />
    <ng-template cdkConnectedOverlay [cdkConnectedOverlayOrigin]="origen" [cdkConnectedOverlayOpen]="abierto()"
                 [cdkConnectedOverlayPositions]="posiciones" [cdkConnectedOverlayMinWidth]="360" (overlayOutsideClick)="abierto.set(false)">
      <div class="sc-lista" role="listbox">
        @for (c of opciones(); track c.codigo; let i = $index) {
          <button type="button" class="sc-op" role="option" [class.activo]="i === sel()" [class.sc-op--grupo]="!c.movimiento"
                  (mousedown)="$event.preventDefault()" (click)="elegir(c)" (mouseenter)="sel.set(i)">
            <span class="sc-cod">{{ c.codigo }}</span><span class="sc-nom">{{ c.nombre }}</span>
            @if (!c.movimiento) { <span class="sc-tag">agrupación</span> }
            @if (c.exige_tercero) { <span class="sc-tag">tercero</span> }
            @if (c.exige_cc) { <span class="sc-tag">CC</span> }
          </button>
        } @empty { <div class="sc-vacio">Sin cuentas para «{{ texto() }}»</div> }
      </div>
    </ng-template>`,
  styles: [`
    :host { display: block; min-width: 0; }
    .sc-input { width: 100%; box-sizing: border-box; height: 34px; border: 1px solid var(--border-strong); border-radius: 8px; padding: 0 8px;
      background: var(--surface); color: var(--text); font: 600 13px var(--font-mono); }
    .sc-input:focus { outline: none; border-color: var(--primary); box-shadow: var(--ring); }
    .sc-input--error { border-color: var(--danger); }
    .sc-lista { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; box-shadow: var(--shadow-md); max-height: 320px; overflow-y: auto; padding: 4px; }
    .sc-op { display: flex; align-items: center; gap: 8px; width: 100%; border: 0; background: transparent; padding: 7px 8px; border-radius: 8px; cursor: pointer; text-align: left; color: var(--text); min-height: 0 !important; }
    .sc-op.activo { background: var(--blue-soft, #EEF2FF); }
    .sc-op--grupo { opacity: .6; }
    .sc-cod { font: 700 12.5px var(--font-mono); min-width: 74px; }
    .sc-nom { flex: 1; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .sc-tag { font: 700 9.5px var(--font-sans); text-transform: uppercase; color: var(--muted); border: 1px solid var(--border); border-radius: 5px; padding: 0 4px; }
    .sc-vacio { padding: 12px; color: var(--muted); font-size: 13px; }`],
})
export class SelectorCuenta {
  private api = inject(FincoreApi);
  /** Código elegido (two-way). */
  readonly codigo = model<string>('');
  readonly soloMovimiento = input(true);
  readonly placeholder = input('Cuenta');
  readonly deshabilitado = input(false);
  readonly error = input(false);
  readonly elegida = output<Cuenta | null>();

  private caja = viewChild<ElementRef<HTMLInputElement>>('caja');
  readonly texto = signal('');
  readonly opciones = signal<Cuenta[]>([]);
  readonly abierto = signal(false);
  readonly sel = signal(0);
  private q = new Subject<string>();
  readonly posiciones: ConnectedPosition[] = [
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
    { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -4 },
  ];

  constructor() {
    effect(() => {
      const c = this.codigo();
      untracked(() => { if (c !== this.texto()) this.texto.set(c ?? ''); });
    });
    this.q.pipe(
      debounceTime(160),
      switchMap(t => t.trim() ? this.api.buscarCuentas(t.trim(), false, 30).pipe(catchError(() => of([]))) : of([])),
      takeUntilDestroyed(),
    ).subscribe(cs => {
      const orden = this.soloMovimiento() ? [...cs.filter(c => c.movimiento), ...cs.filter(c => !c.movimiento)] : cs;
      this.opciones.set(orden.slice(0, 30));
      this.sel.set(0);
      this.abierto.set(document.activeElement === this.caja()?.nativeElement && orden.length >= 0 && !!this.texto().trim());
    });
  }

  escribir(v: string): void {
    this.texto.set(v);
    this.q.next(v);
  }

  abrirSiHay(): void {
    if (this.texto().trim()) this.q.next(this.texto());
  }

  alSalir(): void {
    setTimeout(() => {
      this.abierto.set(false);
      const t = this.texto().trim();
      if (t !== this.codigo()) {
        // Código escrito a mano que coincide exacto: se acepta.
        const exacta = this.opciones().find(c => c.codigo === t);
        this.codigo.set(t);
        this.elegida.emit(exacta ?? null);
      }
    }, 120);
  }

  tecla(ev: KeyboardEvent): void {
    const n = this.opciones().length;
    if (!this.abierto() || !n) return;
    if (ev.key === 'ArrowDown') { ev.preventDefault(); this.sel.set((this.sel() + 1) % n); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); this.sel.set((this.sel() - 1 + n) % n); }
    else if (ev.key === 'Enter' || ev.key === 'Tab') { if (ev.key === 'Enter') ev.preventDefault(); this.elegir(this.opciones()[this.sel()]); }
    else if (ev.key === 'Escape') { this.abierto.set(false); }
  }

  elegir(c: Cuenta): void {
    this.texto.set(c.codigo);
    this.codigo.set(c.codigo);
    this.elegida.emit(c);
    this.abierto.set(false);
  }

  enfocar(): void {
    this.caja()?.nativeElement.focus();
  }
}
