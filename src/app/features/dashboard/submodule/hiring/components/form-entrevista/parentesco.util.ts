/**
 * Parentesco guardado → opción del catálogo PARENTESCOS_FAMILIARES.
 *
 * El catálogo usa códigos con «@» («HERMAN@», «TÍ@», «ABUELO/ABUEL@»), pero en db_hr
 * conviven las respuestas de varios formularios: «HERMANO(A)», «TI@», «TÍO/TÍA»,
 * «Cuñado/Cuñada», «HERMANOA», «AMIG@S», «MAMÁ», «EX-EXPOSO(A)»... El mat-select exige
 * igualdad exacta con el código, así que esos valores salían vacíos (197 de 650
 * referencias familiares el 3-4 nov 2026) y se perdían al guardar.
 *
 * Mismo patrón que `con-quien-vive.util.ts`: se compara por una clave sin tildes, signos
 * ni marca de género/plural y, si no casa, por sinónimos. Lo que no tiene equivalente se
 * devuelve aparte para pintarlo como «(respuesta del formulario)».
 */

export interface ParentescoResuelto {
  /** Código del catálogo, o null si no hay equivalente. */
  codigo: string | null;
  /** Texto tal como llegó (limpio) cuando no hay equivalente; null si casó o venía vacío. */
  sinEquivalente: string | null;
}

/** Una palabra sin marca de género ni plural: HERMANA/HERMAN@/HERMANOS/HERMANOA → HERMANO. */
const palabraBase = (p: string): string => {
  let w = p;
  if (w.length > 3 && /[AEIOU]S$/.test(w)) w = w.slice(0, -1); // plural
  if (w.length > 3 && w.endsWith('OA')) w = w.slice(0, -1);      // «HERMANO(A)» sin paréntesis
  if (w.length > 2 && w.endsWith('A')) w = w.slice(0, -1) + 'O'; // femenino → masculino
  return w;
};

const sinTildes = (v: unknown): string =>
  String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

/** Clave de una sola alternativa (sin «/»). */
const claveSimple = (s: string): string =>
  s
    .replace(/@/g, 'O')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((w) => w && !ENLACE.has(w))
    .map(palabraBase)
    .join(' ');

const ENLACE = new Set(['MI', 'MIS', 'SU', 'SUS', 'EL', 'LA']);

/**
 * Clave de comparación. «X/Y» con las dos mitades equivalentes («ABUELO/ABUEL@»,
 * «Hermano/Hermana») se reduce a una; si difieren («MAMÁ/PAPÁ») se deja entera.
 */
export const claveParentesco = (v: unknown): string => {
  const s = sinTildes(v).replace(/\(\s*[AOS]{1,2}\s*\)/g, ''); // «(A)», «(S)», «(AS)»
  const partes = s.split('/').map(claveSimple).filter(Boolean);
  if (!partes.length) return '';
  return partes.every((p) => p === partes[0]) ? partes[0] : partes.join(' / ');
};

/** Respuesta antigua → código del catálogo (ambos se comparan por clave). */
const SINONIMOS: Array<[string, string[]]> = [
  ['MADRE', ['MAMA', 'MAMI', 'MAMITA', 'MAMÁ']],
  ['PADRE', ['PAPA', 'PAPI', 'PAPITO', 'PAPÁ']],
  ['ABUELO/ABUEL@', ['ABUELITO', 'ABUELITA', 'ABUEL@', 'ABUELOABUEL@']],
  ['BISABUELO/BISABUEL@', ['BISABUEL@']],
  ['ESPOS@', ['MARIDO', 'MUJER', 'ESPOSOA', 'CONYUGE', 'CONYUGUE', 'CÓNYUGE', 'CÓNYUGUE']],
  ['EX-ESPOS@', ['EX EXPOSO', 'EXESPOSO', 'EXPOSO EX', 'EX-EXPOSO(A)', 'EX PAREJA']],
  ['CONCUBIN@', ['COMPANERO PERMANENTE', 'COMPANERO SENTIMENTAL', 'UNION LIBRE', 'COMPANERO', 'CONCUBINATO', 'PAREJA (UNIÓN LIBRE)']],
  ['YERN@', ['NUERA']],
  ['COMPADR@', ['COMPADRE', 'COMADRE', 'COMPADRES', 'COMPADRE/COMADRE', 'COMOADRE']],
  ['PADRIN@', ['MADRINA']],
  ['AMIG@', ['AMISTAD', 'AMISTADES']],
  ['MEDI@ HERMAN@', ['MEDIO HERMANO']],
  ['TUTOR LEGAL', ['TUTOR', 'TUTORA', 'TUTORA LEGAL']],
  ['HERMAN@', ['HERNANO', 'HERNANA']],
  ['NINGUNO', ['NINGUNA', 'NO TIENE', 'NO APLICA']],
];

/** Valores que no son una respuesta. */
const BASURA = new Set(['', '0', 'NA', 'N A', 'NULL', 'NULO']);

/**
 * @param guardado  `referencias[].parentesco` / `familiares[].parentesco` tal como vienen del API.
 * @param codigosCatalogo  códigos ACTIVOS de PARENTESCOS_FAMILIARES.
 */
export function resolverParentesco(guardado: unknown, codigosCatalogo: string[]): ParentescoResuelto {
  const texto = String(guardado ?? '').trim().replace(/\s+/g, ' ');
  const k = claveParentesco(texto);
  if (BASURA.has(k)) return { codigo: null, sinEquivalente: null };

  const porClave = new Map<string, string>();
  for (const c of codigosCatalogo ?? []) {
    const kc = claveParentesco(c);
    if (kc && !porClave.has(kc)) porClave.set(kc, String(c));
  }
  // Código exacto primero: nunca se cambia un valor que ya es opción.
  const exacto = (codigosCatalogo ?? []).find((c) => String(c) === texto);
  if (exacto) return { codigo: exacto, sinEquivalente: null };

  let codigo = porClave.get(k) ?? null;
  if (!codigo) {
    for (const [destino, antiguos] of SINONIMOS) {
      if (antiguos.some((a) => claveParentesco(a) === k)) {
        codigo = porClave.get(claveParentesco(destino)) ?? null;
        break;
      }
    }
  }
  return codigo ? { codigo, sinEquivalente: null } : { codigo: null, sinEquivalente: texto };
}
