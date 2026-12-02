/**
 * Contratos del backend ms-fincore (JSON en snake_case). Los montos llegan como número JSON
 * exacto (BigDecimal en el servidor); en pantalla solo se formatean, nunca se recalculan con
 * aritmética de punto flotante para decidir nada contable.
 */

export interface Empresa {
  id: string;
  tenant_id: string;
  codigo: string;
  nit: string;
  dv: string;
  razon_social: string;
  nombre_corto: string;
  marco_niif: string;
  moneda_funcional: string;
  sector: string;
  municipio_dane: string | null;
  direccion: string | null;
  email: string | null;
  telefono: string | null;
  responsabilidades: string | null;
  vigilada_supersociedades: boolean;
  vigilada_supervigilancia: boolean;
  paquete_base: string | null;
  sandbox: boolean;
  color: string | null;
  activa: boolean;
  estado_alta: string;
  /** 1 jurídica, 2 natural. Sin él los canales reales no generan documentos. */
  tipo_persona: string | null;
  matricula_mercantil: string | null;
  codigo_postal: string | null;
}

export interface Cuenta {
  id: string;
  codigo: string;
  nombre: string;
  nivel: number;
  padre_codigo: string | null;
  naturaleza: 'DEBITO' | 'CREDITO';
  clase: string;
  movimiento: boolean;
  exige_tercero: boolean;
  exige_cc: boolean;
  exige_documento: boolean;
  exige_base: boolean;
  dimensiones_obligatorias: string | null;
  corriente: boolean | null;
  rubro_niif: string | null;
  puc_codigo: string | null;
  renglon2516: string | null;
  concepto_exogena: string | null;
  impuesto_codigo: string | null;
  activa: boolean;
}

export interface LineaIn {
  cuenta: string;
  tercero_id?: string | null;
  cc?: string | null;
  proyecto?: string | null;
  unidad?: string | null;
  sede?: string | null;
  usuaria?: string | null;
  puesto?: string | null;
  descripcion?: string | null;
  debito?: number | null;
  credito?: number | null;
  base_impuesto?: number | null;
  tax_code?: string | null;
  documento_ref?: string | null;
  vencimiento?: string | null;
}

export interface ComprobanteIn {
  tipo: string;
  fecha: string;
  descripcion: string;
  lineas: LineaIn[];
  nota?: string | null;
}

export interface Linea {
  id: string;
  linea: number;
  cuenta: string;
  cuenta_nombre: string | null;
  tercero_id: string | null;
  tercero_nombre: string | null;
  tercero_documento: string | null;
  cc: string | null;
  proyecto: string | null;
  unidad: string | null;
  sede: string | null;
  usuaria: string | null;
  puesto: string | null;
  descripcion: string | null;
  debito: number;
  credito: number;
  moneda: string;
  base_impuesto: number | null;
  tax_code: string | null;
  documento_ref: string | null;
  vencimiento: string | null;
}

export type EstadoComprobante = 'BORRADOR' | 'CONTABILIZADO' | 'REVERSADO' | 'ANULADO';

export interface Comprobante {
  id: string;
  company_id: string;
  tipo: string;
  numero: string | null;
  consecutivo: number | null;
  fecha: string;
  anio: number;
  periodo: number;
  descripcion: string;
  estado: EstadoComprobante;
  origen: string;
  source_system: string | null;
  source_id: string | null;
  source_event_id: string | null;
  canonical_document_id: string | null;
  rule_version_id: string | null;
  reversal_of: string | null;
  reversed_by: string | null;
  moneda: string;
  total_debito: number;
  total_credito: number;
  lineas_count: number;
  hash_prev: string | null;
  hash: string | null;
  creado_por: string | null;
  creado_en: string | null;
  contabilizado_por: string | null;
  contabilizado_en: string | null;
  nota: string | null;
  parametros_json: string | null;
  lineas: Linea[];
}

export interface Hallazgo {
  nivel: 'ERROR' | 'AVISO';
  codigo: string;
  linea: number | null;
  mensaje: string;
}

export interface Periodo {
  id: string;
  anio: number;
  periodo: number;
  fecha_inicio: string;
  fecha_fin: string;
  estado_gl: EstadoPeriodo;
  estado_cxp: EstadoPeriodo;
  estado_cxc: EstadoPeriodo;
  estado_tes: EstadoPeriodo;
  estado_fact: EstadoPeriodo;
  estado_nom: EstadoPeriodo;
  estado_act: EstadoPeriodo;
  cerrado_en: string | null;
  cerrado_por: string | null;
}
export type EstadoPeriodo = 'ABIERTO' | 'EN_CIERRE' | 'CERRADO';

export interface FilaBalance {
  codigo: string;
  nombre: string;
  nivel: number;
  naturaleza: string;
  clase: string;
  movimiento: boolean;
  tercero_id: string | null;
  tercero_nombre: string | null;
  cc: string | null;
  saldo_inicial: number;
  debitos: number;
  creditos: number;
  saldo_final: number;
}

