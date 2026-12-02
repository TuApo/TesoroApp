/**
 * Contrato de API del módulo Aspirante (ms-hr, base /gestion_contratacion/aspirante).
 *
 * Todo en snake_case, tal como viaja. La «ficha» tiene la MISMA forma que devuelve
 * `ContratacionLegacyController.proyeccionCandidato` (el prefill del formulario público de
 * inscripción), que es espejo de lo que escribe `CandidatoFormUpsertService`. Por eso los
 * tipos de abajo son abiertos (`[clave: string]: unknown`): si el backend agrega una clave, la
 * vista la puede leer por su ruta sin tocar este archivo.
 */

/**
 * Las vistas del módulo (17-nov-2026): una por paso del formulario GENERAL v2 (Tu-Apo-Web
 * form-vacancies-v2), en su orden y con su nombre, más la vista General. Cada una cuenta UNA
 * sección de `InscripcionCampos` (ms-hr). Ver secciones/secciones.registry.ts.
 */
export type SlugVista =
  | 'autorizacion'
  | 'documento'
  | 'personales'
  | 'nacimiento'
  | 'residencia'
  | 'pareja'
  | 'hijos'
  | 'estudios'
  | 'experiencia'
  | 'emergencia'
  | 'padres'
  | 'evaluacion'
  | 'tallas'
  | 'ref-personales'
  | 'ref-familiares'
  | 'hogar'
  | 'billetera';

/**
 * Las seis vistas agrupadas que hubo hasta el 17-nov-2026. Siguen siendo las «secciones» que acepta
 * el PATCH de ms-hr (AspiranteDtos.SECCIONES; solo «datos-personales» crea la ficha) y las bases de
 * donde salen los campos de cada vista nueva.
 */
export type SeccionApi =
  | 'datos-personales'
  | 'residencia'
  | 'familia'
  | 'estudios-experiencia'
  | 'hogar-evaluacion'
  | 'tallas-billetera';

export type SlugSeccion = SlugVista | SeccionApi;

export const SLUGS_SECCION: readonly SlugVista[] = [
  'autorizacion', 'documento', 'personales', 'nacimiento', 'residencia', 'pareja', 'hijos', 'estudios',
  'experiencia', 'emergencia', 'padres', 'evaluacion', 'tallas', 'ref-personales', 'ref-familiares', 'hogar',
  'billetera',
];

/** La vista que crea la ficha cuando la persona todavía no tiene (lleva nombres y apellidos). */
export const SLUG_CREA_FICHA: SlugVista = 'personales';

/**
 * Slugs viejos → vista nueva (las rutas viejas redirigen aquí): los del registro de 5 pasos y las
 * seis vistas agrupadas (11-12 → 11-17).
 */
export const SLUGS_VIEJOS: Readonly<Record<string, SlugVista>> = Object.freeze({
  'pre-registro': 'personales',
  detalles: 'residencia',
  familia: 'pareja',
  experiencia: 'experiencia',
  finalizar: 'tallas',
  'datos-personales': 'personales',
  'estudios-experiencia': 'estudios',
  'hogar-evaluacion': 'hogar',
  'tallas-billetera': 'tallas',
});

/**
 * Secciones de `InscripcionCampos.Seccion` (ms-hr, contratacion/reportes/InscripcionCampos.java), en
 * el orden del enum. Son las del «Formulario %» del pipeline.
 */
export type ClaveSeccionIC =
  | 'AUTORIZACION' | 'PERSONALES' | 'FOTOS' | 'NACIMIENTO' | 'RESIDENCIA' | 'PAREJA' | 'HIJOS'
  | 'ESTUDIOS' | 'EXPERIENCIA' | 'EMERGENCIA' | 'PADRES' | 'EVALUACION' | 'TALLAS' | 'REF_PERSONALES'
  | 'REF_FAMILIARES' | 'HOGAR' | 'BILLETERA';

