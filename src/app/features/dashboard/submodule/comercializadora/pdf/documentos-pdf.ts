import jsPDF, { GState } from 'jspdf';

import { montoEnLetras } from '../../tesoreria/autorizaciones/libranza/libranza-pdf';
import { Acta, Comprobante, Empresa } from '../servicios/comercializadora-api';
import { conMiles, fechaCorta, fechaHora } from '../utiles/formato';

/**
 * Los dos documentos del flujo de mercancía, en tamaño carta y con aspecto de documento formal:
 *
 *  - **Comprobante de egreso de inventario** (`generarComprobante`): lo que la comercializadora
 *    le entrega a quien transporta. Datos de `comprobante` en la respuesta de registrar o
 *    consultar un envío. Es un egreso de MERCANCÍA, no de dinero: el valor es el del inventario.
 *  - **Acta de recibido** (`generarActa`): lo que la oficina firma al recibir, con las averías y
 *    los faltantes. Datos de `acta` en la respuesta de la recepción o de `GET …/acta`.
 *
 * Diseño (§F7): banda de cabecera con la empresa y su NIT, recuadro con el tipo y el número del
 * documento, sello de estado (ANULADO, CON NOVEDAD, SIN NOVEDAD), datos en una ficha enmarcada,
 * tabla con franjas y encabezado repetido en cada hoja, valor en letras, firmas con nombre,
 * cédula y fecha, y pie con el número y «página n de N». Un comprobante anulado lleva además la
 * marca de agua «ANULADO» en todas las hojas.
 *
 * Se dibujan aquí, en el navegador, con jsPDF y sin ninguna tabla externa: las columnas se
 * reparten a mano y un renglón que no cabe pasa a la hoja siguiente con su encabezado. Ningún
 * texto se sale de su columna: los largos se parten en varias líneas.
 *
 * Devuelven el documento (y cada texto escrito con su página) además de descargarlo o mandarlo a
 * imprimir, para que quien llama —y las pruebas— puedan comprobar lo que salió.
 */

export interface OpcionesDocumento {
  /** `descargar` (por defecto), `imprimir` (abre el diálogo; si el navegador bloquea la ventana, descarga) o `ninguna`. */
  salida?: 'descargar' | 'imprimir' | 'ninguna';
  /** Solo para pruebas: sin comprimir, el texto queda legible dentro del PDF. */
  comprimir?: boolean;
  /** Instante de emisión que se imprime en el pie (por defecto, ahora). Para pruebas. */
  emitido?: Date;
}

export interface TextoDibujado {
  texto: string;
  pagina: number;
  x: number;
  y: number;
}

export interface DocumentoGenerado {
  doc: jsPDF;
  nombreArchivo: string;
  paginas: number;
  textos: TextoDibujado[];
}

/** Hoja carta en milímetros y márgenes. */
export const CARTA = { ancho: 215.9, alto: 279.4, margen: 14 } as const;

type Rgb = [number, number, number];
const TINTA: Rgb = [27, 37, 64];
const CUERPO: Rgb = [49, 58, 77];
const TENUE: Rgb = [107, 114, 128];
const FILETE: Rgb = [205, 211, 222];
const FONDO: Rgb = [243, 245, 249];
const FRANJA: Rgb = [249, 250, 252];
const BLANCO: Rgb = [255, 255, 255];
const ACENTO: Rgb = [11, 107, 88];
const VERDE: Rgb = [11, 107, 88];
const AMBAR: Rgb = [146, 98, 16];
const AMBAR_FONDO: Rgb = [254, 246, 228];
const ROJO: Rgb = [163, 51, 40];

/** Alto de la banda de cabecera (mm). */
const BANDA = 30;

interface Columna {
  titulo: string;
  /** Parte del ancho útil (las fracciones de la tabla suman 1). */
  ancho: number;
  derecha?: boolean;
}

interface Fila {
  celdas: string[];
  /** Fila de total: negrita y filete fuerte arriba. */
  negrita?: boolean;
  /** Fila con novedad (averías o faltantes): fondo ámbar suave. */
  resaltar?: boolean;
}

