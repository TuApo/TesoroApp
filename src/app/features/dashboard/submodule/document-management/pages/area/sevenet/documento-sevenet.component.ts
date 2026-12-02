import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { Subscription } from 'rxjs';

import { DocumentoSevenetDetalle, Etiqueta } from './sevenet.modelos';
import { SevenetService, mensajeError } from './sevenet.service';
import { OrigenChipComponent } from './origen-chip.component';
import { VisorSevenetComponent } from './visor-sevenet.component';
import { numero, textoFase } from './sevenet.util';

/** Etiquetas de un toque: lo que más se marca al revisar un archivo heredado. */
const RAPIDAS = ['revisado', 'ilegible', 'incompleto', 'duplicado', 'mal clasificado', 'otra persona'];

const QUIEN: Record<Etiqueta['origen'], string> = { SEVENET: 'Sevenet', TUAPO: 'TuApo', IA: 'IA', USUARIO: 'Usuario' };
const ESTADO_PAQUETE: Record<string, string> = { PENDIENTE: 'pendiente', EN_REVISION: 'en revisión', REVISADO: 'revisado', OBSERVADO: 'observado' };
const ESTADO_MAPEO: Record<string, string> = {
  PROPUESTO: 'propuesto', APROBADO: 'aprobado', RECHAZADO: 'rechazado', SIN_EQUIVALENTE: 'sin equivalente',
};

