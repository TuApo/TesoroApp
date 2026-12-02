/**
 * COPIA de Tu-Apo-Web (form-vacancies-v2/encuadre-documento.ts): el escáner de cédula de
 * Contratación usa EXACTAMENTE el mismo criterio que el formulario de vacantes. Si se cambia uno,
 * cambiar el otro.
 *
 * ¿Está la cédula bien puesta en el recuadro? (pedido 2026-11-04: "que no se pueda tomar la
 * foto hasta que la imagen del documento quede bien en el recuadro; no debe ser perfecto pero
 * tampoco que quede muy lejos el borde del documento").
 *
 * Mira, en el cuadro de video, una franja alrededor de cada lado del recuadro y busca ahí un
 * BORDE: una línea de contraste casi paralela al lado que recorre la mayor parte de él. Un borde
 * cuenta si el borde está desde un poco por fuera ({@link TOL_FUERA}) hasta bastante por dentro
 * ({@link TOL_DENTRO}) del recuadro: la tarjeta puede quedar entre ~72 % y ~116 % del recuadro.
 *
 * Lo que distingue el borde de un renglón de texto, de la mano o de la mesa: el borde es una
 * RECTA que recorre el lado (se busca la recta, con hasta ±6° de giro, que más muestras tiene
 * sobre borde; debe cubrir {@link APOYO_MIN} del lado aunque un dedo tape un tramo).
 *
 * Puro: sin DOM ni Angular. Se prueba con imágenes sintéticas en `encuadre-documento.spec.ts`.
 */

/** Hasta dónde puede salirse el borde del recuadro, en fracción del lado perpendicular. */
export const TOL_FUERA = 0.08;
/** Hasta dónde puede quedar adentro. */
export const TOL_DENTRO = 0.14;
/**
 * Fracción del lado con borde sobre una misma recta. Tres lados deben llegar a {@link APOYO_MIN} y
 * el cuarto a {@link APOYO_CUARTO} (un dedo puede tapar parte de un lado). Calibrado el 2026-11-04
 * con 56 fotos reales del formulario (pasan 42; con los 4 lados al 60 % pasaban 31) y 10 escenas
 * sintéticas (10 bien: muy lejos, muy cerca, corrida, sin tarjeta y clara sobre blanco NO pasan).
 */
export const APOYO_MIN = 0.55;
export const APOYO_CUARTO = 0.25;

export interface Rect { x: number; y: number; w: number; h: number; }

export interface Encuadre {
  /** arriba, derecha, abajo, izquierda: lado con borde suficiente ({@link APOYO_MIN}). */
  lados: [boolean, boolean, boolean, boolean];
  /** Fracción del lado con borde recto (0-1), mismo orden. */
  apoyo: [number, number, number, number];
  ok: boolean;
}

/**
 * @param gris luminancia (0-255) de una imagen `w`×`h`
 * @param guia el recuadro en coordenadas de esa imagen
 */