/** El lienzo: un documento con cursor vertical, salto de página y registro de lo escrito. */
class Lienzo {
  readonly doc: jsPDF;
  readonly textos: TextoDibujado[] = [];
  readonly izq = CARTA.margen;
  readonly der = CARTA.ancho - CARTA.margen;
  readonly util = CARTA.ancho - 2 * CARTA.margen;
  y: number = CARTA.margen;
  private pie = '';
  private emision = '';

  constructor(comprimir: boolean) {
    this.doc = new jsPDF({ format: 'letter', unit: 'mm', orientation: 'portrait', compress: comprimir });
  }

  get pagina(): number { return this.doc.getNumberOfPages(); }

  fijarPie(texto: string, emitido: Date): void {
    this.pie = texto;
    this.emision = `Emitido en TuApo el ${fechaHora(emitido.toISOString())}`;
  }

  tinta(c: Rgb): void { this.doc.setTextColor(c[0], c[1], c[2]); }
  relleno(c: Rgb): void { this.doc.setFillColor(c[0], c[1], c[2]); }
  trazo(c: Rgb, grosor = 0.2): void {
    this.doc.setDrawColor(c[0], c[1], c[2]);
    this.doc.setLineWidth(grosor);
  }

  fuente(estilo: 'normal' | 'bold', tamano: number): void {
    this.doc.setFont('helvetica', estilo);
    this.doc.setFontSize(tamano);
  }

  escribir(texto: string, x: number, y: number, derecha = false): void {
    if (!texto) return;
    this.doc.text(texto, x, y, derecha ? { align: 'right' } : undefined);
    this.textos.push({ texto, pagina: this.pagina, x, y });
  }

  /** Parte un texto para que quepa en `ancho` mm con la fuente actual. */
  partir(texto: string, ancho: number): string[] {
    const limpio = String(texto ?? '').replace(/\s+/g, ' ').trim();
    if (!limpio) return [];
    return this.doc.splitTextToSize(limpio, ancho) as string[];
  }

  /** Si no caben `alto` mm en lo que queda de hoja, pasa a la siguiente. Devuelve `true` si saltó. */
  asegurar(alto: number): boolean {
    if (this.y + alto <= CARTA.alto - CARTA.margen - 10) return false;
    this.doc.addPage('letter', 'portrait');
    this.y = CARTA.margen;
    return true;
  }

  linea(y: number, color: Rgb = FILETE, grosor = 0.2): void {
    this.trazo(color, grosor);
    this.doc.line(this.izq, y, this.der, y);
  }

  /**
   * Pie en todas las hojas (número del documento, emisión y «página n de N») y, si se pide, la
   * marca de agua encima de todo con transparencia (no tapa lo escrito).
   */
  cerrar(marcaDeAgua: string | null): void {
    const total = this.pagina;
    for (let p = 1; p <= total; p++) {
      this.doc.setPage(p);
      this.linea(CARTA.alto - 12, FILETE, 0.2);
      this.fuente('normal', 7.5);
      this.tinta(TENUE);
      this.doc.text(this.pie, this.izq, CARTA.alto - 8);
      this.doc.text(this.emision, CARTA.ancho / 2, CARTA.alto - 8, { align: 'center' });
      this.doc.text(`Página ${p} de ${total}`, this.der, CARTA.alto - 8, { align: 'right' });
      if (marcaDeAgua) {
        this.doc.saveGraphicsState();
        this.doc.setGState(new GState({ opacity: 0.1 }));
        this.fuente('bold', 96);
        this.tinta(ROJO);
        this.doc.text(marcaDeAgua, CARTA.ancho / 2, CARTA.alto / 2 + 20, { align: 'center', angle: 35 });
        this.doc.restoreGraphicsState();
      }
    }
    this.doc.setPage(total);
  }
}

/**
 * Banda oscura con la empresa a la izquierda y, a la derecha, el recuadro blanco con el tipo y el
 * número del documento. Debajo, la fecha de emisión y el sello de estado.
 */
