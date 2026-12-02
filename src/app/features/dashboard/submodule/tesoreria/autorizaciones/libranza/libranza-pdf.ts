import jsPDF, { GState } from 'jspdf';
import QRCode from 'qrcode';

import { codigoEjecucion } from '../utiles/codigos';
import { conMiles, fechaCorta } from '../utiles/formato';
import { enlaceDeValidacion } from '../validar-comprobante/enlace-comprobante';

/**
 * Libranza de tesorería en MEDIA HOJA.
 *
 * Una hoja carta se parte en dos mitades iguales (215,9 × 139,7 mm). Por defecto salen las dos
 * en la misma página —el original para la empresa y la copia para el trabajador— con una línea
 * de corte en el medio; con `copias: 'una'` sale solo la mitad de arriba.
 *
 * Qué se conserva de la libranza de siempre (`autorizaciones.service.ts › generatePdf`): la
 * cabecera con el logo y el NIT de la temporal, la tira de número / fecha / asunto, el TEXTO
 * LEGAL de descuento irrevocable (palabra por palabra; solo cambian monto, cuotas y concepto),
 * la rejilla de datos, la firma y el recuadro de la huella.
 *
 * Qué cambia: el asunto ya no es el fijo «Crédito (préstamo)» sino el del concepto, el tamaño
 * es media carta, y ningún texto largo se corta: nombres, centros de costo y observaciones se
 * achican hasta caber y el cuerpo legal baja de tamaño si el nombre lo alarga.
 *
 * `DatosLibranza` es exactamente lo que devuelve `GET /gestion_tesoreria/v2/autorizaciones/{id}/libranza`
 * (CONTRATO-TESORERIA.md §3.3), así que sirve igual para imprimir al autorizar y para reimprimir.
 */

export type TipoOperacionLibranza = 'MERCADO' | 'FERIA' | 'CALAMIDAD' | 'PROGRAMADO' | 'OTRO';

export interface EmpresaLibranza {
  /** `APOYO` | `ALIANZA` | `COMERCIALIZADORA` (decide logo, color y dirección). */
  clave: string;
  razon_social: string;
  nit: string;
}

export interface DatosLibranza {
  /** Id de la transacción (viene del servidor; no se imprime). */
  id?: number | null;
  codigo: string;
  /** Instante ISO o día `YYYY-MM-DD`. */
  fecha_solicitud: string;
  /** Instante en que se autorizó (informativo; la fecha que se imprime es `fecha_solicitud`). */
  autorizado_en?: string | null;
  tipo_operacion: TipoOperacionLibranza | string;
  /** Estado de la autorización (`PENDIENTE`, `EJECUTADA`, `ANULADA`). */
  estado?: string | null;
  /** «Crédito mercado», «Préstamo por calamidad»… Si falta, se deduce del tipo de operación. */
  asunto?: string | null;
  empresa: EmpresaLibranza;
  persona: {
    nombre: string;
    numero_documento: string;
    fecha_ingreso: string | null;
    /** Fecha de ingreso tal como está escrita en tesorería, para cuando no se pudo interpretar. */
    ingreso_texto?: string | null;
    centro_costo: string | null;
  };
  monto: number;
  /** Valor de cada cuota si el servidor lo da (el de nómina): se imprime «de $X». Aquí no se divide nada. */
  valor_cuota?: number | null;
  /** Si el servidor no las manda, se calculan aquí del mismo número que la cifra. */
  monto_letras?: string | null;
  cuotas: number;
  forma_pago?: string | null;
  autorizado_por?: string | null;
  /** Nombre de quien autorizó (si el servidor lo resuelve); sin él se imprime el usuario. */
  autorizado_por_nombre?: string | null;
  sede?: string | null;
  observacion?: string | null;
  /**
   * Datos de la transferencia (solo calamidad con TRANSFERENCIA), siempre enmascarados por el servidor
   * (`••••4521`). Del escritorio puede venir solo `resumen` (texto libre ya enmascarado).
   */
  datos_pago?: {
    banco?: string | null; numero_cuenta?: string | null; celular?: string | null; resumen?: string | null; completo?: boolean | null;
  } | null;
  /** T-A1 (reunión 24-nov): con la libranza reimpresa después de entregar, el código de ejecución (web: el mismo + «-EJ»). */
  codigo_ejecucion?: string | null;
  /** T-A3 (reunión 24-nov): el producto especial que se llevó con el bono de mercado. */
  producto_especial?: ProductoEspecialLibranza | null;
}

/** El producto especial de un bono, tal como lo entrega el servidor con la libranza. */
export interface ProductoEspecialLibranza {
  id: number | null;
  nombre: string;
  categoria?: string | null;
  valor_referencia?: number | null;
  cuotas?: number | null;
  tiene_imagen?: boolean | null;
  imagen_version?: number | null;
  /**
   * R4-T5 (reunión 27-nov, carrito de r4-motor): cada producto del bono. Sin líneas (servidor anterior), la franja sale
   * como siempre con el producto de arriba; con una sola, igual; con varias, una fila por producto.
   */
  lineas?: LineaProductoLibranza[] | null;
}

/** R4-T5: un producto del carrito de productos especiales, tal como lo entrega el servidor con la libranza. */
export interface LineaProductoLibranza {
  linea?: number | null;
  id?: number | null;
  nombre: string;
  categoria?: string | null;
  precio?: number | null;
  precio_redondeado?: number | null;
  cantidad?: number | null;
  valor?: number | null;
  supera_tope?: boolean | null;
  tiene_imagen?: boolean | null;
  imagen_version?: number | null;
}

/** Cuántas filas de productos caben en la franja sin empujar la firma: con más, la última dice «y N más». */
export const MAX_FILAS_PRODUCTOS = 3;

/** Las líneas con nombre (R4-T5); vacío si no hay o si es una sola (entonces la franja sale como siempre). */
export function lineasDelProducto(p: ProductoEspecialLibranza | null | undefined): LineaProductoLibranza[] {
  const l = (p?.lineas ?? []).filter(x => String(x?.nombre ?? '').trim());
  return l.length > 1 ? l : [];
}

/** «Kit spa ×2  ·  Belleza  ·  $180.000» (categoría sin «· prueba»). */
export function textoDeLinea(l: LineaProductoLibranza): string {
  const cantidad = Math.max(1, Math.floor(Number(l.cantidad) || 1));
  const categoria = String(l.categoria ?? '').replace(/\s*·\s*prueba\s*$/i, '').trim();
  const valor = Number(l.valor ?? (Number(l.precio_redondeado ?? l.precio) * cantidad));
  return [`${String(l.nombre).trim()} ×${cantidad}`, categoria,
    Number.isFinite(valor) && valor > 0 ? `$${conMiles(Math.round(valor))}` : ''].filter(Boolean).join('  ·  ');
}

