/**
 * Vista «Datos personales» (/dashboard/aspirante/datos-personales). Es la PRIMERA vista y la que crea
 * la ficha cuando la persona todavía no tiene (SLUG_CREA_FICHA).
 *
 * Fuente: el formulario GENERAL v2 de Tu-Apo-Web (form-vacancies-v2.esquema.ts, copiado en
 * utils/esquema-v2.ts), con sus mismos campos, orden, catálogos, ayudas y reglas. Aquí se ve como una
 * página con un bloque por paso del v2:
 *
 *   paso del v2                               bloque (subsección)   campos
 *   ① Autorización de datos                   autorizacion          fuenteVacante, oficina
 *   Su número de documento                    documento             tipoDoc, numeroCedula (SOLO LECTURA)
 *   Su foto                                   —                     adjunto «foto» (solo estado)
 *   ② Sus datos personales                    personales            pApellido, sApellido, pNombre, sNombre, genero, rh, lateralidad
 *   Confirme su correo                        correo                contacto.email (SOLO LECTURA; no se confirma aquí)
 *   Foto de su documento                      —                     adjuntos «cedula_frente», «cedula_reverso» (solo estado)
 *   ④ Dónde nació y dónde sacó el documento   nacimiento            los 6 campos del paso
 *
 * Los adjuntos los pinta VistaSeccionComponent en su bloque «Documentos», al final de la página.
 *
 * Preguntas de InscripcionCampos (ms-hr) que cuenta esta vista, cada una en UN solo campo o adjunto:
 *   AUTORIZACION (2) · PERSONALES (6) · FOTOS (3) · NACIMIENTO (6) = 17, siempre (ninguna es condicional).
 * Sin pregunta, así que nunca salen en rojo: segundo apellido, segundo nombre, tipo y número de
 * documento. La casilla de autorización del v2 y la confirmación del correo no se guardan en la ficha:
 * no se piden aquí.
 *
 *   campo del v2                          → clave de la ficha (lectura)  → PATCH
 *   fuenteVacante / oficina               → entrevista.como_se_entero / entrevista.oficina → entrevistas[0].*
 *                                           (la `oficina` suelta que manda el v2 el validador del módulo la rechaza)
 *   tipoDoc / numeroCedula                → tipo_doc / numero_documento  (solo lectura: no se envían)
 *   pApellido sApellido pNombre sNombre   → primer_apellido segundo_apellido primer_nombre segundo_nombre
 *   genero / rh / lateralidad             → sexo / rh / zurdo_diestro
 *   correo                                → contacto.email               (solo lectura; al CREAR la ficha
 *                                           se manda el correo de la cuenta, ver conCorreoDeCuenta)
 *   departamento/municipioNacimiento      → info_cc.depto_nacimiento / info_cc.mpio_nacimiento
 *   fechaNacimiento                       → fecha_nacimiento
 *   departamento/municipioExpedicionCC    → info_cc.depto_expedicion / info_cc.mpio_expedicion
 *   fechaExpedicionCC                     → info_cc.fecha_expedicion
 *   foto / cedula_frente / cedula_reverso → adjuntos.* (solo estado)
 *
 * Reglas del v2 que se conservan (form-vacancies-v2.ts, validación del paso «nacimiento» y selectores de
 * año): la edad mínima es 18 años, el año de nacimiento va desde 1940, el de expedición desde 1960, la
 * expedición no puede ser futura ni anterior al nacimiento. Nombres y apellidos: solo letras (regla
 * «nombre» del v2) y hasta 100 caracteres (largo de la columna).
 */
import { DatosPatch, FichaAspirante } from '../../models/ficha.model';
import { AdjuntoSeccion, CampoFicha, SeccionAspirante, SubseccionAspirante, ValoresSeccion } from '../../models/seccion.model';
import { construirDatosPorDefecto, definirSeccion } from '../../utils/definir-seccion';
import { camposDePasoV2, desdeV2 } from '../../utils/desde-v2';
import { CAPTURAS_V2, PASOS_V2 } from '../../utils/esquema-v2';
import { PREGUNTAS_IC } from '../../utils/inscripcion-campos';
import { edadCumplida, estaVacio, fechaDeIso, leerRuta } from '../../utils/ruta-ficha';

// ───────────────────────────── Bloques (uno por paso del v2 con campos) ─────────────────────────────

export const SUB_DATOS_PERSONALES = {
  autorizacion: 'autorizacion',
  documento: 'documento',
  personales: 'personales',
  correo: 'correo',
  nacimiento: 'nacimiento',
} as const;

const S = SUB_DATOS_PERSONALES;

/** Título del paso en el v2 (si el v2 lo cambia, aquí se ve igual). */
function tituloPaso(clave: string, porDefecto: string): string {
  return PASOS_V2.find((p) => p.clave === clave)?.titulo ?? porDefecto;
}

function ayudaPaso(clave: string): string | undefined {
  return PASOS_V2.find((p) => p.clave === clave)?.ayuda;
}