function cabecera(
  l: Lienzo, empresa: Empresa, titulo: string, numero: string, subtitulo: string,
  sello: { texto: string; color: Rgb } | null,
): void {
  const d = l.doc;
  l.relleno(TINTA);
  d.rect(0, 0, CARTA.ancho, BANDA, 'F');
  l.relleno(ACENTO);
  d.rect(0, BANDA, CARTA.ancho, 1.2, 'F');

  // Empresa
  l.fuente('bold', 15);
  l.tinta(BLANCO);
  l.escribir((empresa?.razon_social || 'Comercializadora').toUpperCase(), l.izq, 12);
  l.fuente('normal', 9);
  l.tinta([200, 208, 226]);
  l.escribir(`NIT ${empresa?.nit || '—'}`, l.izq, 18);
  l.escribir(subtitulo, l.izq, 23.5);

  // Recuadro del documento
  const ancho = 74;
  const x = l.der - ancho;
  l.relleno(BLANCO);
  d.roundedRect(x, 5, ancho, 20, 2, 2, 'F');
  l.fuente('bold', 7.5);
  l.tinta(TENUE);
  const lineasTitulo = l.partir(titulo.toUpperCase(), ancho - 6).slice(0, 2);
  // Con una sola línea de título, título y número quedan juntos y centrados en el recuadro.
  const yTitulo = lineasTitulo.length > 1 ? 10 : 12;
  lineasTitulo.forEach((t, i) => l.escribir(t, l.der - 3, yTitulo + i * 3.4, true));
  l.fuente('bold', 13);
  l.tinta(TINTA);
  l.escribir(numero || '—', l.der - 3, lineasTitulo.length > 1 ? 21.5 : 19.5, true);

  l.y = BANDA + 7;
  if (sello) {
    l.fuente('bold', 9);
    const anchoSello = d.getTextWidth(sello.texto) + 8;
    l.trazo(sello.color, 0.5);
    d.roundedRect(l.der - anchoSello, l.y - 4.6, anchoSello, 6.6, 1.5, 1.5, 'S');
    l.tinta(sello.color);
    l.escribir(sello.texto, l.der - 4, l.y, true);
  }
  l.y += 6;
}

/** Ficha enmarcada de «rótulo: valor» en dos columnas; los valores largos se parten. */
function ficha(l: Lienzo, pares: [string, string | null | undefined][]): void {
  const pad = 4;
  const anchoCol = l.util / 2 - pad - 4;
  const filas: { pares: [string, string | null | undefined][]; lineas: string[][]; alto: number }[] = [];
  for (let i = 0; i < pares.length; i += 2) {
    const par = [pares[i], pares[i + 1]].filter(Boolean) as [string, string | null | undefined][];
    l.fuente('bold', 9.5);
    const lineas = par.map(([, valor]) => l.partir(valor || '—', anchoCol));
    filas.push({ pares: par, lineas, alto: 4 + Math.max(...lineas.map(x => x.length)) * 4.3 + 2.5 });
  }
  const altoTotal = filas.reduce((s, f) => s + f.alto, 0) + pad;
  l.asegurar(Math.min(altoTotal, 120));
  l.relleno(FONDO);
  l.trazo(FILETE, 0.2);
  // El marco se dibuja solo si cabe entero en la hoja (con muchísimo texto, la ficha va sin marco).
  const cabeEntera = l.y + altoTotal <= CARTA.alto - CARTA.margen - 10;
  if (cabeEntera) l.doc.roundedRect(l.izq, l.y - 1, l.util, altoTotal, 2, 2, 'FD');
  l.y += pad;
  for (const fila of filas) {
    if (!cabeEntera) l.asegurar(fila.alto);
    fila.pares.forEach(([rotulo], col) => {
      const x = l.izq + pad + col * (l.util / 2);
      l.fuente('normal', 7.2);
      l.tinta(TENUE);
      l.escribir(rotulo.toUpperCase(), x, l.y);
      l.fuente('bold', 9.5);
      l.tinta(CUERPO);
      fila.lineas[col].forEach((texto, n) => l.escribir(texto, x, l.y + 4.3 + n * 4.3));
    });
    l.y += fila.alto;
  }
  l.y += 4;
}

