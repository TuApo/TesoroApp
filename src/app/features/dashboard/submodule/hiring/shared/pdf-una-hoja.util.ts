import { PDFDocument, PDFPage } from 'pdf-lib';

/**
 * Tipos de gestión documental que se entregan en UNA sola hoja cuando se arman los documentos
 * (paquetes, empalme, unión por columna): Policivos (6) y Sisbén (8).
 *
 * El policivo lo imprime el robot desde la página de la Policía en carta y se va a una segunda hoja
 * (la franja de logos del Gobierno); los Sisbén del portal viejo (antes del RUI, 2026-08) salían en
 * dos hojas apaisadas. El PDF guardado en gestión documental no se toca: se ajusta al juntarlo.
 */
export const TIPOS_UNA_HOJA: ReadonlySet<number> = new Set([6, 8]);

/** ¿El tipo (o alguno de los tipos alternativos de una pieza) va en una sola hoja? */
export function vaEnUnaHoja(typeId: number | readonly number[] | null | undefined): boolean {
  if (typeId == null) return false;
  const ids = Array.isArray(typeId) ? typeId : [typeId as number];
  return ids.some((id) => TIPOS_UNA_HOJA.has(Number(id)));
}

/** Rectángulo en puntos PDF, en el espacio de la página de origen. */
interface Caja { left: number; bottom: number; right: number; top: number }

/** Rectángulo en píxeles del lienzo (y crece hacia abajo). */
export interface CajaPixeles { x0: number; y0: number; x1: number; y1: number }

/** Lo mínimo de un lienzo 2D que hace falta para leer los píxeles de la página dibujada. */
export interface Lienzo {
  canvas: unknown;
  ctx: { getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } };
}

export interface OpcionesUnaHoja {
  /** Módulo pdf.js ya cargado (las pruebas en Node pasan el build legacy). */
  pdfjs?: any;
  /** Fábrica de lienzos; en el navegador, un `<canvas>`. */
  crearLienzo?: (ancho: number, alto: number) => Lienzo;
}

/** La hoja de salida: carta VERTICAL, siempre. */
const HOJA_ANCHO = 612;
const HOJA_ALTO = 792;
/** Margen de la hoja de salida (1/4") y separación entre los trozos apilados, en puntos. */
const MARGEN = 18;
const SEPARACION = 8;
/** Aire alrededor del contenido recortado, en puntos. */
const AIRE = 6;

/** Ancho, en píxeles, al que se dibuja cada página para buscar dónde hay contenido. */
const ANCHO_ANALISIS = 700;
/** Diferencia por canal frente al color del papel a partir de la cual un píxel es contenido. */
const TOLERANCIA_COLOR = 28;
/** Menos píxeles de contenido que esto = hoja en blanco (motas del antialias, no texto). */
const MINIMO_PIXELES = 24;
/** Filas en blanco (fracción del alto) que separan dos franjas de contenido. */
const HUECO_FRANJAS = 0.02;
/**
 * Una franja más pequeña que esto en ancho Y en alto (fracción de la página) es una marca suelta
 * —la flecha «^» de «volver arriba» que la web de la Policía deja al pie— y no cuenta como
 * contenido: si contara, el recorte de una hoja casi vacía ocuparía la hoja entera.
 */
const MARCA_ANCHO = 0.05;
const MARCA_ALTO = 0.03;

/**
 * Copia `indices` de `origen` a `destino` en UNA hoja carta vertical, como una fotocopia reducida.
 *
 * - Si lo que hay es una sola hoja carta vertical con contenido, se copia tal cual, sin reducir.
 * - Si no (varias hojas, o una apaisada o de otro tamaño), se quita el margen en blanco de cada
 *   página (pdf.js la dibuja y se busca el contenido), se apilan de arriba abajo en su orden y se
 *   reducen todas en la misma proporción hasta caber en la hoja, centradas. Se incrustan como
 *   vectores (`embedPage`): el texto sigue nítido.
 * - Si pdf.js no puede dibujar, se apilan las páginas completas: sale más pequeño, pero en una hoja.
 * - Páginas giradas (/Rotate) se copian sin juntar: `embedPage` las pondría de lado.
 *
 * Devuelve cuántas páginas quedaron en `destino` por este documento.
 */
