import {
  ColumnaPlantilla, DefinicionPlantilla, FilaPlantilla, Hallazgo, claveUnica, normalizarTitulo, validarValor,
} from './definicion';

/**
 * Lógica pura de la captura de plantillas: filas, pegado desde Excel, lectura de una hoja y
 * validación de todo el lote. Sin Angular, para poder probarla sola y usarla igual en la tabla
 * de la página y al leer un archivo.
 */

// ── Filas ─────────────────────────────────────────────────────────────────────────────────────────

export function filaVacia(def: DefinicionPlantilla): FilaPlantilla {
  const fila: Record<string, string> = {};
  for (const c of def.columnas) fila[c.clave] = '';
  return fila;
}

export function filasVacias(def: DefinicionPlantilla, cuantas: number): FilaPlantilla[] {
  return Array.from({ length: Math.max(0, cuantas) }, () => filaVacia(def));
}

export function estaVacia(def: DefinicionPlantilla, fila: FilaPlantilla): boolean {
  return def.columnas.every(c => !String(fila[c.clave] ?? '').trim());
}

/** Una fila con los valores de una lista ordenada como las columnas; lo que falta queda vacío. */
export function filaDesdeValores(def: DefinicionPlantilla, valores: readonly string[]): FilaPlantilla {
  const fila: Record<string, string> = {};
  def.columnas.forEach((c, j) => { fila[c.clave] = String(valores[j] ?? '').trim(); });
  return fila;
}

// ── Títulos ───────────────────────────────────────────────────────────────────────────────────────

/** Todos los nombres con que se reconoce una columna (título, etiqueta y sinónimos), normalizados. */
function nombresDe(c: ColumnaPlantilla): string[] {
  return [c.titulo, c.etiqueta ?? '', ...(c.sinonimos ?? [])].map(normalizarTitulo).filter(Boolean);
}

export interface Encabezados {
  /** Para cada columna de la definición, en qué posición del bloque está (o -1 si no vino). */
  posiciones: number[];
  /** Títulos del bloque que no corresponden a ninguna columna (se ignoran, y se dice). */
  ignorados: string[];
  /** Columnas OBLIGATORIAS que no vinieron. */
  faltantes: string[];
}

/**
 * Si `fila` es una fila de títulos de esta plantilla, dónde está cada columna. Se considera fila de
 * títulos si reconoce al menos una columna y la mitad de sus celdas con texto son títulos conocidos
 * (así una fila de datos con una cédula no se toma por títulos).
 */
export function reconocerEncabezados(def: DefinicionPlantilla, fila: readonly unknown[]): Encabezados | null {
  const textos = fila.map(normalizarTitulo);
  const conTexto = textos.filter(Boolean).length;
  if (!conTexto) return null;
  const posiciones = def.columnas.map(() => -1);
  const usados = new Set<number>();
  // Primero los títulos exactos, después sinónimos: «CEDULA JEFE» no le gana a «CEDULA».
  def.columnas.forEach((c, j) => {
    const i = textos.findIndex((t, k) => !usados.has(k) && t === normalizarTitulo(c.titulo));
    if (i >= 0) { posiciones[j] = i; usados.add(i); }
  });
  def.columnas.forEach((c, j) => {
    if (posiciones[j] >= 0) return;
    const nombres = nombresDe(c);
    const i = textos.findIndex((t, k) => !usados.has(k) && nombres.includes(t));
    if (i >= 0) { posiciones[j] = i; usados.add(i); }
  });
  const reconocidas = posiciones.filter(p => p >= 0).length;
  if (!reconocidas || reconocidas * 2 < conTexto) return null;
  return {
    posiciones,
    ignorados: textos.map((t, k) => (t && !usados.has(k) ? String(fila[k] ?? '').trim() : '')).filter(Boolean),
    faltantes: def.columnas.filter((c, j) => c.obligatoria && posiciones[j] < 0).map(c => c.titulo),
  };
}

// ── Texto pegado ──────────────────────────────────────────────────────────────────────────────────

/**
 * Lo copiado de Excel (celdas separadas por tabulador, filas por salto de línea) como matriz de
 * textos, sin filas vacías. Si no hay tabuladores se acepta `;`. Las comillas que pone Excel a una
 * celda con saltos de línea se quitan.
 */
