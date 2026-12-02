/**
 * Tipos del motor de sincronización. El contrato con el servidor y sus invariantes viven en
 * `microservices/PLAN-OFFLINE-ESCRITORIO-MOVIL.md` (§2 a §5): si algo de aquí cambia, se cambia allá.
 */

export type EstadoOperacion =
  | 'BORRADOR' | 'PENDIENTE' | 'ENVIANDO' | 'CONFIRMADA' | 'PENDIENTE_VALIDACION'
  | 'BLOQUEADA' | 'CONFLICTO' | 'RECHAZADA';

/** Falta el acuse definitivo: nada en este estado se puede borrar (I1). */
export const ESTADOS_NO_CONFIRMADOS: readonly EstadoOperacion[] = [
  'BORRADOR', 'PENDIENTE', 'ENVIANDO', 'PENDIENTE_VALIDACION', 'BLOQUEADA', 'CONFLICTO', 'RECHAZADA',
];

export interface ArchivoRef {
  sha256: string;
  tipo: string;
  bytes: number;
  nombre?: string;
  mime?: string;
}

/** Lo que viaja al servidor (§3). */
export interface OperacionEnvio {
  op_id: string;
  tipo: string;
  caso_id: string | null;
  depende_de: string[];
  base_version: number | null;
  capturado_en: string;
  usuario_id: string;
  dispositivo_id: string;
  hash_payload: string;
  payload: unknown;
  archivos: ArchivoRef[];
}

/** Cómo se ve una operación pendiente en los listados locales antes de que el servidor la devuelva. */
export interface VistaLocal {
  conjunto: string;
  entidad: string;
  id: string;
  accion: 'upsert' | 'borrar';
  datos?: Record<string, unknown>;
}

export interface OperacionLocal extends OperacionEnvio {
  estado: EstadoOperacion;
  /** Orden local, monótono en el almacén: no depende del reloj del equipo. */
  secuencia: number;
  creado_ms: number;
  actualizado_ms: number;
  intentos: number;
  proximo_intento_ms: number;
  /**
   * El id con el que viaja si difiere de `op_id`. El servidor guarda rechazos y conflictos: reenviar
   * el mismo id repite la misma respuesta, así que reintentar desde la bandeja usa uno nuevo y la fila
   * local conserva su identidad (dependientes y bandeja no cambian).
   */
  op_id_envio: string | null;
  /** Ya salió al menos una vez: su payload y su hash no se pueden tocar (mismo op_id con otro hash = 409). */
  enviada: boolean;
  confirmado_ms: number | null;
  error: { codigo: string; mensaje: string } | null;
  respuesta: ResultadoOperacion | null;
  vista: VistaLocal | null;
}

export type EstadoResultado =
  | 'APLICADA' | 'DUPLICADA' | 'CONFLICTO' | 'RECHAZADA' | 'PENDIENTE_VALIDACION' | 'REINTENTAR';

export interface ResultadoOperacion {
  op_id: string;
  estado: EstadoResultado;
  ids?: Record<string, string>;
  version?: number;
  actual?: { version?: number; [k: string]: unknown };
  codigo?: string;
  mensaje?: string;
}

export interface ArchivoLocal {
  sha256: string;
  bytes: number;
  tipo: string;
  /** CAPTURA = hecho en este equipo; BAJADA = copia de algo que ya está en el servidor. */
  origen: 'CAPTURA' | 'BAJADA';
  caso_id: string | null;
  creado_ms: number;
  subido_ms: number | null;
  visto_ms: number | null;
  ultimo_uso_ms: number;
  obsoleto: boolean;
}

export interface CambioBajada {
  entidad: string;
  id: string;
  op: string;
  /** Algunas fuentes no versionan: null siempre sobrescribe. */
  version: number | null;
  datos?: Record<string, any> | null;
}

export interface FilaLectura {
  conjunto: string;
  entidad: string;
  id: string;
  version: number;
  caso_id: string | null;
  datos: Record<string, any>;
  generacion: number;
  recibido_ms: number;
}

/** Fila que devuelve una consulta local: lo descargado más lo que falta por subir. */
export interface FilaConsulta extends Record<string, any> {
  _local?: { op_id: string; estado: EstadoOperacion; borrado?: boolean };
}

