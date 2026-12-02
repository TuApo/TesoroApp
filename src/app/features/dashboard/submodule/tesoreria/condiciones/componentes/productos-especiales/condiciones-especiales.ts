import { CompararTopeCon, ParametrosProductoEspecial } from '../../servicios/productos-especiales-api';
import { conMiles } from '../../../autorizaciones/utiles/formato';

/**
 * R4-T4 (reunión de tesorería del 27-nov-2026, min. 00:10:34–00:16:29): condiciones de los productos especiales
 * escritas para tesorería, el borrador de la ventana «Editar condiciones», su validación y lo que cambió.
 *
 * Funciones puras (sin Angular): las usan la pestaña, la ventana y las pruebas.
 */

/** Lo ACORDADO en la reunión del 27-nov: se usa solo cuando el servidor no manda una clave. */
export const CONDICIONES_ACORDADAS: Required<ParametrosProductoEspecial> = {
  tope_general: 800_000,
  comparar_con: 'PERSONA',
  multiplo_cupo: 10_000,
  tope: 1_500_000,
  meses_minimos: 3,
  dias_minimos: 61,
  deuda_cero: true,
  cuotas_maximas: 12,
  observacion_supera: true,
  solo_uno_supera: true,
  carrito: true,
  dentro_cuotas_sin_observacion: 2,
  dentro_cuotas_maximas: 6,
};

/** Las claves que entiende un servidor viejo al guardar (las demás las ignora). */
export const CLAVES_SERVIDOR_VIEJO = ['tope', 'dias_minimos', 'cuotas_maximas'] as const;

/**
 * Lo que se puede cambiar en la ventana. `multiplo_cupo` NO está: el motor redondea a 10.000 fijo y el servidor
 * ignora ese valor al guardar (ajuste de r4-motor, 30-nov); se muestra como dato de solo lectura.
 */
export type ClaveNumero =
  | 'tope_general' | 'tope' | 'meses_minimos' | 'dias_minimos' | 'cuotas_maximas'
  | 'dentro_cuotas_sin_observacion' | 'dentro_cuotas_maximas';
export type ClaveSiNo = 'deuda_cero' | 'observacion_supera' | 'solo_uno_supera' | 'carrito';
export type ClaveCondicion = ClaveNumero | ClaveSiNo | 'comparar_con';

const CLAVES_DINERO: ReadonlySet<ClaveNumero> = new Set(['tope_general', 'tope']);
const CLAVES_SI_NO: ReadonlySet<string> = new Set(['deuda_cero', 'observacion_supera', 'solo_uno_supera', 'carrito']);

/** Orden de las claves (el mismo de la ventana). */
export const TODAS_LAS_CLAVES: readonly ClaveCondicion[] = [
  'tope_general', 'comparar_con',
  'tope', 'meses_minimos', 'dias_minimos', 'deuda_cero', 'cuotas_maximas', 'observacion_supera', 'solo_uno_supera',
  'carrito', 'dentro_cuotas_sin_observacion', 'dentro_cuotas_maximas',
];

/** Los parámetros del servidor completados con lo acordado (para pintar). */
export function conAcordadas(p: Partial<ParametrosProductoEspecial> | null | undefined): Required<ParametrosProductoEspecial> {
  const r = { ...CONDICIONES_ACORDADAS } as Record<string, unknown>;
  for (const [k, v] of Object.entries(p ?? {})) {
    if (v !== null && v !== undefined) r[k] = v;
  }
  return r as Required<ParametrosProductoEspecial>;
}

/** «$1.500.000». */
export function pesosCortos(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  return '$' + conMiles(v);
}

/** «1.500.000», «$ 1,500,000» o «1500000» → 1500000; `null` si no es un número. */
export function pesosDeTexto(texto: string): number | null {
  const limpio = String(texto ?? '').replace(/[$\s]/g, '').replace(/[.,]/g, '');
  if (!/^\d+$/.test(limpio)) return null;
  return Number(limpio);
}

