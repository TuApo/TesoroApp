/**
 * Modelo de las VISTAS del módulo Aspirante: cómo se declara una sección (vista) para que el
 * módulo la pinte, la valide, marque en rojo lo que falta y arme el PATCH.
 *
 * Una sección se declara con `definirSeccion({...})` (utils/definir-seccion.ts), que completa
 * `completitud` y `aDatos` con el comportamiento por defecto si no se dan.
 *
 * QUÉ FALTA (en rojo) — misma regla de `InscripcionCampos` (ms-hr), ver utils/inscripcion-campos.ts:
 *   un campo FALTA si está visible, tiene `pregunta`, su `cuentaSi` se cumple y su valor no está
 *   «lleno» (`lleno(valor, tipoLlenoDe(campo))`, o `estaLleno` si el campo lo trae). Un campo sin
 *   `pregunta` (segundo nombre, labores de flores, hoja de vida…) nunca sale en rojo.
 *
 * EL AVANCE (% y «Faltan N») no sale de aquí: sale del bloque `formulario` que manda ms-hr (ver
 * utils/avance.ts). Lo de aquí solo sirve para pintar y para contar mientras se edita sin guardar.
 */
import { AdjuntosFicha, ClaveAdjunto, ClaveSeccionIC, DatosPatch, FichaAspirante, FormularioInscripcion, SeccionApi, SlugSeccion } from './ficha.model';
import { CatalogoCampo, OpcionCatalogo } from './catalogo.model';

export type TipoCampo =
  | 'texto'              // input de una línea (por defecto se guarda en MAYÚSCULAS, ver `mayusculas`)
  | 'numero'             // input numérico; se guarda como número
  | 'fecha'              // input de fecha nativo; se guarda 'YYYY-MM-DD'
  | 'seleccion'          // desplegable de una opción (catálogo u `opciones`)
  | 'seleccion-multiple' // desplegable múltiple; se guarda como texto unido por `formato.separador` (', ')
  | 'si-no'              // desplegable Sí/No; se guarda booleano (o 'SI'/'NO' con formato.siNo = 'texto')
  | 'area'               // texto largo (textarea)
  | 'telefono'           // solo dígitos, 7 a 10 (o celular con validaciones.celular)
  | 'correo'             // correo electrónico
  | 'direccion'          // dirección guiada como el v2: vía + «N1 # N2-N3» + complemento; se guarda el texto compuesto
  | 'solo-lectura';      // se muestra, nunca se envía (tipo y número de documento, correo)

/**
 * Cómo decide `InscripcionCampos` si una respuesta está llena (utils/inscripcion-campos.ts → `lleno`):
 *   · 'texto'    → no nulo y fuera de BASURA ('', 'N/A', 'NA', '-', '.', '0', 'X', 'NULL', 'SIN DATO'…)
 *                  (InscripcionCampos.texto / lleno). Defecto de todo lo que no sea si-no, fecha o número.
 *   · 'dato'     → no nulo y, si es texto, no en blanco: «No», 0 y una fecha son respuestas
 *                  (InscripcionCampos.dato / respondido). Defecto de 'si-no', 'fecha' y 'numero'.
 *   · 'positivo' → número mayor que 0 (InscripcionCampos.positivo): tallas, habitaciones, hermanos.
 *   · 'vive'     → SI/NO/VIVE/NO VIVE/true/false/1/0 (InscripcionCampos.vive != null): «vive con
 *                  usted» de la pareja y «lo conoce o vive» de papá y mamá.
 */
export type TipoLleno = 'texto' | 'dato' | 'positivo' | 'vive';

/**
 * Contexto de un ítem de una subsección repetible (hijos). Los predicados de los campos de un
 * ítem lo reciben como segundo argumento.
 */
export interface ContextoItem {
  /** El ítem en forma ficha, con lo que el usuario lleva escrito. */
  item: Record<string, unknown>;
  /** 0 = primer ítem. */
  indice: number;
}

/**
 * Predicado sobre la ficha. En la vista recibe la ficha VIVA (la del servidor con lo que el
 * usuario lleva escrito encima, ya en forma ficha: booleanos para si-no, texto unido para
 * selección múltiple); fuera de la vista, la ficha del servidor.
 */
export type PredicadoFicha = (ficha: FichaAspirante, contexto?: ContextoItem) => boolean;

/**
 * La etiqueta EXACTA con la que `InscripcionCampos` cuenta la pregunta («Primer apellido»,
 * «Pareja · teléfono»). En un bloque repetible es una función del índice del ítem (0 = el
 * primero): `(i) => \`Hijo ${i + 1} · sexo\``. Use las constantes de utils/inscripcion-campos.ts
 * (PREGUNTAS_IC, preguntaHijo…), no las escriba a mano.
 */
export type PreguntaCampo = string | ((indice: number) => string);

