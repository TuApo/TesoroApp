import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { Subject, catchError, debounceTime, distinctUntilChanged, of, switchMap, tap } from 'rxjs';

import { PersonaVr } from '../models/vr.models';
import { VrService, mensajeError } from '../services/vr.service';

/**
 * Buscar a la persona en la base de contratación (ms-hr, vía ms-vr) por documento o nombre,
 * o registrarla como invitada si no está. Emite la persona elegida.
 */
@Component({
  selector: 'app-vr-buscar-persona',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatIconModule],
  template: `
    @if (!registrando()) {
      <label class="vr-campo">
        <span>Cédula o nombre</span>
        <div class="bp-buscar">
          <mat-icon aria-hidden="true">search</mat-icon>
          <input class="vr-input" type="search" inputmode="search" autocomplete="off" [ngModel]="q()" (ngModelChange)="buscar($event)"
                 placeholder="Ej. 1032454821 o María López" aria-describedby="bp-ayuda" />
        </div>
      </label>
      <small id="bp-ayuda" class="vr-muted">Escriba al menos 2 letras o números.</small>

      @if (buscando()) { <p class="vr-muted bp-estado"><mat-icon>sync</mat-icon>Buscando…</p> }
      @if (error(); as e) { <div class="vr-aviso vr-tono-danger"><mat-icon>error</mat-icon>{{ e }}</div> }

      @if (resultados().length) {
        <ul class="bp-lista" role="list">
          @for (p of resultados(); track p.id) {
            <li>
              <button type="button" class="bp-item" [attr.aria-pressed]="elegidaId() === p.id" (click)="elegir(p)">
                <span class="bp-avatar" aria-hidden="true">{{ iniciales(p) }}</span>
                <span class="bp-datos">
                  <strong>{{ p.nombres }} {{ p.apellidos }}</strong>
                  <small>{{ p.tipo_doc }} {{ p.numero_documento }}</small>
                  @if (p.oficina || p.vacante) {
                    <small class="bp-proceso"><mat-icon>work</mat-icon>{{ p.oficina || 'Sin oficina' }}{{ p.vacante ? ' · ' + p.vacante : '' }}</small>
                  }
                </span>
                @if (p.invitado) { <span class="vr-chip vr-tono-warn">Invitado</span> }
                <mat-icon class="bp-check">{{ elegidaId() === p.id ? 'check_circle' : 'radio_button_unchecked' }}</mat-icon>
              </button>
            </li>
          }
        </ul>
      } @else if (q().trim().length >= 2 && !buscando() && !error()) {
        <div class="vr-aviso vr-tono-neutro"><mat-icon>person_off</mat-icon>No aparece en la base de contratación.</div>
      }

      @if (permitirInvitado()) {
        <button type="button" class="vr-btn vr-btn--chico" (click)="abrirRegistro()"><mat-icon>person_add</mat-icon>No está: registrar invitado</button>
      }
    } @else {
      <form class="bp-form" (ngSubmit)="registrar()">
        <div class="vr-aviso vr-tono-info"><mat-icon>info</mat-icon>
          La persona queda solo en Realidad Virtual («sin vincular a contratación») hasta que exista en la base.</div>
        <div class="bp-grid">
          <label class="vr-campo"><span>Tipo</span>
            <select class="vr-select" name="tipo" [(ngModel)]="nuevo.tipo_doc">
              <option value="CC">Cédula</option><option value="CE">Cédula extranjería</option>
              <option value="PPT">PPT</option><option value="PA">Pasaporte</option><option value="TI">Tarjeta identidad</option>
            </select>
          </label>
          <label class="vr-campo"><span>Número de documento</span>
            <input class="vr-input" name="doc" inputmode="numeric" required [(ngModel)]="nuevo.numero_documento" /></label>
          <label class="vr-campo"><span>Nombres</span><input class="vr-input" name="nombres" required [(ngModel)]="nuevo.nombres" /></label>
          <label class="vr-campo"><span>Apellidos</span><input class="vr-input" name="apellidos" required [(ngModel)]="nuevo.apellidos" /></label>
        </div>
        @if (error(); as e) { <div class="vr-aviso vr-tono-danger"><mat-icon>error</mat-icon>{{ e }}</div> }
        <div class="vr-fila">
          <button type="button" class="vr-btn" (click)="registrando.set(false)"><mat-icon>arrow_back</mat-icon>Volver a buscar</button>
          <button type="submit" class="vr-btn vr-btn--primario" [disabled]="guardando() || !valido()"><mat-icon>save</mat-icon>Registrar y elegir</button>
        </div>
      </form>
    }
  `,
  styleUrls: ['../vr-comun.css'],
  styles: [`
    :host { display: flex; flex-direction: column; gap: 10px; }
    .bp-buscar { position: relative; }
    .bp-buscar mat-icon { position: absolute; left: 14px; top: 50%; transform: translateY(-50%); color: var(--muted); }
    .bp-buscar .vr-input { padding-left: 46px; }
    .bp-estado { display: flex; align-items: center; gap: 6px; margin: 0; }
    .bp-lista { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; max-height: 420px; overflow-y: auto; }
    .bp-item { width: 100%; display: flex; align-items: center; gap: 12px; padding: 12px; min-height: 72px !important; text-align: left;
      border-radius: var(--r-md); border: 2px solid var(--border); background: var(--surface-2); color: var(--text); font: inherit; cursor: pointer; }
    .bp-item[aria-pressed='true'] { border-color: var(--primary); box-shadow: var(--ring); }
    .bp-avatar { width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center; flex: none; background: var(--navy); color: #fff; font-weight: 800; }
    .bp-datos { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
    .bp-datos strong { font-size: 1.05rem; }
    .bp-datos small { color: var(--text-2); font-weight: 600; }
    .bp-proceso { display: inline-flex; align-items: center; gap: 4px; color: var(--muted) !important; }
    .bp-proceso mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .bp-check { color: var(--primary); }
    .bp-form { display: flex; flex-direction: column; gap: 12px; }
    .bp-grid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr)); }
  `],
})
export class VrBuscarPersona {
  private vr = inject(VrService);
  readonly permitirInvitado = input(true);
  readonly elegida = output<PersonaVr>();

