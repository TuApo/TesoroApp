import { ErrorVisible } from '../../autorizaciones/utiles/errores';

/**
 * Achica la foto elegida para un combo antes de subirla: máximo 800 px por lado, JPEG de calidad ~0,82 (o WEBP si
 * el navegador lo sabe hacer y pesa menos). Una foto de celular de 4-8 MB queda en unos 100-200 KB, muy por debajo
 * de los 2 MB que acepta el servidor.
 *
 * Siempre se vuelve a dibujar, aunque ya sea pequeña: así no viajan los datos escondidos de la foto (EXIF, con la
 * ubicación GPS del teléfono) y el servidor recibe solo JPG o WEBP.
 */

/** Lado más largo de la imagen que se sube. */
export const LADO_MAXIMO = 800;
/** Calidad del JPEG (y del WEBP). */
export const CALIDAD_IMAGEN = 0.82;
/** Si aun así pesa más que esto, se intenta una vez con menos calidad. */
const CALIDAD_DE_RESPALDO = 0.6;
/** Lo que se acepta elegir: más que esto ni se intenta leer (el teléfono se quedaría sin memoria). */
export const PESO_MAXIMO_ARCHIVO = 15 * 1024 * 1024;
/** Lo que acepta el servidor. */
export const PESO_MAXIMO_SUBIDA = 2 * 1024 * 1024;

export const MENSAJE_IMAGEN_ILEGIBLE = 'No se pudo leer la imagen. Usa una foto JPG o PNG.';
export const MENSAJE_IMAGEN_MUY_PESADA = 'La foto pesa más de 15 MB. Usa una más liviana.';
export const MENSAJE_IMAGEN_SIN_ACHICAR = 'No se pudo achicar la imagen. Prueba con otra foto.';

/** La imagen ya lista para subir. */
export interface ImagenReducida {
  blob: Blob;
  /** Nombre con la extensión del formato final (el servidor lo ignora; sirve para reconocerla). */
  nombre: string;
  tipo: 'image/jpeg' | 'image/webp';
  ancho: number;
  alto: number;
}

/** Una imagen ya decodificada, lista para dibujarla. */
export interface ImagenDecodificada {
  ancho: number;
  alto: number;
  /** Lo que se pasa a `drawImage` (un `ImageBitmap` o un `<img>`). */
  fuente: unknown;
  /** Suelta la memoria (cierra el bitmap o la URL temporal). */
  cerrar(): void;
}

/** Exporta lo dibujado a un formato; `null` si el navegador no pudo. */
export type Exportar = (tipo: string, calidad: number) => Promise<Blob | null>;

/** Lo que hace falta del navegador. Las pruebas pasan uno de mentira (en node no hay canvas). */
export interface HerramientasImagen {
  decodificar(archivo: Blob): Promise<ImagenDecodificada>;
  /** Dibuja la imagen a ese tamaño, sobre fondo blanco, y devuelve con qué exportarla. */
  dibujar(imagen: ImagenDecodificada, ancho: number, alto: number): Exportar | null;
}

/** Medidas que caben en `maximo` px por lado sin deformar la imagen. Nunca la agranda. */
export function medidasReducidas(ancho: number, alto: number, maximo = LADO_MAXIMO): { ancho: number; alto: number } {
  const a = Math.max(1, Math.round(Number(ancho) || 0));
  const h = Math.max(1, Math.round(Number(alto) || 0));
  const escala = Math.min(1, maximo / Math.max(a, h));
  return { ancho: Math.max(1, Math.round(a * escala)), alto: Math.max(1, Math.round(h * escala)) };
}

