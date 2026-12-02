import {
  ArchivoLocal, CambioBajada, EstadoOperacion, FilaLectura, OperacionLocal,
} from '../sync.modelos';

export interface FiltroOperaciones {
  usuario_id?: string;
  caso_id?: string;
  estados?: EstadoOperacion[];
}

export interface InfoApertura {
  /** Operaciones que estaban ENVIANDO cuando se cortó la app y volvieron a PENDIENTE. */
  recuperadas: number;
  /** Filas que existen y no se pudieron descifrar: se conservan y se cuentan como pendientes. */
  ilegibles: number;
}

export type NuevaOperacion = Omit<OperacionLocal, 'secuencia'>;

export type CambioArchivo = Partial<Pick<ArchivoLocal, 'subido_ms' | 'visto_ms' | 'ultimo_uso_ms' | 'obsoleto'>>;

export interface MetaArchivo {
  tipo: string;
  origen: ArchivoLocal['origen'];
  caso_id: string | null;
}

/**
 * Operaciones y archivos. Las implementaciones son las que hacen cumplir el I1: `borrarConfirmada`
 * y `borrarArchivo` responden `false` si la regla no se cumple, sea quien sea el que lo pida.
 */
export interface AlmacenOperaciones {
  abrir(): Promise<InfoApertura>;
  agregar(op: NuevaOperacion): Promise<OperacionLocal>;
  obtener(opId: string): Promise<OperacionLocal | null>;
  listar(filtro?: FiltroOperaciones): Promise<OperacionLocal[]>;
  /** Una CONFIRMADA no retrocede: un acuse tardío no la devuelve a la cola. */
  actualizar(ops: OperacionLocal[]): Promise<void>;
  borrarConfirmada(opId: string): Promise<boolean>;

  guardarArchivo(datos: Uint8Array, meta: MetaArchivo): Promise<ArchivoLocal>;
  leerArchivo(sha256: string): Promise<Uint8Array | null>;
  obtenerArchivo(sha256: string): Promise<ArchivoLocal | null>;
  listarArchivos(): Promise<ArchivoLocal[]>;
  marcarArchivo(sha256: string, cambio: CambioArchivo): Promise<void>;
  /**
   * Niega el borrado si alguna operación no CONFIRMADA lo referencia o, si es una captura, si no está
   * subida y vista en una bajada posterior.
   */
  borrarArchivo(sha256: string): Promise<boolean>;

  kvLeer<T>(clave: string): Promise<T | null>;
  kvEscribir(clave: string, valor: unknown): Promise<void>;

  /** Bytes libres, o null si el entorno no lo puede saber. */
  espacioLibre(): Promise<number | null>;
  ilegibles(): Promise<number>;
}

export interface OpcionesPurga {
  conjunto?: string;
  /** Sólo filas de una generación anterior (barrido tras snapshot). */
  generacion_menor_que?: number;
  /** Casos con trabajo pendiente: sus filas se quedan (I6). */
  excepto_casos?: string[];
  caso_id?: string;
}

export interface AlmacenLectura {
  /** Aplica una página. Una versión más vieja que la guardada se ignora. `op` D/DELETE/BORRAR elimina. */
  lecturaAplicar(usuario: string, conjunto: string, cambios: CambioBajada[], generacion: number, ahoraMs: number): Promise<void>;
  lecturaConsultar(usuario: string, filtro?: { conjunto?: string; entidad?: string; caso_id?: string }): Promise<FilaLectura[]>;
  lecturaObtener(usuario: string, entidad: string, id: string): Promise<FilaLectura | null>;
  lecturaPurgar(usuario: string, opciones: OpcionesPurga): Promise<number>;
  /**
   * Conjuntos con lecturas que estaban en disco y no se pudieron abrir. Se informan una vez: quien
   * pregunta reinicia su cursor. Electron lo resuelve en su propio proceso y no lo implementa.
   */
  conjuntosDanados?(usuario: string): Promise<string[]>;
}

export type AlmacenSync = AlmacenOperaciones & AlmacenLectura;

/** Un caso es un proceso: `proceso` es como lo publica ms-hr, `caso` el nombre del contrato. */
export const ENTIDADES_CASO: readonly string[] = ['caso', 'proceso'];

export function casoDeCambio(c: CambioBajada): string | null {
  const v = c.datos?.['caso_id'];
  // El servidor devuelve en `caso_id` el id local con que nació el caso; las hijas traen el mismo.
  if (ENTIDADES_CASO.includes(c.entidad)) return v === null || v === undefined ? c.id : String(v);
  return v === null || v === undefined ? null : String(v);
}

export function esBorradoServidor(op: string): boolean {
  return ['D', 'DELETE', 'BORRAR', 'TOMBSTONE'].includes(String(op).toUpperCase());
}
