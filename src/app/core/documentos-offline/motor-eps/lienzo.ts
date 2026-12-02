import { Encodings, Font, FontNames } from '@pdf-lib/standard-fonts';
import * as fontkit from 'fontkit';
import {
  PDFDocument, PDFFont, PDFPage, RGB, StandardFonts, TextRenderingMode, beginText, endText,
  popGraphicsState, pushGraphicsState, rgb, setCharacterSpacing, setFillingColor, setFontAndSize, setLineWidth,
  setStrokingColor, setTextMatrix, setTextRenderingMode, showText,
} from 'pdf-lib';
import { CampoRender, FuentesCustom, PaginaEps } from './modelo';

/**
 * Port de `PdfCanvasService` (ms-hr, OpenPDF) a pdf-lib. Va en dos pasos a propósito:
 * `planificar` decide cada posición sin tocar pdf-lib (lo que comparan las pruebas de oro)
 * y `pintar` solo ejecuta el plan.
 *
 * Coordenadas: mm desde arriba a la izquierda en la plantilla, puntos desde abajo en el PDF.
 */

const MM_A_PT = 72 / 25.4;
/** Margen interior a izquierda/derecha del texto: 0,4 mm, para no pisar la raya de la casilla. */
export const PAD = 0.4 * MM_A_PT;
/** Inclinación con la que OpenPDF simula la cursiva sobre una fuente sin cursiva. */
const ANGULO_CURSIVA = 0.21256;
/** Interlineado de `ColumnText` sin `setLeading`: fijo, no depende del tamaño de letra. */
const INTERLINEA_PARRAFO = 16;

const TAMANOS: Record<string, [number, number]> = {
  CARTA: [612, 792], OFICIO: [612, 935], A4: [595.28, 841.89],
};
const tamano = (t?: string | null): [number, number] => TAMANOS[(t ?? '').toUpperCase()] ?? TAMANOS['CARTA'];

/** Lo que el plan necesita saber de una fuente. */
export interface Metricas {
  clave: string;
  /** Ancho del texto a 1 pt. */
  ancho(texto: string): number;
  /** Alto de las mayúsculas por punto, como `getFontDescriptor(CAPHEIGHT)`. */
  capHeight: number;
  /** Quita lo que la fuente no puede escribir; OpenPDF también lo descarta en silencio. */
  limpiar(texto: string): string;
}

const METRICAS_BASE = new Map<string, Metricas>();

function metricaBase(nombre: FontNames): Metricas {
  let m = METRICAS_BASE.get(nombre);
  if (m) return m;
  const fuente = Font.load(nombre);
  const enc = Encodings.WinAnsi;
  const limpiar = (t: string) => [...t].filter((c) => enc.canEncodeUnicodeCodePoint(c.codePointAt(0)!)).join('');
  m = {
    clave: nombre,
    capHeight: (fuente.CapHeight ?? 0) / 1000,
    limpiar,
    ancho: (t) => [...limpiar(t)].reduce(
      (s, c) => s + (fuente.getWidthOfGlyph(enc.encodeUnicodeCodePoint(c.codePointAt(0)!).name) ?? 0), 0) / 1000,
  };
  METRICAS_BASE.set(nombre, m);
  return m;
}

function metricaCustom(id: number, bytes: Uint8Array): Metricas {
  const f: any = (fontkit as any).create(bytes);
  const escala = 1000 / f.unitsPerEm;
  const limpiar = (t: string) => [...t].filter((c) => f.hasGlyphForCodePoint(c.codePointAt(0)!)).join('');
  return {
    clave: `custom:${id}`,
    capHeight: ((f['OS/2']?.capHeight ?? 0) * escala) / 1000,
    limpiar,
    // TrueTypeFont.getRawWidth trunca a enteros de 1/1000: sin kerning ni ligaduras.
    ancho: (t) => [...limpiar(t)].reduce(
      (s, c) => s + Math.trunc(f.glyphForCodePoint(c.codePointAt(0)!).advanceWidth * escala), 0) / 1000,
  };
}

