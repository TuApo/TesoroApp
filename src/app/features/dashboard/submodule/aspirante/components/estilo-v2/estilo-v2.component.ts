import { ChangeDetectionStrategy, Component, ViewEncapsulation } from '@angular/core';

/**
 * Carga la hoja `estilo-v2.css` (look del formulario público v2) SIN encapsulación, para que sus
 * clases `v2-*` y sus tokens lleguen a todos los componentes del módulo. Todo en esa hoja cuelga de
 * `.asp-v2` (la raíz del shell), así que no se sale del módulo. No pinta nada.
 *
 *   <div class="asp asp-v2"> <app-aspirante-estilo-v2 /> … </div>
 */
@Component({
  selector: 'app-aspirante-estilo-v2',
  standalone: true,
  template: '',
  styleUrl: './estilo-v2.css',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: none' },
})
export class EstiloV2Component {}
