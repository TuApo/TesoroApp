/**
 * Espejo en el front de `InscripcionCampos` (ms-hr, contratacion/reportes/InscripcionCampos.java,
 * versión del 11-nov-2026): la regla de «lleno» y las etiquetas EXACTAS de sus preguntas.
 *
 * El NÚMERO (Formulario %, «Faltan N») no se calcula aquí: lo manda ms-hr en `formulario`
 * (utils/avance.ts). Esto solo decide qué campo se pinta en rojo, con la misma vara, para que lo
 * que la persona ve en rojo sea lo que el pipeline cuenta como pendiente.
 *
 * Si InscripcionCampos cambia (una pregunta, una etiqueta, BASURA), se cambia aquí también.
 *
 *   lleno(valor, tipo)          → la regla de una respuesta (TipoLleno o el TipoCampo del campo)
 *   faltanteEn(campo, ficha, c) → visible && pregunta && cuentaSi && !lleno   (la regla del rojo)
 *   PREGUNTAS_IC, preguntasHijo(n), preguntaHijo('sexo'), preguntasExperiencia(n),
 *   preguntasReferencia('personal' | 'familiar', n), preguntasPadre('padre' | 'madre')
 *                               → las etiquetas, para `CampoFicha.pregunta`
 */
import { ClaveSeccionIC, FichaAspirante } from '../models/ficha.model';
import { CampoFicha, ContextoItem, PreguntaCampo, TipoCampo, TipoLleno } from '../models/seccion.model';
import { evaluarPredicado } from './validadores-ficha';
import { leerRuta } from './ruta-ficha';

// ───────────────────────────── Constantes (copiadas de InscripcionCampos) ─────────────────────────────

/** InscripcionCampos.BASURA: textos que cuentan como vacío (ya normalizados: mayúsculas, sin tildes). */
export const BASURA: ReadonlySet<string> = new Set(['', 'N/A', 'NA', 'N.A', 'N.A.', '-', '--', '.', '0', 'X', 'NULL', 'SIN DATO']);
/** InscripcionCampos.LARGO_BASURA: ningún texto de BASURA pasa de 8 caracteres. */
const LARGO_BASURA = 8;
/** InscripcionCampos.VIVE_DE_SIEMPRE: «hace cuánto vive en la zona» que hace innecesaria la residencia anterior. */
export const VIVE_DE_SIEMPRE: ReadonlySet<string> = new Set(['TODA LA VIDA', 'TODO LA VIDA']);
/** InscripcionCampos.CON_PAREJA: estado civil con pareja. */
export const CON_PAREJA: ReadonlySet<string> = new Set(['CA', 'UL', 'CASADO', 'UNION_LIBRE', 'UNION LIBRE']);
/** InscripcionCampos.BILLETERA_CON_NUMERO: billeteras que piden número. */
export const BILLETERA_CON_NUMERO: ReadonlySet<string> = new Set(['DAVIPLATA', 'NEQUI', 'OTRA']);
/** InscripcionCampos.MAX_HIJOS: tope de bloques de hijos. */
export const MAX_HIJOS_IC = 15;

// ───────────────────────────── Normalización y reglas de «lleno» ─────────────────────────────

/** Character.isWhitespace de Java (sin los espacios no separables, que Java no cuenta). */
const ESPACIO_JAVA = '\\t\\n\\u000B\\f\\r\\u001C-\\u001F \\u1680\\u2000-\\u2006\\u2008-\\u200A\\u2028\\u2029\\u205F\\u3000';
const RE_BORDES_JAVA = new RegExp(`^[${ESPACIO_JAVA}]+|[${ESPACIO_JAVA}]+$`, 'g');
const RE_SOLO_ESPACIO_JAVA = new RegExp(`^[${ESPACIO_JAVA}]*$`);

/** String.trim de Java: quita los caracteres <= ' ' de los extremos. */
function trimJava(s: string): string {
  let i = 0;
  let j = s.length;
  while (i < j && s.charCodeAt(i) <= 32) i++;
  while (j > i && s.charCodeAt(j - 1) <= 32) j--;
  return s.slice(i, j);
}

