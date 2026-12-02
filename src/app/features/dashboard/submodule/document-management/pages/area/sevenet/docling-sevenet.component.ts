import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { EstadoDocling, SimulacionDocling } from './sevenet.modelos';
import { SevenetService, mensajeError } from './sevenet.service';

const ETIQUETAS: Record<string, string> = {
  documentos: 'Documentos a procesar', paginas: 'Páginas', documentos_sin_conteo_de_paginas: 'Documentos sin conteo de páginas',
  paginas_por_defecto: 'Páginas supuestas por documento', gigabytes: 'Gigabytes a leer', segundos_por_pagina: 'Segundos por página',
  horas_gpu: 'Horas de GPU', dias_gpu_24x7: 'Días de GPU (24×7)', encolado: '¿Se encoló algo?', nota: 'Nota',
  horas_estimadas: 'Horas estimadas', gpu: 'GPU', notas: 'Notas',
};
/** Claves que no se pintan como fila: van aparte (por_tipo) o repiten otra (bytes, habilitado). */
const OCULTAS = new Set(['por_tipo', 'bytes', 'habilitado', 'filtros']);
const ESTADOS_COLA: Record<string, string> = {
  PENDIENTE_EJECUCION: 'Pendiente de ejecución', EN_COLA: 'En cola', PROCESADO: 'Procesado', ERROR: 'Con error', OMITIDO: 'Omitido',
};

/** Pasa la respuesta libre del simulador a filas legibles (números con miles, objetos anidados en una línea). */
export function filasSimulacion(s: SimulacionDocling | null): { clave: string; valor: string }[] {
  if (!s) return [];
  return Object.entries(s).filter(([k, v]) => !OCULTAS.has(k) && v !== null && v !== undefined && v !== ''
    && !(Array.isArray(v) && v.some(x => x && typeof x === 'object'))).map(([k, v]) => ({
    clave: ETIQUETAS[k] ?? (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, ' '),
    valor: typeof v === 'number' ? v.toLocaleString('es-CO', { maximumFractionDigits: 1 })
      : typeof v === 'boolean' ? (v ? 'Sí' : 'No')
        : Array.isArray(v) ? v.join(' · ')
          : typeof v === 'object' ? Object.entries(v as Record<string, unknown>).map(([a, b]) => `${a}: ${b}`).join(' · ')
            : String(v),
  }));
}

