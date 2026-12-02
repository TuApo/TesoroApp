import { ErrorApi } from '../../../autorizaciones/utiles/errores';
import { fechaCorta } from '../../../autorizaciones/utiles/formato';

/**
 * Lógica del verificador de deuda por lista de cédulas (R4-T2; contrato r4-motor §2). Sin Angular: tipos del
 * contrato, lectura tolerante de cada fila, suma del resumen por lotes, filtros y el Excel que se arma en el
 * navegador cuando el servidor todavía no lo genera.
 */

export type EstadoDesprendibleVerificado = 'LEIDO' | 'SIN_DETALLE' | 'NO_DISPONIBLE' | 'SIN_DESPRENDIBLES' | 'ERROR';
export type FuenteDeuda = 'DESPRENDIBLE' | 'DESDE_INGRESO' | 'ESCRITORIO';

/** Lo ejecutado después del corte del desprendible (como `posteriores` de `DeudaVigente`). */
export interface OperacionPosterior {
  id: number | null;
  fecha: string | null;
  fecha_texto: string;
  codigo: string | null;
  tipo: string | null;
  origen: string | null;
  valor: number | null;
}

/** Una fila de `POST /saldos/desprendibles/verificar` (una por cédula). */
export interface FilaVerificacion {
  cedula: string;
  nombre: string | null;
  en_tesoreria: boolean | null;
  activo_escritorio: boolean | null;
  retirado_nomina: boolean | null;
  estado_desprendible: EstadoDesprendibleVerificado | string | null;
  periodo: string | null;
  concepto: string | null;
  generado_texto: string | null;
  fecha_subida: string | null;
  corte_texto: string | null;
  corte_origen: string | null;
  saldo_desprendible: number | null;
  posteriores: OperacionPosterior[];
  total_posteriores: number | null;
  pendientes: number | null;
  deuda_liquidacion_anterior: number | null;
  deuda: number | null;
  fuente: FuenteDeuda | string | null;
  respaldo_escritorio: boolean;
  motivo_respaldo: string | null;
  tope: number | null;
  cupo: number | null;
  deuda_escritorio: number | null;
  /** deuda_escritorio − deuda. */
  diferencia: number | null;
  explicacion: string | null;
  resumen: string | null;
  error: string | null;
}

export interface ResumenVerificacion {
  total: number;
  con_desprendible: number;
  sin_desprendible: number;
  coinciden: number;
  difieren: number;
  errores: number;
}

export interface RespuestaVerificacion {
  limite?: number | null;
  filas: unknown[];
  resumen?: Partial<ResumenVerificacion> | null;
}

export type EstadoLote = 'EN_CURSO' | 'TERMINADO' | 'CANCELADO' | 'ERROR';

/**
 * El lote del servidor (`POST /verificar/lotes` → 202 y `GET /verificar/lotes/{id}?desde=N`). `filas` trae SOLO las
 * nuevas desde `desde`; `resumen` es el de todo lo procesado hasta ese momento.
 */
export interface RespuestaLote {
  id: string | number;
  estado: EstadoLote | string;
  total?: number | null;
  procesadas?: number | null;
  desde?: number | null;
  filas?: unknown[] | null;
  resumen?: Partial<ResumenVerificacion> | null;
  error?: string | null;
}

/** Lo que dejó una llamada del modo de respaldo: sus filas y su resumen, o el fallo con que se cayó. */
export interface AporteLote {
  cedulas: string[];
  filas: FilaVerificacion[];
  resumen: ResumenVerificacion | null;
  fallo: string | null;
}

export type FiltroVerificacion = 'todas' | 'diferencia' | 'sin_desprendible' | 'error';

export const FILTROS_VERIFICACION: ReadonlyArray<{ id: FiltroVerificacion; etiqueta: string; icono: string }> = [
  { id: 'todas', etiqueta: 'Todas', icono: 'list' },
  { id: 'diferencia', etiqueta: 'Con diferencia', icono: 'compare_arrows' },
  { id: 'sin_desprendible', etiqueta: 'Sin desprendible', icono: 'description' },
  { id: 'error', etiqueta: 'Con error', icono: 'error_outline' },
];

export const RESUMEN_VACIO: ResumenVerificacion = Object.freeze({
  total: 0, con_desprendible: 0, sin_desprendible: 0, coinciden: 0, difieren: 0, errores: 0,
});

// ── Lectura tolerante ────────────────────────────────────────────────────────────────────────────

