import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';

import { AdjuntoNovedad, DetalleNovedad, ESTADOS_NOVEDAD, EstadoNovedad, NovedadesService } from './novedades.service';

/** Una novedad completa: lo reportado, tabla, documentos, historial y, a quien puede, el cambio de estado. */
@Component({
  selector: 'app-novedad-detalle-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, FormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule],
  template: `
    <h2 mat-dialog-title>Novedad #{{ id }}</h2>
    <mat-dialog-content class="nd">
      @if (error(); as e) { <p class="nd__error" role="alert">{{ e }}</p> }
      @if (d(); as x) {
        <dl class="nd__datos">
          <div><dt>Estado</dt><dd>{{ estados[x.novedad.estado] }}</dd></div>
          <div><dt>Categoría</dt><dd>{{ x.novedad.categoriaNombre }}</dd></div>
          <div><dt>Prioridad</dt><dd>{{ x.novedad.prioridad }}</dd></div>
          <div><dt>Para cuándo</dt><dd>{{ x.novedad.inmediato ? 'Inmediato' : (x.novedad.paraCuando || 'Sin fecha') }}</dd></div>
          <div><dt>Persona</dt><dd>{{ x.novedad.personaNombre || '' }} {{ x.novedad.personaCedula || '—' }}</dd></div>
          <div><dt>Tipo documental</dt><dd>{{ x.novedad.tipoNombre || '—' }}</dd></div>
          <div><dt>Reportó</dt><dd>{{ x.novedad.reportadoPorNombre || 'Usuario' }}, {{ x.novedad.creadaEn | date:'short' }}</dd></div>
          <div><dt>Desde</dt><dd>{{ x.novedad.pantalla }}</dd></div>
        </dl>
        <h3>Qué pasa</h3><p class="nd__texto">{{ x.novedad.descripcion }}</p>
        @if (x.novedad.contextoTexto) { <h3>Contexto</h3><p class="nd__texto">{{ x.novedad.contextoTexto }}</p> }
        @if (x.tabla?.length) {
          <h3>Tabla pegada</h3>
          <div class="nd__tabla"><table>
            @for (f of x.tabla; track $index) { <tr>@for (c of f; track $index) { <td>{{ c }}</td> }</tr> }
          </table></div>
        }
        @if (x.adjuntos.length) {
          <h3>Documentos</h3>
          @for (a of x.adjuntos; track a.n) {
            <button mat-stroked-button type="button" class="nd__adj" (click)="abrir(a)"><mat-icon>description</mat-icon>{{ a.nombre }}</button>
          }
        }
        <h3>Historial</h3>
        <ol class="nd__eventos">
          @for (ev of x.eventos; track $index) {
            <li><strong>{{ estados[ev.estado] }}</strong> · {{ ev.actorNombre || 'Usuario' }} · {{ ev.en | date:'short' }}
              @if (ev.comentario) { <div class="nd__texto">{{ ev.comentario }}</div> }</li>
          }
        </ol>
        @if (x.puedeAtender) {
          <h3>Atender</h3>
          <div class="nd__atender">
            <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Nuevo estado</mat-label>
              <mat-select [(ngModel)]="nuevo" name="nuevo">
                @for (e of listaEstados; track e[0]) { <mat-option [value]="e[0]">{{ e[1] }}</mat-option> }
              </mat-select></mat-form-field>
            <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Comentario (opcional)</mat-label>
              <input matInput [(ngModel)]="comentario" name="comentario" maxlength="2000" /></mat-form-field>
            <button mat-flat-button type="button" [disabled]="guardando() || !nuevo" (click)="guardar()">Guardar</button>
          </div>
        }
      } @else if (!error()) { <p>Cargando…</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end"><button mat-button type="button" (click)="cerrar()">Cerrar</button></mat-dialog-actions>
  `,
  styles: [`
    .nd { display: flex; flex-direction: column; gap: 8px; color: var(--text); }
    .nd h3 { margin: 8px 0 0; font-size: 14px; font-weight: 700; }
    .nd__datos { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: 8px 16px; margin: 0; }
    .nd__datos dt { font-size: 12px; color: var(--muted); }
    .nd__datos dd { margin: 0; overflow-wrap: anywhere; }
    .nd__texto { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
    .nd__tabla { overflow-x: auto; max-width: 100%; }
    .nd__tabla table { border-collapse: collapse; font-size: 13px; }
    .nd__tabla td { border: 1px solid var(--border); padding: 4px 8px; }
    .nd__adj { align-self: flex-start; max-width: 100%; }
    .nd__eventos { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
    .nd__atender { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .nd__atender mat-form-field { flex: 1 1 180px; min-width: 0; }
    .nd__error { color: var(--danger-fg, #b3261e); margin: 0; }
  `],
})
export class NovedadDetalleDialog implements OnInit {
  readonly id = inject<number>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<NovedadDetalleDialog, boolean>>(MatDialogRef);
  private readonly api = inject(NovedadesService);

  readonly estados = ESTADOS_NOVEDAD;
  readonly listaEstados = Object.entries(ESTADOS_NOVEDAD);
  readonly d = signal<DetalleNovedad | null>(null);
  readonly error = signal<string | null>(null);
  readonly guardando = signal(false);
  nuevo: EstadoNovedad | null = null;
  comentario = '';
  private cambio = false;

  ngOnInit(): void { this.cargar(); }

  guardar(): void {
    if (!this.nuevo) return;
    this.guardando.set(true);
    this.api.cambiarEstado(this.id, this.nuevo, this.comentario.trim() || null).subscribe({
      next: () => {
        this.cambio = true;
        this.nuevo = null;
        this.comentario = '';
        this.guardando.set(false);
        this.cargar();
      },
      error: e => {
        this.error.set(e?.error?.message ?? 'No se pudo cambiar el estado.');
        this.guardando.set(false);
      },
    });
  }

  abrir(a: AdjuntoNovedad): void {
    this.api.adjunto(this.id, a.n).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const enlace = document.createElement('a');
        enlace.href = url;
        enlace.download = a.nombre;
        enlace.click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },
      error: () => this.error.set(`No se pudo abrir «${a.nombre}».`),
    });
  }

  cerrar(): void { this.ref.close(this.cambio); }

  private cargar(): void {
    this.api.detalle(this.id).subscribe({
      next: x => { this.error.set(null); this.d.set(x); },
      error: e => this.error.set(e?.error?.message ?? 'No se pudo cargar la novedad.'),
    });
  }
}
