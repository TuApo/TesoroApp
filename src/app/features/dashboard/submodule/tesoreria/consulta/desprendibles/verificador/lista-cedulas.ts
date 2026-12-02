/**
 * Lectura de la lista de cédulas que manda tesorería (Natalia) para el verificador de deuda (R4-T2).
 *
 * La lista llega pegada de WhatsApp, de un correo o de una columna de Excel: las cédulas vienen separadas por
 * salto de línea, coma, punto y coma, espacio o tabulación, a veces con puntos de miles («1.073.696.639») y a veces
 * con la X de extranjeros y PPT. Aquí se limpian, se quitan las repetidas (se conserva el orden de la lista) y se
 * dice cuáles no se entienden. Lo que no tiene ninguna cifra (un encabezado «CEDULA», un nombre) se ignora sin
 * marcarlo como error.
 */

/**
 * Cédulas por llamada en el modo de RESPALDO (servidor sin `/verificar/lotes`): `POST /verificar` es síncrono y cada
 * cédula puede bajar uno o dos PDF de Drive; en el gateway todo `/gestion_tesoreria/**` comparte un circuito que marca
 * «lenta» la llamada de más de 3 s. De a 5 ninguna llamada se acerca a ese límite.
 */
export const TAMANO_LOTE_RESPALDO = 5;
/** Máximo de cédulas por corrida del verificador (el lote del servidor acepta hasta 1.000). */
export const MAXIMO_CORRIDA = 1000;
/** Cada cuánto se pregunta el avance del lote en el servidor. */
export const ESPERA_CONSULTA_MS = 2000;
/** Fallos seguidos al consultar el avance antes de dejar de preguntar (y ofrecer «Seguir consultando»). */
export const MAXIMO_FALLOS_CONSULTA = 5;

const MIN_CIFRAS = 3;
const MAX_CIFRAS = 15;

export interface ListaCedulas {
  /** Cédulas limpias, sin repetir, en el orden en que llegaron. */
  validas: string[];
  /** Lo que tiene cifras pero no se entiende como cédula (tal como se escribió). */
  invalidas: string[];
  /** Cuántas cédulas repetidas se quitaron. */
  repetidas: number;
  /** Textos sin ninguna cifra que se ignoraron (encabezados, nombres). */
  ignoradas: number;
}

/**
 * Una cédula escrita a mano o pegada → la cédula limpia, o `null` si no se entiende.
 *  - «1.073.696.639» y «1 073 696 639» (dentro de una celda) → 1073696639: se quitan los puntos de miles.
 *  - «12345678.0» → 12345678 (el «.0» que deja Excel al guardar un número como texto).
 *  - «x5551234» → X5551234 (extranjeros y PPT, como lo guarda tesorería).
 *  - Guiones, letras en medio, decimales de verdad o menos de 3 cifras → no se entiende.
 */
export function limpiarCedulaDeLista(valor: unknown): string | null {
  if (typeof valor === 'number') {
    return Number.isInteger(valor) && valor > 0 && String(valor).length >= MIN_CIFRAS && String(valor).length <= MAX_CIFRAS
      ? String(valor) : null;
  }
  let texto = String(valor ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!texto) return null;
  const extranjero = texto.startsWith('X');
  if (extranjero) texto = texto.slice(1);
  const conCeroDecimal = /^(\d+)\.0+$/.exec(texto);
  if (conCeroDecimal) texto = conCeroDecimal[1];
  else if (/^\d{1,3}(\.\d{3})+$/.test(texto)) texto = texto.replace(/\./g, '');
  if (!/^\d+$/.test(texto) || texto.length < MIN_CIFRAS || texto.length > MAX_CIFRAS) return null;
  return (extranjero ? 'X' : '') + texto;
}

/** Lee el texto pegado (o lo que salió del Excel) y lo deja listo para verificar. */
export function leerListaCedulas(texto: string): ListaCedulas {
  const validas: string[] = [];
  const invalidas: string[] = [];
  const vistas = new Set<string>();
  const invalidasVistas = new Set<string>();
  let repetidas = 0;
  let ignoradas = 0;
  for (const token of String(texto ?? '').split(/[\s,;]+/)) {
    const crudo = token.trim().replace(/^['"«»]+|['"«»]+$/g, '');
    if (!crudo) continue;
    if (!/\d/.test(crudo)) { ignoradas++; continue; }
    const cedula = limpiarCedulaDeLista(crudo);
    if (!cedula) {
      if (!invalidasVistas.has(crudo)) { invalidasVistas.add(crudo); invalidas.push(crudo); }
      continue;
    }
    if (vistas.has(cedula)) { repetidas++; continue; }
    vistas.add(cedula);
    validas.push(cedula);
  }
  return { validas, invalidas, repetidas, ignoradas };
}

/** Parte una lista en lotes de `tamano` (el último puede quedar más corto). */
export function partirEnLotes<T>(lista: readonly T[], tamano = TAMANO_LOTE_RESPALDO): T[][] {
  const paso = Math.max(1, Math.floor(tamano));
  const lotes: T[][] = [];
  for (let i = 0; i < lista.length; i += paso) lotes.push(lista.slice(i, i + paso));
  return lotes;
}

/** Letra de la columna de Excel (0 → A, 25 → Z, 26 → AA). */
export function letraColumna(indice: number): string {
  let n = Math.max(0, Math.floor(indice)) + 1;
  let letra = '';
  while (n > 0) {
    const resto = (n - 1) % 26;
    letra = String.fromCharCode(65 + resto) + letra;
    n = Math.floor((n - 1) / 26);
  }
  return letra;
}

export interface CedulasDeHoja {
  /** Valores de la columna elegida, como texto, sin el encabezado. */
  valores: string[];
  /** Índice de la columna elegida (0 = A) o -1 si la hoja no trae cédulas. */
  columna: number;
}

const ENCABEZADO_CEDULA = /c[eé]dula|documento|identificaci[oó]n|^cc$|^n[uú]mero$/i;

/**
 * La columna con cédulas de la primera hoja: la que tenga un encabezado de cédula («CEDULA», «Documento»…) en la
 * primera fila; si ninguna lo tiene, la primera columna en la que haya al menos una cédula.
 */
export function cedulasDeMatriz(matriz: readonly (readonly unknown[])[]): CedulasDeHoja {
  const filas = matriz.filter(f => Array.isArray(f));
  if (!filas.length) return { valores: [], columna: -1 };
  const ancho = Math.max(...filas.map(f => f.length), 0);
  const primera = filas[0];
  let columna = -1;
  for (let c = 0; c < ancho && columna < 0; c++) {
    if (ENCABEZADO_CEDULA.test(String(primera[c] ?? '').trim())) columna = c;
  }
  for (let c = 0; c < ancho && columna < 0; c++) {
    if (filas.some(f => limpiarCedulaDeLista(f[c]) !== null)) columna = c;
  }
  if (columna < 0) return { valores: [], columna: -1 };
  const valores: string[] = [];
  filas.forEach((f, i) => {
    const v = f[columna];
    if (v === null || v === undefined || String(v).trim() === '') return;
    // El encabezado no es una cédula: no se cuenta como inválida.
    if (i === 0 && limpiarCedulaDeLista(v) === null && !/\d/.test(String(v))) return;
    valores.push(typeof v === 'number' && Number.isInteger(v) ? String(v) : String(v).trim().replace(/\s+/g, ''));
  });
  return { valores, columna };
}
