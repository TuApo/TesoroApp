/**
 * Tipos del submódulo Realidad Virtual (ms-vr, `/api/v1/vr`). Fuente de verdad:
 * `microservices/docs/realidad-virtual/CONTRATO-VR.md`. ms-vr responde en snake_case,
 * así que los nombres de campo van tal cual llegan por la red: renombrar uno aquí rompe
 * la pantalla en silencio.
 *
 * Las formas de las respuestas de la tablet (§10) que el contrato no detalla están
 * propuestas en la sección «Cambios» del contrato; si el backend las cambia, se cambian aquí.
 */

/** §4 — lo que el visor reporta en cada latido. */
export type EstadoVisor =
  | 'boot' | 'pairing' | 'idle_ready' | 'menu_mode' | 'menu_area' | 'pin' | 'assigned'
  | 'consent' | 'tutorial' | 'activity' | 'paused' | 'sickness_check' | 'report' | 'game' | 'error';

export type ModoVr = 'Train' | 'Exam' | 'Mixed' | 'Cargo';
export type AreaVr = 'Cultivo' | 'Poscosecha' | 'All';
export type EstadoSesion = 'ASIGNADA' | 'EN_CURSO' | 'COMPLETADA' | 'ABORTADA' | 'RECHAZADA' | 'EXPIRADA';
export type NivelVr = 'NoAptoTodavia' | 'Aprendiz' | 'Operario' | 'Experto';
export type Mareo = 'bien' | 'regular' | 'mal';

/** §6 — comandos que la tablet puede pedir para una sesión. */
export type TipoComando =
  | 'start_session' | 'replay_instruction' | 'skip_activity' | 'pause' | 'resume'
  | 'end_session' | 'abort_session' | 'reset_for_next' | 'identify' | 'set_config';

/**
 * ENVIADO = encolado; SIN_CONFIRMAR = ENVIADO hace más de 30 s sin `command_ack`;
 * VENCIDO = nadie lo confirmó en 20 min o la sesión terminó (lo marca ms-vr).
 */
export type EstadoComando = 'ENVIADO' | 'EJECUTADO' | 'RECHAZADO' | 'SIN_CONFIRMAR' | 'VENCIDO';

/** §10 — alertas que la tablet resalta. */
export type TipoAlerta =
  | 'sin_latido' | 'bateria_baja' | 'visor_quitado' | 'quieta_repetido' | 'mareo'
  | 'error_critico' | 'comando_sin_confirmar' | 'discrepancia';

export interface AlertaVr {
  tipo: TipoAlerta;
  mensaje?: string | null;
  t?: string | null;
  activity_id?: string | null;
}

export interface SalaVr {
  id: number;
  nombre: string;
}

/** Lo mínimo de la sesión activa que viaja con cada tarjeta de visor. */
export interface SesionEnVisor {
  id: string;
  estado: EstadoSesion;
  modo: ModoVr;
  area: AreaVr | null;
  persona_nombre: string | null;
  persona_etiqueta: string | null;
  actividades_total: number;
  actividades_hechas: number;
  iniciada_en: string | null;
}

export interface VisorVr {
  id: number;
  device_id: string;
  nombre: string;
  color: string;
  sala_id: number | null;
  sala_nombre?: string | null;
  /** Estado del emparejamiento (no el del §4). */
  estado_registro: 'PENDIENTE' | 'ACTIVO' | 'REVOCADO';
  modelo?: string | null;
  app_version?: string | null;
  ultimo_latido: string | null;
  battery: number | null;
  charging: boolean | null;
  headset_on: boolean | null;
  state: EstadoVisor | null;
  detalle?: string | null;
  session_id: string | null;
  activity_id: string | null;
  time_left_s: number | null;
  wifi_rssi?: number | null;
  pending_messages?: number | null;
  sesion: SesionEnVisor | null;
  alertas: AlertaVr[];
}

export interface PersonaVr {
  id: number | string;
  tipo_doc: string | null;
  numero_documento: string | null;
  nombres: string;
  apellidos: string | null;
  oficina?: string | null;
  vacante?: string | null;
  /** true = registrada solo en db_vr (`sin_vincular_hr`). */
  invitado: boolean;
}

export interface NuevaPersonaInvitada {
  tipo_doc: string;
  numero_documento: string;
  nombres: string;
  apellidos: string;
}

export interface NuevaSesion {
  visor_id: number;
  persona_id?: number | string;
  numero_documento?: string;
  modo: ModoVr;
  area: AreaVr | null;
  actividades?: string[];
  cultivo_difficulty?: 1 | 2 | 3;
}

/** §5.4 ModuleResult. */
export interface ResultadoModulo {
  activity_id: string;
  /** Lo manda ms-vr (catálogo de actividades); si falta, se usa el catálogo local. */
  nombre?: string | null;
  graded: boolean;
  correct: number;
  total: number;
  errors: number;
  drops: number;
  regrabs: number;
  seconds: number;
  max_seconds: number;
  not_attempted: number;
  critical: boolean;
  timed_out?: boolean;
  skipped_by_command?: boolean;
}