export interface OpcionesLibranza {
  /** `original-y-copia` (por defecto): las dos mitades en la misma hoja. `una`: solo la de arriba. */
  copias?: 'original-y-copia' | 'una';
  /**
   * Qué hacer con el PDF: `descargar` (por defecto), `imprimir` (lo abre con el diálogo de
   * impresión; si el navegador bloquea la ventana, lo descarga) o `ninguna` (solo lo devuelve).
   */
  salida?: 'descargar' | 'imprimir' | 'ninguna';
  /** Logo ya cargado, o `null` para no usar imagen. Sin indicar, se carga el de la empresa. */
  logo?: HTMLImageElement | null;
  /** Solo para pruebas: sin comprimir, el texto queda legible dentro del PDF. */
  comprimir?: boolean;
  /** Código QR del número de autorización junto a la huella (por defecto, sí). */
  qr?: boolean;
  /**
   * Firma hecha en pantalla (T10, modo prueba): PNG `data:` con fondo transparente y el instante ISO en que se firmó.
   * Se estampa sobre la línea de «FIRMA DE AUTORIZACIÓN» y llena la fecha de firma. Sin ella, la línea queda en blanco
   * para firmar a mano, como siempre.
   */
  firma?: {
    imagen: string; fecha?: string | null;
    /** R4-T7: `CONTRATACION` = la firma registrada en contratación (cambia el rótulo de la línea). */
    origen?: string | null;
    /** R4-T8: «Recibió: …» (quién recibió el bono, con o sin carta); sale arriba de la fila de firma. */
    recibio?: string | null;
    /** R4-T7 (huella, apagada por defecto): PNG `data:` que se estampa en el recuadro de la huella. */
    huella?: string | null;
  } | null;
  /** T-A3: la foto del producto especial, ya en JPEG `data:` (fondo blanco). Sin ella el bloque va sin foto. */
  productoImagen?: string | null;
}

/** Cada texto que se escribió, con su posición: permite comprobar que nada se sale de su mitad. */
export interface TextoDibujado {
  texto: string;
  x: number;
  y: number;
  /** 0 = mitad de arriba (original), 1 = mitad de abajo (copia). */
  mitad: number;
}

export interface ResultadoLibranza {
  doc: jsPDF;
  nombreArchivo: string;
  mitades: number;
  textos: TextoDibujado[];
}

/** Medidas de la hoja carta y de cada mitad, en milímetros. */
export const HOJA_CARTA = { ancho: 215.9, alto: 279.4, altoMitad: 139.7 } as const;

const ASUNTOS: Record<string, string> = {
  MERCADO: 'Crédito mercado',
  FERIA: 'Bono feria',
  CALAMIDAD: 'Préstamo por calamidad',
  PROGRAMADO: 'Préstamo programado',
};

/** Concepto tal como va dentro del texto legal («por concepto de …»). */
const CONCEPTOS: Record<string, string> = {
  MERCADO: 'Mercado',
  FERIA: 'Bono feria',
  CALAMIDAD: 'Préstamo por calamidad',
  PROGRAMADO: 'Préstamo programado',
};

/** Dirección de cada temporal. La API no la trae: son las mismas de la libranza de siempre. */
const DIRECCIONES: Record<string, string> = {
  APOYO: 'CRA 2 N 8-156 FACATATIVA',
  ALIANZA: 'Calle 7 N 4-49 MADRID',
  COMERCIALIZADORA: 'CRA 1 N 17-37 BRAZILIA',
};

type Rgb = [number, number, number];
const TINTA: Rgb = [33, 38, 60];
const TINTA2: Rgb = [44, 53, 80];
const CUERPO: Rgb = [49, 58, 77];
const TENUE: Rgb = [107, 114, 128];
const FILETE: Rgb = [210, 216, 226];
const FILETE_SUAVE: Rgb = [232, 236, 242];
const FONDO_CAJA: Rgb = [246, 248, 251];
const ACENTO_AZUL: Rgb = [21, 110, 165];
const ACENTO_VERDE: Rgb = [124, 179, 26];

/**
 * Qué le falta a una libranza para poder imprimirse. Un documento que la persona va a firmar no
 * sale con «$0», sin cuotas, sin nombre o con la empresa equivocada: si falta algo, no se imprime.
 */
export function faltantesDeLibranza(datos: DatosLibranza | null | undefined): string[] {
  if (!datos) return ['los datos de la autorización'];
  const faltan: string[] = [];
  if (!String(datos.codigo ?? '').trim()) faltan.push('el código');
  if (!String(datos.persona?.nombre ?? '').trim()) faltan.push('el nombre');
  if (!String(datos.persona?.numero_documento ?? '').trim()) faltan.push('la cédula');
  if (!(Number(datos.monto) > 0)) faltan.push('el valor');
  if (!(Number(datos.cuotas) >= 1)) faltan.push('las cuotas');
  if (!String(datos.empresa?.razon_social ?? '').trim()) faltan.push('la empresa');
  return faltan;
}

export class LibranzaIncompleta extends Error {
  constructor(readonly faltan: string[]) {
    super(`No se puede imprimir la libranza: falta ${faltan.join(', ')}.`);
    this.name = 'LibranzaIncompleta';
  }
}

/** Asunto de la libranza según el tipo de operación. */
export function asuntoDeLibranza(tipo: string | null | undefined, delServidor?: string | null): string {
  if (delServidor && delServidor.trim()) return delServidor.trim();
  return ASUNTOS[String(tipo ?? '').toUpperCase()] ?? 'Crédito';
}

/** Concepto que se nombra en el texto legal. */
export function conceptoDeLibranza(tipo: string | null | undefined): string {
  return CONCEPTOS[String(tipo ?? '').toUpperCase()] ?? 'Crédito';
}

// ── Monto en letras ─────────────────────────────────────────────────────────────────────────────