/** Encabezado oscuro; un título que no cabe en su columna se parte en dos líneas (nunca pisa al vecino). */
function encabezadoTabla(l: Lienzo, columnas: Columna[]): void {
  l.fuente('bold', 7.2);
  const titulos = columnas.map(c => l.partir(c.titulo.toUpperCase(), c.ancho * l.util - 3.6).slice(0, 2));
  const lineas = Math.max(1, ...titulos.map(t => t.length));
  const alto = 4.3 + lineas * 3.2;
  l.relleno(TINTA);
  l.doc.rect(l.izq, l.y, l.util, alto, 'F');
  l.tinta(BLANCO);
  let x = l.izq;
  columnas.forEach((c, i) => {
    const ancho = c.ancho * l.util;
    titulos[i].forEach((t, k) => l.escribir(t, c.derecha ? x + ancho - 1.8 : x + 1.8, l.y + 4.8 + k * 3.2, !!c.derecha));
    x += ancho;
  });
  l.y += alto;
}

/** Tabla con franjas y salto de página: el encabezado se repite en cada hoja. */
function tabla(l: Lienzo, columnas: Columna[], filas: Fila[]): void {
  l.asegurar(22);
  encabezadoTabla(l, columnas);
  filas.forEach((fila, n) => {
    l.fuente(fila.negrita ? 'bold' : 'normal', 9);
    const partes = fila.celdas.map((texto, i) => l.partir(texto, columnas[i].ancho * l.util - 3.6));
    const alto = Math.max(1, ...partes.map(p => p.length)) * 4.1 + 3.4;
    if (l.asegurar(alto)) encabezadoTabla(l, columnas);
    const fondo: Rgb | null = fila.resaltar ? AMBAR_FONDO : (fila.negrita ? FONDO : (n % 2 === 1 ? FRANJA : null));
    if (fondo) {
      l.relleno(fondo);
      l.doc.rect(l.izq, l.y, l.util, alto, 'F');
    }
    if (fila.negrita) l.linea(l.y, TINTA, 0.5);
    l.fuente(fila.negrita ? 'bold' : 'normal', 9);
    l.tinta(fila.negrita ? TINTA : CUERPO);
    let x = l.izq;
    partes.forEach((lineas, i) => {
      const ancho = columnas[i].ancho * l.util;
      lineas.forEach((texto, k) => l.escribir(texto, columnas[i].derecha ? x + ancho - 1.8 : x + 1.8, l.y + 4.6 + k * 4.1, !!columnas[i].derecha));
      x += ancho;
    });
    l.y += alto;
    l.linea(l.y);
  });
  l.y += 5;
}

function parrafo(l: Lienzo, rotulo: string, texto: string | null | undefined, enfasis = false): void {
  l.fuente(enfasis ? 'bold' : 'normal', 9.5);
  const lineas = l.partir(texto || '', l.util);
  if (!lineas.length) return;
  l.asegurar(6 + lineas.length * 4.3);
  l.fuente('normal', 7.2);
  l.tinta(TENUE);
  l.escribir(rotulo.toUpperCase(), l.izq, l.y);
  l.fuente(enfasis ? 'bold' : 'normal', 9.5);
  l.tinta(enfasis ? TINTA : CUERPO);
  lineas.forEach((t, n) => l.escribir(t, l.izq, l.y + 4.5 + n * 4.3));
  l.y += 7 + lineas.length * 4.3;
}

/** Fila de cifras grandes en recuadros (el resumen del acta). */
function cifras(l: Lienzo, items: { rotulo: string; valor: string; color?: Rgb }[]): void {
  const alto = 15;
  l.asegurar(alto + 4);
  const hueco = 3;
  const ancho = (l.util - hueco * (items.length - 1)) / items.length;
  items.forEach((c, i) => {
    const x = l.izq + i * (ancho + hueco);
    l.relleno(FONDO);
    l.trazo(c.color ?? FILETE, c.color ? 0.5 : 0.2);
    l.doc.roundedRect(x, l.y, ancho, alto, 2, 2, 'FD');
    l.fuente('normal', 7);
    l.tinta(TENUE);
    l.escribir(c.rotulo.toUpperCase(), x + 3, l.y + 4.8);
    l.fuente('bold', 14);
    l.tinta(c.color ?? TINTA);
    l.escribir(c.valor, x + 3, l.y + 12);
  });
  l.y += alto + 6;
}