/** «12» → 12; `null` si no es un entero sin signo. */
export function enteroDeTexto(texto: string): number | null {
  const limpio = String(texto ?? '').trim();
  return /^\d+$/.test(limpio) ? Number(limpio) : null;
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

// ── Resumen para la pestaña ────────────────────────────────────────────────────────────────────────

export interface ResumenCondiciones {
  /** Contra qué se mira «supera el tope». */
  referencia: string;
  /** «Si el precio redondeado pasa el tope de la persona:» */
  superaEntrada: string;
  supera: string[];
  /** La frase corrida («…: solo ese producto, más de 3 meses…»), para la vista previa de la ventana. */
  superaFrase: string;
  dentroEntrada: string;
  dentro: string[];
  dentroFrase: string;
  /** El redondeo con un ejemplo. */
  redondeo: string;
}

export function resumenCondiciones(parametros: Partial<ParametrosProductoEspecial> | null | undefined): ResumenCondiciones {
  const p = conAcordadas(parametros);
  const general = pesosCortos(p.tope_general);
  const contra = p.comparar_con === 'GENERAL' ? `el tope general (${general})` : 'el tope de la persona';
  const referencia = p.comparar_con === 'GENERAL'
    ? `«Supera el tope» quiere decir que el precio redondeado pasa el tope general de ${general}, el mismo para todos.`
    : `«Supera el tope» quiere decir que el precio redondeado pasa el tope de la persona según su condición `
      + `(el tope general de referencia es ${general}).`;

  const antiguedad = p.meses_minimos > 0
    ? `más de ${plural(p.meses_minimos, 'mes', 'meses')} de antigüedad`
    : p.dias_minimos > 0 ? `${p.dias_minimos} días o más trabajados` : 'sin antigüedad mínima';

  const supera = [
    p.solo_uno_supera ? 'Solo ese producto: uno por compra y nada más con él.' : 'Puede ir con otros productos en el mismo bono.',
    mayuscula(antiguedad) + '.',
    p.deuda_cero ? 'Deuda en cero: sin deuda ni pendientes por ejecutar.' : 'Puede tener deuda (no se exige deuda en cero).',
    `Hasta ${plural(p.cuotas_maximas, 'cuota', 'cuotas')}.`,
    p.observacion_supera ? 'Observación obligatoria (quién lo autorizó y por qué).' : 'Sin observación obligatoria.',
    `El cupo de ese bono es el precio redondeado, hasta ${pesosCortos(p.tope)}.`,
  ];
  const superaFrase = `Si el precio redondeado pasa ${contra}: `
    + [
      p.solo_uno_supera ? 'solo ese producto' : 'puede ir con otros',
      antiguedad,
      p.deuda_cero ? 'deuda en cero' : 'puede tener deuda',
      `hasta ${plural(p.cuotas_maximas, 'cuota', 'cuotas')}`,
      p.observacion_supera ? 'observación obligatoria' : 'sin observación obligatoria',
      `hasta ${pesosCortos(p.tope)}`,
    ].join(', ') + '.';

  const sinObs = p.dentro_cuotas_sin_observacion;
  const maximo = Math.max(p.dentro_cuotas_maximas, sinObs);
  const dentro = [
    p.carrito
      ? 'Varios productos en un mismo bono, mientras el total no pase el cupo de la persona.'
      : 'Un producto por bono, sin pasar el cupo de la persona.',
    `Hasta ${plural(sinObs, 'cuota', 'cuotas')} sin observación.`,
  ];
  if (maximo > sinObs) {
    dentro.push(sinObs + 1 === maximo
      ? `${plural(maximo, 'cuota', 'cuotas')} con observación obligatoria (igual que el mercado).`
      : `De ${sinObs + 1} a ${maximo} cuotas con observación obligatoria (igual que el mercado).`);
  }
  dentro.push('No se exige antigüedad especial ni deuda en cero: cuenta como un mercado.');
  const dentroFrase = `Si el precio redondeado no pasa ${contra}: `
    + [
      p.carrito ? 'varios productos mientras el total no pase el cupo' : 'un producto por bono',
      `${plural(sinObs, 'cuota', 'cuotas')} sin observación`,
      ...(maximo > sinObs ? [`hasta ${maximo} con observación`] : []),
    ].join(', ') + '.';

  const multiplo = p.multiplo_cupo > 0 ? p.multiplo_cupo : 10_000;
  const ejemplo = 899_990;
  const redondeo = `Todo precio se redondea hacia arriba al múltiplo de ${pesosCortos(multiplo)} `
    + `(ej.: ${pesosCortos(ejemplo)} → ${pesosCortos(Math.ceil(ejemplo / multiplo) * multiplo)}).`;

  return {
    referencia,
    superaEntrada: `Si el precio redondeado pasa ${contra}:`,
    supera, superaFrase,
    dentroEntrada: `Si el precio redondeado no pasa ${contra}:`,
    dentro, dentroFrase,
    redondeo,
  };
}

function mayuscula(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// ── Borrador de la ventana ─────────────────────────────────────────────────────────────────────────

/** Lo que se está escribiendo en la ventana: números como texto (tal cual los teclea la persona). */
export interface BorradorCondiciones {
  tope_general: string;
  comparar_con: CompararTopeCon;
  tope: string;
  meses_minimos: string;
  dias_minimos: string;
  deuda_cero: boolean;
  cuotas_maximas: string;
  observacion_supera: boolean;
  solo_uno_supera: boolean;
  carrito: boolean;
  dentro_cuotas_sin_observacion: string;
  dentro_cuotas_maximas: string;
}

export function borradorDesde(parametros: Partial<ParametrosProductoEspecial> | null | undefined): BorradorCondiciones {
  const p = conAcordadas(parametros);
  return {
    tope_general: conMiles(p.tope_general),
    comparar_con: p.comparar_con === 'GENERAL' ? 'GENERAL' : 'PERSONA',
    tope: conMiles(p.tope),
    meses_minimos: String(p.meses_minimos),
    dias_minimos: String(p.dias_minimos),
    deuda_cero: !!p.deuda_cero,
    cuotas_maximas: String(p.cuotas_maximas),
    observacion_supera: !!p.observacion_supera,
    solo_uno_supera: !!p.solo_uno_supera,
    carrito: !!p.carrito,
    dentro_cuotas_sin_observacion: String(p.dentro_cuotas_sin_observacion),
    dentro_cuotas_maximas: String(p.dentro_cuotas_maximas),
  };
}

/**
 * Las claves que se pueden cambiar. Con un servidor viejo, solo las tres de siempre. Con el nuevo, todas; los días
 * mínimos solo cuentan (y solo se muestran) cuando la antigüedad en meses está en 0.
 */
export function clavesEditables(b: BorradorCondiciones, servidorNuevo: boolean): ClaveCondicion[] {
  if (!servidorNuevo) return [...CLAVES_SERVIDOR_VIEJO];
  const meses = enteroDeTexto(b.meses_minimos);
  return TODAS_LAS_CLAVES.filter(k => k !== 'dias_minimos' || meses === 0);
}

/** Valor ya leído de una clave del borrador (`null` si el número no se entiende). */
export function valorDe(b: BorradorCondiciones, clave: ClaveCondicion): number | boolean | CompararTopeCon | null {
  if (clave === 'comparar_con') return b.comparar_con;
  if (CLAVES_SI_NO.has(clave)) return b[clave as ClaveSiNo];
  const texto = b[clave as ClaveNumero];
  return CLAVES_DINERO.has(clave as ClaveNumero) ? pesosDeTexto(texto) : enteroDeTexto(texto);
}

export interface LecturaBorrador {
  /** Error por campo (solo de las claves editables). */
  errores: Partial<Record<ClaveCondicion, string>>;
  /** Avisos que no impiden guardar. */
  avisos: string[];
  valido: boolean;
}

export function leerBorrador(b: BorradorCondiciones, claves: readonly ClaveCondicion[]): LecturaBorrador {
  const errores: Partial<Record<ClaveCondicion, string>> = {};
  const n = (k: ClaveNumero) => valorDe(b, k) as number | null;
  const entre = (k: ClaveNumero, min: number, max: number, texto: string) => {
    if (!claves.includes(k)) return;
    const v = n(k);
    if (v === null || v < min || v > max) errores[k] = texto;
  };

  entre('tope_general', 1, 100_000_000, 'Escribe el tope general en pesos (mayor que cero).');
  entre('tope', 1, 100_000_000, 'Escribe el tope especial en pesos (mayor que cero).');
  entre('meses_minimos', 0, 120, 'Los meses van de 0 a 120.');
  entre('dias_minimos', 0, 3650, 'Los días van de 0 a 3.650.');
  entre('cuotas_maximas', 2, 24, 'Las cuotas máximas van de 2 a 24.');
  entre('dentro_cuotas_sin_observacion', 1, 24, 'Las cuotas sin observación van de 1 a 24.');
  entre('dentro_cuotas_maximas', 1, 24, 'Las cuotas máximas van de 1 a 24.');

  const sinObs = n('dentro_cuotas_sin_observacion');
  const maxDentro = n('dentro_cuotas_maximas');
  if (claves.includes('dentro_cuotas_maximas') && !errores.dentro_cuotas_maximas && !errores.dentro_cuotas_sin_observacion
      && sinObs !== null && maxDentro !== null && maxDentro < sinObs) {
    errores.dentro_cuotas_maximas = `No puede ser menor que las cuotas sin observación (${sinObs}).`;
  }

  const avisos: string[] = [];
  const tope = n('tope');
  const general = n('tope_general');
  if (claves.includes('tope_general') && tope !== null && general !== null && tope > 0 && general > 0 && tope < general) {
    avisos.push(`El tope especial (${pesosCortos(tope)}) es menor que el tope general (${pesosCortos(general)}): `
      + 'un producto que supere el tope general nunca cabría.');
  }
  return { errores, avisos, valido: Object.keys(errores).length === 0 };
}

/** Solo lo que cambió frente a lo que llegó del servidor (el PUT acepta cualquier subconjunto). */
export function cambiosDelBorrador(
  inicial: BorradorCondiciones, actual: BorradorCondiciones, claves: readonly ClaveCondicion[],
): Partial<ParametrosProductoEspecial> {
  const cambios: Record<string, unknown> = {};
  for (const k of claves) {
    const antes = valorDe(inicial, k);
    const ahora = valorDe(actual, k);
    if (ahora === null) continue; // un número que no se entiende no se envía (lo frena la validación)
    if (antes !== ahora) cambios[k] = ahora;
  }
  return cambios as Partial<ParametrosProductoEspecial>;
}

/** El borrador como parámetros (para la vista previa «Así queda»); lo que no se entienda queda como llegó. */
export function parametrosDelBorrador(
  base: Partial<ParametrosProductoEspecial> | null | undefined, b: BorradorCondiciones,
): Required<ParametrosProductoEspecial> {
  const r = { ...conAcordadas(base) } as Record<string, unknown>;
  for (const k of TODAS_LAS_CLAVES) {
    const v = valorDe(b, k);
    if (v !== null) r[k] = v;
  }
  return r as Required<ParametrosProductoEspecial>;
}