export async function copiarEnUnaHoja(
  destino: PDFDocument,
  origen: PDFDocument,
  indices: readonly number[] = origen.getPageIndices(),
  opciones: OpcionesUnaHoja = {},
): Promise<number> {
  const total = origen.getPageCount();
  const validos = indices.filter((i) => i >= 0 && i < total);
  if (validos.length === 0) return 0;

  const paginas = validos.map((i) => origen.getPage(i));
  if (paginas.some((p) => p.getRotation().angle % 360 !== 0)) return copiarTal(destino, origen, validos);
  if (validos.length === 1 && esCartaVertical(paginas[0])) return copiarTal(destino, origen, validos);

  // Dónde hay contenido en cada página. `save()` da los bytes tal cual están ahora (formularios
  // ya aplanados por quien llama), con los mismos índices.
  let cajas: Array<Caja | 'vacia' | null>;
  try {
    cajas = await cajasDeContenido(await origen.save(), validos, opciones);
  } catch {
    cajas = validos.map(() => null);
  }

  const conContenido = validos
    .map((indice, k) => ({ indice, pagina: paginas[k], caja: cajas[k] }))
    .filter((x) => x.caja !== 'vacia');

  // Todo en blanco (o pdf.js vio algo raro): mejor la primera hoja que nada.
  if (conContenido.length === 0) return copiarTal(destino, origen, [validos[0]]);
  // Solo una hoja carta vertical tiene algo (la otra sale en blanco): esa, sin reducir.
  if (conContenido.length === 1 && esCartaVertical(conContenido[0].pagina)) {
    return copiarTal(destino, origen, [conContenido[0].indice]);
  }

  const recortes = conContenido.map((x) => (x.caja && x.caja !== 'vacia' ? x.caja : cajaCompleta(x.pagina)));
  const incrustadas = await destino.embedPages(conContenido.map((x) => x.pagina), recortes);

  // Una sola escala para todo: es una reducción, no un collage. Nunca se agranda.
  const izquierda = Math.min(...recortes.map((c) => c.left));
  const derecha = Math.max(...recortes.map((c) => c.right));
  const altos = recortes.reduce((t, c) => t + (c.top - c.bottom), 0);
  const escala = Math.min(
    1,
    (HOJA_ANCHO - 2 * MARGEN) / (derecha - izquierda),
    (HOJA_ALTO - 2 * MARGEN - SEPARACION * (recortes.length - 1)) / altos,
  );

  const hoja = destino.addPage([HOJA_ANCHO, HOJA_ALTO]);
  // Centrado a lo ancho; cada trozo conserva su sangría original respecto a los demás.
  const x0 = (HOJA_ANCHO - (derecha - izquierda) * escala) / 2;
  let techo = HOJA_ALTO - MARGEN;
  incrustadas.forEach((e, k) => {
    const alto = e.height * escala;
    techo -= alto;
    hoja.drawPage(e, { x: x0 + (recortes[k].left - izquierda) * escala, y: techo, width: e.width * escala, height: alto });
    techo -= SEPARACION;
  });
  return 1;
}

async function copiarTal(destino: PDFDocument, origen: PDFDocument, indices: number[]): Promise<number> {
  const copiadas = await destino.copyPages(origen, indices);
  for (const p of copiadas) destino.addPage(p);
  return copiadas.length;
}

/** Carta vertical (con unos puntos de holgura): la hoja que ya sirve tal cual. */
function esCartaVertical(p: PDFPage): boolean {
  const { width, height } = p.getSize();
  return Math.abs(width - HOJA_ANCHO) <= 6 && Math.abs(height - HOJA_ALTO) <= 6;
}

function cajaCompleta(p: PDFPage): Caja {
  const c = p.getCropBox();
  return { left: c.x, bottom: c.y, right: c.x + c.width, top: c.y + c.height };
}

/**
 * Caja del contenido de una página ya dibujada, sin las marcas sueltas diminutas.
 *
 * El «papel» es el color de las esquinas (tres de cuatro iguales; si no, blanco): así un fondo de
 * color impreso con `printBackground` no cuenta como contenido. El contenido se agrupa en franjas
 * horizontales separadas por filas en blanco; una franja pequeñita a lo ancho y a lo alto (un
 * icono suelto) se descarta. Devuelve null si la hoja está en blanco.
 */
