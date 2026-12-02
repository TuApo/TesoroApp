/**
 * Vista «Estudios y experiencia» (/dashboard/aspirante/estudios-experiencia).
 *
 * Secciones de InscripcionCampos (ms-hr) que agrupa: ESTUDIOS y EXPERIENCIA.
 * Pasos del formulario general v2 (Tu-Apo-Web form-vacancies-v2.esquema.ts), en su orden:
 *   ⑧ «Estudios»            → subsecciones `estudios`, `estudia-ahora` y `ya-no-estudia`
 *   ⑨ «Experiencia laboral» → `experiencia`, `empresas` (bloques de experiencia), `flores`,
 *                              `trabajo-actual` y `vehiculo`
 *   «Su hoja de vida»       → adjunto `hoja_de_vida` (solo estado; no cuenta en el avance)
 *
 * Los campos salen del esquema v2 con `desdeV2` (etiqueta, tipo, catálogo, ayuda, reglas) y de
 * ENLACES_V2 (ruta en la ficha y pregunta EXACTA de InscripcionCampos). Lo que falta se pinta en
 * rojo con la regla de InscripcionCampos; las listas de labores, «otras empresas de flores» y la
 * hoja de vida no llevan pregunta (InscripcionCampos no las cuenta) y nunca salen en rojo.
 *
 * Cómo se lee y se escribe cada bloque (proyección = prefill del v2; PATCH = by-document-upsert):
 *   · La formación es UNA fila (`formaciones.0`): «qué está estudiando» y «título obtenido» van a la
 *     misma columna (`titulo_obtenido`), igual que la institución y el año. Por eso las dos ramas
 *     (estudia ahora / ya no estudia) son dos subsecciones excluyentes y cada par de campos comparte
 *     el control de su columna; cada campo lleva su propia pregunta, visibilidad y `cuentaSi`.
 *   · Las experiencias son un bloque repetible (`experiencias`, hasta 2 como el v2, el primero
 *     siempre): «Agregar experiencia» es el «¿Trabajó en otra empresa antes de esa? Sí» del v2 y
 *     «Quitar», el «No». Los bloques cuentan como en InscripcionCampos: el 1 siempre que tenga
 *     experiencia; el 2 solo cuando ya tiene empresa (bloques = max(1, min(2, con empresa))).
 *   · `aDatos` compone `nombre_jefe` (nombres + apellidos del jefe, como el v2) y conserva las
 *     filas de experiencia que la vista no muestra (la 3.ª en adelante de fichas viejas): el
 *     upsert reemplaza la lista entera.
 */
import { DatosPatch, FichaAspirante, FichaExperiencia } from '../../models/ficha.model';
import {
  AdjuntoSeccion, CampoFicha, ContextoItem, PredicadoFicha, SubseccionAspirante, ValoresSeccion,
} from '../../models/seccion.model';
import { construirDatosPorDefecto, definirSeccion } from '../../utils/definir-seccion';
import { desdeV2, enlaceV2 } from '../../utils/desde-v2';
import {
  bloquesExperiencia, llenoApellidosJefe, llenoNombresJefe, llenoTexto, preguntasExperiencia, siNoIC,
} from '../../utils/inscripcion-campos';
import { clonarProfundo, leerRuta } from '../../utils/ruta-ficha';
import { tituloFijoDelGrado } from '../../../hiring/components/form-entrevista/grado-escolaridad.util';

// ───────────────────────────── Rutas y topes ─────────────────────────────

const R_ESTUDIA = 'vivienda.estudia_actualmente';
const R_TIENE_EXPERIENCIA = 'experiencia_resumen.tiene_experiencia';
const R_EXPERIENCIAS = 'experiencias';

/** Bloques de experiencia del v2 (la ficha técnica imprime los dos últimos trabajos). */
export const MAX_EXPERIENCIAS = 2;

/** Largo de las columnas de db_hr (ExperienciaLaboral, FormacionCandidato, ExperienciaResumen). */
const LARGO_TEXTO = 255;
const LARGO_CARGO = 64;
const LARGO_TIEMPO_TOTAL = 100;

// ───────────────────────────── Predicados ─────────────────────────────

/** «¿Tiene experiencia laboral?» = Sí (InscripcionCampos: siNo(tiene_experiencia)). */
export const conExperiencia: PredicadoFicha = (f: FichaAspirante) => siNoIC(leerRuta(f, R_TIENE_EXPERIENCIA)) === true;
/** «¿Estudia actualmente?» = Sí. */
export const estudiaSi: PredicadoFicha = (f: FichaAspirante) => siNoIC(leerRuta(f, R_ESTUDIA)) === true;
/** «¿Estudia actualmente?» = No. */
export const estudiaNo: PredicadoFicha = (f: FichaAspirante) => siNoIC(leerRuta(f, R_ESTUDIA)) === false;

