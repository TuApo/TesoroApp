import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import {
  CATEGORIAS_NOVEDAD, ContextoNovedad, MAX_ADJUNTOS, MAX_MB_ADJUNTO, Novedad, NovedadesService, PrioridadNovedad, tablaDeTexto,
} from './novedades.service';

/**
 * Reportar una novedad con contexto: qué pasa, quién lo pide, para cuándo, tabla pegada y documentos.
 * Se abre con MatDialog pasando un ContextoNovedad (pantalla y, si se conocen, persona y tipo). Devuelve la novedad creada.
 */
@Component({
  selector: 'app-reportar-novedad-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule],
  host: { '(paste)': 'alPegar($event)' },
  template: `
    <h2 mat-dialog-title>Reportar novedad</h2>
    <mat-dialog-content class="rn">
      <p class="rn__origen">
        Desde {{ ctx.pantalla }}
        @if (ctx.personaNombre || ctx.personaCedula) { · {{ ctx.personaNombre || 'CC' }} {{ ctx.personaCedula }} }
        @if (ctx.tipoNombre) { · {{ ctx.tipoNombre }} }
      </p>
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Qué tipo de novedad es</mat-label>
        <mat-select [(ngModel)]="categoria" name="categoria">
          @for (c of categorias; track c[0]) { <mat-option [value]="c[0]">{{ c[1] }}</mat-option> }
        </mat-select></mat-form-field>
      @if (!ctx.personaCedula) {
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Cédula (si es de una persona)</mat-label>
          <input matInput [(ngModel)]="cedula" name="cedula" maxlength="40" /></mat-form-field>
      }
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Qué pasa o qué necesitas</mat-label>
        <textarea matInput rows="3" [(ngModel)]="descripcion" name="descripcion" maxlength="4000"></textarea></mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Quién lo pide y por qué (opcional)</mat-label>
        <textarea matInput rows="2" [(ngModel)]="contexto" name="contexto" maxlength="2000"></textarea></mat-form-field>
      <div class="rn__fila">
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Para cuándo</mat-label>
          <input matInput type="date" [(ngModel)]="paraCuando" name="paraCuando" [disabled]="inmediato" /></mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Prioridad</mat-label>
          <mat-select [(ngModel)]="prioridad" name="prioridad">
            <mat-option value="BAJA">Baja</mat-option><mat-option value="NORMAL">Normal</mat-option>
            <mat-option value="ALTA">Alta</mat-option><mat-option value="URGENTE">Urgente</mat-option>
          </mat-select></mat-form-field>
        <mat-checkbox [(ngModel)]="inmediato" name="inmediato">Es inmediato</mat-checkbox>
      </div>

      <div class="rn__adjuntos">
        <button mat-stroked-button type="button" (click)="selector.click()"><mat-icon>attach_file</mat-icon>Adjuntar documentos</button>
        <input #selector type="file" multiple hidden accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.docx,.xlsx,.pptx,.csv,.txt" (change)="alElegir($event)" />
        <small>También puedes pegar aquí una tabla de Excel o una imagen.</small>
      </div>
      @for (a of archivos(); track a.name; let i = $index) {
        <div class="rn__archivo"><span>{{ a.name }}</span>
          <button mat-icon-button type="button" aria-label="Quitar documento" (click)="quitar(i)"><mat-icon>close</mat-icon></button></div>
      }
      @if (tabla().length) {
        <div class="rn__archivo"><span>Tabla pegada: {{ tabla().length }} fila(s)</span>
          <button mat-icon-button type="button" aria-label="Quitar tabla" (click)="tabla.set([])"><mat-icon>close</mat-icon></button></div>
      }
      @if (error(); as e) { <p class="rn__error" role="alert">{{ e }}</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>Cancelar</button>
      <button mat-flat-button type="button" [disabled]="enviando() || !listo()" (click)="enviar()">{{ enviando() ? 'Enviando…' : 'Reportar' }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .rn { display: flex; flex-direction: column; gap: 12px; }
    .rn__origen { margin: 0; font-size: 13px; color: var(--muted); overflow-wrap: anywhere; }
    .rn__fila { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .rn__fila mat-form-field { flex: 1 1 150px; min-width: 0; }
    .rn__adjuntos { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; }
    .rn__adjuntos small { color: var(--muted); }
    .rn__archivo { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--text); font-size: 13px; }
    .rn__archivo span { overflow-wrap: anywhere; min-width: 0; }
    .rn__error { margin: 0; color: var(--danger-fg, #b3261e); }
  `],
})
export class ReportarNovedadDialog {
  readonly ctx = inject<ContextoNovedad>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<ReportarNovedadDialog, Novedad>>(MatDialogRef);
  private readonly api = inject(NovedadesService);

  readonly categorias = Object.entries(CATEGORIAS_NOVEDAD);
  categoria = this.ctx.categoria ?? 'FALTA_DOCUMENTO';
  descripcion = this.ctx.descripcion ?? '';
  contexto = '';
  cedula = '';
  paraCuando = '';
  inmediato = false;
  prioridad: PrioridadNovedad = 'NORMAL';

  readonly archivos = signal<File[]>([]);
  readonly tabla = signal<string[][]>([]);
  readonly enviando = signal(false);
  readonly error = signal<string | null>(null);

  listo(): boolean { return this.descripcion.trim().length >= 3; }

  alElegir(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    this.agregar(Array.from(input.files ?? []));
    input.value = '';
  }

  alPegar(ev: ClipboardEvent): void {
    const datos = ev.clipboardData;
    if (!datos) return;
    const archivos = Array.from(datos.files ?? []);
    if (archivos.length) { ev.preventDefault(); this.agregar(archivos); return; }
    const filas = tablaDeTexto(datos.getData('text/plain') ?? '');
    if (filas.length) { ev.preventDefault(); this.tabla.set(filas); }
  }

  quitar(i: number): void { this.archivos.update(a => a.filter((_, j) => j !== i)); }

  enviar(): void {
    if (!this.listo() || this.enviando()) return;
    this.enviando.set(true);
    this.error.set(null);
    this.api.reportar({
      ...this.ctx,
      categoria: this.categoria,
      descripcion: this.descripcion.trim(),
      contextoTexto: this.contexto.trim() || null,
      paraCuando: this.inmediato ? null : this.paraCuando || null,
      inmediato: this.inmediato,
      prioridad: this.prioridad,
      personaCedula: this.ctx.personaCedula ?? (this.cedula.trim() || null),
      tabla: this.tabla().length ? this.tabla() : null,
    }, this.archivos()).subscribe({
      next: n => this.ref.close(n),
      error: e => {
        this.error.set(e?.error?.message ?? 'No se pudo reportar la novedad. Intenta de nuevo.');
        this.enviando.set(false);
      },
    });
  }

  private agregar(nuevos: File[]): void {
    this.error.set(null);
    const grande = nuevos.find(a => a.size > MAX_MB_ADJUNTO * 1024 * 1024);
    if (grande) { this.error.set(`«${grande.name}» supera ${MAX_MB_ADJUNTO} MB.`); return; }
    const unidos = [...this.archivos(), ...nuevos];
    if (unidos.length > MAX_ADJUNTOS) { this.error.set(`Como mucho ${MAX_ADJUNTOS} documentos.`); return; }
    this.archivos.set(unidos);
  }
}
