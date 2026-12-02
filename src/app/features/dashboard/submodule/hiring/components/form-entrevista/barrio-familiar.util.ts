import { siNoVive } from './opcion-catalogo.util';

/**
 * Barrio o vereda de la familia: pareja, papá, mamá y contacto de emergencia.
 *
 * Novedad de la oficina (2026-11-10): «en INFORMACIÓN FAMILIAR no salen los barrios o veredas,
 * y debe ser una pregunta obligatoria». Es la casilla «Barrio/Municipio» de la ficha técnica y
 * de la ficha social; salía vacía porque nadie la pedía como obligatoria.
 *
 * Obligatorio con las MISMAS condiciones del formulario de la vacante (form-vacancies-v2):
 * la pareja solo si vive en pareja (casado o unión libre), papá y mamá solo si los conoce o
 * viven («¿Conoce o vive…?» = Sí). Y, además, solo si de ese familiar hay algún dato: un
 * registro viejo sin nada de la pareja, o sin contacto de emergencia, es una sección que no
 * aplica y no puede dejar la entrevista sin terminar. El obligatorio frena el «entrevistado»,
 * nunca la carga: la ficha se abre y se guarda igual que siempre.
 */
export interface BarrioFamiliar {
  /** Control del barrio o vereda. */
  barrio: string;
  /** Sección de la ficha (`ficha-campos`) donde se edita. */
  seccion: 'pareja' | 'padres' | 'emergencia';
  /** Controles que dicen si el familiar aplica (estado civil, «¿Conoce o vive…?»). */
  gatillos: readonly string[];
  /** Controles con datos del familiar: con todos vacíos el familiar no aplica. */
  datos: readonly string[];
  /** ¿Aplica según los gatillos? Sin gatillo (emergencia), siempre. */
  aplica: (valor: (campo: string) => unknown) => boolean;
}

const plano = (v: unknown): string =>
  String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[_\s]+/g, ' ').trim().toUpperCase();

/** Casado o unión libre: el código del catálogo ESTADOS_CIVILES o la palabra del formulario viejo. */
const EN_PAREJA = new Set(['CA', 'UL', 'CASADO', 'CASADA', 'CASADO(A)', 'UNION LIBRE']);

export function viveEnPareja(estadoCivil: unknown): boolean {
  return EN_PAREJA.has(plano(estadoCivil));
}

/** Respuestas que no son dato ("-", "0", "N/A"…). */
const SIN_DATO = new Set(['', '-', '.', '0', 'NA', 'N/A', 'N A', 'NULL', 'NONE', 'UNDEFINED']);

function tieneDato(v: unknown): boolean {
  return !SIN_DATO.has(plano(v));
}

export const BARRIOS_FAMILIARES: readonly BarrioFamiliar[] = [
  {
    barrio: 'barrioConyuge',
    seccion: 'pareja',
    gatillos: ['estado_civil'],
    datos: ['nombresConyuge', 'apellidosConyuge', 'documentoConyuge', 'telefonoConyuge',
      'ocupacionConyuge', 'municipioConyuge', 'direccionConyuge'],
    aplica: (valor) => viveEnPareja(valor('estado_civil')),
  },
  {
    barrio: 'barrioPadre',
    seccion: 'padres',
    gatillos: ['elPadreVive'],
    datos: ['nombresPadre', 'apellidosPadre', 'telefonoPadre', 'ocupacionPadre',
      'municipioPadre', 'direccionPadre'],
    aplica: (valor) => siNoVive(valor('elPadreVive')) === 'SI',
  },
  {
    barrio: 'barrioMadre',
    seccion: 'padres',
    gatillos: ['madreVive'],
    datos: ['nombresMadre', 'apellidosMadre', 'telefonoMadre', 'ocupacionMadre',
      'municipioMadre', 'direccionMadre'],
    aplica: (valor) => siNoVive(valor('madreVive')) === 'SI',
  },
  {
    barrio: 'barrioFamiliarEmergencia',
    seccion: 'emergencia',
    gatillos: [],
    datos: ['nombresFamiliarEmergencia', 'apellidosFamiliarEmergencia', 'parentescoFamiliarEmergencia',
      'telefonoFamiliarEmergencia', 'ocupacionFamiliarEmergencia', 'municipioFamiliarEmergencia',
      'direccionFamiliarEmergencia'],
    aplica: () => true,
  },
];

/** Todos los controles de los que depende algún obligatorio de barrio (para escucharlos). */
export const CAMPOS_REGLA_BARRIO: readonly string[] = [
  ...new Set(BARRIOS_FAMILIARES.flatMap((b) => [...b.gatillos, ...b.datos])),
];

/** ¿El barrio o vereda de este familiar es obligatorio con lo que hay en el formulario? */
export function barrioFamiliarRequerido(b: BarrioFamiliar, valor: (campo: string) => unknown): boolean {
  return b.aplica(valor) && b.datos.some((c) => tieneDato(valor(c)));
}