/** Dos firmas al pie del documento (siempre juntas en la misma hoja), con nombre, cédula y fecha. */
function firmas(l: Lienzo, izquierda: [string, string], derecha: [string, string]): void {
  l.asegurar(44);
  l.y += 20;
  const ancho = l.util / 2 - 10;
  const lados: [[string, string], number][] = [[izquierda, l.izq], [derecha, l.izq + l.util / 2 + 10]];
  for (const [[rotulo, nombre], x] of lados) {
    l.trazo(TINTA, 0.35);
    l.doc.line(x, l.y, x + ancho, l.y);
    l.fuente('bold', 8.5);
    l.tinta(TINTA);
    l.escribir(rotulo, x, l.y + 4.5);
    l.fuente('normal', 8.2);
    l.tinta(TENUE);
    const lineas = l.partir(nombre ? `Nombre: ${nombre}` : 'Nombre:', ancho);
    if (lineas.length) l.escribir(lineas[0], x, l.y + 9);
    l.escribir('C.C.: ______________________', x, l.y + 13.5);
    l.escribir('Fecha: ____ / ____ / ________', x, l.y + 18);
  }
  l.y += 22;
}

function entregar(l: Lienzo, nombreArchivo: string, titulo: string, opciones: OpcionesDocumento, marcaDeAgua: string | null): DocumentoGenerado {
  l.cerrar(marcaDeAgua);
  l.doc.setProperties({ title: titulo, subject: titulo, creator: 'TuApo' });
  const salida = opciones.salida ?? 'descargar';
  if (salida === 'descargar') {
    l.doc.save(nombreArchivo);
  } else if (salida === 'imprimir') {
    l.doc.autoPrint();
    const ventana = typeof window !== 'undefined' ? window.open(String(l.doc.output('bloburl')), '_blank') : null;
    // Ventana bloqueada (o escritorio/APK sin pestañas): el documento no se pierde, se descarga.
    if (!ventana) l.doc.save(nombreArchivo);
  }
  return { doc: l.doc, nombreArchivo, paginas: l.pagina, textos: l.textos };
}

function nombreSeguro(texto: string): string {
  return String(texto || '').replace(/[^\p{L}\p{N}-]+/gu, '_').replace(/^_|_$/g, '') || 'documento';
}

/**
 * Quién firma: el NOMBRE de la persona si el servidor lo trae (`*_por_nombre`, aditivo, L-T-C1b), solo. Sin nombre, el
 * usuario con que quedó registrado y, si es un correo, solo lo de antes de la @ (igual que la libranza, Ajuste 9b):
 * el correo completo no tiene por qué ir en el papel.
 */
export function quienFirma(nombre: string | null | undefined, usuario: string | null | undefined): string {
  const n = String(nombre ?? '').trim();
  if (n) return n;
  return String(usuario ?? '').trim().replace(/@.*$/, '');
}

/**
 * La fecha del documento con su hora: «13/11/2026 9:00 a. m.». Sin hora, la fecha sola. Si el día del documento y el
 * del registro no coinciden (no debería pasar), se dejan los dos para no esconder ninguno.
 */
export function fechaConHora(dia: string | null | undefined, instante: string | null | undefined): string {
  const fecha = fechaCorta(dia);
  if (!instante) return fecha;
  const conHora = fechaHora(instante);
  if (!fecha || fechaCorta(instante) === fecha) return conHora;
  return `${fecha}  (registrado el ${conHora})`;
}

/** `$ 1.630.000` y, en letras, `UN MILLON SEISCIENTOS TREINTA MIL PESOS M/CTE.` */
export function valorEnLetras(valor: number): string {
  return `${montoEnLetras(Math.trunc(Number(valor) || 0))} M/CTE.`;
}