/** `PdfCanvasService.resolverFuente`: custom:ID → Times/Courier por nombre → Helvetica. */
export function resolverMetricas(familia: string | null | undefined, fuentes: FuentesCustom = {}): Metricas {
  if (familia?.startsWith('custom:')) {
    const id = Number(familia.substring(7).trim());
    if (fuentes[id]) {
      try { return metricaCustom(id, fuentes[id]); } catch { /* fuente dañada: Helvetica */ }
    }
    return metricaBase(FontNames.Helvetica);
  }
  switch (familia) {
    case 'Times New Roman': case 'Times-Roman': case 'Times': return metricaBase(FontNames.TimesRoman);
    case 'Courier': case 'Courier New': case 'Courier-Bold': return metricaBase(FontNames.Courier);
    default: return metricaBase(FontNames.Helvetica);
  }
}

export function proporcionMayuscula(m: Pick<Metricas, 'capHeight'>): number {
  return m.capHeight > 0.3 && m.capHeight < 1 ? m.capHeight : 0.7;
}

/** El máximo del campo, reducido a lo ancho y hasta que las mayúsculas midan el 72 % del alto. Nunca menos de 4 pt. */
export function ajustarLetra(m: Pick<Metricas, 'capHeight'>, fsMax: number, anchoPorPunto: number, anchoCaja: number, altoCaja: number): number {
  let f = fsMax;
  if (anchoPorPunto > 0 && anchoCaja > 0 && anchoPorPunto * f > anchoCaja) f = anchoCaja / anchoPorPunto;
  const cap = proporcionMayuscula(m);
  if (altoCaja > 0 && cap * f > altoCaja * 0.72) f = (altoCaja * 0.72) / cap;
  return Math.max(4, f);
}

const lineaBase = (m: Metricas, fs: number, pageH: number, yTop: number, alto: number) =>
  pageH - yTop - alto / 2 - (proporcionMayuscula(m) * fs) / 2;

/** Corte de línea de `ColumnText`: parte en espacios y guiones, y a la fuerza si una palabra no cabe. */
export function partirLineas(texto: string, m: Metricas, fs: number, ancho: number): string[] {
  const lineas: string[] = [];
  for (const parrafo of m.limpiar(texto).split(/\r?\n/)) {
    let resto = parrafo;
    while (resto.length) {
      let usado = 0;
      let corte = -1;
      let i = 0;
      for (; i < resto.length; i++) {
        usado += m.ancho(resto[i]) * fs;
        if (usado > ancho + 0.001) {
          // El espacio que sobra al final de la línea no cuenta: la palabra anterior sí cabía.
          if (resto[i] <= ' ') corte = i + 1;
          break;
        }
        if (resto[i] <= ' ' || resto[i] === '-') corte = i + 1;
      }
      if (i === resto.length) corte = i;
      else if (corte <= 0) corte = Math.max(i, 1);
      lineas.push(resto.substring(0, corte).replace(/\s+$/, ''));
      resto = resto.substring(corte);
    }
  }
  return lineas;
}

export interface OpTexto {
  tipo: 'texto'; texto: string; x: number; y: number; fs: number; fuente: Metricas; color: RGB;
  negrilla?: boolean; cursiva?: boolean; placeholder: string;
}
export interface OpImagen { tipo: 'imagen'; bytes: Uint8Array; x: number; y: number; w: number; h: number; placeholder: string }
export type OpLienzo = OpTexto | OpImagen;
export interface Lamina { numero: number; ancho: number; alto: number; fondo: Uint8Array | null; ops: OpLienzo[] }

function color(hex?: string | null): RGB {
  const h = (hex ?? '').replace(/^#/, '');
  if (!/^[0-9a-fA-F]{1,6}$/.test(h)) return rgb(0, 0, 0);
  const n = parseInt(h, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** Ancho y alto en píxeles de un PNG o JPEG; null si es otra cosa (OpenPDF tampoco lo pintaría). */
export function medidasImagen(b: Uint8Array): { w: number; h: number; tipo: 'png' | 'jpg' } | null {
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { w: v.getUint32(16), h: v.getUint32(20), tipo: 'png' };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marca = b[i + 1];
      if (marca >= 0xc0 && marca <= 0xcf && marca !== 0xc4 && marca !== 0xc8 && marca !== 0xcc) {
        return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], tipo: 'jpg' };
      }
      i += 2 + ((b[i + 2] << 8) | b[i + 3]);
    }
  }
  return null;
}

