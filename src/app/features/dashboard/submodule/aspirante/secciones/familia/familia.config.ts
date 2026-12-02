/**
 * Vista «Familia y referencias» (/dashboard/aspirante/familia), sobre el formulario GENERAL v2
 * (Tu-Apo-Web form-vacancies-v2.esquema.ts). Un bloque por paso del v2, en su orden:
 *
 *   paso v2 (PASOS / CAMPOS_HIJO)        subsección       sección de InscripcionCampos
 *   «Estado civil» (pareja)              pareja           PAREJA
 *   «Hijos» (+ un bloque por hijo)       hijos, hijo      HIJOS
 *   «Datos de sus padres»                padres           PADRES
 *   «Referencias personales» (2)         ref_personales   REF_PERSONALES
 *   «Referencias familiares» (2)         ref_familiares   REF_FAMILIARES
 *
 * Mismos campos, orden, condiciones, catálogos y ayudas que el v2 (salen de utils/desde-v2.ts). Lo que
 * cambia, a propósito:
 *   · El nombre de cada persona se pide por partes (primer y segundo nombre, primer y segundo
 *     apellido): la ficha guarda las cuatro y el v2 las parte de «Nombres» / «Apellidos». La pregunta
 *     de InscripcionCampos («… · nombres», «… · apellidos») va en el primero; el segundo nunca sale en
 *     rojo. Si hay un nombre completo guardado que las partes no reproducen (fichas viejas), se ve
 *     como «Nombre registrado» (solo lectura): InscripcionCampos ya lo da por lleno.
 *   · Hijos: un bloque por hijo DECLARADO en «¿Cuántos hijos dependen de usted?» (sin esa respuesta,
 *     los que tenga registrados), como InscripcionCampos.hijosDeclarados. El soporte de cada hijo solo
 *     muestra su estado (no se sube aquí y no cuenta en el avance).
 *   · Las referencias son dos y dos, fijas (como el v2): campos de ruta fija
 *     ('referencias_personales.0.telefono'), no un bloque repetible.
 *   · La dirección es texto (el v2 la arma con vía, números y complemento: «CALLE 5 # 12-30 CASA 2»).
 *
 * Lo que FALTA sale en rojo con la regla de InscripcionCampos (la `pregunta` de cada campo): no hay
 * obligatorios; guardar incompleto se puede. El PATCH lo arma familia.datos.ts.
 *
 * No importa el store (el store importa el registro de secciones: sería un ciclo).
 */
import { FichaAspirante } from '../../models/ficha.model';
import { CampoFicha, ContextoItem, PredicadoFicha, SubseccionAspirante } from '../../models/seccion.model';
import { definirSeccion } from '../../utils/definir-seccion';
import { desdeV2 } from '../../utils/desde-v2';
import { problemaDocumentoHijo } from '../../utils/esquema-v2';
import { MAX_HIJOS_IC, conPareja, hijosDeclarados, viveIC } from '../../utils/inscripcion-campos';
import { leerRuta } from '../../utils/ruta-ficha';
import { aDatosFamilia } from './familia.datos';
import { apellidoRegistradoDistinto, bloqueEn, nombreRegistradoDistinto } from './familia.reglas';

// ───────────────────────────── Subsecciones (una por paso del v2) ─────────────────────────────

export const SUB_PAREJA = 'pareja';
export const SUB_HIJOS = 'hijos';
export const SUB_HIJO = 'hijo';
export const SUB_PADRES = 'padres';
export const SUB_REF_PERSONALES = 'ref_personales';
export const SUB_REF_FAMILIARES = 'ref_familiares';

/** Hay al menos un hijo que contar (InscripcionCampos: `hijosDeclarados(f) > 0`). */
const conHijos: PredicadoFicha = (f) => hijosDeclarados(f) > 0;

