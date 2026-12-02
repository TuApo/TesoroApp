/**
 * «¿Con quién vive?» guardado → opciones del catálogo CATALOGO_CON_QUIEN_VIVE.
 *
 * El 2026-08-21 el catálogo cambió a opciones con género neutro («HERMANO(A)»,
 * «PADRE / MADRE», «VIVE SOLO(A)»...), pero ~80 % de las fichas guardan las
 * respuestas del formulario viejo («HERMANO», «MAMÁ, PAPÁ», «SOLO», «HIJO (S)»,
 * incluso arreglos JSON como `["MAMÁ","PAPÁ"]`). La entrevista exigía igualdad
 * exacta con el código y descartaba todo lo demás: el campo salía vacío.
 *
 * Aquí cada pieza se lleva a su opción por clave sin tildes ni signos y, si no
 * es una opción, por sinónimos (una pieza o cada palabra de una pieza tipo
 * «MAMA PAPA HERMANO»). Lo que no tiene equivalente se devuelve aparte para
 * pintarlo como «(respuesta del formulario)»: no se pierde al guardar.
 */

export interface ConQuienViveResuelto {
  /** Códigos del catálogo, sin repetir, en el orden en que aparecieron. */
  codigos: string[];
  /** Piezas sin equivalente en el catálogo (texto tal como llegó, limpio). */
  sinEquivalente: string[];
}

/** Sin tildes, en mayúscula y con cualquier signo convertido en espacio. */
export const claveConQuienVive = (v: unknown): string =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();

/** Respuesta antigua (por clave) → opción del catálogo actual (por clave). */
const SINONIMOS: Record<string, string> = (() => {
  const grupos: Array<[string, string[]]> = [
    ['VIVE SOLO A', ['SOLO', 'SOLA', 'SOLO A', 'VIVE SOLO', 'VIVE SOLA', 'VIVO SOLO', 'VIVO SOLA', 'NADIE']],
    ['PADRE MADRE', ['MAMA', 'MAMAS', 'PAPA', 'PAPAS', 'MADRE', 'PADRE', 'PADRES',
      'MAMA PAPA', 'PAPA MAMA', 'MAMA Y PAPA', 'PAPA Y MAMA', 'PADRE MADRE']],
    ['HERMANO A', ['HERMANO', 'HERMANA', 'HERMANOS', 'HERMANAS', 'HERMANO S', 'HERMANA S']],
    ['HIJO A', ['HIJO', 'HIJA', 'HIJOS', 'HIJAS', 'HIJO S', 'HIJA S', 'HIJASTRO', 'HIJASTRA', 'HIJASTROS']],
    ['ABUELO A', ['ABUELO', 'ABUELA', 'ABUELOS', 'ABUELAS', 'ABUELO S', 'ABUELA S']],
    ['NIETO A', ['NIETO', 'NIETA', 'NIETOS', 'NIETAS', 'NIETO S']],
    ['TIO A', ['TIO', 'TIA', 'TIOS', 'TIAS', 'TIO S']],
    ['SOBRINO A', ['SOBRINO', 'SOBRINA', 'SOBRINOS', 'SOBRINAS', 'SOBRINO S']],
    ['PRIMO A', ['PRIMO', 'PRIMA', 'PRIMOS', 'PRIMAS', 'PRIMO S', 'PRIM S']],
    ['SUEGRO A', ['SUEGRO', 'SUEGRA', 'SUEGROS', 'SUEGRAS']],
    ['CUNADO A', ['CUNADO', 'CUNADA', 'CUNADOS', 'CUNADAS']],
    ['PADRASTRO A', ['PADRASTRO', 'MADRASTRA', 'PADRASTROS']],
    ['ESPOSO A', ['ESPOSO', 'ESPOSA', 'ESPOSOS', 'MUJER', 'MARIDO', 'ESPOS']],
    ['PAREJA', ['NOVIO', 'NOVIA', 'PAREJAESPOSA', 'PAREJA ESPOSA', 'PAREJA ESPOSO', 'PAREJA ESPOSO A']],
    ['OTROS FAMILIARES', ['FAMILIA', 'FAMILIAR', 'FAMILIARES']],
    ['AMIGO A', ['AMIGO', 'AMIGA', 'AMIGOS', 'AMIGAS', 'AMIG S', 'AMISTADES', 'AMISTAD', 'CON UNA AMIGA', 'CON UN AMIGO', 'UN AMIGO', 'UNA AMIGA']],
    ['COMPANEROS DE VIVIENDA', ['COMPANEROS', 'ARRENDATARIO', 'ARRENDATARIA', 'ARRENDATARIOS', 'INQUILINO', 'INQUILINOS', 'ROOMMATE']],
    ['COMPANEROS DE TRABAJO', ['COMPANERO DE TRABAJO', 'COMPANERA DE TRABAJO', 'COMPANERAS DE TRABAJO']],
    ['OTRO', ['OTROS', 'OTRA', 'OTRAS']],
    ['PERSONAS ALLEGADAS', ['CONOCIDO', 'CONOCIDA', 'CONOCIDOS', 'VECINO', 'VECINA', 'VECINOS', 'ALLEGADOS']],
  ];
  const m: Record<string, string> = {};
  for (const [destino, antiguos] of grupos) for (const a of antiguos) m[a] = destino;
  return m;
})();