/**
 * El bloque de experiencia `indice` cuenta para InscripcionCampos: el primero siempre que tenga
 * experiencia; el segundo solo si hay dos experiencias con empresa.
 */
export const bloqueCuenta: PredicadoFicha = (f: FichaAspirante, c?: ContextoItem) => (c?.indice ?? 0) < bloquesExperiencia(f);

// ───────────────────────────── Ayudantes de declaración ─────────────────────────────

/** Agrega un largo máximo sin perder las demás validaciones que trae el v2. */
function conMaximo(campo: CampoFicha, maximo: number): CampoFicha {
  if (campo.validaciones?.maximo !== undefined) return campo;
  return { ...campo, validaciones: { ...(campo.validaciones ?? {}), maximo } };
}

type ClavePreguntaExperiencia = keyof ReturnType<typeof preguntasExperiencia>;

/** La clave de `preguntasExperiencia` de una pregunta del bloque 1 («Experiencia 1 · su cargo» → 'cargo'). */
function clavePreguntaExperiencia(pregunta: unknown): ClavePreguntaExperiencia {
  const q = preguntasExperiencia(1);
  const clave = (Object.keys(q) as ClavePreguntaExperiencia[]).find((k) => q[k] === pregunta);
  if (!clave) throw new Error(`[aspirante] estudios-experiencia: «${String(pregunta)}» no es una pregunta de experiencia.`);
  return clave;
}

/**
 * Un campo del bloque repetible de experiencias a partir del campo del v2 del bloque 1
 * (`nombreEmpresa1`…): ruta RELATIVA al ítem, pregunta por índice («Experiencia 1 · …»,
 * «Experiencia 2 · …») y la regla del bloque (`bloqueCuenta`).
 */
function campoExperiencia(nombreV2: string, ajustes: Partial<CampoFicha> = {}, maximo?: number): CampoFicha {
  const enlace = enlaceV2(nombreV2);
  const ruta = enlace?.ruta ?? '';
  const prefijo = `${R_EXPERIENCIAS}.0.`;
  if (!ruta.startsWith(prefijo)) throw new Error(`[aspirante] estudios-experiencia: «${nombreV2}» no es del bloque de experiencia 1.`);
  const clavePregunta = clavePreguntaExperiencia(enlace?.pregunta);
  const c = desdeV2(nombreV2, {
    subseccion: 'empresas',
    clave: ruta.slice(prefijo.length),
    pregunta: (i: number) => preguntasExperiencia(i + 1)[clavePregunta],
    cuentaSi: bloqueCuenta,
    ...ajustes,
  });
  return maximo === undefined ? c : conMaximo(c, maximo);
}

/** Un campo del v2 con su enlace (y, si se da, el largo máximo de su columna). */
function campo(nombreV2: string, subseccion: string, ajustes: Partial<CampoFicha> = {}, maximo?: number): CampoFicha {
  const c = desdeV2(nombreV2, { ...ajustes, subseccion });
  return maximo === undefined ? c : conMaximo(c, maximo);
}

/** Jefe registrado solo como nombre completo (fichas viejas): sin nombres ni apellidos partidos. */
function soloNombreJefe(_f: FichaAspirante, c?: ContextoItem): boolean {
  const item: Record<string, unknown> = c?.item ?? {};
  return llenoTexto(item['nombre_jefe']) && !llenoTexto(item['jefe_primer_nombre']) && !llenoTexto(item['jefe_primer_apellido']);
}

// ───────────────────────────── Subsecciones ─────────────────────────────

export const SUBSECCIONES_ESTUDIOS_EXPERIENCIA: readonly SubseccionAspirante[] = Object.freeze([
  // ⑧ Estudios
  { clave: 'estudios', titulo: 'Estudios', descripcion: 'Cuéntenos hasta dónde estudió.' },
  { clave: 'estudia-ahora', titulo: 'Lo que estudia ahora', visible: estudiaSi },
  {
    clave: 'ya-no-estudia',
    titulo: 'Lo que estudió',
    descripcion: 'Si eligió «Sin estudio» o no terminó ningún estudio, deje vacío lo que no aplique.',
    visible: estudiaNo,
  },
  // ⑨ Experiencia laboral
  {
    clave: 'experiencia',
    titulo: 'Experiencia laboral',
    descripcion: 'Cuéntenos qué sabe hacer en flores. Si nunca ha trabajado formalmente, elija «No».',
  },
  {
    clave: 'empresas',
    titulo: 'Empresas donde trabajó',
    descripcion:
      'La experiencia 1 es la última empresa donde trabajó. ¿Trabajó en otra empresa antes de esa? '
      + 'Agréguela con «Agregar experiencia».',
    visible: conExperiencia,
    repetible: { ruta: R_EXPERIENCIAS, maximo: MAX_EXPERIENCIAS, minimo: 1, etiquetaItem: 'Experiencia' },
  },
  { clave: 'flores', titulo: 'Su experiencia en flores', visible: conExperiencia },
  { clave: 'trabajo-actual', titulo: 'Trabajo actual y con nosotros' },
  { clave: 'vehiculo', titulo: 'Vehículo y licencia' },
]);

