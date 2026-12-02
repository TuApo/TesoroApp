import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { COLORES_VISOR } from '../../models/vr.catalogo';
import { VisorVr } from '../../models/vr.models';
import { VrEncabezado } from '../../components/vr-encabezado';
import { VrService, mensajeError, tiempoCorto } from '../../services/vr.service';

/**
 * Emparejar un visor nuevo con el código de 6 dígitos que muestra en el aire (§3) y
 * administrar los existentes: renombrar, cambiar color o sala, revocar.
 */
@Component({
  selector: 'app-vr-emparejar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatIconModule, VrEncabezado, ...TABLA_ESTANDAR],
  template: `
    <div class="vr-pagina">
      <app-vr-encabezado titulo="Visores" subtitulo="Emparejar, renombrar y revocar" />

      @if (!vr.esAdmin()) {
        <div class="vr-aviso vr-tono-warn"><mat-icon>lock</mat-icon>Solo quien tiene VR_ADMIN puede emparejar o revocar visores.</div>
      } @else {
        <div class="em-grid">
          <form class="vr-panel em-form" (ngSubmit)="emparejar()">
            <h2><mat-icon>link</mat-icon>Emparejar un visor</h2>
            <p class="vr-muted em-ayuda">Prenda el visor: si no está emparejado muestra un número grande de 6 dígitos. Escríbalo aquí.</p>
            <label class="vr-campo"><span>Código del visor</span>
              <input class="vr-input em-codigo" name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}"
                     placeholder="000000" [(ngModel)]="codigo" (ngModelChange)="codigo = soloDigitos($event)" required />
            </label>
            <label class="vr-campo"><span>Nombre</span>
              <input class="vr-input" name="nombre" maxlength="60" placeholder="Ej. Visor 5" [(ngModel)]="nombre" required /></label>
            <div class="vr-campo"><span>Color de la etiqueta</span>
              <div class="em-colores" role="radiogroup" aria-label="Color">
                @for (c of colores; track c.valor) {
                  <button type="button" class="em-color" role="radio" [attr.aria-checked]="color === c.valor" [style.background]="c.valor"
                          [attr.aria-label]="c.texto" [title]="c.texto" (click)="color = c.valor">
                    @if (color === c.valor) { <mat-icon>check</mat-icon> }
                  </button>
                }
              </div>
            </div>
            <label class="vr-campo"><span>Sala</span>
              <select class="vr-select" name="sala" [(ngModel)]="salaId">
                <option [ngValue]="null">Sin sala</option>
                @for (s of vr.salas(); track s.id) { <option [ngValue]="s.id">{{ s.nombre }}</option> }
              </select></label>
            <div class="em-sala-nueva">
              <input class="vr-input" name="salaNueva" placeholder="Nueva sala (opcional)" [(ngModel)]="salaNueva" />
              <button type="button" class="vr-btn vr-btn--chico" [disabled]="!salaNueva.trim()" (click)="crearSala()"><mat-icon>add</mat-icon>Crear sala</button>
            </div>
            @if (error(); as e) { <div class="vr-aviso vr-tono-danger" role="alert"><mat-icon>error</mat-icon>{{ e }}</div> }
            <button type="submit" class="vr-btn vr-btn--primario vr-btn--bloque" [disabled]="!valido() || guardando()">
              <mat-icon>link</mat-icon>{{ guardando() ? 'Emparejando…' : 'Emparejar' }}</button>
          </form>

          @if (editando(); as v) {
            <form class="vr-panel em-form" (ngSubmit)="guardarEdicion(v)">
              <h2><mat-icon>edit</mat-icon>Editar {{ v.nombre }}</h2>
              <label class="vr-campo"><span>Nombre</span><input class="vr-input" name="enombre" maxlength="60" [(ngModel)]="eNombre" required /></label>
              <div class="vr-campo"><span>Color</span>
                <div class="em-colores" role="radiogroup" aria-label="Color">
                  @for (c of colores; track c.valor) {
                    <button type="button" class="em-color" role="radio" [attr.aria-checked]="eColor === c.valor" [style.background]="c.valor"
                            [attr.aria-label]="c.texto" (click)="eColor = c.valor">@if (eColor === c.valor) { <mat-icon>check</mat-icon> }</button>
                  }
                </div>
              </div>
              <label class="vr-campo"><span>Sala</span>
                <select class="vr-select" name="esala" [(ngModel)]="eSala">
                  <option [ngValue]="null">Sin sala</option>
                  @for (s of vr.salas(); track s.id) { <option [ngValue]="s.id">{{ s.nombre }}</option> }
                </select></label>
              <div class="vr-fila">
                <button type="button" class="vr-btn" (click)="editando.set(null)"><mat-icon>close</mat-icon>Cancelar</button>
                <button type="submit" class="vr-btn vr-btn--primario" [disabled]="!eNombre.trim()"><mat-icon>save</mat-icon>Guardar</button>
              </div>
              <hr />
              @if (!revocando()) {
                <button type="button" class="vr-btn vr-btn--peligro" (click)="revocando.set(true)"><mat-icon>link_off</mat-icon>Revocar este visor</button>
              } @else {
                <div class="vr-aviso vr-tono-danger" role="alertdialog">
                  <mat-icon>warning</mat-icon>
                  <div class="em-revocar">
                    <strong>¿Revocar {{ v.nombre }}?</strong>
                    <span>Deja de poder enviar datos y tendrá que emparejarse de nuevo. Su historial se conserva.</span>
                    <div class="vr-fila">
                      <button type="button" class="vr-btn vr-btn--chico" (click)="revocando.set(false)">No</button>
                      <button type="button" class="vr-btn vr-btn--chico vr-btn--peligro-fuerte" (click)="revocar(v)"><mat-icon>link_off</mat-icon>Sí, revocar</button>
                    </div>
                  </div>
                </div>
              }
            </form>
          }
        </div>
      }

      <app-tabla-estandar id="vr-visores" titulo="Visores VR" modulo="Realidad Virtual" [datos]="lista()" [columnas]="columnas" [filaId]="idVisor"
        [seleccionable]="false" [pegable]="false" [filasPorPagina]="0" [cargando]="vr.cargandoVisores()" vacio="Aún no hay visores emparejados.">
        <ng-template tablaCelda="nombre" let-v>
          <span class="em-nombre"><i [style.background]="v.color"></i>{{ v.nombre }}</span>
        </ng-template>
        <ng-template tablaAcciones let-v>
          @if (vr.esAdmin() && v.estado_registro !== 'REVOCADO') {
            <button type="button" class="vr-btn vr-btn--chico" (click)="editar(v)"><mat-icon>edit</mat-icon>Editar</button>
          }
        </ng-template>
      </app-tabla-estandar>
    </div>
  `,
  styleUrls: ['../../vr-comun.css'],
  styles: [`
    .em-grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(min(380px, 100%), 1fr)); align-items: start; }
    .em-form { display: flex; flex-direction: column; gap: 14px; }
    .em-ayuda { margin: -6px 0 0; font-weight: 600; }
    .em-codigo { font: 800 2.2rem var(--font-mono) !important; letter-spacing: .5em; text-align: center; min-height: 76px !important; }
    .em-colores { display: flex; flex-wrap: wrap; gap: 10px; }
    .em-color { width: 56px; height: 56px; min-height: 56px !important; border-radius: 50%; border: 3px solid var(--surface); box-shadow: 0 0 0 2px var(--border-strong);
      display: grid; place-items: center; color: #fff; cursor: pointer; }
    .em-color[aria-checked='true'] { box-shadow: 0 0 0 4px var(--text); }
    .em-sala-nueva { display: flex; gap: 8px; }
    .em-sala-nueva .vr-input { min-height: 48px; }
    .em-sala-nueva .vr-btn { flex: none; white-space: nowrap; }
    .em-revocar { display: flex; flex-direction: column; gap: 8px; }
    hr { border: 0; border-top: 1px solid var(--border); width: 100%; margin: 4px 0; }
    .em-nombre { display: inline-flex; align-items: center; gap: 8px; font-weight: 700; }
    .em-nombre i { width: 16px; height: 16px; border-radius: 50%; display: inline-block; }
  `],
})
export class VrEmparejar implements OnInit, OnDestroy {
  readonly vr = inject(VrService);
  private snack = inject(MatSnackBar);

