/**
 * Lectura y escritura por RUTA en la ficha ('info_cc.fecha_expedicion',
 * 'referencias_personales.0.telefono'), y utilidades de comparación.
 *
 * Funciones puras: las usan la vista, el cálculo de avance y los predicados de las secciones.
 */

export type ObjetoPlano = Record<string, unknown>;

/** 'a.0.b' → ['a', 0, 'b']. Un segmento de solo dígitos es índice de lista. */
export function partesRuta(ruta: string): (string | number)[] {
  return String(ruta ?? '')
    .split('.')
    .filter((p) => p.length > 0)
    .map((p) => (/^\d+$/.test(p) ? Number(p) : p));
}

/** Valor en la ruta, o undefined si algún tramo no existe. Nunca lanza. */
export function leerRuta(origen: unknown, ruta: string): unknown {
  let actual: unknown = origen;
  for (const parte of partesRuta(ruta)) {
    if (actual === null || actual === undefined || typeof actual !== 'object') return undefined;
    actual = (actual as Record<string | number, unknown>)[parte];
  }
  return actual;
}

/** Alias legible para los predicados de las secciones: `valorEn(f, 'residencia.zona')`. */
export const valorEn = leerRuta;

/**
 * Escribe `valor` en la ruta, creando los tramos que falten (objeto, o lista si el siguiente
 * tramo es un índice). Muta `destino`.
 */
export function escribirRuta(destino: ObjetoPlano, ruta: string, valor: unknown): void {
  const partes = partesRuta(ruta);
  if (!partes.length) return;
  let actual: Record<string | number, unknown> = destino as Record<string | number, unknown>;
  for (let i = 0; i < partes.length - 1; i++) {
    const parte = partes[i];
    const siguienteEsIndice = typeof partes[i + 1] === 'number';
    let hijo = actual[parte];
    if (hijo === null || hijo === undefined || typeof hijo !== 'object') {
      hijo = siguienteEsIndice ? [] : {};
      actual[parte] = hijo;
    }
    actual = hijo as Record<string | number, unknown>;
  }
  actual[partes[partes.length - 1]] = valor;
}

/** Copia profunda de datos JSON (la ficha). */
export function clonarProfundo<T>(valor: T): T {
  if (valor === null || valor === undefined || typeof valor !== 'object') return valor;
  try {
    return structuredClone(valor);
  } catch {
    return JSON.parse(JSON.stringify(valor)) as T;
  }
}

/** null, undefined, texto en blanco o lista vacía. `false` y `0` NO son vacíos. */
export function estaVacio(valor: unknown): boolean {
  if (valor === null || valor === undefined) return true;
  if (typeof valor === 'string') return valor.trim().length === 0;
  if (Array.isArray(valor)) return valor.length === 0;
  if (typeof valor === 'number') return Number.isNaN(valor);
  return false;
}

/** Texto comparable: sin tildes, mayúsculas, espacios colapsados. 'Bogotá ' ≡ 'BOGOTA'. */
export function normalizarComparable(valor: unknown): string {
  if (valor === null || valor === undefined) return '';
  return String(valor)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

/** 'A, B ,C' → ['A','B','C']; una lista se devuelve como lista de textos. */
export function textoALista(valor: unknown, separador = ','): string[] {
  if (valor === null || valor === undefined) return [];
  if (Array.isArray(valor)) return valor.map((v) => String(v ?? '').trim()).filter(Boolean);
  return String(valor)
    .split(separador)
    .map((v) => v.trim())
    .filter(Boolean);
}

/** Alias para los predicados: `lista(valorEn(f, 'vivienda.servicios')).includes('AGUA')`. */
export const lista = textoALista;

/**
 * true / 'SI' / 'S' / '1' / 'TRUE' / 'VIVE' → true; false / 'NO' / 'N' / '0' / 'FALSE' / 'NO VIVE' →
 * false; lo demás → null. VIVE / NO VIVE: grafías viejas de «¿vive?» de padres y pareja, que
 * InscripcionCampos.vive también acepta (así el Sí/No no sale vacío con un dato guardado).
 */
export function siNoDe(valor: unknown): boolean | null {
  if (valor === true) return true;
  if (valor === false) return false;
  if (typeof valor === 'number') return valor === 1 ? true : valor === 0 ? false : null;
  const t = normalizarComparable(valor);
  if (t === 'SI' || t === 'S' || t === '1' || t === 'TRUE' || t === 'VIVE') return true;
  if (t === 'NO' || t === 'N' || t === '0' || t === 'FALSE' || t === 'NO VIVE') return false;
  return null;
}

/** Para predicados: `esSi(valorEn(f, 'experiencia_resumen.tiene_experiencia'))`. */
export function esSi(valor: unknown): boolean {
  return siNoDe(valor) === true;
}

/** Fecha local de hoy 'YYYY-MM-DD' (no UTC: a las 8 p. m. en Bogotá UTC ya es mañana). */
export function hoyIso(referencia: Date = new Date()): string {
  const y = referencia.getFullYear();
  const m = String(referencia.getMonth() + 1).padStart(2, '0');
  const d = String(referencia.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 'YYYY-MM-DD' (o ISO con hora) → Date local a medianoche; null si no es fecha. */
export function fechaDeIso(valor: unknown): Date | null {
  if (typeof valor !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(valor.trim());
  if (!m) return null;
  const f = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(f.getTime()) || f.getMonth() !== Number(m[2]) - 1 ? null : f;
}

/** Años cumplidos a hoy desde una fecha 'YYYY-MM-DD'; null si no es fecha. */
export function edadCumplida(nacimiento: unknown, referencia: Date = new Date()): number | null {
  const f = fechaDeIso(nacimiento);
  if (!f) return null;
  let edad = referencia.getFullYear() - f.getFullYear();
  const yaCumplio =
    referencia.getMonth() > f.getMonth() ||
    (referencia.getMonth() === f.getMonth() && referencia.getDate() >= f.getDate());
  if (!yaCumplio) edad -= 1;
  return edad;
}