function planImagen(cr: CampoRender, x: number, yT: number, w: number, h: number, pageH: number): OpImagen | null {
  const medidas = medidasImagen(cr.imagen!);
  if (!medidas) return null;
  // La firma se apoya sobre la línea y crece hacia arriba: el campo mide una línea de texto
  // y una firma a esa altura sale ilegible.
  const firma = (cr.campo.tipoRender ?? '').toUpperCase() === 'FIRMA';
  const cajaH = firma ? Math.max(h, 12 * MM_A_PT) : h;
  const abajo = pageH - yT - h;
  const k = Math.min(w / medidas.w, cajaH / medidas.h);
  const iw = medidas.w * k;
  const ih = medidas.h * k;
  return {
    tipo: 'imagen', bytes: cr.imagen!, placeholder: cr.campo.placeholder, w: iw, h: ih,
    x: x + (w - iw) / 2, y: firma ? abajo : abajo + (h - ih) / 2,
  };
}

function planTexto(cr: CampoRender, valorCrudo: string, x: number, yT: number, w: number, h: number, pageH: number, fuentes: FuentesCustom): OpTexto[] {
  const c = cr.campo;
  const m = resolverMetricas(c.fontFamily, fuentes);
  const fs = c.fontSize ?? 0;
  const col = color(c.fontColor);
  const alinear = (c.textAlign ?? 'LEFT').toUpperCase();
  const paso = (c.pasoCasilla ?? 0) * MM_A_PT;
  const valor = m.limpiar(valorCrudo);
  const base = { tipo: 'texto' as const, fuente: m, color: col, placeholder: c.placeholder };
  if (!valor) return [];

  if (paso > 0) {
    // Casillas: un carácter por cuadro, centrado, con la letra que quepa en el cuadro.
    const chars = [...valor];
    const anchoMax = Math.max(...chars.map((ch) => m.ancho(ch)));
    const fsc = ajustarLetra(m, fs, anchoMax, paso * 0.88, h);
    const y = lineaBase(m, fsc, pageH, yT, h);
    return chars.map((ch, i) => ({
      ...base, texto: ch, fs: fsc, y, x: x + paso * i + (paso - m.ancho(ch) * fsc) / 2,
    }));
  }

  if (h > fs * 2.2) {
    // Caja de varias líneas: párrafo desde arriba. Es el único caso donde OpenPDF aplica
    // el estilo, simulándolo sobre la fuente base.
    const abajo = pageH - yT - h;
    const izq = x + PAD;
    const ancho = w - 2 * PAD;
    const out: OpTexto[] = [];
    let yLinea = abajo + h;
    for (const linea of partirLineas(valor, m, fs, ancho)) {
      if (yLinea - INTERLINEA_PARRAFO < abajo) break;
      yLinea -= INTERLINEA_PARRAFO;
      const a = m.ancho(linea) * fs;
      const xl = alinear === 'CENTER' ? izq + (ancho - a) / 2 : alinear === 'RIGHT' ? izq + ancho - a : izq;
      out.push({ ...base, texto: linea, fs, x: xl, y: yLinea, negrilla: !!c.fontBold, cursiva: !!c.fontItalic });
    }
    return out;
  }

  // La caja ES la casilla: centrado a lo alto y la letra baja hasta caber.
  const pad = alinear === 'CENTER' ? 0 : PAD;
  const fsl = ajustarLetra(m, fs, m.ancho(valor), w - 2 * pad, h);
  const tw = m.ancho(valor) * fsl;
  const xl = alinear === 'CENTER' ? x + (w - tw) / 2 : alinear === 'RIGHT' ? x + w - pad - tw : x + pad;
  return [{ ...base, texto: valor, fs: fsl, x: xl, y: lineaBase(m, fsl, pageH, yT, h) }];
}