/** Copia de `InscripcionCampos.Seccion` (clave y etiqueta), en el orden del enum. */
export const SECCIONES_IC: readonly { clave: ClaveSeccionIC; etiqueta: string }[] = Object.freeze([
  { clave: 'AUTORIZACION', etiqueta: 'Cómo se enteró y oficina' },
  { clave: 'PERSONALES', etiqueta: 'Datos personales' },
  { clave: 'FOTOS', etiqueta: 'Foto y documento' },
  { clave: 'NACIMIENTO', etiqueta: 'Nacimiento y expedición' },
  { clave: 'RESIDENCIA', etiqueta: 'Residencia y contacto' },
  { clave: 'PAREJA', etiqueta: 'Estado civil y pareja' },
  { clave: 'HIJOS', etiqueta: 'Hijos' },
  { clave: 'ESTUDIOS', etiqueta: 'Estudios' },
  { clave: 'EXPERIENCIA', etiqueta: 'Experiencia laboral' },
  { clave: 'EMERGENCIA', etiqueta: 'Contacto de emergencia' },
  { clave: 'PADRES', etiqueta: 'Padres' },
  { clave: 'EVALUACION', etiqueta: 'Evaluación ocupacional' },
  { clave: 'TALLAS', etiqueta: 'Tallas de dotación' },
  { clave: 'REF_PERSONALES', etiqueta: 'Referencias personales' },
  { clave: 'REF_FAMILIARES', etiqueta: 'Referencias familiares' },
  { clave: 'HOGAR', etiqueta: 'Su hogar' },
  { clave: 'BILLETERA', etiqueta: 'Billetera digital' },
]);

/** Valor escalar tal como lo devuelve la proyección. */
export type ValorFicha = string | number | boolean | null | undefined;

/** Objeto anidado genérico de la ficha (info_cc, contacto, vivienda...). */
export type BloqueFicha = { [clave: string]: unknown };

export interface FichaFormacion extends BloqueFicha {
  nivel?: string;
  institucion?: string;
  titulo_obtenido?: string;
  anio_finalizacion?: number | string | null;
  estudios_extra?: string;
}

export interface FichaExperiencia extends BloqueFicha {
  empresa?: string | null;
  tiempo_trabajado?: string | null;
  direccion?: string | null;
  telefonos?: string | null;
  nombre_jefe?: string | null;
  cargo?: string | null;
  fecha_retiro?: string | null;
  motivo_retiro?: string | null;
  departamento?: string | null;
  municipio?: string | null;
  barrio?: string | null;
  jefe_primer_nombre?: string | null;
  jefe_primer_apellido?: string | null;
  cargo_jefe?: string | null;
  telefono_jefe?: string | null;
}

export interface FichaHijo extends BloqueFicha {
  nombre?: string | null;
  primer_nombre?: string | null;
  segundo_nombre?: string | null;
  primer_apellido?: string | null;
  segundo_apellido?: string | null;
  sexo?: string | null;
  fecha_nac?: string | null;
  numero_de_documento?: string | null;
  tipo_documento?: string | null;
  ocupacion?: string | null;
  curso?: string | null;
  soporte_cargado?: boolean;
  soporte_nombre?: string | null;
}

/** Fila de familiar: conyuge, padre, madre o emergencia. */
export interface FichaFamiliar extends BloqueFicha {
  nombre?: string | null;
  apellido?: string | null;
  numero_de_documento?: string | null;
  parentesco?: string | null;
  /** Cónyuge: «¿vive con usted?» (SI/NO). Padre/madre: VIVE / NO VIVE / NO LO CONOCE. */
  vive_con?: string | null;
  direccion?: string | null;
  barrio?: string | null;
  telefono?: string | null;
  ocupacion?: string | null;
  primer_nombre?: string | null;
  segundo_nombre?: string | null;
  primer_apellido?: string | null;
  segundo_apellido?: string | null;
  departamento?: string | null;
  municipio?: string | null;
}

export interface FichaReferencia extends BloqueFicha {
  nombre?: string | null;
  primer_nombre?: string | null;
  segundo_nombre?: string | null;
  primer_apellido?: string | null;
  segundo_apellido?: string | null;
  telefono?: string | null;
  ocupacion?: string | null;
  parentesco?: string | null;
  direccion?: string | null;
  departamento?: string | null;
  municipio?: string | null;
  tiempo_conoce?: string | null;
}