/** Docling sobre Sevenet: EN PAUSA. Sevenet ya trae tipos; aquí solo se ve la cola y se simula el costo. No hay botón de ejecutar. */
@Component({
  selector: 'app-docling-sevenet',
  standalone: true,
  imports: [MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article class="dl">
      <header class="dl__cab">
        <mat-icon class="dl__ico" aria-hidden="true">pause_circle</mat-icon>
        <div>
          <h3>Docling · lectura de contenido</h3>
          <p class="dl__estado">En pausa — pendiente de ejecución</p>
        </div>
      </header>
      <p class="dl__texto">Sevenet ya trae el tipo documental de cada archivo, así que leer el contenido con Docling queda en pausa.
        La cola está armada y apagada: nada se procesa ni ocupa la GPU. «Simular» solo estima cuánto costaría.</p>
      @if (error(); as e) { <p class="dl__error" role="alert">{{ e }}</p> }
      @if (estado(); as s) {
        <dl class="dl__datos">
          <div><dt>Interruptor</dt><dd>{{ s.habilitado ? 'Encendido' : 'Apagado' }}</dd></div>
          <div><dt>Documentos en espera</dt><dd>{{ s.pendientes.toLocaleString('es-CO') }}</dd></div>
          @if (s.documentos_sevenet != null) { <div><dt>Documentos en Sevenet</dt><dd>{{ s.documentos_sevenet.toLocaleString('es-CO') }}</dd></div> }
          @for (e of porEstado(); track e.clave) { <div><dt>{{ e.clave }}</dt><dd>{{ e.valor }}</dd></div> }
        </dl>
      }
      <div class="dl__acciones">
        <button mat-stroked-button type="button" [disabled]="simulando()" (click)="simular()">
          <mat-icon>calculate</mat-icon>{{ simulando() ? 'Simulando…' : 'Simular' }}</button>
      </div>
      @if (simulacion().length) {
        <section class="dl__sim" aria-label="Estimación">
          <h4>Estimación (no se ejecutó nada)</h4>
          <dl class="dl__datos">
            @for (f of simulacion(); track f.clave) { <div><dt>{{ f.clave }}</dt><dd>{{ f.valor }}</dd></div> }
          </dl>
          @if (porTipo().length) {
            <h4 class="dl__sub">Por tipo documental</h4>
            <ul class="dl__tipos">
              @for (t of porTipo(); track t.tipo) { <li><span>{{ t.tipo }}</span><strong>{{ t.documentos }}</strong></li> }
            </ul>
          }
        </section>
      }
    </article>`,
  styles: [`
    :host { display: block; max-width: 760px; }
    .dl { display: flex; flex-direction: column; gap: 12px; padding: 18px; border: 1px solid var(--border); border-radius: var(--r-lg, 18px);
      background: var(--surface); color: var(--text); }
    .dl__cab { display: flex; gap: 12px; align-items: center; }
    .dl__ico { width: 36px; height: 36px; font-size: 36px; color: var(--warn-fg); }
    h3 { margin: 0; font-size: 16px; font-weight: 800; }
    h4 { margin: 0 0 6px; font-size: 13px; font-weight: 800; color: var(--text-2); }
    .dl__estado { margin: 2px 0 0; display: inline-block; padding: 2px 10px; border-radius: 999px; font-size: 12.5px; font-weight: 800;
      background: var(--warn-bg); color: var(--warn-fg); border: 1px solid var(--warn-border); }
    .dl__texto { margin: 0; color: var(--text-2); font-size: 13.5px; line-height: 1.45; }
    .dl__datos { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(170px, 100%), 1fr)); gap: 8px 14px; margin: 0; }
    dt { font-size: 11.5px; color: var(--muted); }
    dd { margin: 0; font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
    .dl__sim { padding: 12px; border-radius: 10px; background: var(--surface-2); border: 1px dashed var(--border-strong); }
    .dl__error { margin: 0; color: var(--danger-fg); }
    .dl__sub { margin-top: 10px; }
    .dl__tipos { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(220px, 100%), 1fr)); gap: 4px 16px; }
    .dl__tipos li { display: flex; justify-content: space-between; gap: 8px; font-size: 12.5px; padding: 2px 0; border-bottom: 1px dashed var(--border); }
    .dl__tipos strong { font-variant-numeric: tabular-nums; }
  `],
})
export class DoclingSevenetComponent implements OnInit {
  private readonly api = inject(SevenetService);

  readonly estado = signal<EstadoDocling | null>(null);
  readonly error = signal<string | null>(null);
  readonly simulando = signal(false);
  private readonly resultado = signal<SimulacionDocling | null>(null);
  readonly simulacion = computed(() => filasSimulacion(this.resultado()));
  readonly porTipo = computed(() => {
    const l = this.resultado()?.['por_tipo'];
    return Array.isArray(l) ? l.slice(0, 40).map((t: Record<string, unknown>) => ({
      tipo: String(t['tipo_sevenet'] ?? '(sin tipo)'), documentos: Number(t['documentos'] ?? 0).toLocaleString('es-CO') })) : [];
  });
  readonly porEstado = computed(() => Object.entries(this.estado()?.por_estado ?? {})
    .map(([k, n]) => ({ clave: ESTADOS_COLA[k] ?? k, valor: Number(n).toLocaleString('es-CO') })));

  ngOnInit(): void {
    this.api.docling().subscribe({
      next: s => this.estado.set(s),
      error: e => this.error.set(mensajeError(e, 'No se pudo leer el estado de la cola de Docling.')),
    });
  }

  simular(): void {
    this.simulando.set(true);
    this.error.set(null);
    this.api.simularDocling().subscribe({
      next: r => { this.resultado.set(r); this.simulando.set(false); },
      error: e => { this.error.set(mensajeError(e, 'No se pudo simular.')); this.simulando.set(false); },
    });
  }
}