export function leerPegado(texto: string): string[][] {
  const lineas = String(texto ?? '').replace(/\r\n?/g, '\n').split('\n');
  while (lineas.length && !lineas[lineas.length - 1].trim()) lineas.pop();
  const separador = lineas.some(l => l.includes('\t')) ? '\t' : lineas.some(l => l.includes(';')) ? ';' : '\t';
  return lineas
    .map(l => l.split(separador).map(c => c.replace(/^"(.*)"$/s, '$1').trim()))
    .filter(fila => fila.some(c => c !== ''));
}

/** Un bloque listo para volcar: filas ordenadas como las columnas de la definición. */
export interface BloqueOrdenado {
  filas: string[][];
  /** El bloque traía su fila de títulos (se reordenó por títulos y no importa dónde se pegue). */
  conTitulos: boolean;
  ignorados: string[];
  faltantes: string[];
}

/** Si el bloque trae títulos en su primera fila, lo reordena por títulos; si no, lo deja como viene. */
export function ordenarBloque(def: DefinicionPlantilla, celdas: string[][]): BloqueOrdenado {
  const titulos = celdas.length ? reconocerEncabezados(def, celdas[0]) : null;
  if (!titulos) return { filas: celdas, conTitulos: false, ignorados: [], faltantes: [] };
  return {
    filas: celdas.slice(1).map(fila => titulos.posiciones.map(p => (p >= 0 ? String(fila[p] ?? '').trim() : ''))),
    conTitulos: true,
    ignorados: titulos.ignorados,
    faltantes: titulos.faltantes,
  };
}

/**
 * Cómo quedó la tabla tras pegar:
 *  - `reemplazo`: se pegó desde la primera fila y la tabla es ahora SOLO lo pegado;
 *  - `filas`: se pegó desde otra fila y cada fila que toca se reescribió ENTERA;
 *  - `rechazado`: un bloque sin títulos que empezaba fuera de la primera columna (no cambió nada).
 */
export type ModoPegado = 'reemplazo' | 'filas' | 'rechazado';

export interface ResultadoPegado {
  filas: FilaPlantilla[];
  modo: ModoPegado;
  pegadas: number;
  /** Filas del bloque que no cupieron (máximo de la plantilla). */
  descartadas: number;
}

/**
 * Vuelca un bloque sobre la tabla. La regla, aprobada por el probador en el lote E2, es que NUNCA
 * queden en una fila datos de otra persona:
 *  - Desde la PRIMERA fila: reemplaza la tabla entera (lo de antes desaparece, también las filas que
 *    el bloque no alcanza).
 *  - Desde otra fila: cada fila que toca se reescribe ENTERA (lo que no trae el bloque queda vacío);
 *    las filas que no toca no cambian.
 *  - Un bloque SIN títulos solo se acepta desde la primera columna: empezar en otra pondría valores
 *    nuevos junto a la persona que ya estaba. Con títulos, las columnas se saben y da igual dónde se pegue.
 */
export function pegarEn(
  def: DefinicionPlantilla, filas: readonly FilaPlantilla[], desdeFila: number, desdeColumna: number, bloque: BloqueOrdenado,
  minimoVisible = 0,
): ResultadoPegado {
  if (!bloque.conTitulos && desdeColumna !== 0) {
    return { filas: [...filas], modo: 'rechazado', pegadas: 0, descartadas: 0 };
  }
  const reemplazo = desdeFila <= 0;
  const inicio = reemplazo ? 0 : desdeFila;
  const salida: FilaPlantilla[] = reemplazo ? [] : [...filas];
  let descartadas = 0;
  let pegadas = 0;
  bloque.filas.forEach((valores, i) => {
    const destino = inicio + i;
    if (destino >= def.maxFilas) { descartadas++; return; }
    while (salida.length <= destino) salida.push(filaVacia(def));
    salida[destino] = filaDesdeValores(def, valores);
    pegadas++;
  });
  while (salida.length < Math.min(minimoVisible, def.maxFilas)) salida.push(filaVacia(def));
  return { filas: salida, modo: reemplazo ? 'reemplazo' : 'filas', pegadas, descartadas };
}

// ── Una hoja de Excel ya leída ────────────────────────────────────────────────────────────────────

export interface HojaLeida {
  filas: FilaPlantilla[];
  /** Número de fila de Excel de cada fila leída (para los mensajes). */
  numeros: number[];
  /** Fila de Excel donde estaban los títulos (1 = primera). */
  filaTitulos: number;
  ignorados: string[];
  faltantes: string[];
  descartadas: number;
}

