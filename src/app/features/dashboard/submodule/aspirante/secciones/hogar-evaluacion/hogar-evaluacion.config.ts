/**
 * Vista «Hogar y evaluación» (/dashboard/aspirante/hogar-evaluacion).
 *
 * Agrupa las secciones HOGAR y EVALUACION de InscripcionCampos (ms-hr) y los pasos «Su hogar» y
 * «Evaluación ocupacional» del formulario general v2 (Tu-Apo-Web, form-vacancies-v2.esquema.ts):
 * mismos campos, mismo orden, mismas condiciones y mismos catálogos (camposDePasoV2).
 *
 *   Su hogar (13 campos del v2 = 11 preguntas siempre + 2 condicionales)
 *     conQuienViveChecks       vivienda.personas_con_quien_convive  «Con quién vive»
 *     familiaSolo              vivienda.familia_un_solo_ingreso     «La familia vive de un solo ingreso»  (Sí/No, booleano)
 *     personas_a_cargo         evaluacion.personas_a_cargo          «Personas a cargo»
 *     tipoVivienda2            vivienda.tipo_vivienda_alt           «Tenencia de la vivienda»
 *     tiposViviendaChecks      vivienda.tipo_vivienda               «Tipo de vivienda»
 *     caracteristicasVivienda  vivienda.caracteristicas_vivienda    «Características de la vivienda»
 *     comodidadesChecks        vivienda.servicios                   «Servicios con los que cuenta»
 *     numeroHabitaciones       vivienda.num_habitaciones            «Número de habitaciones»     (mayor que 0)
 *     personasPorHabitacion    vivienda.personas_por_habitacion     «Personas por habitación»    (mayor que 0)
 *     tieneHermanos            vivienda.tiene_hermanos              «Tiene hermanos»
 *     numeroHermanos           vivienda.numero_hermanos             «Cuántos hermanos»           (mayor que 0; solo con hermanos)
 *     tieneParientes           vivienda.tiene_parientes_empresa     «Tiene parientes trabajando en la empresa»
 *     nombrePariente           vivienda.nombre_pariente             «Cuál pariente»              (solo con parientes)
 *
 *   Evaluación ocupacional (13 campos del v2 = 11 preguntas siempre + 2 condicionales)
 *     relacionFamiliar         evaluacion.relacion_familiar         «Relación familiar»
 *     rendimiento              evaluacion.rendimiento_laboral       «Desempeño en el trabajo»   (o la columna vieja evaluacion.rendimiento)
 *     porqueRendimiento        evaluacion.porque_rendimiento        «Por qué se da esa calificación»
 *     porqueLofelicitarian     evaluacion.porque_lo_felicitarian    «Por qué lo han felicitado»
 *     malentendido             evaluacion.malentendido              «Situación conflictiva en un trabajo»
 *     actividadesDi            evaluacion.actividades_diarias       «Actividades diferentes al cargo»  ('SI'/'NO' en texto)
 *     motivacion               evaluacion.motivacion                «Motivación para trabajar»  (o entrevista.como_se_proyecta)
 *     experienciaSignificativa evaluacion.experiencia_significativa «Experiencia significativa en el trabajo»
 *     expectativasVidaChecks   vivienda.expectativas_de_vida        «Expectativas de vida»
 *     expectativasOtro         vivienda.expectativas_otro           «Cuál otra expectativa de vida»  (solo si dice OTRO)
 *     practicaDeportes         vivienda.practica_deportes           «Practica algún deporte»
 *     cualDeporte              vivienda.cual_deporte                «Cuál deporte»              (solo si practica)
 *     aficiones                vivienda.aficiones                   «Aficiones o pasatiempos»
 *
 * Cada una de las 26 preguntas de HOGAR y EVALUACION está en EXACTAMENTE un campo (con su
 * `pregunta`): lo que falta sale en rojo con la regla de InscripcionCampos. Los dos campos de
 * solo lectura que se agregan (desempeño y motivación registrados antes) no llevan pregunta.
 *
 * Diferencias a propósito con el v2:
 *   · Los dos pasos van juntos en una página: primero «Su hogar» y luego «Evaluación ocupacional»
 *     (en el v2 la evaluación va antes de las tallas y el hogar después de las referencias).
 *   · «¿Está dispuesto a realizar actividades diferentes al cargo?» es un desplegable Sí/No que
 *     guarda 'SI'/'NO' como el v2, pero de tipo `seleccion`: una respuesta vieja en texto libre se
 *     conserva («(registrado)») y no sale en rojo, porque InscripcionCampos la cuenta llena (texto).
 *   · Límites del backend: 255 caracteres en los textos que el upsert corta, 2000 en los textos
 *     largos (DatosFichaValidador.MAX_TEXTO) y números enteros de 0 a 999 (ENTEROS). El v2 no los valida.
 *   · Desempeño: InscripcionCampos usa COALESCE(NULLIF(TRIM(rendimiento_laboral), ''), rendimiento).
 *     Si solo hay respuesta en la columna vieja, el desplegable sale vacío pero NO en rojo, y al lado
 *     se muestra la respuesta anterior (solo lectura). Igual con la motivación guardada solo en la
 *     entrevista: el v2 la precarga en el campo; aquí se muestra aparte para no marcar un cambio.
 *
 * `aDatos` (lo que hace el v2 al enviar, solo con las claves de esta vista):
 *   · la motivación también va en entrevistas[0].como_se_proyecta (solo esa clave de la entrevista);
 *   · si las expectativas dejan de tener «Otro», se manda vivienda.expectativas_otro = '' para
 *     borrar el texto que ya no aplica (el «borrable» del v2).
 */
