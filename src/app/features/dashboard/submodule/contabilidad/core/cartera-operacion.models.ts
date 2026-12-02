/**
 * Contratos de la operación de cartera en ms-fincore: anticipos [CXP-03], tres vías [CXP-02], cobranza [CXC-04], listas restrictivas [TER-05] y RUT [TER-02].
 *
 * ms-fincore lee sus `record` en snake_case: los cuerpos *In se escriben así. Las respuestas son filas de la base (columnas tal cual, DECIMAL a veces como texto:
 * pasar por `num`). Dos excepciones van en camelCase porque el servidor los lee por nombre literal: el `Map` de enlazar el pago y de evaluar, y los query params de la bitácora y de las órdenes.
 */

export type TipoAnticipo = 'PROVEEDOR' | 'CLIENTE';
export type NaturalezaAnticipo = 'ANTICIPO' | 'PAGO_ANTICIPADO';

export interface AnticipoIn {
  tipo: TipoAnticipo;
  naturaleza: NaturalezaAnticipo;
  tercero_id: string;
  numero: string;
  contrato_ref: string;
  valor: number;
  retenciones: RetencionAnticipoIn[];
}

/** La retención la indica una persona: `concepto` es el código del impuesto (tax_code). */
export interface RetencionAnticipoIn { concepto: string; base_retenida: number; valor_retenido: number }

export interface Anticipo {
  id: string;
  tipo: TipoAnticipo;
  naturaleza: NaturalezaAnticipo;
  party_id: string;
  numero: string;
  contrato_ref: string;
  valor: number | string;
  cuenta_anticipo: string;
  estado: string;
  pago_entry_id: string | null;
  creado_en: string | number;
  /** Solo en el listado: lo cruzado y vivo. */
  aplicado?: number | string;
}

export interface AplicacionIn {
  documento_ref: string;
  cuenta_documento: string;
  /** Vacío: el servidor cruza el menor entre el saldo del anticipo y el del documento. */
  valor: number | null;
  fecha: string;
  clave_idempotencia: string;
}

export interface AplicacionAnticipo {
  id: string;
  documento_ref: string;
  cuenta_documento: string;
  valor: number | string;
  estado: string;
  entry_id: string;
  reverso_entry_id?: string | null;
  creado_en: string | number;
}

export interface OrdenCompraIn {
  proveedor_id: string;
  numero: string;
  fecha: string;
  moneda: string;
  lineas: { descripcion: string; cantidad: number; precio_unitario: number; iva_pct: number | null }[];
}

export interface OrdenCompra { id: string; numero: string; proveedor_id: string; fecha: string | number; moneda: string }

export type TipoRecepcion = 'FISICA' | 'ACTA';

export interface RecepcionIn {
  orden_id: string;
  tipo: TipoRecepcion;
  fecha: string;
  archivo_id: string | null;
  lineas: { linea: number; cantidad: number }[];
}

export interface Recepcion { id: string; order_id: string; tipo: TipoRecepcion; fecha: string | number }

export interface DiferenciaTresVias { codigo: string; linea: string | null; detalle: string }

export interface TresViasDetalle { diferencias?: DiferenciaTresVias[] }

export interface TresVias {
  purchase_invoice_id: string;
  order_id: string;
  /** Solo en la consulta. */
  orden_numero?: string | null;
  /** PENDIENTE | CONFORME | EN_DISPUTA | LIBERADA */
  estado: string;
  /** JSON guardado: puede llegar como texto. */
  diferencias_json: string | TresViasDetalle | null;
  evaluado_por_ref: string | null;
  /** Solo al evaluar o liberar: la consulta no lo trae. */
  evaluado_en?: string | number | null;
  liberado_por_ref: string | null;
  motivo: string | null;
}

export interface ResultadoTareasCobranza {
  tareas_creadas: number;
  corte: string | number;
  sin_vencimiento: { documento: string; tercero: string; mensaje: string }[];
}

export interface GestionIn { tercero_id: string; documento: string; tipo: string; resultado: string | null; nota: string | null }

export interface ComunicacionIn { tercero_id: string; documento: string; fecha: string; archivo_id: string | null }

export interface GestionCobranza { id: string; tipo: string; resultado: string | null; nota: string | null; por_ref: string; creado_en: string | number }

export interface ComunicacionCobranza { id: string; fecha: string | number; fecha_minima_reporte: string | number; archivo_id: string | null; por_ref: string; creado_en: string | number }

export interface EtapaCobranza { id: string; vencimiento: string | number; etapa: string; task_id: string | null; creado_en: string | number }

export interface BitacoraCobranza { gestiones: GestionCobranza[]; comunicaciones: ComunicacionCobranza[]; etapas: EtapaCobranza[] }

export interface CargaListaIn { lista: string; version: string; archivo_id: string }

export interface ResultadoCargaLista { carga_id: number; entradas: number; ya_cargada: boolean }

export interface CoincidenciaLista { lista: string; version: string; dato: string; puntaje: number | string | null; accion: string }

export interface ResultadoCotejo { party_id: string; listas_estado: string; coincidencias: CoincidenciaLista[] }

export type AccionLista = 'BLOQUEO' | 'HOLD' | 'REVISAR' | 'DESCARTAR';
export type DatoLista = 'DOCUMENTO' | 'NOMBRE' | 'IDENTIDAD';

export interface DecisionListaIn { lista: string; version: string; dato: DatoLista; accion: AccionLista; motivo: string }

export interface ResultadoDecisionLista { party_id: string; listas_estado: string; accion: string }

export interface ResultadoLiberacionLista { party_id: string; listas_estado: string }

export interface HallazgoRut { codigo: string; mensaje: string; bloquea: boolean }

export interface CambioRut { antes: string | null; despues: string | null }

export interface LecturaRut {
  id: string;
  party_id: string;
  archivo_id: string;
  /** LEIDA | APROBADA_1 | APLICADA | RECHAZADA | ERROR */
  estado: string;
  /** Los tres JSON guardados pueden llegar como texto. */
  campos_json: string | Record<string, unknown> | null;
  diff_json: string | Record<string, CambioRut> | null;
  hallazgos_json: string | HallazgoRut[] | null;
  modelo: string | null;
  aprobado1_ref: string | null;
  aprobado2_ref: string | null;
  aplicado_en: string | number | null;
  motivo: string | null;
  creado_en: string | number;
}

/** Columna JSON: MySQL la entrega como texto o ya interpretada, según el conductor. */
export function leerJson<T>(v: unknown, porDefecto: T): T {
  if (v === null || v === undefined || v === '') return porDefecto;
  if (typeof v !== 'string') return v as T;
  try { return (JSON.parse(v) as T) ?? porDefecto; } catch { return porDefecto; }
}
