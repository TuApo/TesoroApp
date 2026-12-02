import { conMiles, leerMonto, pesos } from '../../autorizaciones/utiles/formato';
import { leerCedula } from '../../compartido/utiles/cedula';
import type {
  BloqueoTrabajador, CupoAlCorte, DetalleTrabajador, ExtensionResumen, FiltroBloqueo, Trabajador,
} from '../servicios/trabajadores-api';

/**
 * Textos y reglas pequeñas de la Gestión de trabajadores, en un solo sitio: la lista, la ficha de la
 * persona, el lote y el historial dicen lo mismo con las mismas palabras.
 */

export const MOTIVO_MINIMO = 10;
export const MOTIVO_MAXIMO = 500;
/** Cédulas por lote (lo que acepta el servidor). */
export const MAXIMO_LOTE = 1000;
/** La extensión va en múltiplos de esto. */
export const MULTIPLO_EXTENSION = 10_000;

/** Clases de `tsr-chip` (tesoreria-comun.css). */
export type ColorChip = 'verde' | 'ambar' | 'rojo' | 'azul' | 'gris';

export interface ChipBloqueo {
  texto: string;
  color: ColorChip;
  /** Explicación en una frase, para la ficha y el tooltip. */
  explicacion: string;
}

/** Cómo se nombra en pantalla el bloqueo que vale hoy. */
export function chipBloqueo(b: BloqueoTrabajador | null | undefined): ChipBloqueo {
  switch (b?.origen) {
    case 'ESCRITORIO':
      return {
        texto: 'Bloqueado (escritorio)', color: 'rojo',
        explicacion: 'Está bloqueado porque el programa de escritorio lo tiene bloqueado.',
      };
    case 'WEB':
      return { texto: 'Bloqueado (web)', color: 'rojo', explicacion: 'Está bloqueado porque se bloqueó desde la web.' };
    case 'DESBLOQUEADO_WEB':
      return {
        texto: 'Desbloqueado (web)', color: 'ambar',
        explicacion: 'El escritorio lo tiene bloqueado, pero se desbloqueó desde la web: en la web sí se le puede autorizar.',
      };
    case 'NINGUNO':
      return { texto: 'Sin bloqueo', color: 'gris', explicacion: 'No tiene ningún bloqueo.' };
    default:
      return b?.efectivo
        ? { texto: 'Bloqueado', color: 'rojo', explicacion: 'Está bloqueado.' }
        : { texto: 'Sin bloqueo', color: 'gris', explicacion: 'No tiene ningún bloqueo.' };
  }
}

/** Opciones del filtro «Bloqueo» (vacío = todos). */
export const OPCIONES_BLOQUEO: ReadonlyArray<{ valor: FiltroBloqueo | ''; texto: string }> = [
  { valor: '', texto: 'Todos' },
  { valor: 'EFECTIVO', texto: 'Bloqueados' },
  { valor: 'ESCRITORIO', texto: 'Bloqueados por el escritorio' },
  { valor: 'WEB', texto: 'Bloqueados desde la web' },
  { valor: 'DESBLOQUEADO_WEB', texto: 'Desbloqueados desde la web' },
  { valor: 'DE_NUEVO', texto: 'Bloqueados de nuevo por el escritorio' },
  { valor: 'NINGUNO', texto: 'Sin bloqueo' },
];

/** Qué se hizo, en pasado y en palabras («Bloqueó», «Extendió el cupo»). */
export function textoAccion(accion: string | null | undefined): string {
  switch (accion) {
    case 'BLOQUEAR': return 'Bloqueó';
    case 'DESBLOQUEAR': return 'Desbloqueó';
    case 'EXTENSION_REGISTRAR': return 'Extendió el cupo';
    case 'EXTENSION_ANULAR': return 'Anuló la extensión';
    case 'EXTENSION_USAR': return 'Se usó la extensión';
    case 'EXTENSION_VENCER': return 'La extensión venció sin usarse';
    default: return accion ? accion.replace(/_/g, ' ').toLowerCase() : '—';
  }
}

export function colorAccion(accion: string | null | undefined): ColorChip {
  switch (accion) {
    case 'BLOQUEAR': return 'rojo';
    case 'DESBLOQUEAR': return 'verde';
    case 'EXTENSION_REGISTRAR': return 'azul';
    case 'EXTENSION_USAR':
    case 'EXTENSION_VENCER': return 'gris';
    default: return 'ambar';
  }
}

/** Cupo de la lista: el valor, o «—» si el corte no trae ese concepto. */
export function textoCupo(c: CupoAlCorte | null | undefined): string {
  if (!c) return '—';
  return pesos(c.cupo ?? 0);
}

/** «+ $ 50.000 ext.» si hay extensión vigente. */
export function textoExtension(e: ExtensionResumen | null | undefined): string {
  return e && Number(e.monto) > 0 ? `+ ${pesos(e.monto)} ext.` : '';
}

/** Solo si una respuesta llega sin el bloqueo (no debería): se pinta «Sin bloqueo» hasta recargar. */
const SIN_DATO_DE_BLOQUEO: BloqueoTrabajador = {
  efectivo: false, origen: 'NINGUNO', escritorio: null, web: null, nota: null, version: 0,
};