/** Filas en que se buscan los títulos (igual que el servidor de saldos: las primeras 15). */
export const FILAS_PARA_BUSCAR_TITULOS = 15;

/**
 * Las filas de una hoja (matriz de textos) según los títulos que traiga. Sin títulos reconocibles
 * no se adivina el orden de las columnas: devuelve `null` y quien llama lo explica.
 */
export function leerMatriz(def: DefinicionPlantilla, matriz: readonly (readonly unknown[])[]): HojaLeida | null {
  const tope = Math.min(FILAS_PARA_BUSCAR_TITULOS, matriz.length);
  for (let i = 0; i < tope; i++) {
    const titulos = reconocerEncabezados(def, matriz[i]);
    if (!titulos) continue;
    const filas: FilaPlantilla[] = [];
    const numeros: number[] = [];
    let descartadas = 0;
    for (let k = i + 1; k < matriz.length; k++) {
      const valores = titulos.posiciones.map(p => (p >= 0 ? textoDeCelda(matriz[k][p]) : ''));
      const fila = filaDesdeValores(def, valores);
      if (estaVacia(def, fila)) continue;
      if (filas.length >= def.maxFilas) { descartadas++; continue; }
      filas.push(fila);
      numeros.push(k + 1);
    }
    return { filas, numeros, filaTitulos: i + 1, ignorados: titulos.ignorados, faltantes: titulos.faltantes, descartadas };
  }
  return null;
}

/**
 * Texto de una celda leída por la librería de hojas de cálculo, sin interpretar nada dudoso:
 *  - número entero → sus cifras (`1099999001`, nunca `1.099999001E9`);
 *  - número con decimales → con coma decimal (`1234,5`), que es como lo lee el servidor;
 *  - fecha → `dd/mm/aaaa`;
 *  - lo demás, el texto tal cual.
 */
export function textoDeCelda(valor: unknown): string {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) return '';
    if (Number.isInteger(valor)) return BigInt(valor).toString();
    return String(valor).replace('.', ',');
  }
  if (valor instanceof Date) {
    if (Number.isNaN(valor.getTime())) return '';
    const d = String(valor.getUTCDate()).padStart(2, '0');
    const m = String(valor.getUTCMonth() + 1).padStart(2, '0');
    return `${d}/${m}/${valor.getUTCFullYear()}`;
  }
  if (typeof valor === 'boolean') return valor ? 'SI' : 'NO';
  return String(valor).trim();
}

// ── Validación del lote ───────────────────────────────────────────────────────────────────────────

export type NivelFila = 'vacia' | 'ok' | 'aviso' | 'error';

export interface RevisionFila {
  /** Hallazgo de cada columna, en el orden de la definición (`null` = bien). */
  celdas: ReadonlyArray<Hallazgo | null>;
  /** Hallazgo de la fila entera (p. ej. repetida). */
  fila: Hallazgo | null;
  nivel: NivelFila;
  /** Si es una copia EXACTA de otra fila, el índice de esa (va una sola vez); si no, -1. */
  copiaDe: number;
}

export interface AnalisisPlantilla {
  /** Una revisión por fila, en el mismo orden que las filas. */
  filas: ReadonlyArray<RevisionFila>;
  conDatos: number;
  /** Filas con datos y sin errores (las avisadas cuentan como listas). */
  listas: number;
  conError: number;
  conAviso: number;
  repetidas: number;
  /** Índice de la primera fila con error, o -1. */
  primerError: number;
}

/** «Cédula» o «Cédula y concepto»: cómo se llama la clave que no puede repetirse. */
function nombreClave(def: DefinicionPlantilla): string {
  const nombres = [def.unica ?? '', ...(def.unicaJunto ?? [])]
    .map(k => def.columnas.find(c => c.clave === k))
    .filter((c): c is ColumnaPlantilla => !!c)
    .map(c => c.etiqueta ?? c.titulo);
  return nombres.length > 1 ? `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1].toLowerCase()}` : nombres[0] ?? 'Fila';
}

const FILA_VACIA: RevisionFila = { celdas: [], fila: null, nivel: 'vacia', copiaDe: -1 };

/**
 * Caché de la revisión de cada fila: las filas son inmutables, así que una fila que no cambió no se
 * vuelve a validar. Con miles de filas, teclear en una sola casilla revisa solo esa fila.
 */
