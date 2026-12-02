import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { conMiles } from '../../autorizaciones/utiles/formato';
import { CambioCaptura, CapturaPlantilla } from './captura-plantilla';
import type { DefinicionPlantilla, FilaPlantilla } from './definicion';
import { AnalisisPlantilla, filasListas } from './nucleo';

/** Una fila que se va a enviar, con su número en la tabla (1 = primera). */
export interface FilaParaEnviar {
  numero: number;
  fila: FilaPlantilla;
}

/** Lo que la pantalla cuenta tras enviar. `incierto` = no se sabe si quedó hecho (sin red, 5xx…). */
export interface ResultadoEnvio {
  tono: 'ok' | 'aviso' | 'error' | 'incierto';
  titulo: string;
  lineas: string[];
}

type Paso = 'capturando' | 'revisando' | 'enviando' | 'terminado';

/**
 * Carga por plantilla con revisión ANTES de aplicar (REQUISITOS §F8): la tabla común de la página
 * (pegar, abrir Excel, validar en vivo) → «Revisar» muestra exactamente lo que se va a enviar y lo
 * que no → «Sí, enviar» llama a la función de la pantalla, que arma el MISMO cuerpo que con Excel y
 * lo manda al MISMO endpoint.
 *
 * Lo que la tabla marca con error, y las copias exactas de otra fila, NO se envían.
 * Uso: `<app-tes-carga-plantilla [definicion]="PLANTILLA_X" [enviar]="enviarX" textoEnviar="Cargar" />`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-carga-plantilla',
  standalone: true,
  imports: [MatIconModule, CapturaPlantilla, ...TABLA_ESTANDAR],
  templateUrl: './carga-plantilla.html',
  styleUrls: ['../../../treasury/styles/tesoreria-comun.css', '../estilos/estructura.css', './carga-plantilla.css'],
})
export class CargaPlantilla {

  readonly definicion = input.required<DefinicionPlantilla>();
  /** Envía las filas listas; devuelve qué pasó. Si lanza, se trata como resultado incierto. */
  readonly enviar = input.required<(filas: FilaParaEnviar[]) => Promise<ResultadoEnvio>>();
  readonly textoEnviar = input('Enviar');
  /** Advertencia que se muestra en la revisión, antes de confirmar (p. ej. qué cambia y dónde). */
  readonly advertencia = input<string | null>(null);
  /** Muestra en la tabla el botón de la plantilla vacía (la pantalla puede tenerlo en otro sitio). */
  readonly conPlantilla = input(true);

  /** Se terminó un envío (con su resultado). */
  readonly enviado = output<ResultadoEnvio>();

  readonly conMiles = conMiles;
  readonly paso = signal<Paso>('capturando');
  readonly filas = signal<readonly FilaPlantilla[]>([]);
  readonly analisis = signal<AnalisisPlantilla | null>(null);
  readonly resultado = signal<ResultadoEnvio | null>(null);
  private ocupado = false;

  /** Lo que se enviaría ahora mismo. */
  readonly paraEnviar = computed<FilaParaEnviar[]>(() => {
    const a = this.analisis();
    return a ? filasListas(this.definicion(), this.filas(), a) : [];
  });
  readonly noSeEnvian = computed(() => {
    const a = this.analisis();
    return a ? a.conDatos - this.paraEnviar().length : 0;
  });

  readonly columnas = computed<ColumnaTabla<FilaParaEnviar>[]>(() => [
    { id: '__numero', header: 'Fila', align: 'right', ancho: '64px', tarjeta: 'meta', valor: f => f.numero },
    ...this.definicion().columnas.map((c, j): ColumnaTabla<FilaParaEnviar> => ({
      id: c.clave,
      header: c.etiqueta ?? c.titulo,
      tarjeta: j === 0 ? 'titulo' : j === 1 ? 'subtitulo' : 'meta',
      prioridad: j < 3 ? 1 : j < 6 ? 2 : 3,
      minAncho: `${Math.min(220, c.anchoWeb ?? 120)}px`,
      valor: f => f.fila[c.clave] ?? '',
      formato: f => f.fila[c.clave] || '—',
    })),
  ]);
  readonly idFila = (f: FilaParaEnviar) => f.numero;

  alCambiar(cambio: CambioCaptura): void {
    this.filas.set(cambio.filas);
    this.analisis.set(cambio.analisis);
  }

  revisar(): void {
    if (!this.paraEnviar().length) return;
    this.resultado.set(null);
    this.paso.set('revisando');
  }

  volver(): void {
    if (this.paso() === 'enviando') return;
    this.paso.set('capturando');
  }

  async confirmar(): Promise<void> {
    const filas = this.paraEnviar();
    if (this.ocupado || this.paso() !== 'revisando' || !filas.length) return;
    this.ocupado = true;
    this.paso.set('enviando');
    let resultado: ResultadoEnvio;
    try {
      resultado = await this.enviar()(filas);
    } catch {
      resultado = {
        tono: 'incierto', titulo: 'No se sabe si se aplicó',
        lineas: ['El servidor no dio una respuesta clara. Comprueba el resultado antes de volver a enviar.'],
      };
    } finally {
      this.ocupado = false;
    }
    this.resultado.set(resultado);
    this.paso.set('terminado');
    this.enviado.emit(resultado);
  }

  /** Empieza otra carga. Tras un resultado incierto la tabla se conserva, para no repetir a ciegas. */
  otra(): void {
    const incierto = this.resultado()?.tono === 'incierto' || this.resultado()?.tono === 'error';
    if (!incierto) {
      this.filas.set([]);
      this.analisis.set(null);
    }
    this.resultado.set(null);
    this.paso.set('capturando');
  }
}
