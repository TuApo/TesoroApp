/**
 * Carga masiva ARL (reunion funcional 2026-11-24, S-3): funciones puras de la pantalla. La plantilla
 * de la ARL aun no llega, asi que el archivo se lee como venga: se elige la fila de encabezados, se
 * adivinan las columnas por su nombre y quien carga las puede cambiar antes de cruzar.
 */

import { cedulasDelTexto } from '../../../hiring/pages/arl-masivo/arl-masivo.util';
import { leerCertificadoArl } from '../../../hiring/pages/recruitment-pipeline/arl.rules';

/** Celda tal como la da SheetJS con `cellDates: true` y `raw: true`. */
export type Celda = string | number | boolean | Date | null | undefined;

/** Columnas que el cruce necesita (documento y fecha) y las que solo se muestran. */
export type CampoArl = 'documento' | 'fechaIngreso' | 'nombre' | 'tipoDocumento';

export type MapeoArl = Record<CampoArl, number | null>;

export const CAMPOS_ARL: readonly { campo: CampoArl; etiqueta: string; obligatorio: boolean }[] = [
  { campo: 'documento', etiqueta: 'Número de documento', obligatorio: true },
  { campo: 'fechaIngreso', etiqueta: 'Fecha de ingreso (ARL)', obligatorio: true },
  { campo: 'nombre', etiqueta: 'Nombre (solo para mostrar)', obligatorio: false },
  { campo: 'tipoDocumento', etiqueta: 'Tipo de documento (solo para mostrar)', obligatorio: false },
];

/** Lo que se busca en el encabezado de cada campo (sin tildes, en minusculas). El primero que casa gana. */
const PISTAS: Record<CampoArl, RegExp[]> = {
  documento: [
    /^(numero|nro|no|num)\.?\s*(de\s*)?(documento|identificacion|id|cedula)/,
    /(documento|identificacion|cedula)(?!.*tipo)/,
    /^(cc|nit|id)$/,
  ],
  fechaIngreso: [
    /fecha\s*(de\s*)?ingreso/,
    /ingreso/,
    /(inicio|fecha)\s*(de\s*)?(cobertura|vigencia|afiliacion|vinculacion)/,
    /(afiliacion|vinculacion|cobertura)/,
  ],
  nombre: [/nombre/, /trabajador|afiliado|empleado/],
  tipoDocumento: [/tipo\s*(de\s*)?(documento|identificacion|id)/, /^tipo$/],
};