/** Comprobante de egreso de inventario de un envío. */
export function generarComprobante(datos: Comprobante, opciones: OpcionesDocumento = {}): DocumentoGenerado {
  const l = new Lienzo(opciones.comprimir ?? true);
  l.fijarPie(`${datos.empresa?.razon_social || ''} · ${datos.numero}`, opciones.emitido ?? new Date());
  const anulado = datos.estado === 'ANULADO';
  cabecera(l, datos.empresa, datos.titulo || 'Comprobante de egreso de inventario', datos.numero,
    'Egreso de mercancía a oficinas · no es un comprobante de dinero',
    anulado ? { texto: 'ANULADO', color: ROJO } : { texto: 'EGRESO DE INVENTARIO', color: ACENTO });

  ficha(l, [
    ['Fecha del envío', fechaConHora(datos.fecha, datos.enviado_en) || '—'],
    ['Origen', datos.origen || 'Comercializadora'],
    ['Oficina destino', `${datos.destino?.nombre || '—'}${datos.destino?.destino ? ' · sede ' + datos.destino.destino.replace(/_/g, ' ') : ''}`],
    ['Encargado de la oficina', [datos.destino?.encargado_nombre, datos.destino?.encargado_correo].filter(Boolean).join(' · ') || 'Sin encargado registrado'],
    ['Registró el envío', quienFirma(datos.enviado_por_nombre, datos.enviado_por) || '—'],
    ['Unidades · renglones', `${conMiles(datos.total_unidades)} unidades · ${conMiles((datos.items ?? []).length)} renglones`],
  ]);

  tabla(l, [
    { titulo: '#', ancho: 0.06 },
    { titulo: 'Código', ancho: 0.19 },
    { titulo: 'Producto', ancho: 0.35 },
    { titulo: 'Cantidad', ancho: 0.1, derecha: true },
    { titulo: 'Valor unitario', ancho: 0.15, derecha: true },
    { titulo: 'Subtotal', ancho: 0.15, derecha: true },
  ], [
    ...(datos.items ?? []).map(i => ({
      celdas: [String(i.linea), i.sku, i.nombre, conMiles(i.cantidad), `$ ${conMiles(i.valor_unitario)}`, `$ ${conMiles(i.subtotal)}`],
    })),
    { celdas: ['', '', 'TOTAL', conMiles(datos.total_unidades), '', `$ ${conMiles(datos.total)}`], negrita: true },
  ]);

  parrafo(l, 'Valor de la mercancía en letras', valorEnLetras(datos.total), true);
  parrafo(l, 'Observación', datos.observacion);
  parrafo(l, 'Para la oficina',
    'Al recibir esta mercancía regístrela en TuApo (Comercializadora › Recepción) con la cantidad recibida de cada producto, '
    + 'las averías (por ejemplo, un paquete roto) y los faltantes. Con ese registro se genera el acta de recibido, que se envía '
    + 'a la comercializadora, y lo recibido en buen estado entra al inventario de la oficina.');
  firmas(l, ['Entrega (comercializadora)', quienFirma(datos.enviado_por_nombre, datos.enviado_por)],
    ['Recibe para transporte / oficina', datos.destino?.encargado_nombre || datos.destino?.nombre || '']);

  return entregar(l, `Comprobante_egreso_${nombreSeguro(datos.numero)}.pdf`, `${datos.titulo || 'Comprobante de egreso de inventario'} ${datos.numero}`,
    opciones, anulado ? 'ANULADO' : null);
}

