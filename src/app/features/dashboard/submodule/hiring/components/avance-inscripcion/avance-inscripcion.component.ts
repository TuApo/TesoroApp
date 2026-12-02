import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { catchError, of, timeout } from 'rxjs';
import Swal from 'sweetalert2';

import { EstadoCandidatosService } from '../../service/estado-candidatos/estado-candidatos.service';
import { PipelineNavService } from '../../service/pipeline-nav/pipeline-nav.service';
import { FilaInscrito, filtrosIniciales, htmlFaltantes, resumenSecciones, tramoCompletitud } from '../../service/estado-candidatos/estado-candidatos.util';

/**
 * Avance del formulario de inscripción en la cabecera del proceso (03-nov-2026): la misma
 * barra y los mismos colores por tramo que la pestaña Inscritos de Estado de candidatos.
 * Pide la fila de la persona a ese mismo reporte (cédula exacta con ficha=true: cualquier
 * fecha de inscripción y cualquier sede), así el número es exactamente el de allá. Si la
 * persona no tiene ficha (p. ej. solo vino de Excel) o el reporte no responde, no pinta nada. Al hacer clic abre la
 * lista de preguntas sin responder, igual que «Le falta» en Inscritos.
 *
 * 11-nov-2026: el % es sobre TODAS las preguntas que el formulario le muestra a la persona (cada hijo
 * declarado, cada referencia, papá, mamá…), no sobre una lista corta de obligatorias.
 */
@Component({
  selector: 'app-avance-inscripcion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  template: `
    @if (fila(); as f) {
      <button type="button" class="ai-pill" [style.--ai-color]="tramo().color" [class.ai-completo]="!f.faltantes.length"
              [matTooltip]="detalle()" matTooltipClass="tooltip-faltantes" (click)="verFaltantes(f)">
        <mat-icon>donut_large</mat-icon>
        <span class="ai-txt">Formulario</span>
        <span class="ai-trk"><i [style.width.%]="f.completitud"></i></span>
        <b>{{ f.completitud }} %</b>
      </button>
    }
  `,
  styles: [`
    :host { display: contents; }
    .ai-pill { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px; cursor: pointer;
      font: inherit; font-size: 0.78rem; min-height: 0; font-weight: 600; line-height: 1.4; white-space: nowrap;
      background: var(--surface, #fff); color: var(--text, #1f2937);
      border: 1px solid color-mix(in srgb, var(--ai-color) 45%, transparent); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08); }
    .ai-pill:hover, .ai-pill:focus-visible { box-shadow: 0 4px 10px rgba(0, 0, 0, 0.18); }
    .ai-pill.ai-completo { cursor: default; }
    .ai-pill mat-icon { font-size: 14px; width: 14px; height: 14px; color: var(--ai-color); }
    .ai-trk { width: 72px; height: 10px; border-radius: 3px; overflow: hidden; background: var(--surface-2, #eef2f6); }
    .ai-trk i { display: block; height: 100%; border-radius: 3px; background: var(--ai-color); }
    .ai-pill b { min-width: 3.2em; text-align: right; font-variant-numeric: tabular-nums; color: var(--ai-color); }
  `],
})
export class AvanceInscripcionComponent {
  readonly documento = input<string | null>(null);
  private readonly api = inject(EstadoCandidatosService);
  /** Solo existe dentro del pipeline: ahí el paso Entrevista se mide con este mismo número. */
  private readonly nav = inject(PipelineNavService, { optional: true });
  readonly fila = signal<FilaInscrito | null>(null);
  private doc = '';

  readonly tramo = computed(() => tramoCompletitud(this.fila()?.tramo));

  /** Mismo tooltip que la celda de Inscritos, más lo que le falta. */
  readonly detalle = computed(() => {
    const f = this.fila();
    if (!f) return '';
    const n = f.faltantes?.length ?? 0;
    const falta = !n ? '' : `\nLe falta: ${f.faltantes.slice(0, 3).join(', ')}${n > 3 ? ` y ${n - 3} más` : ''}`;
    const clic = n ? '\nClic para ver todo lo que le falta' : '';
    return `Formulario de inscripción: ${resumenSecciones(f)}${falta}${clic}`;
  });

  constructor() {
    effect(() => {
      const doc = (this.documento() || '').replace(/\./g, '').trim();
      untracked(() => this.cargar(doc));
    });
    // Tras guardar la entrevista (17-nov-2026): se vuelve a pedir sin borrar la barra, para que el
    // chip y el paso Entrevista suban con lo que se acaba de guardar.
    let recargas = this.nav?.recargaInscripcion() ?? 0;
    effect(() => {
      const n = this.nav?.recargaInscripcion() ?? 0;
      if (n === recargas) return;
      recargas = n;
      untracked(() => this.cargar(this.doc, true));
    });
    // El paso Entrevista del rail usa el MISMO «Formulario %» que esta barra y que el módulo Aspirante.
    effect(() => {
      const f = this.fila();
      untracked(() => this.nav?.formularioInscripcion.set(
        f && f.campos_aplican > 0 ? { hechos: f.campos_llenos, total: f.campos_aplican } : null));
    });
  }

  /** El mismo diálogo que «Le falta» en Inscritos (estilos ec-sw-* en styles.css). */
  verFaltantes(f: FilaInscrito): void {
    if (!f.faltantes?.length) return;
    const doc = f.cedula ? (f.tipo_documento ? `${f.tipo_documento} ${f.cedula}` : f.cedula) : '—';
    Swal.fire({
      title: 'Preguntas sin responder',
      html: htmlFaltantes(f, doc),
      customClass: { popup: 'ec-sw-faltantes' },
      confirmButtonText: 'Cerrar',
      width: 640,
    });
  }

  private cargar(doc: string, recarga = false): void {
    if (!recarga) this.fila.set(null);
    this.doc = doc;
    if (!/^[A-Za-z]?\d{4,}$/.test(doc)) return;
    // ficha=true (05-nov-2026): ms-hr trae la ficha de esa cédula sin importar la fecha de
    // inscripción ni la sede; con el rango por defecto no salía a quien se inscribió hace >12 meses.
    const f = { ...filtrosIniciales(), q: doc };
    this.api.inscritos(f, { page: 0, size: 25, ficha: true }).pipe(timeout(20000), catchError(() => of(null))).subscribe((l) => {
      if (this.doc !== doc) return;
      // Una recarga que falla deja el número que había: mejor el de hace un momento que nada.
      if (recarga && !l) return;
      // La búsqueda del servidor es por "contiene": se queda solo la cédula exacta.
      this.fila.set(l?.filas?.find((r) => (r.cedula || '').replace(/\./g, '').trim() === doc) ?? null);
    });
  }
}