const HASTA_29 = ['', 'UN', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ',
  'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISEIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE',
  'VEINTE', 'VEINTIUN', 'VEINTIDOS', 'VEINTITRES', 'VEINTICUATRO', 'VEINTICINCO', 'VEINTISEIS',
  'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
const DECENAS = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
const CENTENAS = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS',
  'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

function hasta999(n: number): string {
  if (n === 100) return 'CIEN';
  const partes: string[] = [];
  const centena = Math.floor(n / 100);
  const resto = n % 100;
  if (centena) partes.push(CENTENAS[centena]);
  if (resto > 0 && resto < 30) {
    partes.push(HASTA_29[resto]);
  } else if (resto >= 30) {
    const unidad = resto % 10;
    partes.push(unidad ? `${DECENAS[Math.floor(resto / 10)]} Y ${HASTA_29[unidad]}` : DECENAS[Math.floor(resto / 10)]);
  }
  return partes.join(' ');
}

/**
 * `150000` → `CIENTO CINCUENTA MIL PESOS`. En un documento legal la cifra y las letras tienen
 * que decir lo mismo, así que ambas salen siempre del mismo número entero (hasta 999 millones).
 */
export function montoEnLetras(valor: number): string {
  const n = Math.round(Math.abs(Number(valor) || 0));
  if (n === 0) return 'CERO PESOS';
  const millones = Math.floor(n / 1_000_000);
  const miles = Math.floor((n % 1_000_000) / 1000);
  const resto = n % 1000;
  const partes: string[] = [];
  if (millones) partes.push(millones === 1 ? 'UN MILLON' : `${hasta999(millones)} MILLONES`);
  if (miles) partes.push(miles === 1 ? 'MIL' : `${hasta999(miles)} MIL`);
  if (resto) partes.push(hasta999(resto));
  // «UN MILLON DE PESOS», pero «UN MILLON DOSCIENTOS MIL PESOS».
  const de = millones && !miles && !resto ? ' DE' : '';
  return `${partes.join(' ')}${de} ${n === 1 ? 'PESO' : 'PESOS'}`;
}

// ── Logo ────────────────────────────────────────────────────────────────────────────────────────

const logos = new Map<string, Promise<HTMLImageElement | null>>();

/** Logo de la temporal: Apoyo Laboral tiene el suyo; el resto usa el de Tu Alianza (como hoy). */
export function rutaDelLogo(claveEmpresa: string | null | undefined): string {
  return String(claveEmpresa ?? '').toUpperCase().startsWith('APOYO') ? 'logos/Logo_AL.png' : 'logos/Logo_TA.png';
}

function cargarLogo(url: string): Promise<HTMLImageElement | null> {
  let promesa = logos.get(url);
  if (!promesa) {
    promesa = new Promise<HTMLImageElement | null>(resolver => {
      if (typeof Image === 'undefined') { resolver(null); return; }
      const img = new Image();
      img.onload = () => resolver(img);
      // Sin logo la libranza sale igual, con el nombre de la empresa en su lugar.
      img.onerror = () => { logos.delete(url); resolver(null); };
      img.src = url;
    });
    logos.set(url, promesa);
  }
  return promesa;
}

// ── Dibujo ──────────────────────────────────────────────────────────────────────────────────────

/** «1 cuota quincenal» / «3 cuotas quincenales»: el número va concordado (antes salía «3 cuota(s) quincenal»). */
export function cuotasEnTexto(cuotas: number | null | undefined): string {
  const n = Math.max(0, Math.floor(Number(cuotas) || 0));
  return n === 1 ? '1 cuota quincenal' : `${n} cuotas quincenales`;
}

/**
 * Texto del cuerpo legal. Es el de siempre, palabra por palabra: solo cambian nombre, cédula, monto, concepto,
 * cuotas y empresa. Lo único que se corrigió es la concordancia del número de cuotas («3 cuotas quincenales» en
 * vez de «3 cuota(s) quincenal»), que no cambia lo que se autoriza.
 */
export function textoLegal(datos: DatosLibranza): string {
  const monto = Math.round(Number(datos.monto) || 0);
  const letras = String(datos.monto_letras || montoEnLetras(monto)).replace(/\s+/g, ' ').trim().toUpperCase();
  const empresa = (datos.empresa?.razon_social || '').toUpperCase();
  return `Yo, ${datos.persona?.nombre || ''}, mayor de edad, identificado con la cédula de ciudadanía No. `
    + `${datos.persona?.numero_documento || ''}, autorizo expresa e irrevocablemente para que del sueldo, salario, `
    + `prestaciones sociales o de cualquier suma de la que sea acreedor, me sean descontados la cantidad de `
    + `$${conMiles(monto)} (${letras}) por concepto de ${conceptoDeLibranza(datos.tipo_operacion)}, en `
    + `${cuotasEnTexto(datos.cuotas)} del crédito del que soy deudor ante ${empresa}, aún en el evento de `
    + `encontrarme disfrutando de mis licencias o incapacidades.`;
}

function formaDePagoVisible(forma: string | null | undefined, pago?: DatosLibranza['datos_pago']): string {
  const f = String(forma ?? '').trim();
  // Mercado, feria y programado no se entregan en efectivo ni por transferencia: no hay forma de pago.
  if (!f || f.toUpperCase() === 'N/A') return 'No aplica';
  if (f.toUpperCase() === 'EFECTIVO') return 'Efectivo / caja menor';
  if (f.toUpperCase() === 'TRANSFERENCIA') {
    // Lo que mande el servidor, tal cual (ya viene enmascarado): banco y cuenta, o el resumen del escritorio.
    let cuenta = [pago?.banco, pago?.numero_cuenta || pago?.celular].map(x => String(x ?? '').trim()).filter(Boolean).join(' ');
    if (!cuenta) cuenta = String(pago?.resumen ?? '').trim();
    return cuenta ? `Transferencia · ${cuenta}` : 'Transferencia';
  }
  if (f.toUpperCase() === 'NOMINA') return 'Descuento por nómina';
  return f;
}

/**
 * Quién autorizó: el nombre si el servidor lo da. Sin nombre, el usuario; si el usuario es un correo, solo lo de
 * antes de la @: la copia es del trabajador y el correo completo no tiene por qué ir en el papel.
 */
export function responsableVisible(datos: DatosLibranza): string {
  const usuario = String(datos.autorizado_por ?? '').trim().replace(/@.*$/, '');
  const nombre = String(datos.autorizado_por_nombre ?? '').trim();
  const quien = nombre || usuario;
  const sede = datos.sede ? `Oficina ${String(datos.sede).replace(/_/g, ' ')}` : '';
  return [quien, sede].filter(Boolean).join('  ·  ');
}

/** Margen del marco de cada media hoja (mm desde el borde de la hoja y desde la línea de corte). */
const MARCO = 6;

/** Un color de la marca aclarado hacia el blanco (`cuanto` 0 = el color, 1 = blanco). Para fondos suaves. */
function aclarar(c: Rgb, cuanto: number): Rgb {
  return [0, 1, 2].map(i => Math.round(c[i] + (255 - c[i]) * cuanto)) as Rgb;
}

/** El mismo color, más oscuro (para cifras sobre un fondo suave del mismo tono). */
function oscurecer(c: Rgb, cuanto: number): Rgb {
  return [0, 1, 2].map(i => Math.round(c[i] * (1 - cuanto))) as Rgb;
}

function dibujarMitad(
  doc: jsPDF, datos: DatosLibranza, mitad: number, etiqueta: 'ORIGINAL' | 'COPIA',
  logo: HTMLImageElement | null, qr: string | null, textos: TextoDibujado[],
  firma: FirmaEnPdf | null = null, productoImagen: string | null = null,
  recibio: string | null = null, huella: string | null = null,
): void {
  const oy = mitad * HOJA_CARTA.altoMitad;
  const M = 13;
  const MR = HOJA_CARTA.ancho - M;
  const UTIL = HOJA_CARTA.ancho - 2 * M;
  const ARRIBA = oy + MARCO;                           // borde superior del marco
  const ABAJO = oy + HOJA_CARTA.altoMitad - MARCO;     // borde inferior del marco

  const clave = String(datos.empresa?.clave ?? '').toUpperCase();
  const razon = String(datos.empresa?.razon_social ?? '').toUpperCase();
  const nit = String(datos.empresa?.nit ?? '').replace(/^NIT\s*/i, '').trim();
  const acento: Rgb = clave.startsWith('APOYO') || clave.startsWith('COMERCIALIZADORA') ? ACENTO_AZUL : ACENTO_VERDE;

  const tinta = (c: Rgb) => doc.setTextColor(c[0], c[1], c[2]);
  const trazo = (c: Rgb) => doc.setDrawColor(c[0], c[1], c[2]);
  const relleno = (c: Rgb) => doc.setFillColor(c[0], c[1], c[2]);

  /** Escribe y deja constancia de dónde: así una prueba puede comprobar que nada se salió. */
  const escribir = (texto: string | string[], x: number, y: number, opciones?: Record<string, unknown>) => {
    doc.text(texto as any, x, y, opciones as any);
    const lineas = Array.isArray(texto) ? texto : [texto];
    lineas.forEach(t => textos.push({ texto: t, x, y, mitad }));
  };

  /**
   * Escribe en una sola línea sin pasarse de `ancho`: primero baja el tamaño de letra y, si ni
   * con el mínimo cabe, recorta con puntos suspensivos (el dato completo va en el cuerpo legal).
   */
  const escribirAjustado = (texto: string, x: number, y: number, ancho: number, tam: number, tamMin: number,
                            opciones?: Record<string, unknown>) => {
    let t = String(texto ?? '');
    let tamano = tam;
    doc.setFontSize(tamano);
    while (doc.getTextWidth(t) > ancho && tamano > tamMin) {
      tamano = Math.max(tamMin, tamano - 0.4);
      doc.setFontSize(tamano);
    }
    while (doc.getTextWidth(t) > ancho && t.length > 4) {
      t = t.slice(0, -2).trimEnd() + '…';
    }
    escribir(t, x, y, opciones);
  };

  // ── Marco fino de la media hoja: cada mitad se ve como un documento completo al cortarla ──
  trazo(FILETE); doc.setLineWidth(0.3);
  doc.roundedRect(MARCO, ARRIBA, HOJA_CARTA.ancho - 2 * MARCO, ABAJO - ARRIBA, 2.2, 2.2, 'S');
  relleno(acento);
  doc.rect(MARCO + 2.2, ARRIBA, HOJA_CARTA.ancho - 2 * MARCO - 4.4, 1.1, 'F');

  // ── Marca de agua: el logo de la temporal, muy tenue, en el centro de la mitad ──
  if (logo) {
    try {
      doc.setGState(new GState({ opacity: 0.045 }));
      doc.addImage(logo, 'PNG', HOJA_CARTA.ancho / 2 - 48, oy + 46, 96, 35.3);
    } finally {
      doc.setGState(new GState({ opacity: 1 }));
    }
  }

  // ── Cabecera: logo, banda de ORIGINAL / COPIA en color y placa de título ──
  if (logo) {
    doc.addImage(logo, 'PNG', M, ARRIBA + 3.5, 34, 12.5);
  } else {
    tinta(TINTA); doc.setFont('times', 'bold');
    escribirAjustado(razon, M, ARRIBA + 12, 70, 14, 9);
  }
  const banda = etiqueta === 'ORIGINAL' ? 'ORIGINAL  ·  PARA LA EMPRESA' : 'COPIA  ·  PARA EL TRABAJADOR';
  doc.setFont('helvetica', 'bold'); doc.setFontSize(6.4);
  const anchoBanda = doc.getTextWidth(banda) + 7;
  relleno(etiqueta === 'ORIGINAL' ? acento : TINTA2);
  doc.roundedRect(MR - anchoBanda, ARRIBA + 2.4, anchoBanda, 4.8, 2.4, 2.4, 'F');
  doc.setTextColor(255, 255, 255);
  escribir(banda, MR - anchoBanda / 2, ARRIBA + 5.7, { align: 'center' });
  tinta(TINTA); doc.setFont('times', 'bold'); doc.setFontSize(15.5);
  escribir('AUTORIZACIÓN DE LIBRANZA', MR, ARRIBA + 13, { align: 'right' });
  tinta(TINTA2); doc.setFont('helvetica', 'bold');
  escribirAjustado(nit ? `${razon}  ·  NIT ${nit}` : razon, MR, ARRIBA + 17.4, 120, 8, 6.5, { align: 'right' });
  // Sin dirección conocida para esa empresa no se pone la de otra.
  const direccion = DIRECCIONES[clave] ?? '';
  if (direccion) {
    tinta(TENUE); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
    escribir(direccion, MR, ARRIBA + 20.6, { align: 'right' });
  }
  trazo(TINTA); doc.setLineWidth(0.5); doc.line(M, ARRIBA + 22.6, MR, ARRIBA + 22.6);
  trazo(acento); doc.setLineWidth(0.8); doc.line(M, ARRIBA + 23.9, M + 40, ARRIBA + 23.9);

  // ── Tira de datos de la autorización ──
  const mY = ARRIBA + 25.6;
  const mH = 10;
  const cW = UTIL / 3;
  relleno(FONDO_CAJA); trazo(FILETE); doc.setLineWidth(0.2);
  doc.roundedRect(M, mY, UTIL, mH, 1.6, 1.6, 'FD');
  trazo(FILETE_SUAVE);
  doc.line(M + cW, mY + 2, M + cW, mY + mH - 2);
  doc.line(M + 2 * cW, mY + 2, M + 2 * cW, mY + mH - 2);
  const celdaMeta = (i: number, rotulo: string, valor: string) => {
    const cx = M + cW * i + 3.5;
    tinta(TENUE); doc.setFont('helvetica', 'bold'); doc.setFontSize(6.2);
    escribir(rotulo, cx, mY + 3.9);
    tinta(TINTA); doc.setFont('helvetica', 'bold');
    escribirAjustado(valor, cx, mY + 8.1, cW - 6, 9.5, 6.5);
  };
  celdaMeta(0, 'N.º DE AUTORIZACIÓN', datos.codigo || '—');
  celdaMeta(1, 'FECHA DE SOLICITUD', fechaCorta(datos.fecha_solicitud) || '—');
  celdaMeta(2, 'ASUNTO', asuntoDeLibranza(datos.tipo_operacion, datos.asunto));

  // ── Observación (se mide antes del cuerpo: le quita espacio) ──
  const observacion = String(datos.observacion ?? '').replace(/\s+/g, ' ').trim();
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.6);
  let lineasObs: string[] = observacion ? doc.splitTextToSize(`Observación: ${observacion}`, UTIL) : [];
  if (lineasObs.length > 2) {
    lineasObs = lineasObs.slice(0, 2);
    lineasObs[1] = lineasObs[1].replace(/.{0,3}$/, '…');
  }
  let altoObs = lineasObs.length ? lineasObs.length * 3.4 + 1.2 : 0;

  // ── Producto especial (T-A3): una franja con la foto, el nombre, la categoría y el precio ──
  const producto = datos.producto_especial && String(datos.producto_especial.nombre ?? '').trim() ? datos.producto_especial : null;
  // R4-T5: con varios productos, una fila por cada uno (hasta MAX_FILAS_PRODUCTOS; la última dice «y N más»).
  const lineasProducto = lineasDelProducto(producto);
  const filasProducto = Math.min(lineasProducto.length, MAX_FILAS_PRODUCTOS);
  const ALTO_PRODUCTO = !producto ? 0 : filasProducto > 1 ? 6.2 + filasProducto * 3.2 : 13;

  // ── Medidas fijas de lo que va debajo del cuerpo ──
  const FILA_DATOS = 11;          // fecha de ingreso · centro de costo · forma de pago · plazo
  const FILA_MONTO = 11;          // el valor, grande, con sus letras: lo primero que se lee al firmar
  const ALTO_BLOQUE = FILA_DATOS + FILA_MONTO;
  const ALTO_CIERRE = 28;         // «Cordialmente,» + firma | fecha | código QR | huella + código y responsable
  const PIE = 4.2;                // del borde de abajo del marco a la línea del pie
  const limite = ABAJO - PIE - 3; // lo último del cierre queda por encima del pie
  const GAP_A = 2.6;              // cuerpo → bloque de datos
  const GAP_B = 3.6;              // bloque de datos → «Cordialmente,»

  // ── Cuerpo legal, justificado ──
  // El tamaño baja hasta que todo (cuerpo + observación + datos + cierre) quepa en la mitad: un nombre de
  // cuatro palabras no puede empujar la firma fuera de la hoja.
  const cuerpo = textoLegal(datos);
  const inicioCuerpo = mY + mH + 4.8;
  const FACTOR = 1.42;
  let tamCuerpo = 8.8;
  let lineasCuerpo: string[] = [];
  let altoLinea = 0;
  let usado = 0;
  for (const candidato of [8.8, 8.6, 8.4, 8.2, 7.8, 7.4, 7, 6.6, 6.2]) {
    tamCuerpo = candidato;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(tamCuerpo);
    lineasCuerpo = doc.splitTextToSize(cuerpo, UTIL);
    altoLinea = tamCuerpo * FACTOR * 0.352778;
    usado = (lineasCuerpo.length - 1) * altoLinea + 1.6 + altoObs + ALTO_PRODUCTO + GAP_A + ALTO_BLOQUE + GAP_B + ALTO_CIERRE;
    if (inicioCuerpo + usado <= limite) break;
  }
  // Si ni con la letra más pequeña cabe (nombre y observación muy largos), la observación queda en un renglón y
  // los huecos se achican: la firma nunca se monta sobre el pie.
  let falta = Math.max(0, inicioCuerpo + usado - limite);
  if (falta > 0 && lineasObs.length > 1) {
    lineasObs = [lineasObs[0].replace(/.{0,3}$/, '…')];
    altoObs -= 3.4;
    falta = Math.max(0, falta - 3.4);
  }
  const recorte = Math.min(falta, 3.2);
  // Lo que sobra se reparte entre los huecos: la media hoja queda llena y pareja, sin un blanco al final.
  const sobra = Math.max(0, Math.min(16, limite - inicioCuerpo - usado));
  const gapA = GAP_A - recorte / 2 + sobra * 0.3;
  const gapB = GAP_B - recorte / 2 + sobra * 0.35;
  const gapFirma = sobra * 0.35;

  tinta(CUERPO); doc.setFont('helvetica', 'normal'); doc.setFontSize(tamCuerpo);
  doc.setLineHeightFactor(FACTOR);
  doc.text(cuerpo, M, inicioCuerpo, { maxWidth: UTIL, align: 'justify' });
  lineasCuerpo.forEach((linea, i) => textos.push({ texto: linea, x: M, y: inicioCuerpo + i * altoLinea, mitad }));
  doc.setLineHeightFactor(1.15);
  let y = inicioCuerpo + (lineasCuerpo.length - 1) * altoLinea + 1.6;

  if (lineasObs.length) {
    tinta(TINTA2); doc.setFont('helvetica', 'italic'); doc.setFontSize(7.6);
    lineasObs.forEach((linea, i) => escribir(linea, M, y + 3 + i * 3.4));
    y += altoObs;
  }

  if (producto) {
    const pY = y + 1.4;
    const pH = ALTO_PRODUCTO - 2;
    relleno(aclarar(acento, 0.93)); trazo(aclarar(acento, 0.6)); doc.setLineWidth(0.25);
    doc.roundedRect(M, pY, UTIL, pH, 1.6, 1.6, 'FD');
    const lado = pH - 2;
    let xTexto = M + 3;
    if (productoImagen) {
      try {
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(M + 1, pY + 1, lado, lado, 1, 1, 'F');
        doc.addImage(productoImagen, 'JPEG', M + 1, pY + 1, lado, lado);
        xTexto = M + 1 + lado + 3;
      } catch {
        // Una foto dañada no frena la libranza: el bloque sale sin foto.
      }
    }
    const anchoTexto = MR - 3 - xTexto;
    tinta(oscurecer(acento, 0.25)); doc.setFont('helvetica', 'bold'); doc.setFontSize(6);
    if (filasProducto > 1) {
      // R4-T5: varios productos especiales en el mismo bono, uno por fila (la foto es la del primero).
      escribir(`PRODUCTOS ESPECIALES (${lineasProducto.length})`, xTexto, pY + 3.4);
      const mostradas = lineasProducto.length > MAX_FILAS_PRODUCTOS
        ? lineasProducto.slice(0, MAX_FILAS_PRODUCTOS - 1) : lineasProducto;
      mostradas.forEach((l, i) => {
        tinta(TINTA); doc.setFont('helvetica', i === 0 ? 'bold' : 'normal');
        escribirAjustado(textoDeLinea(l), xTexto, pY + 6.8 + i * 3.2, anchoTexto, 7.6, 5.6);
      });
      if (mostradas.length < lineasProducto.length) {
        tinta(TINTA2); doc.setFont('helvetica', 'italic');
        const resto = lineasProducto.length - mostradas.length;
        escribirAjustado(`y ${resto} producto${resto === 1 ? '' : 's'} más (ver el detalle del bono)`, xTexto,
          pY + 6.8 + mostradas.length * 3.2, anchoTexto, 7.2, 5.6);
      }
    } else {
      escribir('PRODUCTO ESPECIAL', xTexto, pY + 3.4);
      tinta(TINTA); doc.setFont('helvetica', 'bold');
      escribirAjustado(String(producto.nombre).trim(), xTexto, pY + 7, anchoTexto, 9, 6.5);
      const detalle = detalleDelProducto(producto);
      if (detalle) {
        tinta(TINTA2); doc.setFont('helvetica', 'normal');
        escribirAjustado(detalle, xTexto, pY + 10, anchoTexto, 7.4, 5.8);
      }
    }
    y += ALTO_PRODUCTO;
  }

  // ── Bloque de datos: una fila de datos y, debajo, el valor destacado sobre el color de la temporal ──
  const gY = y + gapA;
  const gW = UTIL / 4;
  const mtY = gY + FILA_DATOS;
  relleno(aclarar(acento, 0.88));
  doc.roundedRect(M, mtY, UTIL, FILA_MONTO, 1.6, 1.6, 'F');
  doc.rect(M, mtY, UTIL, 2, 'F');                     // la franja empata en recto con la fila de arriba
  trazo(FILETE); doc.setLineWidth(0.2);
  doc.roundedRect(M, gY, UTIL, ALTO_BLOQUE, 1.6, 1.6, 'S');
  trazo(FILETE_SUAVE);
  for (let i = 1; i < 4; i++) doc.line(M + gW * i, gY + 2, M + gW * i, gY + FILA_DATOS - 2);
  const celda = (i: number, rotulo: string, valor: string) => {
    const cx = M + gW * i + 3;
    tinta(TENUE); doc.setFont('helvetica', 'bold'); doc.setFontSize(6);
    escribir(rotulo, cx, gY + 4.1);
    tinta(TINTA); doc.setFont('helvetica', 'bold');
    escribirAjustado(valor, cx, gY + 8.5, gW - 5, 9, 6);
  };
  /**
   * Como `celda`, pero un valor largo (el centro de costo) baja a un segundo renglón antes de
   * recortarse: en un documento que se firma, el dato tiene que leerse entero.
   */
  const celdaEnDosRenglones = (i: number, rotulo: string, valor: string) => {
    const cx = M + gW * i + 3;
    const ancho = gW - 5;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7);
    if (doc.getTextWidth(valor) <= ancho) { celda(i, rotulo, valor); return; }
    tinta(TENUE); doc.setFontSize(6);
    escribir(rotulo, cx, gY + 4.1);
    tinta(TINTA); doc.setFontSize(6.4);
    const lineas: string[] = doc.splitTextToSize(valor, ancho);
    if (lineas.length <= 2) {
      lineas.forEach((l, n) => escribir(l, cx, gY + 7.0 + n * 2.6));
    } else {
      escribir(lineas[0], cx, gY + 7.0);
      escribirAjustado(lineas.slice(1).join(' '), cx, gY + 9.6, ancho, 6.4, 5.5);
    }
  };
  celda(0, 'FECHA DE INGRESO', fechaCorta(datos.persona?.fecha_ingreso) || datos.persona?.ingreso_texto || 'No registrada');
  celdaEnDosRenglones(1, 'CENTRO DE COSTO', datos.persona?.centro_costo || 'No registrado');
  celda(2, 'FORMA DE PAGO', formaDePagoVisible(datos.forma_pago, datos.datos_pago));
  celda(3, 'PLAZO', cuotasEnTexto(datos.cuotas));

  // Valor: la cifra grande a la izquierda; a la derecha, en letras y las cuotas.
  const monto = Math.round(Number(datos.monto) || 0);
  const letras = String(datos.monto_letras || montoEnLetras(monto)).replace(/\s+/g, ' ').trim().toUpperCase();
  tinta(oscurecer(acento, 0.25)); doc.setFont('helvetica', 'bold'); doc.setFontSize(6);
  escribir('VALOR AUTORIZADO', M + 3, mtY + 3.8);
  tinta(oscurecer(acento, 0.35)); doc.setFont('helvetica', 'bold');
  escribirAjustado(`$${conMiles(monto)}`, M + 3, mtY + 9.3, 52, 14, 10);
  const xLetras = M + 60;
  trazo(aclarar(acento, 0.55)); doc.setLineWidth(0.3);
  doc.line(xLetras - 4, mtY + 2.4, xLetras - 4, mtY + FILA_MONTO - 2.4);
  tinta(TINTA); doc.setFont('helvetica', 'bold');
  const letrasMcte = /\bM\s*\/?\s*CTE\b/.test(letras) ? letras : `${letras} M/CTE`;
  escribirAjustado(letrasMcte, xLetras, mtY + 4.9, MR - 3 - xLetras, 9, 6.2);
  const cuota = Number(datos.valor_cuota);
  const detalleCuotas = `En ${cuotasEnTexto(datos.cuotas)}`
    + (Number.isFinite(cuota) && cuota > 0 ? ` de $${conMiles(cuota)}` : '')
    + (Math.floor(Number(datos.cuotas) || 0) === 1 ? ', descontada por nómina' : ', descontadas por nómina');
  tinta(TINTA2); doc.setFont('helvetica', 'normal');
  escribirAjustado(detalleCuotas, xLetras, mtY + 8.9, MR - 3 - xLetras, 7.8, 6);

  // ── Cierre: «Cordialmente,» y la fila de firma | fecha | código | huella ──
  const cY = mtY + FILA_MONTO + gapB + 1.5;
  tinta(CUERPO); doc.setFont('helvetica', 'normal'); doc.setFontSize(8.4);
  escribir('Cordialmente,', M, cY);
  if (recibio) {
    // R4-T8: quién recibió el bono (auditoría de la fiduciaria), a la derecha de «Cordialmente,», sin pisar la firma.
    tinta(TINTA2); doc.setFont('helvetica', 'bold');
    const anchoRecibio = MR - (M + 30);
    escribirAjustado(recibio, M + 30, cY, anchoRecibio, 7.4, 5.4);
  }

  const sY = cY + 2.6 + gapFirma;
  const hW = 18;
  const hH = 18;
  const hX = MR - hW;
  const hY = sY + 2.2;
  const lineaFirma = sY + 10;

  // Firma (columna ancha) …
  tinta(TENUE); doc.setFont('helvetica', 'bold'); doc.setFontSize(6.3);
  escribir(!firma ? 'FIRMA DE AUTORIZACIÓN'
    : firma.origen === 'CONTRATACION' ? 'FIRMA DE AUTORIZACIÓN · firma registrada en contratación'
      : 'FIRMA DE AUTORIZACIÓN · firmada en pantalla', M, sY + 1.2);
  if (firma) {
    // La firma, encima de la línea y sin pasarse de ella: alto máximo 7,6 mm, ancho máximo 66 mm.
    const alto = Math.min(7.6, 66 * firma.alto / Math.max(1, firma.ancho));
    const ancho = alto * firma.ancho / Math.max(1, firma.alto);
    try {
      doc.addImage(firma.imagen, 'PNG', M + 1, lineaFirma - alto - 0.3, ancho, alto);
    } catch {
      // Una imagen dañada no frena la libranza: queda la línea para firmar a mano.
    }
  }
  trazo(TINTA); doc.setLineWidth(0.4); doc.line(M, lineaFirma, M + 68, lineaFirma);
  tinta(TINTA); doc.setFont('helvetica', 'bold');
  escribirAjustado(datos.persona?.nombre || '', M, lineaFirma + 4, 76, 9, 6.2);
  tinta(TENUE); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.8);
  escribir(`C.C. ${datos.persona?.numero_documento || ''}`, M, lineaFirma + 7.6);

  // … fecha de firma …
  const xFecha = M + 82;
  tinta(TENUE); doc.setFont('helvetica', 'bold'); doc.setFontSize(6.3);
  escribir('FECHA DE FIRMA', xFecha, sY + 1.2);
  trazo(TINTA); doc.setLineWidth(0.3);
  doc.line(xFecha, lineaFirma, xFecha + 8, lineaFirma);
  doc.line(xFecha + 11, lineaFirma, xFecha + 19, lineaFirma);
  doc.line(xFecha + 22, lineaFirma, xFecha + 34, lineaFirma);
  tinta(TENUE); doc.setFont('helvetica', 'normal'); doc.setFontSize(7);
  escribir('/', xFecha + 9.5, lineaFirma - 0.6, { align: 'center' });
  escribir('/', xFecha + 20.5, lineaFirma - 0.6, { align: 'center' });
  if (firma?.dia) {
    tinta(TINTA); doc.setFont('helvetica', 'bold'); doc.setFontSize(7.4);
    escribir(firma.dia.d, xFecha + 4, lineaFirma - 0.8, { align: 'center' });
    escribir(firma.dia.m, xFecha + 15, lineaFirma - 0.8, { align: 'center' });
    escribir(firma.dia.a, xFecha + 28, lineaFirma - 0.8, { align: 'center' });
    tinta(TENUE); doc.setFont('helvetica', 'normal');
  }
  doc.setFontSize(5.6);
  escribir('día', xFecha + 4, lineaFirma + 3, { align: 'center' });
  escribir('mes', xFecha + 15, lineaFirma + 3, { align: 'center' });
  escribir('año', xFecha + 28, lineaFirma + 3, { align: 'center' });

  // … código QR de la autorización: con la cámara del celular abre «Validar comprobante» (D4) …
  if (qr) {
    const lado = LADO_QR;
    const qx = hX - 6 - lado;
    doc.addImage(qr, 'PNG', qx, sY + 1.8, lado, lado);
    tinta(TENUE); doc.setFont('helvetica', 'normal'); doc.setFontSize(5.4);
    // El número, debajo y con aire: el lector necesita una franja blanca alrededor del código.
    escribir(datos.codigo || '', qx + lado / 2, sY + 1.8 + lado + 2.8, { align: 'center' });
  }

  // … y huella.
  tinta(TINTA); doc.setFont('helvetica', 'bold'); doc.setFontSize(6.1);
  escribir('HUELLA ÍNDICE', hX + hW / 2, sY + 1.2, { align: 'center' });
  trazo(TINTA); doc.setLineWidth(0.5);
  doc.roundedRect(hX, hY, hW, hH, 1.2, 1.2, 'S');
  if (huella) {
    // R4-T7 (apagada por defecto, FIRMA_HUELLA): la huella tomada con el lector, dentro del recuadro.
    try {
      doc.addImage(huella, 'PNG', hX + 1, hY + 1, hW - 2, hH - 2);
    } catch {
      // Una imagen dañada no frena la libranza: queda el recuadro para la huella en tinta.
    }
  }

  const claveValor = (rotulo: string, valor: string, x: number, yy: number, ancho: number) => {
    tinta(TENUE); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.2);
    escribir(rotulo, x, yy);
    const w = doc.getTextWidth(rotulo);
    tinta(TINTA2); doc.setFont('helvetica', 'bold');
    escribirAjustado(valor, x + w, yy, ancho - w, 7.2, 5.5);
  };
  const anchoInfo = (qr ? hX - 6 - LADO_QR - 4 : hX - 4) - M;
  const ejecucion = codigoEjecucion(datos.codigo, datos.codigo_ejecucion) ?? '';
  claveValor('Código de autorización nómina: ', (datos.codigo || '—') + (ejecucion ? `  ·  ejecución ${ejecucion}` : ''),
    M, lineaFirma + 10.6, anchoInfo);
  claveValor('Responsable administrativo: ', responsableVisible(datos) || '—', M, lineaFirma + 13.8, anchoInfo);

  // ── Pie de la mitad, dentro del marco ──
  tinta(TENUE); doc.setFont('helvetica', 'normal'); doc.setFontSize(6);
  escribir(etiqueta === 'ORIGINAL' ? 'ORIGINAL · Para la empresa' : 'COPIA · Para el trabajador', M, ABAJO - PIE + 1.2);
  escribir(`${razon} · ${datos.codigo || ''}`, MR, ABAJO - PIE + 1.2, { align: 'right' });
}