/** `IMG_2041.HEIC` + `image/jpeg` → `IMG_2041.jpg`. Sin carpetas, sin caracteres raros y con un largo razonable. */
export function nombreReducido(original: string | null | undefined, tipo: string): string {
  const extension = tipo === 'image/webp' ? 'webp' : 'jpg';
  const base = String(original ?? '')
    .split(/[\\/]/).pop()!
    .replace(/\.[^.]*$/, '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${base || 'imagen'}.${extension}`;
}

/**
 * Lo que se revisa ANTES de leer el archivo: que sea una imagen y que no pese más de 15 MB. Lanza un
 * {@link ErrorVisible} con el texto para la persona.
 */
export function revisarArchivo(archivo: Blob | null | undefined): void {
  if (!archivo || !(archivo.size > 0)) throw new ErrorVisible(MENSAJE_IMAGEN_ILEGIBLE, 'IMAGEN_ILEGIBLE');
  if (archivo.size > PESO_MAXIMO_ARCHIVO) throw new ErrorVisible(MENSAJE_IMAGEN_MUY_PESADA, 'IMAGEN_MUY_PESADA');
  // Algunos teléfonos no dicen el tipo: entonces se intenta leer y, si no se puede, se dice.
  const tipo = (archivo.type ?? '').toLowerCase();
  if (tipo && !tipo.startsWith('image/')) throw new ErrorVisible(MENSAJE_IMAGEN_ILEGIBLE, 'IMAGEN_ILEGIBLE');
}

/**
 * Decodifica la foto, la achica y la exporta. Lanza un {@link ErrorVisible} con un texto sencillo si no se puede
 * (por ejemplo, una foto HEIC del iPhone en Chrome).
 */
export async function reducirImagen(
  archivo: Blob, herramientas: HerramientasImagen = herramientasDelNavegador(),
): Promise<ImagenReducida> {
  revisarArchivo(archivo);

  let imagen: ImagenDecodificada;
  try {
    imagen = await herramientas.decodificar(archivo);
  } catch {
    throw new ErrorVisible(MENSAJE_IMAGEN_ILEGIBLE, 'IMAGEN_ILEGIBLE');
  }
  try {
    if (!(imagen.ancho > 0) || !(imagen.alto > 0)) throw new ErrorVisible(MENSAJE_IMAGEN_ILEGIBLE, 'IMAGEN_ILEGIBLE');
    const { ancho, alto } = medidasReducidas(imagen.ancho, imagen.alto);
    const exportar = herramientas.dibujar(imagen, ancho, alto);
    if (!exportar) throw new ErrorVisible(MENSAJE_IMAGEN_SIN_ACHICAR, 'IMAGEN_SIN_ACHICAR');

    let elegida = await mejorFormato(exportar, CALIDAD_IMAGEN);
    if (elegida && elegida.blob.size > PESO_MAXIMO_SUBIDA) elegida = await mejorFormato(exportar, CALIDAD_DE_RESPALDO);
    if (!elegida || elegida.blob.size > PESO_MAXIMO_SUBIDA) {
      throw new ErrorVisible(MENSAJE_IMAGEN_SIN_ACHICAR, 'IMAGEN_SIN_ACHICAR');
    }
    const nombre = nombreReducido(archivo instanceof File ? archivo.name : null, elegida.tipo);
    return { blob: elegida.blob, nombre, tipo: elegida.tipo, ancho, alto };
  } finally {
    try { imagen.cerrar(); } catch { /* ya estaba suelta */ }
  }
}

/**
 * JPEG siempre; WEBP solo si el navegador de verdad lo hizo (Safari viejo devuelve PNG cuando se le pide WEBP)
 * y pesa menos.
 */
async function mejorFormato(exportar: Exportar, calidad: number): Promise<{ blob: Blob; tipo: 'image/jpeg' | 'image/webp' } | null> {
  const jpeg = await exportarSinFallar(exportar, 'image/jpeg', calidad);
  const webp = await exportarSinFallar(exportar, 'image/webp', calidad);
  const jpegValido = jpeg && jpeg.size > 0 && jpeg.type === 'image/jpeg' ? jpeg : null;
  const webpValido = webp && webp.size > 0 && webp.type === 'image/webp' ? webp : null;
  if (webpValido && (!jpegValido || webpValido.size < jpegValido.size)) return { blob: webpValido, tipo: 'image/webp' };
  return jpegValido ? { blob: jpegValido, tipo: 'image/jpeg' } : null;
}

async function exportarSinFallar(exportar: Exportar, tipo: string, calidad: number): Promise<Blob | null> {
  try {
    return await exportar(tipo, calidad);
  } catch {
    return null;
  }
}

// ── Lo del navegador ────────────────────────────────────────────────────────────────────────────

/** `createImageBitmap` (respeta la orientación de la foto); si no sirve, un `<img>` con una URL temporal. */
async function decodificarEnNavegador(archivo: Blob): Promise<ImagenDecodificada> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
      return { ancho: bitmap.width, alto: bitmap.height, fuente: bitmap, cerrar: () => bitmap.close() };
    } catch {
      /* algunos navegadores no la decodifican así: se prueba con <img> */
    }
  }
  if (typeof Image === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('sin decodificador');
  }
  const url = URL.createObjectURL(archivo);
  try {
    const img = new Image();
    await new Promise<void>((resolver, rechazar) => {
      img.onload = () => resolver();
      img.onerror = () => rechazar(new Error('no decodifica'));
      img.src = url;
    });
    return { ancho: img.naturalWidth, alto: img.naturalHeight, fuente: img, cerrar: () => URL.revokeObjectURL(url) };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

function dibujarEnNavegador(imagen: ImagenDecodificada, ancho: number, alto: number): Exportar | null {
  if (typeof document === 'undefined') return null;
  const lienzo = document.createElement('canvas');
  lienzo.width = ancho;
  lienzo.height = alto;
  const ctx = lienzo.getContext('2d');
  if (!ctx) return null;
  // Fondo blanco: el JPEG no tiene transparencia (sin esto un PNG transparente sale negro) y así la foto se ve
  // igual en el tema claro y en el oscuro.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, ancho, alto);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(imagen.fuente as CanvasImageSource, 0, 0, ancho, alto);
  return (tipo, calidad) => new Promise<Blob | null>(resolver => lienzo.toBlob(b => resolver(b), tipo, calidad));
}

export function herramientasDelNavegador(): HerramientasImagen {
  return { decodificar: decodificarEnNavegador, dibujar: dibujarEnNavegador };
}
