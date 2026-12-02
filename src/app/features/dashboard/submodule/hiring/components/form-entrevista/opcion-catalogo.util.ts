/**
 * Valor guardado → opción de un catálogo plano (OCUPACIONES, CATALOGO_MOTIVOS_RETIRO,
 * CATALOGO_NIVELES_ESCOLARIDAD...).
 *
 * Revisión del 2026-11-04 (50 fichas con formulario completo): los selects de la
 * entrevista salían vacíos con datos que la persona sí diligenció porque ms-hr guarda
 * respuestas de formularios anteriores («AMA DE CASA», «VOLUNTARIO», «TERMINACION DE
 * CONTRATO», «VIVE», «TRUE») y el mat-select exige igualdad exacta con el código.
 *
 * Mismo patrón que `con-quien-vive.util.ts` y `parentesco.util.ts`: clave sin tildes ni
 * signos, sinónimos y, si no casa, el texto vuelve aparte para pintarlo como
 * «(respuesta del formulario)» y no perderlo al guardar.
 */

export interface OpcionResuelta {
  codigo: string | null;
  sinEquivalente: string | null;
}

export const claveOpcion = (v: unknown): string =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/@/g, 'O')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();

const BASURA = new Set(['', '0', 'NA', 'N A', 'NULL', 'NONE', 'UNDEFINED']);

/**
 * @param sinonimos  código del catálogo → respuestas antiguas que significan lo mismo.
 */
export function resolverOpcion(
  guardado: unknown,
  codigosCatalogo: string[],
  sinonimos: Record<string, string[]> = {},
): OpcionResuelta {
  const texto = String(guardado ?? '').trim().replace(/\s+/g, ' ');
  const k = claveOpcion(texto);
  if (BASURA.has(k)) return { codigo: null, sinEquivalente: null };
  const codigos = (codigosCatalogo ?? []).map(String).filter((c) => c.trim());
  const exacto = codigos.find((c) => c === texto);
  if (exacto) return { codigo: exacto, sinEquivalente: null };
  const porClave = new Map<string, string>();
  for (const c of codigos) if (!porClave.has(claveOpcion(c))) porClave.set(claveOpcion(c), c);
  let codigo = porClave.get(k) ?? null;
  if (!codigo) {
    for (const [destino, antiguos] of Object.entries(sinonimos)) {
      if (antiguos.some((a) => claveOpcion(a) === k)) { codigo = porClave.get(claveOpcion(destino)) ?? null; break; }
    }
  }
  return codigo ? { codigo, sinEquivalente: null } : { codigo: null, sinEquivalente: texto };
}

export const SINONIMOS_OCUPACION: Record<string, string[]> = {
  'HOGAR (AM@ DE CASA)': ['AMA DE CASA', 'AMO DE CASA', 'AM@ DE CASA', 'HOGAR AMA DE CASA', 'OFICIOS DEL HOGAR', 'LABORES DEL HOGAR'],
  EMPLEADO: ['EMPLEADA', 'EMPLEADO A', 'EMPLEAD@'],
  INDEPENDIENTE: ['TRABAJADOR INDEPENDIENTE', 'TRABAJADORA INDEPENDIENTE'],
  DESEMPLEADO: ['DESEMPLEADA', 'DESEMPLEADO A', 'SIN EMPLEO', 'CESANTE'],
  ESTUDIANTE: ['ESTUDIA'],
};

export const SINONIMOS_MOTIVO_RETIRO: Record<string, string[]> = {
  'RENUNCIA VOLUNTARIA': ['VOLUNTARIO', 'VOLUNTARIA', 'RENUNCIA', 'RETIRO VOLUNTARIO', 'RENUNCIO'],
  'FIN DE CONTRATO TEMPORAL': ['TERMINACION DE CONTRATO', 'TERMINACION CONTRATO', 'FIN DE CONTRATO', 'FINALIZACION DE CONTRATO',
    'TERMINO DE CONTRATO', 'FIN DE TEMPORADA', 'TERMINACION DE TEMPORADA', 'FIN CONTRATO'],
  DESPIDO: ['DESPEDIDO', 'DESPEDIDA'],
  'ABANDONO DE CARGO': ['ABANDONO'],
  'CIERRE DE LA EMPRESA': ['CIERRE EMPRESA', 'CIERRE DE EMPRESA'],
};

/** Niveles del sistema educativo colombiano → grado del catálogo (básica primaria = 5, secundaria = 9, media = 11). */
export const SINONIMOS_ESCOLARIDAD: Record<string, string[]> = {
  '5': ['PRIMARIA', 'PRIMARIA COMPLETA', 'BASICA PRIMARIA', 'EDUCACION BASICA PRIMARIA', 'QUINTO'],
  '9': ['BASICA SECUNDARIA', 'EDUCACION BASICA SECUNDARIA', 'NOVENO'],
  '11': ['BACHILLER', 'BACHILLERATO', 'BACHILLERATO COMPLETO', 'SECUNDARIA COMPLETA', 'EDUCACION MEDIA',
    'MEDIA ACADEMICA', 'EDUCACION MEDIA ACADEMICA', 'ONCE', 'UNDECIMO'],
  'SIN ESTUDIOS': ['NINGUNO', 'NINGUNA', 'SIN ESTUDIO', 'NO ESTUDIO'],
};

/**
 * «¿Vive?» de cónyuge / padre / madre: el select ofrece SI / NO, pero ms-hr guarda
 * también «VIVE», «TRUE», «True», «False» según el formulario que lo escribió.
 * Devuelve '' si no hay respuesta; lo que no se entiende se devuelve tal cual.
 */
export function siNoVive(v: unknown): string {
  const k = claveOpcion(v);
  if (BASURA.has(k)) return '';
  if (['SI', 'S', 'TRUE', '1', 'VIVE', 'SI VIVE', 'VIVO', 'VIVA'].includes(k)) return 'SI';
  if (['NO', 'N', 'FALSE', 'NO VIVE', 'FALLECIDO', 'FALLECIDA', 'MUERTO', 'MUERTA'].includes(k)) return 'NO';
  return String(v).trim();
}
