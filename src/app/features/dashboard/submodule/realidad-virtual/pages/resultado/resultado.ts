import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import {
  ADVERTENCIA_PROVISIONAL, DIMENSIONES, ESTADOS_SESION, NIVELES, nombreActividad, reloj, textoArea, textoModo,
} from '../../models/vr.catalogo';
import { ResultadoModulo, SesionVr } from '../../models/vr.models';
import { VrEncabezado } from '../../components/vr-encabezado';
import { VrService, guardarArchivo, mensajeError } from '../../services/vr.service';

/** Resultado oficial de una sesión (nota del servidor, §7) y sus documentos (§8). */
@Component({
  selector: 'app-vr-resultado',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, FormsModule, MatIconModule, RouterLink, VrEncabezado, ...TABLA_ESTANDAR],
  template: `
    <div class="vr-pagina">
      <app-vr-encabezado titulo="Resultado" [subtitulo]="s() ? fecha(s()!.terminada_en || s()!.creada_en) + ' · ' + (s()!.visor_nombre || 'Visor') : null" />

      <div class="vr-aviso vr-tono-warn" role="note"><mat-icon>science</mat-icon><span>{{ advertencia }}</span></div>

      @if (error(); as e) { <div class="vr-aviso vr-tono-danger" role="alert"><mat-icon>error</mat-icon>{{ e }}</div> }

      @if (s(); as s) {
        @if (!r()) {
          <section class="vr-panel vr-vacio">
            <mat-icon>{{ estado().icono }}</mat-icon>
            <strong>Esta sesión no tiene resultado ({{ estado().texto.toLowerCase() }}).</strong>
            @if (s.estado === 'EN_CURSO' || s.estado === 'ASIGNADA') {
              <a class="vr-btn vr-btn--primario" [routerLink]="['/dashboard/realidad-virtual/sesiones', s.id]"><mat-icon>live_tv</mat-icon>Ver en vivo</a>
            }
          </section>
        } @else {
          @let r = resultado()!;
          <section class="vr-panel rs-cab">
            <div class="rs-persona">
              <strong>{{ s.persona ? s.persona.nombres + ' ' + (s.persona.apellidos || '') : 'Sin persona vinculada' }}</strong>
              <small>{{ s.persona?.tipo_doc }} {{ s.persona?.numero_documento || '' }}{{ s.persona?.oficina ? ' · ' + s.persona?.oficina : '' }}{{ s.persona?.vacante ? ' · ' + s.persona?.vacante : '' }}</small>
              <small>{{ modo(s.modo) }}{{ s.area ? ' · ' + area(s.area) : '' }} · {{ duracion() }}{{ s.sickness ? ' · mareo: ' + s.sickness : '' }}</small>
            </div>

            @if (s.modo !== 'Cargo') {
              <div class="rs-nota">
                <div class="rs-anillo" [style.--p]="r.total"><span>{{ r.total | number: '1.0-1' }}</span><small>de 100</small></div>
              </div>
              <div class="rs-nivel">
                <span class="vr-chip rs-nivel-chip" [class]="'vr-chip rs-nivel-chip vr-tono-' + nivel().tono">{{ nivel().texto }}</span>
                <div class="rs-estrellas" [attr.aria-label]="r.estrellas + ' de 5 estrellas'">
                  @for (i of [1, 2, 3, 4, 5]; track i) { <mat-icon [class.rs-llena]="i <= r.estrellas">{{ i <= r.estrellas ? 'star' : 'star_border' }}</mat-icon> }
                </div>
                @if (r.aprobado) { <span class="vr-chip vr-tono-ok"><mat-icon>verified</mat-icon>Aprobado (certificable)</span> }
                @else if (s.modo === 'Train') { <span class="vr-chip vr-tono-neutro"><mat-icon>school</mat-icon>Práctica: no certifica</span> }
                @else { <span class="vr-chip vr-tono-neutro"><mat-icon>remove_done</mat-icon>No certificable</span> }
              </div>
            }
          </section>

          @if (r.error_critico) {
            <div class="vr-aviso vr-tono-danger rs-grande" role="alert"><mat-icon>dangerous</mat-icon>
              <span>Hubo un <strong>error crítico de seguridad</strong>. Por regla queda «No apto todavía» aunque el puntaje sea alto.</span></div>
          }
          @if (r.discrepancia) {
            <div class="vr-aviso vr-tono-warn" role="note"><mat-icon>compare_arrows</mat-icon>
              <span>El visor calculó <strong>{{ r.total_visor | number: '1.0-1' }}</strong> y el servidor <strong>{{ r.total | number: '1.0-1' }}</strong>.
                Vale la del servidor; la diferencia queda para revisión.</span></div>
          }
          @if (!s.persona && s.origen === 'VISOR') {
            <div class="vr-aviso vr-tono-info"><mat-icon>link_off</mat-icon>
              <span>Sesión hecha sin red: vincúlela a la persona desde el Historial para que pueda certificar.</span></div>
          }

          <div class="rs-grid">
            @if (s.modo !== 'Cargo') {
              <section class="vr-panel">
                <h2><mat-icon>insights</mat-icon>Por dimensión</h2>
                <ul class="rs-dims" role="list">
                  @for (d of dimensiones; track d.clave) {
                    @let v = r.dimensiones[d.clave];
                    <li>
                      <span>{{ d.texto }} <small class="vr-muted">({{ d.peso }} %)</small></span>
                      @if (v >= 0) {
                        <div class="vr-barra rs-barra"><i [style.width.%]="v * 100" [class.rs-baja]="v < 0.6"></i></div>
                        <strong>{{ v * 100 | number: '1.0-0' }}</strong>
                      } @else {
                        <div class="rs-sin">Sin datos (no cuenta)</div><strong>—</strong>
                      }
                    </li>
                  }
                </ul>
              </section>
            }

            @if (r.cargos.length) {
              <section class="vr-panel">
                <h2><mat-icon>leaderboard</mat-icon>Cargos sugeridos (de mejor a peor)</h2>
                <ol class="rs-ranking">
                  @for (c of ranking(); track c.cargo_id; let i = $index) {
                    <li [class.rs-primero]="i === 0">
                      <span class="rs-pos">{{ i + 1 }}</span>
                      <div>
                        <strong>{{ capital(c.cargo) }}</strong>
                        <small>{{ c.habilidades.join(' · ') }}</small>
                        <small class="vr-muted">Tiempo {{ c.nota_tiempo }}/5 · Calidad {{ c.nota_calidad }}/5 · {{ c.errores }} errores{{ c.fin_tiempo ? ' · se acabó el tiempo' : '' }}</small>
                      </div>
                      <span class="rs-nota-cargo">{{ c.nota | number: '1.1-1' }}</span>
                    </li>
                  }
                </ol>
              </section>
            }

            <section class="vr-panel rs-docs">
              <h2><mat-icon>description</mat-icon>Documentos</h2>
              <button type="button" class="vr-btn vr-btn--bloque" (click)="informe()" [disabled]="descargando() === 'informe'">
                <mat-icon>picture_as_pdf</mat-icon>{{ descargando() === 'informe' ? 'Descargando…' : 'Descargar informe PDF' }}</button>
              @if (r.cargos.length) {
                <button type="button" class="vr-btn vr-btn--bloque" (click)="informeCargos()" [disabled]="descargando() === 'cargos'">
                  <mat-icon>leaderboard</mat-icon>{{ descargando() === 'cargos' ? 'Descargando…' : 'Descargar informe de cargos PDF' }}</button>
              }
              @if (s.certificado; as c) {
                <div class="rs-cert" [class.rs-anulado]="!c.vigente">
                  <mat-icon>{{ c.vigente ? 'workspace_premium' : 'block' }}</mat-icon>
                  <div><strong>Certificado {{ c.codigo }}</strong>
                    <small>{{ c.vigente ? 'Vigente · emitido ' + fecha(c.emitido_en) : 'ANULADO · ' + (c.anulado_motivo || '') }}</small></div>
                </div>
                <button type="button" class="vr-btn vr-btn--ok vr-btn--bloque" (click)="certificado(c.id, c.codigo)" [disabled]="descargando() === 'cert'">
                  <mat-icon>download</mat-icon>{{ descargando() === 'cert' ? 'Descargando…' : 'Descargar certificado PDF' }}</button>
                @if (vr.esAdmin() && c.vigente) {
                  @if (!anulando()) {
                    <button type="button" class="vr-btn vr-btn--peligro vr-btn--bloque" (click)="anulando.set(true)"><mat-icon>block</mat-icon>Anular certificado</button>
                  } @else {
                    <div class="rs-anular" role="alertdialog" aria-label="Anular certificado">
                      <label class="vr-campo"><span>Motivo (queda en auditoría)</span>
                        <textarea class="vr-input" [(ngModel)]="motivo" maxlength="500" placeholder="Ej. la persona no era quien presentó la prueba"></textarea></label>
                      <div class="vr-fila">
                        <button type="button" class="vr-btn" (click)="anulando.set(false)"><mat-icon>arrow_back</mat-icon>Cancelar</button>
                        <button type="button" class="vr-btn vr-btn--peligro-fuerte" [disabled]="motivo.trim().length < 5" (click)="anular(c.id)"><mat-icon>block</mat-icon>Anular</button>
                      </div>
                    </div>
                  }
                }
              } @else {
                <p class="vr-muted">Sin certificado: {{ porQueNo() }}</p>
              }
              <small class="vr-muted">Reglas: {{ r.reglas_version || '—' }}</small>
            </section>
          </div>

          @if (r.modulos.length) {
            <app-tabla-estandar id="vr-resultado-actividades" titulo="Resultado por actividad" modulo="Realidad Virtual"
              [datos]="r.modulos" [columnas]="columnas" [filaId]="idModulo" [filasPorPagina]="0" [seleccionable]="false"
              [pegable]="false" [busqueda]="false" [filaClase]="claseFila" />
          }
        }
      } @else if (!error()) {
        <div class="vr-panel vr-vacio"><mat-icon>sync</mat-icon>Cargando…</div>
      }
    </div>
  `,
  styleUrls: ['../../vr-comun.css'],
  styles: [`
    .rs-cab { display: flex; flex-wrap: wrap; align-items: center; gap: 20px; }
    .rs-persona { display: flex; flex-direction: column; gap: 3px; flex: 1 1 260px; min-width: 0; }
    .rs-persona strong { font-size: 1.35rem; }
    .rs-persona small { color: var(--text-2); font-weight: 600; }
    .rs-anillo { width: 132px; height: 132px; border-radius: 50%; display: grid; place-items: center; align-content: center;
      background: radial-gradient(closest-side, var(--surface) 78%, transparent 79% 100%), conic-gradient(var(--primary) calc(var(--p) * 1%), var(--surface-4) 0); }
    .rs-anillo span { font: 800 2.4rem var(--font-sans); color: var(--navy-ink); line-height: 1; }
    .rs-anillo small { color: var(--muted); font-weight: 700; }
    .rs-nivel { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
    .rs-nivel-chip { font-size: 1.15rem !important; padding: 8px 16px !important; }
    .rs-estrellas mat-icon { font-size: 34px; width: 34px; height: 34px; color: var(--slate-300); }
    .rs-estrellas mat-icon.rs-llena { color: #F5B301; }
    .rs-grande { font-size: 1.05rem; }
    .rs-grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr)); }
    .rs-dims { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
    .rs-dims li { display: grid; grid-template-columns: minmax(110px, 30%) 1fr 42px; gap: 10px; align-items: center; font-weight: 700; }
    .rs-dims strong { text-align: right; font-size: 1.1rem; }
    .rs-barra { height: 16px; }
    .rs-barra i.rs-baja { background: var(--warning); }
    .rs-sin { color: var(--muted); font-size: .85rem; font-style: italic; }
    .rs-ranking { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .rs-ranking li { display: flex; align-items: center; gap: 12px; padding: 10px; border-radius: var(--r-md); background: var(--surface-2); border: 1px solid var(--border); }
    .rs-ranking li.rs-primero { border: 2px solid var(--ok-border); background: var(--ok-bg); }
    .rs-ranking div { display: flex; flex-direction: column; flex: 1; min-width: 0; }
    .rs-ranking small { font-weight: 600; color: var(--text-2); }
    .rs-pos { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; background: var(--navy); color: #fff; font-weight: 800; flex: none; }
    .rs-nota-cargo { font: 800 1.5rem var(--font-sans); color: var(--navy-ink); }
    .rs-docs { display: flex; flex-direction: column; gap: 10px; }
    .rs-cert { display: flex; gap: 10px; align-items: center; padding: 12px; border-radius: var(--r-md); background: var(--ok-bg); color: var(--ok-fg); border: 1px solid var(--ok-border); }
    .rs-cert.rs-anulado { background: var(--danger-bg); color: var(--danger-fg); border-color: var(--danger-border); }
    .rs-cert div { display: flex; flex-direction: column; }
    .rs-anular { display: flex; flex-direction: column; gap: 10px; padding: 12px; border-radius: var(--r-md); border: 2px solid var(--danger-border); }
  `],
})
export class VrResultado implements OnInit, OnDestroy {
  readonly vr = inject(VrService);
  private route = inject(ActivatedRoute);
  private snack = inject(MatSnackBar);