/** Un documento de Sevenet: metadatos e índices calculados en TuApo, etiquetas y el PDF en vivo al lado. */
@Component({
  selector: 'app-documento-sevenet',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, OrigenChipComponent, VisorSevenetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article class="ds" [class.ds--solo-visor]="soloVisor()">
      <div class="ds__datos">
        @if (error(); as e) { <p class="ds__error" role="alert">{{ e }}</p> }
        @if (d(); as det) {
          @let doc = det;
          <header class="ds__cab">
            <div class="ds__chips">
              <app-origen-chip [origen]="doc.procedencia === 'TUAPO' ? 'TUAPO' : 'SEVENET'" />
              @if (doc.fase) { <span class="ds__fase">{{ fase(doc.fase) }}</span> }
              @if (doc.dependencia) { <span class="ds__fase" [attr.title]="doc.dependencia_nombre">{{ doc.dependencia }}</span> }
              @for (pq of det.paquetes; track pq.id) {
                <span class="ds__fase ds__paquete" [attr.title]="'Paquete de auditoría ' + pq.clave">Paquete {{ estadoPaquete(pq.estado) }}@if (pq.estado_revision && pq.estado_revision !== 'PENDIENTE') { · {{ pq.estado_revision === 'OK' ? 'OK' : 'observado' }}}</span>
              }
            </div>
            <h2>{{ doc.nombre }}</h2>
            @if (doc.ruta_arbol) { <p class="ds__ruta">{{ doc.ruta_arbol }}</p> }
          </header>

          <dl class="ds__meta">
            <div><dt>Cédula</dt><dd>{{ doc.cedula || '—' }}</dd></div>
            <div><dt>Persona</dt><dd>{{ doc.persona_nombre || det.persona?.nombre_sevenet || '—' }}</dd></div>
            <div><dt>Tipo en Sevenet</dt><dd>{{ doc.tipo_sevenet || '—' }}</dd></div>
            <div><dt>Tipo en TuApo</dt>
              <dd>
                @if (mapeo(); as m) {
                  {{ m.tuapo_type_nombre || m.tuapo_type_codigo }}
                  <small>({{ estadoMapeo(m.estado) }}@if (m.confianza != null) {, {{ pct(m.confianza) }}})</small>
                } @else if (doc.tipo_tuapo_nombre || doc.tipo_tuapo) {
                  {{ doc.tipo_tuapo_nombre || doc.tipo_tuapo }}@if (doc.mapeo_estado) { <small>({{ estadoMapeo(doc.mapeo_estado) }})</small> }
                } @else { <span class="ds__tenue">Sin equivalente aún</span> }
              </dd></div>
            <div><dt>Fecha del documento</dt><dd>{{ doc.fecha_documento || '—' }}</dd></div>
            <div><dt>Grabado en Sevenet</dt><dd>{{ doc.fgraba || '—' }}</dd></div>
            <div><dt>Folios</dt><dd>{{ num(doc.folios) }}</dd></div>
            @if (doc.empresa) { <div><dt>Empresa</dt><dd>{{ doc.empresa }}</dd></div> }
            @if (det.finca) { <div><dt>Finca</dt><dd>{{ det.finca }}</dd></div> }
            @if (det.estado_trabajador) { <div><dt>Estado del trabajador</dt><dd>{{ det.estado_trabajador }}</dd></div> }
            @if (det.contrato) { <div><dt>Contrato</dt><dd>{{ det.contrato }}</dd></div> }
            @if (det.persona?.en_tuapo != null) {
              <div><dt>En TuApo</dt><dd>{{ det.persona!.en_tuapo ? (det.persona!.tuapo_nombre || 'Sí') : 'No' }}
                @if (det.persona!.coincidencia === 'NOMBRE_DIFERENTE') { <small>(nombre distinto)</small> }</dd></div>
            }
            <div><dt>Id en Sevenet</dt><dd>{{ doc.id }}</dd></div>
          </dl>

          @if (det.indices.length) {
            <h3>Índices de Sevenet</h3>
            <dl class="ds__indices">
              @for (i of det.indices; track i.id_indice) {
                <div><dt>{{ i.nombre }}</dt><dd [attr.title]="i.valor_original && i.valor_original !== i.valor ? 'En Sevenet: ' + i.valor_original : null">{{ i.valor || '—' }}</dd></div>
              }
            </dl>
          }

          <h3>Etiquetas</h3>
          <ul class="ds__etiquetas" aria-label="Etiquetas del documento">
            @for (e of etiquetas(); track e.etiqueta) {
              <li [attr.data-origen]="e.origen" [attr.title]="'Puesta por ' + quien(e) + (e.creado_por ? ' · ' + e.creado_por : '')">{{ e.etiqueta }}</li>
            } @empty { <li class="ds__tenue">Sin etiquetas.</li> }
          </ul>
          <div class="ds__rapidas" role="group" aria-label="Etiquetado rápido">
            @for (r of rapidas; track r) {
              <button mat-stroked-button type="button" [disabled]="guardando() || tiene(r)" (click)="etiquetar(r)">{{ r }}</button>
            }
          </div>
          <form class="ds__nueva" (ngSubmit)="etiquetar(nueva)">
            <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Otra etiqueta</mat-label>
              <input matInput name="nueva" maxlength="80" [(ngModel)]="nueva" /></mat-form-field>
            <button mat-flat-button type="submit" [disabled]="guardando() || !nueva.trim()"><mat-icon>sell</mat-icon>Etiquetar</button>
          </form>
          @if (errorEtiqueta(); as e) { <p class="ds__error" role="alert">{{ e }}</p> }
          @if (det.docling; as dl) { <p class="ds__tenue">Docling: {{ dl.estado === 'PENDIENTE_EJECUCION' ? 'en pausa, pendiente de ejecución' : dl.estado.toLowerCase() }}</p> }
        } @else if (!error()) { <p class="ds__tenue">Cargando metadatos…</p> }
      </div>
      <app-visor-sevenet class="ds__visor" [idArchivo]="idArchivo()" [nombre]="d()?.nombre ?? null" />
    </article>`,
  styles: [`
    :host { display: block; min-width: 0; }
    .ds { display: grid; grid-template-columns: minmax(0, 340px) minmax(0, 1fr); gap: 16px; align-items: start; }
    .ds--solo-visor { grid-template-columns: minmax(0, 1fr); }
    .ds--solo-visor .ds__datos { display: none; }
    .ds__datos { display: flex; flex-direction: column; gap: 10px; min-width: 0; color: var(--text); }
    .ds__visor { height: min(78vh, 900px); position: sticky; top: 8px; }
    .ds__cab h2 { margin: 6px 0 0; font-size: 16px; font-weight: 800; overflow-wrap: anywhere; }
    .ds__chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .ds__paquete { background: var(--info-bg); color: var(--info-fg); }
    .ds__fase { font-size: 12px; font-weight: 700; padding: 2px 8px; border-radius: 999px; background: var(--surface-3); color: var(--text-2); }
    .ds__ruta { margin: 2px 0 0; font-size: 12px; color: var(--muted); overflow-wrap: anywhere; }
    h3 { margin: 6px 0 0; font-size: 13px; font-weight: 800; color: var(--text-2); }
    .ds__meta, .ds__indices { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(140px, 100%), 1fr)); gap: 8px 12px; margin: 0; }
    .ds__meta dt, .ds__indices dt { font-size: 11.5px; color: var(--muted); }
    .ds__meta dd, .ds__indices dd { margin: 0; font-size: 13.5px; font-weight: 600; overflow-wrap: anywhere; }
    .ds__meta small { font-weight: 500; color: var(--muted); }
    .ds__tenue { color: var(--muted); font-size: 13px; font-weight: 500; }
    .ds__etiquetas { display: flex; flex-wrap: wrap; gap: 6px; list-style: none; margin: 0; padding: 0; }
    .ds__etiquetas li { font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 6px; background: var(--surface-3); color: var(--text-2);
      border: 1px solid var(--border); }
    .ds__etiquetas li[data-origen='SEVENET'] { background: var(--violet-bg); color: var(--violet-fg); border-color: var(--violet-border); }
    .ds__etiquetas li[data-origen='USUARIO'], .ds__etiquetas li[data-origen='TUAPO'] { background: var(--info-bg); color: var(--info-fg); border-color: var(--info-border); }
    .ds__etiquetas li.ds__tenue { background: none; border: 0; padding: 0; }
    .ds__rapidas { display: flex; flex-wrap: wrap; gap: 6px; }
    .ds__rapidas button { min-height: 32px !important; height: 32px; padding: 0 10px; font-size: 12.5px; }
    .ds__nueva { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .ds__nueva mat-form-field { flex: 1 1 160px; min-width: 0; }
    .ds__error { margin: 0; color: var(--danger-fg); font-size: 13px; }
    @media (max-width: 900px) {
      .ds { grid-template-columns: minmax(0, 1fr); }
      .ds__visor { position: static; height: 75vh; }
    }
  `],
})
export class DocumentoSevenetComponent {
  private readonly api = inject(SevenetService);

  readonly idArchivo = input<number | null>(null);
  /** En la revisión de paquetes los datos van en la lista: solo el PDF. */
  readonly soloVisor = input(false);

  readonly rapidas = RAPIDAS;
  readonly d = signal<DocumentoSevenetDetalle | null>(null);
  readonly etiquetas = signal<Etiqueta[]>([]);
  /** Candidato de mapeo que manda: el aprobado, si hay; si no, el primero que propuso la sesión de mapeo. */
  readonly mapeo = computed(() => this.d()?.mapeo ?? null);
  readonly error = signal<string | null>(null);
  readonly errorEtiqueta = signal<string | null>(null);
  readonly guardando = signal(false);
  nueva = '';
  private peticion?: Subscription;

  constructor() {
    effect(() => {
      const id = this.idArchivo();
      const solo = this.soloVisor();
      untracked(() => this.cargar(id, solo));
    });
    inject(DestroyRef).onDestroy(() => this.peticion?.unsubscribe());
  }

  fase = textoFase;
  num = numero;
  pct(c: number): string { return `${Math.round(c * 100)} %`; }
  estadoMapeo(e: string): string { return ESTADO_MAPEO[e] ?? e.toLowerCase(); }
  estadoPaquete(e: string): string { return ESTADO_PAQUETE[e] ?? e.toLowerCase(); }
  quien(e: Etiqueta): string { return QUIEN[e.origen] ?? e.origen; }
  tiene(t: string): boolean { return this.etiquetas().some(e => e.etiqueta.toLowerCase() === t.toLowerCase()); }

  etiquetar(texto: string): void {
    const id = this.idArchivo();
    const t = texto.trim();
    if (id == null || !t || this.tiene(t)) return;
    this.guardando.set(true);
    this.errorEtiqueta.set(null);
    this.api.etiquetar(id, t).subscribe({
      next: e => {
        this.etiquetas.update(v => [...v, { ...e, etiqueta: e?.etiqueta ?? t, origen: e?.origen ?? 'USUARIO' }]);
        this.nueva = '';
        this.guardando.set(false);
      },
      error: e => { this.errorEtiqueta.set(mensajeError(e, 'No se pudo guardar la etiqueta.')); this.guardando.set(false); },
    });
  }

  private cargar(id: number | null, soloVisor: boolean): void {
    this.peticion?.unsubscribe();
    this.d.set(null);
    this.etiquetas.set([]);
    this.error.set(null);
    this.errorEtiqueta.set(null);
    if (id == null || soloVisor) return;
    this.peticion = this.api.documento(id).subscribe({
      next: det => { this.d.set(det); this.etiquetas.set(det.etiquetas); },
      error: e => this.error.set(mensajeError(e, 'No se pudieron traer los metadatos del documento.')),
    });
  }
}