/** Acta de recibido de un envío, con averías y faltantes por renglón. */
export function generarActa(datos: Acta, opciones: OpcionesDocumento = {}): DocumentoGenerado {
  const l = new Lienzo(opciones.comprimir ?? true);
  l.fijarPie(`${datos.empresa?.razon_social || ''} · ${datos.numero}`, opciones.emitido ?? new Date());
  cabecera(l, datos.empresa, datos.titulo || 'Acta de recibido de mercancía', datos.numero,
    `Recepción en la oficina del envío ${datos.envio?.numero || '—'}`,
    datos.con_novedad ? { texto: 'CON NOVEDAD', color: AMBAR } : { texto: 'SIN NOVEDAD', color: VERDE });

  ficha(l, [
    ['Fecha de recepción', fechaConHora(datos.fecha, datos.recibido_en) || '—'],
    ['Oficina que recibe', `${datos.oficina?.nombre || '—'}${datos.oficina?.destino ? ' · sede ' + datos.oficina.destino.replace(/_/g, ' ') : ''}`],
    ['Recibió', quienFirma(datos.recibido_por_nombre, datos.recibido_por) || '—'],
    ['Envío', `${datos.envio?.numero || '—'} del ${fechaCorta(datos.envio?.fecha) || '—'}`],
    ['Enviado por', quienFirma(datos.envio?.enviado_por_nombre, datos.envio?.enviado_por) || '—'],
    ['Valor recibido en buen estado', `$ ${conMiles(datos.totales?.valor_recibido ?? 0)}`],
  ]);

  const t = datos.totales;
  cifras(l, [
    { rotulo: 'Enviadas', valor: conMiles(t?.enviadas ?? 0) },
    { rotulo: 'Recibidas', valor: conMiles(t?.recibidas ?? 0) },
    { rotulo: 'Averías', valor: conMiles(t?.averias ?? 0), color: (t?.averias ?? 0) > 0 ? AMBAR : undefined },
    { rotulo: 'Faltantes', valor: conMiles(t?.faltantes ?? 0), color: (t?.faltantes ?? 0) > 0 ? AMBAR : undefined },
    { rotulo: 'Al inventario', valor: conMiles(t?.en_buen_estado ?? 0), color: VERDE },
  ]);

  tabla(l, [
    // Anchos medidos con la fuente del PDF: el código «PRD-AAMMDD-NNNN» y los títulos caben sin partir palabras.
    { titulo: 'Código', ancho: 0.16 },
    { titulo: 'Producto', ancho: 0.22 },
    { titulo: 'Enviadas', ancho: 0.09, derecha: true },
    { titulo: 'Recibidas', ancho: 0.095, derecha: true },
    { titulo: 'Averías', ancho: 0.08, derecha: true },
    { titulo: 'Faltantes', ancho: 0.097, derecha: true },
    { titulo: 'Buen estado', ancho: 0.08, derecha: true },
    { titulo: 'Observación', ancho: 0.178 },
  ], [
    ...(datos.items ?? []).map(i => ({
      celdas: [i.sku, i.nombre, conMiles(i.cantidad_enviada), conMiles(i.cantidad_recibida), conMiles(i.averias),
        conMiles(i.faltantes), conMiles(i.en_buen_estado), i.observacion || ''],
      resaltar: (Number(i.averias) || 0) > 0 || (Number(i.faltantes) || 0) > 0,
    })),
    { celdas: ['', 'TOTAL', conMiles(t?.enviadas ?? 0), conMiles(t?.recibidas ?? 0), conMiles(t?.averias ?? 0),
      conMiles(t?.faltantes ?? 0), conMiles(t?.en_buen_estado ?? 0), ''], negrita: true },
  ]);

  parrafo(l, 'Observación de la oficina', datos.observacion);
  parrafo(l, 'Constancia',
    'La oficina deja constancia de haber recibido la mercancía relacionada, en las cantidades y el estado indicados. '
    + 'Lo recibido en buen estado queda en el inventario de la oficina; las averías y los faltantes quedan registrados '
    + 'en esta acta para que la comercializadora los revise y reponga.');
  if (datos.correo?.destinatario) {
    parrafo(l, 'Copia del acta', `Esta acta se remite por correo a la comercializadora: ${datos.correo.destinatario}.`);
  }
  firmas(l, ['Recibe (oficina)', quienFirma(datos.recibido_por_nombre, datos.recibido_por)],
    ['Entrega (transporte / comercializadora)', quienFirma(datos.envio?.enviado_por_nombre, datos.envio?.enviado_por)]);

  return entregar(l, `Acta_recibido_${nombreSeguro(datos.numero)}.pdf`, `${datos.titulo || 'Acta de recibido de mercancía'} ${datos.numero}`,
    opciones, null);
}