const subsecciones: readonly SubseccionAspirante[] = [
  {
    clave: S.autorizacion,
    titulo: tituloPaso('autorizacion', 'Autorización de datos'),
    descripcion: 'Cómo se enteró de la vacante y la oficina donde se va a presentar.',
  },
  {
    clave: S.documento,
    titulo: tituloPaso('documento', 'Su número de documento'),
    descripcion: 'El tipo y el número de documento no se cambian aquí. Si están mal, avise en la oficina.',
  },
  {
    clave: S.personales,
    titulo: tituloPaso('personales', 'Sus datos personales'),
    descripcion: ayudaPaso('personales'),
  },
  {
    // En el v2 este paso CONFIRMA el correo con un código. Aquí solo se muestra: no se repite.
    clave: S.correo,
    titulo: 'Su correo',
    descripcion:
      'A este correo le llegan la citación y sus datos de acceso. Aquí solo se muestra: si falta o está mal, pídalo en la oficina.',
  },
  {
    clave: S.nacimiento,
    titulo: tituloPaso('nacimiento', 'Dónde nació y dónde sacó el documento'),
    descripcion: ayudaPaso('nacimiento'),
  },
];

// ───────────────────────────── Reglas del v2 ─────────────────────────────

/** Edad mínima para postularse (form-vacancies-v2.ts, paso «nacimiento»). */
export const EDAD_MINIMA_V2 = 18;
/** Primer año que ofrece el selector de la fecha de nacimiento del v2. */
export const ANIO_MINIMO_NACIMIENTO = 1940;
/** Primer año que ofrece el selector de la fecha de expedición del v2. */
export const ANIO_MINIMO_EXPEDICION = 1960;
/** Largo de las columnas de nombres y apellidos (tabla_contratacion_Candidato). */
const LARGO_NOMBRE = 100;

/** Problema de la fecha de nacimiento (además de «no futura»), o null. Mismos textos que el v2. */
export function problemaFechaNacimiento(valor: unknown, referencia: Date = new Date()): string | null {
  const f = fechaDeIso(valor);
  if (!f) return null;
  if (f.getFullYear() < ANIO_MINIMO_NACIMIENTO) return `Revise el año: no puede ser antes de ${ANIO_MINIMO_NACIMIENTO}.`;
  const edad = edadCumplida(valor, referencia);
  if (edad !== null && edad >= 0 && edad < EDAD_MINIMA_V2) return `Con ${edad} años todavía no podemos recibir su postulación.`;
  return null;
}

/** Problema de la fecha de expedición (además de «no futura»), o null. Mismos textos que el v2. */
export function problemaFechaExpedicion(expedicion: unknown, nacimiento: unknown): string | null {
  const exp = fechaDeIso(expedicion);
  if (!exp) return null;
  if (exp.getFullYear() < ANIO_MINIMO_EXPEDICION) return `Revise el año: no puede ser antes de ${ANIO_MINIMO_EXPEDICION}.`;
  const nac = fechaDeIso(nacimiento);
  if (nac && exp < nac) return 'No puede ser anterior a su nacimiento. Revise el año.';
  return null;
}

/** Agrega `maximo` a las validaciones que trae el campo del v2 (sin perder su regla). */
function conMaximo(campo: CampoFicha, maximo: number): CampoFicha {
  return { ...campo, validaciones: { ...(campo.validaciones ?? {}), maximo } };
}

// ───────────────────────────── Campos ─────────────────────────────

const PER = PREGUNTAS_IC.PERSONALES;

const NOMBRES: ReadonlySet<string> = new Set(['primer_apellido', 'segundo_apellido', 'primer_nombre', 'segundo_nombre']);

export const CAMPOS_DATOS_PERSONALES: readonly CampoFicha[] = [
  // ① Autorización de datos: cómo se enteró y la oficina (la casilla de autorización no se guarda).
  // En el v2 van a lo ancho de su paso; aquí, a dos columnas (en teléfono, a lo ancho).
  desdeV2('fuenteVacante', { subseccion: S.autorizacion, ancho: 'doble' }),
  // Ayuda del enlace GENERAL del v2 (`ayudaDe`): nadie llega con la oficina puesta.
  desdeV2('oficina', { subseccion: S.autorizacion, ancho: 'doble', ayuda: 'Elija la oficina donde se va a presentar.' }),

  // Su número de documento: la llave de la ficha. Solo lectura y sin pregunta (nunca en rojo).
  desdeV2('tipoDoc', { subseccion: S.documento, ayuda: undefined }),
  desdeV2('numeroCedula', { subseccion: S.documento, ayuda: undefined }),

  // ② Sus datos personales (el correo del v2 va en su propio bloque, de solo lectura).
  ...camposDePasoV2('personales', S.personales).map((c) => (NOMBRES.has(c.clave) ? conMaximo(c, LARGO_NOMBRE) : c)),

  // Confirme su correo: solo se muestra. Cuenta como «Correo» en InscripcionCampos.
  {
    clave: 'contacto.email',
    etiqueta: 'Correo electrónico',
    tipo: 'solo-lectura',
    subseccion: S.correo,
    pregunta: PER.correo,
    ancho: 'doble',
    ayuda: 'El correo no se cambia desde aquí.',
  },

  // ④ Dónde nació y dónde sacó el documento. Las fechas son tres listas a lo ancho (día, mes, año),
  // igual que en el v2: campo-ficha las pinta así y les da la fila entera (el `ancho` de aquí no cuenta).
  ...camposDePasoV2('nacimiento', S.nacimiento, {
    fechaNacimiento: {
      ancho: 'normal',
      validaciones: { fechaNoFutura: true, validar: (valor) => problemaFechaNacimiento(valor) },
    },
    fechaExpedicionCC: {
      ancho: 'normal',
      validaciones: {
        fechaNoFutura: true,
        validar: (valor, ficha) => problemaFechaExpedicion(valor, leerRuta(ficha, 'fecha_nacimiento')),
      },
    },
  }),
];