export function cajaEnPixeles(px: Uint8ClampedArray, w: number, h: number): CajaPixeles | null {
  const papel = colorDelPapel(px, w, h);
  const minX = new Int32Array(h).fill(w);
  const maxX = new Int32Array(h).fill(-1);
  const cuenta = new Int32Array(h);
  let total = 0;
  for (let y = 0; y < h; y++) {
    const fila = y * w * 4;
    for (let x = 0; x < w; x++) {
      const k = fila + x * 4;
      if (px[k + 3] < 16) continue; // transparente = papel
      if (Math.abs(px[k] - papel[0]) <= TOLERANCIA_COLOR
        && Math.abs(px[k + 1] - papel[1]) <= TOLERANCIA_COLOR
        && Math.abs(px[k + 2] - papel[2]) <= TOLERANCIA_COLOR) continue;
      cuenta[y]++;
      if (x < minX[y]) minX[y] = x;
      if (x > maxX[y]) maxX[y] = x;
    }
    total += cuenta[y];
  }
  if (total < MINIMO_PIXELES) return null;

  // Franjas: filas con contenido, uniendo huecos menores que HUECO_FRANJAS del alto.
  const hueco = Math.max(1, Math.round(h * HUECO_FRANJAS));
  const franjas: Array<CajaPixeles & { pixeles: number }> = [];
  let actual: (CajaPixeles & { pixeles: number }) | null = null;
  let blancas = 0;
  for (let y = 0; y < h; y++) {
    if (cuenta[y] === 0) {
      if (actual && ++blancas > hueco) {
        franjas.push(actual);
        actual = null;
      }
      continue;
    }
    blancas = 0;
    if (!actual) actual = { x0: minX[y], x1: maxX[y] + 1, y0: y, y1: y + 1, pixeles: 0 };
    actual.x0 = Math.min(actual.x0, minX[y]);
    actual.x1 = Math.max(actual.x1, maxX[y] + 1);
    actual.y1 = y + 1;
    actual.pixeles += cuenta[y];
  }
  if (actual) franjas.push(actual);

  const esMarca = (f: CajaPixeles) => (f.x1 - f.x0) < w * MARCA_ANCHO && (f.y1 - f.y0) < h * MARCA_ALTO;
  const utiles = franjas.filter((f) => !esMarca(f));
  // Si TODO son marcas sueltas, la hoja no tiene nada que entregar.
  if (utiles.length === 0 || utiles.reduce((t, f) => t + f.pixeles, 0) < MINIMO_PIXELES) return null;
  return {
    x0: Math.min(...utiles.map((f) => f.x0)),
    y0: Math.min(...utiles.map((f) => f.y0)),
    x1: Math.max(...utiles.map((f) => f.x1)),
    y1: Math.max(...utiles.map((f) => f.y1)),
  };
}

function colorDelPapel(px: Uint8ClampedArray, w: number, h: number): [number, number, number] {
  const esquinas = [[1, 1], [w - 2, 1], [1, h - 2], [w - 2, h - 2]].map(([x, y]) => {
    const k = (Math.max(0, y) * w + Math.max(0, x)) * 4;
    return px[k + 3] < 16 ? [255, 255, 255] : [px[k], px[k + 1], px[k + 2]];
  });
  const parecido = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) <= TOLERANCIA_COLOR);
  for (const c of esquinas) {
    if (esquinas.filter((o) => parecido(o, c)).length >= 3) return [c[0], c[1], c[2]];
  }
  return [255, 255, 255];
}

/** Por página: la caja del contenido en puntos PDF, 'vacia' si está en blanco, null si no se pudo ver. */
async function cajasDeContenido(
  bytes: Uint8Array,
  indices: readonly number[],
  opciones: OpcionesUnaHoja,
): Promise<Array<Caja | 'vacia' | null>> {
  const pdfjs = opciones.pdfjs ?? await cargarPdfjs();
  const crear = opciones.crearLienzo ?? lienzoDelNavegador;
  const tarea = pdfjs.getDocument({ data: bytes });
  try {
    const pdf = await tarea.promise;
    const salida: Array<Caja | 'vacia' | null> = [];
    for (const i of indices) {
      try {
        const pagina = await pdf.getPage(i + 1);
        const base = pagina.getViewport({ scale: 1 });
        const vista = pagina.getViewport({ scale: ANCHO_ANALISIS / base.width });
        const w = Math.ceil(vista.width);
        const h = Math.ceil(vista.height);
        const { canvas, ctx } = crear(w, h);
        await pagina.render({ canvas, viewport: vista }).promise;
        const caja = cajaEnPixeles(ctx.getImageData(0, 0, w, h).data, w, h);
        if (!caja) {
          salida.push('vacia');
          continue;
        }
        const [ax, ay] = vista.convertToPdfPoint(caja.x0, caja.y0);
        const [bx, by] = vista.convertToPdfPoint(caja.x1, caja.y1);
        const [vx0, vy0, vx1, vy1] = pagina.view as number[];
        salida.push({
          left: Math.max(vx0, Math.min(ax, bx) - AIRE),
          right: Math.min(vx1, Math.max(ax, bx) + AIRE),
          bottom: Math.max(vy0, Math.min(ay, by) - AIRE),
          top: Math.min(vy1, Math.max(ay, by) + AIRE),
        });
        pagina.cleanup();
      } catch {
        salida.push(null);
      }
    }
    return salida;
  } finally {
    void tarea.destroy();
  }
}

function lienzoDelNavegador(ancho: number, alto: number): Lienzo {
  const canvas = document.createElement('canvas');
  canvas.width = ancho;
  canvas.height = alto;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('sin contexto 2d');
  return { canvas, ctx };
}

async function cargarPdfjs(): Promise<any> {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjs.GlobalWorkerOptions.workerPort) {
    pdfjs.GlobalWorkerOptions.workerPort = new Worker(
      // Ruta relativa: el bundler de workers no resuelve especificadores de paquete.
      new URL('../../../../../../../node_modules/pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url),
      { type: 'module' },
    );
  }
  return pdfjs;
}
