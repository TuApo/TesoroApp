/**
 * Grado de escolaridad: cómo se MUESTRA y qué se IMPRIME en las fichas.
 *
 * El catálogo CATALOGO_NIVELES_ESCOLARIDAD guarda solo códigos ('1'..'11', 'SIN ESTUDIOS',
 * 'OTROS'), sin descripción, y la Entrevista pintaba el código pelado: "1", "10", "OTROS".
 * El formulario de la vacante (Tu-Apo-Web, form-vacancies-v2.esquema.ts: GRADO_LABEL y
 * GRADO_ORDEN) ya les pone el nombre que usa la gente y los ordena con "Sin estudio" de
 * primero y "Otros" de último. Es otra aplicación y no se importa: esto es una COPIA, y si
 * cambia allá se cambia aquí. El valor que se guarda sigue siendo el código del catálogo.
 *
 * "Otros" significa que estudió DESPUÉS del colegio, y el nivel alcanzado (técnico,
 * tecnólogo, profesional…) viaja en `formaciones[].estudios_extra`. La ficha técnica y la
 * social imprimían "OTROS" en la casilla del grado (novedad de la oficina, 2026-11-10):
 * `gradoEscolaridadFicha` imprime el nivel real.
 */

/** Copia de GRADO_LABEL de form-vacancies-v2.esquema.ts (Tu-Apo-Web). */
export const GRADO_LABEL: Readonly<Record<string, string>> = {
  'SIN ESTUDIOS': 'Sin estudio',
  '1': 'Primero', '2': 'Segundo', '3': 'Tercero', '4': 'Cuarto', '5': 'Quinto',
  '6': 'Sexto', '7': 'Séptimo', '8': 'Octavo', '9': 'Noveno', '10': 'Décimo',
  '11': 'Undécimo', 'OTROS': 'Otros (estudios después del colegio)',
};

/** Copia de GRADO_ORDEN de form-vacancies-v2.esquema.ts (Tu-Apo-Web). */
export const GRADO_ORDEN: readonly string[] = [
  'SIN ESTUDIOS', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', 'OTROS',
];

/**
 * Niveles de educación superior. Lista cerrada, LA MISMA que el formulario de la vacante
 * (`NIVELES_SUPERIORES`): si aquí se tecleara a mano, el valor que eligió la persona y el que
 * registra el evaluador dejarían de coincidir.
 *
 * El valor va SIN TILDES a propósito. El formulario público guarda "TECNÓLOGO" con tilde,
 * pero el guardado de la entrevista pasa el payload entero por mayúsculas-sin-tildes: guardaba
 * "TECNOLOGO" y al releer no casaba con ninguna opción, así que el select salía vacío y el dato
 * se perdía en el guardado siguiente. `nivelSuperiorDe` iguala las dos escrituras al cargar.
 */
export const NIVELES_SUPERIORES: ReadonlyArray<{ valor: string; etiqueta: string }> = [
  { valor: 'TECNICO', etiqueta: 'Técnico' },
  { valor: 'TECNOLOGO', etiqueta: 'Tecnólogo' },
  { valor: 'PROFESIONAL', etiqueta: 'Profesional' },
  { valor: 'ESPECIALIZACION', etiqueta: 'Especialización' },
  { valor: 'MAESTRIA', etiqueta: 'Maestría' },
  { valor: 'DOCTORADO', etiqueta: 'Doctorado' },
  { valor: 'CURSO / DIPLOMADO', etiqueta: 'Curso / Diplomado' },
  { valor: 'CERTIFICACION', etiqueta: 'Certificación' },
  { valor: 'OTRO', etiqueta: 'Otro' },
];

const plano = (v: unknown): string =>
  String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

