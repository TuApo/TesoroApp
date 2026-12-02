import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';
import { EstadoRemision, RemisionCandadoService } from '../../service/remision-candado/remision-candado.service';

/**
 * Aviso de la remisión con dueño (25-nov-2026), arriba del pipeline:
 *  - al dueño, la solicitud que le hicieron, con Aprobar / Rechazar;
 *  - a ADMIN, lo mismo, con constancia obligatoria;
 *  - a quien pidió, que espera respuesta (y puede retirarla);
 *  - a los demás, que el candidato está bloqueado hasta que el dueño responda.
 * Sin solicitud pendiente solo informa de quién es la remisión.
 */
@Component({
  selector: 'app-remision-aviso',
  standalone: true,
  imports: [MatIconModule, MatButtonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (estado(); as e) {
      @if (e.solicitud_pendiente; as s) {
        <div class="remision-aviso bloqueo" role="alert">
          <mat-icon>lock</mat-icon>
          <div class="texto">
            @if (e.soy_dueno) {
              <strong>{{ s.solicitante_nombre }} te pide permiso para {{ describir(s) }}.</strong>
              Motivo: «{{ s.motivo }}». El candidato está bloqueado hasta que respondas.
            } @else if (e.soy_solicitante) {
              <strong>Esperando que {{ s.creador_nombre }} responda tu solicitud para {{ describir(s) }}.</strong>
              Mientras tanto el candidato está bloqueado.
            } @else {
              <strong>Candidato bloqueado:</strong> {{ s.solicitante_nombre }} pidió permiso a
              {{ s.creador_nombre }} para {{ describir(s) }}. Hasta que responda, el proceso no avanza.
            }
          </div>
          <div class="acciones">
            @if (e.soy_dueno) {
              <button mat-flat-button color="primary" [disabled]="ocupado()" (click)="aprobar(s.id, false)">Aprobar</button>
              <button mat-stroked-button color="warn" [disabled]="ocupado()" (click)="rechazar(s.id, false)">Rechazar</button>
            } @else if (e.es_admin) {
              <button mat-flat-button color="primary" [disabled]="ocupado()" (click)="aprobar(s.id, true)">Aprobar como ADMIN</button>
              <button mat-stroked-button color="warn" [disabled]="ocupado()" (click)="rechazar(s.id, true)">Rechazar como ADMIN</button>
            }
            @if (e.soy_solicitante) {
              <button mat-stroked-button [disabled]="ocupado()" (click)="cancelar(s.id)">Retirar solicitud</button>
            }
          </div>
        </div>
      } @else if (e.dueno && !e.soy_dueno) {
        <div class="remision-aviso info">
          <mat-icon>person_pin</mat-icon>
          <div class="texto">Remisión hecha por <strong>{{ e.dueno.nombre }}</strong>. Para cambiarla hay que pedirle permiso{{ e.es_admin ? ' (como ADMIN puedes hacerlo dejando constancia)' : '' }}.</div>
        </div>
      }
    }
  `,
  styles: [`
    .remision-aviso { display: flex; gap: 12px; align-items: center; padding: 10px 14px; border-radius: 8px;
      margin: 0 0 8px; font-size: 13px; line-height: 1.4; flex-wrap: wrap; }
    .remision-aviso.bloqueo { background: #fff4e5; border: 1px solid #f0b45a; color: #5c3a00; }
    .remision-aviso.info { background: #eef4ff; border: 1px solid #bcd0f5; color: #1d3a6e; }
    .remision-aviso .texto { flex: 1 1 320px; }
    .remision-aviso .acciones { display: flex; gap: 8px; flex-wrap: wrap; }
  `],
})
export class RemisionAvisoComponent {
  private api = inject(RemisionCandadoService);

  readonly procesoId = input<number | string | null>(null);
  /** Se aprobó, rechazó o retiró: el pipeline debe recargar al candidato. */
  readonly cambio = output<void>();

  readonly estado = signal<EstadoRemision | null>(null);
  readonly ocupado = signal(false);

  constructor() {
    effect(() => {
      const id = this.procesoId();
      this.api.version();
      untracked(() => void this.cargar(id));
    });
  }

  private async cargar(id: number | string | null): Promise<void> {
    if (id == null || id === '' || Number(id) <= 0) { this.estado.set(null); return; }
    try {
      const e = await firstValueFrom(this.api.estado(id));
      if (this.procesoId() === id) this.estado.set(e);
    } catch {
      this.estado.set(null); // sin el aviso, el backend igual bloquea
    }
  }

  describir(s: NonNullable<EstadoRemision['solicitud_pendiente']>): string {
    const a = s.publicacion_actual ? `la vacante ${s.publicacion_actual}` : 'sin vacante';
    return s.publicacion_pedida == null
      ? `quitar la remisión (${a})`
      : `cambiar la remisión de ${a} a la vacante ${s.publicacion_pedida}`;
  }

  async aprobar(id: number, comoAdmin: boolean): Promise<void> {
    const texto = await this.texto(comoAdmin, 'Aprobar el cambio',
      'El cambio se aplica ya y quien lo pidió queda como dueño de la remisión nueva.');
    if (texto === null) return;
    await this.responder(() => this.api.aprobar(id, comoAdmin ? { motivo: texto } : { comentario: texto || undefined }),
      'Remisión cambiada');
  }

  async rechazar(id: number, comoAdmin: boolean): Promise<void> {
    const texto = await this.texto(comoAdmin, 'Rechazar el cambio', 'La remisión sigue como está y el candidato se desbloquea.');
    if (texto === null) return;
    await this.responder(() => this.api.rechazar(id, comoAdmin ? { motivo: texto } : { comentario: texto || undefined }),
      'Solicitud rechazada');
  }

  async cancelar(id: number): Promise<void> {
    const r = await Swal.fire({ icon: 'question', title: '¿Retirar la solicitud?', showCancelButton: true,
      confirmButtonText: 'Retirar', cancelButtonText: 'No' });
    if (!r.isConfirmed) return;
    await this.responder(() => this.api.cancelar(id), 'Solicitud retirada');
  }

  /** ADMIN: constancia obligatoria. Dueño: comentario opcional ('' = sin comentario). null = canceló. */
  private async texto(comoAdmin: boolean, titulo: string, texto: string): Promise<string | null> {
    if (comoAdmin) {
      return this.api.pedirTexto(titulo + ' como ADMIN', texto + ' Deja constancia del porqué.', 'Motivo', 'Confirmar');
    }
    const { value, isConfirmed } = await Swal.fire({
      title: titulo, text: texto, input: 'textarea', inputPlaceholder: 'Comentario (opcional)',
      showCancelButton: true, confirmButtonText: 'Confirmar', cancelButtonText: 'Cancelar',
    });
    return isConfirmed ? String(value ?? '').trim() : null;
  }

  private async responder(llamada: () => ReturnType<RemisionCandadoService['cancelar']>, ok: string): Promise<void> {
    this.ocupado.set(true);
    try {
      const r: any = await firstValueFrom(llamada());
      await Swal.fire({ icon: 'success', title: ok, text: r?.detail, timer: 2500, showConfirmButton: false });
      this.api.version.update((v) => v + 1);
      this.cambio.emit();
    } catch (e: any) {
      await Swal.fire({ icon: 'error', title: 'No se pudo', text: e?.error?.detail || 'Intenta de nuevo.' });
      this.api.version.update((v) => v + 1);
    } finally {
      this.ocupado.set(false);
    }
  }
}