// ───────────────────────────── Campos ─────────────────────────────

const JEFE_REGISTRADO: CampoFicha = {
  // Se muestra para que se sepa por qué nombres y apellidos del jefe no salen en rojo:
  // InscripcionCampos los da por llenos con el nombre completo viejo.
  clave: 'nombre_jefe',
  etiqueta: 'Jefe registrado (nombre completo)',
  tipo: 'solo-lectura',
  subseccion: 'empresas',
  ancho: 'completo',
  ayuda: 'Así quedó guardado antes. Si lo escribe en nombres y apellidos del jefe, se actualiza.',
  visible: soloNombreJefe,
};

export const CAMPOS_ESTUDIOS_EXPERIENCIA: readonly CampoFicha[] = Object.freeze([
  // ── ⑧ Estudios ──
  campo('escolaridad', 'estudios'),
  campo('nivelEducacionSuperior', 'estudios'),
  campo('estudiaActualmente', 'estudios'),

  // Si estudia ahora (comparten columna con la rama de abajo: ver la cabecera del archivo).
  campo('queEstudiaActualmente', 'estudia-ahora', {}, LARGO_TEXTO),
  campo('institucionActual', 'estudia-ahora', {}, LARGO_TEXTO),
  campo('anoFinalizacionPrevisto', 'estudia-ahora'),

  // Si ya no estudia: el título solo cuenta si el grado lo da; institución y año, si estudió algo.
  // 11-28: el título sale del grado (Transición / Primaria, con candado) y con «Otros» se elige de la
  // lista de títulos de Colombia (con Bachiller); con «Sin estudio» no se pregunta. Sin nota de ayuda.
  campo('tituloObtenido', 'ya-no-estudia', {
    valorFijo: (f) => tituloFijoDelGrado(leerRuta(f, 'formaciones.0.nivel'))?.valor ?? null,
  }, LARGO_TEXTO),
  campo('nombreInstitucion', 'ya-no-estudia', {}, LARGO_TEXTO),
  campo('anoFinalizacion', 'ya-no-estudia'),

  // ── ⑨ Experiencia laboral ──
  campo('experienciaLaboral', 'experiencia'),

  // Cada bloque de experiencia (rutas relativas a `experiencias.N`): las preguntas del bloque 1
  // del v2. La etiqueta de la empresa no dice «última» porque sirve para los dos bloques.
  campoExperiencia('nombreEmpresa1', { etiqueta: 'Nombre de la empresa' }, LARGO_TEXTO),
  campoExperiencia('telefonosEmpresa1'),
  campoExperiencia('departamentoEmpresa1'),
  // El municipio depende del departamento DEL MISMO bloque.
  campoExperiencia('municipioEmpresa1', { dependeDe: 'departamento' }),
  campoExperiencia('barrioEmpresa1', {}, LARGO_TEXTO),
  campoExperiencia('direccionEmpresa1', { placeholder: 'CALLE 12 # 33-24' }, LARGO_TEXTO),
  campoExperiencia('cargoEmpresa1', {}, LARGO_CARGO),
  campoExperiencia('fechaRetiro1', { validaciones: { fechaMinima: '1960-01-01' } }),
  campoExperiencia('motivoRetiro1'),
  campoExperiencia('tiempoTrabajado1'),
  campoExperiencia('nombreJefe1', {
    estaLleno: (_v: unknown, _f: FichaAspirante, c?: ContextoItem) => llenoNombresJefe(c?.item),
  }, LARGO_TEXTO),
  campoExperiencia('apellidoJefe1', {
    estaLleno: (_v: unknown, _f: FichaAspirante, c?: ContextoItem) => llenoApellidosJefe(c?.item),
  }, LARGO_TEXTO),
  campoExperiencia('cargoJefe1', {}, LARGO_CARGO),
  campoExperiencia('telefonoJefe1'),
  JEFE_REGISTRADO,

  // Área, labores y tiempo total (las labores y «otras empresas» no tienen «ninguna»: sin pregunta).
  campo('areaExperiencia', 'flores'),
  campo('laboresCultivo', 'flores'),
  campo('laboresPoscosecha', 'flores'),
  campo('laboresMantenimiento', 'flores'),
  campo('laboresSupervision', 'flores'),
  campo('tiempoExperiencia', 'flores', {}, LARGO_TIEMPO_TOTAL),
  campo('empresas_laborado', 'flores'),

  // Trabajo actual y con nosotros.
  campo('estaTrabajando', 'trabajo-actual'),
  campo('empresaActual', 'trabajo-actual', {}, LARGO_TEXTO),
  campo('tipoTrabajo', 'trabajo-actual'),
  campo('tipoContrato', 'trabajo-actual'),
  campo('trabajoAntes', 'trabajo-actual'),
  campo('solicitoAntes', 'trabajo-actual'),

  // Vehículo y licencia.
  campo('tieneVehiculo', 'vehiculo'),
  campo('licenciaConduccion', 'vehiculo', {}, LARGO_TEXTO),
  campo('categoriaLicencia', 'vehiculo', {}, LARGO_TEXTO),
]);