/** §5.4 CargoResult. */
export interface ResultadoCargo {
  cargo_id: string;
  cargo: string;
  seconds: number;
  calidad: number;
  errores: number;
  fin_tiempo: boolean;
  nota_tiempo: number;
  nota_calidad: number;
  nota: number;
  habilidades: string[];
}

/** Progreso en vivo por actividad (lo arma ms-vr con los eventos). */
export interface ProgresoActividad {
  activity_id: string;
  nombre?: string | null;
  estado: 'pendiente' | 'en_curso' | 'terminada' | 'saltada';
  correct: number;
  errors: number;
  drops: number;
  regrabs: number;
  idle_nudges: number;
  planned_items: number | null;
  seconds: number | null;
  max_seconds: number | null;
  critical: boolean;
}

export interface ComandoVr {
  comando_id: number;
  tipo: TipoComando;
  estado: EstadoComando;
  motivo?: string | null;
  creado_en: string;
  confirmado_en?: string | null;
  /** ms-vr ya lo marca (ENVIADO hace > 30 s); la tablet también lo calcula. */
  sin_confirmar?: boolean;
}

/** GET /actividades. */
export interface ActividadCatalogo {
  id: string;
  nombre: string;
  area: string | null;
  dimension?: string | null;
  graded?: boolean;
}

export interface Dimensiones {
  conocimiento: number;
  visual: number;
  procedimiento: number;
  velocidad: number;
  destreza: number;
}

export interface ResultadoSesion {
  /** Nota oficial (servidor, §7). */
  total: number;
  /** Nota que calculó el visor, para auditar. */
  total_visor: number | null;
  discrepancia: boolean;
  nivel: NivelVr;
  estrellas: number;
  error_critico: boolean;
  /** -1 = sin datos en esa dimensión. */
  dimensiones: Dimensiones;
  modulos: ResultadoModulo[];
  cargos: ResultadoCargo[];
  duracion_s: number | null;
  reglas_version: string | null;
  aprobado: boolean;
}

export interface CertificadoVr {
  id: number;
  codigo: string;
  vigente: boolean;
  anulado_motivo?: string | null;
  emitido_en: string;
}

export interface SesionVr {
  id: string;
  visor_id: number | null;
  visor_nombre: string | null;
  persona: PersonaVr | null;
  persona_etiqueta: string | null;
  origen: 'TABLET' | 'VISOR';
  modo: ModoVr;
  area: AreaVr | null;
  actividades: string[];
  cultivo_difficulty: number | null;
  estado: EstadoSesion;
  creada_en: string;
  iniciada_en: string | null;
  terminada_en: string | null;
  iniciada_por: string | null;
  actividad_actual: string | null;
  time_left_s: number | null;
  pausada: boolean;
  sickness: Mareo | null;
  progreso: ProgresoActividad[];
  comandos: ComandoVr[];
  alertas: AlertaVr[];
  resultado: ResultadoSesion | null;
  certificado: CertificadoVr | null;
}

/** Fila del historial (GET /sesiones, paginado en servidor). */
export interface SesionResumen {
  id: string;
  creada_en: string;
  visor_id: number | null;
  visor_nombre: string | null;
  persona_id: number | string | null;
  persona_nombre: string | null;
  numero_documento: string | null;
  origen: 'TABLET' | 'VISOR';
  modo: ModoVr;
  area: AreaVr | null;
  estado: EstadoSesion;
  total: number | null;
  nivel: NivelVr | null;
  aprobado: boolean | null;
  discrepancia: boolean;
  codigo_candidato: string | null;
}

export interface Pagina<T> {
  filas: T[];
  total: number;
}

export interface FiltroHistorial {
  desde?: string;
  hasta?: string;
  persona?: string;
  visor?: number | null;
  modo?: ModoVr | '';
  estado?: EstadoSesion | '';
  aprobado?: '' | 'true' | 'false';
  page: number;
  size: number;
}

/** Línea de tiempo (GET /sesiones/{id}/eventos y evento SSE `evento`). */
export interface EventoVr {
  id: number;
  seq: number | null;
  t: string;
  session_id: string | null;
  visor_id: number | null;
  tipo: string;
  datos: Record<string, any>;
}

export interface RecordJuego {
  juego: string;
  player_name: string;
  score: number;
  correct: number;
  errors: number;
  best_streak: number;
  seconds: number;
  visor_nombre: string | null;
  t: string;
}

/** §9 — GET /candidatos/{numero_documento}/resumen. */
export interface ResumenCandidatoVr {
  certificado_vigente: boolean;
  nivel: NivelVr | null;
  total: number | null;
  fecha: string | null;
  sesiones: number;
  ultimo_informe_url: string | null;
  certificado_url: string | null;
}

export interface EmparejarVisor {
  codigo: string;
  nombre: string;
  color: string;
  sala_id: number | null;
}

/** Eventos del SSE `/eventos/stream`. */
export type EventoStream =
  | { nombre: 'visor'; datos: VisorVr }
  | { nombre: 'sesion'; datos: SesionVr }
  | { nombre: 'evento'; datos: EventoVr }
  | { nombre: 'alerta'; datos: { visor_id: number | null; session_id: string | null; alerta: AlertaVr } };

export type EstadoConexion = 'conectando' | 'conectado' | 'reconectando' | 'cerrado';
