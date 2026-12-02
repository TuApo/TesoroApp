import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';

import { visorLibre } from '../../models/vr.catalogo';
import { VisorVr } from '../../models/vr.models';
import { VrEncabezado } from '../../components/vr-encabezado';
import { VrTarjetaVisor } from '../../components/tarjeta-visor';
import { VrService, mensajeError } from '../../services/vr.service';

const CLAVE_SALA = 'vr.sala.filtro';

/** Pantalla principal: la sala con una tarjeta por visor, en vivo por SSE. */
@Component({
  selector: 'app-vr-sala',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, VrEncabezado, VrTarjetaVisor],
  template: `
    <div class="vr-pagina">
      <app-vr-encabezado subtitulo="Visores de la sala en vivo" />

      <section class="sala-barra">
        <div class="sala-filtro" role="group" aria-label="Filtrar por sala">
          <button type="button" class="sala-chip" [attr.aria-pressed]="filtro() === null" (click)="elegirSala(null)">Todas</button>
          @for (s of vr.salas(); track s.id) {
            <button type="button" class="sala-chip" [attr.aria-pressed]="filtro() === s.id" (click)="elegirSala(s.id)">{{ s.nombre }}</button>
          }
        </div>
        <div class="sala-cuentas">
          <span class="vr-chip vr-tono-ok"><mat-icon>event_available</mat-icon>{{ cuentas().libres }} libres</span>
          <span class="vr-chip vr-tono-violet"><mat-icon>play_circle</mat-icon>{{ cuentas().enUso }} en uso</span>
          <span class="vr-chip vr-tono-neutro"><mat-icon>wifi_off</mat-icon>{{ cuentas().off }} sin señal</span>
          @if (cuentas().alertas) {
            <span class="vr-chip vr-tono-danger"><mat-icon>warning</mat-icon>{{ cuentas().alertas }} con alertas</span>
          }
        </div>
      </section>

      @if (vr.errorVisores(); as e) {
        <div class="vr-aviso vr-tono-danger" role="alert">
          <mat-icon>cloud_off</mat-icon><span>{{ e }}</span>
          <button type="button" class="vr-btn vr-btn--chico" (click)="vr.cargarVisores()"><mat-icon>refresh</mat-icon>Reintentar</button>
        </div>
      }

      @if (vr.cargandoVisores() && !vr.visores().length) {
        <div class="sala-grid">
          @for (i of [1, 2, 3, 4]; track i) { <div class="sala-esqueleto"></div> }
        </div>
      } @else if (!visibles().length) {
        <div class="vr-panel vr-vacio">
          <mat-icon>view_in_ar</mat-icon>
          <strong>No hay visores {{ filtro() !== null ? 'en esta sala' : 'emparejados' }}.</strong>
          @if (vr.esAdmin()) {
            <button type="button" class="vr-btn vr-btn--primario" (click)="ir('emparejar')"><mat-icon>link</mat-icon>Emparejar un visor</button>
          }
        </div>
      } @else {
        <div class="sala-grid">
          @for (v of visibles(); track v.id) {
            <app-vr-tarjeta-visor [visor]="v"
              (identificar)="identificar($event)"
              (nuevaSesion)="ir('nueva-sesion/' + $event.id)"
              (verSesion)="ir('sesiones/' + $event.sesion!.id)"
              (verResultado)="ir('sesiones/' + $event.sesion!.id + '/resultado')" />
          }
        </div>
      }
    </div>
  `,
  styleUrls: ['../../vr-comun.css'],
  styles: [`
    .sala-barra { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }
    .sala-filtro { display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none; max-width: 100%; }
    .sala-chip { flex: none; min-width: max-content; min-height: 52px !important; padding: 0 18px; border-radius: 999px; border: 2px solid var(--border-strong);
      background: var(--surface); color: var(--text); font: 700 .98rem var(--font-sans); white-space: nowrap; cursor: pointer; }
    .sala-chip[aria-pressed='true'] { background: var(--primary); border-color: var(--primary); color: #fff; }
    .sala-cuentas { display: flex; flex-wrap: wrap; gap: 8px; }
    .sala-grid { display: grid; gap: 14px; grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr)); align-items: stretch; }
    .sala-esqueleto { height: 330px; border-radius: var(--r-lg); background: var(--surface-3); animation: lat 1.2s ease-in-out infinite alternate; }
    @keyframes lat { to { opacity: .55; } }
  `],
})
export class VrSala implements OnInit, OnDestroy {
  readonly vr = inject(VrService);
  private router = inject(Router);
  private snack = inject(MatSnackBar);

  readonly filtro = signal<number | null>(leerFiltro());
  readonly visibles = computed(() => {
    const f = this.filtro();
    return this.vr.visores()
      .filter(v => v.estado_registro === 'ACTIVO' && (f === null || v.sala_id === f))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true }));
  });
  readonly cuentas = computed(() => {
    const ahora = this.vr.ahora();
    const vs = this.visibles();
    const on = (v: VisorVr) => this.vr.conectado(v, ahora);
    return {
      libres: vs.filter(v => on(v) && visorLibre(v.state) && !v.sesion).length,
      enUso: vs.filter(v => v.sesion && (v.sesion.estado === 'EN_CURSO' || v.sesion.estado === 'ASIGNADA')).length,
      off: vs.filter(v => !on(v)).length,
      alertas: vs.filter(v => this.vr.alertas(v, ahora).length).length,
    };
  });

  ngOnInit(): void { this.vr.usar(); }
  ngOnDestroy(): void { this.vr.soltar(); }

  elegirSala(id: number | null): void {
    this.filtro.set(id);
    try { id === null ? localStorage.removeItem(CLAVE_SALA) : localStorage.setItem(CLAVE_SALA, String(id)); } catch { /* sin storage */ }
  }

  identificar(v: VisorVr): void {
    this.vr.api.comandoVisor(v.id, 'identify').subscribe({
      next: () => this.snack.open(`${v.nombre}: sonando y parpadeando 5 s`, 'OK', { duration: 3500 }),
      error: e => this.snack.open(mensajeError(e), 'OK', { duration: 5000 }),
    });
  }

  ir(ruta: string): void { this.router.navigate(['/dashboard/realidad-virtual', ...ruta.split('/')]); }
}

function leerFiltro(): number | null {
  try { const v = localStorage.getItem(CLAVE_SALA); return v ? Number(v) : null; } catch { return null; }
}