/**
 * «Título obtenido» sale del GRADO (pedido de Selección, 2026-11-28). COPIA de la regla del
 * formulario de la vacante (Tu-Apo-Web form-vacancies-v2.esquema.ts: tituloFijoDelGrado,
 * TITULOS_COLOMBIA, gradoPideTitulo): si cambia allá se cambia aquí.
 * Es el ÚLTIMO título que ya obtuvo, no el del grado (corrección del usuario, 11-28 tarde):
 *   - de primero a quinto: TRANSICION, fijo (lo último terminado es el preescolar);
 *   - de sexto a undécimo: PRIMARIA, fijo (también con undécimo, así lo pidió el usuario);
 *   - con «Otros»: se elige de TITULOS_COLOMBIA (empieza por Bachiller), sin texto libre;
 *   - con «Sin estudio», no se pregunta.
 * Solo para quien YA no estudia: quien estudia hoy responde «¿Qué está estudiando?» (misma columna).
 *
 * Los valores van SIN TILDES por lo mismo que NIVELES_SUPERIORES (el guardado de la Entrevista pasa
 * todo por mayúsculas-sin-tildes); `tituloDeLista` iguala la escritura del formulario público.
 */
export const TITULO_TRANSICION = { valor: 'TRANSICION', etiqueta: 'Transición' } as const;
export const TITULO_PRIMARIA = { valor: 'PRIMARIA', etiqueta: 'Primaria' } as const;

export const TITULOS_COLOMBIA: ReadonlyArray<{ valor: string; etiqueta: string }> = [
  { valor: 'BACHILLER', etiqueta: 'Bachiller' },
  { valor: 'BACHILLER TECNICO', etiqueta: 'Bachiller técnico (comercial, agropecuario, industrial…)' },
  { valor: 'NORMALISTA SUPERIOR', etiqueta: 'Normalista superior' },
  { valor: 'OPERARIO', etiqueta: 'Operario (SENA)' },
  { valor: 'AUXILIAR', etiqueta: 'Auxiliar (SENA o instituto)' },
  { valor: 'TECNICO LABORAL', etiqueta: 'Técnico laboral (SENA o instituto)' },
  { valor: 'TECNICO PROFESIONAL', etiqueta: 'Técnico profesional (institución de educación superior)' },
  { valor: 'TECNOLOGO', etiqueta: 'Tecnólogo' },
  { valor: 'PROFESIONAL UNIVERSITARIO', etiqueta: 'Profesional universitario' },
  { valor: 'LICENCIADO', etiqueta: 'Licenciado (docente)' },
  { valor: 'ESPECIALISTA', etiqueta: 'Especialista (especialización)' },
  { valor: 'MAGISTER', etiqueta: 'Magíster (maestría)' },
  { valor: 'DOCTOR', etiqueta: 'Doctor (doctorado)' },
];

/** El título que impone el grado (1-5 → Transición, 6-11 → Primaria), o null si no lo impone. */
export function tituloFijoDelGrado(nivel: unknown): { valor: string; etiqueta: string } | null {
  const g = String(nivel ?? '').trim();
  if (!/^\d{1,2}$/.test(g)) return null;
  const n = Number(g);
  if (n >= 1 && n <= 5) return TITULO_TRANSICION;
  if (n >= 6 && n <= 11) return TITULO_PRIMARIA;
  return null;
}

/** ¿Con este grado se pregunta el título? Con un grado de colegio o con «Otros»; con «Sin estudio», no. */
export function gradoPideTitulo(nivel: unknown): boolean {
  return !!tituloFijoDelGrado(nivel) || esGradoOtros(nivel);
}

/** Un título guardado → el valor de TITULOS_COLOMBIA que le toca ('TECNÓLOGO' → 'TECNOLOGO'), o ''. */
export function tituloDeLista(v: unknown): string {
  const t = plano(v) === 'BACHILLER ACADEMICO' ? 'BACHILLER' : plano(v);   // opción de la primera versión
  if (!t) return '';
  return TITULOS_COLOMBIA.find((o) => o.valor === t || plano(o.etiqueta) === t)?.valor ?? '';
}

/**
 * El título que se GUARDA: el del grado si lo impone y la persona ya no estudia; si no, lo que
 * haya en el campo. Lo usan el guardado de la Entrevista y la vista del módulo Aspirante.
 */
export function tituloParaGuardar(nivel: unknown, estudia: boolean | null | undefined, actual: unknown): unknown {
  if (estudia === true) return actual;
  return tituloFijoDelGrado(nivel)?.valor ?? actual;
}

/** ¿Es el código "Otros" (estudios después del colegio)? */
export function esGradoOtros(nivel: unknown): boolean {
  return plano(nivel) === 'OTROS';
}

