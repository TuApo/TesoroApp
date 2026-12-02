import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { BandejaApiService } from '../bandeja-api.service';
import { AccesoCuenta, Cuenta, NivelAcceso, PersonaCompartir } from '../bandeja.models';
import { fechaHora } from '../bandeja-ui';
import { mensajeError } from '../../utils/tareas-ui';

export interface CompartirData { cuenta: Cuenta }

/**
 * Compartir una cuenta vinculada con otras personas. La cuenta sigue siendo mía: ellas la
 * ven en su CRM como una bandeja más, para VER o GESTIONAR sus conversaciones. Aquí se
 * agrega gente, se cambia el nivel y se quita el acceso.
 */
@Component({
  selector: 'app-compartir-dialog',
  standalone: true,
  imports: [FormsModule, MatDialogModule, MatIconModule, MatButtonModule, MatProgressSpinnerModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title><mat-icon>group_add</mat-icon>Compartir {{ data.cuenta.canal === 'CORREO' ? 'correo' : 'WhatsApp' }}</h2>
    <mat-dialog-content class="cd">
      <p class="cd-cuenta"><mat-icon>{{ data.cuenta.canal === 'CORREO' ? 'mail' : 'chat' }}</mat-icon>
        <b>{{ data.cuenta.etiqueta || data.cuenta.direccion }}</b></p>
      <p class="muted cd-nota">Quien reciba el acceso verá las conversaciones de esta cuenta en su CRM (Bandeja). La cuenta sigue siendo tuya,
        la plataforma no envía nada y puedes quitar el acceso cuando quieras.</p>

      <div class="cd-agregar">
        <label class="cd-buscar">Persona
          <input [(ngModel)]="q" (ngModelChange)="buscar($event)" name="q" placeholder="Nombre, correo o documento" autocomplete="off" />
        </label>
        <label>Nivel
          <select [(ngModel)]="nivel" name="nivel">
            <option value="VER">Ver</option>
            <option value="GESTIONAR">Gestionar</option>
          </select>
        </label>
      </div>
      <p class="cd-ayuda"><mat-icon>info</mat-icon>
        <span><b>Ver</b>: abre conversaciones y compromisos. <b>Gestionar</b>: además cambia estados y prioridad, anota y cierra
          compromisos y crea tareas. Todo queda en el historial con su nombre.</span></p>

      @if (buscando()) { <div class="centro"><mat-spinner diameter="22" /></div> }
      @if (resultados().length) {
        <ul class="cd-res">
          @for (p of resultados(); track p.id) {
            <li>
              <span class="cd-persona"><b>{{ p.nombre }}</b><small class="muted">{{ p.correo }}@if (p.sede) { · {{ p.sede }} }</small></span>
              <button mat-stroked-button class="btn-chico" (click)="agregar(p)" [disabled]="ocupado()">
                <mat-icon>add</mat-icon>{{ nivel === 'GESTIONAR' ? 'Dar gestión' : 'Dar acceso' }}</button>
            </li>
          }
        </ul>
      }

      @if (error()) { <div class="error"><mat-icon>error</mat-icon>{{ error() }}</div> }

      <h3 class="cd-sub">Con acceso ({{ accesos().length }})</h3>
      <ul class="cd-res">
        @for (a of accesos(); track a.usuario_id) {
          <li>
            <span class="cd-persona"><b>{{ a.usuario_nombre }}</b>
              <small class="muted">Desde {{ fechaHora(a.creado_en) }}@if (a.otorgado_por_nombre) { · por {{ a.otorgado_por_nombre }} }</small></span>
            <select [ngModel]="a.nivel" (ngModelChange)="cambiarNivel(a, $event)" [name]="'n-' + a.usuario_id" aria-label="Nivel">
              <option value="VER">Ver</option>
              <option value="GESTIONAR">Gestionar</option>
            </select>
            <button mat-icon-button (click)="quitar(a)" [disabled]="ocupado()" aria-label="Quitar acceso"><mat-icon>person_remove</mat-icon></button>
          </li>
        } @empty {
          <li class="muted">Nadie más tiene acceso a esta cuenta.</li>
        }
      </ul>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-flat-button mat-dialog-close>Listo</button>
    </mat-dialog-actions>
  `,
  styles: [`
    h2 { display: flex; align-items: center; gap: 8px; }
    .cd { display: flex; flex-direction: column; gap: 10px; min-width: min(520px, 86vw); }
    .cd > * { flex-shrink: 0; }
    .cd-cuenta { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 15px; }
    .cd-nota { margin: 0; font-size: 13px; }
    .cd-agregar { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; }
    .cd label { display: flex; flex-direction: column; gap: 4px; font: 700 13px var(--font-sans); color: var(--text-2); }
    .cd-buscar { flex: 1 1 240px; }
    .cd input, .cd select { height: 42px; border-radius: 10px; border: 1px solid var(--border-strong); padding: 0 10px;
      background: var(--surface); color: var(--text); font: 600 14px var(--font-sans); min-width: 0; }
    .cd-res select { height: 36px; }
    .cd-ayuda { display: flex; gap: 6px; margin: 0; font-size: 13px; color: var(--muted); }
    .cd-ayuda mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
    .cd-sub { margin: 6px 0 0; font-size: 14px; }
    .cd-res { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 260px; overflow-y: auto; }
    .cd-res li { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 10px; border: 1px solid var(--border); }
    .cd-persona { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .cd-persona b, .cd-persona small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .centro { display: grid; place-items: center; }
    .error { display: flex; gap: 6px; align-items: center; padding: 8px 10px; border-radius: 10px; background: var(--danger-bg); color: var(--danger-fg); font-size: 13px; }
  `],
})
export class CompartirDialogComponent implements OnInit {
  readonly data = inject<CompartirData>(MAT_DIALOG_DATA);
  private readonly api = inject(BandejaApiService);

  readonly accesos = signal<AccesoCuenta[]>([]);
  readonly resultados = signal<PersonaCompartir[]>([]);
  readonly buscando = signal(false);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly fechaHora = fechaHora;

  q = '';
  nivel: NivelAcceso = 'VER';
  private timer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void { void this.cargar(); }

  async cargar(): Promise<void> {
    try { this.accesos.set(await this.api.accesosCuenta(this.data.cuenta.id)); }
    catch (e) { this.error.set(mensajeError(e, 'No se pudieron cargar los accesos.')); }
  }

  buscar(texto: string): void {
    if (this.timer) clearTimeout(this.timer);
    if (texto.trim().length < 2) { this.resultados.set([]); return; }
    this.timer = setTimeout(async () => {
      this.buscando.set(true);
      try {
        const ya = new Set(this.accesos().map(a => a.usuario_id));
        this.resultados.set((await this.api.personas(texto.trim())).filter(p => !ya.has(p.id)));
      } catch (e) {
        this.error.set(mensajeError(e));
      } finally {
        this.buscando.set(false);
      }
    }, 300);
  }

  async agregar(p: PersonaCompartir): Promise<void> {
    await this.hacer(() => this.api.compartirCuenta(this.data.cuenta.id, p.id, this.nivel));
    this.resultados.update(l => l.filter(x => x.id !== p.id));
  }

  cambiarNivel(a: AccesoCuenta, nivel: NivelAcceso): Promise<void> {
    return this.hacer(() => this.api.compartirCuenta(this.data.cuenta.id, a.usuario_id, nivel));
  }

  quitar(a: AccesoCuenta): Promise<void> {
    return this.hacer(() => this.api.revocarAcceso(this.data.cuenta.id, a.usuario_id));
  }

  private async hacer(f: () => Promise<unknown>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await f();
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