/**
 * Ficha del aspirante. Claves de primer nivel conocidas (ver proyeccionCandidato); las listas
 * (`formaciones`, `experiencias`, `hijos`, `referencias_*`) el upsert las REEMPLAZA enteras.
 */
export interface FichaAspirante extends BloqueFicha {
  tipo_doc?: string | null;
  numero_documento?: string | null;
  primer_nombre?: string | null;
  segundo_nombre?: string | null;
  primer_apellido?: string | null;
  segundo_apellido?: string | null;
  sexo?: string | null;
  fecha_nacimiento?: string | null;
  estado_civil?: string | null;
  departamento?: string | null;
  municipio?: string | null;
  rh?: string | null;
  zurdo_diestro?: string | null;
  info_cc?: BloqueFicha;
  contacto?: BloqueFicha;
  residencia?: BloqueFicha;
  vivienda?: BloqueFicha;
  experiencia_resumen?: BloqueFicha;
  dotacion?: BloqueFicha;
  evaluacion?: BloqueFicha;
  formaciones?: FichaFormacion[];
  experiencias?: FichaExperiencia[];
  hijos?: FichaHijo[];
  conyuge?: FichaFamiliar;
  padre?: FichaFamiliar;
  madre?: FichaFamiliar;
  emergencia?: FichaFamiliar;
  referencias_personales?: FichaReferencia[];
  referencias_familiares?: FichaReferencia[];
  /** Entrevista más reciente. OJO: el upsert la recibe como `entrevistas: [ {...} ]`. */
  entrevista?: BloqueFicha;
  formulario_paso?: number;
  formulario_completo?: number;
  hoja_vida_cargada?: boolean;
  hoja_vida_nombre?: string | null;
}

/**
 * Estado de los adjuntos. `true` = cargado, `false` = falta, `null` = no se pudo saber
 * (ms-documents no respondió, o no aplica). Esta versión SOLO muestra el estado: no hay subida.
 */
export interface AdjuntosFicha {
  hoja_de_vida: boolean | null;
  foto: boolean | null;
  cedula_frente: boolean | null;
  cedula_reverso: boolean | null;
  /** Uno por hijo, en el mismo orden de `ficha.hijos`. */
  soportes_hijos: (boolean | null)[];
}

export type ClaveAdjunto = Exclude<keyof AdjuntosFicha, 'soportes_hijos'>;

/** Lo que se sabe de la CUENTA (no de la ficha): sirve para arrancar cuando aún no hay ficha. */
export interface BaseCuenta {
  tipo_doc: string | null;
  numero_documento: string | null;
  correo: string | null;
  nombres: string | null;
  apellidos: string | null;
  celular: string | null;
}

/** GET mi-ficha / GET fichas/{id}. */
export interface FichaRespuesta {
  existe: boolean;
  candidato_id: number | null;
  /** La ficha ya pasó por contratación: lo que se guarde va a la cola de la oficina. */
  pendiente_revision: boolean;
  ficha: FichaAspirante | null;
  adjuntos: AdjuntosFicha;
  base: BaseCuenta;
  /**
   * Hay ficha con ese documento, pero esta cuenta todavía no probó ser la dueña: el backend no la
   * entrega (`ficha` null) hasta confirmar la fecha de expedición (POST mi-ficha/vincular/). Solo
   * en modo propio; la oficina nunca lo recibe.
   */
  requiere_vinculo: boolean;
  /** false: esa ficha agotó los intentos de hoy o no tiene fecha registrada (la resuelve la oficina). */
  vinculo_por_fecha: boolean;
  /** Prueba de titularidad que emite el backend al vincular o al crear la ficha; se reenvía en ?vinculo=. */
  vinculo: string | null;
  /**
   * Avance de la ficha GUARDADA según `InscripcionCampos.evaluar` (ms-hr): el mismo «Formulario %»
   * de la cabecera del proceso y de Estado de candidatos › Inscritos. null = el backend no lo mandó
   * (sin ficha, o un backend anterior): entonces no se muestra ningún número.
   */
  formulario: FormularioInscripcion | null;
}