function texto(v: unknown): string {
  if (Array.isArray(v)) return v.map((x) => String(x ?? '')).join(', ');
  return String(v);
}

/**
 * InscripcionCampos.norm (= ReportePresentadosService.normalizarTexto): sin tildes, sin espacios
 * en los extremos, espacios internos colapsados y en MAYÚSCULAS.
 */
export function normIC(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = texto(v);
  let simple = true;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    if (ch >= 128 || ch < 32 || (ch === 32 && i + 1 < s.length && s.charCodeAt(i + 1) === 32)) {
      simple = false;
      break;
    }
  }
  if (simple) return trimJava(s).toUpperCase();
  return trimJava(s.normalize('NFD').replace(/\p{M}+/gu, '')).replace(/[ \t\n\u000B\f\r]+/g, ' ').toUpperCase();
}

/** InscripcionCampos.lleno: no nulo y, si es texto, fuera de BASURA. Números y booleanos siempre llenos. */
export function llenoTexto(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === 'number' || typeof v === 'boolean' || v instanceof Date) return true;
  const s = texto(v).replace(RE_BORDES_JAVA, '');
  if (s.length > LARGO_BASURA + 4) return true;
  return !BASURA.has(normIC(s));
}

/** InscripcionCampos.respondido: no nulo y, si es texto, no en blanco (Sí/No, fechas y números). */
export function respondido(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === 'string') return !RE_SOLO_ESPACIO_JAVA.test(v);
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

/** Double.parseDouble de Java (lo que acepta), sin hexadecimales. */
const RE_DOBLE = /^[+-]?(NaN|Infinity|((\d+\.?\d*|\.\d+)([eE][+-]?\d+)?)[fFdD]?)$/;

/** InscripcionCampos.positivoNum: número mayor que 0 (tallas y conteos: el 0 es «no lo entendí»). */
export function positivo(v: unknown): boolean {
  if (typeof v === 'number') return v > 0;
  if (v === null || v === undefined || typeof v === 'boolean') return false;
  const t = trimJava(texto(v));
  if (!RE_DOBLE.test(t)) return false;
  const n = t.includes('Infinity') ? (t.startsWith('-') ? -Infinity : Infinity) : parseFloat(t.replace(/[fFdD]$/, ''));
  return n > 0;
}

/** InscripcionCampos.siNo: Sí/No de una columna tinyint o de un texto SI/NO; null si no hay respuesta. */
export function siNoIC(v: unknown): boolean | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return Math.trunc(v) !== 0;
  const s = normIC(v);
  if (s === '1' || s === 'TRUE' || s === 'SI') return true;
  if (s === '0' || s === 'FALSE' || s === 'NO') return false;
  return null;
}

/** InscripcionCampos.vive: SI/True/VIVE = sí; NO/False/NO VIVE = no; lo demás (NO LO CONOCE) null. */
export function viveIC(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return Math.trunc(v) !== 0;
  const s = normIC(v);
  if (s === 'SI' || s === 'TRUE' || s === '1' || s === 'VIVE') return true;
  if (s === 'NO' || s === 'FALSE' || s === '0' || s === 'NO VIVE') return false;
  return null;
}

/** InscripcionCampos.palabras: palabras del texto normalizado. */
export function palabras(v: unknown): number {
  const s = normIC(v);
  return s ? s.split(' ').length : 0;
}

/** TipoLleno por defecto de un tipo de campo: 'dato' para si-no, fecha y número; 'texto' para el resto. */
export function tipoLlenoPorDefecto(tipo: TipoCampo): TipoLleno {
  return tipo === 'si-no' || tipo === 'fecha' || tipo === 'numero' ? 'dato' : 'texto';
}

const TIPOS_LLENO: ReadonlySet<string> = new Set(['texto', 'dato', 'positivo', 'vive']);