/** Lado del QR (mm): con el enlace el código es más denso que con solo el número; 17 mm se lee bien con el celular. */
const LADO_QR = 17;

/** La firma en pantalla ya medida, con el día de Bogotá en que se firmó. */
interface FirmaEnPdf {
  imagen: string;
  ancho: number;
  alto: number;
  dia: { d: string; m: string; a: string } | null;
  /** R4-T7: `CONTRATACION` si es la firma registrada en contratación. */
  origen?: string | null;
}

function medirImagen(src: string): Promise<{ ancho: number; alto: number } | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise(resolver => {
    const img = new Image();
    img.onload = () => resolver({ ancho: img.naturalWidth || img.width, alto: img.naturalHeight || img.height });
    img.onerror = () => resolver(null);
    img.src = src;
  });
}

/** Día/mes/año de Bogotá de un instante ISO; null si no se entiende. */
export function diaDeFirma(iso: string | null | undefined): { d: string; m: string; a: string } | null {
  if (!iso) return null;
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return null;
  const partes = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric' })
    .formatToParts(fecha);
  const parte = (t: string) => partes.find(p => p.type === t)?.value ?? '';
  const d = parte('day'), m = parte('month'), a = parte('year');
  return d && m && a ? { d, m, a } : null;
}

async function prepararFirma(firma: OpcionesLibranza['firma']): Promise<FirmaEnPdf | null> {
  if (!firma?.imagen || !firma.imagen.startsWith('data:image/png')) return null;
  const medida = await medirImagen(firma.imagen);
  if (!medida || !medida.ancho || !medida.alto) return null;
  return { imagen: firma.imagen, ancho: medida.ancho, alto: medida.alto, dia: diaDeFirma(firma.fecha), origen: firma.origen ?? null };
}