export type CacheRevision = WeakMap<FilaPlantilla, ReadonlyArray<Hallazgo | null>>;

export function crearCache(): CacheRevision {
  return new WeakMap();
}

/** Revisa todas las filas: cada celda según su columna y, si la plantilla tiene `unica`, las repetidas. */
export function analizar(
  def: DefinicionPlantilla, filas: readonly FilaPlantilla[], cache: CacheRevision = crearCache(),
): AnalisisPlantilla {
  const columnaUnica = def.unica ? def.columnas.find(c => c.clave === def.unica) ?? null : null;
  const grupos = new Map<string, number[]>();
  const celdasPorFila: Array<ReadonlyArray<Hallazgo | null> | null> = filas.map((fila, i) => {
    if (estaVacia(def, fila)) return null;
    let celdas = cache.get(fila);
    if (!celdas) {
      celdas = def.columnas.map(c => validarValor(c, fila[c.clave] ?? '', fila));
      cache.set(fila, celdas);
    }
    if (columnaUnica) {
      const principal = claveUnica(columnaUnica, fila[columnaUnica.clave] ?? '');
      const clave = principal
        ? [principal, ...(def.unicaJunto ?? []).map(k => normalizarTitulo(fila[k] ?? ''))].join('|')
        : '';
      if (clave) {
        const grupo = grupos.get(clave);
        if (grupo) grupo.push(i); else grupos.set(clave, [i]);
      }
    }
    return celdas;
  });

  const deFila = new Map<number, Hallazgo>();
  const copias = new Map<number, number>();
  for (const indices of grupos.values()) {
    if (indices.length < 2) continue;
    const primera = filas[indices[0]];
    const iguales = indices.every(i => def.columnas.every(c => (filas[i][c.clave] ?? '').trim() === (primera[c.clave] ?? '').trim()));
    const numeros = indices.map(i => i + 1).join(', ');
    indices.forEach((i, k) => {
      if (iguales && k === 0) return;
      if (iguales) copias.set(i, indices[0]);
      deFila.set(i, iguales
        ? { nivel: 'aviso', mensaje: `Repetida: es igual a la fila ${indices[0] + 1} y va una sola vez.` }
        : { nivel: 'error', mensaje: `${nombreClave(def)} repetida con datos distintos (filas ${numeros}): deja una sola.` });
    });
  }

  let conDatos = 0, listas = 0, conError = 0, conAviso = 0, primerError = -1;
  const revision: RevisionFila[] = celdasPorFila.map((celdas, i) => {
    if (!celdas) return FILA_VACIA;
    conDatos++;
    const fila = deFila.get(i) ?? null;
    const hayError = celdas.some(h => h?.nivel === 'error') || fila?.nivel === 'error';
    const hayAviso = celdas.some(h => h?.nivel === 'aviso') || fila?.nivel === 'aviso';
    if (hayError) {
      conError++;
      if (primerError < 0) primerError = i;
    } else {
      listas++;
      if (hayAviso) conAviso++;
    }
    return { celdas, fila, nivel: hayError ? 'error' : hayAviso ? 'aviso' : 'ok', copiaDe: copias.get(i) ?? -1 };
  });

  return { filas: revision, conDatos, listas, conError, conAviso, repetidas: deFila.size, primerError };
}

/** Las filas con datos y sin errores, con su número en la tabla (1 = primera), para armar lo que se envía. */
export function filasListas(
  def: DefinicionPlantilla, filas: readonly FilaPlantilla[], analisis: AnalisisPlantilla,
): Array<{ numero: number; fila: FilaPlantilla }> {
  const salida: Array<{ numero: number; fila: FilaPlantilla }> = [];
  filas.forEach((fila, i) => {
    const r = analisis.filas[i];
    if (!r || r.nivel === 'vacia' || r.nivel === 'error') return;
    // Una repetida idéntica va una sola vez: la primera.
    if (r.copiaDe >= 0) return;
    salida.push({ numero: i + 1, fila });
  });
  return salida;
}

/** Todas las filas con datos (con o sin errores), como matriz con su fila de títulos: lo que se escribe en el Excel. */
export function aMatriz(def: DefinicionPlantilla, filas: readonly FilaPlantilla[]): string[][] {
  return [
    def.columnas.map(c => c.titulo),
    ...filas.filter(f => !estaVacia(def, f)).map(f => def.columnas.map(c => f[c.clave] ?? '')),
  ];
}
