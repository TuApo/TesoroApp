/**
 * Utilidades puras del escáner en modo cédula con `salida: 'imagenes'`.
 *
 * El diálogo, en ese modo, no arma un PDF: entrega las dos caras sueltas en JPEG
 * para que el servidor (ms-documents `CedulaAmpliadaService`) las ponga en la hoja
 * carta al 150 %. Aquí vive lo que se puede probar sin cámara ni lienzo.
 */

/** Lo que devuelve `DocumentScanDialogComponent` con `modo:'cedula', salida:'imagenes'`. */
export interface CarasCedula {
  frente: File;
  reverso: File;
  /**
   * La persona trae la CONTRASEÑA de la Registraduría (hoja cuadrada con QR), no la cédula.
   * El servidor guarda cada cara tal cual: sin recorte a tarjeta ID-1 ni revisión de la IA.
   */
  contrasena?: boolean;
}

/**
 * Lado mayor de cada cara, en píxeles. A 128,4 mm de ancho (la cédula al 150 %)
 * 1800 px son ~356 ppp: sobra para imprimir y cada JPEG queda en unos cientos de KB
 * en vez de los 1–2 MB del recorte a 2400 px.
 */
export const LADO_MAX_CARA = 1800;

/** Calidad JPEG de cada cara. */
export const CALIDAD_CARA = 0.9;

/**
 * Medidas para reducir una imagen sin deformarla: el lado mayor no pasa de `max`.
 * Nunca agranda y nunca devuelve 0 (una imagen de 1 px sigue siendo de 1 px).
 */
export function medidasAcotadas(ancho: number, alto: number, max: number): { ancho: number; alto: number } {
  const w = Math.max(1, Math.round(Number(ancho) || 0));
  const h = Math.max(1, Math.round(Number(alto) || 0));
  const tope = Math.max(1, Math.round(Number(max) || 0));
  const mayor = Math.max(w, h);
  if (mayor <= tope) return { ancho: w, alto: h };
  const escala = tope / mayor;
  return {
    ancho: Math.max(1, Math.round(w * escala)),
    alto: Math.max(1, Math.round(h * escala)),
  };
}

/**
 * Nombre del archivo de una cara: `cedula_frente.jpg`, `cedula_de_extranjeria_reverso.jpg`.
 * Sin tildes ni símbolos (gestión documental guarda el nombre tal cual) y corto: el
 * backend de documentos rechaza nombres de más de 100 caracteres.
 */
export function nombreArchivoCara(docName: string | null | undefined, cara: 'frente' | 'reverso'): string {
  const base = String(docName ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'documento';
  return `${base}_${cara}.jpg`;
}

/** ¿Lo que cerró el diálogo son las dos caras? (y no un arreglo de PDFs ni `undefined`). */
export function esCarasCedula(valor: unknown): valor is CarasCedula {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return false;
  const v = valor as Record<string, unknown>;
  const esArchivo = (x: unknown) => typeof Blob !== 'undefined' && x instanceof Blob && x.size > 0;
  return esArchivo(v['frente']) && esArchivo(v['reverso']);
}

/** ID-1: 85,6 × 54 mm. */
export const PROPORCION_ID1 = 85.6 / 54;

/**
 * Criterio de encuadre de la cédula en el escáner (2026-11-04: "el mismo criterio que el
 * formulario"): con el documento detectado, ¿se puede disparar? Devuelve el motivo para la
 * persona, o '' si está bien.
 *
 * - forma de cédula: lados en proporción ID-1 (±20 %, deja inclinarla un poco);
 * - no muy lejos: el lado largo ocupa al menos el 60 % del lado corto del cuadro (con video
 *   4K o 1080 la tarjeta queda con resolución de sobra para leer la MRZ);
 * - completa: ninguna esquina pegada al borde del cuadro (se estaría saliendo).
 *
 * `esquinas`: arriba-izq, arriba-der, abajo-der, abajo-izq, en px del video.
 */
export function motivoEncuadreCedula(esquinas: { x: number; y: number }[], ancho: number, alto: number): string {
  if (esquinas.length !== 4 || !ancho || !alto) return 'Buscando el documento…';
  const d = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  const [ai, ad, bd, bi] = esquinas;
  const horiz = (d(ai, ad) + d(bi, bd)) / 2, vert = (d(ai, bi) + d(ad, bd)) / 2;
  const largo = Math.max(horiz, vert), corto = Math.min(horiz, vert);
  if (corto <= 0 || Math.abs(largo / corto / PROPORCION_ID1 - 1) > 0.2) {
    return 'Eso no tiene la forma de una cédula: encuádrela completa, de frente.';
  }
  const margen = Math.min(ancho, alto) * 0.01;
  if (esquinas.some(p => p.x < margen || p.y < margen || p.x > ancho - margen || p.y > alto - margen)) {
    return 'Se sale del cuadro: aleje un poco el documento.';
  }
  if (largo < 0.6 * Math.min(ancho, alto)) return 'Acerque el documento: está muy lejos.';
  return '';
}