  readonly colores = COLORES_VISOR;
  codigo = '';
  nombre = '';
  color = COLORES_VISOR[0].valor;
  salaId: number | null = null;
  salaNueva = '';
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);

  readonly editando = signal<VisorVr | null>(null);
  readonly revocando = signal(false);
  eNombre = ''; eColor = ''; eSala: number | null = null;

  readonly lista = computed(() => [...this.vr.visores()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true })));
  readonly idVisor = (v: VisorVr) => v.id;
  readonly columnas: ColumnaTabla<VisorVr>[] = [
    { id: 'nombre', header: 'Nombre', valor: v => v.nombre, tarjeta: 'titulo', interactiva: false },
    { id: 'sala', header: 'Sala', valor: v => v.sala_nombre ?? 'Sin sala', tarjeta: 'subtitulo' },
    { id: 'estado', header: 'Emparejamiento', align: 'center', tarjeta: 'badge', valor: v => v.estado_registro,
      badge: v => v.estado_registro === 'ACTIVO' ? { texto: 'Activo', tono: 'ok' } : v.estado_registro === 'REVOCADO' ? { texto: 'Revocado', tono: 'danger' } : { texto: 'Pendiente', tono: 'info' } },
    { id: 'senal', header: 'Última señal', valor: v => v.ultimo_latido ? new Date(v.ultimo_latido) : null,
      formato: v => { const s = this.vr.segundosSinLatido(v, Date.now()); return s == null ? 'Nunca' : `hace ${tiempoCorto(s)}`; } },
    { id: 'modelo', header: 'Modelo', valor: v => v.modelo, formato: v => v.modelo ?? '—', prioridad: 3 },
    { id: 'version', header: 'Versión app', valor: v => v.app_version, formato: v => v.app_version ?? '—', prioridad: 3 },
  ];

  ngOnInit(): void { this.vr.usar(); }
  ngOnDestroy(): void { this.vr.soltar(); }

  soloDigitos(t: string): string { return (t || '').replace(/\D/g, '').slice(0, 6); }
  valido(): boolean { return /^\d{6}$/.test(this.codigo) && !!this.nombre.trim(); }

  emparejar(): void {
    if (!this.valido()) return;
    this.guardando.set(true);
    this.error.set(null);
    this.vr.api.emparejar({ codigo: this.codigo, nombre: this.nombre.trim(), color: this.color, sala_id: this.salaId }).subscribe({
      next: v => {
        this.guardando.set(false);
        this.snack.open(`${v.nombre} emparejado. En unos segundos dirá «listo».`, 'OK', { duration: 5000 });
        this.codigo = ''; this.nombre = '';
        this.vr.cargarVisores(true);
      },
      error: e => { this.guardando.set(false); this.error.set(mensajeError(e, 'No se pudo emparejar.')); },
    });
  }

  crearSala(): void {
    const nombre = this.salaNueva.trim();
    if (!nombre) return;
    this.vr.api.crearSala(nombre).subscribe({
      next: s => { this.salaNueva = ''; this.salaId = s.id; this.vr.recargarSalas(); },
      error: e => this.snack.open(mensajeError(e, 'No se pudo crear la sala.'), 'OK', { duration: 5000 }),
    });
  }

  editar(v: VisorVr): void {
    this.eNombre = v.nombre; this.eColor = v.color; this.eSala = v.sala_id;
    this.revocando.set(false);
    this.editando.set(v);
  }

  guardarEdicion(v: VisorVr): void {
    this.vr.api.editarVisor(v.id, { nombre: this.eNombre.trim(), color: this.eColor, sala_id: this.eSala }).subscribe({
      next: () => { this.editando.set(null); this.vr.cargarVisores(true); this.snack.open('Visor actualizado.', 'OK', { duration: 3000 }); },
      error: e => this.snack.open(mensajeError(e, 'No se pudo guardar.'), 'OK', { duration: 5000 }),
    });
  }

  revocar(v: VisorVr): void {
    this.vr.api.revocarVisor(v.id).subscribe({
      next: () => { this.editando.set(null); this.revocando.set(false); this.vr.cargarVisores(true); this.snack.open(`${v.nombre} revocado.`, 'OK', { duration: 4000 }); },
      error: e => this.snack.open(mensajeError(e, 'No se pudo revocar.'), 'OK', { duration: 5000 }),
    });
  }
}
