/**
 * Control local de la imagen de huella. El servidor decide con SourceAFIS (`CalidadHuella`:
 * 10 minucias, 5 % de color), que no corre aquí. Esto es una ESTIMACIÓN para avisar antes
 * de que la persona se vaya: adelgaza crestas y cuenta terminaciones y bifurcaciones. No
 * reemplaza el 422 del servidor; ese llega a la bandeja como «volver a capturar».
 */
export const MIN_MINUCIAS_SERVIDOR = 10;
const MAX_PCT_COLOR = 5;
const UMBRAL_CANAL = 24;

export interface ControlHuella {
  aceptable: boolean;
  /** Clave del motivo, para la pantalla. */
  motivo: 'color' | 'sin-crestas' | null;
  pctColor: number;
  minuciasEstimadas: number;
}

export function porcentajeColor(rgba: Uint8ClampedArray, ancho: number, alto: number): number {
  let n = 0;
  let color = 0;
  for (let y = 0; y < alto; y += 2) {
    for (let x = 0; x < ancho; x += 2) {
      const i = (y * ancho + x) * 4;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) > UMBRAL_CANAL) color++;
      n++;
    }
  }
  return n ? (100 * color) / n : 0;
}

/** Binariza por umbral local (cresta oscura = 1). Bloques sin contraste son fondo. */
function binarizar(rgba: Uint8ClampedArray, w: number, h: number, bloque = 16): Uint8Array {
  const gris = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) gris[i] = (rgba[i * 4] * 77 + rgba[i * 4 + 1] * 150 + rgba[i * 4 + 2] * 29) >> 8;
  const out = new Uint8Array(w * h);
  for (let by = 0; by < h; by += bloque) {
    for (let bx = 0; bx < w; bx += bloque) {
      let min = 255, max = 0, suma = 0, n = 0;
      for (let y = by; y < Math.min(by + bloque, h); y++) {
        for (let x = bx; x < Math.min(bx + bloque, w); x++) {
          const v = gris[y * w + x];
          min = Math.min(min, v); max = Math.max(max, v); suma += v; n++;
        }
      }
      if (max - min < 40) continue;
      const u = suma / n;
      for (let y = by; y < Math.min(by + bloque, h); y++) {
        for (let x = bx; x < Math.min(bx + bloque, w); x++) if (gris[y * w + x] < u) out[y * w + x] = 1;
      }
    }
  }
  return out;
}

/** Adelgazamiento de Zhang-Suen: deja crestas de 1 píxel. */
function adelgazar(img: Uint8Array, w: number, h: number): void {
  let cambio = true;
  let vueltas = 0;
  const marcar: number[] = [];
  while (cambio && vueltas++ < 30) {
    cambio = false;
    for (let paso = 0; paso < 2; paso++) {
      marcar.length = 0;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          if (!img[i]) continue;
          const p = [img[i - w], img[i - w + 1], img[i + 1], img[i + w + 1], img[i + w], img[i + w - 1], img[i - 1], img[i - w - 1]];
          const b = p.reduce((s, v) => s + v, 0);
          if (b < 2 || b > 6) continue;
          let a = 0;
          for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) a++;
          if (a !== 1) continue;
          const [p2, , p4, , p6, , p8] = p;
          if (paso === 0 ? (p2 * p4 * p6 || p4 * p6 * p8) : (p2 * p4 * p8 || p2 * p6 * p8)) continue;
          marcar.push(i);
        }
      }
      if (marcar.length) cambio = true;
      for (const i of marcar) img[i] = 0;
    }
  }
}

/** Número de cruce: 1 = terminación, 3 = bifurcación. Se ignoran borde y minucias pegadas (ruido). */
export function estimarMinucias(rgba: Uint8ClampedArray, w: number, h: number): number {
  const img = binarizar(rgba, w, h);
  adelgazar(img, w, h);
  const margen = 12;
  const halladas: [number, number][] = [];
  for (let y = margen; y < h - margen; y++) {
    for (let x = margen; x < w - margen; x++) {
      const i = y * w + x;
      if (!img[i]) continue;
      const p = [img[i - w], img[i - w + 1], img[i + 1], img[i + w + 1], img[i + w], img[i + w - 1], img[i - 1], img[i - w - 1]];
      let cn = 0;
      for (let k = 0; k < 8; k++) cn += Math.abs(p[k] - p[(k + 1) % 8]);
      cn /= 2;
      if (cn !== 1 && cn !== 3) continue;
      if (halladas.some(([a, b]) => Math.abs(a - x) < 6 && Math.abs(b - y) < 6)) continue;
      halladas.push([x, y]);
    }
  }
  return halladas.length;
}

export function controlarHuella(rgba: Uint8ClampedArray, ancho: number, alto: number): ControlHuella {
  const pctColor = porcentajeColor(rgba, ancho, alto);
  if (pctColor > MAX_PCT_COLOR) return { aceptable: false, motivo: 'color', pctColor, minuciasEstimadas: 0 };
  const minuciasEstimadas = estimarMinucias(rgba, ancho, alto);
  const aceptable = minuciasEstimadas >= MIN_MINUCIAS_SERVIDOR;
  return { aceptable, motivo: aceptable ? null : 'sin-crestas', pctColor, minuciasEstimadas };
}

/** Lo mismo desde un data URL (lo que entregan todas las estrategias de captura). */
export async function controlarHuellaDataUrl(dataUrl: string): Promise<ControlHuella> {
  const img = await new Promise<HTMLImageElement>((ok, mal) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => mal(new Error('La imagen de la huella no se pudo leer.'));
    i.src = dataUrl;
  });
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  return controlarHuella(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
}
