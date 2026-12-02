/**
 * Tipos y etiquetas de la recepción de archivos [INT-*][HOM-06/13/14/15]. Los contratos son los
 * del backend (IngestaService): JSON en snake_case.
 */

/** Hallazgo de calidad de un documento leído (resta `peso` puntos al puntaje 0–100). */
export interface HallazgoIngesta {
  codigo: string;
  mensaje: string;
  peso: number;
}

/**
 * Documento canónico leído de un archivo. Al RECIBIR llega completo (tipo, número, emisor,
 * hallazgos, factura de compra); al CONSULTAR un archivo (o si es DUPLICADO) llega el resumen
 * guardado (schema_name, source_id, puntaje, estado).
 */
export interface DocumentoLeido {
  canonical_id?: string;
  id?: string;
  tipo?: string;
  schema_name?: string;
  source_id?: string;
  numero?: string | null;
  emisor?: string | null;
  emisor_nit?: string | null;
  total?: number | null;
  quality_score: number;
  hallazgos?: HallazgoIngesta[];
  estado: string;
  factura_compra_id?: string | null;
  /** Estado de la factura de compra en la bandeja (RECIBIDA, EN_REVISION, CAUSADA, DESCARTADA…). */
  factura_estado?: string | null;
  /** Al consultar un archivo los hallazgos vienen como JSON en texto. */
  hallazgos_json?: string | null;
  recibido_en?: string;
}

/** Respuesta de POST /ingesta/archivos (una por archivo). */
export interface Recibido {
  archivo_id: string;
  sha256: string;
  nombre: string;
  clasificacion: string;
  estado: string;
  mensaje: string | null;
  documentos: DocumentoLeido[];
}

/** Fila del historial (GET /ingesta/archivos). */
export interface ArchivoFila {
  id: string;
  sha256: string;
  nombre: string;
  clasificacion: string;
  canal: string;
  estado: string;
  mensaje: string | null;
  tamano: number;
  recibido_en: string;
  recibido_por: string | null;
}

export interface ColumnaPrevia {
  indice: number;
  nombre: string;
  tipo: 'FECHA' | 'NIT' | 'NUMERO' | 'TEXTO' | 'VACIA' | string;
  vacios: number;
  sugerencia: string | null;
}

/** Celda con problema de la vista previa: `fila` cuenta desde la primera de datos mostrada. */
export interface DiagnosticoCelda {
  fila: number;
  columna: number;
  codigo: 'MONTO_ILEGIBLE' | 'FECHA_ILEGIBLE' | 'NIT_DV' | 'NIT_ILEGIBLE' | string;
  mensaje: string;
}

/** GET /ingesta/archivos/{id}/vista-previa. */
export interface VistaPrevia {
  archivo: Record<string, unknown>;
  columnas: ColumnaPrevia[];
  filas: string[][];
  total_filas: number;
  diagnosticos?: DiagnosticoCelda[];
}

export interface UmbralesCalidad {
  aceptar: number;
  cuarentena: number;
}

/** Calidad por sistema y formato de origen del documento [HOM-15]. */
export interface CalidadFuente {
  source_system: string;
  source_format: string;
  recibidos: number;
  promedio: number | null;
  aceptados: number;
  cuarentena: number;
  rechazados: number;
  contabilizados: number;
}

/** Archivos por canal de entrada [HOM-15]. */
export interface CalidadCanal {
  canal: string;
  recibidos: number;
  procesados: number;
  cuarentena: number;
  errores: number;
}

export interface Calidad {
  por_estado: { estado: string; n: number; puntaje: number | null }[];
  por_clasificacion: { clasificacion: string; estado: string; n: number }[];
  tendencia: { dia: string; n: number; puntaje: number | null }[];
  por_fuente?: CalidadFuente[];
  por_canal?: CalidadCanal[];
  /** Los que rigen hoy para la empresa; null si el parámetro no está disponible. */
  umbrales?: UmbralesCalidad | null;
}

type Tono = 'ok' | 'warn' | 'danger' | 'info' | 'violet' | 'neutro';

const CLASES: Record<string, { texto: string; icono: string }> = {
  UBL_INVOICE: { texto: 'Factura XML', icono: 'receipt' },
  UBL_CREDIT_NOTE: { texto: 'Nota XML', icono: 'receipt' },
  ATTACHED_DOCUMENT: { texto: 'Contenedor DIAN', icono: 'inventory_2' },
  APPLICATION_RESPONSE: { texto: 'Acuse DIAN', icono: 'mark_email_read' },
  ZIP: { texto: 'ZIP', icono: 'folder_zip' },
  EXCEL: { texto: 'Excel', icono: 'table_view' },
  CSV: { texto: 'CSV', icono: 'table_rows' },
  PDF: { texto: 'PDF', icono: 'picture_as_pdf' },
  IMAGEN: { texto: 'Imagen', icono: 'image' },
  DESCONOCIDO: { texto: 'No reconocido', icono: 'help' },
};

