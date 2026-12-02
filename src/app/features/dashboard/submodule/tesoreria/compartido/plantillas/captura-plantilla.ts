import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, input, output, signal,
  untracked, viewChild,
} from '@angular/core';
import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { MatIconModule } from '@angular/material/icon';

import { conMiles, descargarBlob } from '../../autorizaciones/utiles/formato';
import { ColumnaPlantilla, DefinicionPlantilla, FilaPlantilla, Hallazgo, textoGuia } from './definicion';
import {
  AnalisisPlantilla, CacheRevision, RevisionFila, analizar, crearCache, estaVacia, filaVacia, filasVacias, leerMatriz,
  leerPegado, ordenarBloque, pegarEn,
} from './nucleo';
import { generarLibro, leerLibro, nombreDeArchivo } from './plantilla-excel';

/** Lo que la tabla le cuenta a su pantalla cada vez que cambia algo. */
export interface CambioCaptura {
  filas: readonly FilaPlantilla[];
  analisis: AnalisisPlantilla;
}

/** Qué filas se ven. */
export type FiltroCaptura = 'todas' | 'error' | 'aviso';

interface FilaVista {
  /** Posición en la tabla completa (0 = primera). */
  indice: number;
  fila: FilaPlantilla;
  revision: RevisionFila;
}

/** Alto fijo de cada fila: lo necesita el scroll virtual para dibujar solo lo que se ve. */
export const ALTO_FILA = 40;
const FILAS_INICIALES = 8;
const FILAS_VISIBLES_MAXIMO = 14;

