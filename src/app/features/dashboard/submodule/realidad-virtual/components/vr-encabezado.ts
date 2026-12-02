import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink, RouterLinkActive } from '@angular/router';

import { VrService } from '../services/vr.service';

/** Título, pestañas del submódulo y estado del canal en vivo. */
@Component({
  selector: 'app-vr-encabezado',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, RouterLink, RouterLinkActive],
  template: `
    <header class="enc-raiz">
      <div class="enc-titulo">
        <span class="enc-logo" aria-hidden="true"><mat-icon>view_in_ar</mat-icon></span>
        <div>
          <h1>{{ titulo() }}</h1>
          @if (subtitulo()) { <p>{{ subtitulo() }}</p> }
        </div>
        <span class="enc-esp"></span>
        @if (vr.simulado) {
          <span class="vr-chip vr-tono-warn" title="Datos de prueba en memoria: nada llega a ms-vr ni a los visores">
            <mat-icon>science</mat-icon>Modo simulado
          </span>
        }
        <span class="vr-chip" [class]="'vr-chip ' + tonoConexion()" [attr.aria-live]="'polite'">
          <mat-icon>{{ iconoConexion() }}</mat-icon>{{ textoConexion() }}
        </span>
      </div>
      <nav class="enc-tabs" aria-label="Realidad Virtual">
        <a routerLink="/dashboard/realidad-virtual" routerLinkActive="enc-activo" [routerLinkActiveOptions]="{ exact: true }">
          <mat-icon>grid_view</mat-icon>Sala
        </a>
        <a routerLink="/dashboard/realidad-virtual/historial" routerLinkActive="enc-activo"><mat-icon>history</mat-icon>Historial</a>
        <a routerLink="/dashboard/realidad-virtual/minijuegos" routerLinkActive="enc-activo"><mat-icon>sports_esports</mat-icon>Minijuegos</a>
        @if (vr.esAdmin()) {
          <a routerLink="/dashboard/realidad-virtual/emparejar" routerLinkActive="enc-activo"><mat-icon>link</mat-icon>Visores</a>
        }
      </nav>
    </header>
  `,
  styleUrls: ['../vr-comun.css'],
  styles: [`
    .enc-raiz { display: flex; flex-direction: column; gap: 12px; }
    .enc-titulo { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .enc-logo { width: 48px; height: 48px; border-radius: 14px; display: grid; place-items: center; background: var(--navy); color: var(--lime); flex: none; }
    .enc-logo mat-icon { font-size: 28px; width: 28px; height: 28px; }
    h1 { margin: 0; font-size: 1.45rem; font-weight: 800; color: var(--navy-ink); line-height: 1.15; }
    p { margin: 2px 0 0; color: var(--muted); font-size: .92rem; }
    .enc-esp { flex: 1; }
    .enc-tabs { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; scrollbar-width: none; }
    .enc-tabs a {
      display: inline-flex; align-items: center; gap: 8px; min-height: 52px; padding: 0 18px; border-radius: 999px;
      color: var(--text-2); font-weight: 700; text-decoration: none; border: 2px solid var(--border); background: var(--surface); white-space: nowrap;
    }
    .enc-tabs a.enc-activo { background: var(--navy); border-color: var(--navy); color: #fff; }
    html[data-theme='dark'] .enc-tabs a.enc-activo { background: var(--primary); border-color: var(--primary); }
  `],
})
export class VrEncabezado {
  readonly vr = inject(VrService);
  readonly titulo = input('Realidad Virtual');
  readonly subtitulo = input<string | null>(null);

  readonly textoConexion = computed(() => ({
    conectado: 'En vivo', conectando: 'Conectando…', reconectando: 'Reconectando…', cerrado: 'Sin conexión en vivo',
  })[this.vr.conexion()]);
  readonly iconoConexion = computed(() => this.vr.conexion() === 'conectado' ? 'sensors' : this.vr.conexion() === 'cerrado' ? 'sensors_off' : 'sync');
  readonly tonoConexion = computed(() => this.vr.conexion() === 'conectado' ? 'vr-tono-ok' : this.vr.conexion() === 'cerrado' ? 'vr-tono-neutro' : 'vr-tono-warn');
}
