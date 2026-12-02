import { conMiles } from '../../../autorizaciones/utiles/formato';
import { PLANTILLA_RETIRADOS } from '../../../compartido/plantillas/catalogo';
import { ColumnaPlantilla, FilaPlantilla, normalizarTitulo } from '../../../compartido/plantillas/definicion';
import { FILAS_PARA_BUSCAR_TITULOS, textoDeCelda } from '../../../compartido/plantillas/nucleo';
import { leerCedula } from '../../../compartido/utiles/cedula';
import type { FilaRetiro } from '../../servicios/retiros-api';

/**
 * Lectura de la plantilla de retirados (CEDULA, FECHA_RETIRO, OBSERVACION), de un Excel o de la tabla
 * de la página, hasta lo que viaja a `POST /v2/activos/retiros/simular`. Sin Angular, para probarla sola.
 *
 * Reglas (las mismas para el Excel y para la tabla):
 *  - La cédula se lee ESTRICTA (`leerCedula`): la que no se entiende NO viaja; se muestra con su motivo.
 *  - Una fecha de Excel (número de serie o `Date`) pasa a `AAAA-MM-DD`; un texto (`15/11/2026`) viaja
 *    tal cual. Si la fecha es válida, futura o anterior a un reingreso lo decide el servidor.
 *  - La observación es opcional y viaja recortada.
 */

/** Máximo de filas por carga: el mismo del servidor (400 `DEMASIADAS_FILAS`). */
export const MAXIMO_FILAS_RETIROS = PLANTILLA_RETIRADOS.maxFilas;

/** Una fila que no viaja porque la cédula no se entiende (o falta). */
export interface FilaNoEnviada {
  fila: number;
  /** Lo que traía la celda de la cédula. */
  original: string;
  problema: string;
}

export interface LecturaRetiros {
  /** Lo que viaja al servidor, en el orden del archivo. */
  filas: FilaRetiro[];
  /** Lo que no viaja (cédula ilegible o vacía). */
  noEnviadas: FilaNoEnviada[];
  /** Por qué no se puede usar el archivo, o `null`. */
  problema: string | null;
  /** Títulos de la hoja que no son de la plantilla (se ignoran, y se dice). */
  ignorados: string[];
}

// ── Fechas ────────────────────────────────────────────────────────────────────────────────────────

const DIA_MS = 86_400_000;
/** Día 0 del sistema de fechas de 1900 de Excel, contando su 29/02/1900 que no existió. */
const EPOCA_1900 = Date.UTC(1899, 11, 30);
/** Día 0 del sistema de 1904 (libros antiguos de Mac). */
const EPOCA_1904 = Date.UTC(1904, 0, 1);

function dosCifras(n: number): string {
  return String(n).padStart(2, '0');
}

function aDia(anio: number, mes: number, dia: number): string {
  return `${String(anio).padStart(4, '0')}-${dosCifras(mes)}-${dosCifras(dia)}`;
}

/**
 * Número de serie de Excel → `AAAA-MM-DD`, o `null` si no es una fecha razonable (fuera de 1900–9999,
 * negativo, o el 29/02/1900 que Excel inventó). La parte de la hora se descarta.
 */
export function diaDeSerie(serie: number, fecha1904 = false): string | null {
  if (!Number.isFinite(serie) || serie < 1) return null;
  const dias = Math.floor(serie);
  let instante: number;
  if (fecha1904) instante = EPOCA_1904 + dias * DIA_MS;
  else if (dias === 60) return null; // 29/02/1900: no existió.
  else if (dias < 60) instante = EPOCA_1900 + (dias + 1) * DIA_MS; // antes del día inventado no hay corrimiento
  else instante = EPOCA_1900 + dias * DIA_MS;
  const fecha = new Date(instante);
  if (Number.isNaN(fecha.getTime())) return null;
  const anio = fecha.getUTCFullYear();
  if (anio < 1900 || anio > 9999) return null;
  return aDia(anio, fecha.getUTCMonth() + 1, fecha.getUTCDate());
}