const SUBSECCIONES: readonly SubseccionAspirante[] = [
  // Ayudas = las de cada paso del v2.
  { clave: SUB_PAREJA, titulo: 'Estado civil', descripcion: 'Si vive en pareja, le pedimos unos datos más.' },
  { clave: SUB_HIJOS, titulo: 'Hijos', descripcion: 'Si no tiene hijos que dependan de usted, elija 0.' },
  {
    clave: SUB_HIJO,
    titulo: 'Datos de cada hijo',
    descripcion:
      'Un bloque por cada hijo que depende de usted. Para guardar un hijo hacen falta su número de documento y su ' +
      'fecha de nacimiento. El soporte (registro civil o tarjeta de identidad) aquí solo se ve si ya está cargado: ' +
      'se carga en la oficina o desde el formulario de inscripción.',
    visible: conHijos,
    repetible: {
      ruta: 'hijos',
      maximo: MAX_HIJOS_IC,
      etiquetaItem: 'Hijo',
      // Cuántos bloques: los declarados (como el v2 y InscripcionCampos); sin botones de agregar/quitar.
      cantidadDesde: 'vivienda.num_hijos_dependen_economicamente',
      adjuntoItem: 'soportes_hijos',
    },
  },
  { clave: SUB_PADRES, titulo: 'Datos de sus padres', descripcion: 'Si no los conoce o ya fallecieron, elija "No".' },
  { clave: SUB_REF_PERSONALES, titulo: 'Referencias personales', descripcion: 'Dos personas que lo conozcan y no sean de su familia.' },
  { clave: SUB_REF_FAMILIARES, titulo: 'Referencias familiares', descripcion: 'Dos familiares que podamos llamar.' },
];

// ───────────────────────────── Piezas comunes ─────────────────────────────

const AYUDA_SEGUNDO = 'Déjelo vacío si no tiene.';
const AYUDA_NOMBRE_REGISTRADO = 'Así está guardado hoy. Si escribe el nombre por partes, se reemplaza al guardar.';
const AYUDA_APELLIDO_REGISTRADO = 'Así están guardados hoy. Si escribe los apellidos por partes, se reemplazan al guardar.';
const AYUDA_DIRECCION = 'En una vereda o finca: elija «Vereda» u «Otra» y escriba el nombre.';
const EJEMPLO_DIRECCION = 'CALLE 5 # 12-30';
/** El upsert recorta las direcciones de familiares y referencias: aquí no se deja pasar de 120. */
const LARGO_DIRECCION = { maximo: 120 } as const;
const LARGO_BARRIO = { maximo: 120 } as const;
const AYUDA_TIEMPO_FAMILIAR = 'Si lo deja vacío, se guarda «Toda la vida».';

const ruta = (base: string, campo: string): string => (base ? `${base}.${campo}` : campo);

const pareja: PredicadoFicha = (f) => conPareja(leerRuta(f, 'estado_civil'));
const viveElPadre = (quien: 'padre' | 'madre'): PredicadoFicha => (f) => viveIC(leerRuta(f, `${quien}.vive_con`)) === true;

/** El bloque de la persona: el ítem (hijo) o el objeto de la ficha en `base`. */
const persona = (base: string) => (f: FichaAspirante, c?: ContextoItem): unknown => (base ? bloqueEn(f, base) : c?.item);

interface NombrePorPartes {
  subseccion: string;
  /** Ruta del bloque de la persona ('conyuge', 'padre', 'referencias_personales.0'); '' = ítem repetible (hijo). */
  base: string;
  /** Campos del v2 con la pregunta de nombres y la de apellidos. */
  nombresV2: string;
  apellidosV2: string;
  etiquetas: {
    primerNombre: string; segundoNombre: string; primerApellido: string; segundoApellido: string;
    /** «Nombre registrado» (y «Apellidos registrados»), de quién. */
    nombreRegistrado: string; apellidosRegistrados?: string;
  };
  /** Cuándo se ven (además de la regla de cada campo del v2): la pareja con estado civil, papá/mamá si vive… */
  visible?: PredicadoFicha;
  /** Pareja, papá y mamá guardan también `apellido` (el v2 lo manda en los familiares). */
  conApellidoRegistrado?: boolean;
}

/**
 * Nombre de una persona en sus cuatro partes. El primer nombre y el primer apellido traen la pregunta
 * de InscripcionCampos con su regla (`estaLleno`: también el `nombre` completo viejo); el segundo
 * nombre y el segundo apellido van sin pregunta. Antes, solo lectura, lo que haya guardado que las
 * partes no reproducen.
 */