/** La fila de la lista que corresponde a una respuesta (la fila misma o el detalle de la persona). */
export function filaDesde(p: Trabajador | DetalleTrabajador, anterior?: Trabajador | null): Trabajador {
  const ext = p.extension_vigente;
  return {
    numero_documento: p.numero_documento,
    nombre: p.nombre ?? anterior?.nombre ?? null,
    temporal: p.temporal ?? anterior?.temporal ?? null,
    finca: p.finca ?? anterior?.finca ?? null,
    activo: p.activo ?? anterior?.activo ?? false,
    deuda_total: p.deuda_total ?? anterior?.deuda_total ?? 0,
    bloqueo: p.bloqueo ?? anterior?.bloqueo ?? SIN_DATO_DE_BLOQUEO,
    cupo: p.cupo !== undefined ? p.cupo : anterior?.cupo ?? null,
    extension_vigente: ext ? { id: ext.id, monto: ext.monto, vence_en: ext.vence_en, ordenado_por: ext.ordenado_por } : null,
  };
}

/** Por qué el motivo todavía no sirve, o `null`. */
export function problemaDeMotivo(motivo: string | null | undefined): string | null {
  const n = String(motivo ?? '').trim().length;
  if (n < MOTIVO_MINIMO) return `Escribe el motivo (mínimo ${MOTIVO_MINIMO} letras; llevas ${n}).`;
  if (n > MOTIVO_MAXIMO) return `El motivo admite hasta ${MOTIVO_MAXIMO} letras.`;
  return null;
}

export interface LecturaMontoExtension {
  monto: number | null;
  problema: string | null;
}

/**
 * Monto de la extensión tal como se escribió: pesos enteros, múltiplo de 10.000, mayor que cero y
 * hasta el máximo. Se valida aquí para avisar pronto, pero quien decide es el servidor.
 */
export function leerMontoExtension(texto: string, maximo: number | null | undefined): LecturaMontoExtension {
  const l = leerMonto(texto);
  if (l.error) return { monto: null, problema: l.error };
  if (l.entero === null) return { monto: null, problema: 'Escribe el valor de la extensión.' };
  if (l.conCentavos) return { monto: null, problema: 'El valor va sin centavos.' };
  if (l.entero <= 0) return { monto: null, problema: 'El valor debe ser mayor que cero.' };
  if (l.entero % MULTIPLO_EXTENSION !== 0) {
    return { monto: null, problema: `El valor va en múltiplos de ${pesos(MULTIPLO_EXTENSION)} (por ejemplo ${pesos(50_000)}).` };
  }
  if (maximo && maximo > 0 && l.entero > maximo) {
    return { monto: null, problema: `El máximo permitido es ${pesos(maximo)}.` };
  }
  return { monto: l.entero, problema: null };
}

export interface ListaCedulas {
  /** Cédulas que se envían, sin repetir y en el orden en que se pegaron. */
  cedulas: string[];
  repetidas: number;
  /** Lo que no se entiende como cédula (no se envía). */
  invalidas: string[];
}

/** Títulos de columna que se cuelan al copiar desde Excel: se ignoran sin avisar. */
const TITULOS = new Set(['CEDULA', 'CÉDULA', 'CEDULAS', 'CÉDULAS', 'DOCUMENTO', 'NUMERO_DOCUMENTO', 'DOCUMENTOS', 'CC', 'C.C.']);

/**
 * Cédulas pegadas desde Excel: una por renglón o separadas por coma, punto y coma, espacio o tabulador.
 * Solo valen cifras o una X seguida de cifras (3 a 15), como en el resto de tesorería.
 */
export function leerListaCedulas(texto: string | null | undefined): ListaCedulas {
  const vistas = new Set<string>();
  const cedulas: string[] = [];
  const invalidas: string[] = [];
  let repetidas = 0;
  for (const trozo of String(texto ?? '').split(/[\s,;]+/)) {
    const t = trozo.trim();
    if (!t || TITULOS.has(t.toUpperCase())) continue;
    const { cedula } = leerCedula(t);
    if (!cedula || !/^X?\d{3,15}$/.test(cedula)) {
      invalidas.push(t);
      continue;
    }
    if (vistas.has(cedula)) { repetidas++; continue; }
    vistas.add(cedula);
    cedulas.push(cedula);
  }
  return { cedulas, repetidas, invalidas };
}

/** Cómo se dice cada resultado de un lote, antes (revisión) y después (aplicado). */
export function textoResultadoLote(codigo: string, simulado: boolean): string {
  switch (codigo) {
    case 'CAMBIA': return simulado ? 'Van a cambiar' : 'Cambiaron';
    case 'SIN_CAMBIO': return 'Ya estaban así (no cambian)';
    case 'NO_EXISTE': return 'No están en tesorería';
    case 'YA_APLICADA': return 'Ya se había hecho antes';
    case 'CAMBIO_CONCURRENTE': return 'Otra persona las cambió en ese momento (no se tocaron)';
    default: return codigo.replace(/_/g, ' ').toLowerCase();
  }
}

/** `1` → «1 persona», `3` → «3 personas». */
export function personas(n: number | null | undefined): string {
  const v = Number(n) || 0;
  return v === 1 ? '1 persona' : `${conMiles(v) || '0'} personas`;
}
