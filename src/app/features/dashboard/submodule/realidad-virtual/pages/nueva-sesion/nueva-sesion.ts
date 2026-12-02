import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { AREAS, DIFICULTADES, MODOS, actividadesDeArea, textoArea, textoModo, visorLibre } from '../../models/vr.catalogo';
import { AreaVr, ModoVr, PersonaVr } from '../../models/vr.models';
import { VrBuscarPersona } from '../../components/buscar-persona';
import { VrEncabezado } from '../../components/vr-encabezado';
import { VrService, mensajeError } from '../../services/vr.service';

/**
 * Asignar una sesión a un visor libre. La tablet solo ASIGNA: el consentimiento lo da
 * siempre la persona en el visor (§0), así que al enviar se pasa a la vista en vivo que
 * muestra "Esperando consentimiento en el visor".
 */
@Component({
  selector: 'app-vr-nueva-sesion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, RouterLink, VrEncabezado, VrBuscarPersona],
  template: `
    <div class="vr-pagina">
      <app-vr-encabezado titulo="Nueva sesión" [subtitulo]="visor() ? 'En ' + visor()!.nombre + (visor()!.sala_nombre ? ' · ' + visor()!.sala_nombre : '') : null" />

      @if (!vr.puedeOperar()) {
        <div class="vr-aviso vr-tono-warn"><mat-icon>lock</mat-icon>Su usuario puede ver la sala pero no iniciar sesiones (falta VR_OPERAR).</div>
      } @else if (visor() && !disponible()) {
        <div class="vr-aviso vr-tono-warn" role="alert"><mat-icon>block</mat-icon>
          <span>{{ visor()!.nombre }} no está libre ahora ({{ vr.conectado(visor()!) ? 'tiene otra sesión o está en uso' : 'no tiene señal' }}).</span>
          <a class="vr-btn vr-btn--chico" routerLink="/dashboard/realidad-virtual"><mat-icon>grid_view</mat-icon>Volver a la sala</a>
        </div>
      }

      <div class="ns-grid">
        <section class="vr-panel">
          <h2><span class="ns-paso">1</span>¿Quién va a usar el visor?</h2>
          @if (persona(); as p) {
            <div class="ns-elegida">
              <mat-icon>how_to_reg</mat-icon>
              <div><strong>{{ p.nombres }} {{ p.apellidos }}</strong>
                <small>{{ p.tipo_doc }} {{ p.numero_documento }}{{ p.oficina ? ' · ' + p.oficina : '' }}{{ p.vacante ? ' · ' + p.vacante : '' }}</small>
                <small class="vr-muted">El visor solo verá: «{{ etiqueta(p) }}»</small>
              </div>
              <button type="button" class="vr-btn vr-btn--chico" (click)="persona.set(null)"><mat-icon>swap_horiz</mat-icon>Cambiar</button>
            </div>
          } @else {
            <app-vr-buscar-persona (elegida)="persona.set($event)" />
          }
        </section>

        <section class="vr-panel">
          <h2><span class="ns-paso">2</span>¿Qué va a hacer?</h2>
          <div class="vr-tiles" role="group" aria-label="Modo">
            @for (m of modos; track m.valor) {
              <button type="button" class="vr-tile" [attr.aria-pressed]="modo() === m.valor" (click)="elegirModo(m.valor)">
                <mat-icon>{{ m.icono }}</mat-icon><strong>{{ m.texto }}</strong><small>{{ m.ayuda }}</small>
              </button>
            }
          </div>

          @if (modo() && modo() !== 'Cargo') {
            <h3 class="ns-sub"><span class="ns-paso">3</span>¿En qué área?</h3>
            <div class="vr-tiles" role="group" aria-label="Área">
              @for (a of areas; track a.valor) {
                <button type="button" class="vr-tile" [attr.aria-pressed]="area() === a.valor" (click)="elegirArea(a.valor)">
                  <mat-icon>{{ a.icono }}</mat-icon><strong>{{ a.texto }}</strong><small>{{ a.ayuda }}</small>
                </button>
              }
            </div>
          }

          @if (area() === 'Cultivo' || area() === 'All') {
            <h3 class="ns-sub"><mat-icon>tune</mat-icon>Dificultad de cultivo</h3>
            <div class="ns-dif" role="group" aria-label="Dificultad de cultivo">
              @for (d of dificultades; track d.valor) {
                <button type="button" class="vr-btn" [class.vr-btn--primario]="dificultad() === d.valor" [attr.aria-pressed]="dificultad() === d.valor"
                        (click)="dificultad.set(d.valor)">
                  @for (i of estrellasDe(d.valor); track $index) { <mat-icon>local_florist</mat-icon> }{{ d.texto }}
                </button>
              }
            </div>
          }

          @if (modo() && modo() !== 'Cargo' && area()) {
            <details class="ns-acts" [open]="actividades().size > 0">
              <summary><mat-icon>playlist_add_check</mat-icon>Solo algunas actividades (opcional)
                <span class="vr-muted">{{ actividades().size ? actividades().size + ' elegidas' : 'todas' }}</span></summary>
              <div class="ns-chips">
                @for (a of disponibles(); track a.id) {
                  <button type="button" class="ns-chip" [attr.aria-pressed]="actividades().has(a.id)" (click)="alternar(a.id)">
                    <mat-icon>{{ actividades().has(a.id) ? 'check_box' : a.icono }}</mat-icon>{{ a.nombre }}
                  </button>
                }
              </div>
            </details>
          }
        </section>
      </div>

      <section class="vr-panel ns-enviar">
        <div class="ns-resumen">
          <mat-icon>send_to_mobile</mat-icon>
          <span>
            @if (listo()) {
              <strong>{{ persona()!.nombres }}</strong> · {{ texto(modo()!) }}{{ area() ? ' · ' + textoArea(area()) : '' }}
              {{ actividades().size ? ' · ' + actividades().size + ' actividades' : '' }}
            } @else { Elija la persona{{ modo() === 'Cargo' ? '' : ', el modo y el área' }}. }
          </span>
        </div>
        @if (error(); as e) { <div class="vr-aviso vr-tono-danger" role="alert"><mat-icon>error</mat-icon>{{ e }}</div> }
        <div class="vr-fila">
          <a class="vr-btn" routerLink="/dashboard/realidad-virtual"><mat-icon>close</mat-icon>Cancelar</a>
          <button type="button" class="vr-btn vr-btn--primario ns-btn" [disabled]="!listo() || enviando() || !disponible() || !vr.puedeOperar()" (click)="enviar()">
            <mat-icon>play_arrow</mat-icon>{{ enviando() ? 'Enviando…' : 'Enviar al visor' }}
          </button>
        </div>
        <p class="vr-muted ns-nota"><mat-icon>record_voice_over</mat-icon>El visor le pedirá permiso a la persona. La tablet no puede aceptar por ella.</p>
      </section>
    </div>
  `,
  styleUrls: ['../../vr-comun.css'],
  styles: [`
    .ns-grid { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr); }
    @media (min-width: 1000px) { .ns-grid { grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); } }
    .ns-paso { width: 30px; height: 30px; border-radius: 50%; display: inline-grid; place-items: center; background: var(--navy); color: #fff; font-size: .9rem; flex: none; }
    html[data-theme='dark'] .ns-paso { background: var(--primary); }
    .ns-sub { margin-top: 18px !important; }
    .ns-elegida { display: flex; align-items: center; gap: 12px; padding: 14px; border-radius: var(--r-md); background: var(--ok-bg); color: var(--ok-fg); border: 1px solid var(--ok-border); flex-wrap: wrap; }
    .ns-elegida > div { display: flex; flex-direction: column; flex: 1; min-width: 180px; gap: 2px; }
    .ns-elegida strong { font-size: 1.1rem; color: var(--text); }
    .ns-elegida small { color: var(--text-2); font-weight: 600; }
    .ns-dif { display: flex; flex-wrap: wrap; gap: 10px; }
    .ns-dif .vr-btn { flex: 1 1 150px; }
    .ns-dif mat-icon { margin-right: -6px; }
    .ns-acts { margin-top: 18px; border: 1px dashed var(--border-strong); border-radius: var(--r-md); padding: 6px 12px; }
    .ns-acts summary { min-height: 52px; display: flex; align-items: center; gap: 8px; font-weight: 700; cursor: pointer; list-style: none; flex-wrap: wrap; }
    .ns-chips { display: flex; flex-wrap: wrap; gap: 8px; padding: 6px 0 12px; }
    .ns-chip { display: inline-flex; align-items: center; gap: 6px; min-height: 52px !important; padding: 0 14px; border-radius: 999px;
      border: 2px solid var(--border-strong); background: var(--surface-2); color: var(--text); font: 700 .95rem var(--font-sans); cursor: pointer; }
    .ns-chip[aria-pressed='true'] { border-color: var(--primary); background: var(--info-bg); color: var(--info-fg); }
    .ns-enviar { display: flex; flex-direction: column; gap: 12px; position: sticky; bottom: 8px; z-index: 2; box-shadow: var(--shadow-md); }
    .ns-resumen { display: flex; align-items: center; gap: 10px; font-size: 1.05rem; }
    .ns-resumen mat-icon { color: var(--primary); }
    .ns-btn { flex: 1 1 260px; font-size: 1.15rem; min-height: 64px !important; }
    .ns-nota { display: flex; align-items: center; gap: 6px; margin: 0; font-weight: 600; }
  `],
})
export class VrNuevaSesion implements OnInit, OnDestroy {
  readonly vr = inject(VrService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly modos = MODOS;
  readonly areas = AREAS;
  readonly dificultades = DIFICULTADES;
  readonly texto = textoModo;
  readonly textoArea = textoArea;

  readonly visorId = Number(this.route.snapshot.paramMap.get('visorId'));
  readonly visor = computed(() => this.vr.visor(this.visorId));
  readonly disponible = computed(() => {
    const v = this.visor();
    return !!v && this.vr.conectado(v, this.vr.ahora()) && visorLibre(v.state) && !v.sesion;
  });

  readonly persona = signal<PersonaVr | null>(null);
  readonly modo = signal<ModoVr | null>(null);
  readonly area = signal<AreaVr | null>(null);
  readonly dificultad = signal<1 | 2 | 3>(1);
  readonly actividades = signal<Set<string>>(new Set());
  readonly enviando = signal(false);
  readonly error = signal<string | null>(null);

  readonly disponibles = computed(() => actividadesDeArea(this.area()));
  readonly listo = computed(() => !!this.persona() && !!this.modo() && (this.modo() === 'Cargo' || !!this.area()));

  ngOnInit(): void { this.vr.usar(); }
  ngOnDestroy(): void { this.vr.soltar(); }

  elegirModo(m: ModoVr): void {
    this.modo.set(m);
    if (m === 'Cargo') { this.area.set(null); this.actividades.set(new Set()); }
  }

  elegirArea(a: AreaVr): void {
    this.area.set(a);
    const validas = new Set(actividadesDeArea(a).map(x => x.id));
    this.actividades.update(s => new Set([...s].filter(id => validas.has(id))));
  }

  alternar(id: string): void {
    this.actividades.update(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

  estrellasDe(n: number): number[] { return Array.from({ length: n }); }

  etiqueta(p: PersonaVr): string {
    const ini = (p.apellidos || '').trim().charAt(0);
    return `${(p.nombres || '').split(' ')[0]}${ini ? ' ' + ini + '.' : ''} · ${(p.numero_documento || '').slice(-4)}`;
  }

  enviar(): void {
    const p = this.persona();
    const modo = this.modo();
    if (!p || !modo || !this.listo()) return;
    const area = modo === 'Cargo' ? null : this.area();
    this.enviando.set(true);
    this.error.set(null);
    this.vr.api.crearSesion({
      visor_id: this.visorId,
      ...(p.invitado || !p.numero_documento ? { persona_id: p.id } : { persona_id: p.id, numero_documento: p.numero_documento }),
      modo, area,
      ...(this.actividades().size ? { actividades: [...this.actividades()] } : {}),
      ...(area === 'Cultivo' || area === 'All' ? { cultivo_difficulty: this.dificultad() } : {}),
    }).subscribe({
      next: s => this.router.navigate(['/dashboard/realidad-virtual/sesiones', s.id]),
      error: e => { this.enviando.set(false); this.error.set(mensajeError(e, 'No se pudo enviar la sesión al visor.')); },
    });
  }
}