import { DatosPatch, FichaAspirante } from '../../models/ficha.model';
import { CampoFicha, SubseccionAspirante, ValoresSeccion } from '../../models/seccion.model';
import { construirDatosPorDefecto, definirSeccion } from '../../utils/definir-seccion';
import { camposDePasoV2 } from '../../utils/desde-v2';
import { expectativasConOtro, llenoTexto } from '../../utils/inscripcion-campos';
import { escribirRuta, estaVacio, leerRuta } from '../../utils/ruta-ficha';

// ───────────────────────────── Rutas ─────────────────────────────

/** Rutas de la ficha que leen las reglas y el `aDatos` de esta vista. */
export const RUTAS_HOGAR_EVALUACION = {
  desempeno: 'evaluacion.rendimiento_laboral',
  /** Columna vieja del desempeño: solo lectura (la proyección la trae en EXTRAS_V2). */
  desempenoViejo: 'evaluacion.rendimiento',
  motivacion: 'evaluacion.motivacion',
  /** Donde se guardaba la motivación antes (y donde el v2 la sigue copiando). */
  motivacionEntrevista: 'entrevista.como_se_proyecta',
  expectativas: 'vivienda.expectativas_de_vida',
  expectativasOtro: 'vivienda.expectativas_otro',
} as const;

const R = RUTAS_HOGAR_EVALUACION;

export const SUB_HOGAR_EVALUACION = {
  hogar: 'hogar',
  evaluacion: 'evaluacion',
} as const;

const S = SUB_HOGAR_EVALUACION;

// ───────────────────────────── Reglas (InscripcionCampos) ─────────────────────────────

/** NULLIF(TRIM(x), '') de MySQL: TRIM quita solo los espacios de los extremos. */
function sinBlanco(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  const t = v.replace(/^ +| +$/g, '');
  return t === '' ? null : t;
}

/**
 * El desempeño que lee InscripcionCampos (alias `rendimiento` de EstadoCandidatosService.leerFichas):
 * COALESCE(NULLIF(TRIM(rendimiento_laboral), ''), rendimiento).
 */
