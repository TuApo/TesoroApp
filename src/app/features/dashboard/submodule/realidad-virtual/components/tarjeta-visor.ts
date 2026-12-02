import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { ALERTAS, ESTADOS_SESION, ESTADOS_VISOR, iconoModo, nombreActividad, reloj, textoAlerta, textoArea, textoModo, visorLibre } from '../models/vr.catalogo';
import { AlertaVr, VisorVr } from '../models/vr.models';
import { VrService, tiempoCorto } from '../services/vr.service';

/** Una tarjeta de la sala: todo lo que la operadora necesita ver de un visor de un vistazo. */
@Component({
  selector: 'app-vr-tarjeta-visor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule],
  template: `
    @let v = visor();
    <article class="tv-tarjeta" [class.tv--off]="!conectado()" [class.tv--alerta]="alertas().length" [style.--color-visor]="v.color"
             [attr.aria-label]="v.nombre + ': ' + estado().texto">
      <header class="tv-cab">
        <span class="tv-aro" aria-hidden="true"><mat-icon>view_in_ar</mat-icon></span>
        <div class="tv-nombre">
          <strong>{{ v.nombre }}</strong>
          <small>{{ v.sala_nombre || 'Sin sala' }}</small>
        </div>
        <span class="tv-bat" [class.tv-bat--baja]="(v.battery ?? 1) < 0.2 && !v.charging"
              [title]="'Batería ' + bateria() + (v.charging ? ' (cargando)' : '')">
          <mat-icon>{{ iconoBateria() }}</mat-icon>{{ bateria() }}
        </span>
      </header>

      <div class="tv-estado">
        @if (conectado()) {
          <span class="vr-chip" [class]="'vr-chip vr-tono-' + estado().tono"><mat-icon>{{ estado().icono }}</mat-icon>{{ estado().texto }}</span>
        } @else {
          <span class="vr-chip vr-tono-neutro"><mat-icon>wifi_off</mat-icon>Desconectado · {{ sinLatido() }}</span>
        }
        <span class="tv-casco" [class.tv-casco--on]="v.headset_on" [title]="v.headset_on ? 'Alguien tiene puesto el visor' : 'Nadie tiene puesto el visor'">
          <mat-icon>{{ v.headset_on ? 'face' : 'face_retouching_off' }}</mat-icon>{{ v.headset_on ? 'Puesto' : 'No puesto' }}
        </span>
      </div>

      @if (v.sesion; as s) {
        <div class="tv-persona">
          <mat-icon>person</mat-icon>
          <div>
            <strong>{{ s.persona_nombre || 'Sin persona (sesión del visor)' }}</strong>
            <small><mat-icon>{{ icono(s.modo) }}</mat-icon>{{ modo(s.modo) }}{{ s.area ? ' · ' + area(s.area) : '' }} · {{ estadoSesion(s.estado) }}</small>
          </div>
        </div>
        @if (v.state === 'activity' || v.state === 'paused') {
          <div class="tv-actividad">
            <span>{{ actividad(v.activity_id) }}</span>
            <span class="tv-reloj" [class.tv-reloj--poco]="(restante() ?? 99) <= 15"><mat-icon>timer</mat-icon>{{ relojTxt() }}</span>
          </div>
        }
        <div class="tv-progreso" [attr.aria-label]="s.actividades_hechas + ' de ' + s.actividades_total + ' actividades'">
          <div class="vr-barra"><i [style.width.%]="s.actividades_total ? (s.actividades_hechas / s.actividades_total) * 100 : 0"></i></div>
          <small>{{ s.actividades_hechas }}/{{ s.actividades_total }} actividades</small>
        </div>
      } @else {
        <div class="tv-libre">
          <mat-icon>{{ libre() ? 'event_available' : 'hourglass_empty' }}</mat-icon>
          {{ libre() ? 'Listo para una persona' : 'Sin sesión asignada' }}
        </div>
      }

      @if (alertas().length) {
        <ul class="tv-alertas" role="list">
          @for (a of alertas(); track a.tipo) {
            <li [class.tv-alerta--grave]="grave(a)"><mat-icon>{{ iconoAlerta(a) }}</mat-icon>{{ textoAlerta(a) }}</li>
          }
        </ul>
      }

      <footer class="tv-acciones">
        @if (v.sesion && (v.sesion.estado === 'ASIGNADA' || v.sesion.estado === 'EN_CURSO')) {
          <button type="button" class="vr-btn vr-btn--chico vr-btn--primario" (click)="verSesion.emit(v)"><mat-icon>live_tv</mat-icon>En vivo</button>
        } @else if (v.sesion && v.sesion.estado === 'COMPLETADA') {
          <button type="button" class="vr-btn vr-btn--chico vr-btn--ok" (click)="verResultado.emit(v)"><mat-icon>emoji_events</mat-icon>Resultado</button>
        }
        @if (vr.puedeOperar() && libre() && conectado() && !v.sesion) {
          <button type="button" class="vr-btn vr-btn--chico vr-btn--primario" (click)="nuevaSesion.emit(v)"><mat-icon>person_add</mat-icon>Nueva sesión</button>
        }
        @if (vr.puedeOperar()) {
          <button type="button" class="vr-btn vr-btn--chico" (click)="identificar.emit(v)" [disabled]="!conectado()"
                  title="Hace sonar un tono y parpadear el borde del visor 5 s">
            <mat-icon>notifications_active</mat-icon>Identificar
          </button>
        }
      </footer>
    </article>
  `,
  styleUrls: ['../vr-comun.css'],
  styles: [`
    :host { display: block; min-width: 0; }
    .tv-tarjeta {
      height: 100%; box-sizing: border-box; display: flex; flex-direction: column; gap: 12px; padding: 14px;
      border-radius: var(--r-lg); background: var(--surface); border: 2px solid var(--border);
      border-top: 8px solid var(--color-visor, var(--primary)); box-shadow: var(--shadow-sm);
    }
    .tv--alerta { border-color: var(--warn-border); border-top-color: var(--color-visor, var(--primary)); }
    .tv--off { background: var(--surface-2); }
    .tv-cab { display: flex; align-items: center; gap: 10px; }
    .tv-aro { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; flex: none;
      background: var(--color-visor); color: #fff; box-shadow: 0 0 0 4px rgb(var(--ink-rgb) / .06); }
    .tv--off .tv-aro { filter: grayscale(.7); opacity: .7; }
    .tv-nombre { display: flex; flex-direction: column; min-width: 0; flex: 1; }
    .tv-nombre strong { font-size: 1.15rem; font-weight: 800; }
    .tv-nombre small { color: var(--muted); font-weight: 600; }
    .tv-bat { display: inline-flex; align-items: center; gap: 2px; font-weight: 800; color: var(--text-2); }
    .tv-bat--baja { color: var(--danger-fg); }
    .tv-estado { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; }
    .tv-casco { display: inline-flex; align-items: center; gap: 4px; font-size: .85rem; font-weight: 700; color: var(--muted); }
    .tv-casco--on { color: var(--ok-fg); }
    .tv-casco mat-icon { font-size: 20px; width: 20px; height: 20px; }
    .tv-persona { display: flex; gap: 10px; align-items: flex-start; padding: 10px; border-radius: var(--r-md); background: var(--surface-2); }
    .tv-persona > mat-icon { color: var(--muted); }
    .tv-persona div { display: flex; flex-direction: column; min-width: 0; }
    .tv-persona strong { font-size: 1rem; overflow-wrap: anywhere; }
    .tv-persona small { display: inline-flex; align-items: center; gap: 4px; color: var(--text-2); font-weight: 600; flex-wrap: wrap; }
    .tv-persona small mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .tv-actividad { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-weight: 700; }
    .tv-reloj { display: inline-flex; align-items: center; gap: 4px; font: 800 1.5rem var(--font-mono); color: var(--navy-ink); }
    .tv-reloj--poco { color: var(--danger-fg); }
    .tv-progreso { display: flex; flex-direction: column; gap: 4px; }
    .tv-progreso small { color: var(--muted); font-weight: 600; }
    .tv-libre { display: flex; align-items: center; gap: 8px; color: var(--muted); font-weight: 700; padding: 10px 0; }
    .tv-alertas { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .tv-alertas li { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: var(--r-sm);
      background: var(--warn-bg); color: var(--warn-fg); border: 1px solid var(--warn-border); font-weight: 700; font-size: .92rem; }
    .tv-alertas li.tv-alerta--grave { background: var(--danger-bg); color: var(--danger-fg); border-color: var(--danger-border); }
    .tv-alertas mat-icon { font-size: 20px; width: 20px; height: 20px; flex: none; }
    .tv-acciones { margin-top: auto; display: flex; flex-wrap: wrap; gap: 8px; }
    .tv-acciones .vr-btn { flex: 1 1 140px; }
  `],
})
export class VrTarjetaVisor {
  readonly vr = inject(VrService);
  readonly visor = input.required<VisorVr>();
  readonly identificar = output<VisorVr>();
  readonly nuevaSesion = output<VisorVr>();
  readonly verSesion = output<VisorVr>();
  readonly verResultado = output<VisorVr>();