/**
 * La regla de «lleno» de InscripcionCampos para un valor en forma FICHA (lo que devuelve la
 * proyección o `valorParaFicha`). `tipo` es un TipoLleno o el TipoCampo del campo (se traduce con
 * `tipoLlenoPorDefecto`). Ojo: 'texto' es a la vez TipoLleno y TipoCampo y significa lo mismo.
 */
export function lleno(valor: unknown, tipo: TipoLleno | TipoCampo = 'texto'): boolean {
  const regla: TipoLleno = TIPOS_LLENO.has(tipo) ? (tipo as TipoLleno) : tipoLlenoPorDefecto(tipo as TipoCampo);
  switch (regla) {
    case 'dato': return respondido(valor);
    case 'positivo': return positivo(valor);
    case 'vive': return viveIC(valor) !== null;
    default: return llenoTexto(valor);
  }
}

/** La regla que aplica a un campo: `llenoComo` o la de su tipo. */
export function tipoLlenoDe(campo: Pick<CampoFicha, 'tipo' | 'llenoComo'>): TipoLleno {
  return campo.llenoComo ?? tipoLlenoPorDefecto(campo.tipo);
}

/** ¿Está llena la respuesta del campo? `estaLleno` del campo si lo trae; si no, `lleno(valor, tipoLlenoDe(campo))`. */
export function llenoCampo(campo: CampoFicha, valor: unknown, ficha: FichaAspirante, contexto?: ContextoItem): boolean {
  if (campo.estaLleno) {
    try {
      return !!campo.estaLleno(valor, ficha, contexto);
    } catch {
      // Un ayudante que revienta (ruta inexistente) no debe tumbar la vista: se usa la regla simple.
    }
  }
  return lleno(valor, tipoLlenoDe(campo));
}

/** La etiqueta de InscripcionCampos de un campo (en un ítem repetible, la del ítem `indice`). */
export function preguntaDe(campo: Pick<CampoFicha, 'pregunta'>, indice?: number | null): string | null {
  const p: PreguntaCampo | undefined = campo.pregunta;
  if (!p) return null;
  if (typeof p === 'string') return p;
  try {
    return p(indice ?? 0) || null;
  } catch {
    return null;
  }
}

/**
 * LA REGLA DEL ROJO: el campo falta si está visible, tiene pregunta, InscripcionCampos la cuenta
 * (`cuentaSi`, por defecto sí) y su respuesta no está llena. El valor se lee de la ficha (o del
 * ítem, si hay contexto). No mira la visibilidad de la subsección: eso lo hace quien la conoce
 * (FormularioSeccion, calcularCompletitud).
 */
export function faltanteEn(campo: CampoFicha, ficha: FichaAspirante, contexto?: ContextoItem): boolean {
  if (!campo.pregunta) return false;
  if (!evaluarPredicado(campo.visible, ficha, contexto, true)) return false;
  if (!evaluarPredicado(campo.cuentaSi, ficha, contexto, true)) return false;
  const valor = leerRuta(contexto ? contexto.item : ficha, campo.clave);
  return !llenoCampo(campo, valor, ficha, contexto);
}

// ───────────────────────────── Piezas de la definición (para cuentaSi / estaLleno) ─────────────────────────────

type Registro = Record<string, unknown> | null | undefined;

