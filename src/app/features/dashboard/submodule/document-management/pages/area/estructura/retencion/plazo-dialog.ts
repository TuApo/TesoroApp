import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

import { AnaliticaService, TipoRetencion } from '../../analitica/analitica.service';
import { mensajeDeError } from '@/app/shared/utils/mensaje-error';
import { miles, textoPlazo } from '../estructura.mapeo';

export interface PlazoData {
  /** Nombre del tipo, o «N tipos». */
  titulo: string;
  cuantos: number;
  actual: number | null;
  /** Solo si es un tipo y el rol puede simular: la vista previa es de administración. */
  simularTipoId: number | null;
}

const UNIDAD = { dias: 1, meses: 30, anios: 365 } as const;
type Unidad = keyof typeof UNIDAD;

/** Elegir un plazo en palabras: 0 es «sin plazo»; devuelve los días. No guarda: quien abre confirma y guarda. */
@Component({
  selector: 'app-plazo-dialog',
  standalone: true,
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatIconModule, MatProgressSpinnerModule],
  template: `
    <div class="pd">
      <h2 mat-dialog-title>Plazo de retención</h2>
      <mat-dialog-content class="pd__c">
        <p class="pd__de">{{ d.titulo }}@if (d.actual !== null) { · hoy: <b>{{ texto(d.actual) }}</b> }</p>
        <div class="pd__atajos" role="group" aria-label="Plazos comunes">
          @for (a of atajos; track a.dias) {
            <button type="button" [class.activo]="dias() === a.dias" (click)="poner(a.dias)">{{ a.texto }}</button>
          }
        </div>
        <div class="pd__otro">
          <label>Otro plazo <input type="number" min="0" max="36500" [ngModel]="valor()" (ngModelChange)="valor.set(+$event)" /></label>
          <select [ngModel]="unidad()" (ngModelChange)="unidad.set($event)" aria-label="Unidad">
            <option value="dias">días</option><option value="meses">meses</option><option value="anios">años</option>
          </select>
          <b class="pd__res">{{ texto(dias()) }}</b>
        </div>
        @if (fuera()) { <p class="pd__mal" role="alert">El plazo va de 0 a 36.500 días.</p> }
        <p class="pd__nota"><mat-icon aria-hidden="true">shield</mat-icon><span>Definir un plazo no borra ni marca nada: hoy es información para planear. Se guarda en el tipo.</span></p>

        @if (d.simularTipoId !== null && dias() > 0) {
          <div class="pd__sim">
            <button mat-stroked-button type="button" (click)="simular()" [disabled]="simulando()">
              @if (simulando()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>calculate</mat-icon> } Simular
            </button>
            @if (sim(); as s) {
              <span>Con {{ texto(s.dias) }} vencerían <b>{{ miles(s.hoy.documentos) }}</b> documentos hoy y {{ miles(s.en90Dias.documentos) }} en 90 días. Solo informa.</span>
            } @else if (errSim()) { <span class="pd__mal">{{ errSim() }}</span> }
          </div>
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button mat-dialog-close>Cancelar</button>
        <button mat-flat-button color="primary" [disabled]="fuera()" (click)="ref.close(dias())">Continuar</button>
      </mat-dialog-actions>
    </div>`,
  styles: [`
    :host { display: block; color: var(--text); background: var(--surface); }
    .pd__c { display: flex; flex-direction: column; gap: 0.75rem; }
    .pd__de { margin: 0; font-size: 13.5px; color: var(--muted); overflow-wrap: anywhere; }
    .pd__de b { color: var(--text); }
    .pd__atajos { display: flex; flex-wrap: wrap; gap: 0.35rem; }
    .pd__atajos button { padding: 0.35rem 0.7rem; border: 1px solid var(--border-strong); border-radius: 999px; background: var(--surface); color: var(--text); font: inherit; font-size: 13px; cursor: pointer; }
    .pd__atajos button:hover { background: var(--surface-3); }
    .pd__atajos .activo { border-color: var(--primary); background: var(--info-bg); color: var(--info-fg); font-weight: 600; }
    .pd__otro { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; font-size: 13.5px; }
    .pd__otro label { display: inline-flex; align-items: center; gap: 0.4rem; }
    .pd__otro input, .pd__otro select { height: 34px; padding: 0 0.5rem; border: 1px solid var(--border-strong); border-radius: 0.5rem; background: var(--surface); color: var(--text); font: inherit; }
    .pd__otro input { width: 6rem; }
    .pd__res { margin-left: auto; }
    .pd__mal { margin: 0; color: var(--danger-fg); font-size: 12.5px; }
    .pd__nota { display: flex; gap: 0.4rem; margin: 0; padding: 0.55rem 0.7rem; border-radius: 0.6rem; background: var(--ok-bg); color: var(--ok-fg); font-size: 12.5px; }
    .pd__nota mat-icon { font-size: 16px; width: 16px; height: 16px; flex-shrink: 0; }
    .pd__sim { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem; font-size: 12.5px; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlazoDialog {
  readonly ref = inject<MatDialogRef<PlazoDialog, number>>(MatDialogRef);
  readonly d = inject<PlazoData>(MAT_DIALOG_DATA);
  private readonly analitica = inject(AnaliticaService);

  readonly texto = textoPlazo;
  readonly miles = miles;
  readonly atajos = [
    { dias: 0, texto: 'Sin plazo' }, { dias: 365, texto: '1 año' }, { dias: 1095, texto: '3 años' },
    { dias: 1825, texto: '5 años' }, { dias: 3650, texto: '10 años' }, { dias: 7300, texto: '20 años' },
  ];

  readonly valor = signal(this.d.actual ?? 0);
  readonly unidad = signal<Unidad>('dias');
  readonly dias = computed(() => Math.round((Number(this.valor()) || 0) * UNIDAD[this.unidad()]));
  readonly fuera = computed(() => this.dias() < 0 || this.dias() > 36500);
  readonly simulando = signal(false);
  readonly sim = signal<TipoRetencion | null>(null);
  readonly errSim = signal<string | null>(null);

  poner(d: number): void { this.unidad.set('dias'); this.valor.set(d); this.sim.set(null); }

  simular(): void {
    this.simulando.set(true);
    this.errSim.set(null);
    this.analitica.retencion(this.d.simularTipoId, this.dias()).subscribe({
      next: r => { this.sim.set(r.tipos[0] ?? null); this.simulando.set(false); },
      error: e => { this.errSim.set(mensajeDeError(e, 'No se pudo simular.')); this.simulando.set(false); },
    });
  }
}
