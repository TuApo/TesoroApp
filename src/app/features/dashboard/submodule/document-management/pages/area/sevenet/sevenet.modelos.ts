/**
 * Contrato de ms-sevenet (`/api/v1/sevenet/**`, JSON snake_case). Formas tomadas de los DTO reales
 * (ms-sevenet: consulta/Dtos.java, NodoDto, comun/Pagina, auditoria/PaquetesService, mapeo/MapeoController,
 * docling/DoclingController) y de microservices/docs/sevenet/PLAN-INTEROP-SEVENET.md §4. Los documentos
 * siguen en Sevenet: aquí solo viajan metadatos calculados en `sevenet_tuapo` y, bajo demanda, el PDF.
 */

export type Origen = 'SEVENET' | 'TUAPO';
export type FaseSevenet = 'gestion' | 'central' | 'historico';

/** Página por keyset ya normalizada. En el cable llega como `{items, siguiente_cursor, limite, total}`. */
export interface PaginaSv<T> {
  items: T[];
  siguiente: string | null;
  total?: number | null;
}

/** Error de ms-sevenet: `{status, error, mensaje, ruta, momento}`. */
export interface ErrorSevenet { status?: number; error?: string; mensaje?: string; ruta?: string; momento?: string; }

export interface CorridaSevenet {
  id: number; respaldo: string; tipo: string; estado: string; nodos: number | null; documentos: number | null;
  iniciado_en: string; terminado_en: string | null; notas: string | null;
}
export interface EstadoSevenet {
  ultima_corrida: CorridaSevenet | null;
  ultima_corrida_ok: CorridaSevenet | null;
  respaldo: string | null;
  bd_replica: string | null;
  conteos: { nodos: number | null; carpetas: number | null; documentos: number | null; personas: number | null; personas_sevenet?: number | null;
    dependencias?: number | null; etiquetas_origen?: number | null } | null;
  docling: { habilitado: boolean; pendientes: number } | null;
  montaje: { ruta: string; disponible: boolean; detalle: string | null } | null;
  etl_en_curso: boolean;
  etl_corrida_id: number | null;
  origen: string;
}

/** Carpeta o documento de Sevenet (ítem de /arbol y /buscar). `tipo_tuapo` es el CÓDIGO del tipo TuApo mapeado. */
export interface NodoSevenet {
  id: number;
  id_padre: number | null;
  nombre: string;
  es_documento: boolean;
  fase: string | null;
  cedula: string | null;
  persona_nombre: string | null;
  tipo_sevenet: string | null;
  tipo_tuapo: string | null;
  tipo_tuapo_nombre: string | null;
  mapeo_estado: string | null;
  n_hijos: number | null;
  id_dependencia: number | null;
  dependencia: string | null;
  dependencia_nombre: string | null;
  empresa: string | null;
  fecha_documento: string | null;
  folios: number | null;
  imagenes: number | null;
  longitud: number | null;
  ext: string | null;
  fgraba: string | null;
  ruta_arbol: string | null;
  origen: 'SEVENET';
  /** «TUAPO» si el documento nació en TuApo y se guardó en Sevenet (p. ej. el ZIP_SEVENET de Incapacidades). */
  procedencia?: 'SEVENET' | 'TUAPO' | null;
}
export type DocumentoSevenet = NodoSevenet;

export interface IndiceValor { id_indice: number; nombre: string; rol: string | null; valor: string | null; valor_original?: string | null; }
export interface Etiqueta { id_archivo?: number; etiqueta: string; origen: 'SEVENET' | 'TUAPO' | 'IA' | 'USUARIO'; creado_por: string | null; creado_en: string | null; }
export interface MapeoCandidato {
  id: number; tipo_sevenet: string; empresa: string; tuapo_type_id: number | null; tuapo_type_codigo: string | null; tuapo_type_nombre: string | null;
  nivel: string | null; estado: string; relacion: string | null; confianza: number | null; metodo: string | null;
}
export interface PaqueteRef { id: number; clave: string; tipo: string; estado: string; estado_revision: string | null; tipo_confirmado: string | null; }
export interface PersonaRef { cedula: string; nombre_sevenet: string | null; en_tuapo: boolean | null; coincidencia: string | null; tuapo_nombre: string | null; }
export interface DoclingTrabajo { estado: string; paginas: number | null; tipo_ia: string | null; confianza_ia: number | null; coincide_con_sevenet: boolean | null; }

