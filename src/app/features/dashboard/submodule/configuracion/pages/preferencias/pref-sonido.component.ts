import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

import { CATEGORIAS_SONIDO, PerfilSonido } from '../../../../../../core/sonido/sonido-catalogo';
import { HorarioSilencio, SonidoService } from '../../../../../../core/sonido/sonido.service';

/** Sección «Sonido» de Preferencias. Sin motor activo no se pinta. */
@Component({
  selector: 'app-pref-sonido',
  standalone: true,
  imports: [MatIconModule, MatSlideToggleModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (sonido.habilitado) {
      <div class="cfg-card">
        <div class="cfg-card__head">
          <h2 class="cfg-card__title">Sonido</h2>
          <p class="cfg-card__hint">Se recuerda en este dispositivo, también después de cerrar sesión. Todo sonido tiene su aviso en pantalla.</p>
        </div>

        <div class="perfiles" role="radiogroup" aria-label="Perfil de sonido">
          @for (op of perfiles; track op.valor) {
            <button type="button" class="perfil" role="radio"
                    [class.perfil--activo]="sonido.perfil() === op.valor"
                    [attr.aria-checked]="sonido.perfil() === op.valor"
                    (click)="sonido.ponerPerfil(op.valor)">
              <mat-icon fontSet="material-symbols-outlined">{{ op.icono }}</mat-icon>
              <span class="perfil__textos">
                <span class="perfil__titulo">{{ op.titulo }}</span>
                <span class="perfil__desc">{{ op.desc }}</span>
              </span>
            </button>
          }
        </div>

        <div class="fila">
          <label class="fila__texto" for="pref-sonido-volumen">
            <span class="fila__titulo">Volumen</span>
            <span class="fila__desc">{{ porcentaje() }} %</span>
          </label>
          <input id="pref-sonido-volumen" class="volumen" type="range" min="0" max="100" step="5"
                 [value]="porcentaje()" (input)="alMoverVolumen($event)" />
          <button type="button" class="btn" [disabled]="sonido.silenciado()" (click)="sonido.tocar('notificacion')">
            <mat-icon fontSet="material-symbols-outlined">play_arrow</mat-icon>
            Probar
          </button>
        </div>

        @for (c of categorias; track c.clave) {
          <div class="fila">
            <span class="fila__texto">
              <span class="fila__titulo">{{ c.titulo }}</span>
              <span class="fila__desc">{{ c.desc }}</span>
            </span>
            <mat-slide-toggle [aria-label]="c.titulo" [checked]="sonido.categorias()[c.clave]"
                              (change)="sonido.ponerCategoria(c.clave, $event.checked)" />
          </div>
        }

        <div class="fila">
          <span class="fila__texto">
            <span class="fila__titulo">Horario de silencio</span>
            <span class="fila__desc">No suena nada en estas horas</span>
          </span>
          @if (sonido.horario().activo) {
            <span class="horas">
              <input type="time" aria-label="Desde" [value]="sonido.horario().desde" (change)="alCambiarHora('desde', $event)" />
              <span aria-hidden="true">a</span>
              <input type="time" aria-label="Hasta" [value]="sonido.horario().hasta" (change)="alCambiarHora('hasta', $event)" />
            </span>
          }
          <mat-slide-toggle aria-label="Horario de silencio" [checked]="sonido.horario().activo"
                            (change)="sonido.ponerHorario({ activo: $event.checked, desde: sonido.horario().desde, hasta: sonido.horario().hasta })" />
        </div>
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .cfg-card {
      background: var(--cfg-surface, var(--surface)); border: 1px solid var(--cfg-border, var(--border));
      border-radius: var(--cfg-radius, 16px); padding: 20px; margin-bottom: 16px;
    }
    .cfg-card__head { margin-bottom: 16px; }
    .cfg-card__title { font-size: 1.05rem; font-weight: 700; color: var(--cfg-ink, var(--text)); margin: 0; }
    .cfg-card__hint { margin: 4px 0 0; font-size: .83rem; color: var(--cfg-muted, var(--muted)); }

    .perfiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 6px; }
    .perfil {
      display: flex; align-items: center; gap: 10px; min-width: 0; padding: 12px; cursor: pointer; text-align: left;
      font-family: inherit; color: var(--text); background: var(--surface);
      border: 2px solid var(--border); border-radius: 14px; transition: border-color .18s ease, box-shadow .18s ease;
    }
    .perfil:hover { border-color: var(--border-strong); }
    .perfil:focus-visible { outline: none; box-shadow: var(--ring); }
    .perfil--activo, .perfil--activo:hover { border-color: var(--lime); box-shadow: 0 0 0 3px rgba(140, 213, 10, .18); }
    .perfil .mat-icon { flex-shrink: 0; color: var(--muted); }
    .perfil--activo .mat-icon { color: var(--lime-dark); }
    .perfil__textos { display: flex; flex-direction: column; min-width: 0; }
    .perfil__titulo { font-weight: 700; font-size: .9rem; }
    .perfil__desc { font-size: .76rem; color: var(--muted); }

    .fila {
      display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
      padding: 14px 0; border-top: 1px solid var(--cfg-border, var(--border)); margin-top: 10px;
    }
    .fila + .fila { margin-top: 0; }
    .fila:last-child { padding-bottom: 0; }
    .fila__texto { display: flex; flex-direction: column; min-width: 0; flex: 1 1 200px; }
    .fila__titulo { font-weight: 600; color: var(--cfg-ink, var(--text)); font-size: .92rem; }
    .fila__desc { font-size: .8rem; color: var(--cfg-muted, var(--muted)); }

    .volumen { flex: 1 1 180px; min-width: 120px; accent-color: var(--primary); }
    .horas { display: inline-flex; align-items: center; gap: 8px; color: var(--muted); font-size: .85rem; }
    .horas input {
      padding: 6px 8px; font: inherit; color: var(--text); background: var(--surface);
      border: 1px solid var(--cfg-border, var(--border)); border-radius: 8px;
    }
    .btn {
      display: inline-flex; align-items: center; gap: 6px; cursor: pointer; font-family: inherit;
      font-size: .88rem; font-weight: 600; border-radius: 10px; padding: 8px 14px;
      background: var(--surface); color: var(--cfg-ink, var(--text)); border: 1px solid var(--cfg-border, var(--border));
    }
    .btn:hover { background: var(--cfg-surface-2, var(--surface-2)); }
    .btn:disabled { opacity: .5; cursor: default; }
    .btn .mat-icon { font-size: 18px; width: 18px; height: 18px; }

    @media (max-width: 640px) {
      .perfiles { grid-template-columns: minmax(0, 1fr); }
    }
  `],
})
export class PrefSonidoComponent {
  readonly sonido = inject(SonidoService);
  readonly categorias = CATEGORIAS_SONIDO;
  readonly perfiles: { valor: PerfilSonido; titulo: string; desc: string; icono: string }[] = [
    { valor: 'silencio', titulo: 'Silencio', desc: 'No suena nada', icono: 'volume_off' },
    { valor: 'esencial', titulo: 'Esencial', desc: 'Solo lo importante', icono: 'volume_down' },
    { valor: 'completo', titulo: 'Completo', desc: 'También clics y pantallas', icono: 'volume_up' },
  ];

  porcentaje(): number {
    return Math.round(this.sonido.volumen() * 100);
  }

  alMoverVolumen(e: Event): void {
    this.sonido.ponerVolumen(Number((e.target as HTMLInputElement).value) / 100);
  }

  alCambiarHora(campo: 'desde' | 'hasta', e: Event): void {
    const valor = (e.target as HTMLInputElement).value;
    if (!valor) return;
    const nuevo: HorarioSilencio = { ...this.sonido.horario(), [campo]: valor };
    this.sonido.ponerHorario(nuevo);
  }
}
