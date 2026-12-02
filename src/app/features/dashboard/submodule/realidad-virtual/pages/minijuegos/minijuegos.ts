import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { JUEGOS, nombreJuego, reloj } from '../../models/vr.catalogo';
import { RecordJuego } from '../../models/vr.models';
import { VrEncabezado } from '../../components/vr-encabezado';
import { VrService, mensajeError } from '../../services/vr.service';

/**
 * Récords de los minijuegos del visor. Es entretenimiento y calentamiento: NO cuenta para
 * contratación, y la pantalla lo deja claro con su propio color y aviso.
 */
@Component({
  selector: 'app-vr-minijuegos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, VrEncabezado, ...TABLA_ESTANDAR],
  template: `
    <div class="vr-pagina">
      <app-vr-encabezado titulo="Minijuegos" subtitulo="Récords de los juegos del visor" />

      <div class="mj-aviso" role="note">
        <mat-icon>sports_esports</mat-icon>
        <span><strong>Solo diversión.</strong> Estos puntajes no se usan en contratación ni aparecen en informes o certificados.</span>
      </div>

      <div class="mj-juegos" role="group" aria-label="Juego">
        <button type="button" class="mj-juego" [attr.aria-pressed]="juego() === null" (click)="elegir(null)"><mat-icon>apps</mat-icon>Todos</button>
        @for (j of juegos; track j) {
          <button type="button" class="mj-juego" [attr.aria-pressed]="juego() === j" (click)="elegir(j)"><mat-icon>emoji_events</mat-icon>{{ nombre(j) }}</button>
        }
      </div>

      @if (podio().length) {
        <section class="mj-podio" aria-label="Mejores puntajes">
          @for (r of podio(); track $index; let i = $index) {
            <div class="mj-puesto" [class]="'mj-puesto p' + (i + 1)">
              <span class="mj-medalla">{{ i + 1 }}</span>
              <strong>{{ r.player_name }}</strong>
              <span class="mj-puntos">{{ r.score }}</span>
              <small>{{ nombre(r.juego) }}</small>
            </div>
          }
        </section>
      }

      @if (error(); as e) { <div class="vr-aviso vr-tono-danger" role="alert"><mat-icon>error</mat-icon>{{ e }}</div> }

      <app-tabla-estandar id="vr-minijuegos" titulo="Récords de minijuegos VR" modulo="Realidad Virtual"
        [datos]="filas()" [columnas]="columnas" [cargando]="cargando()" [seleccionable]="false" [pegable]="false" [filasPorPagina]="25"
        vacio="Todavía nadie ha jugado." />
    </div>
  `,
  styleUrls: ['../../vr-comun.css'],
  styles: [`
    .mj-aviso { display: flex; gap: 12px; align-items: center; padding: 14px 16px; border-radius: var(--r-lg);
      background: linear-gradient(120deg, #7C3AED, #DB2777); color: #fff; font-size: 1.02rem; }
    .mj-aviso mat-icon { font-size: 34px; width: 34px; height: 34px; }
    .mj-juegos { display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none; }
    .mj-juego { display: inline-flex; align-items: center; gap: 8px; min-height: 56px !important; padding: 0 18px; border-radius: 999px; white-space: nowrap;
      border: 2px solid var(--violet-border); background: var(--violet-bg); color: var(--violet-fg); font: 800 1rem var(--font-sans); cursor: pointer; }
    .mj-juego[aria-pressed='true'] { background: #7C3AED; border-color: #7C3AED; color: #fff; }
    .mj-podio { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; align-items: end; }
    .mj-puesto { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 16px 8px; border-radius: var(--r-lg);
      background: var(--surface); border: 2px solid var(--violet-border); text-align: center; min-width: 0; }
    .mj-puesto strong { font-size: 1.1rem; overflow-wrap: anywhere; }
    .mj-puesto small { color: var(--muted); font-weight: 600; }
    .mj-puesto.p1 { order: 2; padding-top: 28px; box-shadow: var(--shadow-md); }
    .mj-puesto.p2 { order: 1; } .mj-puesto.p3 { order: 3; }
    .mj-medalla { width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center; font: 800 1.3rem var(--font-sans); color: #fff; background: #B45309; }
    .p1 .mj-medalla { background: #F5B301; width: 58px; height: 58px; font-size: 1.6rem; }
    .p2 .mj-medalla { background: #94A3B8; }
    .mj-puntos { font: 800 1.8rem var(--font-sans); color: #7C3AED; }
    html[data-theme='dark'] .mj-puntos { color: var(--violet-fg); }
  `],
})
export class VrMinijuegos implements OnInit, OnDestroy {
  private vr = inject(VrService);
  readonly juegos = Object.keys(JUEGOS);
  readonly nombre = nombreJuego;
  readonly juego = signal<string | null>(null);
  readonly filas = signal<RecordJuego[]>([]);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly podio = computed(() => [...this.filas()].sort((a, b) => b.score - a.score).slice(0, 3));

  readonly columnas: ColumnaTabla<RecordJuego>[] = [
    { id: 'jugador', header: 'Jugador', valor: r => r.player_name, tarjeta: 'titulo' },
    { id: 'juego', header: 'Juego', valor: r => nombreJuego(r.juego), tarjeta: 'subtitulo' },
    { id: 'puntaje', header: 'Puntaje', align: 'right', valor: r => r.score },
    { id: 'aciertos', header: 'Aciertos', align: 'center', valor: r => r.correct, prioridad: 2 },
    { id: 'errores', header: 'Errores', align: 'center', valor: r => r.errors, prioridad: 2 },
    { id: 'racha', header: 'Mejor racha', align: 'center', valor: r => r.best_streak, prioridad: 3 },
    { id: 'tiempo', header: 'Tiempo', align: 'center', valor: r => r.seconds, formato: r => reloj(r.seconds), prioridad: 3 },
    { id: 'visor', header: 'Visor', valor: r => r.visor_nombre, prioridad: 3 },
    { id: 'fecha', header: 'Fecha', valor: r => new Date(r.t), formato: r => new Date(r.t).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }) },
  ];

  ngOnInit(): void { this.vr.usar(); this.cargar(); }
  ngOnDestroy(): void { this.vr.soltar(); }

  elegir(j: string | null): void { this.juego.set(j); this.cargar(); }

  private cargar(): void {
    this.cargando.set(true);
    this.vr.api.records(this.juego()).subscribe({
      next: r => { this.filas.set(r); this.cargando.set(false); this.error.set(null); },
      error: e => { this.cargando.set(false); this.error.set(mensajeError(e, 'No se pudieron cargar los récords.')); },
    });
  }
}