function nombrePorPartes(p: NombrePorPartes): CampoFicha[] {
  const { subseccion, base, etiquetas } = p;
  const deLaPersona = persona(base);
  const conVisible = (extra: PredicadoFicha): PredicadoFicha =>
    p.visible ? (f, c) => p.visible!(f, c) && extra(f, c) : extra;
  const sinPregunta = { pregunta: undefined, estaLleno: undefined, cuentaSi: undefined, llenoComo: undefined };

  const campos: CampoFicha[] = [
    {
      clave: ruta(base, 'nombre'), etiqueta: etiquetas.nombreRegistrado, tipo: 'solo-lectura', subseccion, ancho: 'completo',
      ayuda: AYUDA_NOMBRE_REGISTRADO, visible: conVisible((f, c) => nombreRegistradoDistinto(deLaPersona(f, c))),
    },
  ];
  if (p.conApellidoRegistrado) {
    campos.push({
      clave: ruta(base, 'apellido'), etiqueta: etiquetas.apellidosRegistrados ?? 'Apellidos registrados', tipo: 'solo-lectura',
      subseccion, ancho: 'completo',
      ayuda: AYUDA_APELLIDO_REGISTRADO, visible: conVisible((f, c) => apellidoRegistradoDistinto(deLaPersona(f, c))),
    });
  }
  const visible = p.visible ? { visible: p.visible } : {};
  campos.push(
    desdeV2(p.nombresV2, { subseccion, clave: ruta(base, 'primer_nombre'), etiqueta: etiquetas.primerNombre, ...visible }),
    desdeV2(p.nombresV2, {
      subseccion, clave: ruta(base, 'segundo_nombre'), etiqueta: etiquetas.segundoNombre, ayuda: AYUDA_SEGUNDO, ...visible, ...sinPregunta,
    }),
    desdeV2(p.apellidosV2, { subseccion, clave: ruta(base, 'primer_apellido'), etiqueta: etiquetas.primerApellido, ...visible }),
    desdeV2(p.apellidosV2, {
      subseccion, clave: ruta(base, 'segundo_apellido'), etiqueta: etiquetas.segundoApellido, ayuda: AYUDA_SEGUNDO, ...visible, ...sinPregunta,
    }),
  );
  return campos;
}

/** Dirección del v2 (tipo 'direccion', aquí texto) con su ejemplo. */
function direccion(nombreV2: string, subseccion: string): CampoFicha {
  return desdeV2(nombreV2, { subseccion, ayuda: AYUDA_DIRECCION, placeholder: EJEMPLO_DIRECCION, validaciones: LARGO_DIRECCION });
}

function barrio(nombreV2: string, subseccion: string): CampoFicha {
  return desdeV2(nombreV2, { subseccion, validaciones: LARGO_BARRIO });
}

// ───────────────────────────── ⑥ Estado civil y pareja ─────────────────────────────

const CAMPOS_PAREJA: CampoFicha[] = [
  desdeV2('estadoCivil', { subseccion: SUB_PAREJA }),
  desdeV2('viveConyuge', { subseccion: SUB_PAREJA }),
  ...nombrePorPartes({
    subseccion: SUB_PAREJA, base: 'conyuge', nombresV2: 'nombresConyuge', apellidosV2: 'apellidosConyuge', visible: pareja,
    conApellidoRegistrado: true,
    etiquetas: {
      primerNombre: 'Primer nombre de la pareja', segundoNombre: 'Segundo nombre de la pareja',
      primerApellido: 'Primer apellido de la pareja', segundoApellido: 'Segundo apellido de la pareja',
      nombreRegistrado: 'Nombre registrado de la pareja', apellidosRegistrados: 'Apellidos registrados de la pareja',
    },
  }),
  desdeV2('documentoIdentidadConyuge', { subseccion: SUB_PAREJA }),
  desdeV2('telefonoConyuge', { subseccion: SUB_PAREJA }),
  desdeV2('ocupacionConyuge', { subseccion: SUB_PAREJA }),
  desdeV2('departamentoConyuge', { subseccion: SUB_PAREJA }),
  desdeV2('municipioConyuge', { subseccion: SUB_PAREJA }),
  barrio('barrioConyuge', SUB_PAREJA),
  direccion('direccionConyuge', SUB_PAREJA),
];

