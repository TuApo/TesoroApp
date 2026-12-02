import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { BandejaApiService } from '../../bandeja-api.service';
import { PeticionResumen } from '../../bandeja.models';
import { mensajeError } from '../../../utils/tareas-ui';
import { ESTADOS_PETICION, fechaLarga } from '../peticiones-ui';

export interface FusionarData { peticion: Pick<PeticionResumen, 'id' | 'radicado' | 'cuenta_id' | 'cuenta_direccion'> }

/**
 * «Fusionar con…»: elegir OTRA petición del mismo buzón que es la misma solicitud. La otra se une a
 * esta (sus correos pasan aquí, se queda la fecha más antigua) y queda descartada. Cierra con `true`.
 */
@Component({
  selector: 'app-fusionar-peticion-dialog',
  standalone: true,
  imports: [FormsModule, MatDialogModule, MatIconModule, MatButtonModule, MatProgressSpinnerModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title><mat-icon>merge</mat-icon>Fusionar con {{ p.radicado }}</h2>
    <mat-dialog-content class="pq">
      <p class="muted pq-intro">Busca la petición que es la misma solicitud (radicado, peticionario, documento o asunto).
        Solo aparecen las de {{ p.cuenta_direccion || 'este buzón' }}.</p>
      <label class="pq-buscar"><mat-icon>search</mat-icon>
        <input name="q" autocomplete="off" placeholder="PQ-2026-…, nombre, documento o asunto" aria-label="Buscar petición"
               [ngModel]="q()" (ngModelChange)="buscar($event)" />
        @if (buscando()) { <mat-spinner diameter="16" /> }
      </label>

      <ul class="pq-res" role="listbox" aria-label="Peticiones">
        @for (x of resultados(); track x.id) {
          <li>
            <button type="button" role="option" [attr.aria-selected]="elegida()?.id === x.id" [class.on]="elegida()?.id === x.id" (click)="elegida.set(x)">
              <span class="pq-fila">
                <b>{{ x.radicado }}</b>
                <span class="chip" [attr.data-tono]="ESTADOS[x.estado].tono">{{ ESTADOS[x.estado].texto }}</span>
                <small class="muted pq-fecha">{{ fechaLarga(x.recibido_primera_vez_en) }}</small>
              </span>
              <span class="pq-sub">{{ x.peticionario_nombre || x.peticionario_correo || 'Sin peticionario' }}@if (x.peticionario_documento) { · {{ x.peticionario_documento }} }</span>
              <span class="pq-asunto muted">{{ x.asunto || '(sin asunto)' }}</span>
            </button>
          </li>
        } @empty {
          @if (!buscando()) { <li class="muted pq-vacio">{{ q().trim() ? 'No hay otra petición con ese texto en este buzón.' : 'No hay otras peticiones en este buzón.' }}</li> }
        }
      </ul>

      @if (elegida(); as o) {
        <p class="pq-confirma"><mat-icon>merge</mat-icon>
          <span><b>{{ o.radicado }}</b> se une a esta: sus correos pasan aquí y se queda la fecha más antigua.
            {{ o.radicado }} queda descartada y su historial apunta a {{ p.radicado }}.</span></p>
      }
      @if (error()) { <p class="pq-mal"><mat-icon>error</mat-icon>{{ error() }}</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close [disabled]="ocupado()">Cancelar</button>
      <button mat-flat-button (click)="unir()" [disabled]="!elegida() || ocupado()">
        @if (ocupado()) { <mat-spinner diameter="18" /> } Unir a {{ p.radicado }}
      </button>
    </mat-dialog-actions>
  `,
  styleUrls: ['../../bandeja-comun.css'],
  styles: [`
    h2 { display: flex; align-items: center; gap: 8px; }
    .pq { display: flex; flex-direction: column; gap: 10px; }
    .pq > * { flex-shrink: 0; }
    .pq-intro { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
    .pq-buscar { display: flex; align-items: center; gap: 8px; height: 38px; padding: 0 10px; border-radius: 10px; border: 1px solid var(--border-strong);
      background: var(--surface); }
    .pq-buscar:focus-within { border-color: var(--primary); box-shadow: var(--ring); }
    .pq-buscar mat-icon { color: var(--muted); font-size: 18px; width: 18px; height: 18px; flex: none; }
    .pq-buscar input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--text); font: 600 13.5px var(--font-sans); }
    .pq-res { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 300px; overflow-y: auto; }
    .pq-res button { width: 100%; display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--border);
      background: var(--surface); color: var(--text); text-align: left; cursor: pointer; font: 500 13px var(--font-sans); min-height: 0 !important; }
    .pq-res button:hover { border-color: var(--border-strong); }
    .pq-res button.on { border-color: var(--primary); box-shadow: var(--ring); background: var(--surface-2); }
    .pq-fila { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .pq-fecha { margin-left: auto; }
    .pq-sub { font-weight: 650; overflow-wrap: anywhere; }
    .pq-asunto { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; }
    .pq-vacio { padding: 8px 2px; font-size: 13px; }
    .pq-confirma { display: flex; gap: 6px; margin: 0; padding: 8px 10px; border-radius: 10px; background: var(--warn-bg); color: var(--warn-fg);
      border: 1px solid var(--warn-border); font-size: 13px; line-height: 1.4; }
    .pq-confirma mat-icon, .pq-mal mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
    .pq-mal { display: flex; gap: 6px; align-items: flex-start; margin: 0; color: var(--danger-fg); font-size: 13px; font-weight: 650; }
  `],
})
export class FusionarPeticionDialogComponent implements OnInit, OnDestroy {
  readonly data = inject<FusionarData>(MAT_DIALOG_DATA);
  private readonly api = inject(BandejaApiService);
  private readonly ref = inject(MatDialogRef<FusionarPeticionDialogComponent, boolean>);

  readonly p = this.data.peticion;
  readonly ESTADOS = ESTADOS_PETICION;
  readonly fechaLarga = fechaLarga;

  readonly q = signal('');
  readonly resultados = signal<PeticionResumen[]>([]);
  readonly buscando = signal(false);
  readonly elegida = signal<PeticionResumen | null>(null);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;

  ngOnInit(): void { void this.consultar(''); }

  ngOnDestroy(): void { if (this.timer) clearTimeout(this.timer); }

  buscar(texto: string): void {
    this.q.set(texto);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.consultar(texto), 300);
  }

  private async consultar(texto: string): Promise<void> {
    const n = ++this.seq;
    this.buscando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.peticiones({ q: texto.trim() || null, cuenta: this.p.cuenta_id, tamano: 10 });
      if (n !== this.seq) return;
      const lista = (r?.items ?? []).filter(x => x.id !== this.p.id);
      this.resultados.set(lista);
      const e = this.elegida();
      if (e && !lista.some(x => x.id === e.id)) this.elegida.set(null);
    } catch (e) {
      if (n === this.seq) this.error.set(mensajeError(e, 'No se pudo buscar.'));
    } finally {
      if (n === this.seq) this.buscando.set(false);
    }
  }

  async unir(): Promise<void> {
    const o = this.elegida();
    if (!o) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.fusionarPeticion(this.p.id, o.id);
      this.ref.close(true);
    } catch (e) {
      this.error.set(mensajeError(e, 'No se pudieron unir las peticiones.'));
    } finally {
      this.ocupado.set(false);
    }
  }
}
