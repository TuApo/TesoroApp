import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { DetalleSolicitud, SolicitudesAprobacionService } from '../../service/solicitudes/solicitudes-aprobacion.service';
import {
  SolicitudAprobacionData, SolicitudAprobacionDialogComponent, SolicitudAprobacionResultado,
} from './solicitud-aprobacion.dialog';

/**
 * Pill «Baja en solicitud» / «Remisión en solicitud» en la ficha del candidato (28-nov-2026).
 *
 * Reemplaza la franja con Aprobar/Rechazar que salía arriba del pipeline: el aviso llega a la
 * campana de quien responde, y aquí solo queda un indicador de que el candidato está bloqueado.
 * Al pulsarlo se abre el mismo panel de la campana; es el camino de GERENCIA y ADMIN, que
 * responden sin recibir el aviso (buscan al candidato).
 *
 * Mira el proceso vigente y el del contrato (pueden ser distintos si la persona tiene un turno
 * nuevo abierto): la baja se pide sobre el del contrato.
 */
@Component({
  selector: 'app-solicitud-pendiente-pill',
  standalone: true,
  imports: [MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (pendiente(); as s) {
      <span class="sp-pill" [class.sp-baja]="s.tipo === 'baja'"
        role="button" tabindex="0"
        [matTooltip]="tooltip()"
        matTooltipClass="tooltip-multilinea"
        (click)="abrir()" (keydown.enter)="abrir()" (keydown.space)="$event.preventDefault(); abrir()">
        <span class="sp-punto" aria-hidden="true"></span>
        <mat-icon>lock</mat-icon>
        {{ s.tipo === 'baja' ? 'Baja en solicitud' : 'Remisión en solicitud' }}
        @if (s.puede_responder) { <span class="sp-meta">· responder</span> }
      </span>
    }
  `,
  styles: [`
    :host { display: contents; }
    .sp-pill {
      display: inline-flex; align-items: center; gap: 5px; padding: 4px 12px; border-radius: 999px;
      font-size: .78rem; font-weight: 600; letter-spacing: .01em; line-height: 1.4; white-space: nowrap;
      cursor: pointer; user-select: none; outline: none;
      background: linear-gradient(135deg, rgba(245, 158, 11, .18), rgba(217, 119, 6, .22));
      color: #fcd34d; border: 1px solid rgba(245, 158, 11, .35);
      box-shadow: 0 1px 2px rgba(0, 0, 0, .08); transition: transform .15s ease, box-shadow .15s ease, filter .15s;
    }
    .sp-pill.sp-baja {
      background: linear-gradient(135deg, rgba(239, 68, 68, .18), rgba(220, 38, 38, .22));
      color: #fca5a5; border-color: rgba(239, 68, 68, .35);
    }
    .sp-pill:hover { transform: translateY(-1px); box-shadow: 0 4px 10px rgba(0, 0, 0, .18); filter: brightness(1.12); }
    .sp-pill:focus-visible { box-shadow: 0 0 0 3px rgba(147, 197, 253, .45); }
    .sp-pill mat-icon { font-size: 14px; width: 14px; height: 14px; }
    .sp-meta { opacity: .85; font-weight: 500; }
    .sp-punto { width: 7px; height: 7px; border-radius: 50%; background: currentColor; animation: sp-latido 1.6s ease-in-out infinite; }
    @keyframes sp-latido { 0%, 100% { opacity: 1; } 50% { opacity: .25; } }
    @media (prefers-reduced-motion: reduce) { .sp-punto { animation: none; } }
  `],
})
export class SolicitudPendientePillComponent {
  private api = inject(SolicitudesAprobacionService);
  private dialog = inject(MatDialog);

  /** Proceso vigente y proceso del contrato (repetidos o null se ignoran). */
  readonly procesoIds = input<(number | string | null | undefined)[]>([]);
  /** Se respondió o retiró una solicitud: el pipeline relee al candidato. */
  readonly cambio = output<void>();

  readonly pendiente = signal<DetalleSolicitud | null>(null);
  private clave = '';

  readonly tooltip = computed(() => {
    const s = this.pendiente();
    if (!s) return '';
    const que = s.tipo === 'baja' ? 'dar de baja el contrato' : 'cambiar la remisión';
    const quien = s.destinatarios?.length ? s.destinatarios.map((d) => d.nombre).join(', ') : 'Gerencia';
    return `${s.solicitante_nombre} pidió ${que}.\nLe llegó a ${quien}.\n`
      + (s.puede_responder ? 'Clic para ver el detalle y responder.' : 'El candidato está bloqueado hasta que respondan. Clic para ver el detalle.');
  });

  constructor() {
    effect(() => {
      const ids = [...new Set((this.procesoIds() ?? []).map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0))];
      this.api.version();
      untracked(() => void this.cargar(ids));
    });
  }

  private async cargar(ids: number[]): Promise<void> {
    const clave = ids.join(',');
    this.clave = clave;
    if (!ids.length) { this.pendiente.set(null); return; }
    let encontrada: DetalleSolicitud | null = null;
    for (const id of ids) {
      try {
        const r = await firstValueFrom(this.api.delProceso(id));
        if (r?.pendiente) { encontrada = r.pendiente; break; }
      } catch {
        /* sin el pill, el backend igual bloquea y explica el 409 */
      }
    }
    if (this.clave === clave) this.pendiente.set(encontrada);
  }

  async abrir(): Promise<void> {
    const s = this.pendiente();
    if (!s) return;
    const r = await firstValueFrom(this.dialog.open<SolicitudAprobacionDialogComponent, SolicitudAprobacionData,
      SolicitudAprobacionResultado>(SolicitudAprobacionDialogComponent, {
        data: { tipo: s.tipo, id: s.id }, width: '640px', maxWidth: '96vw', autoFocus: false,
        panelClass: 'solicitud-aprobacion-panel',
      }).afterClosed());
    if (r === 'cambio') this.cambio.emit();
  }
}