// ───────────────────────────── ⑦ Hijos ─────────────────────────────

const CAMPOS_HIJOS: CampoFicha[] = [
  desdeV2('numHijosDependientes', { subseccion: SUB_HIJOS }),
  desdeV2('cuidadorHijos', { subseccion: SUB_HIJOS }),
];

/** Un bloque por hijo (CAMPOS_HIJO del v2, en su orden). Claves relativas al ítem de `hijos`. */
const CAMPOS_HIJO: CampoFicha[] = [
  ...nombrePorPartes({
    subseccion: SUB_HIJO, base: '', nombresV2: 'nombresHijo', apellidosV2: 'apellidosHijo',
    etiquetas: {
      primerNombre: 'Primer nombre', segundoNombre: 'Segundo nombre', primerApellido: 'Primer apellido', segundoApellido: 'Segundo apellido',
      nombreRegistrado: 'Nombre registrado',
    },
  }),
  desdeV2('sexoHijo', { subseccion: SUB_HIJO }),
  // El v2 ofrece años desde 1960 hasta el actual; el backend rechaza una fecha futura.
  desdeV2('fechaNacimientoHijo', { subseccion: SUB_HIJO, validaciones: { fechaNoFutura: true, fechaMinima: '1960-01-01' } }),
  desdeV2('tipoDocHijo', { subseccion: SUB_HIJO }),
  // 24-nov-2026: el número se valida según el tipo elegido en el mismo hijo (RC/TI con el NUIP,
  // PPT hasta 8 dígitos, PEP 15, pasaporte alfanumérico…). Mismas reglas que el formulario público.
  desdeV2('docIdentidadHijo', {
    subseccion: SUB_HIJO,
    validaciones: { maximo: 20, validar: (valor, _f, c) => problemaDocumentoHijo(c?.item?.['tipo_documento'], valor) },
  }),
  desdeV2('ocupacionHijo', { subseccion: SUB_HIJO }),
  desdeV2('cursoHijo', { subseccion: SUB_HIJO }),
  desdeV2('nivelEducativoHijo', { subseccion: SUB_HIJO }),
  desdeV2('estudiaFundacionHijo', { subseccion: SUB_HIJO }),
  desdeV2('viveConHijo', { subseccion: SUB_HIJO }),
  desdeV2('discapacidadHijo', { subseccion: SUB_HIJO }),
  desdeV2('cualDiscapacidadHijo', { subseccion: SUB_HIJO }),
  desdeV2('hijastroHijo', { subseccion: SUB_HIJO }),
  desdeV2('custodiaHijo', { subseccion: SUB_HIJO }),
  desdeV2('otroPadreNombre', { subseccion: SUB_HIJO }),
  desdeV2('otroPadreDocumento', { subseccion: SUB_HIJO }),
  desdeV2('otroPadreEnCompania', { subseccion: SUB_HIJO }),
];

// ───────────────────────────── ⑪ Padres ─────────────────────────────

function camposPadre(quien: 'padre' | 'madre'): CampoFicha[] {
  const S = quien === 'padre' ? 'Padre' : 'Madre';
  const del = quien === 'padre' ? 'del papá' : 'de la mamá';
  return [
    desdeV2(quien === 'padre' ? 'elPadreVive' : 'madreVive', { subseccion: SUB_PADRES }),
    ...nombrePorPartes({
      subseccion: SUB_PADRES, base: quien, nombresV2: `nombres${S}`, apellidosV2: `apellidos${S}`, visible: viveElPadre(quien),
      conApellidoRegistrado: true,
      etiquetas: {
        primerNombre: `Primer nombre ${del}`, segundoNombre: `Segundo nombre ${del}`,
        primerApellido: `Primer apellido ${del}`, segundoApellido: `Segundo apellido ${del}`,
        nombreRegistrado: `Nombre registrado ${del}`, apellidosRegistrados: `Apellidos registrados ${del}`,
      },
    }),
    desdeV2(`telefono${S}`, { subseccion: SUB_PADRES }),
    desdeV2(`ocupacion${S}`, { subseccion: SUB_PADRES }),
    desdeV2(`departamento${S}`, { subseccion: SUB_PADRES }),
    desdeV2(`municipio${S}`, { subseccion: SUB_PADRES }),
    barrio(`barrio${S}`, SUB_PADRES),
    direccion(`direccion${S}`, SUB_PADRES),
  ];
}