/** Validaciones de un campo. Todas son opcionales y se combinan. Un campo vacío nunca falla por formato. */
export interface ValidacionesCampo {
  /** Texto: largo máximo. Número: valor máximo. */
  maximo?: number;
  /** Texto: largo mínimo. Número: valor mínimo. */
  minimo?: number;
  soloDigitos?: boolean;
  /** Letras, espacios, tildes, ñ, apóstrofo, guion y punto (como los nombres del formulario público). */
  soloLetras?: boolean;
  /** Celular colombiano: 10 dígitos que empiezan por 3. */
  celular?: boolean;
  /** Fecha: no puede ser posterior a hoy. */
  fechaNoFutura?: boolean;
  /** Fecha de nacimiento: edad mínima cumplida hoy. */
  edadMinima?: number;
  /** Fecha de nacimiento: edad máxima cumplida hoy. */
  edadMaxima?: number;
  /** Fecha: mínima permitida 'YYYY-MM-DD'. */
  fechaMinima?: string;
  patron?: RegExp;
  /** Mensaje cuando no cumple `patron`. */
  mensajePatron?: string;
  /**
   * Regla propia. Devuelve el mensaje de error, o null si está bien. `valor` llega en forma
   * ficha (lo que se enviaría); `ficha` es la ficha viva. No se llama con el campo vacío.
   */
  validar?: (valor: unknown, ficha: FichaAspirante, contexto?: ContextoItem) => string | null;
}

export interface CampoFicha {
  /**
   * Ruta snake en la ficha, con puntos: 'primer_nombre', 'info_cc.fecha_expedicion',
   * 'referencias_personales.0.telefono'. En una subsección REPETIBLE la ruta es relativa al
   * ítem ('primer_nombre' dentro de 'hijos.N').
   */
  clave: string;
  etiqueta: string;
  tipo: TipoCampo;
  /** Clave de la SubseccionAspirante a la que pertenece. */
  subseccion: string;
  /**
   * La pregunta de `InscripcionCampos` que responde este campo. Sin ella el campo NUNCA sale en
   * rojo ni cuenta mientras se edita (segundo nombre, labores, otras empresas, tipo y número de
   * documento…). Ver PreguntaCampo.
   */
  pregunta?: PreguntaCampo;
  /**
   * Cuándo InscripcionCampos cuenta la pregunta, si no basta con que el campo esté visible
   * (p. ej. «Título obtenido» solo si el grado da título; «Experiencia 2 · …» solo con dos
   * empresas). Por defecto: siempre que esté visible.
   */
  cuentaSi?: PredicadoFicha;
  /** Regla de «lleno» (TipoLleno). Por defecto: 'dato' para si-no, fecha y número; 'texto' para lo demás. */
  llenoComo?: TipoLleno;
  /**
   * Regla de «lleno» propia, cuando InscripcionCampos mira más de una columna (nombres =
   * primer_nombre o nombre; motivación = evaluación o entrevista…). Reemplaza a `llenoComo`.
   * `valor` llega en forma ficha; `ficha` es la ficha viva; `contexto`, el ítem si es repetible.
   * Ver los ayudantes de utils/inscripcion-campos.ts (llenoNombres, llenoApellidos, algunoCon…).
   */
  estaLleno?: (valor: unknown, ficha: FichaAspirante, contexto?: ContextoItem) => boolean;
  /**
   * Catálogo de opciones (seleccion, seleccion-multiple): una clave del módulo ('departamentos',
   * 'municipios'…) o un CÓDIGO del esquema v2 ('OCUPACIONES', 'PARENTESCOS_FAMILIARES', '@GRADOS',
   * '@TALLA_CAMISA', '@OCUPACION_HIJO'…). Ver models/catalogo.model.ts.
   */
  catalogo?: CatalogoCampo;
  /** Lista fija de opciones, en vez de `catalogo`. */
  opciones?: readonly OpcionCatalogo[];
  /**
   * Claves de los campos de los que depende el catálogo (cascada). Se buscan primero en el
   * mismo ítem (repetible), luego en la sección y, si no están, en la ficha por su ruta. Al
   * cambiar el padre, este campo se limpia. Ej.: municipio → dependeDe: 'departamento'.
   */
  dependeDe?: string | readonly string[];
  /** Por defecto visible. Un campo oculto no se valida, no sale en rojo y no se envía. */
  visible?: PredicadoFicha;
  /**
   * Valor que impone una regla (no se elige): mientras el campo esté visible y esto devuelva algo
   * distinto de null, el control queda con ese valor y la lista se pinta bloqueada (con candado).
   * «Título obtenido» con un grado de colegio = TRANSICION (1.º-5.º) o PRIMARIA (6.º-11.º) (11-28).
   * Al abrir la ficha el valor se muestra sin contarlo como cambio (abrir no autoguarda); viaja con
   * el siguiente guardado de la sección. Solo para campos que no están en una subsección repetible.
   */
  valorFijo?: (ficha: FichaAspirante) => unknown;
  validaciones?: ValidacionesCampo;
  /** Texto de ayuda bajo el campo. */
  ayuda?: string;
  placeholder?: string;
  /** Ancho en la rejilla: 'normal' (1 columna), 'doble' (2) o 'completo' (toda la fila). */
  ancho?: 'normal' | 'doble' | 'completo';
  /**
   * Ruta en el PATCH cuando no es la misma de lectura. Por defecto la misma, salvo
   * 'entrevista.*' → 'entrevistas.0.*' (el upsert lee la entrevista como lista).
   */
  claveDatos?: string;
  formato?: {
    /** si-no: 'booleano' (defecto, true/false) o 'texto' ('SI'/'NO'). */
    siNo?: 'booleano' | 'texto';
    /** seleccion-multiple: separador al guardar (defecto ', '; al leer se parte por ','). */
    separador?: string;
    /** seleccion: guardar como número. */
    numero?: boolean;
  };
  /** texto: guardar en mayúsculas. Defecto: true para 'texto', false para el resto. */
  mayusculas?: boolean;
}