function reg(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function lista(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.map(reg) : [];
}

/** Armado.persona, «· nombres»: primer_nombre o, en registros viejos, `nombre`. */
export function llenoNombres(persona: Registro): boolean {
  const m = reg(persona);
  return llenoTexto(m['primer_nombre']) || llenoTexto(m['nombre']);
}

/** Armado.persona, «· apellidos»: primer_apellido, `apellido` o un `nombre` viejo de dos palabras o más. */
export function llenoApellidos(persona: Registro): boolean {
  const m = reg(persona);
  const partido = llenoTexto(m['primer_nombre']);
  return llenoTexto(m['primer_apellido']) || llenoTexto(m['apellido']) || (!partido && palabras(m['nombre']) >= 2);
}

/** Armado.experiencia, «· nombres del jefe». */
export function llenoNombresJefe(experiencia: Registro): boolean {
  const r = reg(experiencia);
  return llenoTexto(r['jefe_primer_nombre']) || llenoTexto(r['nombre_jefe']);
}

/** Armado.experiencia, «· apellidos del jefe». */
export function llenoApellidosJefe(experiencia: Registro): boolean {
  const r = reg(experiencia);
  const partido = llenoTexto(r['jefe_primer_nombre']);
  return llenoTexto(r['jefe_primer_apellido']) || (!partido && palabras(r['nombre_jefe']) >= 2);
}

/** InscripcionCampos.algunoCon: algún registro de la lista con ese campo lleno (formaciones). */
export function algunoCon(registros: unknown, campo: string): boolean {
  return lista(registros).some((r) => llenoTexto(r[campo]));
}

/** InscripcionCampos.nivelEscolar: el grado (normalizado) de la primera formación que lo tenga; '' si ninguna. */
export function nivelEscolar(ficha: FichaAspirante | null | undefined): string {
  for (const r of lista(leerRuta(ficha, 'formaciones'))) {
    if (llenoTexto(r['nivel'])) return normIC(r['nivel']);
  }
  return '';
}

/** InscripcionCampos.sinEstudios (sobre el grado normalizado). */
export function sinEstudios(nivel: string): boolean {
  return nivel.startsWith('SIN ESTUDIO') || nivel.startsWith('NINGUN');
}

/** InscripcionCampos.conTitulo: el título solo se pide si el grado lo da (undécimo o superior). */
export function conTitulo(nivel: string): boolean {
  if (/^\d+$/.test(nivel)) return parseInt(nivel, 10) >= 11;
  return !sinEstudios(nivel) && !nivel.includes('PRIMARIA');
}

/** InscripcionCampos.aplicaResidenciaAnterior: contestó «hace cuánto» y no es «toda la vida». */
export function aplicaResidenciaAnterior(ficha: FichaAspirante | null | undefined): boolean {
  const v = leerRuta(ficha, 'residencia.hace_cuanto_vive');
  return llenoTexto(v) && !VIVE_DE_SIEMPRE.has(normIC(v));
}

/** CON_PAREJA.contains(norm(estado_civil)). */
export function conPareja(estadoCivil: unknown): boolean {
  return CON_PAREJA.has(normIC(estadoCivil));
}

/**
 * InscripcionCampos.hijosDeclarados: los que dijo en «¿Cuántos hijos dependen de usted?»; sin esa
 * respuesta, los que tenga registrados. Tope MAX_HIJOS_IC. (Acepta también el número como texto,
 * que es como llega de un desplegable mientras se edita.)
 */
export function hijosDeclarados(ficha: FichaAspirante | null | undefined): number {
  const n = leerRuta(ficha, 'vivienda.num_hijos_dependen_economicamente');
  let declarados: number;
  if (typeof n === 'number' && Number.isFinite(n)) declarados = Math.trunc(n);
  else if (typeof n === 'string' && /^\s*-?\d+\s*$/.test(n)) declarados = parseInt(n, 10);
  else declarados = lista(leerRuta(ficha, 'hijos')).length;
  return Math.max(0, Math.min(MAX_HIJOS_IC, declarados));
}

/**
 * Bloques de experiencia que cuenta InscripcionCampos: 0 sin experiencia; con experiencia, entre 1
 * y 2 según cuántas experiencias tengan empresa.
 */
export function bloquesExperiencia(ficha: FichaAspirante | null | undefined): number {
  if (siNoIC(leerRuta(ficha, 'experiencia_resumen.tiene_experiencia')) !== true) return 0;
  const conEmpresa = lista(leerRuta(ficha, 'experiencias')).filter((r) => llenoTexto(r['empresa'])).length;
  return Math.max(1, Math.min(2, conEmpresa));
}

/** BILLETERA_CON_NUMERO.contains(norm(billetera_tipo)). */
export function billeteraConNumero(tipo: unknown): boolean {
  return BILLETERA_CON_NUMERO.has(normIC(tipo));
}

/** «Cuál otra expectativa de vida» se pregunta si las expectativas contienen OTRO. */
export function expectativasConOtro(expectativas: unknown): boolean {
  return normIC(expectativas).includes('OTRO');
}

/** El curso del hijo se pregunta si la ocupación dice «estudi…». */
export function hijoEstudia(item: Registro): boolean {
  return normIC(reg(item)['ocupacion']).includes('ESTUDI');
}

// ───────────────────────────── Las preguntas (etiquetas EXACTAS) ─────────────────────────────

const P = ' · ';

/** Armado.persona(m, quien). */
export function preguntasPersona(quien: string) {
  return { nombres: `${quien}${P}nombres`, apellidos: `${quien}${P}apellidos` } as const;
}

/** Armado.ubicacion(m, quien, conBarrio). Sin barrio, `barrio` queda vacío ('') y no se cuenta. */
export function preguntasUbicacion(quien: string, conBarrio: boolean) {
  return {
    departamento: `${quien}${P}departamento`,
    municipio: `${quien}${P}municipio`,
    barrio: conBarrio ? `${quien}${P}barrio o vereda` : '',
    direccion: `${quien}${P}dirección`,
  } as const;
}

/** Armado.hijo(h, n): preguntas del hijo n (n = 1, 2…). */
export function preguntasHijo(n: number) {
  const q = `Hijo ${n}`;
  return {
    ...preguntasPersona(q),
    sexo: `${q}${P}sexo`,
    fechaNacimiento: `${q}${P}fecha de nacimiento`,
    tipoDocumento: `${q}${P}tipo de documento`,
    numeroDocumento: `${q}${P}número de documento`,
    ocupacion: `${q}${P}estudia o trabaja`,
    curso: `${q}${P}curso`,
    nivelEducativo: `${q}${P}nivel educativo`,
    estudiaFundacion: `${q}${P}estudia en la Fundación`,
    viveConUsted: `${q}${P}vive con usted`,
    discapacidad: `${q}${P}tiene discapacidad`,
    cualDiscapacidad: `${q}${P}cuál discapacidad`,
    hijastro: `${q}${P}es hijastro(a)`,
    custodia: `${q}${P}quién tiene la custodia`,
    otroPadreNombre: `${q}${P}nombre del otro padre o madre`,
    otroPadreDocumento: `${q}${P}documento del otro padre o madre`,
    otroPadreEnCompania: `${q}${P}el otro padre o madre trabaja en la compañía`,
  } as const;
}

export type PreguntaHijo = keyof ReturnType<typeof preguntasHijo>;

/** Para `CampoFicha.pregunta` de un campo de la subsección repetible de hijos: `preguntaHijo('sexo')`. */
export function preguntaHijo(campo: PreguntaHijo): (indice: number) => string {
  return (indice: number) => preguntasHijo(indice + 1)[campo];
}

/** Armado.experiencia(r, n): preguntas de la experiencia n (1 o 2). */
export function preguntasExperiencia(n: number) {
  const q = `Experiencia ${n}`;
  return {
    empresa: `${q}${P}empresa`,
    telefono: `${q}${P}teléfono de la empresa`,
    departamento: `${q}${P}departamento`,
    municipio: `${q}${P}municipio`,
    barrio: `${q}${P}barrio o vereda`,
    direccion: `${q}${P}dirección`,
    cargo: `${q}${P}su cargo`,
    fechaRetiro: `${q}${P}fecha de retiro`,
    motivoRetiro: `${q}${P}motivo del retiro`,
    tiempoTrabajado: `${q}${P}tiempo que trabajó`,
    nombresJefe: `${q}${P}nombres del jefe`,
    apellidosJefe: `${q}${P}apellidos del jefe`,
    cargoJefe: `${q}${P}cargo del jefe`,
    telefonoJefe: `${q}${P}teléfono del jefe`,
  } as const;
}

/** Armado.referencia(r, quien, relacion): referencia personal o familiar n (1 o 2). */
export function preguntasReferencia(tipo: 'personal' | 'familiar', n: number) {
  const q = `Referencia ${tipo} ${n}`;
  const { departamento, municipio, direccion } = preguntasUbicacion(q, false);
  return {
    ...preguntasPersona(q),
    telefono: `${q}${P}teléfono`,
    tiempoConoce: `${q}${P}hace cuánto lo conoce`,
    /** «relación» en las personales, «parentesco» en las familiares. */
    parentesco: `${q}${P}${tipo === 'personal' ? 'relación' : 'parentesco'}`,
    ocupacion: `${q}${P}a qué se dedica`,
    departamento,
    municipio,
    direccion,
  } as const;
}

/** Armado.padreOMadre(m, quien): «lo conoce o vive» siempre; lo demás solo si vive. */
export function preguntasPadre(quien: 'padre' | 'madre') {
  const q = quien === 'padre' ? 'Papá' : 'Mamá';
  return {
    conoceOVive: `${q}${P}lo conoce o vive`,
    ...preguntasPersona(q),
    telefono: `${q}${P}teléfono`,
    ocupacion: `${q}${P}a qué se dedica`,
    ...preguntasUbicacion(q, true),
  } as const;
}

/** Todas las etiquetas fijas de InscripcionCampos.preguntas, por sección (en el orden del método). */
export const PREGUNTAS_IC = {
  AUTORIZACION: {
    comoSeEntero: 'Cómo se enteró de la vacante',
    oficina: 'Oficina más cercana',
  },
  PERSONALES: {
    primerApellido: 'Primer apellido',
    primerNombre: 'Primer nombre',
    sexo: 'Sexo',
    rh: 'Tipo de sangre (RH)',
    lateralidad: 'Diestro o zurdo',
    correo: 'Correo',
  },
  FOTOS: {
    foto: 'Foto de perfil',
    documentoFrente: `Documento${P}cara 1 (frente)`,
    documentoReverso: `Documento${P}cara 2 (respaldo)`,
  },
  NACIMIENTO: {
    departamento: 'Departamento de nacimiento',
    municipio: 'Municipio de nacimiento',
    fecha: 'Fecha de nacimiento',
    departamentoExpedicion: 'Departamento de expedición',
    municipioExpedicion: 'Municipio de expedición',
    fechaExpedicion: 'Fecha de expedición',
  },
  RESIDENCIA: {
    departamento: 'Departamento donde vive',
    municipio: 'Municipio donde vive',
    direccion: 'Dirección de residencia',
    barrio: 'Barrio o vereda',
    tiempoEnZona: 'Hace cuánto vive en la zona',
    departamentoAnterior: 'Departamento donde vivía antes',
    municipioAnterior: 'Municipio donde vivía antes',
    barrioAnterior: 'Barrio donde vivía antes',
    direccionAnterior: 'Dirección donde vivía antes',
    razonMudanza: 'Por qué se cambió de residencia',
    zonasDelPais: 'Zonas del país que conoce',
    dondeLeGustariaVivir: 'Dónde le gustaría vivir',
    celular: 'Celular',
    whatsapp: 'WhatsApp',
    planDatos: 'Plan de datos en el celular',
  },
  PAREJA: {
    estadoCivil: 'Estado civil',
    viveCon: `Pareja${P}vive con usted`,
    ...preguntasPersona('Pareja'),
    documento: `Pareja${P}documento`,
    telefono: `Pareja${P}teléfono`,
    ocupacion: `Pareja${P}a qué se dedica`,
    ...preguntasUbicacion('Pareja', true),
  },
  HIJOS: {
    numero: 'Número de hijos que dependen de usted',
    cuidador: 'Quién cuida a los hijos',
  },
  ESTUDIOS: {
    grado: 'Grado de escolaridad',
    nivelSuperior: 'Nivel de educación superior',
    estudiaActualmente: 'Estudia actualmente',
    queEstudia: 'Qué está estudiando',
    institucionActual: 'Colegio o institución donde estudia',
    anioTermina: 'Año en que termina',
    titulo: 'Título obtenido',
    institucion: 'Colegio o institución donde estudió',
    anioTermino: 'Año en que terminó',
  },
  EXPERIENCIA: {
    tieneExperiencia: 'Tiene experiencia laboral',
    area: 'Área de experiencia',
    tiempoTotal: 'Tiempo total de experiencia',
    estaTrabajando: 'Está trabajando actualmente',
    empresaActual: 'Empresa actual',
    tipoTrabajo: 'Empleado o independiente',
    tipoContrato: 'Tipo de contrato actual',
    trabajoAntes: 'Trabajó antes con nosotros',
    solicitoAntes: 'Solicitó empleo antes con nosotros',
    tieneVehiculo: 'Tiene vehículo',
    licencia: 'Licencia de conducción',
    categoriaLicencia: 'Categoría de la licencia',
  },
  EMERGENCIA: {
    ...preguntasPersona('Emergencia'),
    parentesco: `Emergencia${P}parentesco`,
    telefono: `Emergencia${P}teléfono`,
    ocupacion: `Emergencia${P}a qué se dedica`,
    ...preguntasUbicacion('Emergencia', true),
  },
  EVALUACION: {
    relacionFamiliar: 'Relación familiar',
    desempeno: 'Desempeño en el trabajo',
    porqueDesempeno: 'Por qué se da esa calificación',
    felicitaciones: 'Por qué lo han felicitado',
    conflicto: 'Situación conflictiva en un trabajo',
    actividadesDiferentes: 'Actividades diferentes al cargo',
    motivacion: 'Motivación para trabajar',
    experienciaSignificativa: 'Experiencia significativa en el trabajo',
    expectativas: 'Expectativas de vida',
    expectativasOtro: 'Cuál otra expectativa de vida',
    deporte: 'Practica algún deporte',
    cualDeporte: 'Cuál deporte',
    aficiones: 'Aficiones o pasatiempos',
  },
  TALLAS: {
    chaqueta: 'Talla de chaqueta',
    pantalon: 'Talla de pantalón',
    camisa: 'Talla de camisa',
    calzado: 'Talla de calzado',
  },
  HOGAR: {
    conQuienVive: 'Con quién vive',
    unSoloIngreso: 'La familia vive de un solo ingreso',
    personasACargo: 'Personas a cargo',
    tenencia: 'Tenencia de la vivienda',
    tipoVivienda: 'Tipo de vivienda',
    caracteristicas: 'Características de la vivienda',
    servicios: 'Servicios con los que cuenta',
    habitaciones: 'Número de habitaciones',
    personasPorHabitacion: 'Personas por habitación',
    tieneHermanos: 'Tiene hermanos',
    cuantosHermanos: 'Cuántos hermanos',
    tieneParientes: 'Tiene parientes trabajando en la empresa',
    cualPariente: 'Cuál pariente',
  },
  BILLETERA: {
    tipo: 'Billetera digital',
    numero: 'Número de la billetera',
  },
} as const;

/**
 * Sección de InscripcionCampos de una etiqueta («Hijo 2 · sexo» → HIJOS). null si no es una
 * pregunta conocida. Sirve para comprobar que una vista declara solo preguntas de sus secciones.
 */
export function seccionDePregunta(etiqueta: string): ClaveSeccionIC | null {
  const e = String(etiqueta ?? '');
  if (/^Hijo \d+ · /.test(e)) return 'HIJOS';
  if (/^Experiencia \d+ · /.test(e)) return 'EXPERIENCIA';
  if (/^Referencia personal \d+ · /.test(e)) return 'REF_PERSONALES';
  if (/^Referencia familiar \d+ · /.test(e)) return 'REF_FAMILIARES';
  if (/^(Papá|Mamá) · /.test(e)) return 'PADRES';
  for (const [seccion, preguntas] of Object.entries(PREGUNTAS_IC) as [ClaveSeccionIC, Record<string, string>][]) {
    if (Object.values(preguntas).includes(e)) return seccion;
  }
  return null;
}