export function planificar(paginas: PaginaEps[], campos: CampoRender[], fuentes: FuentesCustom = {}): Lamina[] {
  const porPagina = new Map<number, CampoRender[]>();
  for (const c of campos) {
    const n = c.campo.pagina ?? 1;
    (porPagina.get(n) ?? porPagina.set(n, []).get(n)!).push(c);
  }
  for (const p of paginas) if (!porPagina.has(p.numero)) porPagina.set(p.numero, []);

  return [...porPagina.keys()].sort((a, b) => a - b).map((numero) => {
    const pag = paginas.find((p) => p.numero === numero);
    const [ancho, alto] = tamano(pag?.tamano);
    const ops: OpLienzo[] = [];
    for (const cr of porPagina.get(numero)!) {
      const c = cr.campo;
      const x = (c.posX ?? 0) * MM_A_PT;
      const yT = (c.posY ?? 0) * MM_A_PT;
      const w = (c.ancho ?? 0) * MM_A_PT;
      const h = (c.alto ?? 0) * MM_A_PT;
      if (cr.imagen) {
        const op = planImagen(cr, x, yT, w, h, alto);
        if (op) ops.push(op);
      } else if (cr.texto && cr.texto.trim()) {
        ops.push(...planTexto(cr, cr.texto, x, yT, w, h, alto, fuentes));
      }
    }
    return { numero, ancho, alto, fondo: pag?.fondo ?? null, ops };
  // OpenPDF no emite hojas vacías: una página sin fondo ni campos no sale en el PDF.
  }).filter((l) => l.ops.length > 0 || (l.fondo && medidasImagen(l.fondo)));
}

const ESTANDAR: Record<string, StandardFonts> = {
  [FontNames.Helvetica]: StandardFonts.Helvetica,
  [FontNames.TimesRoman]: StandardFonts.TimesRoman,
  [FontNames.Courier]: StandardFonts.Courier,
};

async function incrustarImagen(doc: PDFDocument, b: Uint8Array) {
  const m = medidasImagen(b);
  if (!m) return null;
  try {
    return m.tipo === 'png' ? await doc.embedPng(b) : await doc.embedJpg(b);
  } catch {
    return null;
  }
}

function escribir(pagina: PDFPage, op: OpTexto, fuente: PDFFont): void {
  const clave = pagina.node.newFontDictionary(fuente.name, fuente.ref);
  const salto = op.cursiva ? ANGULO_CURSIVA : 0;
  pagina.pushOperators(
    pushGraphicsState(),
    beginText(),
    setFontAndSize(clave, op.fs),
    setCharacterSpacing(0),
    setFillingColor(op.color),
    ...(op.negrilla
      ? [setTextRenderingMode(TextRenderingMode.FillAndOutline), setLineWidth(op.fs / 30), setStrokingColor(op.color)]
      : []),
    setTextMatrix(1, 0, salto, 1, op.x, op.y),
    showText(fuente.encodeText(op.texto)),
    endText(),
    popGraphicsState(),
  );
}

export interface OpcionesPintar {
  fuentes?: FuentesCustom;
  /** Se escribe en los metadatos: el PDF generado sin red se distingue sin alterar el formato. */
  palabrasClave?: string[];
  fecha?: Date;
}

/** Ejecuta el plan. Las imágenes y fuentes se incrustan una sola vez por documento. */
export async function pintar(laminas: Lamina[], op: OpcionesPintar = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit as any);
  doc.setProducer('TuApo motor-eps');
  doc.setCreator('TuApo');
  if (op.palabrasClave?.length) doc.setKeywords(op.palabrasClave);
  if (op.fecha) { doc.setCreationDate(op.fecha); doc.setModificationDate(op.fecha); }

  const fuentesPdf = new Map<string, PDFFont>();
  const fuentePdf = async (m: Metricas): Promise<PDFFont> => {
    let f = fuentesPdf.get(m.clave);
    if (!f) {
      f = m.clave.startsWith('custom:')
        // Sin ligaduras ni kerning: el texto debe ocupar lo que midió el plan.
        ? await doc.embedFont(op.fuentes![Number(m.clave.substring(7))], { subset: false, features: { liga: false, kern: false, clig: false } })
        : await doc.embedFont(ESTANDAR[m.clave]);
      fuentesPdf.set(m.clave, f);
    }
    return f;
  };

  for (const l of laminas) {
    const page = doc.addPage([l.ancho, l.alto]);
    if (l.fondo) {
      const fondo = await incrustarImagen(doc, l.fondo);
      if (fondo) page.drawImage(fondo, { x: 0, y: 0, width: l.ancho, height: l.alto });
    }
    for (const o of l.ops) {
      if (o.tipo === 'imagen') {
        const img = await incrustarImagen(doc, o.bytes);
        if (img) page.drawImage(img, { x: o.x, y: o.y, width: o.w, height: o.h });
      } else {
        escribir(page, o, await fuentePdf(o.fuente));
      }
    }
  }
  return doc.save({ useObjectStreams: false });
}