function numero(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function texto(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const t = String(v).trim();
  return t ? t : null;
}

function booleano(v: unknown): boolean | null {
  return v === true || v === false ? v : null;
}

function leerPosterior(crudo: unknown): OperacionPosterior {
  const o = (crudo ?? {}) as Record<string, unknown>;
  const fecha = texto(o['fecha'] ?? o['ejecutado_en']);
  return {
    id: numero(o['id']),
    fecha,
    fecha_texto: texto(o['fecha_texto']) ?? fechaCorta(fecha),
    codigo: texto(o['codigo'] ?? o['codigo_ejecucion'] ?? o['codigo_autorizacion']),
    tipo: texto(o['tipo']),
    origen: texto(o['origen']),
    valor: numero(o['valor'] ?? o['valor_ejecutado']),
  };
}

/** Una fila del servidor → la fila de la pantalla (lo que falta queda en `null`; un servidor viejo no rompe nada). */
export function leerFilaVerificacion(crudo: unknown): FilaVerificacion {
  const f = (crudo ?? {}) as Record<string, unknown>;
  const posteriores = Array.isArray(f['posteriores']) ? f['posteriores'].map(leerPosterior) : [];
  const deuda = numero(f['deuda']);
  const deudaEscritorio = numero(f['deuda_escritorio']);
  const diferencia = numero(f['diferencia'])
    ?? (deuda !== null && deudaEscritorio !== null ? deudaEscritorio - deuda : null);
  return {
    cedula: texto(f['cedula']) ?? '',
    nombre: texto(f['nombre']),
    en_tesoreria: booleano(f['en_tesoreria']),
    activo_escritorio: booleano(f['activo_escritorio']),
    retirado_nomina: booleano(f['retirado_nomina']),
    estado_desprendible: texto(f['estado_desprendible']),
    periodo: texto(f['periodo']),
    concepto: texto(f['concepto']),
    generado_texto: texto(f['generado_texto']),
    fecha_subida: texto(f['fecha_subida']),
    corte_texto: texto(f['corte_texto']),
    corte_origen: texto(f['corte_origen']),
    saldo_desprendible: numero(f['saldo_desprendible']),
    posteriores,
    total_posteriores: numero(f['total_posteriores'])
      ?? (posteriores.length ? posteriores.reduce((s, p) => s + (p.valor ?? 0), 0) : null),
    pendientes: numero(f['pendientes']),
    deuda_liquidacion_anterior: numero(f['deuda_liquidacion_anterior']),
    deuda,
    fuente: texto(f['fuente']),
    respaldo_escritorio: f['respaldo_escritorio'] === true,
    motivo_respaldo: texto(f['motivo_respaldo']),
    tope: numero(f['tope']),
    cupo: numero(f['cupo']),
    deuda_escritorio: deudaEscritorio,
    diferencia,
    explicacion: texto(f['explicacion']),
    resumen: texto(f['resumen']),
    error: texto(f['error']),
  };
}

/** La fila que se pinta por cada cédula de un lote que no se pudo verificar (sin red, servidor caído…). */
export function filaConError(cedula: string, mensaje: string): FilaVerificacion {
  return { ...leerFilaVerificacion({ cedula }), estado_desprendible: 'ERROR', error: mensaje };
}

// ── Clasificación de cada fila ───────────────────────────────────────────────────────────────────

export function conError(f: FilaVerificacion): boolean {
  return !!f.error || f.estado_desprendible === 'ERROR';
}

/** La diferencia se cuenta en pesos enteros: unos centavos no son diferencia. */
export function tieneDiferencia(f: FilaVerificacion): boolean {
  return f.diferencia !== null && Math.round(f.diferencia) !== 0;
}

export function sinDesprendible(f: FilaVerificacion): boolean {
  if (conError(f)) return false;
  return f.estado_desprendible === 'SIN_DESPRENDIBLES' || f.estado_desprendible === 'NO_DISPONIBLE'
    || f.fuente === 'DESDE_INGRESO';
}

export function filtrarFilas(filas: readonly FilaVerificacion[], filtro: FiltroVerificacion): FilaVerificacion[] {
  switch (filtro) {
    case 'diferencia': return filas.filter(tieneDiferencia);
    case 'sin_desprendible': return filas.filter(sinDesprendible);
    case 'error': return filas.filter(conError);
    default: return [...filas];
  }
}

export function contarFiltros(filas: readonly FilaVerificacion[]): Record<FiltroVerificacion, number> {
  return {
    todas: filas.length,
    diferencia: filas.filter(tieneDiferencia).length,
    sin_desprendible: filas.filter(sinDesprendible).length,
    error: filas.filter(conError).length,
  };
}

// ── Resumen ──────────────────────────────────────────────────────────────────────────────────────

/** El resumen de un lote cuando el servidor no lo manda: se cuenta con las filas. */
export function resumenDeFilas(filas: readonly FilaVerificacion[]): ResumenVerificacion {
  const r = { ...RESUMEN_VACIO };
  for (const f of filas) {
    r.total++;
    if (conError(f)) { r.errores++; continue; }
    if (sinDesprendible(f)) r.sin_desprendible++;
    else if (f.saldo_desprendible !== null || f.estado_desprendible === 'LEIDO' || f.estado_desprendible === 'SIN_DETALLE') {
      r.con_desprendible++;
    }
    if (f.diferencia === null) continue;
    if (tieneDiferencia(f)) r.difieren++;
    else r.coinciden++;
  }
  return r;
}

export function leerResumen(crudo: Partial<ResumenVerificacion> | null | undefined): ResumenVerificacion | null {
  if (!crudo || typeof crudo !== 'object') return null;
  const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
  return {
    total: n(crudo.total), con_desprendible: n(crudo.con_desprendible), sin_desprendible: n(crudo.sin_desprendible),
    coinciden: n(crudo.coinciden), difieren: n(crudo.difieren), errores: n(crudo.errores),
  };
}

/**
 * Resumen de la corrida = la suma de los resúmenes de cada lote (los manda el servidor). Un lote sin resumen se
 * cuenta con sus filas; un lote que se cayó suma sus cédulas como errores.
 */
export function sumarResumenes(aportes: readonly (AporteLote | null | undefined)[]): ResumenVerificacion {
  const total = { ...RESUMEN_VACIO };
  for (const a of aportes) {
    if (!a) continue;
    const r = a.fallo ? { ...RESUMEN_VACIO, total: a.cedulas.length, errores: a.cedulas.length }
      : a.resumen ?? resumenDeFilas(a.filas);
    total.total += r.total;
    total.con_desprendible += r.con_desprendible;
    total.sin_desprendible += r.sin_desprendible;
    total.coinciden += r.coinciden;
    total.difieren += r.difieren;
    total.errores += r.errores;
  }
  return total;
}

/** El lote ya no está en el servidor (se recuerdan pocos y se pierden al reiniciarlo). */
export function esLoteQueNoExiste(e: ErrorApi | null | undefined): boolean {
  return !!e && (e.codigo === 'LOTE_NO_EXISTE' || (e.estado === 404 && !e.codigo));
}

/** El servidor todavía no tiene la consulta: 404 o 405 sin código del contrato. */
export function esServidorViejo(e: ErrorApi | null | undefined): boolean {
  return !!e && !e.codigo && (e.estado === 404 || e.estado === 405);
}

/** Fallos que paran la corrida entera (seguir llamando daría lo mismo en cada lote). */
export function esFalloQueDetiene(e: ErrorApi | null | undefined): boolean {
  if (!e) return false;
  return esServidorViejo(e) || e.estado === 401 || e.estado === 403 || e.codigo === 'DEMASIADAS_CEDULAS';
}

// ── Textos ───────────────────────────────────────────────────────────────────────────────────────

export function etiquetaFuente(f: FilaVerificacion): string {
  switch (f.fuente) {
    case 'DESPRENDIBLE': return 'Desprendible';
    case 'DESDE_INGRESO': return 'Desde el ingreso';
    case 'ESCRITORIO': return f.respaldo_escritorio ? 'Escritorio (respaldo)' : 'Escritorio';
    default: return f.fuente ?? '';
  }
}

export function etiquetaEstado(estado: string | null): string {
  switch (estado) {
    case 'LEIDO': return 'Leído';
    case 'SIN_DETALLE': return 'Sin detalle de préstamos';
    case 'NO_DISPONIBLE': return 'No se pudo leer';
    case 'SIN_DESPRENDIBLES': return 'Sin desprendibles';
    case 'ERROR': return 'Error';
    default: return estado ?? '';
  }
}

export function etiquetaOrigen(origen: string | null): string {
  switch (String(origen ?? '').toUpperCase()) {
    case 'WEB': case 'MOSTRADOR': return 'Web';
    case 'ESCRITORIO': return 'Escritorio';
    case 'FERIA': return 'Feria';
    case 'TIENDA': case 'TIENDA_ALIADA': return 'Tienda';
    default: return origen ?? '';
  }
}

export function etiquetaTipo(tipo: string | null): string {
  const t = String(tipo ?? '').trim();
  if (!t) return '';
  const limpio = t.replace(/_/g, ' ').toLowerCase();
  return limpio.charAt(0).toUpperCase() + limpio.slice(1);
}

/** `verificacion-deuda-AAAAMMDD-HHMM.xlsx` con la hora de Bogotá. */
export function nombreExcelVerificacion(ahora: Date = new Date()): string {
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(ahora)) p[x.type] = x.value;
  return `verificacion-deuda-${p['year']}${p['month']}${p['day']}-${p['hour']}${p['minute']}.xlsx`;
}