/** Piezas que no son una respuesta («-», «0», «NO»...). */
const BASURA = new Set(['', '0', 'NO', 'SI', 'NA', 'N A', 'NINGUNO']);
/** Palabras de enlace que se ignoran al partir «TIA Y PRIMOS», «CON MI MAMA». */
const ENLACE = new Set(['Y', 'CON', 'MI', 'MIS', 'LA', 'EL', 'LOS', 'LAS', 'UN', 'UNA', 'E']);

/**
 * @param guardado  `vivienda.personas_con_quien_convive` tal como viene del API.
 * @param codigosCatalogo  códigos ACTIVOS de CATALOGO_CON_QUIEN_VIVE.
 */
export function resolverConQuienVive(guardado: unknown, codigosCatalogo: string[]): ConQuienViveResuelto {
  const porClave = new Map<string, string>();
  for (const c of codigosCatalogo ?? []) {
    const k = claveConQuienVive(c);
    if (k && !porClave.has(k)) porClave.set(k, String(c));
  }
  const codigos: string[] = [];
  const sinEquivalente: string[] = [];
  const add = (lista: string[], v: string) => { if (!lista.includes(v)) lista.push(v); };

  /** Una pieza → códigos, o null si no se puede llevar entera al catálogo. */
  const resolverPieza = (k: string): string[] | null => {
    const directo = porClave.get(k) ?? porClave.get(SINONIMOS[k] ?? '');
    if (directo) return [directo];
    const palabras = k.split(' ').filter((p) => !ENLACE.has(p));
    if (palabras.length < 2) return null;
    const out: string[] = [];
    for (const p of palabras) {
      const c = porClave.get(p) ?? porClave.get(SINONIMOS[p] ?? '');
      if (!c) return null;
      if (!out.includes(c)) out.push(c);
    }
    return out;
  };

  // Los arreglos JSON del formulario viejo («["MAMÁ","PAPÁ"]») se leen como lista.
  const texto = String(guardado ?? '').replace(/[[\]"]/g, '');
  for (const crudo of texto.split(',')) {
    const pieza = crudo.trim().replace(/\s+/g, ' ');
    const k = claveConQuienVive(pieza);
    if (BASURA.has(k)) continue;
    const r = resolverPieza(k)
      // «PAREJA/ESPOSA», «MAMÁ/PAPÁ»: si la pieza entera no casa, por barras.
      ?? (pieza.includes('/') ? resolverPartes(pieza.split('/'), resolverPieza) : null);
    if (r) r.forEach((c) => add(codigos, c));
    else add(sinEquivalente, pieza);
  }
  return { codigos, sinEquivalente };
}

function resolverPartes(partes: string[], resolver: (k: string) => string[] | null): string[] | null {
  const out: string[] = [];
  for (const p of partes) {
    const k = claveConQuienVive(p);
    if (BASURA.has(k)) continue;
    const r = resolver(k);
    if (!r) return null;
    r.forEach((c) => { if (!out.includes(c)) out.push(c); });
  }
  return out.length ? out : null;
}