export interface Tercero {
  id: string;
  tipo_documento: string;
  numero: string;
  dv: string | null;
  tipo_persona: string;
  razon_social: string | null;
  nombres: string | null;
  apellidos: string | null;
  nombre_comercial: string | null;
  nombre: string;
  email: string | null;
  email_facturacion: string | null;
  telefono: string | null;
  direccion: string | null;
  municipio_dane: string | null;
  codigo_postal: string | null;
  pais: string;
  regimen: string | null;
  declarante: boolean;
  autorretenedor: boolean;
  gran_contribuyente: boolean;
  responsable_iva: boolean;
  obligado_facturar: boolean;
  responsabilidades: string | null;
  ciiu: string | null;
  municipios_ica: string | null;
  roles: string | null;
  estado: string;
  fusionado_en_id: string | null;
  listas_estado: string;
  creado_en: string | null;
}

export interface ParamDefinicion {
  clave: string;
  nombre: string;
  descripcion: string | null;
  modulo: string;
  tipo: string;
  tipo_dato: string;
  unidad: string | null;
  alcance_minimo: string;
  bloqueado_en: string | null;
  critico: boolean;
  orden: number;
}

export interface FuenteAdicional { documento?: string; url?: string; fecha_consulta?: string; [k: string]: unknown; }

export interface ParamVersion {
  id: string;
  clave: string;
  alcance: string;
  alcance_ref: string;
  valid_from: string;
  valid_to: string | null;
  recorded_at: string;
  superseded_at: string | null;
  estado: string;
  valor: unknown;
  valor_propuesto: unknown;
  version_num: number;
  norma: string | null;
  articulo: string | null;
  url_norma: string | null;
  /** Evidencia de la fuente (V110): cuándo se consultó, fuentes adicionales, nota de lectura y URL original si la citada es copia. */
  fecha_consulta?: string | null;
  fuentes_adicionales?: FuenteAdicional[] | null;
  nota_fuente?: string | null;
  url_original?: string | null;
  motivo: string | null;
  autor: string | null;
  aprobador: string | null;
  aprobado_en: string | null;
  aprobador2: string | null;
  aprobado2_en: string | null;
  origen_paquete: string | null;
}

export interface ParamEfectivo {
  clave: string;
  as_of: string;
  valor: unknown;
  pendiente: boolean;
  valor_propuesto: unknown;
  alcance: string | null;
  alcance_ref: string | null;
  version_id: string | null;
  version_num: number | null;
  estado: string | null;
  norma: string | null;
  valid_from: string | null;
  valid_to: string | null;
  recorrido: string[];
}

export interface ParamFila {
  definicion: ParamDefinicion;
  efectivo: ParamEfectivo;
  origen: string;
}

export interface LineaImpuesto {
  concepto: string;
  nombre: string;
  tipo: string;
  aplica: boolean;
  calculable: boolean;
  base: number;
  base_minima: number | null;
  tarifa: number | null;
  valor: number;
  cuenta: string | null;
  explicacion: string[];
  parametros: { clave: string; version_id: string | null; version: number | null; alcance: string | null; valor: string | null; norma: string | null }[];
  pendiente: string | null;
}

export interface ResultadoImpuestos {
  lineas: LineaImpuesto[];
  total_retenciones: number;
  advertencias: string[];
}

export interface Inicio {
  anio: number;
  periodo: number;
  kpis: { id: string; nombre: string; cuentas: string; valor: number; anterior: number }[];
  resultado_acumulado: { ingresos: number; costos: number; gastos: number; utilidad: number };
  tendencia: { periodo: number; ingresos: number; egresos: number }[];
  actividad: { borradores: number | null; del_mes: number | null; reversados: number | null; total: number };
  por_origen: { origen: string; n: number; valor: number }[];
  periodo_estado: Record<string, EstadoPeriodo>;
  parametros_pendientes: number;
  recientes: { id: string; numero: string | null; fecha: string; tipo: string; descripcion: string; estado: EstadoComprobante; origen: string; total_debito: number }[];
}

export interface Movimiento {
  entry_id: string;
  numero: string;
  fecha: string;
  tipo: string;
  origen: string;
  comprobante: string;
  linea: number;
  cuenta: string;
  descripcion: string | null;
  tercero: string | null;
  tercero_id?: string | null;
  cc: string | null;
  documento_ref: string | null;
  debito: number;
  credito: number;
  saldo?: number;
}

export interface Linaje {
  comprobante: Comprobante;
  origen: Record<string, unknown>;
  integridad_hash: boolean | null;
  bitacora: { seq: number; occurred_at: string; actor: string; accion: string; resumen: string; hash: string }[];
  relacionados: { relacion: string; id: string }[];
  soportes: SoporteLinaje[];
}

/** Documento o archivo de origen del comprobante, con sus aprobaciones. */
export interface SoporteLinaje {
  tipo: string;
  titulo: string | null;
  detalle: Record<string, unknown> | null;
  archivo: { nombre: string | null; sha256: string | null; tamano: number | null; descarga: string | null } | null;
  aprobaciones: { quien: string | null; accion: string | null; cuando: string | null }[] | null;
  /** Solo en reversas: id del comprobante del que se hereda el soporte. */
  heredado_de?: string | null;
}

export const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre', 'Cierre'];
export const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic', 'P13'];