/**
 * Un `Date` → `AAAA-MM-DD`. Las librerías de Excel lo arman a medianoche UTC o a medianoche local:
 * si está justo en la medianoche UTC se toma el día UTC; si no, el día local. Así ninguno de los dos
 * casos corre la fecha un día (en Bogotá la medianoche UTC es las 7 p. m. del día anterior).
 */
export function diaDeFecha(fecha: Date): string | null {
  if (Number.isNaN(fecha.getTime())) return null;
  const enUtc = fecha.getUTCHours() === 0 && fecha.getUTCMinutes() === 0 && fecha.getUTCSeconds() === 0;
  return enUtc
    ? aDia(fecha.getUTCFullYear(), fecha.getUTCMonth() + 1, fecha.getUTCDate())
    : aDia(fecha.getFullYear(), fecha.getMonth() + 1, fecha.getDate());
}

/**
 * El valor de la celda FECHA_RETIRO tal como debe viajar:
 *  - número (fecha de Excel) → `AAAA-MM-DD`; un número que no es fecha razonable viaja como texto y el
 *    servidor lo rechaza con su motivo (`FECHA_INVALIDA`);
 *  - `Date` → `AAAA-MM-DD`;
 *  - texto → tal cual, recortado (`15/11/2026`).
 */
export function fechaDeCelda(valor: unknown, fecha1904 = false): string {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'number') return diaDeSerie(valor, fecha1904) ?? textoDeCelda(valor);
  if (valor instanceof Date) return diaDeFecha(valor) ?? '';
  return String(valor).trim();
}

// ── Títulos ───────────────────────────────────────────────────────────────────────────────────────

function columna(clave: string): ColumnaPlantilla {
  return PLANTILLA_RETIRADOS.columnas.find(c => c.clave === clave)!;
}

const CEDULA = columna('cedula');
const FECHA = columna('fecha_retiro');
const OBSERVACION = columna('observacion');

function nombres(c: ColumnaPlantilla): string[] {
  return [c.titulo, c.etiqueta ?? '', ...(c.sinonimos ?? [])].map(normalizarTitulo).filter(Boolean);
}

interface Posicion {
  indice: number;
  /** Varias columnas podrían ser esta: no se adivina. */
  ambigua: string[] | null;
}

/** Dónde está una columna en la fila de títulos: el título exacto primero, si no un sinónimo, y nunca dos. */
function posicion(c: ColumnaPlantilla, titulos: string[], originales: readonly unknown[]): Posicion {
  const exactas = titulos.map((t, i) => (t === normalizarTitulo(c.titulo) ? i : -1)).filter(i => i >= 0);
  const candidatas = exactas.length ? exactas : titulos.map((t, i) => (t && nombres(c).includes(t) ? i : -1)).filter(i => i >= 0);
  if (candidatas.length > 1) return { indice: -1, ambigua: candidatas.map(i => String(originales[i] ?? '').trim()) };
  return { indice: candidatas[0] ?? -1, ambigua: null };
}

// ── Lectura ───────────────────────────────────────────────────────────────────────────────────────

interface Registro {
  fila: number;
  cedula: unknown;
  fecha: unknown;
  observacion: unknown;
}

function vacio(valor: unknown): boolean {
  return textoDeCelda(valor) === '';
}