// ───────────────────────────── ⑭ y ⑮ Referencias ─────────────────────────────

function camposReferencia(tipo: 'personal' | 'familiar', n: 1 | 2): CampoFicha[] {
  const personal = tipo === 'personal';
  const sub = personal ? SUB_REF_PERSONALES : SUB_REF_FAMILIARES;
  const base = `${personal ? 'referencias_personales' : 'referencias_familiares'}.${n - 1}`;
  const T = personal ? 'Personal' : 'Familiar';
  const q = personal ? `Referencia ${n}` : `Familiar ${n}`;
  const nombre = nombrePorPartes({
    subseccion: sub, base, nombresV2: `nombresReferencia${T}${n}`, apellidosV2: `apellidosReferencia${T}${n}`,
    etiquetas: {
      primerNombre: `${q} · primer nombre`, segundoNombre: `${q} · segundo nombre`,
      primerApellido: `${q} · primer apellido`, segundoApellido: `${q} · segundo apellido`,
      nombreRegistrado: `${q} · nombre registrado`,
    },
  });
  const telefono = desdeV2(personal ? `telefonoReferencia${n}` : `telefonoReferenciaFamiliar${n}`, { subseccion: sub });
  const tiempo = desdeV2(`tiempoConoceReferencia${T}${n}`, personal ? { subseccion: sub } : { subseccion: sub, ayuda: AYUDA_TIEMPO_FAMILIAR });
  const parentesco = desdeV2(`parentescoReferencia${T}${n}`, { subseccion: sub });
  const ocupacion = desdeV2(personal ? `ocupacionReferencia${n}` : `ocupacionReferenciaFamiliar${n}`, { subseccion: sub });
  const ubicacion = [
    desdeV2(`departamentoReferencia${T}${n}`, { subseccion: sub }),
    desdeV2(`municipioReferencia${T}${n}`, { subseccion: sub }),
    direccion(`direccionReferencia${T}${n}`, sub),
  ];
  // Mismo orden que el v2: en las personales el tiempo va antes de la relación; en las familiares, después.
  return personal
    ? [...nombre, telefono, tiempo, parentesco, ocupacion, ...ubicacion]
    : [...nombre, telefono, parentesco, tiempo, ocupacion, ...ubicacion];
}

// ───────────────────────────── Sección ─────────────────────────────

const CAMPOS: readonly CampoFicha[] = [
  ...CAMPOS_PAREJA,
  ...CAMPOS_HIJOS,
  ...CAMPOS_HIJO,
  ...camposPadre('padre'),
  ...camposPadre('madre'),
  ...camposReferencia('personal', 1),
  ...camposReferencia('personal', 2),
  ...camposReferencia('familiar', 1),
  ...camposReferencia('familiar', 2),
];

export const SECCION_FAMILIA = definirSeccion({
  slug: 'familia',
  menu: 'Familia y referencias',
  titulo: 'Familia y referencias',
  orden: 3,
  descripcion: 'Su estado civil y su pareja (si aplica), sus hijos, sus padres y cuatro referencias: dos personales y dos familiares.',
  seccionesIC: ['PAREJA', 'HIJOS', 'PADRES', 'REF_PERSONALES', 'REF_FAMILIARES'],
  subsecciones: SUBSECCIONES,
  campos: CAMPOS,
  aDatos: (valores, ficha) => aDatosFamilia({ campos: CAMPOS, subsecciones: SUBSECCIONES }, valores, ficha),
});