export function textoClase(c: string | null | undefined): string {
  return CLASES[c ?? '']?.texto ?? (c ?? '—');
}

export function iconoClase(c: string | null | undefined): string {
  return CLASES[c ?? '']?.icono ?? 'description';
}

export function esHoja(c: string | null | undefined): boolean {
  return c === 'EXCEL' || c === 'CSV';
}

const ESTADOS: Record<string, { texto: string; tono: Tono }> = {
  // Archivo
  RECIBIDO: { texto: 'Recibido', tono: 'info' },
  PROCESADO: { texto: 'Procesado', tono: 'ok' },
  CUARENTENA: { texto: 'Cuarentena', tono: 'warn' },
  ERROR: { texto: 'Error', tono: 'danger' },
  DUPLICADO: { texto: 'Duplicado', tono: 'violet' },
  // Documento canónico [HOM-14]
  ACEPTADO: { texto: 'Aceptado', tono: 'ok' },
  RECHAZADO: { texto: 'Rechazado', tono: 'danger' },
};

export function textoEstado(e: string | null | undefined): string {
  return ESTADOS[e ?? '']?.texto ?? (e ?? '—');
}

export function tonoEstado(e: string | null | undefined): Tono {
  return ESTADOS[e ?? '']?.tono ?? 'neutro';
}

/** Clase de chip de fin-comun.css para un tono. */
export function chip(t: Tono): string {
  return t === 'neutro' ? 'fin-chip' : `fin-chip fin-chip--${t === 'violet' ? 'violeta' : t}`;
}

/** Umbrales de la semilla [HOM-14]: solo mientras no llegan los de la empresa (ingesta.calidad.umbrales). */
export const UMBRAL_ACEPTA = 80;
export const UMBRAL_CUARENTENA = 50;

export function tonoPuntaje(p: number | null | undefined, umbrales?: UmbralesCalidad | null): 'ok' | 'warn' | 'danger' {
  const n = Number(p ?? 0);
  return n >= (umbrales?.aceptar ?? UMBRAL_ACEPTA) ? 'ok' : n >= (umbrales?.cuarentena ?? UMBRAL_CUARENTENA) ? 'warn' : 'danger';
}

export function tamano(bytes: number | null | undefined): string {
  const b = Number(bytes ?? 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

/** Campos canónicos a los que se puede mapear una columna (IngestaService.sugerirCampo). */
export const CAMPOS_CANONICOS: { valor: string; texto: string; tipo: string }[] = [
  { valor: 'fecha', texto: 'Fecha', tipo: 'FECHA' },
  { valor: 'tercero_documento', texto: 'Documento del tercero (NIT/CC)', tipo: 'NIT' },
  { valor: 'tercero_nombre', texto: 'Nombre del tercero', tipo: 'TEXTO' },
  { valor: 'cuenta', texto: 'Cuenta contable', tipo: 'TEXTO' },
  { valor: 'debito', texto: 'Débito', tipo: 'NUMERO' },
  { valor: 'credito', texto: 'Crédito', tipo: 'NUMERO' },
  { valor: 'valor', texto: 'Valor (con signo)', tipo: 'NUMERO' },
  { valor: 'saldo', texto: 'Saldo', tipo: 'NUMERO' },
  { valor: 'descripcion', texto: 'Descripción', tipo: 'TEXTO' },
  { valor: 'referencia', texto: 'Referencia / número', tipo: 'TEXTO' },
  { valor: 'cc', texto: 'Centro de costo', tipo: 'TEXTO' },
];

export function textoCampo(v: string | null | undefined): string {
  return CAMPOS_CANONICOS.find(c => c.valor === v)?.texto ?? '—';
}

const RE_FECHA = /^(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2}.*)$/;
const RE_NUM = /^\(?-?\$?\s?[\d.,]+\)?$/;
const RE_NIT = /^\d{6,10}(-\d)?$/;

/**
 * ¿La celda contradice el tipo detectado de su columna? Sirve para RESALTAR errores en la vista
 * previa [HOM-06] (misma idea que tipoDetectado del servidor, celda por celda).
 */
export function celdaInvalida(valor: string | null | undefined, tipo: string): boolean {
  const v = (valor ?? '').trim();
  if (!v) return false;
  switch (tipo) {
    case 'FECHA': return !RE_FECHA.test(v);
    case 'NUMERO': return !RE_NUM.test(v.replace(/\s/g, ''));
    case 'NIT': return !RE_NIT.test(v.replace(/[.\s]/g, ''));
    default: return false;
  }
}

export function descargarBlob(blob: Blob, nombre: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