/** Captura del v2 por clave (título y ayuda de la foto y de las caras del documento). */
function captura(clave: string): { titulo?: string; ayuda?: string } {
  const c = CAPTURAS_V2.find((x) => x.clave === clave);
  return { titulo: c?.titulo, ayuda: c?.ayuda };
}

/** Su foto y Foto de su documento: solo estado (esta versión no sube archivos). Las tres cuentan. */
export const ADJUNTOS_DATOS_PERSONALES: readonly AdjuntoSeccion[] = [
  { clave: 'foto', etiqueta: captura('foto').titulo ?? 'Foto de perfil', ayuda: captura('foto').ayuda, pregunta: PREGUNTAS_IC.FOTOS.foto },
  {
    clave: 'cedula_frente',
    etiqueta: captura('cedula_frente').titulo ?? 'Documento — cara 1 (frente)',
    ayuda: captura('cedula_frente').ayuda,
    pregunta: PREGUNTAS_IC.FOTOS.documentoFrente,
  },
  {
    clave: 'cedula_reverso',
    etiqueta: captura('cedula_reverso').titulo ?? 'Documento — cara 2 (respaldo)',
    ayuda: captura('cedula_reverso').ayuda,
    pregunta: PREGUNTAS_IC.FOTOS.documentoReverso,
  },
];

// ───────────────────────────── PATCH ─────────────────────────────

/**
 * `aDatos` de la vista: el comportamiento por defecto. Manda solo lo que cambió de ESTA vista:
 * escalares de primer nivel, `info_cc` con las claves cambiadas y `entrevistas: [ {...} ]` (la
 * entrevista de la ficha con la oficina o el «cómo se enteró» encima; el upsert no borra con null).
 * Pura: la prueban los tests.
 */
export function datosDatosPersonales(valores: ValoresSeccion, ficha: FichaAspirante | null): DatosPatch {
  return construirDatosPorDefecto({ campos: CAMPOS_DATOS_PERSONALES }, valores, ficha);
}

export const SECCION_DATOS_PERSONALES = definirSeccion({
  slug: 'datos-personales',
  menu: 'Datos personales',
  titulo: 'Datos personales',
  orden: 1,
  descripcion:
    'Cómo se enteró de la vacante, su documento, sus datos personales, su correo y dónde nació. ' +
    'Escríbalos igual a como aparecen en el documento de identidad.',
  seccionesIC: ['AUTORIZACION', 'PERSONALES', 'FOTOS', 'NACIMIENTO'],
  subsecciones,
  campos: CAMPOS_DATOS_PERSONALES,
  adjuntos: ADJUNTOS_DATOS_PERSONALES,
  aDatos: datosDatosPersonales,
});

// ───────────────────────────── Correo de la cuenta al crear la ficha ─────────────────────────────

function esObjeto(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Cuando todavía no hay ficha, el correo que se ve (solo lectura) es el de la CUENTA. El v2 siempre
 * lo manda, así que al crear la ficha se manda también aquí (en minúsculas, como lo arma el v2); si
 * no, la ficha nacería sin correo y desde el módulo ya no se podría poner. Con ficha existente nunca
 * se envía (el correo se cambia en la oficina).
 */
export function agregarCorreoDeCuenta(datos: DatosPatch, ficha: FichaAspirante | null, correoCuenta: unknown): DatosPatch {
  const correo = String(correoCuenta ?? '').trim().toLowerCase();
  if (ficha || !correo || !Object.keys(datos).length) return datos;
  const actual = datos['contacto'];
  const contacto: Record<string, unknown> = esObjeto(actual) ? { ...actual } : {};
  if (estaVacio(contacto['email'])) contacto['email'] = correo;
  return { ...datos, contacto };
}

/**
 * La sección con `aDatos` que agrega el correo de la cuenta al crear la ficha. La página la arma una
 * vez con `() => store.base()?.correo` (el config no puede importar el store: haría un ciclo con el
 * registro de secciones).
 */
export function conCorreoDeCuenta(seccion: SeccionAspirante, correoCuenta: () => string | null | undefined): SeccionAspirante {
  return Object.freeze({
    ...seccion,
    aDatos: (valores: ValoresSeccion, ficha: FichaAspirante | null) =>
      agregarCorreoDeCuenta(seccion.aDatos(valores, ficha), ficha, correoCuenta()),
  });
}