// ── Excel armado en el navegador ─────────────────────────────────────────────────────────────────

const ENCABEZADO_VERIFICACION = [
  'Cédula', 'Nombre', 'En tesorería', 'Activo en escritorio', 'Retirado según nómina', 'Estado del desprendible',
  'Periodo', 'Concepto', 'Generado', 'Fecha de cargue', 'Corte', 'Origen del corte', 'Saldo del desprendible',
  'Sacado después', 'Operaciones después', 'Pendientes', 'Deuda liquidación anterior', 'Deuda calculada', 'Fuente',
  'Respaldo del escritorio', 'Motivo del respaldo', 'Tope', 'Cupo', 'Deuda del escritorio', 'Diferencia (escritorio − calculada)',
  'Explicación', 'Resumen', 'Error',
];

const ENCABEZADO_POSTERIORES = ['Cédula', 'Nombre', 'Fecha', 'Código', 'Tipo', 'Origen', 'Valor'];

/** Columnas de dinero de la hoja «Verificación» (saldo, sacado, pendientes, deudas, tope, cupo, diferencia). */
const COLUMNAS_PESOS_VERIFICACION = [12, 13, 15, 16, 17, 21, 22, 23, 24];
const ANCHOS_VERIFICACION: Record<number, number> = { 1: 40, 7: 34, 20: 40, 25: 60, 26: 60, 27: 40 };