  readonly q = signal('');
  readonly resultados = signal<PersonaVr[]>([]);
  readonly buscando = signal(false);
  readonly error = signal<string | null>(null);
  readonly elegidaId = signal<number | string | null>(null);
  readonly registrando = signal(false);
  readonly guardando = signal(false);
  nuevo = { tipo_doc: 'CC', numero_documento: '', nombres: '', apellidos: '' };

  private consultas = new Subject<string>();

  constructor() {
    this.consultas.pipe(
      debounceTime(300),
      distinctUntilChanged(),
      tap(() => { this.error.set(null); }),
      switchMap(q => {
        if (q.trim().length < 2) { this.buscando.set(false); return of<PersonaVr[]>([]); }
        this.buscando.set(true);
        return this.vr.api.buscarPersonas(q.trim()).pipe(catchError(e => { this.error.set(mensajeError(e, 'No se pudo buscar.')); return of([]); }));
      }),
      takeUntilDestroyed(inject(DestroyRef)),
    ).subscribe(r => { this.resultados.set(r); this.buscando.set(false); });
  }

  buscar(q: string): void { this.q.set(q); this.consultas.next(q); }

  elegir(p: PersonaVr): void { this.elegidaId.set(p.id); this.elegida.emit(p); }

  abrirRegistro(): void {
    const q = this.q().trim();
    this.nuevo = { tipo_doc: 'CC', numero_documento: /^\d+$/.test(q) ? q : '', nombres: /^\d+$/.test(q) ? '' : q, apellidos: '' };
    this.error.set(null);
    this.registrando.set(true);
  }

  valido(): boolean {
    return /^[A-Za-z0-9]{4,15}$/.test(this.nuevo.numero_documento.trim()) && !!this.nuevo.nombres.trim() && !!this.nuevo.apellidos.trim();
  }

  registrar(): void {
    if (!this.valido()) return;
    this.guardando.set(true);
    this.vr.api.crearPersona({ ...this.nuevo, numero_documento: this.nuevo.numero_documento.trim() }).subscribe({
      next: p => { this.guardando.set(false); this.registrando.set(false); this.resultados.set([p]); this.elegir(p); },
      error: e => { this.guardando.set(false); this.error.set(mensajeError(e, 'No se pudo registrar.')); },
    });
  }

  iniciales(p: PersonaVr): string {
    return `${(p.nombres || '?').charAt(0)}${(p.apellidos || '').charAt(0)}`.toUpperCase();
  }
}