/** «Sin estudio» (y las grafías viejas «NINGUNO…»). Mismo criterio que ms-hr `InscripcionCampos`. */
export function esSinEstudios(nivel: unknown): boolean {
  const n = plano(nivel);
  return n.startsWith('SIN ESTUDIO') || n.startsWith('NINGUN');
}

/** El grado da título: undécimo (bachiller) o estudios después del colegio. Igual que ms-hr. */
export function gradoDaTitulo(nivel: unknown): boolean {
  const n = plano(nivel);
  if (/^\d+$/.test(n)) return Number(n) >= 11;
  return n !== '' && !esSinEstudios(n) && !n.includes('PRIMARIA');
}

/**
 * ¿Se pregunta el colegio o institución y el año (en que terminó / en que termina)?
 *
 * Las MISMAS reglas que la barra «Formulario %» (ms-hr `InscripcionCampos`, sección Estudios) y
 * que el formulario de la vacante: quien estudia hoy responde siempre; quien ya no estudia,
 * si tiene algún grado. Antes la Entrevista solo los mostraba con «Otros», y la barra los
 * pedía para cualquier grado: la oficina veía la ficha completa y la barra decía que no
 * (caso 1269724, 2026-11-11).
 */
export function preguntaDondeEstudio(nivel: unknown, estudia: boolean | null | undefined): boolean {
  if (estudia === true) return true;
  return plano(nivel) !== '' && !esSinEstudios(nivel);
}

/** ¿Se pregunta el título (o, si estudia hoy, qué está estudiando)? Mismas reglas que ms-hr. */
export function preguntaTitulo(nivel: unknown, estudia: boolean | null | undefined): boolean {
  if (estudia === true) return true;
  return preguntaDondeEstudio(nivel, estudia) && gradoDaTitulo(nivel);
}

/** Nombre del grado para la lista; lo que no es del catálogo sale con su descripción o tal cual. */
export function etiquetaGrado(codigo: unknown, descripcion?: unknown): string {
  const c = String(codigo ?? '').trim();
  return GRADO_LABEL[c] ?? (String(descripcion ?? '').trim() || c);
}

/**
 * Las opciones del catálogo con su nombre y en el orden del formulario. Lo que no está en
 * GRADO_ORDEN (respuestas viejas que se pintan como opción propia) va al final, como vino.
 */
export function opcionesDeGrado<T extends Record<string, any>>(
  opts: readonly T[] | null | undefined,
): Array<T & { descripcion: string }> {
  const pos = (o: T) => {
    const i = GRADO_ORDEN.indexOf(String(o?.['codigo'] ?? '').trim());
    return i < 0 ? GRADO_ORDEN.length : i;
  };
  return (opts ?? [])
    .map((o, i) => ({ o, i }))
    .sort((a, b) => pos(a.o) - pos(b.o) || a.i - b.i)
    .map(({ o }) => ({ ...o, descripcion: etiquetaGrado(o?.['codigo'], o?.['descripcion']) }));
}

/**
 * Lo guardado en `estudios_extra`, llevado a la opción de NIVELES_SUPERIORES que le toca, o ''.
 * «NINGUNA,TÉCNICO»: el formulario viejo guardaba a veces varias marcas; vale la primera opción.
 * Lo que no es una opción (el concatenado "tecnico: X | tecnologo: X" del migrador legacy) no
 * se toma por un nivel.
 */
export function nivelSuperiorDe(v: unknown): string {
  for (const pieza of String(v ?? '').split(',')) {
    const n = plano(pieza);
    const op = NIVELES_SUPERIORES.find((x) => x.valor === n);
    if (op) return op.valor;
  }
  return '';
}

/**
 * Lo que va en la casilla "Grado de escolaridad" de la ficha técnica y la social.
 *
 * Los grados 1..11 y "SIN ESTUDIOS" salen como están (la casilla es "(1-11)"). Con "OTROS"
 * sale el nivel superior alcanzado (TÉCNICO, TECNÓLOGO…); "OTROS" solo si no hay uno válido.
 */
export function gradoEscolaridadFicha(formacion: any): string {
  const nivel = String(formacion?.nivel ?? '').trim();
  if (!esGradoOtros(nivel)) return nivel;
  const sup = NIVELES_SUPERIORES.find((x) => x.valor === nivelSuperiorDe(formacion?.estudios_extra));
  return sup ? sup.etiqueta.toUpperCase() : nivel;
}