  readonly id = this.route.snapshot.paramMap.get('id')!;
  readonly s = signal<SesionVr | null>(null);
  readonly r = computed(() => this.s()?.resultado ?? null);
  readonly resultado = this.r;
  readonly error = signal<string | null>(null);
  readonly descargando = signal<'informe' | 'cert' | 'cargos' | null>(null);
  readonly anulando = signal(false);
  motivo = '';

  readonly advertencia = ADVERTENCIA_PROVISIONAL;
  readonly dimensiones = DIMENSIONES;
  readonly modo = textoModo; readonly area = textoArea;
  readonly estado = computed(() => ESTADOS_SESION[this.s()?.estado ?? 'ASIGNADA']);
  readonly nivel = computed(() => NIVELES[this.r()?.nivel ?? 'NoAptoTodavia']);
  readonly ranking = computed(() => [...(this.r()?.cargos ?? [])].sort((a, b) => b.nota - a.nota));
  readonly duracion = computed(() => this.r()?.duracion_s ? `${Math.round(this.r()!.duracion_s! / 60)} min` : 'duración —');

  readonly idModulo = (m: ResultadoModulo) => m.activity_id;
  readonly claseFila = (m: ResultadoModulo) => m.critical ? 'te-fila--peligro' : m.skipped_by_command ? 'te-fila--atenuada' : '';
  readonly columnas: ColumnaTabla<ResultadoModulo>[] = [
    { id: 'actividad', header: 'Actividad', valor: m => m.nombre || nombreActividad(m.activity_id), tarjeta: 'titulo', minAncho: '180px' },
    { id: 'aciertos', header: 'Aciertos', align: 'center', valor: m => m.total ? m.correct / m.total : 0,
      formato: m => `${m.correct} / ${m.total}`, copiaTexto: m => `${m.correct}/${m.total}`, tarjeta: 'subtitulo' },
    { id: 'errores', header: 'Errores', align: 'center', valor: m => m.errors },
    { id: 'caidas', header: 'Caídas', align: 'center', valor: m => m.drops, prioridad: 2 },
    { id: 'reagarres', header: 'Re-agarres', align: 'center', valor: m => m.regrabs, prioridad: 2 },
    { id: 'tiempo', header: 'Tiempo / máx.', align: 'center', valor: m => m.seconds, formato: m => `${reloj(m.seconds)} / ${reloj(m.max_seconds)}` },
    { id: 'no_hechos', header: 'Sin alcanzar', align: 'center', valor: m => m.not_attempted, prioridad: 3 },
    { id: 'estado', header: 'Nota', align: 'center', tarjeta: 'badge',
      valor: m => m.critical ? 'Error crítico' : m.skipped_by_command ? 'Saltada' : m.timed_out ? 'Se acabó el tiempo' : 'Normal',
      badge: m => m.critical ? { texto: 'Error crítico', tono: 'danger', icono: 'dangerous' }
        : m.skipped_by_command ? { texto: 'Saltada', tono: 'warn' }
        : m.timed_out ? { texto: 'Tiempo agotado', tono: 'warn', icono: 'timer_off' } : { texto: 'Normal', tono: 'ok' } },
  ];

