import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { NgxEchartsDirective } from 'ngx-echarts';

import { provideEchartsTema } from '@/app/shared/utils/echarts-tema';
import type { Grafica } from '../../graficas';

/** Lo que se tocó en una gráfica que filtra (ver `seleccionable`). */
export interface SeleccionGrafica {
  /** Valor crudo del servidor (`Grafica.claves`). */
  clave: string;
  /** Lo que se ve en el eje. */
  nombre: string;
}

let consecutivo = 0;

/**
 * Una gráfica del tablero de informes con su título, su estado vacío y la misma información
 * como tabla («Ver datos»): quien no distingue los colores, usa lector de pantalla o quiere la
 * cifra exacta no depende del dibujo.
 *
 * La gráfica llega ya armada (`graficas.ts`); este componente solo la presenta.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-tarjeta-grafica',
  standalone: true,
  imports: [NgxEchartsDirective, MatIconModule],
  providers: [provideEchartsTema()],
  templateUrl: './tarjeta-grafica.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../../compartido/estilos/estructura.css',
    './tarjeta-grafica.css',
  ],
})
export class TarjetaGrafica {

  readonly titulo = input.required<string>();
  readonly icono = input('bar_chart');
  /** Qué se está viendo y en qué unidad («Valor autorizado por sede»). */
  readonly nota = input('');
  readonly grafica = input.required<Grafica>();
  readonly vacio = input('No hay datos para esta gráfica en el rango elegido.');
  /**
   * Con `true`, tocar una barra emite `seleccion` con la clave de esa categoría (la pantalla decide
   * si filtra con ella). Solo emite si la gráfica trae `claves` y la categoría tiene clave.
   */
  readonly seleccionable = input(false);
  readonly seleccion = output<SeleccionGrafica>();

  /** La persona eligió ver la tabla en vez del dibujo. */
  readonly enTabla = signal(false);

  readonly hayDatos = computed(() => !!this.grafica().opciones);
  readonly idTitulo = `tg-titulo-${++consecutivo}`;

  alternarVista(): void {
    this.enTabla.update(v => !v);
  }

  /** Clic de ECharts sobre una barra: se traduce a la clave cruda de su categoría. */
  alClic(evento: { dataIndex?: number; name?: string } | null | undefined): void {
    if (!this.seleccionable()) return;
    const indice = evento?.dataIndex;
    const claves = this.grafica().claves;
    if (indice === undefined || indice === null || !claves) return;
    const clave = claves[indice];
    if (clave) this.seleccion.emit({ clave, nombre: String(evento?.name ?? clave) });
  }
}