/** Pesos con puntos de miles en Excel, sin dejar de ser números (se pueden sumar). */
function formatoPesos(XLSX: any, hoja: any, filas: number, columnas: readonly number[]): void {
  for (let r = 1; r < filas; r++) {
    for (const c of columnas) {
      const celda = hoja[XLSX.utils.encode_cell({ r, c })];
      if (celda && celda.t === 'n') celda.z = '#,##0';
    }
  }
}

function siNo(v: boolean | null): string {
  return v === null ? '' : v ? 'Sí' : 'No';
}

/** Las dos hojas del Excel («Verificación» y «Sacado después») como matrices (números como números). */
export function matricesExcel(filas: readonly FilaVerificacion[]): { verificacion: unknown[][]; posteriores: unknown[][] } {
  const verificacion: unknown[][] = [ENCABEZADO_VERIFICACION];
  const posteriores: unknown[][] = [ENCABEZADO_POSTERIORES];
  for (const f of filas) {
    verificacion.push([
      f.cedula, f.nombre ?? '', siNo(f.en_tesoreria), siNo(f.activo_escritorio), siNo(f.retirado_nomina),
      etiquetaEstado(f.estado_desprendible), f.periodo ?? '', f.concepto ?? '', f.generado_texto ?? '', f.fecha_subida ?? '',
      f.corte_texto ?? '', f.corte_origen ?? '', f.saldo_desprendible ?? '', f.total_posteriores ?? '', f.posteriores.length,
      f.pendientes ?? '', f.deuda_liquidacion_anterior ?? '', f.deuda ?? '', etiquetaFuente(f), f.respaldo_escritorio ? 'Sí' : 'No',
      f.motivo_respaldo ?? '', f.tope ?? '', f.cupo ?? '', f.deuda_escritorio ?? '', f.diferencia ?? '',
      f.explicacion ?? '', f.resumen ?? '', f.error ?? '',
    ]);
    for (const p of f.posteriores) {
      posteriores.push([f.cedula, f.nombre ?? '', p.fecha_texto, p.codigo ?? '', etiquetaTipo(p.tipo), etiquetaOrigen(p.origen), p.valor ?? '']);
    }
  }
  return { verificacion, posteriores };
}

/** El `.xlsx` con las filas que ya están en pantalla. `xlsx` solo se carga cuando alguien descarga. */
export async function excelEnNavegador(filas: readonly FilaVerificacion[]): Promise<Blob> {
  const XLSX: any = await import('xlsx');
  const { verificacion, posteriores } = matricesExcel(filas);
  const hoja1 = XLSX.utils.aoa_to_sheet(verificacion);
  hoja1['!cols'] = ENCABEZADO_VERIFICACION.map((t, i) => ({ wch: ANCHOS_VERIFICACION[i] ?? Math.max(12, t.length + 2) }));
  formatoPesos(XLSX, hoja1, verificacion.length, COLUMNAS_PESOS_VERIFICACION);
  const hoja2 = XLSX.utils.aoa_to_sheet(posteriores);
  hoja2['!cols'] = ENCABEZADO_POSTERIORES.map((t, i) => ({ wch: i === 1 ? 40 : Math.max(12, t.length + 4) }));
  formatoPesos(XLSX, hoja2, posteriores.length, [6]);
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja1, 'Verificación');
  XLSX.utils.book_append_sheet(libro, hoja2, 'Sacado después');
  const datos = XLSX.write(libro, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Blob([datos], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
