/**
 * Lectura de lo que ya está guardado en la sección de experiencia de la entrevista.
 *
 * 1. `experiencia_resumen.area_experiencia` es una lista de códigos de AREAS_EXPERIENCIA
 *    unida con ", ". Varios códigos llevan comas DENTRO («SECTOR FLORICULTOR (ÁREA DE
 *    MANTENIMIENTO- ORNATOS, TRABAJO EN ALTURAS, MECÁNICOS, ELECTRICISTAS)»): partir por
 *    coma los rompía en trozos que no son opción y el select salía vacío. Se buscan
 *    primero los códigos del catálogo enteros y solo lo que sobra se parte por coma.
 *
 * 2. `entrevistas.tipo_experiencia_flores` guarda CULTIVO/POSCOSECHA/AMBAS o, si se
 *    eligió OTROS, el texto de «¿Cuál?» (así lo escribe el guardado). Al leerlo solo se
 *    reconocían las tres palabras: el texto libre dejaba el select vacío.
 */

const clave = (v: unknown): string =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();

export interface AreasResueltas {
  /** Códigos del catálogo encontrados, en el orden en que aparecen. */
  codigos: string[];
  /** Trozos que no son ningún código (se ofrecen como respuesta del formulario). */
  sinEquivalente: string[];
}

/**
 * @param guardado  `area_experiencia` tal como viene del API.
 * @param codigosCatalogo  códigos de AREAS_EXPERIENCIA.
 * @param descartar  trozos que no son áreas (los tipos de flores que guardados viejos dejaron ahí).
 */
export function resolverAreasExperiencia(
  guardado: unknown,
  codigosCatalogo: string[],
  descartar: string[] = [],
): AreasResueltas {
  const texto = String(guardado ?? '').normalize('NFC');
  const encontrados: Array<{ pos: number; codigo: string }> = [];
  let resto = texto;
  // Los más largos primero: un código no debe comerse un pedazo de otro.
  const cat = [...new Set((codigosCatalogo ?? []).map(String).filter((c) => c.trim()))]
    .sort((a, b) => b.length - a.length);
  const restoNorm = () => resto.toUpperCase();
  for (const c of cat) {
    const cn = c.normalize('NFC').toUpperCase();
    let i = restoNorm().indexOf(cn);
    while (i >= 0) {
      encontrados.push({ pos: i, codigo: c });
      resto = resto.slice(0, i) + ','.repeat(cn.length) + resto.slice(i + cn.length);
      i = restoNorm().indexOf(cn);
    }
  }
  const porClave = new Map(cat.map((c) => [clave(c), c] as const));
  const fuera = new Set(descartar.map(clave));
  const sinEquivalente: string[] = [];
  for (const t of resto.split(',')) {
    const pieza = t.trim().replace(/\s+/g, ' ');
    const k = clave(pieza);
    if (!k || fuera.has(k)) continue;
    // Mismo código con otras tildes o espacios.
    const c = porClave.get(k);
    if (c) { encontrados.push({ pos: texto.indexOf(t), codigo: c }); continue; }
    if (!sinEquivalente.includes(pieza)) sinEquivalente.push(pieza);
  }
  const codigos: string[] = [];
  for (const e of encontrados.sort((a, b) => a.pos - b.pos)) {
    if (!codigos.includes(e.codigo)) codigos.push(e.codigo);
  }
  return { codigos, sinEquivalente };
}

export const TIPOS_FLORES = ['CULTIVO', 'POSCOSECHA', 'AMBAS', 'OTROS'] as const;
export type TipoFlores = (typeof TIPOS_FLORES)[number];

/** Respuestas que no describen un tipo de experiencia. */
const SIN_TIPO = new Set(['', '0', 'SI', 'NO', 'NA', 'N A', 'SIN EXPERIENCIA', 'NINGUNA']);

/**
 * Casi la mitad de las filas guardan aquí un código de AREAS_EXPERIENCIA («SECTOR
 * FLORICULTOR (POSCOSECHA- …)») en vez del tipo. Regla:
 *  - menciona CULTIVO y POSCOSECHA → AMBAS; solo una → esa;
 *  - cualquier otro texto → OTROS, con el texto en «¿Cuál?» (que es como el guardado
 *    escribe OTROS, así que el siguiente guardado deja lo mismo).
 *
 * @param guardado  `entrevistas.tipo_experiencia_flores`.
 * @param areaRespaldo  `experiencia_resumen.area_experiencia` (guardados viejos dejaban el tipo ahí).
 */
export function resolverTipoFlores(
  guardado: unknown,
  areaRespaldo: unknown,
): { tipo: TipoFlores | ''; cual: string } {
  const desdeTexto = (v: unknown, libre: boolean): { tipo: TipoFlores | ''; cual: string } | null => {
    const g = String(v ?? '').trim().replace(/\s+/g, ' ');
    const k = clave(g);
    const exacto = TIPOS_FLORES.find((t) => k === t);
    if (exacto) return { tipo: exacto, cual: '' };
    const cultivo = /\bCULTIVOS?\b/.test(k);
    const pos = /\bPOS ?COSECHA\b/.test(k);
    if (cultivo && pos) return { tipo: 'AMBAS', cual: '' };
    if (cultivo) return { tipo: 'CULTIVO', cual: '' };
    if (pos) return { tipo: 'POSCOSECHA', cual: '' };
    const util = g.split(',').map((x) => x.trim()).filter((x) => !SIN_TIPO.has(clave(x)));
    if (libre && util.length) return { tipo: 'OTROS', cual: util.join(', ') };
    return null;
  };
  return desdeTexto(guardado, true)
    // Respaldo: solo si el área dice CULTIVO/POSCOSECHA; un área cualquiera no es un tipo.
    ?? desdeTexto(areaRespaldo, false)
    ?? { tipo: '', cual: '' };
}
