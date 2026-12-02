import { ChangeDetectionStrategy, Component, effect, inject, input, signal, untracked } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { EstadoNoAplica, SolicitudesAprobacionService } from '../../service/solicitudes/solicitudes-aprobacion.service';
import { NoAplicaBloqueoComponent } from './no-aplica-bloqueo.component';

interface DetalleNoAplicaData {
  documento: string;
  procesoId: number | null;
  nombre: string | null;
}

/** Detalle del bloqueo con el historial abierto (lo abre el pill de la ficha). */
@Component({
  selector: 'app-no-aplica-detalle-dialog',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, MatIconModule, NoAplicaBloqueoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title class="nad-titulo">
      <mat-icon aria-hidden="true">gpp_bad</mat-icon>
      NO APLICA · {{ data.nombre || 'Candidato' }} <span class="nad-doc">CC {{ data.documento }}</span>
    </h2>
    <mat-dialog-content>
      <app-no-aplica-bloqueo [documento]="data.documento" [procesoId]="data.procesoId" [historialAbierto]="true" />
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-flat-button color="primary" type="button" mat-dialog-close>Cerrar</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .nad-titulo { display: flex; align-items: center; gap: 8px; }
    .nad-titulo mat-icon { color: #dc2626; }
    .nad-doc { font-size: .8em; opacity: .7; font-weight: 500; }
  `],
})
export class NoAplicaDetalleDialogComponent {
  readonly data = inject<DetalleNoAplicaData>(MAT_DIALOG_DATA);
}

/**
 * Pill «Bloqueado · NO APLICA» en la ficha del pipeline (REQ-001, 28-nov-2026): no se cierra —es el
 * bloqueo— y abre el detalle con los NO APLICA, la solicitud a Gestión Humana y el historial.
 */
@Component({
  selector: 'app-no-aplica-pill',
  standalone: true,
  imports: [MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (estado(); as st) {
      @if (st.bloqueado) {
        <span class="nap-pill" role="button" tabindex="0"
          [matTooltip]="tooltip(st)" matTooltipClass="tooltip-multilinea"
          (click)="abrir()" (keydown.enter)="abrir()" (keydown.space)="$event.preventDefault(); abrir()">
          <mat-icon>gpp_bad</mat-icon>
          Bloqueado · NO APLICA
          @if (st.pendiente) { <span class="nap-meta">· en solicitud</span> }
        </span>
      }
    }
  `,
  styles: [`
    :host { display: contents; }
    .nap-pill {
      display: inline-flex; align-items: center; gap: 5px; padding: 4px 12px; border-radius: 999px;
      font-size: .78rem; font-weight: 700; letter-spacing: .01em; line-height: 1.4; white-space: nowrap;
      cursor: pointer; user-select: none; outline: none;
      background: linear-gradient(135deg, rgba(239, 68, 68, .22), rgba(185, 28, 28, .28));
      color: #fecaca; border: 1px solid rgba(239, 68, 68, .5);
      box-shadow: 0 1px 2px rgba(0, 0, 0, .08); transition: transform .15s ease, filter .15s;
    }
    .nap-pill:hover { transform: translateY(-1px); filter: brightness(1.12); }
    .nap-pill:focus-visible { box-shadow: 0 0 0 3px rgba(147, 197, 253, .45); }
    .nap-pill mat-icon { font-size: 14px; width: 14px; height: 14px; }
    .nap-meta { opacity: .85; font-weight: 500; }
  `],
})
export class NoAplicaPillComponent {
  private api = inject(SolicitudesAprobacionService);
  private dialog = inject(MatDialog);

  readonly documento = input<string | null | undefined>(null);
  readonly procesoId = input<number | string | null | undefined>(null);
  readonly nombre = input<string | null | undefined>(null);

  readonly estado = signal<EstadoNoAplica | null>(null);
  private clave = '';

  constructor() {
    effect(() => {
      const doc = String(this.documento() ?? '').trim();
      this.api.version();
      untracked(() => void this.cargar(doc));
    });
  }

  private async cargar(doc: string): Promise<void> {
    this.clave = doc;
    if (!doc) { this.estado.set(null); return; }
    try {
      const e = await firstValueFrom(this.api.estadoNoAplica(doc));
      if (this.clave === doc) this.estado.set(e);
    } catch {
      if (this.clave === doc) this.estado.set(null);
    }
  }

  tooltip(st: EstadoNoAplica): string {
    const u = st.no_aplica?.[0];
    const motivo = u?.motivo ? `«${u.motivo}»` : 'sin motivo registrado';
    return `Quedó NO APLICA (proceso ${u?.proceso_id ?? '—'}): ${motivo}.\n`
      + 'No puede avanzar sin autorización de Gestión Humana.\n'
      + (st.pendiente ? `Solicitud de ${st.pendiente.solicitante_nombre} esperando respuesta.\n` : '')
      + 'Clic para ver el detalle y el historial.';
  }

  abrir(): void {
    const doc = String(this.documento() ?? '').trim();
    if (!doc) return;
    const pid = Number(this.procesoId());
    this.dialog.open(NoAplicaDetalleDialogComponent, {
      data: { documento: doc, procesoId: Number.isFinite(pid) && pid > 0 ? pid : null, nombre: this.nombre() ?? null },
      width: '680px', maxWidth: '96vw', autoFocus: false,
    });
  }
}