export function desempenoEfectivo(rendimientoLaboral: unknown, ficha: FichaAspirante | null | undefined): unknown {
  const nuevo = sinBlanco(rendimientoLaboral);
  return nuevo === null || nuevo === undefined ? leerRuta(ficha, R.desempenoViejo) : nuevo;
}

/** Solo hay desempeño en la columna vieja: el desplegable se ve vacío, pero la pregunta cuenta llena. */
export function soloDesempenoViejo(ficha: FichaAspirante | null | undefined): boolean {
  const nuevo = sinBlanco(leerRuta(ficha, R.desempeno));
  return (nuevo === null || nuevo === undefined) && llenoTexto(leerRuta(ficha, R.desempenoViejo));
}

/** La motivación solo está en la entrevista (InscripcionCampos: lleno(motivacion) || lleno(como_se_proyecta)). */
export function soloMotivacionEntrevista(ficha: FichaAspirante | null | undefined): boolean {
  return !llenoTexto(leerRuta(ficha, R.motivacion)) && llenoTexto(leerRuta(ficha, R.motivacionEntrevista));
}

export const MENSAJE_ENTERO = 'Escriba un número entero, sin decimales.';
const AYUDA_POSITIVO = 'Escriba un número mayor que cero.';

/** DatosFichaValidador.ENTEROS: entero de 0 a 999. El 0 no cuenta como respuesta (positivo). */
const ENTERO: Partial<CampoFicha> = {
  validaciones: {
    minimo: 0,
    maximo: 999,
    validar: (v) => (Number.isInteger(Number(v)) ? null : MENSAJE_ENTERO),
  },
  ayuda: AYUDA_POSITIVO,
};

/** Columnas que el upsert corta a 255 caracteres. */
const TEXTO_255: Partial<CampoFicha> = { validaciones: { maximo: 255 } };
/** Textos largos: DatosFichaValidador.MAX_TEXTO. */
const TEXTO_LARGO: Partial<CampoFicha> = { validaciones: { maximo: 2000 } };

// ───────────────────────────── Subsecciones (una por paso del v2) ─────────────────────────────

const subsecciones: readonly SubseccionAspirante[] = [
  { clave: S.hogar, titulo: 'Su hogar', descripcion: 'Para conocer su situación en casa.' },
  {
    clave: S.evaluacion,
    titulo: 'Evaluación ocupacional',
    descripcion: 'Responda con sus palabras: no hay respuestas malas.',
  },
];

// ───────────────────────────── Campos ─────────────────────────────

/** Inserta `extra` justo después del campo de clave `clave` (o al final si no está). */
function despuesDe(campos: readonly CampoFicha[], clave: string, extra: CampoFicha): CampoFicha[] {
  const i = campos.findIndex((c) => c.clave === clave);
  if (i < 0) return [...campos, extra];
  return [...campos.slice(0, i + 1), extra, ...campos.slice(i + 1)];
}

const camposHogar: CampoFicha[] = camposDePasoV2('hogar', S.hogar, {
  numeroHabitaciones: ENTERO,
  personasPorHabitacion: ENTERO,
  numeroHermanos: ENTERO,
  nombrePariente: TEXTO_255,
});

/** Respuesta vieja del desempeño (solo lectura y sin pregunta: la pregunta es la del desplegable). */
const desempenoAnterior: CampoFicha = {
  clave: R.desempenoViejo,
  etiqueta: 'Desempeño registrado antes',
  tipo: 'solo-lectura',
  subseccion: S.evaluacion,
  catalogo: 'DESEMPENO',
  visible: (f) => soloDesempenoViejo(f),
  ayuda: 'Es de un formulario anterior. Si elige su desempeño, esa respuesta reemplaza a esta.',
};

/** Motivación guardada solo en la entrevista (solo lectura y sin pregunta). */
const motivacionAnterior: CampoFicha = {
  clave: R.motivacionEntrevista,
  etiqueta: 'Motivación registrada en la entrevista',
  tipo: 'solo-lectura',
  subseccion: S.evaluacion,
  ancho: 'completo',
  visible: (f) => soloMotivacionEntrevista(f),
  ayuda: 'Si escribe su motivación, esa respuesta reemplaza a esta.',
};