  readonly conectado = computed(() => this.vr.conectado(this.visor(), this.vr.ahora()));
  readonly estado = computed(() => ESTADOS_VISOR[this.visor().state ?? 'boot'] ?? ESTADOS_VISOR.boot);
  readonly libre = computed(() => visorLibre(this.visor().state));
  readonly alertas = computed(() => this.vr.alertas(this.visor(), this.vr.ahora()));
  readonly restante = computed(() => this.vr.tiempoRestante(this.visor(), this.vr.ahora()));
  readonly relojTxt = computed(() => reloj(this.restante()));
  readonly sinLatido = computed(() => {
    const s = this.vr.segundosSinLatido(this.visor(), this.vr.ahora());
    return s == null ? 'nunca' : `hace ${tiempoCorto(s)}`;
  });
  readonly bateria = computed(() => this.visor().battery == null ? '—' : `${Math.round((this.visor().battery ?? 0) * 100)} %`);
  readonly iconoBateria = computed(() => {
    const v = this.visor();
    if (v.charging) return 'battery_charging_full';
    const b = v.battery ?? 0;
    return b < 0.2 ? 'battery_alert' : b < 0.5 ? 'battery_3_bar' : b < 0.8 ? 'battery_5_bar' : 'battery_full';
  });

  readonly textoAlerta = textoAlerta;
  modo = textoModo; area = textoArea; icono = iconoModo; actividad = nombreActividad;
  estadoSesion(e: keyof typeof ESTADOS_SESION) { return ESTADOS_SESION[e]?.texto ?? e; }
  iconoAlerta(a: AlertaVr) { return ALERTAS[a.tipo]?.icono ?? 'warning'; }
  grave(a: AlertaVr) { return a.tipo === 'error_critico' || a.tipo === 'mareo' || a.tipo === 'sin_latido'; }
}
