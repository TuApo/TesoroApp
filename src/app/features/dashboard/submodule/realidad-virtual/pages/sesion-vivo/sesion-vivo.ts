import { ChangeDetectionStrategy, Component, DestroyRef, OnDestroy, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import {
  ALERTAS, COMANDOS, ESTADOS_COMANDO, ESTADOS_SESION, ESTADOS_VISOR, comandoValido, eventoLegible, iconoModo, nombreActividad,
  reloj, textoAlerta, textoArea, textoModo,
} from '../../models/vr.catalogo';
import { AlertaVr, ComandoVr, EstadoComando, EventoVr, ProgresoActividad, SesionVr, TipoComando } from '../../models/vr.models';
import { VrEncabezado } from '../../components/vr-encabezado';
import { VrService, mensajeError } from '../../services/vr.service';

const SIN_CONFIRMAR_MS = 30_000;

interface Boton { tipo: TipoComando; texto: string; icono: string; clase: string; }

/** Seguimiento de una sesión en curso e intervenciones (§6) desde la tablet. */
@Component({
  selector: 'app-vr-sesion-vivo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, RouterLink, VrEncabezado],
  template: `
    <div class="vr-pagina">
      <app-vr-encabezado titulo="Sesión en vivo" [subtitulo]="sesion() ? (sesion()!.visor_nombre || 'Visor') + ' · ' + modo(sesion()!.modo) + (sesion()!.area ? ' · ' + area(sesion()!.area) : '') : null" />

      @if (error(); as e) {
        <div class="vr-aviso vr-tono-danger" role="alert"><mat-icon>error</mat-icon><span>{{ e }}</span>
          <button type="button" class="vr-btn vr-btn--chico" (click)="cargar()"><mat-icon>refresh</mat-icon>Reintentar</button></div>
      }

      @if (sesion(); as s) {
        <!-- Cabecera: persona, estado, reloj, mareo -->
        <section class="vr-panel sv-cab">
          <div class="sv-persona">
            <span class="sv-aro" [style.background]="visor()?.color || 'var(--primary)'"><mat-icon>{{ icono(s.modo) }}</mat-icon></span>
            <div>
              <strong>{{ s.persona ? s.persona.nombres + ' ' + (s.persona.apellidos || '') : 'Sesión sin persona (offline)' }}</strong>
              <small>{{ s.persona_etiqueta ? 'En el visor: «' + s.persona_etiqueta + '»' : '' }}{{ s.iniciada_por ? ' · la inició ' + s.iniciada_por : '' }}</small>
            </div>
          </div>
          <div class="sv-datos">
            <span class="vr-chip" [class]="'vr-chip vr-tono-' + estadoSesion().tono"><mat-icon>{{ estadoSesion().icono }}</mat-icon>{{ estadoSesion().texto }}</span>
            @if (visor(); as v) {
              <span class="vr-chip" [class]="'vr-chip ' + (conectado() ? 'vr-tono-' + estadoVisor().tono : 'vr-tono-neutro')">
                <mat-icon>{{ conectado() ? estadoVisor().icono : 'wifi_off' }}</mat-icon>{{ conectado() ? estadoVisor().texto : 'Visor sin señal' }}
              </span>
            }
            @if (s.sickness) {
              <span class="vr-chip" [class]="'vr-chip ' + (s.sickness === 'bien' ? 'vr-tono-ok' : 'vr-tono-danger')"><mat-icon>sick</mat-icon>Mareo: {{ s.sickness }}</span>
            }
          </div>
          @if (s.estado === 'EN_CURSO' && s.actividad_actual) {
            <div class="sv-reloj" [class.sv-reloj--poco]="(restante() ?? 99) <= 15" aria-live="off">
              <small>{{ actividad(s.actividad_actual) }}{{ s.pausada || visor()?.state === 'paused' ? ' · EN PAUSA' : '' }}</small>
              <strong><mat-icon>timer</mat-icon>{{ relojTxt() }}</strong>
            </div>
          }
        </section>

        @if (alertas().length) {
          <ul class="sv-alertas" role="list" aria-label="Alertas">
            @for (a of alertas(); track a.tipo) {
              <li [class.sv-grave]="a.tipo === 'error_critico' || a.tipo === 'mareo' || a.tipo === 'sin_latido'"><mat-icon>{{ iconoAlerta(a) }}</mat-icon>{{ textoAlerta(a) }}</li>
            }
          </ul>
        }

        <!-- Estados terminales / de espera -->
        @switch (s.estado) {
          @case ('ASIGNADA') {
            <section class="vr-panel sv-espera" aria-live="polite">
              <span class="sv-pulso" aria-hidden="true"><mat-icon>record_voice_over</mat-icon></span>
              <h2>Esperando consentimiento en el visor</h2>
              <p>Ayude a la persona a ponerse el visor. Ella misma debe decir que sí: la tablet no puede aceptar por ella.</p>
              @if (s.persona_etiqueta) { <p class="sv-etq">El visor muestra: <strong>{{ s.persona_etiqueta }}</strong></p> }
            </section>
          }
          @case ('RECHAZADA') {
            <section class="vr-panel sv-fin vr-tono-warn">
              <mat-icon>do_not_disturb_on</mat-icon>
              <div><h2>La persona no aceptó</h2><p>No se guardó ningún dato de ella. El visor vuelve a quedar libre.</p></div>
            </section>
          }
          @case ('EXPIRADA') {
            <section class="vr-panel sv-fin vr-tono-neutro">
              <mat-icon>timer_off</mat-icon>
              <div><h2>Expiró sin respuesta</h2><p>Pasaron 15 minutos sin que el visor la empezara.</p></div>
            </section>
          }
          @case ('ABORTADA') {
            <section class="vr-panel sv-fin vr-tono-danger">
              <mat-icon>cancel</mat-icon>
              <div><h2>Sesión abortada</h2><p>Se cortó sin informe.</p></div>
            </section>
          }
          @case ('COMPLETADA') {
            <section class="vr-panel sv-fin vr-tono-ok">
              <mat-icon>emoji_events</mat-icon>
              <div><h2>Sesión terminada</h2><p>El resultado oficial ya está calculado.</p></div>
              <a class="vr-btn vr-btn--primario" [routerLink]="['/dashboard/realidad-virtual/sesiones', s.id, 'resultado']"><mat-icon>bar_chart</mat-icon>Ver resultado</a>
            </section>
          }
        }

        <div class="sv-grid">
          <!-- Intervenciones -->
          <section class="vr-panel sv-mando">
            <h2><mat-icon>gamepad</mat-icon>Intervenir</h2>
            @if (!vr.puedeOperar()) {
              <p class="vr-muted">Solo lectura: su usuario no tiene VR_OPERAR.</p>
            } @else {
              <div class="sv-botones">
                @for (b of botones(); track b.tipo) {
                  <button type="button" class="vr-btn" [class]="'vr-btn ' + b.clase" [disabled]="!puede(b.tipo) || enviando() === b.tipo"
                          [title]="puede(b.tipo) ? b.texto : motivoNo(b.tipo)" (click)="pedir(b.tipo)">
                    <mat-icon>{{ b.icono }}</mat-icon>{{ enviando() === b.tipo ? 'Enviando…' : b.texto }}
                  </button>
                }
              </div>
              @if (confirmarAbortar()) {
                <div class="sv-confirmar" role="alertdialog" aria-label="Confirmar abortar">
                  <strong><mat-icon>warning</mat-icon>¿Abortar la sesión? Se corta sin informe.</strong>
                  <div class="sv-motivos" role="group" aria-label="Motivo">
                    @for (m of motivos; track m) {
                      <button type="button" class="ns-motivo" [attr.aria-pressed]="motivo() === m" (click)="motivo.set(m)">{{ m }}</button>
                    }
                  </div>
                  <div class="vr-fila">
                    <button type="button" class="vr-btn" (click)="confirmarAbortar.set(false)"><mat-icon>arrow_back</mat-icon>No, seguir</button>
                    <button type="button" class="vr-btn vr-btn--peligro-fuerte" [disabled]="!motivo()" (click)="abortar()"><mat-icon>cancel</mat-icon>Sí, abortar</button>
                  </div>
                </div>
              }
            }

            @if (comandos().length) {
              <h3><mat-icon>schedule_send</mat-icon>Comandos</h3>
              <ul class="sv-comandos" role="list">
                @for (c of comandos(); track c.comando_id) {
                  <li>
                    <span>{{ textoComando(c.tipo) }}</span>
                    <small class="vr-muted">{{ hora(c.creado_en) }}</small>
                    <span class="vr-chip" [class]="'vr-chip vr-tono-' + estadoComando(c).tono"><mat-icon>{{ estadoComando(c).icono }}</mat-icon>{{ estadoComando(c).texto }}</span>
                    @if (c.estado === 'RECHAZADO' && c.motivo) { <small class="sv-motivo">{{ c.motivo === 'estado_invalido' ? 'No se podía en ese momento' : c.motivo }}</small> }
                  </li>
                }
              </ul>
            }
          </section>

          <!-- Progreso por actividad -->
          <section class="vr-panel">
            <h2><mat-icon>format_list_numbered</mat-icon>Actividades</h2>
            @if (!s.progreso.length) { <p class="vr-muted">Aún no hay actividades.</p> }
            <ol class="sv-acts">
              @for (p of s.progreso; track p.activity_id) {
                <li [class.sv-actual]="p.estado === 'en_curso'">
                  <div class="sv-act-cab">
                    <strong>{{ p.nombre || actividad(p.activity_id) }}</strong>
                    <span class="vr-chip" [class]="'vr-chip ' + tonoAct(p)">{{ textoAct(p) }}</span>
                  </div>
                  <div class="sv-cuentas">
                    <span class="sv-ok" title="Aciertos"><mat-icon>check_circle</mat-icon>{{ p.correct }}</span>
                    <span class="sv-mal" title="Errores"><mat-icon>cancel</mat-icon>{{ p.errors }}</span>
                    <span title="Caídas"><mat-icon>south</mat-icon>{{ p.drops }}</span>
                    @if (p.idle_nudges) { <span class="sv-aviso" title="Ayudas por quietud"><mat-icon>front_hand</mat-icon>{{ p.idle_nudges }}</span> }
                    @if (p.critical) { <span class="sv-mal"><mat-icon>dangerous</mat-icon>Crítico</span> }
                  </div>
                  @if (p.planned_items) {
                    <div class="vr-barra" [attr.aria-label]="(p.correct + p.errors) + ' de ' + p.planned_items"><i [style.width.%]="min100((p.correct + p.errors) / p.planned_items * 100)"></i></div>
                  }
                </li>
              }
            </ol>
          </section>

          <!-- Línea de tiempo -->
          <section class="vr-panel sv-linea">
            <h2><mat-icon>timeline</mat-icon>Lo que va pasando</h2>
            @if (!eventos().length) { <p class="vr-muted">Todavía no hay eventos.</p> }
            <ol class="sv-eventos" aria-live="polite">
              @for (e of eventosLegibles(); track e.id) {
                <li [class]="'tono-' + e.tono">
                  <mat-icon>{{ e.icono }}</mat-icon>
                  <span>{{ e.texto }}</span>
                  <time [attr.datetime]="e.t">{{ hora(e.t) }}</time>
                </li>
              }
            </ol>
          </section>
        </div>
      } @else if (!error()) {
        <div class="vr-panel vr-vacio"><mat-icon>sync</mat-icon>Cargando la sesión…</div>
      }
    </div>
  `,
  styleUrls: ['../../vr-comun.css'],
  styles: [`
    .sv-cab { display: flex; flex-wrap: wrap; gap: 14px; align-items: center; justify-content: space-between; }
    .sv-persona { display: flex; align-items: center; gap: 12px; min-width: 0; flex: 1 1 260px; }
    .sv-persona div { display: flex; flex-direction: column; min-width: 0; }
    .sv-persona strong { font-size: 1.25rem; }
    .sv-persona small { color: var(--muted); font-weight: 600; }
    .sv-aro { width: 52px; height: 52px; border-radius: 50%; display: grid; place-items: center; color: #fff; flex: none; }
    .sv-datos { display: flex; flex-wrap: wrap; gap: 8px; }
    .sv-reloj { display: flex; flex-direction: column; align-items: flex-end; }
    .sv-reloj small { font-weight: 700; color: var(--text-2); }
    .sv-reloj strong { display: inline-flex; align-items: center; gap: 6px; font: 800 2.4rem var(--font-mono); color: var(--navy-ink); }
    .sv-reloj strong mat-icon { font-size: 30px; width: 30px; height: 30px; }
    .sv-reloj--poco strong { color: var(--danger-fg); }
    .sv-alertas { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; }
    .sv-alertas li { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: var(--r-md); font-weight: 800;
      background: var(--warn-bg); color: var(--warn-fg); border: 2px solid var(--warn-border); }
    .sv-alertas li.sv-grave { background: var(--danger-bg); color: var(--danger-fg); border-color: var(--danger-border); }
    .sv-espera { text-align: center; display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 28px 16px; }
    .sv-espera h2 { justify-content: center; font-size: 1.5rem !important; margin: 8px 0 0 !important; }
    .sv-espera p { margin: 0; color: var(--text-2); max-width: 560px; font-weight: 600; }
    .sv-etq strong { font-size: 1.3rem; color: var(--navy-ink); }
    .sv-pulso { width: 88px; height: 88px; border-radius: 50%; display: grid; place-items: center; background: var(--info-bg); color: var(--info-fg);
      animation: pulso 1.6s ease-out infinite; }
    .sv-pulso mat-icon { font-size: 44px; width: 44px; height: 44px; }
    @keyframes pulso { 0% { box-shadow: 0 0 0 0 rgba(43, 89, 240, .45); } 100% { box-shadow: 0 0 0 26px rgba(43, 89, 240, 0); } }
    @media (prefers-reduced-motion: reduce) { .sv-pulso { animation: none; } }
    .sv-fin { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
    .sv-fin > mat-icon { font-size: 40px; width: 40px; height: 40px; }
    .sv-fin div { flex: 1 1 240px; }
    .sv-fin h2 { margin: 0 !important; color: inherit !important; }
    .sv-fin p { margin: 2px 0 0; font-weight: 600; }
    .sv-grid { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr); }
    @media (min-width: 900px) { .sv-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } .sv-mando { grid-column: 1 / -1; } }
    @media (min-width: 1280px) { .sv-grid { grid-template-columns: minmax(0, 5fr) minmax(0, 4fr) minmax(0, 4fr); } .sv-mando { grid-column: auto; } }
    .sv-botones { display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(min(170px, 100%), 1fr)); }
    .sv-botones .vr-btn { min-height: 64px !important; }
    .sv-confirmar { margin-top: 12px; padding: 14px; border-radius: var(--r-md); border: 2px solid var(--danger-border); background: var(--danger-bg); color: var(--danger-fg);
      display: flex; flex-direction: column; gap: 10px; }
    .sv-confirmar strong { display: flex; align-items: center; gap: 6px; }
    .sv-motivos { display: flex; flex-wrap: wrap; gap: 8px; }
    .ns-motivo { min-height: 48px !important; padding: 0 14px; border-radius: 999px; border: 2px solid var(--danger-border); background: var(--surface);
      color: var(--text); font: 700 .95rem var(--font-sans); cursor: pointer; }
    .ns-motivo[aria-pressed='true'] { background: var(--danger); border-color: var(--danger); color: #fff; }
    .sv-comandos { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .sv-comandos li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 10px; border-radius: var(--r-sm); background: var(--surface-2); }
    .sv-comandos li > span:first-child { font-weight: 700; flex: 1; }
    .sv-motivo { width: 100%; color: var(--danger-fg); font-weight: 600; }
    h3 { margin-top: 18px !important; }
    .sv-acts { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .sv-acts li { padding: 10px 12px; border-radius: var(--r-md); border: 1px solid var(--border); background: var(--surface-2); display: flex; flex-direction: column; gap: 6px; }
    .sv-acts li.sv-actual { border: 2px solid var(--violet-border); background: var(--violet-bg); }
    .sv-act-cab { display: flex; justify-content: space-between; gap: 8px; align-items: center; flex-wrap: wrap; }
    .sv-cuentas { display: flex; flex-wrap: wrap; gap: 12px; font-weight: 800; color: var(--text-2); }
    .sv-cuentas span { display: inline-flex; align-items: center; gap: 3px; }
    .sv-cuentas mat-icon { font-size: 20px; width: 20px; height: 20px; }
    .sv-cuentas .sv-ok { color: var(--ok-fg); } .sv-cuentas .sv-mal { color: var(--danger-fg); } .sv-cuentas .sv-aviso { color: var(--warn-fg); }
    .sv-linea { max-height: 640px; display: flex; flex-direction: column; }
    .sv-eventos { list-style: none; margin: 0; padding: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }
    .sv-eventos li { display: grid; grid-template-columns: 28px 1fr auto; gap: 8px; align-items: center; padding: 8px 6px; border-bottom: 1px solid var(--border); }
    .sv-eventos li mat-icon { font-size: 22px; width: 22px; height: 22px; color: var(--muted); }
    .sv-eventos li.tono-ok mat-icon { color: var(--ok-fg); } .sv-eventos li.tono-danger mat-icon { color: var(--danger-fg); }
    .sv-eventos li.tono-warn mat-icon { color: var(--warn-fg); } .sv-eventos li.tono-info mat-icon { color: var(--info-fg); }
    .sv-eventos li.tono-danger span { font-weight: 700; }
    .sv-eventos time { font: 600 .82rem var(--font-mono); color: var(--muted); }
  `],
})
export class VrSesionVivo implements OnInit, OnDestroy {
  readonly vr = inject(VrService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private snack = inject(MatSnackBar);
  private destroyRef = inject(DestroyRef);

  readonly id = this.route.snapshot.paramMap.get('id')!;
  readonly sesion = signal<SesionVr | null>(null);
  readonly eventos = signal<EventoVr[]>([]);
  readonly error = signal<string | null>(null);
  readonly enviando = signal<TipoComando | null>(null);
  readonly confirmarAbortar = signal(false);
  readonly motivo = signal<string | null>(null);
  readonly motivos = ['Se sintió mal', 'Persona equivocada', 'Problema del visor', 'Otro motivo'];

  readonly visor = computed(() => {
    const s = this.sesion();
    return s?.visor_id != null ? this.vr.visor(s.visor_id) ?? null : null;
  });
  readonly conectado = computed(() => this.vr.conectado(this.visor(), this.vr.ahora()));
  readonly estadoSesion = computed(() => ESTADOS_SESION[this.sesion()?.estado ?? 'ASIGNADA']);
  readonly estadoVisor = computed(() => ESTADOS_VISOR[this.visor()?.state ?? 'boot'] ?? ESTADOS_VISOR.boot);
  /** El reloj del visor vale solo si el visor sigue en ESTA sesión. */
  readonly restante = computed(() => {
    const v = this.visor();
    if (v && v.session_id === this.id) return this.vr.tiempoRestante(v, this.vr.ahora());
    return this.sesion()?.time_left_s ?? null;
  });
  readonly relojTxt = computed(() => reloj(this.restante()));

  readonly alertas = computed<AlertaVr[]>(() => {
    const v = this.visor();
    const s = this.sesion();
    const base = v && v.session_id === this.id ? this.vr.alertas(v, this.vr.ahora()) : [];
    const extra = [...(s?.alertas ?? [])];
    if (this.comandos().some(c => this.estadoReal(c) === 'SIN_CONFIRMAR')) extra.push({ tipo: 'comando_sin_confirmar' });
    for (const a of extra) if (!base.some(b => b.tipo === a.tipo)) base.push(a);
    return s && ['ASIGNADA', 'EN_CURSO'].includes(s.estado) ? base : base.filter(a => a.tipo === 'discrepancia');
  });

  readonly comandos = computed(() => [...(this.sesion()?.comandos ?? [])]
    .sort((a, b) => b.creado_en.localeCompare(a.creado_en)).slice(0, 8));

  readonly eventosLegibles = computed(() => [...this.eventos()]
    .filter(e => e.tipo !== 'log')
    .sort((a, b) => b.t.localeCompare(a.t) || b.id - a.id)
    .map(e => ({ id: e.id, t: e.t, ...eventoLegible(e) })));

  readonly botones = computed<Boton[]>(() => {
    const pausado = this.visor()?.state === 'paused' || !!this.sesion()?.pausada;
    return [
      { tipo: 'replay_instruction', texto: 'Repetir instrucción', icono: 'hearing', clase: '' },
      { tipo: 'skip_activity', texto: 'Saltar actividad', icono: 'skip_next', clase: '' },
      pausado
        ? { tipo: 'resume', texto: 'Reanudar', icono: 'play_arrow', clase: 'vr-btn--ok' }
        : { tipo: 'pause', texto: 'Pausar', icono: 'pause', clase: 'vr-btn--warn' },
      { tipo: 'end_session', texto: 'Terminar', icono: 'flag', clase: '' },
      { tipo: 'abort_session', texto: 'Abortar', icono: 'cancel', clase: 'vr-btn--peligro' },
      { tipo: 'reset_for_next', texto: 'Reiniciar para la siguiente', icono: 'restart_alt', clase: 'vr-btn--primario' },
    ];
  });

  readonly modo = textoModo; readonly area = textoArea; readonly icono = iconoModo; readonly actividad = nombreActividad;
  readonly textoAlerta = textoAlerta;

  constructor() {
    this.vr.eventos$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(e => {
      if (e.nombre === 'sesion' && e.datos.id === this.id) this.sesion.set(e.datos);
      if (e.nombre === 'evento' && e.datos.session_id === this.id) this.agregarEvento(e.datos);
    });
    // Tras un corte del SSE se pide lo que faltó (desde el último evento visto).
    let antes = this.vr.conexion();
    effect(() => {
      const ahora = this.vr.conexion();
      if (ahora === 'conectado' && antes === 'reconectando') untracked(() => this.cargar(true));
      antes = ahora;
    });
  }

  ngOnInit(): void { this.vr.usar(); this.cargar(); }
  ngOnDestroy(): void { this.vr.soltar(); }

  cargar(incremental = false): void {
    this.error.set(null);
    this.vr.api.sesion(this.id).subscribe({
      next: s => this.sesion.set(s),
      error: e => this.error.set(mensajeError(e, 'No se pudo cargar la sesión.')),
    });
    const desde = incremental ? Math.max(0, ...this.eventos().map(e => e.id)) : null;
    this.vr.api.eventos(this.id, desde).subscribe({
      next: lista => incremental ? lista.forEach(e => this.agregarEvento(e)) : this.eventos.set(lista),
      error: () => {},
    });
  }

  private agregarEvento(e: EventoVr): void {
    if (this.eventos().some(x => x.id === e.id)) return;
    this.eventos.update(l => [...l, e]);
    // El acuse llega como evento: refleja el estado del comando aunque ms-vr no reenvíe la sesión.
    if (e.tipo === 'command_ack' && e.datos['comando_id'] != null) {
      this.sesion.update(s => s && ({
        ...s, comandos: s.comandos.map(c => c.comando_id === e.datos['comando_id']
          ? { ...c, estado: e.datos['estado'], motivo: e.datos['motivo'] ?? null, confirmado_en: e.t } : c),
      }));
    }
  }

  puede(tipo: TipoComando): boolean {
    const s = this.sesion();
    if (!s || !this.vr.puedeOperar()) return false;
    const activa = s.estado === 'ASIGNADA' || s.estado === 'EN_CURSO';
    const v = this.visor();
    // Reiniciar vale con el visor en informe/libre/error, y solo si sigue en esta sesión o ya terminó.
    if (tipo === 'reset_for_next') return !!v && comandoValido(tipo, v.state) && (v.session_id === s.id || !activa);
    if (!activa || !v) return false;
    if (tipo === 'abort_session') return true;
    if (s.estado === 'ASIGNADA') return false;
    return comandoValido(tipo, v.state);
  }

  motivoNo(tipo: TipoComando): string {
    const s = this.sesion();
    if (s && !['ASIGNADA', 'EN_CURSO'].includes(s.estado) && tipo !== 'reset_for_next') return 'La sesión ya terminó';
    if (s?.estado === 'ASIGNADA') return 'Primero la persona debe aceptar en el visor';
    return `No se puede ahora: el visor está «${this.estadoVisor().texto}»`;
  }

  pedir(tipo: TipoComando): void {
    if (tipo === 'abort_session') { this.motivo.set(null); this.confirmarAbortar.set(true); return; }
    this.enviar(tipo, {});
  }

  abortar(): void {
    const m = this.motivo();
    if (!m) return;
    this.confirmarAbortar.set(false);
    this.enviar('abort_session', { reason: m });
  }

  private enviar(tipo: TipoComando, datos: Record<string, unknown>): void {
    this.enviando.set(tipo);
    this.vr.api.comando(this.id, tipo, datos).subscribe({
      next: c => {
        this.enviando.set(null);
        this.sesion.update(s => s && (s.comandos.some(x => x.comando_id === c.comando_id) ? s : { ...s, comandos: [c, ...s.comandos] }));
        if (tipo === 'reset_for_next') this.snack.open('Reinicio enviado. El visor queda listo para la siguiente persona.', 'Ir a la sala', { duration: 6000 })
          .onAction().subscribe(() => this.router.navigate(['/dashboard/realidad-virtual']));
      },
      error: e => { this.enviando.set(null); this.snack.open(mensajeError(e, 'No se pudo enviar el comando.'), 'OK', { duration: 6000 }); },
    });
  }

  estadoReal(c: ComandoVr): EstadoComando {
    if (c.estado === 'ENVIADO' && (c.sin_confirmar || this.vr.ahora() - new Date(c.creado_en).getTime() > SIN_CONFIRMAR_MS)) return 'SIN_CONFIRMAR';
    return c.estado;
  }
  estadoComando(c: ComandoVr) { return ESTADOS_COMANDO[this.estadoReal(c)]; }
  textoComando(t: TipoComando) { return COMANDOS[t]?.texto ?? t; }
  iconoAlerta(a: AlertaVr) { return ALERTAS[a.tipo]?.icono ?? 'warning'; }
  textoAct(p: ProgresoActividad) { return { pendiente: 'Pendiente', en_curso: 'En curso', terminada: 'Terminada', saltada: 'Saltada' }[p.estado]; }
  tonoAct(p: ProgresoActividad) { return { pendiente: 'vr-tono-neutro', en_curso: 'vr-tono-violet', terminada: 'vr-tono-ok', saltada: 'vr-tono-warn' }[p.estado]; }
  min100(n: number) { return Math.min(100, Math.max(0, n)); }
  hora(t: string) { return new Date(t).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
}
