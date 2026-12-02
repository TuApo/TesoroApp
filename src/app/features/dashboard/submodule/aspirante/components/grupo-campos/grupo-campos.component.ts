import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

import { AdjuntosFicha } from '../../models/ficha.model';
import { SubseccionAspirante } from '../../models/seccion.model';
import { textoFaltan } from '../../utils/avance';
import { FormularioSeccion } from '../../utils/formulario-seccion';
import { idSubseccionDom } from '../../utils/ids-dom';
import { CampoFichaComponent } from '../campo-ficha/campo-ficha.component';
import { EstadoAdjuntoComponent } from '../estado-adjunto/estado-adjunto.component';

/**
 * Pinta UNA subsección: título, descripción y la rejilla de sus campos. Si es repetible
 * (hijos), pinta un bloque por ítem con «Quitar» / «Agregar» (o la cantidad que fije
 * `cantidadDesde`) y el chip del adjunto del ítem. Si la subsección no es visible, no pinta nada.
 *
 *   <app-aspirante-grupo-campos [formulario]="f" [subseccion]="sub" [adjuntos]="store.adjuntos()" />
 *
 * Lo que se proyecte dentro (<ng-content>) va al final de la subsección.
 *
 * En la cabecera de la subsección (y de cada ítem) sale en rojo cuántas preguntas faltan con lo
 * que lleva escrito (regla de InscripcionCampos, `FormularioSeccion.faltante`).
 */
@Component({
  selector: 'app-aspirante-grupo-campos',
  standalone: true,
  imports: [MatButtonModule, MatIconModule, CampoFichaComponent, EstadoAdjuntoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './grupo-campos.component.html',
  styleUrl: './grupo-campos.component.css',
})
export class GrupoCamposComponent {
  readonly formulario = input.required<FormularioSeccion>();
  readonly subseccion = input.required<SubseccionAspirante>();
  /** Para el chip del adjunto por ítem (`repetible.adjuntoItem`). */
  readonly adjuntos = input<AdjuntosFicha | null>(null);

  readonly visible = computed(() => this.formulario().subseccionVisible(this.subseccion()));
  readonly campos = computed(() => this.formulario().seccion.campos.filter((c) => c.subseccion === this.subseccion().clave));
  readonly idTitulo = computed(() => idSubseccionDom(this.formulario().seccion.slug, this.subseccion().clave));
  readonly textoFaltan = textoFaltan;

  /** Preguntas que faltan en la subsección (no repetible). */
  readonly faltan = computed(() => {
    const f = this.formulario();
    if (this.subseccion().repetible) return 0;
    return this.campos().filter((c) => f.faltante(c)).length;
  });

  /** Copia del arreglo de ítems: `FormArray.controls` se muta en el sitio y un computed no lo notaría. */
  readonly itemsControles = computed(() => {
    const f = this.formulario();
    f.version();
    return [...(f.items(this.subseccion().clave)?.controls ?? [])];
  });

  readonly puedeAgregar = computed(() => this.formulario().puedeAgregar(this.subseccion().clave));
  readonly puedeQuitar = computed(() => this.formulario().puedeQuitar(this.subseccion().clave));
  readonly etiquetaItem = computed(() => this.subseccion().repetible?.etiquetaItem ?? 'Registro');

  /** Preguntas que faltan en el ítem `indice` de una subsección repetible. */
  faltanEnItem(indice: number): number {
    const f = this.formulario();
    return this.campos().filter((c) => f.faltante(c, indice)).length;
  }

  agregar(): void {
    this.formulario().agregarItem(this.subseccion().clave);
  }

  quitar(indice: number): void {
    this.formulario().quitarItem(this.subseccion().clave, indice);
  }

  /** Estado del adjunto del ítem (por su posición en la ficha guardada; un ítem nuevo no tiene). */
  adjuntoItem(indice: number): boolean | null {
    const rep = this.subseccion().repetible;
    if (!rep?.adjuntoItem) return null;
    const original = this.formulario().indiceOriginal(this.subseccion().clave, indice);
    if (original === null) return null;
    return this.adjuntos()?.[rep.adjuntoItem]?.[original] ?? null;
  }
}