/** Línea de corte entre las dos mitades, con unas tijeras dibujadas y su rótulo. */
function dibujarCorte(doc: jsPDF): void {
  const y = HOJA_CARTA.altoMitad;
  doc.setDrawColor(150, 156, 168); doc.setLineWidth(0.2);
  doc.setLineDashPattern([1.6, 1.6], 0);
  doc.line(4, y, HOJA_CARTA.ancho - 4, y);
  doc.setLineDashPattern([], 0);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(6);
  const rotulo = 'cortar aquí';
  const anchoTexto = doc.getTextWidth(rotulo);
  const ancho = anchoTexto + 12;
  const x0 = HOJA_CARTA.ancho / 2 - ancho / 2;
  doc.setFillColor(255, 255, 255);
  doc.rect(x0, y - 2, ancho, 4, 'F');
  // Tijeras: dos ojos y dos hojas cruzadas.
  const sx = x0 + 2;
  doc.setDrawColor(110, 116, 128); doc.setLineWidth(0.25);
  doc.circle(sx, y - 0.95, 0.75, 'S');
  doc.circle(sx, y + 0.95, 0.75, 'S');
  doc.line(sx + 0.6, y - 0.55, sx + 4.4, y + 1.1);
  doc.line(sx + 0.6, y + 0.55, sx + 4.4, y - 1.1);
  doc.setTextColor(110, 116, 128);
  doc.text(rotulo, x0 + 7.5, y + 0.8);
}