/** Una sección de `InscripcionCampos` en el bloque `formulario`. */
export interface SeccionFormulario {
  clave: ClaveSeccionIC;
  etiqueta: string;
  /** 0..100 (nunca 100 si falta algo); null = la sección no tiene preguntas para esta persona. */
  porcentaje: number | null;
  /** Preguntas sin contestar de la sección (0 = completa). */
  faltan: number;
  /** Opcionales: si el backend los manda, el grupo puede mostrar su propio porcentaje. */
  aplican?: number;
  llenos?: number;
}

/** Una pregunta sin contestar: la etiqueta EXACTA de InscripcionCampos («Hijo 2 · sexo»). */
export interface FaltanteFormulario {
  etiqueta: string;
  /** Clave de la sección de InscripcionCampos; '' si el backend no la mandó. */
  seccion: ClaveSeccionIC | '';
}

/** Bloque `formulario` de GET/PATCH mi-ficha y fichas/{id} (ms-hr: InscripcionCampos.evaluar). */
export interface FormularioInscripcion {
  /** 0..100; nunca 100 si falta algo. */
  porcentaje: number;
  /** '0-25' | '26-50' | '51-75' | '76-99' | '100'. */
  tramo: string;
  /** Preguntas que el formulario le muestra a esta persona. */
  aplican: number;
  /** De esas, cuántas están contestadas. */
  llenos: number;
  /** En el orden de InscripcionCampos.Seccion. */
  secciones: SeccionFormulario[];
  /** En el orden de las secciones. */
  faltantes: FaltanteFormulario[];
}

/** Datos de un PATCH: claves snake_case del upsert. Lo que no viene queda intacto. */
export type DatosPatch = Record<string, unknown>;

/** Cuerpo de PATCH mi-ficha / PATCH fichas/{id}. */
export interface PatchFicha {
  seccion: SlugSeccion;
  datos: DatosPatch;
}

/** Respuesta del PATCH: el mismo cuerpo del GET, ya actualizado, más el resultado. */
export interface PatchFichaRespuesta extends FichaRespuesta {
  /** true: el cambio quedó en la cola de revisión de la oficina (CambioPendienteService). */
  pendiente: boolean;
  mensaje: string;
}

/** Fila del buscador del personal (GET fichas/?q=). */
export interface FichaResumen {
  candidato_id: number;
  tipo_doc: string | null;
  numero_documento: string | null;
  nombre: string | null;
  oficina: string | null;
}

export interface ListaFichas {
  count: number;
  results: FichaResumen[];
}

/** Modo de trabajo: la ficha propia (mi-ficha) o la de un aspirante elegido (fichas/{id}). */
export type ModoAspirante = 'propio' | 'personal';

/** Lo que devuelve `AspiranteStore.guardar`. */
export interface ResultadoGuardado {
  pendiente: boolean;
  mensaje: string;
}

/** Error ya traducido para la interfaz. */
export interface ErrorAspirante {
  /** HTTP (0 = sin conexión). */
  status: number;
  /** 409: CORREO_CONFIRMADO, DOCUMENTO_AMBIGUO...; null si no vino. */
  codigo: string | null;
  /** Texto en español claro, listo para pintar. */
  mensaje: string;
  /** 422: { campo: mensaje }. La clave puede ser la ruta snake ('contacto.celular') o la hoja ('celular'). */
  errores: Record<string, string>;
}

export const ADJUNTOS_VACIOS: Readonly<AdjuntosFicha> = Object.freeze({
  hoja_de_vida: null,
  foto: null,
  cedula_frente: null,
  cedula_reverso: null,
  soportes_hijos: [] as (boolean | null)[],
});

export const BASE_VACIA: Readonly<BaseCuenta> = Object.freeze({
  tipo_doc: null,
  numero_documento: null,
  correo: null,
  nombres: null,
  apellidos: null,
  celular: null,
});