/** Sin tildes, minusculas y espacios simples. */
export function normalizarEncabezado(texto: Celda): string {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[_\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * La fila de encabezados: la primera de las 15 primeras con al menos 2 celdas de texto y alguna que
 * parezca documento o fecha; si ninguna, la primera con 2 textos; si no, la 0.
 */
export function filaDeEncabezados(filas: readonly Celda[][]): number {
  const tope = Math.min(filas.length, 15);
  let primeraConTextos = -1;
  for (let i = 0; i < tope; i++) {
    const textos = (filas[i] ?? []).filter((c) => typeof c === 'string' && c.trim().length > 0) as string[];
    if (textos.length < 2) continue;
    if (primeraConTextos < 0) primeraConTextos = i;
    const normal = textos.map(normalizarEncabezado);
    if (normal.some((t) => PISTAS.documento.some((p) => p.test(t)) || PISTAS.fechaIngreso.some((p) => p.test(t)))) {
      return i;
    }
  }
  return primeraConTextos >= 0 ? primeraConTextos : 0;
}

/** Adivina el mapeo por el nombre de cada columna; una columna no se usa para dos campos. */
export function adivinarMapeo(encabezados: readonly Celda[]): MapeoArl {
  const normal = encabezados.map(normalizarEncabezado);
  const usadas = new Set<number>();
  const mapeo: MapeoArl = { documento: null, fechaIngreso: null, nombre: null, tipoDocumento: null };
  // Primero el tipo de documento: asi "Tipo de documento" no se lo queda el campo documento.
  const orden: CampoArl[] = ['tipoDocumento', 'documento', 'fechaIngreso', 'nombre'];
  for (const campo of orden) {
    for (const pista of PISTAS[campo]) {
      const i = normal.findIndex((t, idx) => !usadas.has(idx) && t.length > 0 && pista.test(t));
      if (i >= 0) {
        mapeo[campo] = i;
        usadas.add(i);
        break;
      }
    }
  }
  return mapeo;
}

/**
 * Documento como texto: un numero de Excel sin decimales (1075263514, no "1075263514.0"); el texto,
 * sin espacios a los lados. Puntos y guiones los limpia el servidor.
 */
export function textoDocumento(c: Celda): string {
  if (c === null || c === undefined) return '';
  if (typeof c === 'number') return Number.isFinite(c) ? String(Math.trunc(c)) : '';
  if (c instanceof Date) return '';
  return String(c).trim();
}

const DIA_EXCEL_0 = Date.UTC(1899, 11, 30);

/** Fecha valida (anio 1950..2100) o null. */
function fechaSegura(anio: number, mes: number, dia: number): string | null {
  if (anio < 1950 || anio > 2100 || mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  if (d.getUTCFullYear() !== anio || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null;
  return `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

/**
 * Fecha de la celda en `yyyy-MM-dd`, o null. Acepta: fecha de Excel (Date o serial), `dd/mm/aaaa`,
 * `dd-mm-aaaa`, `dd.mm.aaaa`, `aaaa-mm-dd` y `aaaa/mm/dd`, y `dd/mm/aa` (20aa). En Colombia el dia va
 * primero: `05/04/2026` es 5 de abril.
 */
export function fechaIso(c: Celda): string | null {
  if (c === null || c === undefined || c === '') return null;
  if (c instanceof Date) {
    if (Number.isNaN(c.getTime())) return null;
    // SheetJS arma la fecha a medianoche LOCAL: se leen los campos locales.
    return fechaSegura(c.getFullYear(), c.getMonth() + 1, c.getDate());
  }
  if (typeof c === 'number') {
    if (!Number.isFinite(c) || c < 18000 || c > 80000) return null; // ~1949..2119
    const d = new Date(DIA_EXCEL_0 + Math.floor(c) * 86400000);
    return fechaSegura(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const t = String(c).trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T].*)?$/.exec(t);
  if (m) return fechaSegura(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})(?:\s.*)?$/.exec(t);
  if (m) return fechaSegura(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2})$/.exec(t);
  if (m) return fechaSegura(2000 + +m[3], +m[2], +m[1]);
  if (/^\d{5}$/.test(t)) return fechaIso(Number(t));
  return null;
}

/** `yyyy-MM-dd` -> `dd/mm/aaaa` ('' si no hay). */
export function fechaLegible(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Una fila del archivo ya interpretada con el mapeo. */
export interface FilaArchivoArl {
  /** Fila de Excel (1 = la primera de la hoja), para que se pueda buscar en el archivo. */
  filaExcel: number;
  documento: string;
  fechaIngreso: string | null;
  /** Lo que traia la celda de fecha, para mostrarlo si no se entendio. */
  fechaCruda: string;
  nombre: string;
  tipoDocumento: string;
}

function textoCelda(c: Celda): string {
  if (c === null || c === undefined) return '';
  if (c instanceof Date) return fechaLegible(fechaIso(c)) || '';
  return String(c).trim();
}

/** Las filas de datos (debajo del encabezado) con el mapeo; las filas totalmente vacias no cuentan. */
export function interpretarFilas(filas: readonly Celda[][], encabezado: number, mapeo: MapeoArl): FilaArchivoArl[] {
  const salida: FilaArchivoArl[] = [];
  const tomar = (fila: readonly Celda[], i: number | null): Celda => (i === null ? null : fila[i]);
  for (let r = encabezado + 1; r < filas.length; r++) {
    const fila = filas[r] ?? [];
    if (!fila.some((c) => c !== null && c !== undefined && String(c).trim() !== '')) continue;
    const fecha = tomar(fila, mapeo.fechaIngreso);
    salida.push({
      filaExcel: r + 1,
      documento: textoDocumento(tomar(fila, mapeo.documento)),
      fechaIngreso: fechaIso(fecha),
      fechaCruda: textoCelda(fecha),
      nombre: textoCelda(tomar(fila, mapeo.nombre)),
      tipoDocumento: textoCelda(tomar(fila, mapeo.tipoDocumento)),
    });
  }
  return salida;
}

/** Cuantas filas sirven para cruzar y cuantas no (sin documento o con fecha que no se entiende). */
export function resumenArchivo(filas: readonly FilaArchivoArl[]): { total: number; validas: number; sinDocumento: number; sinFecha: number } {
  let sinDocumento = 0;
  let sinFecha = 0;
  for (const f of filas) {
    if (!f.documento) sinDocumento++;
    else if (!f.fechaIngreso) sinFecha++;
  }
  return { total: filas.length, validas: filas.length - sinDocumento - sinFecha, sinDocumento, sinFecha };
}

/** Partes de `tamano` (el servidor acepta hasta 3000 por envio; se manda de a 2000). */
export function enLotes<T>(lista: readonly T[], tamano: number): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < lista.length; i += tamano) lotes.push(lista.slice(i, i + tamano));
  return lotes;
}

/** Estados del cruce (los del servidor). */
export type EstadoCruceArl =
  | 'COINCIDE'
  | 'DIFERENTE'
  | 'SIN_CONTRATO'
  | 'SIN_FECHA_CONTRATO'
  | 'SIN_FECHA_ARL'
  | 'SIN_DOCUMENTO';

export const ETIQUETA_ESTADO: Record<EstadoCruceArl, string> = {
  COINCIDE: 'Coincide',
  DIFERENTE: 'Fecha distinta',
  SIN_CONTRATO: 'Sin contrato en la plataforma',
  SIN_FECHA_CONTRATO: 'Contrato sin fecha de ingreso',
  SIN_FECHA_ARL: 'Fecha ARL no se entiende',
  SIN_DOCUMENTO: 'Sin documento',
};

/** Lo que hay que revisar (lo que se muestra por defecto). */
export const ESTADOS_A_REVISAR: readonly EstadoCruceArl[] = ['DIFERENTE', 'SIN_CONTRATO', 'SIN_FECHA_CONTRATO'];

/** Tono del chip de cada estado (los de la tabla estandar). */
export function tonoEstado(e: EstadoCruceArl): 'ok' | 'warn' | 'danger' | 'info' | 'neutro' {
  switch (e) {
    case 'COINCIDE': return 'ok';
    case 'DIFERENTE': return 'danger';
    case 'SIN_CONTRATO': return 'warn';
    case 'SIN_FECHA_CONTRATO': return 'warn';
    default: return 'neutro';
  }
}

/** "3 días después" / "12 días antes" / "mismo día": la ARL contra la plataforma. */
export function textoDiferencia(dias: number | null | undefined): string {
  if (dias === null || dias === undefined) return '';
  if (dias === 0) return 'Mismo día';
  const n = Math.abs(dias);
  return `ARL ${n} día${n === 1 ? '' : 's'} ${dias > 0 ? 'después' : 'antes'}`;
}

// ───────── PDF de la ARL (el mismo que lee la Carga masiva de ARL de contratación) ─────────

/** Tope de cédulas que se toman de un PDF (una base de activos, no un certificado). */
export const MAX_CEDULAS_PDF = 60000;

/**
 * Filas de un PDF de la ARL (certificado o consolidado con varias personas: «Número identificación |
 * Nombre | Fecha inicio afiliación | …»). Las cédulas salen con `cedulasDelTexto` y la fecha con
 * `leerCertificadoArl` sobre la fila de cada cédula, las MISMAS funciones de Selección y Contratación ›
 * Carga masiva de ARL: el archivo que ya usan allá sirve aquí igual. La fila va desde la cédula hasta la
 * siguiente cédula del listado (lineal: un consolidado de miles no se recorre una vez por persona).
 */
export function filasDesdeTextoPdf(texto: string | null | undefined): FilaArchivoArl[] {
  const t = String(texto ?? '');
  if (!t.trim()) return [];
  const cedulas = cedulasDelTexto(t, MAX_CEDULAS_PDF);
  // Misma normalización que `filaDeCedula`/`leerCertificadoArl` para que las posiciones casen.
  const plano = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').replace(/[.,]/g, '');
  const posiciones: { cedula: string; numero: string; i: number }[] = [];
  let desde = 0;
  for (const cedula of cedulas) {
    const numero = cedula.replace(/\D/g, '');
    if (numero.length < 5) continue;
    let i = plano.indexOf(numero, desde);
    if (i < 0) i = plano.indexOf(numero);
    if (i < 0) continue;
    posiciones.push({ cedula, numero, i });
    desde = i + numero.length;
  }
  posiciones.sort((a, b) => a.i - b.i);
  return posiciones.map((p, k) => {
    const fin = k + 1 < posiciones.length ? posiciones[k + 1].i : Math.min(plano.length, p.i + 400);
    const fila = plano.slice(p.i, fin);
    const fecha = leerCertificadoArl(fila, p.numero).fechaInicio;
    const cruda = /\b\d{1,2}\/\d{1,2}\/\d{4}\b/.exec(fila);
    // El nombre: lo que va entre la cédula y la primera fecha (solo para mostrar).
    const tramo = fila.slice(p.numero.length, cruda ? cruda.index : Math.min(fila.length, 80));
    const nombre = tramo.replace(/[^A-ZÑ ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    return {
      filaExcel: k + 1,
      documento: p.cedula,
      fechaIngreso: fecha,
      fechaCruda: cruda ? cruda[0] : '',
      nombre,
      // La X la pone contratación a PPT/PT/PEP (el servidor busca con y sin ella).
      tipoDocumento: p.cedula.startsWith('X') ? 'PPT/PEP' : '',
    };
  });
}

/** `true` si el archivo es un PDF (por tipo o por extensión). */
export function esPdf(nombre: string, tipo: string): boolean {
  return /pdf/i.test(tipo || '') || /\.pdf$/i.test(nombre || '');
}

