import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { SyncService } from './sync.service';

/**
 * Aviso persistente y bandeja común. A propósito no hay botón de descartar: lo no confirmado sólo
 * se reintenta (I1). Formularios, campo y envíos genéricos se ven aquí, pero los envía su propia cola.
 */
@Component({
  selector: 'app-sync-aviso',
  standalone: true,
  imports: [DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (visible()) {
      <button type="button" class="aviso" [class.alerta]="hayAlerta()" (click)="abierta.set(!abierta())" [attr.aria-expanded]="abierta()">
        {{ mensaje() }}
      </button>
    }
    @if (abierta() && visible()) {
      <section class="panel" role="dialog" aria-label="Información por subir">
        <header>
          <strong>Información por subir</strong>
          <button type="button" class="cerrar" (click)="abierta.set(false)" aria-label="Cerrar">×</button>
        </header>
        <p class="nota">Está guardado en este equipo y sigue ahí hasta que el servidor confirme. Cerrar sesión no lo borra.</p>
        <p class="nota">
          Última sincronización:
          @if (sync.ultimaSincronizacion(); as u) { {{ u | date: 'dd/MM/yyyy HH:mm' }} } @else { todavía ninguna }
        </p>
        @if (sync.errorAlmacen(); as e) { <p class="error">No se puede guardar en este equipo: {{ e }}</p> }
        @if (sync.sinEspacio()) { <p class="error">Hay poco espacio: la descarga está en pausa. Lo pendiente no se toca.</p> }
        @if (sync.ilegibles()) { <p class="error">{{ sync.ilegibles() }} registro(s) no se pudieron abrir en este equipo. Se conservan; avisa a soporte.</p> }

        <ul>
          @for (o of sync.conflictos(); track o.op_id) {
            <li>
              <span><b>Conflicto:</b> {{ o.tipo }} — el dato cambió en el servidor.</span>
              <span class="acciones">
                <button type="button" (click)="sync.reintentar(o.op_id)">Reintentar</button>
                <button type="button" (click)="sync.reintentar(o.op_id, { usarVersionActual: true })">Usar mi versión</button>
                <button type="button" (click)="sync.archivarRechazo(o.op_id)">Archivar</button>
              </span>
            </li>
          }
          @for (o of sync.rechazados(); track o.op_id) {
            <li>
              <span><b>Rechazado:</b> {{ o.tipo }} — {{ o.error?.mensaje }}</span>
              <span class="acciones">
                <button type="button" (click)="sync.reintentar(o.op_id)">Reintentar</button>
                <button type="button" (click)="sync.archivarRechazo(o.op_id)">Archivar</button>
              </span>
            </li>
          }
          @for (o of sync.pendientes(); track o.op_id) {
            <li>
              <span>{{ o.tipo }} — {{ o.estado === 'BLOQUEADA' ? 'espera a otro registro de este caso' : 'guardado en el equipo, falta subir' }}</span>
            </li>
          }
          @for (o of sync.porValidar(); track o.op_id) {
            <li><span>{{ o.tipo }} — recibido, el servidor lo está revisando</span></li>
          }
          @for (e of sync.externasVisibles(); track e.origen + e.id) {
            <li>
              <span>
                @if (e.estado === 'RECHAZADA') { <b>Rechazado:</b> }
                {{ e.titulo }} — {{ e.error || 'guardado en el equipo, falta subir' }}
              </span>
              @if (e.estado === 'RECHAZADA') {
                <span class="acciones">
                  <button type="button" (click)="sync.reintentarExterna(e.origen, e.id)">Reintentar</button>
                  <button type="button" (click)="sync.archivarExterna(e.origen, e.id)">Archivar</button>
                </span>
              }
            </li>
          }
        </ul>

        @if (sync.opsArchivadas().length || sync.externasArchivadas().length) {
          <h4>Archivados (se conservan en el equipo)</h4>
          <ul>
            @for (o of sync.opsArchivadas(); track o.op_id) {
              <li>
                <span>{{ o.tipo }} — {{ o.error?.mensaje }}</span>
                <span class="acciones"><button type="button" (click)="sync.restaurarRechazo(o.op_id)">Sacar del archivo</button></span>
              </li>
            }
            @for (e of sync.externasArchivadas(); track e.origen + e.id) {
              <li>
                <span>{{ e.titulo }} — {{ e.error }}</span>
                <span class="acciones"><button type="button" (click)="sync.restaurarExterna(e.origen, e.id)">Sacar del archivo</button></span>
              </li>
            }
          </ul>
        }

        @if (sync.conjuntos().length) {
          <h4>Datos descargados</h4>
          <ul>
            @for (c of sync.conjuntos(); track c.nombre) {
              <li>
                <span>{{ c.nombre }}: {{ c.filas }} registro(s){{ c.completo ? '' : ', incompleto' }}
                  @if (c.descargado_ms; as d) { · {{ d | date: 'dd/MM HH:mm' }} }
                </span>
              </li>
            }
          </ul>
        }
        <button type="button" class="principal" (click)="sync.sincronizarAhora()" [disabled]="sync.enviando() || sync.descargando()">
          Sincronizar ahora
        </button>
      </section>
    }
  `,
  styles: [`
    :host { position: fixed; right: 16px; bottom: 16px; z-index: 1200; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; max-width: calc(100vw - 32px); }
    .aviso { order: 2; border: 1px solid var(--mat-sys-outline-variant, #c4c7c5); border-radius: 18px; padding: 8px 14px; font: inherit; cursor: pointer;
      background: var(--mat-sys-surface-container-high, #fff); color: var(--mat-sys-on-surface, #1f1f1f); box-shadow: 0 2px 8px rgba(0,0,0,.2); }
    .aviso.alerta { background: var(--mat-sys-error-container, #ffdad6); color: var(--mat-sys-on-error-container, #410002); }
    .panel { order: 1; width: 400px; max-width: 100%; max-height: 70vh; overflow: auto; padding: 14px; border-radius: 12px;
      background: var(--mat-sys-surface-container-high, #fff); color: var(--mat-sys-on-surface, #1f1f1f); box-shadow: 0 4px 16px rgba(0,0,0,.3); }
    header { display: flex; justify-content: space-between; align-items: center; }
    .cerrar { border: 0; background: none; font-size: 20px; cursor: pointer; color: inherit; }
    .nota { margin: 6px 0; font-size: 12px; opacity: .8; }
    .error { margin: 6px 0; font-size: 13px; color: var(--mat-sys-error, #ba1a1a); }
    h4 { margin: 12px 0 4px; font-size: 13px; }
    ul { list-style: none; margin: 8px 0; padding: 0; }
    li { display: flex; flex-direction: column; gap: 4px; padding: 6px 0; font-size: 13px; border-top: 1px solid var(--mat-sys-outline-variant, #e0e0e0); }
    .acciones { display: flex; gap: 8px; }
    .acciones button, .principal { font: inherit; font-size: 12px; padding: 4px 10px; border-radius: 12px; cursor: pointer;
      border: 1px solid var(--mat-sys-outline, #747775); background: transparent; color: inherit; }
    .principal { margin-top: 8px; }
  `],
})
export class SyncAvisoComponent {
  readonly sync = inject(SyncService);
  readonly abierta = signal(false);

  readonly hayAlerta = computed(() =>
    this.sync.rechazados().length + this.sync.conflictos().length + this.sync.externasRechazadas().length + this.sync.ilegibles() > 0
    || this.sync.sinEspacio() || !!this.sync.errorAlmacen());

  readonly visible = computed(() => this.sync.totalSinConfirmar() > 0 || this.hayAlerta());

  readonly mensaje = computed(() => {
    if (this.sync.errorAlmacen()) return 'No se puede guardar en este equipo';
    const problemas = this.sync.rechazados().length + this.sync.conflictos().length + this.sync.externasRechazadas().length;
    if (problemas) return `${problemas} por revisar · ${this.sync.totalSinConfirmar()} sin subir`;
    if (this.sync.sinEspacio() && !this.sync.totalSinConfirmar()) return 'Poco espacio: descarga en pausa';
    return `${this.sync.totalSinConfirmar()} guardado(s) en el equipo, falta subir`;
  });
}