const camposEvaluacionV2: CampoFicha[] = camposDePasoV2('evaluacion', S.evaluacion, {
  rendimiento: { estaLleno: (v, f) => llenoTexto(desempenoEfectivo(v, f)) },
  porqueRendimiento: TEXTO_255,
  porqueLofelicitarian: TEXTO_LARGO,
  malentendido: TEXTO_LARGO,
  // Desplegable Sí/No que guarda 'SI'/'NO' (como el v2), pero `seleccion`: así conserva una
  // respuesta vieja en texto libre, que InscripcionCampos cuenta llena (regla de texto).
  actividadesDi: {
    tipo: 'seleccion',
    opciones: [
      { valor: 'SI', etiqueta: 'Sí' },
      { valor: 'NO', etiqueta: 'No' },
    ],
    formato: undefined,
    llenoComo: 'texto',
  },
  motivacion: TEXTO_LARGO,
  experienciaSignificativa: TEXTO_LARGO,
  expectativasOtro: TEXTO_255,
  cualDeporte: TEXTO_255,
  aficiones: TEXTO_255,
});

const camposEvaluacion: CampoFicha[] = despuesDe(
  despuesDe(camposEvaluacionV2, R.desempeno, desempenoAnterior),
  R.motivacion,
  motivacionAnterior,
);

/** Todos los campos de la vista, en orden (se exporta para la prueba). */
export const CAMPOS_HOGAR_EVALUACION: readonly CampoFicha[] = Object.freeze([...camposHogar, ...camposEvaluacion]);

// ───────────────────────────── PATCH ─────────────────────────────

function tiene(valores: ValoresSeccion, ruta: string): boolean {
  return Object.prototype.hasOwnProperty.call(valores, ruta);
}

function texto(v: unknown): string {
  return v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim();
}

/**
 * `datos` del PATCH: el comportamiento por defecto (vivienda y evaluación, solo lo cambiado) más lo
 * que hace el v2 al enviar (ver el encabezado). Pura: la prueba la llama directo.
 */
export function datosHogarEvaluacion(valores: ValoresSeccion, ficha: FichaAspirante | null): DatosPatch {
  const datos = construirDatosPorDefecto({ campos: CAMPOS_HOGAR_EVALUACION }, valores, ficha);

  // El v2 manda la motivación también en entrevistas[0].como_se_proyecta (de ahí la leen TesoroApp y
  // los reportes). Solo esa clave: el upsert actualiza la entrevista más reciente campo a campo, y
  // reenviar la oficina podría renumerar el código del contrato. Vacía no se manda (soloLlenas del v2).
  if (tiene(valores, R.motivacion)) {
    const motivacion = texto(valores[R.motivacion]);
    if (motivacion) datos['entrevistas'] = [{ como_se_proyecta: motivacion }];
  }

  // «Borrable» del v2: sin «Otro» en las expectativas, el texto de «¿Cuál otra?» se vacía.
  if (
    tiene(valores, R.expectativas) &&
    !tiene(valores, R.expectativasOtro) &&
    !expectativasConOtro(valores[R.expectativas]) &&
    !estaVacio(leerRuta(ficha, R.expectativasOtro))
  ) {
    escribirRuta(datos, R.expectativasOtro, '');
  }
  return datos;
}

export const SECCION_HOGAR_EVALUACION = definirSeccion({
  slug: 'hogar-evaluacion',
  menu: 'Hogar y evaluación',
  titulo: 'Hogar y evaluación',
  orden: 5,
  descripcion: 'Cómo es su hogar y su evaluación ocupacional. Lo que falta sale en rojo; puede guardar y completarlo después.',
  seccionesIC: ['HOGAR', 'EVALUACION'],
  subsecciones,
  campos: CAMPOS_HOGAR_EVALUACION,
  aDatos: datosHogarEvaluacion,
});