/**
 * Código QR de la autorización, como imagen. Lleva el ENLACE a «Validar comprobante» con el número
 * (`https://tesoro.tuapo.co/#/…/autorizaciones/validar/MER-…`, sin firma; contrato D4 con tes-back-op):
 * la cámara del celular abre la pantalla y el servidor dice cómo está. Un número con otra forma (no
 * debería pasar) va tal cual, como en las libranzas de antes. Si no se puede generar, sale sin QR.
 */
export async function qrDelCodigo(codigo: string | null | undefined): Promise<string | null> {
  const texto = String(codigo ?? '').trim();
  if (!texto) return null;
  try {
    return await QRCode.toDataURL(enlaceDeValidacion(texto) ?? texto, { margin: 0, width: 328, errorCorrectionLevel: 'M' });
  } catch {
    return null;
  }
}

/**
 * Genera la libranza. Devuelve el documento (y lo que se escribió en él) además de descargarlo
 * o mandarlo a imprimir, para que quien llama pueda reutilizarlo o comprobarlo.
 */
export async function generarLibranza(datos: DatosLibranza, opciones: OpcionesLibranza = {}): Promise<ResultadoLibranza> {
  const faltan = faltantesDeLibranza(datos);
  if (faltan.length) throw new LibranzaIncompleta(faltan);

  const copias = opciones.copias ?? 'original-y-copia';
  const salida = opciones.salida ?? 'descargar';

  const doc = new jsPDF({ format: 'letter', unit: 'mm', orientation: 'portrait', compress: opciones.comprimir ?? true });
  const logo = opciones.logo !== undefined ? opciones.logo : await cargarLogo(rutaDelLogo(datos.empresa?.clave));
  const qr = opciones.qr === false ? null : await qrDelCodigo(datos.codigo);
  const firma = await prepararFirma(opciones.firma);
  const recibio = String(opciones.firma?.recibio ?? '').trim() || null;
  const huella = String(opciones.firma?.huella ?? '').startsWith('data:image/png') ? String(opciones.firma?.huella) : null;
  const textos: TextoDibujado[] = [];

  const productoImagen = opciones.productoImagen ?? null;
  dibujarMitad(doc, datos, 0, 'ORIGINAL', logo, qr, textos, firma, productoImagen, recibio, huella);
  if (copias === 'original-y-copia') {
    dibujarCorte(doc);
    dibujarMitad(doc, datos, 1, 'COPIA', logo, qr, textos, firma, productoImagen, recibio, huella);
  }

  const nombre = (datos.persona?.nombre || 'Empleado').trim().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '');
  const nombreArchivo = `Libranza_${nombre || 'Empleado'}_${datos.codigo || 'sin-codigo'}.pdf`;
  doc.setProperties({ title: `Libranza ${datos.codigo || ''}`.trim(), subject: asuntoDeLibranza(datos.tipo_operacion, datos.asunto) });

  if (salida === 'descargar') {
    descargarLibranza(doc, nombreArchivo);
  } else if (salida === 'imprimir') {
    imprimirLibranza(doc, nombreArchivo);
  }

  return { doc, nombreArchivo, mitades: copias === 'original-y-copia' ? 2 : 1, textos };
}