/**
 * Tabla editable de una plantilla de tesorería (REQUISITOS §F8 b): la alternativa al Excel dentro de la página.
 *
 *  - Pegar desde Excel en cualquier casilla (un bloque se reparte en filas y columnas; si trae la fila
 *    de títulos, se ordena por títulos), escribir, agregar y quitar filas.
 *  - Abrir un Excel ya lleno EN la tabla, para revisarlo y corregirlo antes de enviar.
 *  - Validación en vivo por casilla (tipo de dato, obligatorias, repetidas) con el motivo a la vista.
 *  - Fluida con miles de filas: scroll virtual (solo se dibujan las filas visibles) y cada fila se
 *    valida una vez mientras no cambie.
 *  - Descargar la plantilla vacía o lo digitado, en el mismo formato de la plantilla.
 *
 * La tabla no envía nada: su pantalla lee `filas()`/`analisis()` (o escucha `cambio`) y arma con eso el
 * MISMO JSON o archivo que manda al MISMO endpoint, para que el servidor valide igual. Uso y ejemplos:
 * `LEEME.md` de esta carpeta.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-captura-plantilla',
  standalone: true,
  imports: [ScrollingModule, MatIconModule],
  templateUrl: './captura-plantilla.html',
  styleUrls: ['../../../treasury/styles/tesoreria-comun.css', '../estilos/estructura.css', './captura-plantilla.css'],
})
export class CapturaPlantilla {

  /** La plantilla que se captura (columnas, validación, Excel). */
  readonly definicion = input.required<DefinicionPlantilla>();
  /** Bloquea la edición (p. ej. mientras la pantalla envía). */
  readonly deshabilitada = input(false);
  /** Muestra el botón «Abrir un Excel aquí». */
  readonly conAbrirExcel = input(true);
  /** Muestra el botón de la plantilla vacía (la pantalla puede tenerlo en otro sitio). */
  readonly conPlantilla = input(true);
  /**
   * Filas con que nace la tabla (solo se leen al nacer o al cambiar de plantilla). Sirve para que una
   * pantalla que esconde y vuelve a mostrar la tabla no pierda lo digitado: guarda lo que llega por
   * `cambio` y se lo devuelve aquí.
   */
  readonly filasIniciales = input<readonly FilaPlantilla[] | null>(null);

  /** Cada cambio de las filas, con su revisión. */
  readonly cambio = output<CambioCaptura>();

  readonly conMiles = conMiles;
  readonly textoGuia = textoGuia;
  readonly alto = ALTO_FILA;

  private readonly anfitrion = inject(ElementRef<HTMLElement>);
  private readonly vistaVirtual = viewChild(CdkVirtualScrollViewport);

  readonly filas = signal<FilaPlantilla[]>([]);
  readonly filtro = signal<FiltroCaptura>('todas');
  /** Mensaje de lo último que pasó (pegado, archivo leído…). */
  readonly aviso = signal<{ tono: 'info' | 'alerta' | 'peligro'; texto: string } | null>(null);
  readonly pegando = signal(false);
  readonly leyendoArchivo = signal(false);
  readonly generando = signal(false);

  private cache: CacheRevision = crearCache();

  readonly columnas = computed(() => this.definicion().columnas);

  readonly analisis = computed<AnalisisPlantilla>(() => analizar(this.definicion(), this.filas(), this.cache));

  /** Las filas que se ven según el filtro, con su posición real (los mensajes hablan de la fila real). */
  readonly vista = computed<FilaVista[]>(() => {
    const filas = this.filas();
    const revision = this.analisis().filas;
    const filtro = this.filtro();
    const salida: FilaVista[] = [];
    for (let i = 0; i < filas.length; i++) {
      const r = revision[i];
      if (filtro === 'error' && r.nivel !== 'error') continue;
      if (filtro === 'aviso' && r.nivel !== 'aviso') continue;
      salida.push({ indice: i, fila: filas[i], revision: r });
    }
    return salida;
  });

  /** `grid-template-columns` de cada fila: número, una por columna y el botón de quitar. */
  readonly plantillaColumnas = computed(() =>
    `52px ${this.columnas().map(c => `minmax(${c.anchoWeb ?? 150}px, 1fr)`).join(' ')} 40px`);
  readonly anchoMinimo = computed(() => 52 + 40 + this.columnas().reduce((s, c) => s + (c.anchoWeb ?? 150), 0));
  readonly altoVista = computed(() => Math.max(3, Math.min(FILAS_VISIBLES_MAXIMO, this.vista().length || 3)) * ALTO_FILA);

  readonly lleno = computed(() => this.filas().length >= this.definicion().maxFilas);
  readonly ordenColumnas = computed(() => this.columnas().map(c => c.etiqueta ?? c.titulo).join(' · '));
  readonly obligatorias = computed(() => this.columnas().filter(c => c.obligatoria).map(c => c.etiqueta ?? c.titulo));

  /** Los primeros errores, para ir directo a ellos. */
  readonly primerosErrores = computed(() => {
    const salida: Array<{ indice: number; columna: string; mensaje: string }> = [];
    const revision = this.analisis().filas;
    const cols = this.columnas();
    for (let i = 0; i < revision.length && salida.length < 5; i++) {
      const r = revision[i];
      if (r.nivel !== 'error') continue;
      const j = r.celdas.findIndex(h => h?.nivel === 'error');
      if (j >= 0) salida.push({ indice: i, columna: cols[j].etiqueta ?? cols[j].titulo, mensaje: r.celdas[j]!.mensaje });
      else if (r.fila) salida.push({ indice: i, columna: 'Fila', mensaje: r.fila.mensaje });
    }
    return salida;
  });

  constructor() {
    // Al cambiar de plantilla, la tabla empieza de cero (las filas de otra plantilla no sirven).
    // Si la pantalla ya cargó filas antes de este primer cuadro, no se pisan.
    effect(() => {
      const def = this.definicion();
      untracked(() => {
        const anterior = this.defActual;
        this.defActual = def;
        if (anterior === def || (!anterior && this.filas().length)) return;
        this.cache = crearCache();
        const iniciales = anterior ? null : this.filasIniciales();
        if (iniciales?.length) {
          const copia = iniciales.slice(0, def.maxFilas).map(f => ({ ...filaVacia(def), ...f }));
          while (copia.length < FILAS_INICIALES) copia.push(filaVacia(def));
          this.filas.set(copia);
          return;
        }
        this.filas.set(filasVacias(def, FILAS_INICIALES));
        this.filtro.set('todas');
        this.aviso.set(null);
      });
    });

    // Si la tabla estaba escondida (p. ej. en otra pestaña) el scroll virtual midió 0 y no dibuja filas:
    // al volver a tener tamaño se le pide que mida otra vez.
    afterNextRender(() => {
      if (typeof ResizeObserver === 'undefined') return;
      this.observador = new ResizeObserver(() => this.vistaVirtual()?.checkViewportSize());
      this.observador.observe(this.anfitrion.nativeElement as HTMLElement);
    });
    inject(DestroyRef).onDestroy(() => this.observador?.disconnect());
  }

  private defActual: DefinicionPlantilla | null = null;
  private observador: ResizeObserver | null = null;

  // ── Lo que la pantalla anfitriona puede usar ──────────────────────────────────────────────────

  /** Reemplaza las filas (p. ej. para volver a cargar lo que se envió). */
  cargarFilas(filas: readonly FilaPlantilla[]): void {
    const def = this.definicion();
    const copia = filas.slice(0, def.maxFilas).map(f => ({ ...filaVacia(def), ...f }));
    while (copia.length < FILAS_INICIALES) copia.push(filaVacia(def));
    this.reemplazar(copia);
  }

  /** Deja la tabla vacía. */
  vaciar(): void {
    this.reemplazar(filasVacias(this.definicion(), FILAS_INICIALES));
    this.aviso.set(null);
    this.filtro.set('todas');
  }

  // ── Edición ───────────────────────────────────────────────────────────────────────────────────

  escribir(indice: number, columna: ColumnaPlantilla, evento: Event): void {
    const valor = (evento.target as HTMLInputElement).value;
    const filas = this.filas().slice();
    if (!filas[indice]) return;
    filas[indice] = { ...filas[indice], [columna.clave]: valor };
    this.reemplazar(filas);
  }

  agregar(cuantas = 1): void {
    const def = this.definicion();
    const espacio = Math.max(0, def.maxFilas - this.filas().length);
    if (!espacio) {
      this.aviso.set({ tono: 'alerta', texto: `La tabla ya tiene el máximo de ${conMiles(def.maxFilas)} filas.` });
      return;
    }
    const nuevas = filasVacias(def, Math.min(cuantas, espacio));
    const total = this.filas().length;
    this.reemplazar([...this.filas(), ...nuevas]);
    if (this.filtro() !== 'todas') this.filtro.set('todas');
    this.irA(total, 0);
  }

  quitar(indice: number): void {
    const resto = this.filas().filter((_, i) => i !== indice);
    this.reemplazar(resto.length ? resto : filasVacias(this.definicion(), 1));
  }

  /** Quita las filas que no tienen nada escrito. */
  compactar(): void {
    const def = this.definicion();
    const conDatos = this.filas().filter(f => !estaVacia(def, f));
    this.reemplazar(conDatos.length ? conDatos : filasVacias(def, FILAS_INICIALES));
  }

  cambiarFiltro(filtro: FiltroCaptura): void {
    this.filtro.set(this.filtro() === filtro ? 'todas' : filtro);
    this.vistaVirtual()?.scrollToIndex(0);
  }

  // ── Pegar ─────────────────────────────────────────────────────────────────────────────────────

  /** Un valor suelto se pega como en cualquier casilla; un bloque de Excel se reparte. */
  alPegar(evento: ClipboardEvent, indice: number, columna: number): void {
    const texto = evento.clipboardData?.getData('text') ?? '';
    if (!/[\t\n\r;]/.test(texto.trim())) return;
    evento.preventDefault();
    this.pegar(texto, indice, columna);
  }

  /** El cuadro «Pegar desde Excel»: lo pegado ahí reemplaza la tabla (o se ordena por títulos). */
  alPegarEnCuadro(evento: ClipboardEvent): void {
    const texto = evento.clipboardData?.getData('text') ?? '';
    evento.preventDefault();
    this.pegando.set(false);
    this.pegar(texto, 0, 0);
  }

  pegar(texto: string, indice = 0, columna = 0): void {
    if (this.deshabilitada()) return;
    const def = this.definicion();
    const celdas = leerPegado(texto);
    if (!celdas.length) return;
    const bloque = ordenarBloque(def, celdas);
    if (bloque.conTitulos && !bloque.filas.length) {
      this.aviso.set({ tono: 'alerta', texto: 'Solo se pegó la fila de títulos: copia también las filas de datos.' });
      return;
    }
    const resultado = pegarEn(def, this.filas(), indice, columna, bloque, FILAS_INICIALES);
    if (resultado.modo === 'rechazado') {
      this.aviso.set({
        tono: 'alerta',
        texto: `No se pegó nada: para pegar varias celdas empieza en la columna «${def.columnas[0].etiqueta ?? def.columnas[0].titulo}» `
          + '(o copia también la fila de títulos), así cada fila trae a su persona y no se mezclan datos de dos personas. '
          + 'Un valor suelto sí se puede pegar en cualquier casilla.',
      });
      return;
    }
    this.reemplazar(resultado.filas);
    this.filtro.set('todas');
    const cuantas = `${conMiles(resultado.pegadas)} ${resultado.pegadas === 1 ? 'fila' : 'filas'}`;
    const partes = [resultado.modo === 'reemplazo'
      ? `La tabla se reemplazó con las ${cuantas} pegadas; lo que había antes se quitó.`
      : `Se pegaron ${cuantas} desde la fila ${indice + 1}; en cada una se vació lo que no venía en el bloque.`];
    if (bloque.conTitulos) partes.push('Las columnas se ordenaron por sus títulos.');
    if (bloque.ignorados.length) partes.push(`Se ignoraron las columnas: ${bloque.ignorados.join(', ')}.`);
    if (bloque.faltantes.length) partes.push(`Faltan columnas obligatorias: ${bloque.faltantes.join(', ')}.`);
    if (resultado.descartadas) {
      partes.push(`Otras ${conMiles(resultado.descartadas)} no caben (máximo ${conMiles(def.maxFilas)} filas).`);
    }
    this.aviso.set({ tono: bloque.faltantes.length || resultado.descartadas ? 'alerta' : 'info', texto: partes.join(' ') });
  }

  // ── Archivos ──────────────────────────────────────────────────────────────────────────────────

  async descargarPlantilla(): Promise<void> {
    await this.generar([], '');
  }

  /** Lo digitado, en el formato de la plantilla (sirve de constancia o para seguir en Excel). */
  async descargarDigitado(): Promise<void> {
    await this.generar(this.filas(), 'digitado');
  }

  async abrirExcel(evento: Event): Promise<void> {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0] ?? null;
    entrada.value = '';
    if (!archivo || this.deshabilitada()) return;
    const def = this.definicion();
    this.leyendoArchivo.set(true);
    try {
      const libro = await this.leerArchivo(archivo);
      const hoja = leerMatriz(def, libro.matriz);
      if (!hoja) {
        this.aviso.set({
          tono: 'peligro',
          texto: `«${archivo.name}» no trae la fila de títulos de la plantilla (${def.columnas.filter(c => c.obligatoria).map(c => c.titulo).join(', ')}) `
            + 'en sus primeras filas. Descarga la plantilla y copia ahí los datos.',
        });
        return;
      }
      if (!hoja.filas.length) {
        this.aviso.set({ tono: 'alerta', texto: `«${archivo.name}» tiene los títulos pero ninguna fila con datos.` });
        return;
      }
      this.cargarFilas(hoja.filas);
      this.filtro.set('todas');
      const partes = [`Se abrieron ${conMiles(hoja.filas.length)} filas de «${archivo.name}» (hoja «${libro.hoja}»). Revísalas aquí antes de enviar.`];
      if (hoja.ignorados.length) partes.push(`Se ignoraron las columnas: ${hoja.ignorados.join(', ')}.`);
      if (hoja.faltantes.length) partes.push(`Faltan columnas obligatorias: ${hoja.faltantes.join(', ')}.`);
      if (hoja.descartadas) partes.push(`Otras ${conMiles(hoja.descartadas)} filas pasan del máximo (${conMiles(def.maxFilas)}).`);
      this.aviso.set({ tono: hoja.faltantes.length || hoja.descartadas ? 'alerta' : 'info', texto: partes.join(' ') });
    } catch {
      this.aviso.set({ tono: 'peligro', texto: `No se pudo leer «${archivo.name}». Debe ser un Excel (.xlsx o .xls).` });
    } finally {
      this.leyendoArchivo.set(false);
    }
  }

  /** Envolturas de la librería y de la descarga del navegador (se reemplazan en las pruebas). */
  leerArchivo(archivo: File) {
    return leerLibro(archivo);
  }

  guardarArchivo(archivo: Blob, nombre: string): void {
    descargarBlob(archivo, nombre);
  }

  // ── Teclado y foco ────────────────────────────────────────────────────────────────────────────

  /** Enter y flechas arriba/abajo mueven entre filas, como en Excel; Enter en la última agrega una. */
  teclear(evento: KeyboardEvent, posicionVista: number, columna: number): void {
    const vista = this.vista();
    let destino = -1;
    if (evento.key === 'Enter' || evento.key === 'ArrowDown') destino = posicionVista + 1;
    else if (evento.key === 'ArrowUp') destino = posicionVista - 1;
    else return;
    evento.preventDefault();
    if (destino < 0) return;
    if (destino >= vista.length) {
      if (evento.key === 'Enter' && this.filtro() === 'todas' && !this.lleno()) this.agregar(1);
      return;
    }
    this.irA(vista[destino].indice, columna);
  }

  /** Lleva el foco a una casilla (aunque esté fuera de lo dibujado). */
  irA(indice: number, columna = 0): void {
    const posicion = this.vista().findIndex(v => v.indice === indice);
    if (posicion < 0) {
      this.filtro.set('todas');
    }
    const enVista = this.vista().findIndex(v => v.indice === indice);
    this.vistaVirtual()?.scrollToIndex(Math.max(0, enVista - 2));
    // El scroll virtual dibuja la fila en el siguiente cuadro; ahí se le da el foco.
    const enfocar = (intentos: number) => {
      const celda = (this.anfitrion.nativeElement as HTMLElement)
        .querySelector<HTMLInputElement>(`[data-celda="${indice}-${columna}"]`);
      if (celda) { celda.focus(); celda.select?.(); return; }
      if (intentos > 0) requestAnimationFrame(() => enfocar(intentos - 1));
    };
    requestAnimationFrame(() => enfocar(6));
  }

  // ── Plantilla de la vista ─────────────────────────────────────────────────────────────────────

  hallazgo(item: FilaVista, columna: number): Hallazgo | null {
    return item.revision.celdas[columna] ?? null;
  }

  idMensaje(item: FilaVista, columna: number): string {
    return `cp-${this.definicion().id}-${item.indice}-${columna}`;
  }

  readonly porIndice = (_: number, item: FilaVista) => item.indice;

  // ── Internos ──────────────────────────────────────────────────────────────────────────────────

  private reemplazar(filas: FilaPlantilla[]): void {
    this.filas.set(filas);
    this.cambio.emit({ filas, analisis: this.analisis() });
  }

  private async generar(filas: readonly FilaPlantilla[], sufijo: string): Promise<void> {
    if (this.generando()) return;
    const def = this.definicion();
    this.generando.set(true);
    try {
      const libro = await generarLibro(def, filas);
      this.guardarArchivo(libro, nombreDeArchivo(def, sufijo));
    } catch {
      this.aviso.set({ tono: 'peligro', texto: 'No se pudo generar el Excel. Inténtalo de nuevo.' });
    } finally {
      this.generando.set(false);
    }
  }
}