export function evaluarEncuadre(gris: Float32Array, w: number, h: number, guia: Rect): Encuadre {
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  let maxMag = 0;
  const mags: number[] = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = gris[i - w - 1], b = gris[i - w], c = gris[i - w + 1];
      const d = gris[i - 1], f = gris[i + 1];
      const g = gris[i + w - 1], hh = gris[i + w], k = gris[i + w + 1];
      const sx = (c + 2 * f + k) - (a + 2 * d + g);
      const sy = (g + 2 * hh + k) - (a + 2 * b + c);
      gx[i] = sx; gy[i] = sy;
      const m = Math.abs(sx) + Math.abs(sy);
      if (m > maxMag) maxMag = m;
      if ((x + y) % 7 === 0) mags.push(m);
    }
  }
  mags.sort((p, q) => p - q);
  // Umbral: por encima del grano del sensor y de un mínimo absoluto, con techo: en fotos con
  // mucha textura (tela, madera) el percentil subía tanto que el borde de la tarjeta no pasaba.
  const umbral = Math.min(110, Math.max(30, (mags[Math.floor(mags.length * 0.75)] ?? 0) * 1.5));

  const lado = (cual: 0 | 1 | 2 | 3): number => {
    const horizontal = cual === 0 || cual === 2;             // borde de arriba/abajo
    const largo = horizontal ? guia.w : guia.h;               // a lo largo del lado
    const ancho = horizontal ? guia.h : guia.w;               // perpendicular
    const desde = horizontal ? guia.x : guia.y;
    // Línea del recuadro y sentido "hacia adentro" de la tarjeta.
    const linea = cual === 0 ? guia.y : cual === 2 ? guia.y + guia.h : cual === 3 ? guia.x : guia.x + guia.w;
    const adentro = cual === 0 || cual === 3 ? 1 : -1;
    const ini = Math.round(linea - adentro * TOL_FUERA * ancho);   // empieza afuera
    const pasos = Math.round((TOL_FUERA + TOL_DENTRO) * ancho);

    // Mapa de borde de la franja: muestra t (cada 2 px a lo largo del 84 % central; las esquinas
    // redondeadas no dan borde recto) x posición p (0 = afuera … pasos = adentro).
    const a0 = Math.round(desde + largo * 0.08), a1 = Math.round(desde + largo * 0.92);
    const n = Math.max(0, Math.floor((a1 - a0) / 2));
    if (n < 16 || pasos < 4) return 0;
    const P = pasos + 1;
    const borde = new Uint8Array(n * P);
    for (let k = 0; k < n; k++) {
      const t = a0 + 2 * k;
      for (let p = 0; p < P; p++) {
        const q = ini + adentro * p;
        const x = horizontal ? t : q, y = horizontal ? q : t;
        if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
        const i = y * w + x;
        const perp = Math.abs(horizontal ? gy[i] : gx[i]);
        const par = Math.abs(horizontal ? gx[i] : gy[i]);
        if (perp >= umbral && perp >= 1.2 * par) {
          borde[k * P + p] = 1;
          if (p > 0) borde[k * P + p - 1] = 1;               // ±1 px: el borde no es de 1 px exacto
          if (p < P - 1) borde[k * P + p + 1] = 1;
        }
      }
    }
    // La recta (posición + inclinación de hasta ±6°) con más muestras sobre borde. El borde de la
    // tarjeta es recto y largo: lo sigue aunque un dedo lo tape un tramo. La mesa, la mano o un
    // renglón de texto no se alinean a lo largo de todo el lado.
    let mejor = 0;
    for (let g = -6; g <= 6; g += 0.75) {
      const pend = Math.tan(g * Math.PI / 180) * 2;          // px de p por muestra (paso de 2 px)
      for (let p0 = 0; p0 < P; p0++) {
        let apoyo = 0;
        for (let k = 0; k < n; k++) {
          const p = Math.round(p0 + pend * (k - n / 2));
          if (p >= 0 && p < P && borde[k * P + p]) apoyo++;
        }
        if (apoyo > mejor) mejor = apoyo;
      }
    }
    return mejor / n;
  };

  const apoyo: [number, number, number, number] = [lado(0), lado(1), lado(2), lado(3)];
  const orden = [...apoyo].sort((p, q) => q - p);
  return {
    apoyo,
    lados: apoyo.map(a => a >= APOYO_MIN) as [boolean, boolean, boolean, boolean],
    ok: orden[2] >= APOYO_MIN && orden[3] >= APOYO_CUARTO,
  };
}

/** Mensaje para la persona según lo que falta. */
export function mensajeEncuadre(e: Encuadre | null, segundos: number): string {
  if (e?.ok) return 'Bien: quédese quieto y tome la foto.';
  const vistos = e ? e.lados.filter(Boolean).length : 0;
  let m = vistos <= 1
    ? 'Acerque el documento hasta que sus bordes queden sobre el recuadro.'
    : 'Ajuste el documento: los cuatro bordes deben quedar sobre el recuadro.';
  if (segundos >= 8) m += ' Sobre una mesa oscura y con buena luz se detecta mejor.';
  return m;
}

/**
 * Nitidez: varianza del laplaciano sobre la imagen en gris a 640 px de ancho. Baja con foto
 * movida, desenfocada o muy oscura. Umbral {@link NITIDEZ_MIN}, el mismo del formulario (medido
 * el 2026-11-04 sobre 150 caras reales: mediana 226, p5 37).
 */
export const NITIDEZ_MIN = 30;

export function nitidez(gris: Float32Array, w: number, h: number): number {
  let s = 0, s2 = 0, n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      const lap = gris[p - w] + gris[p + w] + gris[p - 1] + gris[p + 1] - 4 * gris[p];
      s += lap; s2 += lap * lap; n++;
    }
  }
  if (!n) return 0;
  const m = s / n;
  return s2 / n - m * m;
}