  ngOnDestroy(): void { this.vr.soltar(); }

  ngOnInit(): void {
    this.vr.usar();
    this.vr.api.sesion(this.id).subscribe({
      next: s => this.s.set(s),
      error: e => this.error.set(mensajeError(e, 'No se pudo cargar el resultado.')),
    });
  }

  porQueNo(): string {
    const s = this.s(), r = this.r();
    if (!s || !r) return '';
    if (s.modo === 'Train') return 'en práctica no se certifica.';
    if (s.modo === 'Cargo') return 'el modo Cargo no certifica.';
    if (r.error_critico) return 'hubo un error crítico.';
    if (r.nivel === 'NoAptoTodavia') return 'el nivel es «No apto todavía».';
    if (!s.persona?.numero_documento) return 'la sesión no está vinculada a un documento.';
    return 'no cumple las condiciones del §7.';
  }

  informe(): void {
    this.descargando.set('informe');
    this.vr.api.informePdf(this.id).subscribe({
      next: b => { this.descargando.set(null); guardarArchivo(b, `informe-vr-${this.s()?.persona?.numero_documento || this.id.slice(0, 8)}.pdf`); },
      error: e => { this.descargando.set(null); this.snack.open(mensajeError(e, 'No se pudo descargar el informe.'), 'OK', { duration: 5000 }); },
    });
  }