/** Descarga un PDF de libranza ya generado (lo usa también la vista previa, T-A2). */
export function descargarLibranza(doc: jsPDF, nombreArchivo: string): void {
  doc.save(nombreArchivo);
}

/** Abre un PDF de libranza ya generado con el diálogo de impresión; si el navegador bloquea la ventana, lo descarga. */
export function imprimirLibranza(doc: jsPDF, nombreArchivo: string): void {
  doc.autoPrint();
  const ventana = typeof window !== 'undefined' ? window.open(String(doc.output('bloburl')), '_blank') : null;
  // Ventana bloqueada (o escritorio/APK sin pestañas): la libranza no se pierde, se descarga.
  if (!ventana) doc.save(nombreArchivo);
}

/**
 * «Bicicletas · precio de referencia $899.990». La marca «· prueba» de las categorías cargadas para la reunión no
 * va en un documento que se firma.
 */
export function detalleDelProducto(p: ProductoEspecialLibranza): string {
  const categoria = String(p.categoria ?? '').replace(/\s*·\s*prueba\s*$/i, '').trim();
  const precio = Number(p.valor_referencia);
  const conPrecio = Number.isFinite(precio) && precio > 0 ? `precio de referencia $${conMiles(Math.round(precio))}` : '';
  return [categoria, conPrecio].filter(Boolean).join('  ·  ');
}