/** Subsección repetible (hijos): cada ítem es un objeto de la lista `ruta` de la ficha. */
export interface RepetibleConfig {
  /** Lista en la ficha: 'hijos'. El PATCH la manda ENTERA (el upsert reemplaza la lista). */
  ruta: string;
  maximo: number;
  /** Mínimo de ítems que no se pueden quitar. Defecto 0. */
  minimo?: number;
  /** Nombre de un ítem: 'Hijo' → «Hijo 1», «Agregar hijo». */
  etiquetaItem: string;
  /**
   * Ruta (absoluta, en la ficha viva) de un campo numérico que fija cuántos ítems hay; p. ej.
   * 'vivienda.num_hijos_dependen_economicamente'. Con esto no hay botones de agregar/quitar.
   */
  cantidadDesde?: string;
  /** Adjunto por ítem a mostrar como chip (estado solamente). */
  adjuntoItem?: 'soportes_hijos';
}

export interface SubseccionAspirante {
  clave: string;
  titulo: string;
  descripcion?: string;
  visible?: PredicadoFicha;
  repetible?: RepetibleConfig;
}

/** Adjunto que la sección muestra (solo estado: cargado / falta / sin dato; no hay subida). */
export interface AdjuntoSeccion {
  clave: ClaveAdjunto;
  etiqueta: string;
  ayuda?: string;
  /**
   * Pregunta de InscripcionCampos que cuenta este adjunto (foto y las dos caras del documento:
   * PREGUNTAS_IC.FOTOS). Con ella, si falta se pinta en rojo. La hoja de vida no lleva.
   */
  pregunta?: string;
}

export interface Faltante {
  /** Ruta absoluta en la ficha ('hijos.1.primer_nombre') o 'adjunto:<clave>'. */
  clave: string;
  /** Etiqueta del campo en pantalla. */
  etiqueta: string;
  /** Pregunta de InscripcionCampos (la misma de `formulario.faltantes`). */
  pregunta: string;
  /** Clave de la subsección ('' para adjuntos). */
  subseccion: string;
  /** Índice del ítem en una subsección repetible; null si no aplica. */
  indice: number | null;
}

/** Conteo LOCAL (regla de utils/inscripcion-campos.ts) sobre los campos declarados en la vista. */
export interface Completitud {
  completos: number;
  total: number;
  faltantes: Faltante[];
}

/**
 * Valores que la vista entrega a `aDatos`, YA en forma ficha (lo que se enviaría), indexados
 * por RUTA ABSOLUTA de lectura:
 *   · campos normales: solo los visibles y editables que cambiaron respecto a la ficha del
 *     servidor (o, si la ficha aún no existe, todos los que tienen algo);
 *   · subsecciones repetibles: la ruta de la lista ('hijos') → la lista COMPLETA de ítems
 *     (cada ítem = el original del servidor con lo editado encima), solo si algo cambió.
 */
export type ValoresSeccion = Record<string, unknown>;

export interface SeccionAspirante {
  slug: SlugSeccion;
  /** Texto en el menú y en la navegación del módulo. */
  menu: string;
  /** Título de la página. */
  titulo: string;
  /** Orden en la navegación (1..17). */
  orden: number;
  /**
   * La «sección» que se manda en el PATCH a ms-hr cuando no es el `slug` (las vistas por paso
   * guardan con el nombre de la vista agrupada de la que salen: AspiranteDtos.SECCIONES).
   */
  seccionApi?: SeccionApi;
  descripcion?: string;
  /**
   * Secciones de InscripcionCampos que agrupa esta vista. Su «Faltan N» es la suma de los
   * `faltan` del backend para estas claves (utils/avance.ts). Cada clave va en UNA sola vista.
   */
  seccionesIC: readonly ClaveSeccionIC[];
  subsecciones: readonly SubseccionAspirante[];
  campos: readonly CampoFicha[];
  adjuntos?: readonly AdjuntoSeccion[];
  /**
   * Conteo LOCAL sobre una ficha (la regla de «falta»). Lo usa la vista mientras se edita; el
   * avance oficial es el del backend. `formulario` (opcional) decide el estado de los adjuntos.
   */
  completitud(ficha: FichaAspirante | null, adjuntos?: AdjuntosFicha | null, formulario?: FormularioInscripcion | null): Completitud;
  /** Arma `datos` del PATCH a partir de los valores cambiados. */
  aDatos(valores: ValoresSeccion, ficha: FichaAspirante | null): DatosPatch;
}
