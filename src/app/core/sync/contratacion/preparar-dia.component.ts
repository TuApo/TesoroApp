import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { esAppInstalada } from '../../security/plataforma.util';
import { NetworkStatusService } from '../../services/network-status.service';
import { SyncService } from '../sync.service';

/** «Preparar el día»: se usa antes de salir de la red. Solo aparece en las apps instaladas. */
@Component({
  selector: 'app-preparar-dia',
  standalone: true,
  imports: [MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (instalada) {
      <button type="button" class="acceso" (click)="preparar()" [disabled]="deshabilitado()"
              [matTooltip]="ayuda()" matTooltipPosition="right">
        <mat-icon>cloud_download</mat-icon>
        <span class="acceso-txt">{{ preparando() ? 'Preparando…' : 'Preparar el día' }}</span>
      </button>
      @if (resultado(); as r) { <small class="resultado" role="status">{{ r }}</small> }
    }
  `,
  styles: [`
    :host { display: contents; }
    .resultado { display: block; padding: 2px 8px; font-size: 11px; }
  `],
})
export class PrepararDiaComponent {
  private readonly sync = inject(SyncService);
  private readonly red = inject(NetworkStatusService);

  instalada = esAppInstalada();
  readonly preparando = signal(false);
  readonly resultado = signal<string | null>(null);
  readonly deshabilitado = computed(() => this.preparando() || !this.red.onlineStatus());
  readonly ayuda = computed(() => this.red.onlineStatus()
    ? 'Sube lo pendiente y descarga casos, plantillas y documentos para trabajar sin internet'
    : 'Necesita conexión. Lo que ya está en este equipo se puede seguir usando.');

  async preparar(): Promise<void> {
    if (this.deshabilitado()) return;
    this.preparando.set(true);
    this.resultado.set(null);
    try {
      await this.sync.prepararDia();
      this.resultado.set(this.resumen());
    } catch (e) {
      console.warn('[preparar-dia]', e);
      this.resultado.set('No se pudo preparar: revisa la conexión y reintenta.');
    } finally {
      this.preparando.set(false);
    }
  }

  /** Solo dice «listo» si es cierto: un conjunto a medias o sin fuente no se presenta como descargado. */
  private resumen(): string {
    if (this.sync.errorAlmacen()) return 'No se puede guardar en este equipo.';
    if (this.sync.sinEspacio()) return 'Poco espacio: la descarga quedó en pausa.';
    const conjuntos = this.sync.conjuntos();
    if (!conjuntos.length) return 'No se descargó nada: el servidor no respondió.';
    const faltan = conjuntos.filter(c => !c.completo || c.no_disponible).map(c => c.nombre);
    return faltan.length ? `Incompleto: ${faltan.join(', ')}.` : 'Listo: este equipo tiene los datos del día.';
  }
}