/** Detalle de un documento, ya PLANO (ms-sevenet lo ha servido plano y anidado en `documento`: el servicio unifica). */
export interface DocumentoSevenetDetalle extends NodoSevenet {
  nombre_original: string | null;
  finca: string | null;
  estado_trabajador: string | null;
  contrato: string | null;
  fmodifica: string | null;
  archivo_url: string | null;
  indices: IndiceValor[];
  etiquetas: Etiqueta[];
  /** El candidato que manda (aprobado, o el primero propuesto). */
  mapeo: MapeoCandidato | null;
  mapeo_candidatos: MapeoCandidato[];
  persona: PersonaRef | null;
  paquetes: PaqueteRef[];
  docling: DoclingTrabajo | null;
}

export interface FiltrosBusqueda {
  q?: string;
  cedula?: string;
  tipo?: string;
  dependencia?: number | null;
  fase?: string | null;
  desde?: string;
  hasta?: string;
}

export interface DocumentoBreve {
  id: number; nombre: string; fecha_documento: string | null; fase: string | null; dependencia: string | null;
  folios: number | null; imagenes: number | null; origen: string;
}
export interface GrupoPersona {
  tipo_sevenet: string | null;
  tuapo_type_id: number | null;
  tuapo_type_codigo: string | null;
  tipo_tuapo_nombre: string | null;
  mapeo_estado: string | null;
  n_documentos: number;
  primera_fecha: string | null;
  ultima_fecha: string | null;
  documentos: DocumentoBreve[];
}
/** `persona` = fila de `sv_persona` (nombre_sevenet, coincidencia, en_tuapo, tuapo_nombre, tuapo_contratos…), o null. */
export interface ExpedienteSevenet {
  cedula: string;
  nombre: string | null;
  persona: Record<string, unknown> | null;
  n_documentos: number;
  grupos: GrupoPersona[];
  truncado: boolean;
}

/** Cobertura ya normalizada: por cédula, cuántos documentos de Sevenet tiene de cada tipo de TuApo (por código). */
export interface CoberturaSevenet {
  porCedula: Record<string, Record<string, number>>;
  /** tuapo_type_codigo → tuapo_type_id, para cruzar con las columnas de la matriz. */
  tipos: Record<string, number>;
  /** «propuesto» mientras ningún mapeo de tipos esté aprobado: lo de Sevenet se pinta como provisional. */
  mapeo: 'aprobado' | 'propuesto' | null;
}

/** Inventario normalizado (los conteos llegan como `n` o `n_documentos` según la versión de ms-sevenet). */
export interface ResumenSevenet {
  total_documentos: number;
  por_dependencia: { id_dependencia: number; codigo: string | null; nombre: string | null; empresa: string | null; n: number }[];
  por_fase: { fase: string; n: number }[];
  por_tipo: { tipo_sevenet: string; tipo_tuapo: string | null; mapeo_estado: string | null; n: number }[];
  por_anio: { anio: number | null; n: number }[];
  paquetes: { tipo: string; estado: string; n: number; n_documentos: number }[];
}
export type ConteoDependencia = ResumenSevenet['por_dependencia'][number];

