/**
 * COPIA del esquema del formulario general v2 de Tu-Apo-Web, para que el módulo Aspirante declare
 * sus campos con las MISMAS preguntas, ayudas, catálogos y condiciones (ver utils/desde-v2.ts).
 *
 *   Origen: Tu-Apo-Web src/app/features/dashboard/submodules/forms/pages/form-vacancies-v2/
 *           form-vacancies-v2.esquema.ts (copiado el 12-nov-2026, sha256 378486e70aa1ffcf…).
 *   Cambios: solo los nombres de los tipos y constantes, para que no choquen con los del módulo
 *           (TipoCampo → TipoCampoV2, CampoDef → CampoV2, PasoDef → PasoV2, CapturaDef → CapturaV2,
 *           PASOS → PASOS_V2, CAMPOS_HIJO → CAMPOS_HIJO_V2, CAPTURAS → CAPTURAS_V2). Los datos son
 *           idénticos; si el v2 cambia, se vuelve a copiar.
 *
 * Lo que sigue es el archivo original.
 */

/**
 * Esquema del formulario público de vacantes (versión 2).
 *
 * El formulario viejo tenía las 138 preguntas escritas a mano en una plantilla de 1.475
 * líneas con 40 niveles de anidamiento: agregar un campo obligaba a bucear en ella, y las
 * listas de opciones vivían cableadas en TypeScript, así que cambiar "AMIGO" por "VECINO"
 * exigía recompilar y desplegar.
 *
 * Acá las preguntas son DATOS: cada una declara su tipo, su ayuda, su validación y —cuando
 * es una lista— el CÓDIGO DE CATÁLOGO que se lee de Parametrización. La plantilla es un
 * renderizador genérico. Consecuencias prácticas:
 *   - agregar o mover una pregunta es editar este archivo, no la plantilla;
 *   - cambiar las opciones de una lista NO requiere tocar el código: se hace desde el
 *     módulo de Parametrización y queda auditado ahí (created_at/updated_at/activo).
 *
 * Los `name` son EXACTAMENTE los del formulario raíz: el payload que se envía no cambia,
 * así que el backend y los reportes siguen viendo lo mismo. Los campos añadidos por los
 * RF-009..RF-049 se mapean sobre columnas que `by-document-upsert` YA acepta (las mismas
 * que usa el formulario de contratación), así que tampoco hubo migración de base.
 */

export type TipoCampoV2 =
  | 'texto' | 'textarea' | 'tel' | 'email' | 'numero'
  | 'select' | 'multi' | 'si_no' | 'fecha3' | 'depto' | 'municipio'
  /** RF-009/036: dirección guiada (vía + números + complemento), no texto libre. */
  | 'direccion';

export interface CampoV2 {
  name: string;
  label: string;
  tipo: TipoCampoV2;
  /** Código de catálogo en Parametrización. Es la única fuente de las opciones. */
  cat?: string;
  /** Lista fija: solo para respuestas que no son parametrizables (Sí/No). */
  fijas?: { codigo: string; descripcion: string }[];
  ayuda?: string;
  req?: boolean;
  regla?: 'cedula' | 'celular' | 'nombre' | 'email' | 'empresa' | 'documento'
        | 'usuarioCorreo' | 'dominioCorreo' | 'telefonoInternacional';
  maxlength?: number;
  /** Para `depto`: nombre del campo municipio que alimenta. */
  alimenta?: string;
  /** Se muestra solo si otro campo tiene alguno de estos valores. */
  siCampo?: string;
  siValor?: string[];
  /**
   * Como `siValor`, pero para campos `multi`: se cumple si el ARRAY del campo disparador
   * contiene alguno de estos códigos. `siValor` compara el valor convertido a texto, que en
   * un multi es "A,B,C" y no casa nunca.
   */
  siContiene?: string[];
  /**
   * RF-031: se muestra solo si el campo disparador YA tiene respuesta y esa respuesta NO
   * está en la lista. Sirve para "todo lo que no sea 'toda la vida'", que con `siValor`
   * obligaría a enumerar el catálogo entero y a tocarlo cada vez que se añade una opción.
   */
  siNoValor?: string[];
  /** Ocupa la fila completa en escritorio. */
  ancho?: 'completo';
  /**
   * Bloquea pegar, soltar y autocompletar. Solo para los dos campos del documento: una
   * cédula mal tecleada y confirmada con Ctrl+V es una ficha que no se puede volver a
   * encontrar.
   */
  sinPegar?: boolean;
}

export interface PasoV2 {
  clave: string;
  titulo: string;
  ayuda?: string;
  campos: CampoV2[];
  /** Pasos con comportamiento propio que el renderizador genérico no cubre. */
  especial?: 'autorizacion' | 'identificacion' | 'foto' | 'identidad' | 'correo' | 'hijos' | 'hermanos' | 'documentos' | 'revisar';
  /**
   * Puntos del recorrido con consecuencia propia:
   *  - 'contratacion': ya hay lo suficiente para llevar a la persona a contratación.
   *  - 'cuenta': al LLEGAR a este paso se le crea el acceso a tesoro.tuapo.co, se le
   *    muestran sus datos de entrada y le sale el correo con ellos, sin esperar al final.
   */
  hito?: 'contratacion' | 'cuenta';
}

const SI_NO = [
  { codigo: 'SI', descripcion: 'Sí' },
  { codigo: 'NO', descripcion: 'No' },
];

/**
 * Nivel educativo del hijo (ficha técnica, req. 13). Lista fija porque aún no hay catálogo en
 * Parametrización; mismos códigos que la entrevista de TesoroApp (sin tildes: el guardado las quita).
 */
const NIVELES_EDUCATIVOS_HIJO = ['PREESCOLAR', 'PRIMARIA', 'SECUNDARIA', 'TECNICO O TECNOLOGO', 'UNIVERSITARIO', 'NINGUNO']
  .map(codigo => ({ codigo, descripcion: codigo.charAt(0) + codigo.slice(1).toLowerCase() }));


/**
 * RF-013: dominios de correo más usados por los candidatos. Es una lista fija a propósito
 * —no un catálogo— porque no es una regla de negocio que Parametrización deba mantener:
 * son los buzones que existen en el mundo. "Otro" abre un campo para escribirlo.
 */
export const DOMINIOS_CORREO = [
  { codigo: 'gmail.com', descripcion: 'gmail.com' },
  { codigo: 'hotmail.com', descripcion: 'hotmail.com' },
  { codigo: 'hotmail.es', descripcion: 'hotmail.es' },
  { codigo: 'outlook.com', descripcion: 'outlook.com' },
  { codigo: 'outlook.es', descripcion: 'outlook.es' },
  { codigo: 'yahoo.com', descripcion: 'yahoo.com' },
  { codigo: 'yahoo.es', descripcion: 'yahoo.es' },
  { codigo: 'live.com', descripcion: 'live.com' },
  { codigo: 'icloud.com', descripcion: 'icloud.com' },
  { codigo: 'OTRO', descripcion: 'Otro (lo escribo yo)' },
];

/**
 * RF-011: indicativo de país del WhatsApp. Colombia por defecto —es el caso del 99 % de los
 * candidatos— y con él la validación sigue siendo la de celular colombiano; con cualquier
 * otro indicativo se acepta un número internacional de 6 a 14 dígitos.
 */
export const INDICATIVOS_PAIS = [
  { codigo: '57', descripcion: 'Colombia (+57)' },
  { codigo: '58', descripcion: 'Venezuela (+58)' },
  { codigo: '593', descripcion: 'Ecuador (+593)' },
  { codigo: '51', descripcion: 'Perú (+51)' },
  { codigo: '55', descripcion: 'Brasil (+55)' },
  { codigo: '56', descripcion: 'Chile (+56)' },
  { codigo: '54', descripcion: 'Argentina (+54)' },
  { codigo: '52', descripcion: 'México (+52)' },
  { codigo: '507', descripcion: 'Panamá (+507)' },
  { codigo: '506', descripcion: 'Costa Rica (+506)' },
  { codigo: '1', descripcion: 'Estados Unidos / Canadá (+1)' },
  { codigo: '34', descripcion: 'España (+34)' },
];

/**
 * RF-009: vías de una dirección colombiana. Las cuatro últimas no llevan la numeración
 * "# 12-30" —una vereda o un kilómetro no tienen placa—, así que el widget cambia de forma
 * y pide una sola descripción.
 */
export const VIAS_DIRECCION = [
  { codigo: 'CALLE', descripcion: 'Calle' },
  { codigo: 'CARRERA', descripcion: 'Carrera' },
  { codigo: 'DIAGONAL', descripcion: 'Diagonal' },
  { codigo: 'TRANSVERSAL', descripcion: 'Transversal' },
  { codigo: 'AVENIDA', descripcion: 'Avenida' },
  { codigo: 'AVENIDA CALLE', descripcion: 'Avenida Calle' },
  { codigo: 'AVENIDA CARRERA', descripcion: 'Avenida Carrera' },
  { codigo: 'CIRCUNVALAR', descripcion: 'Circunvalar' },
  { codigo: 'MANZANA', descripcion: 'Manzana' },
  { codigo: 'VEREDA', descripcion: 'Vereda' },
  { codigo: 'KILÓMETRO', descripcion: 'Kilómetro' },
  { codigo: 'OTRA', descripcion: 'Otra' },
];