  informeCargos(): void {
    this.descargando.set('cargos');
    this.vr.api.informeCargosPdf(this.id).subscribe({
      next: b => { this.descargando.set(null); guardarArchivo(b, `cargos-vr-${this.s()?.persona?.numero_documento || this.id.slice(0, 8)}.pdf`); },
      error: e => { this.descargando.set(null); this.snack.open(mensajeError(e, 'No se pudo descargar el informe de cargos.'), 'OK', { duration: 5000 }); },
    });
  }

  certificado(id: number, codigo: string): void {
    this.descargando.set('cert');
    this.vr.api.certificadoPdf(id).subscribe({
      next: b => { this.descargando.set(null); guardarArchivo(b, `certificado-${codigo}.pdf`); },
      error: e => { this.descargando.set(null); this.snack.open(mensajeError(e, 'No se pudo descargar el certificado.'), 'OK', { duration: 5000 }); },
    });
  }

  anular(id: number): void {
    const motivo = this.motivo.trim();
    this.vr.api.anularCertificado(id, motivo).subscribe({
      next: () => {
        this.anulando.set(false);
        this.s.update(s => s && s.certificado ? { ...s, certificado: { ...s.certificado, vigente: false, anulado_motivo: motivo } } : s);
        this.snack.open('Certificado anulado.', 'OK', { duration: 4000 });
      },
      error: e => this.snack.open(mensajeError(e, 'No se pudo anular.'), 'OK', { duration: 5000 }),
    });
  }

  capital(t: string): string { return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; }
  fecha(t: string | null): string {
    return t ? new Date(t).toLocaleString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
  }
}