export interface ConjuntoManifiesto {
  nombre: string;
  version?: number | string;
  /** false: está en el contrato, pero el servidor aún no lo sirve. Se muestra como incompleto. */
  disponible?: boolean;
}

export interface Manifiesto {
  hash_alcance: string;
  conjuntos: ConjuntoManifiesto[];
  plantillas?: Record<string, unknown>;
  /** `eps:<id>` y `html:<clave>` → versión vigente. Vacío y `completo=false` si el servidor no pudo leerlas. */
  versiones_plantillas?: Record<string, number>;
  versiones_plantillas_completo?: boolean;
  max_offline_hasta?: string | null;
}

export interface PaginaCambios {
  cambios: CambioBajada[];
  cursor: string | null;
  hay_mas: boolean;
}

export interface EstadoConjunto {
  nombre: string;
  cursor: string | null;
  descargado_ms: number | null;
  completo: boolean;
  filas: number;
  generacion: number;
  /** El servidor aún no lo sirve o falló: no se puede presentar como sincronizado. */
  no_disponible?: boolean;
  /** Hay un snapshot a medias: al terminarlo se barren las filas viejas. */
  en_snapshot: boolean;
  archivos_faltantes: number;
}

export interface Lapida {
  caso_id: string;
  cedula: string | null;
  proceso_id: string | null;
  version: number;
  reciclado_ms: number;
}

export interface RegistroReciclaje {
  ms: number;
  usuario_id: string;
  motivo: 'normal' | 'presion' | 'biometria' | 'alcance' | 'operacion';
  caso_id: string | null;
  operaciones: string[];
  archivos: string[];
  bytes: number;
  filas: number;
}

/** Cola que no vive en este almacén (formularios, campo, genérica): se ve y se cuenta, no se toca. */
export interface ElementoExterno {
  origen: string;
  id: string;
  titulo: string;
  estado: 'PENDIENTE' | 'RECHAZADA';
  error: string | null;
  creado_ms: number | null;
}

export interface AdaptadorCola {
  readonly origen: string;
  readonly nombre: string;
  listar(usuario: string): Promise<ElementoExterno[]>;
  /** Pide a la cola dueña que envíe lo suyo. Nunca borra ni reescribe filas. */
  sincronizar(): Promise<void>;
  /** Devuelve a su cola un elemento rechazado. La fila sigue siendo de la cola dueña. */
  reintentar?(id: string): Promise<void>;
}

export interface ManejadorOperacion {
  readonly tipo: string;
  /** Prepara el payload antes del primer envío; después queda congelado. */
  antesDeEnviar?(op: OperacionLocal): Promise<unknown> | unknown;
  alConfirmar?(op: OperacionLocal, r: ResultadoOperacion): Promise<void> | void;
  alFallar?(op: OperacionLocal, r: ResultadoOperacion): Promise<void> | void;
}

export interface EntradaOperacion {
  op_id?: string;
  tipo: string;
  caso_id?: string | null;
  depende_de?: string[];
  base_version?: number | null;
  capturado_en?: string;
  payload: unknown;
  archivos?: { datos: Uint8Array; tipo: string; nombre?: string; mime?: string }[];
  vista?: VistaLocal | null;
  borrador?: boolean;
}

export class ErrorSync extends Error {
  constructor(readonly status: number, mensaje?: string, readonly cuerpo?: any) {
    super(mensaje ?? `Sync HTTP ${status}`);
    this.name = 'ErrorSync';
  }
}

export class ErrorSinEspacio extends Error {
  constructor(mensaje = 'No hay espacio en este equipo') {
    super(mensaje);
    this.name = 'ErrorSinEspacio';
  }
}

export function esErrorDeEspacio(e: unknown): boolean {
  if (e instanceof ErrorSinEspacio) return true;
  const x = e as { name?: string; message?: string; code?: string };
  const t = `${x?.name ?? ''} ${x?.code ?? ''} ${x?.message ?? ''}`;
  return /QuotaExceeded|ENOSPC|SQLITE_FULL|No space|no hay espacio|disk.*full/i.test(t);
}