/** Vías sin numeración de placa: se piden con un solo campo de descripción. */
export const VIAS_SIN_NUMERO = ['VEREDA', 'KILÓMETRO', 'OTRA'];

/**
 * RF-014/015/016: el GRADO se guarda con el código del catálogo
 * CATALOGO_NIVELES_ESCOLARIDAD ('1'..'11', 'SIN ESTUDIOS', 'OTROS') —que es lo que
 * consumen la base y los reportes— pero se MUESTRA con el nombre que usa la gente.
 * "Sin estudio" va primero y "Otros" de último.
 */
export const GRADO_LABEL: Record<string, string> = {
  'SIN ESTUDIOS': 'Sin estudio',
  '1': 'Primero', '2': 'Segundo', '3': 'Tercero', '4': 'Cuarto', '5': 'Quinto',
  '6': 'Sexto', '7': 'Séptimo', '8': 'Octavo', '9': 'Noveno', '10': 'Décimo',
  '11': 'Undécimo', 'OTROS': 'Otros (estudios después del colegio)',
};

export const GRADO_ORDEN = [
  'SIN ESTUDIOS', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', 'OTROS',
];

/** RF-017: niveles de educación superior; aparecen al elegir "Otros" en el grado. */
export const NIVELES_SUPERIORES = [
  { codigo: 'TÉCNICO', descripcion: 'Técnico' },
  { codigo: 'TECNÓLOGO', descripcion: 'Tecnólogo' },
  { codigo: 'PROFESIONAL', descripcion: 'Profesional' },
  { codigo: 'ESPECIALIZACIÓN', descripcion: 'Especialización' },
  { codigo: 'MAESTRÍA', descripcion: 'Maestría' },
  { codigo: 'DOCTORADO', descripcion: 'Doctorado' },
  { codigo: 'CURSO / DIPLOMADO', descripcion: 'Curso / Diplomado' },
  { codigo: 'CERTIFICACIÓN', descripcion: 'Certificación' },
  { codigo: 'OTRO', descripcion: 'Otro' },
];

/**
 * `estudios_extra` guardado -> la opción de NIVELES_SUPERIORES que le toca, o '' si no casa con
 * ninguna. La Entrevista de TesoroApp guarda sin tildes ("TECNOLOGO") y el formulario viejo dejaba
 * varias marcas ("NINGUNA,TÉCNICO"): precargado tal cual, el select se veía vacío pero el control
 * tenía valor, así que el "obligatorio con Otros" se daba por cumplido sin una opción elegida.
 */
export function nivelSuperiorDeEstudiosExtra(v: unknown): string {
  const plano = (x: unknown) =>
    String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
  for (const pieza of String(v ?? '').split(',')) {
    const op = NIVELES_SUPERIORES.find(n => plano(n.codigo) === plano(pieza));
    if (op) return op.codigo;
  }
  return '';
}

/** Respuesta de "¿hace cuánto vive en la zona?" que hace innecesaria la anterior (RF-031). */
export const VIVE_DE_TODA_LA_VIDA = ['TODO LA VIDA', 'TODA LA VIDA'];