/** «Su hoja de vida»: solo el estado; opcional, no cuenta en el avance (sin pregunta). */
export const ADJUNTOS_ESTUDIOS_EXPERIENCIA: readonly AdjuntoSeccion[] = Object.freeze([
  { clave: 'hoja_de_vida', etiqueta: 'Hoja de vida (opcional)', ayuda: 'Es opcional y no cuenta en el avance.' },
]);

// ───────────────────────────── PATCH ─────────────────────────────

function textoLimpio(v: unknown): string {
  return v === null || v === undefined || typeof v === 'object' ? '' : String(v).replace(/\s+/g, ' ').trim();
}

function comoFila(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {};
}

/**
 * `datos` del PATCH: el armado por defecto (solo lo cambiado; las listas `formaciones` y
 * `experiencias`, completas) más lo que el v2 deriva al enviar:
 *   · `experiencias[i].nombre_jefe` = nombres + apellidos del jefe (el v2 lo manda siempre; los
 *     reportes lo leen). Si el bloque no tiene ninguna de las dos partes, se deja el nombre
 *     completo que ya tenía.
 *   · Las filas de experiencia que la vista no muestra (de la 3.ª en adelante, fichas viejas) se
 *     reenvían tal cual para que el reemplazo de la lista no las borre. Solo las que tienen empresa:
 *     sin ella el backend rechazaría una fila que la persona no puede ver.
 * Las filas vacías (un bloque agregado y dejado en blanco) las salta el backend.
 */
export function aDatosEstudiosExperiencia(valores: ValoresSeccion, ficha: FichaAspirante | null): DatosPatch {
  const datos = construirDatosPorDefecto({ campos: CAMPOS_ESTUDIOS_EXPERIENCIA }, valores, ficha);
  const lista = datos[R_EXPERIENCIAS];
  if (Array.isArray(lista)) {
    const filas = lista.map(comoFila);
    for (const fila of filas) {
      const jefe = [fila['jefe_primer_nombre'], fila['jefe_primer_apellido']].map(textoLimpio).filter(Boolean).join(' ');
      if (jefe) fila['nombre_jefe'] = jefe;
    }
    const guardadas: readonly FichaExperiencia[] = Array.isArray(ficha?.experiencias) ? (ficha?.experiencias ?? []) : [];
    const ocultas = guardadas
      .slice(MAX_EXPERIENCIAS)
      .filter((r) => llenoTexto(r?.empresa))
      .map((r) => clonarProfundo(r) as Record<string, unknown>);
    datos[R_EXPERIENCIAS] = [...filas, ...ocultas];
  }
  return datos;
}

export const SECCION_ESTUDIOS_EXPERIENCIA = definirSeccion({
  slug: 'estudios-experiencia',
  menu: 'Estudios y experiencia',
  titulo: 'Estudios y experiencia',
  orden: 4,
  descripcion: 'Estudios, experiencia laboral, trabajo actual, vehículo y hoja de vida.',
  seccionesIC: ['ESTUDIOS', 'EXPERIENCIA'],
  subsecciones: SUBSECCIONES_ESTUDIOS_EXPERIENCIA,
  campos: CAMPOS_ESTUDIOS_EXPERIENCIA,
  adjuntos: ADJUNTOS_ESTUDIOS_EXPERIENCIA,
  aDatos: aDatosEstudiosExperiencia,
});