export type EstadoPaquete = 'PENDIENTE' | 'EN_REVISION' | 'REVISADO' | 'OBSERVADO';
export interface PaqueteSevenet {
  id: number;
  clave: string;
  tipo: 'PERSONA' | 'LOTE';
  cedula: string | null;
  /** Nombre de la persona (ms-sevenet lo manda como `nombre` o `persona_nombre`). */
  nombre?: string | null;
  id_dependencia: number | null;
  dependencia?: string | null;
  fase: string | null;
  periodo: string | null;
  n_documentos: number;
  n_revisados: number;
  n_observados: number;
  estado: EstadoPaquete;
  asignado_a: string | null;
  revisado_por: string | null;
  revisado_en: string | null;
  observaciones: string | null;
  creado_en: string;
}
export type EstadoRevision = 'PENDIENTE' | 'OK' | 'OBSERVADO';
export interface DocumentoPaquete {
  id_archivo: number;
  nombre: string;
  cedula?: string | null;
  persona_nombre?: string | null;
  tipo_sevenet: string | null;
  tipo_tuapo?: string | null;
  tipo_tuapo_nombre?: string | null;
  mapeo_estado?: string | null;
  fase: string | null;
  fecha_documento: string | null;
  folios: number | null;
  estado_revision: EstadoRevision;
  tipo_confirmado: string | null;
  nota: string | null;
  revisado_por: string | null;
  revisado_en: string | null;
}
export interface EventoPaquete { id: number; id_archivo: number | null; accion: string; usuario: string | null; detalle: unknown; creado_en: string; }
export interface PaqueteDetalle { paquete: PaqueteSevenet; documentos: PaginaSv<DocumentoPaquete>; eventos: EventoPaquete[]; }
export interface FiltrosPaquetes { estado?: string | null; tipo?: string | null; q?: string; }
/** Cuerpo de /paquetes/generar (`modo` y `tipo` van en la query). */
export interface OpcionesGenerar {
  tipo: 'PERSONA' | 'LOTE';
  dependencia?: number | null;
  fase?: string | null;
  anio?: number | null;
  periodo?: string | null;
  cedulas?: string[] | null;
  limite?: number | null;
  incluir_existentes?: boolean | null;
}
export interface ResultadoGenerar {
  modo: 'simular' | 'aplicar';
  tipo: string;
  paquetes_nuevos: number;
  ya_existentes: number;
  documentos: number;
  documentos_agregados: number;
  ejemplos: string[];
}
/** Respuesta de revisar: la fila del documento y el paquete con sus contadores (lo que llegue). */
export interface ResultadoRevision { documento: Partial<DocumentoPaquete> | null; paquete: PaqueteSevenet | null; }

export type EstadoMapeo = 'PROPUESTO' | 'APROBADO' | 'RECHAZADO' | 'SIN_EQUIVALENTE';
export interface MapeoTipo {
  id: number;
  tipo_sevenet: string;
  empresa: string;
  tuapo_type_id: number | null;
  tuapo_type_codigo: string | null;
  tuapo_type_nombre: string | null;
  nivel: string | null;
  confianza: number | null;
  metodo: string | null;
  evidencia: unknown;
  estado: EstadoMapeo;
  relacion?: string | null;
  n_documentos: number | null;
  n_documentos_inventario?: number | null;
  revisado_por: string | null;
  revisado_en: string | null;
}
export interface ListaMapeo { items: MapeoTipo[]; puede_aprobar: boolean; }
export interface CambioMapeo {
  estado: EstadoMapeo;
  tuapo_type_id: number | null;
  tuapo_type_codigo: string | null;
  tuapo_type_nombre: string | null;
  nivel: string | null;
}

/** Tipo documental de TuApo (espejo `sv_tuapo_tipo` de ms-sevenet, o el árbol de ms-documents de respaldo). */
export interface TipoTuapo { id: number; codigo: string | null; nombre: string; padre_nombre: string | null; activo: boolean; }

export type EstadoMapeoDependencia = 'PROPUESTO' | 'APROBADO' | 'RECHAZADO';
/** Fila de `sv_mapeo_dependencia` + datos de la dependencia en Sevenet. */
export interface MapeoDependencia {
  id_dependencia: number;
  codigo_sevenet: string | null;
  nombre_sevenet: string | null;
  estado_sevenet: string | null;
  sede: string | null;
  empresa_sevenet: string | null;
  n_documentos: number | null;
  empresa_tuapo: string | null;
  oficina_tuapo: string | null;
  area_tuapo: string | null;
  /** AL = Apoyo Laboral, TA = Tu Alianza, null = las dos o ninguna. */
  temporal_tuapo: 'AL' | 'TA' | null;
  confianza: number | null;
  notas: string | null;
  estado: EstadoMapeoDependencia;
  evidencia: unknown;
  revisado_por: string | null;
  revisado_en: string | null;
}
export interface ListaMapeoDependencias { items: MapeoDependencia[]; puede_aprobar: boolean; }
export interface CambioDependencia {
  estado: EstadoMapeoDependencia;
  empresa_tuapo: string | null;
  oficina_tuapo: string | null;
  area_tuapo: string | null;
  temporal_tuapo: 'AL' | 'TA' | '' | null;
  nota: string | null;
}

export interface EstadoDocling {
  habilitado: boolean;
  pendientes: number;
  total_trabajos?: number;
  por_estado?: Record<string, number>;
  documentos_sevenet?: number;
  nota?: string | null;
}
export type SimulacionDocling = Record<string, unknown>;