export const PASOS_V2: PasoV2[] = [
  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'autorizacion',
    titulo: 'Autorización de datos',
    ayuda: 'Lea y acepte para poder continuar.',
    especial: 'autorizacion',
    campos: [
      {
        name: 'fuenteVacante', label: '¿Cómo se enteró de la vacante?', tipo: 'select',
        cat: 'CATALOGO_MARKETING', req: true, ancho: 'completo',
      },
      {
        name: 'oficina', label: '¿Cuál oficina le queda más cerca?', tipo: 'select',
        cat: 'OFICINAS', req: true, ancho: 'completo',
        ayuda: 'Es la oficina donde se va a presentar. Elija la que le quede más cómoda para ir.',
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'identificacion',
    titulo: '¿Ya se registró antes?',
    ayuda: 'Si ya nos dejó sus datos, los traemos y no los vuelve a escribir.',
    especial: 'identificacion',
    // Sin campos propios: el documento y el correo que se tecleen aquí se copian a los
    // controles que ya existen en "Sus datos personales". Duplicarlos como controles
    // nuevos obligaría a mantener dos fuentes de la misma respuesta.
    campos: [],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // El documento va solo y de primero: es la llave de la ficha y lo que necesita la foto
  // de perfil —el paso siguiente— para guardarse en el momento (RF-021).
  {
    clave: 'documento',
    titulo: 'Su número de documento',
    ayuda: 'Escríbalo igual a como aparece en el documento, sin puntos ni espacios.',
    campos: [
      { name: 'tipoDoc', label: 'Tipo de documento', tipo: 'select', cat: 'TIPOS_IDENTIFICACION', req: true },
      {
        name: 'numeroCedula', label: 'Número de documento', tipo: 'tel', req: true,
        regla: 'documento', maxlength: 15, ayuda: 'Solo números, sin puntos ni espacios.',
        sinPegar: true,
      },
      {
        name: 'numeroCedula2', label: 'Confirme el número de documento', tipo: 'tel', req: true,
        maxlength: 15, sinPegar: true, ayuda: 'Escríbalo otra vez. No se puede pegar.',
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // La foto de perfil es dato de primera: vivía al cierre y quien abandonaba a mitad dejaba
  // una ficha sin cara. Aquí ya hay documento, así que se sube apenas se captura.
  {
    clave: 'foto',
    titulo: 'Su foto',
    ayuda: 'De frente y con la cara despejada. Puede tomarla con la cámara o subir una que ya tenga.',
    especial: 'foto',
    campos: [],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'personales',
    titulo: 'Sus datos personales',
    ayuda: 'Escríbalos igual a como aparecen en el documento.',
    campos: [
      { name: 'pApellido', label: 'Primer apellido', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'sApellido', label: 'Segundo apellido', tipo: 'texto', regla: 'nombre', ayuda: 'Déjelo vacío si no tiene.' },
      { name: 'pNombre', label: 'Primer nombre', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'sNombre', label: 'Segundo nombre', tipo: 'texto', regla: 'nombre' },
      { name: 'genero', label: 'Sexo', tipo: 'select', cat: 'SEXO', req: true },
      {
        name: 'rh', label: 'Tipo de sangre (RH)', tipo: 'select', cat: 'RH', req: true,
        ayuda: 'Si no lo sabe, se confirma en el examen médico.',
      },
      { name: 'lateralidad', label: '¿Es diestro o zurdo?', tipo: 'select', cat: 'DOMINANCIA_MANUAL', req: true },
      // RF-013: el correo se pide partido. El usuario NO admite "@": si se escribe, se
      // quita y se avisa en pantalla, que es justo el error que más fichas dejaba sin
      // buzón al que mandar la citación.
      {
        name: 'correoUsuario', label: 'Correo · lo que va ANTES de la @', tipo: 'texto', req: true,
        regla: 'usuarioCorreo', maxlength: 64,
        ayuda: 'Solo su usuario. Ejemplo: si su correo es juan.perez@gmail.com, escriba juan.perez',
      },
      {
        name: 'correoDominio', label: 'Correo · lo que va DESPUÉS de la @', tipo: 'select',
        fijas: DOMINIOS_CORREO, req: true,
        ayuda: 'Si no tiene correo, use el de un familiar: ahí llegan las citaciones.',
      },
      {
        name: 'correoDominioOtro', label: 'Escriba el dominio', tipo: 'texto', req: true,
        regla: 'dominioCorreo', maxlength: 64, siCampo: 'correoDominio', siValor: ['OTRO'],
        ayuda: 'Sin la @. Ejemplo: miempresa.com.co',
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // Confirmación del correo (2026-11-04): OBLIGATORIA. Al entrar se le envía un código al
  // correo que acaba de escribir; sin escribirlo (o sin pulsar el botón del correo) no avanza.
  // Es a donde le llegan la citación y sus datos de acceso: un correo mal escrito es una
  // persona a la que no hay cómo avisarle. No se pide si entró con el código de acceso que le
  // llegó a ese mismo correo, ni si ya lo había confirmado antes.
  {
    clave: 'correo',
    titulo: 'Confirme su correo',
    ayuda: 'Le enviamos un código de 6 números. Escríbalo aquí o pulse el botón del correo.',
    especial: 'correo',
    campos: [],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // RF-020: la cédula se pide ACÁ, al principio, y bloquea el avance. Antes vivía en
  // el paso 17 y se podía recorrer casi todo el formulario sin haberla cargado; como es el
  // insumo de selección y afiliación, quien abandonaba dejaba una ficha inservible.
  {
    clave: 'identidad',
    titulo: 'Foto de su documento',
    ayuda: 'Las dos caras, con buena luz y sin reflejos. Si no la tiene a mano, puede seguir y subirla después.',
    especial: 'identidad',
    campos: [],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'nacimiento',
    titulo: 'Dónde nació y dónde sacó el documento',
    ayuda: 'Elija primero el departamento y después el municipio.',
    campos: [
      { name: 'departamentoNacimiento', label: 'Departamento donde nació', tipo: 'depto', alimenta: 'municipioNacimiento', req: true },
      { name: 'municipioNacimiento', label: 'Municipio donde nació', tipo: 'municipio', req: true },
      { name: 'fechaNacimiento', label: 'Fecha de nacimiento', tipo: 'fecha3', req: true, ancho: 'completo' },
      { name: 'departamentoExpedicionCC', label: 'Departamento de expedición', tipo: 'depto', alimenta: 'municipioExpedicionCC', req: true },
      { name: 'municipioExpedicionCC', label: 'Municipio de expedición', tipo: 'municipio', req: true },
      {
        name: 'fechaExpedicionCC', label: 'Fecha de expedición del documento', tipo: 'fecha3', req: true,
        ancho: 'completo', ayuda: 'Está en el respaldo del documento.',
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'residencia',
    titulo: 'Dónde vive y cómo lo ubicamos',
    ayuda: 'Necesitamos poder llamarlo para la citación.',
    campos: [
      { name: 'departamento', label: 'Departamento donde vive', tipo: 'depto', alimenta: 'ciudad', req: true },
      { name: 'ciudad', label: 'Municipio donde vive', tipo: 'municipio', req: true },
      {
        name: 'direccionResidencia', label: 'Dirección de residencia', tipo: 'direccion', req: true,
        ancho: 'completo',
        // La dirección que sirve es la del recibo, no la que la persona recuerda: es la que
        // encuentra el mensajero y la que cuadra con la ruta.
        ayuda: 'Escríbala como aparece en su recibo de servicio público (luz, agua o gas).',
      },
      { name: 'zonaResidencia', label: '¿En qué barrio o vereda vive?', tipo: 'texto', req: true },
      {
        name: 'tiempoResidenciaZona', label: '¿Hace cuánto vive en la zona?', tipo: 'select',
        cat: 'HACE_CUENTO_ZONA', req: true,
        ayuda: 'Si siempre ha vivido ahí, elija "toda la vida" y no le pedimos la dirección anterior.',
      },
      // RF-030/031/032: la residencia anterior va JUNTO al tiempo de residencia, estructurada
      // como cualquier otra ubicación, y solo se muestra cuando la respuesta anterior la hace
      // necesaria. Quien vive ahí toda la vida no ve ninguno de estos tres campos.
      {
        name: 'departamentoAnterior', label: 'Departamento donde vivía antes', tipo: 'depto',
        alimenta: 'municipioAnterior', siCampo: 'tiempoResidenciaZona', siNoValor: VIVE_DE_TODA_LA_VIDA, req: true,
      },
      {
        name: 'municipioAnterior', label: 'Municipio donde vivía antes', tipo: 'municipio',
        siCampo: 'tiempoResidenciaZona', siNoValor: VIVE_DE_TODA_LA_VIDA, req: true,
      },
      // 04-nov-2026: también el barrio y la dirección anteriores, obligatorios. La entrevista
      // los pide y salían en naranja porque aquí no se preguntaban.
      {
        name: 'barrioAnterior', label: 'Barrio o vereda donde vivía antes', tipo: 'texto',
        siCampo: 'tiempoResidenciaZona', siNoValor: VIVE_DE_TODA_LA_VIDA, req: true,
      },
      {
        name: 'direccionAnterior', label: 'Dirección donde vivía antes', tipo: 'direccion', ancho: 'completo',
        siCampo: 'tiempoResidenciaZona', siNoValor: VIVE_DE_TODA_LA_VIDA, req: true,
      },
      {
        name: 'razonCambioResidencia', label: '¿Por qué se cambió?', tipo: 'texto',
        siCampo: 'tiempoResidenciaZona', siNoValor: VIVE_DE_TODA_LA_VIDA,
      },
      { name: 'zonasConocidas', label: '¿Qué zonas del país conoce?', tipo: 'texto' },
      { name: 'preferenciaResidencia', label: '¿Dónde le gustaría vivir?', tipo: 'texto' },
      { name: 'numCelular', label: 'Número de celular', tipo: 'tel', req: true, regla: 'celular', maxlength: 10, ayuda: '10 números que empiezan por 3.' },
      // Casi siempre el WhatsApp es el mismo celular. Preguntarlo evita teclear dos veces
      // diez dígitos —y evita la errata que deja la citación sin llegar—.
      {
        name: 'whatsappIgualCelular', label: '¿Su WhatsApp es ese mismo número?', tipo: 'si_no',
        fijas: SI_NO, req: true, ancho: 'completo',
      },
      // RF-011: el WhatsApp lleva indicativo de país. Con +57 se valida como celular
      // colombiano; con cualquier otro, como número internacional.
      {
        name: 'indicativoWha', label: 'WhatsApp · país', tipo: 'select', fijas: INDICATIVOS_PAIS,
        req: true, siCampo: 'whatsappIgualCelular', siValor: ['NO'],
      },
      {
        name: 'numWha', label: 'Número de WhatsApp', tipo: 'tel', req: true,
        regla: 'telefonoInternacional', maxlength: 14,
        siCampo: 'whatsappIgualCelular', siValor: ['NO'],
        ayuda: 'Sin el indicativo: ese va en la lista de al lado.',
      },
      {
        name: 'planDatos', label: '¿Tiene plan de datos en el celular?', tipo: 'si_no', fijas: SI_NO,
        ancho: 'completo',
        ayuda: 'Nos dice si podemos mandarle la citación por WhatsApp o si toca llamarlo.',
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'pareja',
    titulo: 'Estado civil',
    ayuda: 'Si vive en pareja, le pedimos unos datos más.',
    campos: [
      // Catálogo ESTADOS_CIVILES, no ESTADO_CIVIL: son dos meta tablas distintas para lo
      // mismo. La segunda solo tiene tres valores (SOLTERO / CASADO / UNION_LIBRE) y su
      // vocabulario largo no lo reconoce el resto del sistema —`CruceMapper` descarta en
      // silencio lo que no sean los códigos de dos letras—. Esta es la que ya usan el 90 %
      // del histórico, el cruce, TesoroApp y el formulario de contratación.
      { name: 'estadoCivil', label: 'Estado civil', tipo: 'select', cat: 'ESTADOS_CIVILES', req: true, ancho: 'completo' },
      { name: 'viveConyuge', label: '¿Vive con su pareja?', tipo: 'si_no', fijas: SI_NO, siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'nombresConyuge', label: 'Nombres de la pareja', tipo: 'texto', regla: 'nombre', siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'apellidosConyuge', label: 'Apellidos de la pareja', tipo: 'texto', regla: 'nombre', siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'documentoIdentidadConyuge', label: 'Documento de la pareja', tipo: 'tel', maxlength: 15, siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'telefonoConyuge', label: 'Teléfono de la pareja', tipo: 'tel', regla: 'celular', maxlength: 10, siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'ocupacionConyuge', label: '¿A qué se dedica?', tipo: 'select', cat: 'OCUPACIONES', siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      // RF-036: mismo patrón de ubicación que la residencia (departamento → municipio →
      // barrio → dirección guiada).
      { name: 'departamentoConyuge', label: 'Departamento de la pareja', tipo: 'depto', alimenta: 'municipioConyuge', siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'municipioConyuge', label: 'Municipio de la pareja', tipo: 'municipio', siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      // 10-nov-2026: obligatorio (novedad de la oficina: «en INFORMACIÓN FAMILIAR no salen los barrios
      // o veredas»). Va a la casilla «Barrio/Municipio» del cónyuge en la ficha técnica y en la ficha
      // social. Sigue colgando del estado civil: a quien no vive en pareja no se le pide.
      { name: 'barrioConyuge', label: 'Barrio o vereda de la pareja', tipo: 'texto', req: true, siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'] },
      { name: 'direccionConyuge', label: 'Dirección de residencia de la pareja', tipo: 'direccion', siCampo: 'estadoCivil', siValor: ['CASADO', 'UNION_LIBRE', 'CA', 'UL'], ancho: 'completo' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'hijos',
    titulo: 'Hijos',
    ayuda: 'Si no tiene hijos que dependan de usted, elija 0.',
    especial: 'hijos',
    campos: [
      { name: 'numHijosDependientes', label: '¿Cuántos hijos dependen de usted?', tipo: 'select', cat: 'NUMERO_HIJOS', req: true, ancho: 'completo' },
      // 11-nov-2026: obligatorio con hijos. La Entrevista lo exige («Quién los cuida») y, si
      // llegaba vacío, la entrevista no quedaba como realizada hasta preguntarlo en la oficina.
      { name: 'cuidadorHijos', label: '¿Quién los cuida mientras usted trabaja?', tipo: 'select', cat: 'CUIDADOR_HIJOS', req: true, siCampo: 'numHijosDependientes', siValor: ['@MAYOR_QUE_CERO'], ancho: 'completo' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'estudios',
    titulo: 'Estudios',
    ayuda: 'Cuéntenos hasta dónde estudió.',
    campos: [
      // RF-014/015/016: la pregunta es por el GRADO, con nombres legibles y "Sin estudio"
      // de primero. El valor que se guarda sigue siendo el código del catálogo.
      {
        name: 'escolaridad', label: 'Grado(s) de escolaridad', tipo: 'select', cat: '@GRADOS',
        req: true, ancho: 'completo',
        ayuda: 'El último grado que aprobó. Si estudió después del colegio, elija "Otros".',
      },
      // RF-017: el nivel de educación superior es un detalle DEL GRADO, así que sí cuelga de
      // él. La carrera no: se pregunta abajo, en la rama que corresponda, porque "qué estudia"
      // y "qué estudió" son la misma pregunta en dos tiempos y no tiene sentido hacerla dos veces.
      {
        name: 'nivelEducacionSuperior', label: 'Nivel de educación superior', tipo: 'select',
        fijas: NIVELES_SUPERIORES, req: true, siCampo: 'escolaridad', siValor: ['OTROS'],
      },

      { name: 'estudiaActualmente', label: '¿Estudia actualmente?', tipo: 'si_no', fijas: SI_NO, req: true, ancho: 'completo' },

      // ── Todo lo de abajo cuelga de "¿Estudia actualmente?" y de nada más ──────────
      //
      // Antes colgaba del grado de escolaridad, que es de lo que se quejaba quien lo usa:
      // están escritas debajo de "¿Estudia actualmente?", así que responden a esa pregunta.
      // Las seis van a las MISMAS columnas (`titulo_obtenido`, `institucion`,
      // `anio_finalizacion`): la formación es una sola fila y `estudia_actualmente` es lo
      // que dice si está en curso o cerrada.

      // Si estudia AHORA
      {
        name: 'queEstudiaActualmente', label: '¿Qué está estudiando?', tipo: 'texto', req: true,
        siCampo: 'estudiaActualmente', siValor: ['SI'],
        ayuda: 'Ejemplo: Técnico en producción agrícola, o el grado que está cursando.',
      },
      {
        name: 'institucionActual', label: '¿En qué colegio o institución?', tipo: 'texto', req: true,
        siCampo: 'estudiaActualmente', siValor: ['SI'],
      },
      {
        name: 'anoFinalizacionPrevisto', label: '¿En qué año termina?', tipo: 'select',
        cat: '@ANIOS_ADELANTE', siCampo: 'estudiaActualmente', siValor: ['SI'],
      },

      // Si YA NO estudia. Institución y año no son obligatorios: quien eligió "Sin estudio" los
      // deja en blanco y sigue.
      // 2026-11-28 (igual que el formulario público): el título ya no es texto libre. Sale del grado
      // ('@TITULOS': 1-5 Transición, 6-11 Primaria, fijos; «Otros», lista de títulos de Colombia con
      // Bachiller) y con «Sin estudio» no se pregunta (ENLACES_V2.tituloObtenido.visible). Sin ayuda.
      {
        name: 'tituloObtenido', label: 'Título obtenido', tipo: 'select', cat: '@TITULOS', req: true,
        siCampo: 'estudiaActualmente', siValor: ['NO'],
      },
      {
        name: 'nombreInstitucion', label: 'Nombre del colegio o institución', tipo: 'texto',
        siCampo: 'estudiaActualmente', siValor: ['NO'],
      },
      {
        name: 'anoFinalizacion', label: 'Año en que terminó', tipo: 'select', cat: '@ANIOS',
        siCampo: 'estudiaActualmente', siValor: ['NO'],
      },
      // RF-038: "Estudios adicionales" se retiró. Clasificaba con el MISMO catálogo que el
      // grado, así que era la misma pregunta hecha dos veces en la misma pantalla.
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'experiencia',
    titulo: 'Experiencia laboral',
    ayuda: 'Cuéntenos qué sabe hacer en flores. Si nunca ha trabajado formalmente, elija "No".',
    // Hito: al terminar este paso ya hay lo suficiente para llevar a la persona a
    // contratación (identidad, residencia, contacto, estudios y experiencia en flores).
    hito: 'contratacion',
    campos: [
      { name: 'experienciaLaboral', label: '¿Tiene experiencia laboral?', tipo: 'si_no', fijas: SI_NO, req: true, ancho: 'completo' },
      { name: 'nombreEmpresa1', label: 'Última empresa donde trabajó', tipo: 'texto', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'telefonosEmpresa1', label: 'Teléfono de la empresa', tipo: 'tel', regla: 'empresa', maxlength: 10, siCampo: 'experienciaLaboral', siValor: ['SI'], ayuda: 'Fijo: empieza por 60. Celular: empieza por 3.' },
      // RF-044: la ubicación de la empresa va junto a los datos de la empresa.
      { name: 'departamentoEmpresa1', label: 'Departamento de la empresa', tipo: 'depto', alimenta: 'municipioEmpresa1', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'municipioEmpresa1', label: 'Municipio de la empresa', tipo: 'municipio', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'barrioEmpresa1', label: 'Barrio o vereda de la empresa', tipo: 'texto', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'direccionEmpresa1', label: 'Dirección de la empresa', tipo: 'direccion', siCampo: 'experienciaLaboral', siValor: ['SI'], ancho: 'completo' },
      // RF-043: el cargo del CANDIDATO, distinto del cargo del jefe.
      { name: 'cargoEmpresa1', label: 'Cargo que desempeñaba USTED', tipo: 'texto', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'fechaRetiro1', label: 'Fecha de retiro', tipo: 'fecha3', siCampo: 'experienciaLaboral', siValor: ['SI'], ancho: 'completo' },
      { name: 'motivoRetiro1', label: 'Motivo del retiro', tipo: 'select', cat: 'CATALOGO_MOTIVOS_RETIRO', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      // Ficha técnica, req. 17 (2026-10-22): la duración de cada experiencia.
      { name: 'tiempoTrabajado1', label: '¿Cuánto tiempo trabajó ahí?', tipo: 'texto', maxlength: 50, siCampo: 'experienciaLaboral', siValor: ['SI'], ayuda: 'Ejemplo: 1 año 6 meses.' },
      // RF-043/044: bloque de REFERENCIACIÓN. Quién responde por usted en esa empresa, con
      // su propio teléfono: el conmutador de la empresa y el celular del jefe no son lo mismo.
      { name: 'nombreJefe1', label: 'Referencia laboral · nombres del jefe inmediato', tipo: 'texto', regla: 'nombre', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'apellidoJefe1', label: 'Referencia laboral · apellidos del jefe inmediato', tipo: 'texto', regla: 'nombre', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'cargoJefe1', label: 'Referencia laboral · cargo del jefe', tipo: 'texto', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'telefonoJefe1', label: 'Referencia laboral · teléfono de contacto del jefe', tipo: 'tel', regla: 'empresa', maxlength: 10, siCampo: 'experienciaLaboral', siValor: ['SI'], ayuda: 'El número donde podamos hablar con él, no el de la empresa.' },
      // Ficha técnica, req. 14 (2026-10-22): la ficha imprime los DOS últimos trabajos. La segunda
      // cuelga de su propio "sí", que a su vez solo se ve con experiencia: al ocultarse el "sí" se
      // vacía y arrastra a los de abajo (`refrescarCondicionales` recorre en este orden).
      { name: 'otraExperiencia', label: '¿Trabajó en otra empresa antes de esa?', tipo: 'si_no', fijas: SI_NO, siCampo: 'experienciaLaboral', siValor: ['SI'], ancho: 'completo' },
      { name: 'nombreEmpresa2', label: 'Empresa anterior', tipo: 'texto', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'telefonosEmpresa2', label: 'Teléfono de la empresa anterior', tipo: 'tel', regla: 'empresa', maxlength: 10, siCampo: 'otraExperiencia', siValor: ['SI'], ayuda: 'Fijo: empieza por 60. Celular: empieza por 3.' },
      { name: 'departamentoEmpresa2', label: 'Departamento de la empresa anterior', tipo: 'depto', alimenta: 'municipioEmpresa2', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'municipioEmpresa2', label: 'Municipio de la empresa anterior', tipo: 'municipio', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'barrioEmpresa2', label: 'Barrio o vereda de la empresa anterior', tipo: 'texto', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'direccionEmpresa2', label: 'Dirección de la empresa anterior', tipo: 'direccion', siCampo: 'otraExperiencia', siValor: ['SI'], ancho: 'completo' },
      { name: 'cargoEmpresa2', label: 'Cargo que desempeñaba USTED', tipo: 'texto', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'tiempoTrabajado2', label: '¿Cuánto tiempo trabajó ahí?', tipo: 'texto', maxlength: 50, siCampo: 'otraExperiencia', siValor: ['SI'], ayuda: 'Ejemplo: 8 meses.' },
      { name: 'fechaRetiro2', label: 'Fecha de retiro', tipo: 'fecha3', siCampo: 'otraExperiencia', siValor: ['SI'], ancho: 'completo' },
      { name: 'motivoRetiro2', label: 'Motivo del retiro', tipo: 'select', cat: 'CATALOGO_MOTIVOS_RETIRO', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'nombreJefe2', label: 'Referencia laboral · nombres del jefe inmediato', tipo: 'texto', regla: 'nombre', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'apellidoJefe2', label: 'Referencia laboral · apellidos del jefe inmediato', tipo: 'texto', regla: 'nombre', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'cargoJefe2', label: 'Referencia laboral · cargo del jefe', tipo: 'texto', siCampo: 'otraExperiencia', siValor: ['SI'] },
      { name: 'telefonoJefe2', label: 'Referencia laboral · teléfono de contacto del jefe', tipo: 'tel', regla: 'empresa', maxlength: 10, siCampo: 'otraExperiencia', siValor: ['SI'] },
      // 04-nov-2026: obligatoria. El % del formulario (ms-hr) la cuenta cuando hay experiencia y,
      // siendo opcional, quedaba como faltante en fichas que ya habían terminado el formulario.
      { name: 'areaExperiencia', label: '¿En qué área tiene experiencia?', tipo: 'multi', cat: 'AREAS_EXPERIENCIA', siCampo: 'experienciaLaboral', siValor: ['SI'], ancho: 'completo', req: true },
      { name: 'laboresCultivo', label: 'Labores de cultivo que sabe hacer', tipo: 'multi', cat: 'LABORES_CULTIVO', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'laboresPoscosecha', label: 'Labores de poscosecha que sabe hacer', tipo: 'multi', cat: 'LABORES_POSCOSECHA', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'laboresMantenimiento', label: 'Labores de mantenimiento que sabe hacer', tipo: 'multi', cat: 'LABORES_MANTENIMIENTO', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'laboresSupervision', label: 'Labores de supervisión que sabe hacer', tipo: 'multi', cat: 'LABORES_SUPERVISION', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'tiempoExperiencia', label: 'Tiempo total de experiencia', tipo: 'select', cat: 'TIEMPO_EXPERIENCIA', siCampo: 'experienciaLaboral', siValor: ['SI'] },
      { name: 'empresas_laborado', label: 'Otras empresas de flores donde trabajó', tipo: 'texto', siCampo: 'experienciaLaboral', siValor: ['SI'], ancho: 'completo', ayuda: 'Sepárelas con comas.' },
      { name: 'estaTrabajando', label: '¿Está trabajando actualmente?', tipo: 'si_no', fijas: SI_NO, ancho: 'completo' },
      { name: 'empresaActual', label: 'Empresa actual', tipo: 'texto', siCampo: 'estaTrabajando', siValor: ['SI'] },
      { name: 'tipoTrabajo', label: '¿Empleado o independiente?', tipo: 'select', cat: 'TIPO_TRABAJO', siCampo: 'estaTrabajando', siValor: ['SI'] },
      { name: 'tipoContrato', label: 'Tipo de contrato', tipo: 'select', cat: 'TIPOS_CONTRATOS', siCampo: 'estaTrabajando', siValor: ['SI'] },
      { name: 'trabajoAntes', label: '¿Trabajó antes con nosotros?', tipo: 'si_no', fijas: SI_NO },
      { name: 'solicitoAntes', label: '¿Solicitó empleo antes con nosotros?', tipo: 'si_no', fijas: SI_NO },
      { name: 'tieneVehiculo', label: '¿Tiene vehículo?', tipo: 'si_no', fijas: SI_NO },
      { name: 'licenciaConduccion', label: 'Licencia de conducción N°', tipo: 'texto', siCampo: 'tieneVehiculo', siValor: ['SI'] },
      { name: 'categoriaLicencia', label: 'Categoría de la licencia', tipo: 'texto', siCampo: 'tieneVehiculo', siValor: ['SI'] },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // 11-nov-2026 (pedido del usuario): Emergencia, Padres y Evaluación ocupacional van ANTES de
  // Tallas, que es donde se crea la cuenta y se encolan los robots de antecedentes. Así, cuando
  // salen los robots, la persona ya entregó TODO lo que la Entrevista de Selección exige del
  // formulario: el barrio del contacto de emergencia y de los padres, y la motivación (que la
  // Entrevista muestra como «¿Cómo se proyecta en 1 año?»). Antes estaban en los pasos 15, 17 y 20.
  {
    clave: 'emergencia',
    titulo: 'A quién llamamos en una emergencia',
    ayuda: 'Debe ser otra persona, no usted mismo.',
    campos: [
      // RF-033: nombre y apellido separados.
      { name: 'nombresFamiliarEmergencia', label: 'Nombres del contacto', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'apellidosFamiliarEmergencia', label: 'Apellidos del contacto', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'parentescoFamiliarEmergencia', label: '¿Qué es suyo?', tipo: 'select', cat: 'PARENTESCOS_FAMILIARES', req: true },
      { name: 'telefonoFamiliarEmergencia', label: 'Teléfono', tipo: 'tel', req: true, regla: 'celular', maxlength: 10 },
      { name: 'ocupacionFamiliar_Emergencia', label: '¿A qué se dedica?', tipo: 'select', cat: 'OCUPACIONES' },
      // RF-035: ubicación estructurada. RF-034: la etiqueta dice de quién es la dirección.
      { name: 'departamentoFamiliarEmergencia', label: 'Departamento donde vive el contacto', tipo: 'depto', alimenta: 'municipioFamiliarEmergencia' },
      { name: 'municipioFamiliarEmergencia', label: 'Municipio donde vive el contacto', tipo: 'municipio' },
      // 10-nov-2026: obligatorio, como el resto de barrios de la familia (ficha social, «Barrio/Municipio»).
      { name: 'barrioFamiliarEmergencia', label: 'Barrio o vereda del contacto', tipo: 'texto', req: true },
      { name: 'direccionFamiliarEmergencia', label: 'Dirección de RESIDENCIA del contacto', tipo: 'direccion', ancho: 'completo', ayuda: 'La dirección de su casa, no la del trabajo.' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'padres',
    titulo: 'Datos de sus padres',
    ayuda: 'Si no los conoce o ya fallecieron, elija "No".',
    campos: [
      { name: 'elPadreVive', label: '¿Conoce o vive su papá?', tipo: 'si_no', fijas: SI_NO, req: true, ancho: 'completo' },
      // RF-040: nombre y apellido en campos propios. Un solo "nombre" se llenaba a medias
      // —unos escribían solo el nombre de pila, otros el apellido— y luego no había cómo
      // buscar a esa persona.
      { name: 'nombresPadre', label: 'Nombres del papá', tipo: 'texto', regla: 'nombre', siCampo: 'elPadreVive', siValor: ['SI'] },
      { name: 'apellidosPadre', label: 'Apellidos del papá', tipo: 'texto', regla: 'nombre', siCampo: 'elPadreVive', siValor: ['SI'] },
      { name: 'telefonoPadre', label: 'Teléfono del papá', tipo: 'tel', regla: 'celular', maxlength: 10, siCampo: 'elPadreVive', siValor: ['SI'] },
      { name: 'ocupacionPadre', label: '¿A qué se dedica?', tipo: 'select', cat: 'OCUPACIONES', siCampo: 'elPadreVive', siValor: ['SI'] },
      { name: 'departamentoPadre', label: 'Departamento del papá', tipo: 'depto', alimenta: 'municipioPadre', siCampo: 'elPadreVive', siValor: ['SI'] },
      { name: 'municipioPadre', label: 'Municipio del papá', tipo: 'municipio', siCampo: 'elPadreVive', siValor: ['SI'] },
      // 10-nov-2026: obligatorio cuando conoce o vive el papá (ficha técnica, «Barrio/Municipio»).
      { name: 'barrioPadre', label: 'Barrio o vereda del papá', tipo: 'texto', req: true, siCampo: 'elPadreVive', siValor: ['SI'] },
      { name: 'direccionPadre', label: 'Dirección de residencia del papá', tipo: 'direccion', siCampo: 'elPadreVive', siValor: ['SI'], ancho: 'completo' },

      { name: 'madreVive', label: '¿Conoce o vive su mamá?', tipo: 'si_no', fijas: SI_NO, req: true, ancho: 'completo' },
      { name: 'nombresMadre', label: 'Nombres de la mamá', tipo: 'texto', regla: 'nombre', siCampo: 'madreVive', siValor: ['SI'] },
      { name: 'apellidosMadre', label: 'Apellidos de la mamá', tipo: 'texto', regla: 'nombre', siCampo: 'madreVive', siValor: ['SI'] },
      { name: 'telefonoMadre', label: 'Teléfono de la mamá', tipo: 'tel', regla: 'celular', maxlength: 10, siCampo: 'madreVive', siValor: ['SI'] },
      { name: 'ocupacionMadre', label: '¿A qué se dedica?', tipo: 'select', cat: 'OCUPACIONES', siCampo: 'madreVive', siValor: ['SI'] },
      { name: 'departamentoMadre', label: 'Departamento de la mamá', tipo: 'depto', alimenta: 'municipioMadre', siCampo: 'madreVive', siValor: ['SI'] },
      { name: 'municipioMadre', label: 'Municipio de la mamá', tipo: 'municipio', siCampo: 'madreVive', siValor: ['SI'] },
      // 10-nov-2026: obligatorio cuando conoce o vive la mamá (ficha técnica, «Barrio/Municipio»).
      { name: 'barrioMadre', label: 'Barrio o vereda de la mamá', tipo: 'texto', req: true, siCampo: 'madreVive', siValor: ['SI'] },
      { name: 'direccionMadre', label: 'Dirección de residencia de la mamá', tipo: 'direccion', siCampo: 'madreVive', siValor: ['SI'], ancho: 'completo' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // RF-049: la evaluación ocupacional dejó de ser opcional. Es un paso propio y TODAS sus
  // preguntas son obligatorias; el backend además rechaza el envío final si alguna de las
  // cinco que gatea `by-document-upsert` llega vacía.
  //
  // "Rendimiento" y su justificación se trajeron acá desde el paso de experiencia: allá
  // colgaban de "¿tiene experiencia laboral?", así que quien contestaba "No" no las veía
  // —y el envío final habría chocado contra esa misma validación del backend—.
  {
    clave: 'evaluacion',
    titulo: 'Evaluación ocupacional',
    ayuda: 'Todas son obligatorias. Responda con sus palabras: no hay respuestas malas.',
    campos: [
      { name: 'relacionFamiliar', label: '¿Cómo es su relación familiar?', tipo: 'select', cat: 'RELACION_FAMILIAR', req: true, ancho: 'completo' },
      { name: 'rendimiento', label: '¿Cómo considera su desempeño en el trabajo?', tipo: 'select', cat: 'DESEMPENO', req: true },
      { name: 'porqueRendimiento', label: '¿Por qué se da esa calificación?', tipo: 'texto', req: true },
      { name: 'porqueLofelicitarian', label: '¿Por qué motivos lo han felicitado?', tipo: 'textarea', req: true, ancho: 'completo' },
      { name: 'malentendido', label: '¿Ha tenido alguna situación conflictiva en un trabajo?', tipo: 'textarea', req: true, ancho: 'completo', ayuda: 'Si nunca ha tenido una, escríbalo así.' },
      { name: 'actividadesDi', label: '¿Está dispuesto a realizar actividades diferentes al cargo?', tipo: 'si_no', fijas: SI_NO, req: true },
      { name: 'motivacion', label: '¿Cuál es su motivación para trabajar?', tipo: 'textarea', req: true, ancho: 'completo' },
      { name: 'experienciaSignificativa', label: 'Mencione una experiencia significativa en su trabajo', tipo: 'textarea', req: true, ancho: 'completo' },
      { name: 'expectativasVidaChecks', label: '¿Cuáles son sus expectativas de vida?', tipo: 'multi', cat: 'EXPECTATIVAS_VIDA', req: true, ancho: 'completo' },
      {
        name: 'expectativasOtro', label: '¿Cuál otra?', tipo: 'texto', req: true, ancho: 'completo',
        siCampo: 'expectativasVidaChecks', siContiene: ['OTRO'],
      },
      { name: 'practicaDeportes', label: '¿Practica algún deporte?', tipo: 'si_no', fijas: SI_NO },
      { name: 'cualDeporte', label: '¿Cuál deporte?', tipo: 'texto', siCampo: 'practicaDeportes', siValor: ['SI'] },
      { name: 'aficiones', label: 'Aficiones o pasatiempos', tipo: 'texto', ancho: 'completo' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'tallas',
    titulo: 'Tallas de dotación',
    ayuda: 'Las tallas se muestran según el sexo que registró.',
    // Hito: al llegar aquí la persona ya pasó por el hito de contratación, así que su acceso
    // a tesoro.tuapo.co se crea YA —con su aviso en pantalla y su correo— en vez de esperar
    // al envío final. Quien abandona el formulario a mitad se queda igualmente con su cuenta.
    // Con la cuenta se encolan los robots de antecedentes; desde el 11-nov-2026 solo si TODOS
    // los pasos anteriores están completos (`irA` → `pasosAnterioresCompletos`): quien llega
    // saltando con la barra de pasos (ficha retomada) los recibe al completar o al enviar.
    hito: 'cuenta',
    campos: [
      { name: 'tallaChaqueta', label: 'Talla de chaqueta', tipo: 'select', cat: '@TALLA_CHAQUETA', req: true },
      { name: 'tallaPantalon', label: 'Talla de pantalón', tipo: 'select', cat: '@TALLA_PANTALON', req: true },
      { name: 'tallaCamisa', label: 'Talla de camisa', tipo: 'select', cat: '@TALLA_CAMISA', req: true },
      // Por sexo, como las prendas (DOTACION_TALLA): TALLAS_CALZADO no tiene 34, 38, 43 ni 45,
      // y quien calza 38 tenía que elegir otra talla (2026-11-04).
      { name: 'tallaCalzado', label: 'Talla de calzado', tipo: 'select', cat: '@TALLA_CALZADO', req: true },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'ref_personales',
    titulo: 'Referencias personales',
    ayuda: 'Dos personas que lo conozcan y no sean de su familia.',
    campos: [
      // RF-040: nombres y apellidos separados también en las referencias.
      { name: 'nombresReferenciaPersonal1', label: 'Referencia 1 · nombres', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'apellidosReferenciaPersonal1', label: 'Referencia 1 · apellidos', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'telefonoReferencia1', label: 'Referencia 1 · teléfono', tipo: 'tel', req: true, regla: 'celular', maxlength: 10 },
      { name: 'tiempoConoceReferenciaPersonal1', label: 'Referencia 1 · ¿hace cuánto la conoce?', tipo: 'select', cat: 'HACE_CUANTO_CONOCE' },
      // Ficha técnica, req. 15: la relación con la referencia (amigo, vecino, compadre…).
      { name: 'parentescoReferenciaPersonal1', label: 'Referencia 1 · ¿qué relación tiene con usted?', tipo: 'select', cat: 'PARENTESCOS_FAMILIARES', req: true },
      { name: 'ocupacionReferencia1', label: 'Referencia 1 · ¿a qué se dedica?', tipo: 'select', cat: 'OCUPACIONES' },
      { name: 'departamentoReferenciaPersonal1', label: 'Referencia 1 · departamento', tipo: 'depto', alimenta: 'municipioReferenciaPersonal1' },
      { name: 'municipioReferenciaPersonal1', label: 'Referencia 1 · municipio', tipo: 'municipio' },
      { name: 'direccionReferenciaPersonal1', label: 'Referencia 1 · dirección de residencia', tipo: 'direccion', ancho: 'completo' },

      { name: 'nombresReferenciaPersonal2', label: 'Referencia 2 · nombres', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'apellidosReferenciaPersonal2', label: 'Referencia 2 · apellidos', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'telefonoReferencia2', label: 'Referencia 2 · teléfono', tipo: 'tel', req: true, regla: 'celular', maxlength: 10 },
      { name: 'tiempoConoceReferenciaPersonal2', label: 'Referencia 2 · ¿hace cuánto la conoce?', tipo: 'select', cat: 'HACE_CUANTO_CONOCE' },
      // Ficha técnica, req. 15: la relación con la referencia (amigo, vecino, compadre…).
      { name: 'parentescoReferenciaPersonal2', label: 'Referencia 2 · ¿qué relación tiene con usted?', tipo: 'select', cat: 'PARENTESCOS_FAMILIARES', req: true },
      { name: 'ocupacionReferencia2', label: 'Referencia 2 · ¿a qué se dedica?', tipo: 'select', cat: 'OCUPACIONES' },
      { name: 'departamentoReferenciaPersonal2', label: 'Referencia 2 · departamento', tipo: 'depto', alimenta: 'municipioReferenciaPersonal2' },
      { name: 'municipioReferenciaPersonal2', label: 'Referencia 2 · municipio', tipo: 'municipio' },
      { name: 'direccionReferenciaPersonal2', label: 'Referencia 2 · dirección de residencia', tipo: 'direccion', ancho: 'completo' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'ref_familiares',
    titulo: 'Referencias familiares',
    ayuda: 'Dos familiares que podamos llamar.',
    campos: [
      // Todos los datos de los dos familiares son obligatorios (pedido de Selección, 2026-10).
      // Salvo la dirección de residencia: ninguna dirección de referencia es obligatoria (2026-11-04).
      // Una ficha precargada con datos viejos incompletos queda marcada en rojo al revisar el paso.
      { name: 'nombresReferenciaFamiliar1', label: 'Familiar 1 · nombres', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'apellidosReferenciaFamiliar1', label: 'Familiar 1 · apellidos', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'telefonoReferenciaFamiliar1', label: 'Familiar 1 · celular', tipo: 'tel', req: true, regla: 'celular', maxlength: 10 },
      { name: 'parentescoReferenciaFamiliar1', label: 'Familiar 1 · parentesco', tipo: 'select', cat: 'PARENTESCOS_FAMILIARES', req: true },
      // Ficha técnica, req. 16. Opcional: los demás datos del familiar ya son obligatorios.
      { name: 'tiempoConoceReferenciaFamiliar1', label: 'Familiar 1 · ¿hace cuánto lo conoce?', tipo: 'select', cat: 'HACE_CUANTO_CONOCE' },
      { name: 'ocupacionReferenciaFamiliar1', label: 'Familiar 1 · ¿a qué se dedica?', tipo: 'select', cat: 'OCUPACIONES', req: true },
      { name: 'departamentoReferenciaFamiliar1', label: 'Familiar 1 · departamento', tipo: 'depto', alimenta: 'municipioReferenciaFamiliar1', req: true },
      { name: 'municipioReferenciaFamiliar1', label: 'Familiar 1 · municipio', tipo: 'municipio', req: true },
      { name: 'direccionReferenciaFamiliar1', label: 'Familiar 1 · dirección de residencia', tipo: 'direccion', ancho: 'completo' },

      { name: 'nombresReferenciaFamiliar2', label: 'Familiar 2 · nombres', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'apellidosReferenciaFamiliar2', label: 'Familiar 2 · apellidos', tipo: 'texto', req: true, regla: 'nombre' },
      { name: 'telefonoReferenciaFamiliar2', label: 'Familiar 2 · celular', tipo: 'tel', req: true, regla: 'celular', maxlength: 10 },
      { name: 'parentescoReferenciaFamiliar2', label: 'Familiar 2 · parentesco', tipo: 'select', cat: 'PARENTESCOS_FAMILIARES', req: true },
      // Ficha técnica, req. 16. Opcional: los demás datos del familiar ya son obligatorios.
      { name: 'tiempoConoceReferenciaFamiliar2', label: 'Familiar 2 · ¿hace cuánto lo conoce?', tipo: 'select', cat: 'HACE_CUANTO_CONOCE' },
      { name: 'ocupacionReferenciaFamiliar2', label: 'Familiar 2 · ¿a qué se dedica?', tipo: 'select', cat: 'OCUPACIONES', req: true },
      { name: 'departamentoReferenciaFamiliar2', label: 'Familiar 2 · departamento', tipo: 'depto', alimenta: 'municipioReferenciaFamiliar2', req: true },
      { name: 'municipioReferenciaFamiliar2', label: 'Familiar 2 · municipio', tipo: 'municipio', req: true },
      { name: 'direccionReferenciaFamiliar2', label: 'Familiar 2 · dirección de residencia', tipo: 'direccion', ancho: 'completo' },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'hogar',
    titulo: 'Su hogar',
    ayuda: 'Para conocer su situación en casa.',
    campos: [
      { name: 'conQuienViveChecks', label: '¿Con quién vive?', tipo: 'multi', cat: 'CATALOGO_CON_QUIEN_VIVE', req: true, ancho: 'completo' },
      { name: 'familiaSolo', label: '¿La familia vive de un solo ingreso?', tipo: 'si_no', fijas: SI_NO },
      { name: 'personas_a_cargo', label: 'Personas a cargo', tipo: 'multi', cat: 'CATALOGO_PERSONAS_ACARGO' },
      { name: 'tipoVivienda2', label: 'Tenencia de la vivienda', tipo: 'select', cat: 'CATALOGO_TENENCIA' },
      { name: 'tiposViviendaChecks', label: 'Tipo de vivienda', tipo: 'multi', cat: 'CATALOGO_TIPOS_VIVIENDA' },
      { name: 'caracteristicasVivienda', label: 'Características de la vivienda', tipo: 'select', cat: 'CATALOGO_CARACTERISTICAS_VIVIENDA' },
      { name: 'comodidadesChecks', label: 'Servicios con los que cuenta', tipo: 'multi', cat: 'CATALOGO_SERVICIOS' },
      { name: 'numeroHabitaciones', label: 'Número de habitaciones', tipo: 'numero' },
      { name: 'personasPorHabitacion', label: 'Personas por habitación', tipo: 'numero' },
      { name: 'tieneHermanos', label: '¿Tiene hermanos?', tipo: 'si_no', fijas: SI_NO },
      { name: 'numeroHermanos', label: '¿Cuántos hermanos?', tipo: 'numero', siCampo: 'tieneHermanos', siValor: ['SI'] },
      { name: 'tieneParientes', label: '¿Tiene parientes trabajando en la empresa?', tipo: 'si_no', fijas: SI_NO },
      { name: 'nombrePariente', label: '¿Cuál pariente?', tipo: 'texto', siCampo: 'tieneParientes', siValor: ['SI'] },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'documentos',
    titulo: 'Su hoja de vida',
    ayuda: 'Es opcional. Si la tiene, súbala o tómele una foto con buena luz.',
    especial: 'documentos',
    campos: [],
  },

  // ─────────────────────────────────────────────────────────────────────────
  {
    clave: 'revisar',
    titulo: 'Revise y envíe',
    ayuda: 'Verifique que todo esté bien. Puede corregir cualquier paso.',
    especial: 'revisar',
    campos: [
      { name: 'billeteraTipo', label: '¿Tiene billetera digital?', tipo: 'select', cat: 'BILLETERA', ayuda: 'Sirve para pagos y auxilios.' },
      { name: 'billeteraNumero', label: 'Número de la billetera', tipo: 'tel', regla: 'celular', maxlength: 10, siCampo: 'billeteraTipo', siValor: ['DAVIPLATA', 'NEQUI', 'OTRA'] },
    ],
  },
];

/**
 * Tipo de documento de un HIJO (catálogo TIPOS_DOC_DEPENDIENTE, 24-nov-2026). Copia de
 * form-vacancies-v2.esquema.ts del formulario público: mismas reglas en los dos lados.
 *
 * La lista es la de SISPRO/BDUA/PILA para afiliar beneficiarios a la EPS y a la caja (Circular
 * Externa 024 de 2019 de MinSalud, tablas 1 a 3; Resolución 572 de 2022 para el PPT). El código que
 * se GUARDA es el del sistema: «PPT» y «PEP» (como en TIPOS_IDENTIFICACION del titular, ms-templates
 * y los robots); en SISPRO son «PT» y «PE» (va en `codigo_sispro` del catálogo).
 *
 * `patron` se prueba sobre el número sin espacios al principio ni al final y en MAYÚSCULAS. Las
 * longitudes de RC y TI son las del NUIP; las de PPT (1 a 8 dígitos) salen de la Resolución 572 de
 * 2022; la del PEP (15 dígitos) es la del permiso de Migración Colombia. Para pasaporte, SC, CD,
 * DE, CN, MS y AS la norma no fija un formato único: se acepta alfanumérico de largo razonable.
 */
export interface ReglaDocHijo {
  patron: RegExp;
  mensaje: string;
  /** Solo números: el celular puede mostrar el teclado numérico. */
  numerico: boolean;
}

export const REGLAS_DOC_HIJO: Readonly<Record<string, ReglaDocHijo>> = {
  RC: { patron: /^\d{10,11}$/, numerico: true, mensaje: 'El registro civil (NUIP) tiene 10 u 11 números, sin puntos ni letras.' },
  TI: { patron: /^\d{10,11}$/, numerico: true, mensaje: 'La tarjeta de identidad tiene 10 u 11 números, sin puntos ni letras.' },
  CC: { patron: /^\d{6,10}$/, numerico: true, mensaje: 'La cédula tiene entre 6 y 10 números, sin puntos ni letras.' },
  PPT: { patron: /^\d{4,8}$/, numerico: true, mensaje: 'El PPT tiene hasta 8 números, sin puntos ni letras.' },
  PEP: { patron: /^\d{15}$/, numerico: true, mensaje: 'El PEP tiene 15 números, sin puntos ni letras.' },
  CE: { patron: /^\d{3,7}$/, numerico: true, mensaje: 'La cédula de extranjería tiene hasta 7 números, sin puntos ni letras.' },
  PA: { patron: /^[A-Z0-9]{5,16}$/, numerico: false, mensaje: 'El pasaporte lleva entre 5 y 16 letras o números, sin espacios ni guiones.' },
  SC: { patron: /^[A-Z0-9]{4,16}$/, numerico: false, mensaje: 'El salvoconducto lleva entre 4 y 16 letras o números, sin espacios ni guiones.' },
  CD: { patron: /^[A-Z0-9]{4,16}$/, numerico: false, mensaje: 'El carné diplomático lleva entre 4 y 16 letras o números, sin espacios ni guiones.' },
  DE: { patron: /^[A-Z0-9]{3,20}$/, numerico: false, mensaje: 'El documento extranjero lleva entre 3 y 20 letras o números, sin espacios ni guiones.' },
  CN: { patron: /^[A-Z0-9]{6,15}$/, numerico: false, mensaje: 'Escriba el número del certificado de nacido vivo (6 a 15 letras o números).' },
  // MS/AS: el número lo compone la entidad (ICBF, EPS, INPEC…): Circular 024 de 2019, tabla 3.
  MS: { patron: /^[A-Z0-9]{4,12}$/, numerico: false, mensaje: 'Escriba el número que le asignó el ICBF, la EPS o la entidad (4 a 12 letras o números).' },
  AS: { patron: /^[A-Z0-9]{4,12}$/, numerico: false, mensaje: 'Escriba el número que le asignó la EPS o la entidad (4 a 12 letras o números).' },
};

/** Ayuda bajo «Tipo de documento» del hijo: ¿qué documento tiene su hijo? */
export const AYUDA_TIPO_DOC_HIJO =
  'Menor de 7 años: registro civil. De 7 a 17: tarjeta de identidad. De 18 en adelante: cédula. '
  + 'Si es venezolano: PPT (o PEP si aún no tiene PPT). Otros extranjeros: cédula de extranjería o pasaporte.';

/** Código del tipo como lo guarda el sistema: «c.c» → «CC», «p.p.t» → «PPT». */
function claveTipoDocHijo(tipo: unknown): string {
  return String(tipo ?? '').toUpperCase().replace(/[^A-Z]/g, '');
}

/**
 * Qué está mal en el número de documento de un hijo según su tipo, o null si está bien. Con el
 * número vacío o un tipo que no está en la lista (datos viejos) no opina: lo obligatorio lo dice
 * `req` y un tipo desconocido no se adivina.
 */
export function problemaDocumentoHijo(tipo: unknown, numero: unknown): string | null {
  const n = String(numero ?? '').trim().toUpperCase();
  if (!n) return null;
  const regla = REGLAS_DOC_HIJO[claveTipoDocHijo(tipo)];
  if (!regla) return null;
  return regla.patron.test(n) ? null : regla.mensaje;
}

/** `inputmode` del número del hijo: teclado numérico salvo los documentos que llevan letras. */
export function inputmodeDocHijo(tipo: unknown): 'numeric' | 'text' {
  const regla = REGLAS_DOC_HIJO[claveTipoDocHijo(tipo)];
  return !regla || regla.numerico ? 'numeric' : 'text';
}

/**
 * Campos del bloque repetible de hijos (paso especial).
 *
 * RF-045: nombres y apellidos en campos propios. RF-046: tipo de documento además del
 * número. RF-047: la ocupación se filtra por la edad que sale de la fecha de nacimiento.
 */
export const CAMPOS_HIJO_V2: CampoV2[] = [
  { name: 'nombresHijo', label: 'Nombres', tipo: 'texto', req: true, regla: 'nombre' },
  { name: 'apellidosHijo', label: 'Apellidos', tipo: 'texto', req: true, regla: 'nombre' },
  { name: 'sexoHijo', label: 'Sexo', tipo: 'select', cat: 'SEXO', req: true },
  { name: 'fechaNacimientoHijo', label: 'Fecha de nacimiento', tipo: 'fecha3', req: true, ancho: 'completo' },
  // 24-nov-2026: lista SISPRO/BDUA (ver REGLAS_DOC_HIJO). Texto y no `tel`: el pasaporte y otros llevan letras.
  { name: 'tipoDocHijo', label: 'Tipo de documento', tipo: 'select', cat: 'TIPOS_DOC_DEPENDIENTE', ayuda: AYUDA_TIPO_DOC_HIJO },
  { name: 'docIdentidadHijo', label: 'Número de documento', tipo: 'texto', maxlength: 20 },
  { name: 'ocupacionHijo', label: '¿Estudia o trabaja?', tipo: 'select', cat: '@OCUPACION_HIJO', req: true },
  // Solo obligatorio si el hijo estudia — la regla vive en el componente.
  { name: 'cursoHijo', label: 'Curso', tipo: 'texto' },
  // Ficha técnica, req. 13 (ms-hr V76). Opcionales, como el resto del detalle.
  { name: 'nivelEducativoHijo', label: 'Nivel educativo', tipo: 'select', fijas: NIVELES_EDUCATIVOS_HIJO },
  { name: 'estudiaFundacionHijo', label: '¿Estudia en la Fundación Fernando Borrero Caicedo?', tipo: 'select', fijas: SI_NO },
  // Detalle del dependiente. Ninguno es obligatorio: se pregunta por lo que hay, no se
  // obliga a declarar lo que quizá no existe (un padre desconocido, una custodia sin
  // sentencia). Los que cuelgan de un "Sí" solo aparecen cuando ese "Sí" está puesto.
  { name: 'viveConHijo', label: '¿Vive con usted?', tipo: 'select', fijas: SI_NO },
  { name: 'discapacidadHijo', label: '¿Tiene alguna discapacidad?', tipo: 'select', fijas: SI_NO },
  {
    name: 'cualDiscapacidadHijo', label: '¿Cuál discapacidad?', tipo: 'texto',
    siCampo: 'discapacidadHijo', siValor: ['SI'], ancho: 'completo',
  },
  { name: 'hijastroHijo', label: '¿Es hijastro(a)?', tipo: 'select', fijas: SI_NO },
  { name: 'custodiaHijo', label: '¿Quién tiene la custodia?', tipo: 'select', cat: 'CUSTODIA_HIJO' },
  { name: 'otroPadreNombre', label: 'Nombre del otro padre o madre', tipo: 'texto', regla: 'nombre', ancho: 'completo' },
  { name: 'otroPadreDocumento', label: 'Documento del otro padre o madre', tipo: 'tel', maxlength: 15 },
  {
    name: 'otroPadreEnCompania', label: '¿El otro padre o madre trabaja en la compañía?',
    tipo: 'select', fijas: SI_NO,
  },
];

/**
 * Fotos y documentos que se piden.
 *
 * `guia` decide el marco que se dibuja encima de la cámara y por dónde se recorta:
 *  - 'rostro'    → óvalo centrado; además se intenta confirmar que hay una cara.
 *  - 'documento' → rectángulo con la proporción real de la cédula colombiana
 *                  (85,6 × 54 mm ≈ 1,585), para que la foto salga encuadrada sola.
 *
 * `grupo` decide EN QUÉ PASO se pide: la foto de perfil justo después del número de
 * documento ('foto'); la cédula en su propio paso, bloqueando (RF-020, 'identidad'); la
 * hoja de vida al cierre ('final').
 *
 * Todas admiten las dos vías: tomar la foto o subir un archivo que ya se tenga.
 */
export interface CapturaV2 {
  clave: string;
  titulo: string;
  ayuda: string;
  guia: 'rostro' | 'documento';
  camara: 'user' | 'environment';
  grupo: 'foto' | 'identidad' | 'final';
  /** typeName en gestión documental. La foto de perfil va por biometría, no lleva tipo. */
  tipoDoc?: string;
  req: boolean;
  icono: string;
  /** RF-019: se comprueba que la imagen sea plausiblemente una cédula antes de aceptarla. */
  verificarCedula?: boolean;
  /** RF-019/021: no se admite PDF; una cédula es una foto, y así se puede verificar. */
  soloImagen?: boolean;
  /** RF-023: se dibujan los ejemplos de foto correcta e incorrecta. */
  ejemplos?: boolean;
}

// 2026-11-04: ninguna captura es obligatoria (pedido del usuario). Se piden en su paso y se
// guardan apenas se toman, pero quien no las tenga a mano avanza y envía igual; al volver a
// entrar con su código, las que ya subió aparecen como guardadas.
export const CAPTURAS_V2: CapturaV2[] = [
  {
    clave: 'cedula_frente', titulo: 'Documento — cara 1 (frente)', icono: '🪪',
    ayuda: 'El lado de la foto y el número. Póngalo sobre una mesa, con buena luz, y que llene el recuadro.',
    guia: 'documento', camara: 'environment', grupo: 'identidad',
    tipoDoc: 'DOCUMENTO_IDENTIDAD_FRENTE', req: false, verificarCedula: true, soloImagen: true,
  },
  {
    clave: 'cedula_reverso', titulo: 'Documento — cara 2 (respaldo)', icono: '🪪',
    ayuda: 'El lado de las huellas y la fecha de expedición. Igual: sobre una mesa, que llene el recuadro.',
    guia: 'documento', camara: 'environment', grupo: 'identidad',
    tipoDoc: 'DOCUMENTO_IDENTIDAD_REVERSO', req: false, verificarCedula: true, soloImagen: true,
  },
  {
    clave: 'foto', titulo: 'Foto de perfil', icono: '🙂',
    ayuda: 'Aléjese hasta que TODA su cabeza quepa en el óvalo y se vean los hombros. De frente, sin gorra ni gafas oscuras.',
    guia: 'rostro', camara: 'user', grupo: 'foto', req: false, soloImagen: true, ejemplos: true,
  },
  {
    clave: 'hoja_vida', titulo: 'Hoja de vida (opcional)', icono: '📄',
    ayuda: 'Si tiene una hoja de vida impresa o en el teléfono, súbala o tómele una foto.',
    guia: 'documento', camara: 'environment', grupo: 'final',
    tipoDoc: 'HOJA_DE_VIDA_M', req: false,
  },
];