/** Lo común a la hoja y a la tabla: cédula estricta, fecha convertida y el tope de filas. */
function armar(registros: Registro[], fecha1904: boolean, ignorados: string[], vaciaEsProblema: boolean): LecturaRetiros {
  const conDatos = registros.filter(r => !(vacio(r.cedula) && vacio(r.fecha) && vacio(r.observacion)));
  if (!conDatos.length) {
    return { filas: [], noEnviadas: [], ignorados, problema: vaciaEsProblema ? 'La hoja no trae ninguna fila con datos debajo de los títulos.' : null };
  }
  if (conDatos.length > MAXIMO_FILAS_RETIROS) {
    return {
      filas: [], noEnviadas: [], ignorados,
      problema: `Hay ${conMiles(conDatos.length)} filas con datos y el máximo por carga es `
        + `${conMiles(MAXIMO_FILAS_RETIROS)}. Divide la lista en varias cargas.`,
    };
  }
  const filas: FilaRetiro[] = [];
  const noEnviadas: FilaNoEnviada[] = [];
  for (const r of conDatos) {
    const original = textoDeCelda(r.cedula);
    const leida = leerCedula(r.cedula);
    if (!leida.cedula) {
      noEnviadas.push({
        fila: r.fila, original,
        problema: leida.problema ?? 'Falta la cédula: la fila no se envía.',
      });
      continue;
    }
    const observacion = textoDeCelda(r.observacion);
    filas.push({
      fila: r.fila,
      cedula: leida.cedula,
      fecha_retiro: fechaDeCelda(r.fecha, fecha1904),
      observacion: observacion || null,
    });
  }
  return { filas, noEnviadas, ignorados, problema: null };
}

/**
 * Una hoja de Excel leída como matriz de valores CRUDOS (números, textos, fechas: sin pasar a texto,
 * para no perder las fechas de Excel). `primeraFila` es el número de Excel de la primera fila de la
 * matriz (1 si la hoja empieza en A1).
 */
export function retirosDeMatriz(
  matriz: readonly (readonly unknown[])[] | null | undefined,
  opciones: { primeraFila?: number; fecha1904?: boolean } = {},
): LecturaRetiros {
  const primeraFila = opciones.primeraFila ?? 1;
  if (!matriz || !matriz.length) return { filas: [], noEnviadas: [], ignorados: [], problema: 'El archivo está vacío.' };

  const tope = Math.min(FILAS_PARA_BUSCAR_TITULOS, matriz.length);
  for (let i = 0; i < tope; i++) {
    const originales = matriz[i] ?? [];
    const titulos = originales.map(normalizarTitulo);
    const cedula = posicion(CEDULA, titulos, originales);
    const fecha = posicion(FECHA, titulos, originales);
    const ambigua = cedula.ambigua ? { col: CEDULA, cuales: cedula.ambigua } : fecha.ambigua ? { col: FECHA, cuales: fecha.ambigua } : null;
    if (ambigua) {
      return {
        filas: [], noEnviadas: [], ignorados: [],
        problema: `El archivo tiene varias columnas que podrían ser ${ambigua.col.titulo} (${ambigua.cuales.map(t => `«${t}»`).join(', ')}). `
          + `Deja solo una.`,
      };
    }
    if (cedula.indice < 0 || fecha.indice < 0) continue;
    const observacion = posicion(OBSERVACION, titulos, originales);
    const usados = new Set([cedula.indice, fecha.indice, observacion.indice]);
    const ignorados = originales
      .map((t, k) => (!usados.has(k) && String(t ?? '').trim() ? String(t).trim() : ''))
      .filter(Boolean);
    const registros: Registro[] = [];
    for (let k = i + 1; k < matriz.length; k++) {
      const valores = matriz[k] ?? [];
      registros.push({
        fila: primeraFila + k,
        cedula: valores[cedula.indice],
        fecha: valores[fecha.indice],
        observacion: observacion.indice >= 0 && !observacion.ambigua ? valores[observacion.indice] : '',
      });
    }
    return armar(registros, !!opciones.fecha1904, ignorados, true);
  }
  return {
    filas: [], noEnviadas: [], ignorados: [],
    problema: 'No se encontraron las columnas CEDULA y FECHA_RETIRO en las primeras filas del archivo. '
      + 'Descarga la plantilla y copia ahí los datos.',
  };
}

/**
 * Las filas de la tabla de la página (textos). El número de fila es su posición en la tabla. Una tabla
 * vacía no es un problema: simplemente no hay nada que revisar todavía.
 */
export function retirosDeTabla(filas: readonly FilaPlantilla[]): LecturaRetiros {
  return armar(
    filas.map((f, i) => ({ fila: i + 1, cedula: f['cedula'] ?? '', fecha: f['fecha_retiro'] ?? '', observacion: f['observacion'] ?? '' })),
    false, [], false);
}
