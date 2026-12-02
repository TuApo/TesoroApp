import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../../../../../environments/environment';
import { TurnosApiBase } from '@/app/core/turnos-api-base/turnos-api-base.service';

/**
 * Cliente de ms-turnos.
 *
 * <p>El servidor sirve snake_case (`tuapo.json.snake-case: true`), así que las interfaces lo
 * respetan tal cual. Renombrar a camelCase aquí obligaría a un mapeo por pantalla y, en
 * cuanto uno se olvide, el campo llega `undefined` sin que nada falle a la vista.
 */

// ── Oficinas y croquis ────────────────────────────────────────────────────────

export interface Oficina {
  id: string; sede_ref: string | null; sede_nombre: string | null;
  nombre: string; codigo: string; direccion: string | null; ciudad: string | null; telefono: string | null;
  hora_apertura: string | null; hora_cierre: string | null; dias_habiles: string;
  activa: boolean; ui_json: string | null;
  creado_en: string; actualizado_en: string;
  servicios: number; puntos: number; pantallas: number;
  tiene_croquis: boolean; cartel_codigo: string | null;
  /** Jefe de la oficina: a quien se le escala lo que nadie puede atender. */
  jefe_usuario_ref: string | null; jefe_usuario_nombre: string | null;
  /** Deja que otras oficinas atiendan sus turnos por videollamada. */
  acepta_remoto: boolean;
  /** Pidió apoyo hoy: desde cuándo, por qué y quién (null = no). */
  apoyo_solicitado_en: string | null; apoyo_motivo: string | null; apoyo_por: string | null;
}

export interface OficinaIn {
  nombre: string; codigo: string; sede_ref?: string | null; sede_nombre?: string | null;
  direccion?: string | null; ciudad?: string | null; telefono?: string | null;
  hora_apertura?: string | null; hora_cierre?: string | null; dias_habiles?: string;
  activa?: boolean; ui_json?: string | null;
  jefe_usuario_ref?: string | null; jefe_usuario_nombre?: string | null;
  acepta_remoto?: boolean;
}

export type TipoArea = 'RECEPCION' | 'MODULO' | 'VENTANILLA' | 'PUESTO' | 'OFICINA' | 'AREA_ATENCION' | 'SALA_ESPERA'
  | 'PASILLO' | 'BANO' | 'SALIDA' | 'ENTRADA' | 'ESCALERA' | 'ASCENSOR' | 'OTRO';
export type FormaArea = 'RECTANGULO' | 'REDONDEADO' | 'CIRCULO' | 'POLIGONO';

export interface Area {
  id: string; oficina_id?: string; croquis_id?: string | null;
  nombre: string; codigo: string | null; tipo: TipoArea;
  x: number; y: number; ancho: number; alto: number; rotacion: number;
  forma: FormaArea; puntos_json: string | null;
  color: string | null; icono: string | null;
  referencia: string | null; piso: string | null; descripcion: string | null;
  orden: number; activa: boolean;
  /** Personas que atienden aquí (0 = no es puesto) y si la atención es móvil (apoyo). */
  capacidad: number; movil: boolean;
  /** Servicios que se atienden aquí (solo lectura). */
  servicios?: string[];
  /** Puestos que nacieron de esta área (solo lectura). */
  puestos?: PuestoDeArea[];
}

export interface PuestoDeArea {
  id: string; nombre: string; tipo: 'FIJO' | 'MOVIL'; indice: number; activo: boolean;
  usuario_ref: string | null; usuario_nombre: string | null;
}

/** Elemento decorativo del croquis (pared, puerta, sillas, texto, flecha…); vive en elementos_json. */
export interface ElementoCroquis {
  id: string;
  tipo: 'PARED' | 'PUERTA' | 'VENTANA' | 'SILLA' | 'TEXTO' | 'FLECHA' | 'ICONO' | 'MESA' | 'PLANTA' | 'MOSTRADOR'
    /** Cámara de vigilancia: posición en planta + orientación; su perspectiva se previsualiza en 3D. */
    | 'CAMARA'
    /** Objeto 3D arbitrario cargado por URL (glTF/GLB de APIs públicas CC0). El 2D lo dibuja como ICONO. */
    | 'MODELO3D'
    /** Equipo (computador/activo) colocado en el plano; se colorea por su estado en vivo (monitoreo). */
    | 'EQUIPO'
    /** Lámpara: ilumina en 3D y puede parpadear (también se enciende al llamar un turno en su área). */
    | 'LUZ'
    | 'ARCHIVADOR' | 'ESTANTE' | 'SOFA'
    /** Televisor o pantalla (el turnero de la sala, por ejemplo). */
    | 'PANTALLA';
  x: number; y: number; ancho: number; alto: number; rotacion: number;
  texto?: string; color?: string; grosor?: number; icono?: string; tamano?: number;
  /** Sillas: cuántas van pegadas en el módulo (1 a 4). */
  cantidad?: number;
  // ── Campos 3D (opcionales; el dibujo 2D los ignora, el backend los guarda tal cual) ──
  /** Altura real del objeto en metros (paredes, mostradores, modelos). Si falta, hay un valor por tipo. */
  alto3d?: number;
  /** Elevación de la base sobre el piso, en metros (para colgar cámaras o repisas). */
  z?: number;
  /** URL de un modelo glTF/GLB (APIs públicas CC0) para tipo MODELO3D. */
  modelo?: string;
  /** Clave del catálogo de objetos de oficina (escritorio, silla-giratoria, pc, impresora…). */
  catalogo?: string;
  /** Solo EQUIPO: id del endpoint de ms-assets al que está ligado este objeto (estado en vivo). */
  ref?: string;
  // ── Solo CAMARA ──
  /** Campo de visión horizontal en grados (por defecto 70). */
  fov?: number;
  /** Alcance visible de la cámara en metros (por defecto 8). */
  alcance?: number;
  /** Inclinación vertical de la cámara en grados: 0 = horizontal, negativo = mirando al piso. */
  inclinacion?: number;
  // ── Muebles como activos ──
  /** Ficha de activo fijo del mueble (código/placa, estado, responsable…). null/ausente = no es activo. */
  activo?: ActivoCroquis | null;
  // ── Solo LUZ ──
  luz_modo?: ModoLuz;
  /** Intensidad de 0 a 1 (por defecto 0,7). */
  intensidad?: number;
  /** No se mueve con el ratón (paredes ya ubicadas, por ejemplo). */
  bloqueado?: boolean;
}

export type ModoLuz = 'FIJA' | 'PARPADEO' | 'RESPIRA' | 'APAGADA';
export type EstadoActivo = 'BUENO' | 'REGULAR' | 'DANADO' | 'BAJA';

/**
 * Ficha de activo de un mueble del plano. Vive dentro del croquis (elementos_json): no depende
 * de ningún otro servicio. `ref` queda para ligarlo al inventario corporativo (ms-assets)
 * cuando exista; el código es el que se pega en la placa del mueble.
 */
export interface ActivoCroquis {
  codigo: string;
  categoria: string;
  estado: EstadoActivo;
  responsable?: string | null;
  marca?: string | null;
  serial?: string | null;
  valor?: number | null;
  fecha_compra?: string | null;
  notas?: string | null;
  ref?: string | null;
}

/**
 * Datos de un área que el backend no tiene como columna y viajan en elementos_json
 * (`areas_meta[id]`): hacia dónde va una escalera o un ascensor y si el área se ilumina en
 * el televisor cuando llaman a alguien a ella.
 */
export interface MetaArea {
  sentido?: 'SUBE' | 'BAJA' | 'AMBOS';
  /** Piso al que lleva (id de PisoCroquis). */
  conecta_piso?: string | null;
  /** false = el turnero no la resalta con luz al llamar (por defecto sí). */
  luz_llamado?: boolean;
}

/** Un piso del croquis: su propio lienzo y sus propios elementos. Las áreas llevan `piso`. */
export interface PisoCroquis {
  id: string; nombre: string; ancho: number; alto: number; elementos: ElementoCroquis[];
  /** Altura libre del piso en metros (para el 3D; por defecto 2.7). */
  altura3d?: number;
  /** Nivel del piso: 0 = planta baja, 1 = primer piso, -1 = sótano. Decide si una escalera sube o baja. */
  nivel?: number;
}

/** Formato de elementos_json. v1 = array plano (un piso). v2 = pisos. v3 = pisos con datos 3D. */
export interface ElementosJson { v: 2 | 3; pisos: PisoCroquis[]; areas_meta?: Record<string, MetaArea>; }

export interface Croquis {
  id: string; oficina_id: string; nombre: string; version: number;
  ancho: number; alto: number; escala_cm_px: number | null;
  fondo_color: string | null; fondo_imagen_url: string | null; elementos_json: string | null;
  publicado: boolean; publicado_en: string | null; creado_en: string; actualizado_en: string;
  areas: Area[];
}

export interface CroquisIn {
  nombre?: string; ancho?: number; alto?: number; escala_cm_px?: number | null;
  fondo_color?: string | null; fondo_imagen_url?: string | null; elementos_json?: string | null;
  areas?: Partial<Area>[]; nueva_version?: boolean;
}

export interface Punto {
  id: string; oficina_id: string; area_id: string | null; area_nombre: string | null;
  area_tipo: TipoArea | null; area_piso: string | null;
  nombre: string; codigo: string | null; orden: number; activo: boolean;
  /** FIJO|MOVIL · posición en el área · CROQUIS (lo administra el plano) | MANUAL */
  tipo: 'FIJO' | 'MOVIL'; indice: number; origen: 'CROQUIS' | 'MANUAL';
  usuario_ref: string | null; usuario_nombre: string | null; ocupado_desde: string | null;
  servicios: string[];
}

export interface PuntoIn {
  nombre: string; codigo?: string | null; tipo?: 'FIJO' | 'MOVIL'; area_id?: string | null; orden?: number; activo?: boolean;
  servicios?: string[] | null;
}

export type PlantillaCartel = 'A4_VERTICAL' | 'A4_HORIZONTAL' | 'CARTA_VERTICAL' | 'MEDIA_CARTA' | 'ADHESIVO_10X15';

export interface Cartel {
  id: string; oficina_id: string; croquis_id: string | null;
  titulo: string; subtitulo: string | null; codigo_publico: string; plantilla: PlantillaCartel;
  mostrar_croquis: boolean; mostrar_qr: boolean; mostrar_servicios: boolean;
  instrucciones: string | null; pie: string | null; estilo_json: string | null;
  version: number; vigente: boolean; impreso_en: string | null; creado_en: string;
  url_qr: string; qr_data_uri: string | null;
}

export interface CartelIn {
  titulo?: string; subtitulo?: string | null; plantilla?: PlantillaCartel;
  mostrar_croquis?: boolean; mostrar_qr?: boolean; mostrar_servicios?: boolean;
  instrucciones?: string | null; pie?: string | null; estilo_json?: string | null; croquis_id?: string | null;
}

export interface ServicioEnCartel {
  nombre: string; prefijo: string; color: string | null; icono: string | null;
  area: string | null; referencia: string | null; piso: string | null; descripcion: string | null;
}

export interface CartelImprimible {
  cartel: Cartel; oficina: Oficina; croquis: Croquis | null; servicios: ServicioEnCartel[];
}

// ── Servicios y turnos ────────────────────────────────────────────────────────

export interface Servicio {
  id: string; oficina_id: string; area_id: string | null; area_nombre: string | null; area_referencia: string | null;
  nombre: string; descripcion: string | null; prefijo: string; color: string | null; icono: string | null;
  prioridad: number; tiempo_estimado_min: number; requiere_documento: boolean; requiere_cita: boolean;
  cupo_diario: number; hora_apertura: string | null; hora_cierre: string | null; dias_habiles: string | null;
  publico: boolean; orden: number; activo: boolean;
  en_espera: number; espera_estimada_min: number;
  /** Se puede pedir cita desde la web; y al dar turno se verifica el formulario de vacantes (aspirantes). */
  agendable: boolean; verificar_formulario: boolean;
  /** De qué proceso predeterminado del catálogo salió, si salió de uno. */
  plantilla_clave: string | null;
  /** Se atiende por videollamada desde otra oficina. */
  remoto: boolean;
}

/** Un proceso PREDETERMINADO del catálogo global ("¿para qué proceso viene?"). */
export interface ServicioPlantillaIn {
  clave?: string | null; nombre: string; descripcion?: string | null; prefijo: string; color?: string | null; icono?: string | null;
  prioridad?: number; tiempo_estimado_min?: number; requiere_documento?: boolean; verificar_formulario?: boolean;
  agendable?: boolean; publico?: boolean; remoto?: boolean; orden?: number; activo?: boolean;
}
export interface ServicioPlantilla extends ServicioPlantillaIn {
  id: string; clave: string; prioridad: number; tiempo_estimado_min: number; requiere_documento: boolean;
  verificar_formulario: boolean; agendable: boolean; publico: boolean; remoto: boolean; orden: number; activo: boolean;
}

export interface ServicioIn {
  nombre: string; descripcion?: string | null; prefijo: string; area_id?: string | null;
  color?: string | null; icono?: string | null; prioridad?: number; tiempo_estimado_min?: number;
  requiere_documento?: boolean; requiere_cita?: boolean; cupo_diario?: number;
  hora_apertura?: string | null; hora_cierre?: string | null; dias_habiles?: string | null;
  publico?: boolean; orden?: number; activo?: boolean;
  agendable?: boolean; verificar_formulario?: boolean; remoto?: boolean;
}

export type EstadoTurno = 'AGENDADO' | 'EN_ESPERA' | 'LLAMADO' | 'EN_ATENCION' | 'ATENDIDO' | 'NO_SE_PRESENTO'
  | 'CANCELADO' | 'TRANSFERIDO' | 'APLAZADO';

export interface Turno {
  id: string; oficina_id: string; servicio_id: string; servicio_nombre: string | null; servicio_color: string | null;
  fecha: string; numero: number; codigo: string; estado: EstadoTurno;
  prioridad: 'NORMAL' | 'PREFERENCIAL' | 'CITA'; canal: string;
  documento: string | null; nombre: string | null; telefono: string | null; correo: string | null;
  empresa_usuaria_ref: number | null; empresa_usuaria_nombre: string | null;
  punto_id: string | null; punto_nombre: string | null; punto_tipo: 'FIJO' | 'MOVIL' | null;
  /** Reserva de recepción: puesto y persona a quien se le guardó el turno. */
  asignado_punto_id: string | null; asignado_punto_nombre: string | null;
  asignado_usuario_ref: string | null; asignado_usuario_nombre: string | null;
  /** Enlace al registro de la persona en contratación. */
  persona_ref: string | null; persona_origen: string | null;
  atendido_por: string | null; atendido_por_nombre: string | null;
  area_id: string | null; area_nombre: string | null; area_referencia: string | null;
  creado_en: string; llamado_en: string | null; iniciado_en: string | null; finalizado_en: string | null;
  espera_seg: number | null; atencion_seg: number | null; llamadas: number;
  motivo: string | null; observaciones: string | null;
  /** Cita: fecha y hora acordadas y cuándo se anunció. */
  agendado_para: string | null; confirmado_en: string | null;
  /** Verificación del formulario de vacantes del aspirante. */
  formulario_estado: EstadoFormulario | null; formulario_paso: number | null; formulario_etiqueta: string | null;
  formulario_url: string | null; formulario_listo: boolean | null;
  /** Nadie disponible al registrarlo: quedó a cargo del jefe de la oficina (asignado_usuario_*). */
  escalado_en: string | null; escalado_motivo: string | null;
  /** Atendido por videollamada desde otra oficina (y desde cuál); estado de la videollamada. */
  remoto: boolean; atendido_desde_oficina_id: string | null; atendido_desde_oficina_nombre: string | null;
  video_estado: 'SOLICITADA' | 'EN_CURSO' | 'TERMINADA' | null;
  /** Cómo terminó la atención (catálogo) al FINALIZAR, y si volvió a la cola sin cerrarse (cuántas veces y por qué). */
  clasificacion: string | null; clasificacion_nombre: string | null;
  devuelto_en: string | null; devuelto_motivo: string | null; devoluciones: number;
  delante: number | null; espera_estimada_min: number | null;
}

/** Cómo terminó la atención: catálogo global editable por un administrador. */
export interface Clasificacion {
  id: string; clave: string; nombre: string; descripcion: string | null; color: string | null; icono: string | null;
  orden: number; activo: boolean;
}
export interface ClasificacionIn { clave?: string | null; nombre: string; descripcion?: string | null; color?: string | null; icono?: string | null; orden?: number | null; activo?: boolean | null; }
/** Una oficina que pidió apoyo hoy. */
export interface Apoyo { oficina_id: string; oficina_nombre: string; desde: string; motivo: string | null; por: string | null; en_espera: number; }

// ── Atención remota (videollamada desde otra oficina) ──
export interface TurnoRemoto { turno: Turno; oficina_nombre: string | null; oficina_codigo: string | null; oficina_ciudad: string | null; espera_seg: number; es_mi_oficina: boolean; }
export interface SenalVideo { tipo: 'offer' | 'answer' | 'ice' | 'lista' | 'colgar' | string; datos?: unknown; turno_id?: string; de?: 'agente' | 'persona'; }
export interface IceConfig { ice_servers: RTCIceServer[]; tiene_turn: boolean; }
export interface AtencionPersona {
  turno_id: string; codigo: string; fecha: string; estado: EstadoTurno; servicio_nombre: string | null; oficina_nombre: string | null;
  remoto: boolean; atendido_desde_oficina_nombre: string | null; atendido_por_nombre: string | null;
  iniciado_en: string | null; finalizado_en: string | null; video_estado: string | null;
}

// ── Transcripción en vivo de la atención remota (ms-turnos V12) ──
/** Quién habla. No se adivina: sale del canal de audio (micrófono propio = asesor, audio de la llamada = persona). */
export type Hablante = 'ASESOR' | 'PERSONA';
/** Token de un solo uso para conectar el navegador al STT en tiempo real (la llave nunca sale del servidor). */
export interface TokenTranscripcion { token: string; url: string; modelo: string; idioma: string; sample_rate: number; }
/** Una frase confirmada, como se envía a guardar: `cliente_id` hace idempotente el reintento. */
export interface LineaTranscripcionIn { cliente_id: string; hablante: Hablante; texto: string; inicio_ms: number; fin_ms: number | null; }
/** Una frase guardada (tiempos en ms desde el inicio de la transcripción del turno). */
export interface LineaTranscripcion { id: number; hablante: Hablante; texto: string; inicio_ms: number; fin_ms: number | null; cliente_id?: string | null; }
export type TipoTema = 'DATO' | 'TRAMITE' | 'ALERTA' | 'PREGUNTA';
/** Claves del catálogo de módulos que comparten backend y front (la ruta la resuelve el front). */
export type ClaveModulo = 'pipeline' | 'formulario-vacantes' | 'documentos' | 'afiliaciones' | 'incapacidades' | 'nomina-formas-pago'
  | 'nomina-desprendibles' | 'tesoreria' | 'carnet' | 'juridico' | 'soporte' | 'reuniones';
/** Un tema que sale de lo conversado cruzado con la ficha de la persona. */
export interface TemaConversacion {
  clave: string; titulo: string; tipo: TipoTema; resumen: string | null;
  campo?: string | null; valor_ficha?: string | null; valor_dicho?: string | null;
  hablante?: Hablante | null; at_ms?: number | null; cita?: string | null;
  modulo?: ClaveModulo | null; accion?: string | null;
}
export interface AnalisisConversacion {
  resumen: string | null; temas: TemaConversacion[]; modelo?: string | null; actualizado_en: string | null; error?: string | null;
}
export interface TranscripcionTurno { lineas: LineaTranscripcion[]; analisis: AnalisisConversacion | null; }

export type EstadoFormulario = 'NO_REGISTRADO' | 'SIN_LLENAR' | 'PARCIAL' | 'COMPLETO' | 'NO_APLICA' | 'DESCONOCIDO';

/** Lo que contratación sabe del formulario de una persona (recepción lo consulta al encontrarla). */
export interface LecturaFormulario {
  documento: string; estado: EstadoFormulario; paso: number | null; completo: boolean | null; listo: boolean;
  etiqueta: string; nombre: string | null; telefono: string | null; correo: string | null; url: string | null;
}

export interface TomarTurnoIn {
  servicio_id: string; prioridad?: string; canal?: string;
  documento?: string | null; nombre?: string | null; telefono?: string | null; correo?: string | null;
  empresa_usuaria_ref?: number | null; empresa_usuaria_nombre?: string | null; observaciones?: string | null;
  /** Recepción: reservar para un puesto (quién lo atiende) y enlazar la persona encontrada. */
  asignado_punto_id?: string | null; persona_ref?: string | null; persona_origen?: string | null;
  /** Área destino distinta de la del servicio. */
  area_id?: string | null;
}

/** Una persona encontrada en contratación (mismo buscador que el pipeline). */
export interface PersonaContratacion {
  id: number; numero_documento: string; nombre: string | null;
  primer_nombre: string | null; segundo_nombre: string | null; primer_apellido: string | null; segundo_apellido: string | null;
  email: string | null; celular: string | null; whatsapp: string | null; oficina: string | null;
  proceso_id: number | null; contratado: number | null; vacante_cargo: string | null; vacante_empresa: string | null;
  vacante_finca: string | null; codigo_contrato: string | null; contrato_activo: number | null; documentos: number;
}

export interface Tiquete {
  turno: Turno; oficina_nombre: string; oficina_codigo: string; servicio_nombre: string;
  area_nombre: string | null; area_referencia: string | null; mensaje: string; url_seguimiento: string;
  /** Si nadie podía atender: a quién se escaló y por qué. */
  escalado_a: string | null; escalado_motivo: string | null;
}

export interface ResumenServicio {
  servicio_id: string; servicio: string; prefijo: string;
  emitidos: number; atendidos: number; ausentes: number; cancelados: number; en_espera: number;
  espera_prom_seg: number | null; atencion_prom_seg: number | null; espera_max_seg: number | null;
}

export interface Cola {
  oficina_id: string; oficina_nombre: string; fecha: string;
  en_espera: Turno[]; en_curso: Turno[]; por_servicio: ResumenServicio[];
  puestos_abiertos: number; generado_en: string;
}

export interface ResumenAsesor {
  usuario_ref: string; usuario: string; atendidos: number; atencion_prom_seg: number | null; atencion_total_seg: number;
}
export interface ResumenHora { hora: number; emitidos: number; espera_prom_seg: number | null; }

export interface Tablero {
  oficina_id: string; desde: string; hasta: string;
  por_servicio: ResumenServicio[]; por_asesor: ResumenAsesor[]; por_hora: ResumenHora[];
}

export interface EstadoAtencion {
  oficina_id: string | null; oficina_nombre: string | null;
  punto_id: string | null; punto_nombre: string | null;
  turno_actual: Turno | null; siguiente: Turno | null;
  en_espera: number; atendidos_hoy: number; atencion_prom_seg: number | null;
  /** Segundos que lleva esperando quien más lleva; alimenta el semáforo. */
  espera_max_seg: number | null;
  /** true si no hay puesto abierto y los datos son de la oficina preferida. */
  sin_puesto: boolean;
  /** Mi jornada ("estoy en turno"): área, puesto y desde cuándo; null si no he iniciado turno. */
  jornada: Jornada | null;
  /** Indicadores de la oficina: siendo atendidos ahora, asesores en turno, esperando por videollamada en otras oficinas. */
  en_atencion: number; asesores_en_turno: number; cola_remota: number;
  /** Oficinas que pidieron apoyo hoy (la propia incluida). */
  apoyos: Apoyo[];
}

// ── Equipos por área, horarios y jornadas ──
export interface Jornada {
  id: string; oficina_id: string; area_id: string | null; area_nombre: string | null;
  punto_id: string | null; punto_nombre: string | null; origen: 'MANUAL' | 'HORARIO';
  inicio: string; fin_programado: string | null;
}
export interface PuntoMini { id: string; nombre: string; tipo: 'FIJO' | 'MOVIL'; usuario_ref: string | null; usuario_nombre: string | null; }
export interface Miembro { usuario_ref: string; usuario_nombre: string | null; }
export interface EnTurno {
  usuario_ref: string; usuario_nombre: string | null; area_id: string | null; area_nombre: string | null;
  punto_id: string | null; punto_nombre: string | null; origen: 'MANUAL' | 'HORARIO'; inicio: string; fin_programado: string | null;
}
export interface AreaEquipo {
  id: string; nombre: string; tipo: TipoArea; piso: string | null; referencia: string | null; movil: boolean; capacidad: number;
  roles: string[]; miembros: Miembro[]; en_turno: EnTurno[]; puntos: PuntoMini[]; servicios: string[]; en_espera: number;
}
export interface HorarioIn {
  area_id?: string | null; punto_id?: string | null; usuario_ref?: string | null; usuario_nombre?: string | null; rol?: string | null;
  dias: string; hora_inicio: string; hora_fin: string; auto_abrir?: boolean; activo?: boolean;
}
export interface Horario extends HorarioIn {
  id: string; oficina_id: string; area_nombre: string | null; punto_nombre: string | null;
  auto_abrir: boolean; activo: boolean; vigente_ahora: boolean; proximo_inicio: string | null;
}
export interface MiArea { id: string; nombre: string; tipo: TipoArea; piso: string | null; movil: boolean; por: 'ROL' | 'MIEMBRO' | 'ADMIN' | 'ABIERTA'; puntos: PuntoMini[]; }
export interface MisAreas { areas: MiArea[]; jornada: Jornada | null; horario_vigente: Horario | null; proximo_horario: Horario | null; }

// ── Agenda de citas ──
export interface AgendaConfigIn {
  servicio_id?: string | null; dias?: string; hora_inicio?: string; hora_fin?: string; minutos_cita?: number; cupo_por_franja?: number;
  anticipacion_min_horas?: number; anticipacion_max_dias?: number; activo?: boolean;
}
export interface AgendaConfig {
  id: string; oficina_id: string; servicio_id: string | null; servicio_nombre: string | null; dias: string;
  hora_inicio: string; hora_fin: string; minutos_cita: number; cupo_por_franja: number;
  anticipacion_min_horas: number; anticipacion_max_dias: number; activo: boolean;
}
export interface Franja { inicio: string; hora: string; cupo: number; ocupadas: number; disponible: boolean; motivo: string | null; }
export interface Disponibilidad { fecha: string; servicio_id: string; atiende: boolean; mensaje: string | null; franjas: Franja[]; }
export interface AgendarIn {
  servicio_id: string; fecha_hora: string; documento?: string | null; nombre?: string | null; telefono?: string | null; correo?: string | null;
  empresa_usuaria_nombre?: string | null; observaciones?: string | null; persona_ref?: string | null; persona_origen?: string | null;
}
export interface Cita {
  turno: Turno; oficina_nombre: string; oficina_codigo: string; direccion: string | null; servicio_nombre: string;
  area_nombre: string | null; area_referencia: string | null; agendado_para: string; url_seguimiento: string;
  formulario_url: string | null; mensaje: string;
}
export interface AgendaPublica {
  oficina_id: string; oficina_nombre: string; oficina_codigo: string; direccion: string | null; ciudad: string | null;
  servicios: Servicio[]; agenda_abierta: boolean; desde: string; hasta: string; dias: string;
}
/** Un usuario de la plataforma, como lo lista administración (para equipos y horarios). */
export interface UsuarioPlataforma { id: string; nombre: string; documento: string | null; correo: string | null; rol: string | null; }

export interface EventoTurno {
  id: number; tipo: string; de_estado: string | null; a_estado: string | null;
  usuario_nombre: string | null; punto_id: string | null; detalle: string | null; creado_en: string;
}

// ── Pantallas y piezas ────────────────────────────────────────────────────────

export type TipoMedia = 'IMAGEN' | 'VIDEO' | 'YOUTUBE' | 'VIMEO' | 'HTML' | 'CURSO' | 'TEXTO' | 'AUDIO';
/** Perifoneo: días ISO (1 = lunes … 7 = domingo) y franja horaria. */
export interface HorarioPieza { dias: number[]; desde: string; hasta: string; }
export type TipoAlcance = 'GLOBAL' | 'OFICINA' | 'SEDE' | 'EMPRESA' | 'EMPRESA_USUARIA' | 'CIUDAD';

export interface Alcance { id?: number; tipo: TipoAlcance; valor_ref: string | null; valor_nombre: string | null; }

export interface Media {
  id: string; tipo: TipoMedia; titulo: string; descripcion: string | null;
  url: string | null; archivo_nombre: string | null; mime: string | null; bytes: number | null;
  ancho: number | null; alto: number | null; duracion_seg: number; ajuste: 'CONTENER' | 'CUBRIR' | 'ESTIRAR';
  silenciado: boolean; curso_ref: string | null; curso_url: string | null;
  vigente_desde: string | null; vigente_hasta: string | null; activo: boolean; etiquetas: string | null;
  creado_en: string; creado_por_nombre: string | null; alcances: Alcance[];
  vigente: boolean; emisiones: number | null;
  /** AUDIO con voz: texto locutado, voz y audio generado; cama musical; perifoneo. */
  voz_texto: string | null; voz_id: string | null; voz_audio_id: string | null;
  cama_media_id: string | null; cama_volumen: number; es_cama: boolean;
  intervalo_min: number | null; horario_json: string | null;
}

export interface MediaIn {
  tipo?: TipoMedia; titulo: string; descripcion?: string | null; url?: string | null;
  duracion_seg?: number; ajuste?: string; silenciado?: boolean;
  curso_ref?: string | null; curso_url?: string | null;
  vigente_desde?: string | null; vigente_hasta?: string | null; activo?: boolean; etiquetas?: string | null;
  alcances?: Alcance[] | null;
  voz_texto?: string | null; voz_id?: string | null; cama_media_id?: string | null; cama_volumen?: number;
  es_cama?: boolean; intervalo_min?: number | null; horario_json?: string | null;
}

// ── Voz y locución (ElevenLabs) ────────────────────────────────────────────────

export interface VozDisponible {
  voz_id: string; nombre: string; categoria: string | null; idioma: string | null; acento: string | null;
  genero: string | null; edad: string | null; uso: string | null; descripcion: string | null; preview_url: string | null;
}
export interface VozSuscripcion {
  plan: string | null; estado: string | null; caracteres_usados: number; caracteres_limite: number;
  proximo_reinicio_unix: number; voces_limite: number; voces_usadas: number; puede_clonar: boolean;
}
export interface VozEstado {
  habilitada: boolean; suscripcion: VozSuscripcion | null; error_cuenta: string | null;
  audios_en_cache: number; caracteres_sintetizados: number; reutilizaciones: number; bytes_en_disco: number;
}
export interface VozAjustes {
  id: string | null; oficina_id: string | null; origen: 'PROPIO' | 'GLOBAL' | 'DEFECTO';
  voz_id: string | null; voz_nombre: string | null; modelo_llamado: string; modelo_locucion: string;
  estabilidad: number; similitud: number; estilo: number; velocidad: number;
  plantilla_llamado: string; plantilla_llamado_movil: string; cantar_con_voz: boolean;
  usar_nombre: boolean; musica_fondo_media_id: string | null; musica_fondo_titulo: string | null; musica_fondo_volumen: number; atenuar_volumen: number;
  actualizado_en: string | null;
}
export interface VozPublica { cantar_con_voz: boolean; usar_nombre: boolean; atenuar_volumen: number; musica_fondo_url: string | null; musica_fondo_volumen: number; }
/** Una frase del catálogo del turnero con su texto vigente y el audio (si existe) para la voz consultada. */
export interface VozFrase {
  clave: string; nombre: string; cuando: string; con_variables: boolean; rapida: boolean;
  texto: string; origen: 'PROPIO' | 'GLOBAL' | 'DEFECTO'; texto_defecto: string; ejemplo: string; audio: VozAudio | null;
}
export interface VozAjustesIn {
  oficina_id?: string | null; voz_id?: string | null; voz_nombre?: string | null; modelo_llamado?: string; modelo_locucion?: string;
  estabilidad?: number; similitud?: number; estilo?: number; velocidad?: number;
  plantilla_llamado?: string; plantilla_llamado_movil?: string; cantar_con_voz?: boolean;
  usar_nombre?: boolean; musica_fondo_media_id?: string | null; musica_fondo_volumen?: number; atenuar_volumen?: number;
}
export interface VozAudio {
  id: string; texto: string; voz_id: string; voz_nombre: string | null; modelo: string; uso: 'LLAMADO' | 'LOCUCION' | 'PRUEBA' | 'BIBLIOTECA'; clave: string | null;
  bytes: number; duracion_ms: number | null; caracteres: number; veces: number; creado_en: string; ultimo_uso: string | null;
  url: string; de_cache: boolean;
}
export interface VozModelo { id: string; nombre: string; para: string; }

export interface PlaylistItem { id: number; media_id: string; orden: number; duracion_seg: number | null; media: Media; }

export interface Playlist {
  id: string; nombre: string; descripcion: string | null; oficina_id: string | null;
  modo: 'SECUENCIAL' | 'ALEATORIO'; activa: boolean; creado_en: string;
  items: PlaylistItem[]; duracion_total_seg: number;
}

export interface PlaylistIn {
  nombre: string; descripcion?: string | null; oficina_id?: string | null; modo?: string; activa?: boolean;
  items?: { media_id: string; orden?: number; duracion_seg?: number | null }[] | null;
}

export interface Pantalla {
  id: string; oficina_id: string; oficina_nombre: string | null;
  nombre: string; codigo_publico: string; layout: 'TURNOS_MEDIA' | 'SOLO_TURNOS' | 'SOLO_MEDIA' | 'MEDIA_DESTACADO';
  orientacion: 'HORIZONTAL' | 'VERTICAL'; turnos_visibles: number;
  mostrar_reloj: boolean; mostrar_croquis: boolean; sonido: boolean; voz: boolean; voz_plantilla: string;
  tema: 'OSCURO' | 'CLARO' | 'CORPORATIVO'; estilo_json: string | null; servicios: string[]; activa: boolean;
  ultima_conexion: string | null; en_linea: boolean; creado_en: string; playlists: string[];
  url: string; qr_data_uri: string | null;
  /** Guion que le toca hoy y de dónde sale (PANTALLA|OFICINA|GLOBAL|NINGUNO). */
  diseno_nombre: string | null; diseno_origen: OrigenDiseno;
}

export interface PantallaIn {
  nombre: string; layout?: string; orientacion?: string; turnos_visibles?: number;
  mostrar_reloj?: boolean; mostrar_croquis?: boolean; sonido?: boolean; voz?: boolean; voz_plantilla?: string;
  tema?: string; estilo_json?: string | null; servicios?: string[] | null; activa?: boolean; playlists?: string[] | null;
}

export interface VistaPantalla {
  pantalla_id: string; nombre: string; layout: Pantalla['layout']; orientacion: Pantalla['orientacion'];
  tema: Pantalla['tema']; estilo_json: string | null; mostrar_reloj: boolean; mostrar_croquis: boolean;
  sonido: boolean; voz: boolean; voz_plantilla: string; turnos_visibles: number;
  oficina_id: string; oficina_nombre: string;
  en_curso: Turno[]; en_espera: Turno[]; piezas: Media[]; croquis: Croquis | null;
  diseno: DisenoResuelto | null;
  /** Cómo canta la voz en esta oficina: atenuación de publicidad y música de fondo. */
  voz_marca: VozPublica | null;
  /** Avisos vigentes para la pantalla, en orden (bloque y pantalla completa). */
  avisos: Aviso[];
  generado_en: string;
}

// ── Avisos en pantalla ─────────────────────────────────────────────────────────

export type ModoAviso = 'BLOQUE' | 'PANTALLA_COMPLETA';
export interface Aviso {
  id: string; oficina_id: string | null; titulo: string; texto: string | null; modo: ModoAviso; duracion_seg: number;
  color: string | null; icono: string | null; con_voz: boolean; voz_audio_id: string | null; audio_url: string | null;
  orden: number; intervalo_min: number | null; vigente_desde: string | null; vigente_hasta: string | null;
  activo: boolean; vigente: boolean; creado_en: string; actualizado_en: string;
}
export interface AvisoIn {
  oficina_id?: string | null; titulo: string; texto?: string | null; modo: ModoAviso; duracion_seg?: number;
  color?: string | null; icono?: string | null; con_voz?: boolean; orden?: number; intervalo_min?: number | null;
  vigente_desde?: string | null; vigente_hasta?: string | null; activo?: boolean;
}

// ── Diseñador de pantallas: vistas y guiones ───────────────────────────────────

export type TipoBloque = 'TURNO_LLAMADO' | 'LISTA_ATENCION' | 'LISTA_ESPERA' | 'PUBLICIDAD' | 'RELOJ'
  | 'TEXTO' | 'IMAGEN' | 'CROQUIS' | 'QR' | 'OFICINA' | 'LOGO' | 'NOTIFICACIONES';
export type Transicion = 'NINGUNA' | 'FUNDIDO' | 'DESLIZAR_IZQUIERDA' | 'DESLIZAR_ARRIBA' | 'ZOOM';
export type AlcanceGuion = 'PANTALLAS' | 'OFICINA' | 'GLOBAL';
export type OrigenDiseno = 'PANTALLA' | 'OFICINA' | 'GLOBAL' | 'NINGUNO';

/** Estilo común a todo bloque; los tamaños van en % de la altura del televisor. */
export interface EstiloBloque {
  fondo?: string | null; color?: string | null; radio?: number; relleno?: number; opacidad?: number;
  tamano?: number; alinear?: 'izquierda' | 'centro' | 'derecha'; sombra?: boolean; borde?: string | null; negrita?: boolean;
}
export interface Bloque {
  id: string; tipo: TipoBloque; x: number; y: number; w: number; h: number; z?: number;
  estilo?: EstiloBloque; props?: Record<string, unknown>;
}
export interface FondoVista {
  tipo: 'COLOR' | 'DEGRADADO' | 'IMAGEN'; color?: string; color2?: string; angulo?: number; url?: string | null; ajuste?: 'CUBRIR' | 'CONTENER';
}
export interface Vista {
  id: string; oficina_id: string | null; nombre: string; descripcion: string | null;
  orientacion: 'HORIZONTAL' | 'VERTICAL'; fondo: FondoVista | null; bloques: Bloque[]; activa: boolean;
  creado_en: string; actualizado_en: string; usada_por: string[];
}
export interface VistaIn {
  nombre: string; descripcion?: string | null; oficina_id?: string | null; orientacion?: string;
  fondo?: FondoVista | null; bloques: Bloque[]; activa?: boolean;
}
export interface Paso { vista_id: string; duracion_seg: number; transicion: Transicion; transicion_ms: number; }
export interface Guion {
  id: string; oficina_id: string | null; nombre: string; descripcion: string | null; alcance: AlcanceGuion;
  pasos: Paso[]; al_llamar_vista_id: string | null; al_llamar_seg: number; activo: boolean;
  pantallas: string[]; duracion_total_seg: number; creado_en: string; actualizado_en: string;
}
export interface GuionIn {
  nombre: string; descripcion?: string | null; oficina_id?: string | null; alcance: AlcanceGuion;
  pasos: Paso[]; al_llamar_vista_id?: string | null; al_llamar_seg?: number; activo?: boolean; pantallas?: string[] | null;
}
/** El diseño ya resuelto para una pantalla: guion, vistas y piezas de las listas que piden sus bloques. */
export interface DisenoResuelto {
  origen: OrigenDiseno; guion: Guion | null; vistas: Vista[]; playlists: Record<string, Media[]>;
  url_turno: string | null; firma: string;
}

export interface ReporteEmision { media_id: string; titulo: string; tipo: string; emisiones: number; segundos: number; }

// ── Casos y panel ─────────────────────────────────────────────────────────────

export interface Caso {
  id: string; usuario_ref: string; oficina_id: string | null; turno_id: string | null;
  turno_codigo: string | null; turno_estado: EstadoTurno | null;
  nombre: string; nombre_manual: boolean;
  documento: string | null; persona_nombre: string | null; telefono: string | null; correo: string | null;
  empresa_usuaria_ref: number | null; empresa_usuaria_nombre: string | null; motivo: string | null;
  estado: 'ABIERTO' | 'PAUSADO' | 'CERRADO'; color: string | null; fijado: boolean; orden: number;
  contexto_json: string | null; segundos_activo: number; activado_en: string | null;
  creado_en: string; actualizado_en: string; cerrado_en: string | null; resultado: string | null; notas: number;
}

export interface CasoIn {
  turno_id?: string | null; oficina_id?: string | null; nombre?: string | null;
  documento?: string | null; persona_nombre?: string | null; telefono?: string | null; correo?: string | null;
  empresa_usuaria_ref?: number | null; empresa_usuaria_nombre?: string | null; motivo?: string | null;
  color?: string | null; activar?: boolean;
}

export interface CasoPatch {
  nombre?: string | null; nombre_automatico?: boolean;
  documento?: string | null; persona_nombre?: string | null; telefono?: string | null; correo?: string | null;
  empresa_usuaria_ref?: number | null; empresa_usuaria_nombre?: string | null; motivo?: string | null;
  color?: string | null; fijado?: boolean; orden?: number; contexto_json?: string | null;
}

export interface Nota { id: number; texto: string; usuario_ref: string | null; usuario_nombre: string | null; creado_en: string; }
export interface CasoDetalle { caso: Caso; turno: Turno | null; notas: Nota[]; }

export interface Preferencia {
  usuario_ref: string; oficina_id: string | null; punto_id: string | null;
  panel_abierto: boolean; panel_alto: number; caso_activo_id: string | null; auto_llamar: boolean; sonido: boolean;
}

export interface Panel { preferencia: Preferencia; atencion: EstadoAtencion; casos: Caso[]; max_casos_abiertos: number; }

export interface Pagina<T> { content: T[]; total_elements: number; total_pages: number; number: number; size: number; }

// ── Reproductores y Nodo de Oficina ───────────────────────────────────────────

export type TipoReproductor = 'NAVEGADOR' | 'TV_VIEJO' | 'ANDROID_TV' | 'ANDROID_KIOSCO' | 'APPLE_TV' | 'CHROMECAST' | 'PC_HDMI';
export type ComandoPantalla = 'identificar' | 'recargar' | 'silenciar' | 'activar_audio' | 'aplicar_diseno';
export type EstadoReproductor = 'EN_LINEA' | 'INESTABLE' | 'CAIDA' | 'SIN_AUDIO' | 'ERROR';

export interface LatidoReproductor {
  reproductor_id: string; tipo: TipoReproductor; version: string; resolucion: string;
  vista_id: string | null; guion_id: string | null; paso: number | null; pieza_id: string | null; pieza_nombre: string | null;
  volumen: number; audio_desbloqueado: boolean; modo: 'NODO' | 'NUBE'; firma_diseno: string | null;
  media_faltante: number; ultimo_error: string | null; comandos_ok: string[];
}
export interface EmparejamientoReproductor {
  estado: 'PENDIENTE' | 'ASIGNADO'; codigo_emparejamiento: string; codigo_pantalla: string | null; nombre_pantalla: string | null;
}
export interface EstadoPantalla {
  pantalla_id: string; nombre: string; codigo_publico: string; estado: EstadoReproductor; ultimo_latido: string | null;
  reproductor_id: string | null; tipo: TipoReproductor | null; version: string | null; resolucion: string | null;
  vista_id: string | null; vista_nombre: string | null; guion_id: string | null; paso: number | null;
  pieza_id: string | null; pieza_nombre: string | null; volumen: number | null; audio_desbloqueado: boolean | null;
  modo: 'NODO' | 'NUBE' | null; firma_diseno: string | null; media_faltante: number | null; ultimo_error: string | null;
}
export interface EquipoDetectado { id?: string; nombre: string; ip: string; modelo: string | null; tipo: string; servicios?: string[]; visto_en?: string | null; pantalla_id?: string | null; requiere_internet?: boolean | null; }
export interface NodoOficina {
  habilitado: boolean;
  nodo: { id: string; nombre: string; modo: 'NUBE' | 'ISLA' | 'RECONCILIANDO'; ultimo_latido: string | null; pendientes: number; ip_lan: string | null; version: string | null } | null;
  conflictos: number; equipos_detectados: EquipoDetectado[];
}
export interface ConflictoNodo { op_id: string; tipo: string; estado: string; codigo: string | null; mensaje: string | null; actual: unknown; payload: unknown; capturado_en: string | null; creado_en: string; resuelto_en: string | null; resuelto_nota: string | null; }
export interface CodigoRegistroNodo { codigo: string; vence_en: string; }
export interface PanelNodo {
  modo: 'NUBE' | 'ISLA' | 'RECONCILIANDO'; ultima_conexion: string | null; pendientes: number; conflictos: number;
  disco: { usado_bytes: number; limite_bytes: number }; ip_lan: string | null; puerto: number;
  equipos: { id: string; nombre: string; ultimo_uso: string | null }[]; pin_emparejamiento: string | null;
  audio_faltante: number; media: { faltantes: number; excede_limite: boolean };
}
export interface PreparacionNodo { estado: string; total: number; listos: number; excede_limite: boolean; faltantes: string[]; }

@Injectable({ providedIn: 'root' })
export class TurnosService {
  private http = inject(HttpClient);
  private apiBase = inject(TurnosApiBase);
  /** Nube o Nodo de Oficina: se decide en cada llamada (ver TurnosApiBase). En la web, siempre la nube. */
  get base(): string { return this.apiBase.base; }
  get basePublica(): string { return this.apiBase.basePublica; }

  // ── Oficinas ──
  oficinas(soloActivas = true): Observable<Oficina[]> {
    return this.http.get<Oficina[]>(`${this.base}/oficinas`, { params: { soloActivas } });
  }
  oficina(id: string): Observable<Oficina> { return this.http.get<Oficina>(`${this.base}/oficinas/${id}`); }
  crearOficina(in_: OficinaIn): Observable<Oficina> { return this.http.post<Oficina>(`${this.base}/oficinas`, in_); }
  actualizarOficina(id: string, in_: OficinaIn): Observable<Oficina> { return this.http.put<Oficina>(`${this.base}/oficinas/${id}`, in_); }
  desactivarOficina(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/oficinas/${id}`); }
  soyAdmin(): Observable<{ admin: boolean }> { return this.http.get<{ admin: boolean }>(`${this.base}/soy-admin`); }

  // ── Puntos ──
  puntos(oficinaId: string): Observable<Punto[]> { return this.http.get<Punto[]>(`${this.base}/oficinas/${oficinaId}/puntos`); }
  crearPunto(oficinaId: string, in_: PuntoIn): Observable<Punto> { return this.http.post<Punto>(`${this.base}/oficinas/${oficinaId}/puntos`, in_); }
  actualizarPunto(id: string, in_: PuntoIn): Observable<Punto> { return this.http.put<Punto>(`${this.base}/puntos/${id}`, in_); }
  eliminarPunto(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/puntos/${id}`); }

  // ── Croquis ──
  croquis(oficinaId: string, borrador = false): Observable<Croquis | null> {
    return this.http.get<Croquis | null>(`${this.base}/oficinas/${oficinaId}/croquis`, { params: { borrador } });
  }
  versionesCroquis(oficinaId: string): Observable<Croquis[]> { return this.http.get<Croquis[]>(`${this.base}/oficinas/${oficinaId}/croquis/versiones`); }
  croquisPorId(id: string): Observable<Croquis> { return this.http.get<Croquis>(`${this.base}/croquis/${id}`); }
  guardarCroquis(oficinaId: string, in_: CroquisIn): Observable<Croquis> { return this.http.put<Croquis>(`${this.base}/oficinas/${oficinaId}/croquis`, in_); }
  publicarCroquis(id: string): Observable<Croquis> { return this.http.post<Croquis>(`${this.base}/croquis/${id}/publicar`, {}); }

  // ── Cartel ──
  carteles(oficinaId: string): Observable<Cartel[]> { return this.http.get<Cartel[]>(`${this.base}/oficinas/${oficinaId}/carteles`); }
  guardarCartel(oficinaId: string, in_: CartelIn): Observable<Cartel> { return this.http.put<Cartel>(`${this.base}/oficinas/${oficinaId}/cartel`, in_); }
  cartelImprimible(id: string): Observable<CartelImprimible> { return this.http.get<CartelImprimible>(`${this.base}/carteles/${id}/imprimible`); }
  marcarImpreso(id: string): Observable<Cartel> { return this.http.post<Cartel>(`${this.base}/carteles/${id}/impreso`, {}); }

  // ── Servicios ──
  servicios(oficinaId: string, soloPublicos = false): Observable<Servicio[]> {
    return this.http.get<Servicio[]>(`${this.base}/oficinas/${oficinaId}/servicios`, { params: { soloPublicos } });
  }
  crearServicio(oficinaId: string, in_: ServicioIn): Observable<Servicio> { return this.http.post<Servicio>(`${this.base}/oficinas/${oficinaId}/servicios`, in_); }
  actualizarServicio(id: string, in_: ServicioIn): Observable<Servicio> { return this.http.put<Servicio>(`${this.base}/servicios/${id}`, in_); }
  desactivarServicio(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/servicios/${id}`); }

  // ── Cola / tablero ──
  cola(oficinaId: string, fecha?: string): Observable<Cola> {
    let params = new HttpParams();
    if (fecha) params = params.set('fecha', fecha);
    return this.http.get<Cola>(`${this.base}/oficinas/${oficinaId}/cola`, { params });
  }
  tablero(oficinaId: string, desde?: string, hasta?: string): Observable<Tablero> {
    let params = new HttpParams();
    if (desde) params = params.set('desde', desde);
    if (hasta) params = params.set('hasta', hasta);
    return this.http.get<Tablero>(`${this.base}/oficinas/${oficinaId}/tablero`, { params });
  }
  historial(oficinaId: string, desde?: string, hasta?: string, page = 0, size = 50): Observable<Pagina<Turno>> {
    let params = new HttpParams().set('page', page).set('size', size);
    if (desde) params = params.set('desde', desde);
    if (hasta) params = params.set('hasta', hasta);
    return this.http.get<Pagina<Turno>>(`${this.base}/oficinas/${oficinaId}/historial`, { params });
  }
  turno(id: string): Observable<Turno> { return this.http.get<Turno>(`${this.base}/turnos/${id}`); }
  eventosDeTurno(id: string): Observable<EventoTurno[]> { return this.http.get<EventoTurno[]>(`${this.base}/turnos/${id}/eventos`); }
  emitirTurno(oficinaId: string, in_: TomarTurnoIn): Observable<Tiquete> { return this.http.post<Tiquete>(`${this.base}/oficinas/${oficinaId}/turnos`, in_); }
  cancelarEnEspera(turnoId: string, motivo?: string): Observable<Turno> { return this.http.post<Turno>(`${this.base}/turnos/${turnoId}/cancelar`, { motivo: motivo ?? null }); }
  /** Reservar un turno en espera para un puesto (null = cola general). */
  asignarTurno(turnoId: string, puntoId: string | null): Observable<Turno> { return this.http.post<Turno>(`${this.base}/turnos/${turnoId}/asignar`, { punto_id: puntoId }); }

  /** Búsqueda amplia de personas en contratación: documento, nombre, correo o teléfono (mín. 3 caracteres). */
  buscarPersonas(q: string): Observable<PersonaContratacion[]> {
    return this.http.get<PersonaContratacion[]>(`${environment.apiUrl}/gestion_contratacion/documento/buscar`, { params: { q } });
  }

  /** Usuarios de la plataforma por cédula o correo (así filtra administración). */
  buscarUsuarios(q: string): Observable<UsuarioPlataforma[]> {
    return this.http.get<Record<string, unknown>[]>(`${environment.apiUrl}/gestion_admin/usuarios/`, { params: { q } }).pipe(
      map(lista => (lista ?? []).slice(0, 30).map(u => {
        const db = (u['datos_basicos'] ?? {}) as Record<string, unknown>;
        const rol = (u['rol'] ?? {}) as Record<string, unknown>;
        const nombre = [db['nombres'], db['apellidos']].filter(Boolean).join(' ').trim();
        return {
          id: String(u['id']), nombre: nombre || String(u['correo_electronico'] ?? ''),
          documento: (u['numero_de_documento'] as string) ?? null, correo: (u['correo_electronico'] as string) ?? null,
          rol: (rol['nombre'] as string) ?? null,
        };
      })));
  }

  // ── Atención remota ──
  colaRemota(): Observable<TurnoRemoto[]> { return this.http.get<TurnoRemoto[]>(`${this.base}/remoto/cola`); }
  tomarRemoto(turnoId: string): Observable<Turno> { return this.http.post<Turno>(`${this.base}/remoto/tomar/${turnoId}`, {}); }
  senalRemoto(turnoId: string, senal: SenalVideo): Observable<{ ok: boolean }> { return this.http.post<{ ok: boolean }>(`${this.base}/remoto/${turnoId}/senal`, senal); }
  iceRemoto(): Observable<IceConfig> { return this.http.get<IceConfig>(`${this.base}/remoto/ice`); }
  atencionesDePersona(documento: string): Observable<AtencionPersona[]> { return this.http.get<AtencionPersona[]>(`${this.base}/personas/${encodeURIComponent(documento)}/atenciones`); }
  /** Contratación marca a la persona como atendida (mismo endpoint que usa el pipeline). */
  marcarAtendidoEnContratacion(documento: string): Observable<unknown> {
    return this.http.post(`${environment.apiUrl}/gestion_contratacion/candidatos/mark-attended/`, { numero_documento: documento });
  }
  urlSenalesTurno(turnoId: string): string { return `${this.basePublica}/turno/${turnoId}/senales`; }
  publicoSenal(turnoId: string, senal: SenalVideo): Observable<{ ok: boolean }> { return this.http.post<{ ok: boolean }>(`${this.basePublica}/turno/${turnoId}/senal`, senal); }
  publicoIce(turnoId: string): Observable<IceConfig> { return this.http.get<IceConfig>(`${this.basePublica}/turno/${turnoId}/ice`); }

  // ── Transcripción en vivo de la atención remota ──
  /** Token de un solo uso para un canal (asesor o persona); se pide otro en cada reconexión. */
  tokenTranscripcion(turnoId: string): Observable<TokenTranscripcion> {
    return this.http.post<TokenTranscripcion>(`${this.base}/remoto/${turnoId}/transcripcion/token`, {});
  }
  /** Guarda frases confirmadas (máx. 50 por lote); repetir un `cliente_id` no duplica. */
  guardarLineasTranscripcion(turnoId: string, lineas: LineaTranscripcionIn[]): Observable<{ guardadas: number }> {
    return this.http.post<{ guardadas: number }>(`${this.base}/remoto/${turnoId}/transcripcion/lineas`, { lineas });
  }
  transcripcionDeTurno(turnoId: string): Observable<TranscripcionTurno> {
    return this.http.get<TranscripcionTurno>(`${this.base}/remoto/${turnoId}/transcripcion`);
  }
  /** Temas de lo conversado hasta ahora, cruzados con la ficha que ve el asesor (≤ 8 KB). */
  temasDeConversacion(turnoId: string, ficha: Record<string, unknown>): Observable<AnalisisConversacion> {
    return this.http.post<AnalisisConversacion>(`${this.base}/remoto/${turnoId}/temas`, { ficha });
  }

  // ── Procesos predeterminados (catálogo global) ──
  plantillasServicio(): Observable<ServicioPlantilla[]> { return this.http.get<ServicioPlantilla[]>(`${this.base}/servicios/plantillas`); }
  crearPlantillaServicio(in_: ServicioPlantillaIn): Observable<ServicioPlantilla> { return this.http.post<ServicioPlantilla>(`${this.base}/servicios/plantillas`, in_); }
  actualizarPlantillaServicio(id: string, in_: ServicioPlantillaIn): Observable<ServicioPlantilla> { return this.http.put<ServicioPlantilla>(`${this.base}/servicios/plantillas/${id}`, in_); }
  eliminarPlantillaServicio(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/servicios/plantillas/${id}`); }
  /** Carga en la oficina los procesos predeterminados que le falten; devuelve los creados. */
  cargarPredeterminados(oficinaId: string): Observable<Servicio[]> { return this.http.post<Servicio[]>(`${this.base}/oficinas/${oficinaId}/servicios/predeterminados`, {}); }

  // ── Equipos por área, horarios y jornada ──
  equipos(oficinaId: string): Observable<AreaEquipo[]> { return this.http.get<AreaEquipo[]>(`${this.base}/oficinas/${oficinaId}/equipos`); }
  guardarRolesDeArea(areaId: string, roles: string[]): Observable<string[]> { return this.http.put<string[]>(`${this.base}/areas/${areaId}/roles`, roles); }
  guardarMiembrosDeArea(areaId: string, miembros: Miembro[]): Observable<Miembro[]> { return this.http.put<Miembro[]>(`${this.base}/areas/${areaId}/miembros`, miembros); }
  horarios(oficinaId: string): Observable<Horario[]> { return this.http.get<Horario[]>(`${this.base}/oficinas/${oficinaId}/horarios`); }
  crearHorario(oficinaId: string, in_: HorarioIn): Observable<Horario> { return this.http.post<Horario>(`${this.base}/oficinas/${oficinaId}/horarios`, in_); }
  actualizarHorario(id: string, in_: HorarioIn): Observable<Horario> { return this.http.put<Horario>(`${this.base}/horarios/${id}`, in_); }
  eliminarHorario(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/horarios/${id}`); }
  enTurno(oficinaId: string): Observable<EnTurno[]> { return this.http.get<EnTurno[]>(`${this.base}/oficinas/${oficinaId}/en-turno`); }
  misAreas(oficinaId: string | null): Observable<MisAreas> {
    return this.http.get<MisAreas>(`${this.base}/atencion/mis-areas`, { params: oficinaId ? { oficina_id: oficinaId } : {} });
  }
  iniciarJornada(oficinaId: string, areaId: string | null, puntoId: string | null): Observable<EstadoAtencion> {
    return this.http.post<EstadoAtencion>(`${this.base}/atencion/jornada/iniciar`, { oficina_id: oficinaId, area_id: areaId, punto_id: puntoId });
  }
  terminarJornada(): Observable<EstadoAtencion> { return this.http.post<EstadoAtencion>(`${this.base}/atencion/jornada/terminar`, {}); }
  formularioEstado(documento: string): Observable<LecturaFormulario> {
    return this.http.get<LecturaFormulario>(`${this.base}/formulario/estado`, { params: { documento } });
  }

  // ── Agenda de citas ──
  agendaConfigs(oficinaId: string): Observable<AgendaConfig[]> { return this.http.get<AgendaConfig[]>(`${this.base}/oficinas/${oficinaId}/agenda/config`); }
  guardarAgendaConfig(oficinaId: string, in_: AgendaConfigIn): Observable<AgendaConfig> { return this.http.put<AgendaConfig>(`${this.base}/oficinas/${oficinaId}/agenda/config`, in_); }
  eliminarAgendaConfig(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/agenda/config/${id}`); }
  disponibilidad(oficinaId: string, servicioId: string, fecha: string): Observable<Disponibilidad> {
    return this.http.get<Disponibilidad>(`${this.base}/oficinas/${oficinaId}/agenda/disponibilidad`, { params: { servicio_id: servicioId, fecha } });
  }
  agendar(oficinaId: string, in_: AgendarIn): Observable<Cita> { return this.http.post<Cita>(`${this.base}/oficinas/${oficinaId}/citas`, in_); }
  citas(oficinaId: string, fecha?: string): Observable<Turno[]> {
    return this.http.get<Turno[]>(`${this.base}/oficinas/${oficinaId}/citas`, { params: fecha ? { fecha } : {} });
  }
  citaLlego(turnoId: string): Observable<Turno> { return this.http.post<Turno>(`${this.base}/citas/${turnoId}/llegue`, {}); }
  citaCancelar(turnoId: string): Observable<Turno> { return this.http.post<Turno>(`${this.base}/citas/${turnoId}/cancelar`, {}); }
  publicoAgenda(codigo: string): Observable<AgendaPublica> { return this.http.get<AgendaPublica>(`${this.basePublica}/agenda/${encodeURIComponent(codigo)}`); }
  publicoDisponibilidad(codigo: string, servicioId: string, fecha: string): Observable<Disponibilidad> {
    return this.http.get<Disponibilidad>(`${this.basePublica}/agenda/${encodeURIComponent(codigo)}/disponibilidad`, { params: { servicio_id: servicioId, fecha } });
  }
  publicoAgendar(codigo: string, in_: AgendarIn): Observable<Cita> { return this.http.post<Cita>(`${this.basePublica}/agenda/${encodeURIComponent(codigo)}/citas`, in_); }
  publicoLlegue(turnoId: string): Observable<Turno> { return this.http.post<Turno>(`${this.basePublica}/turno/${turnoId}/llegue`, {}); }

  // ── Atención (en nombre de quien llama) ──
  estadoAtencion(): Observable<EstadoAtencion> { return this.http.get<EstadoAtencion>(`${this.base}/atencion/estado`); }
  abrirPuesto(puntoId: string, servicios?: string[] | null): Observable<EstadoAtencion> {
    return this.http.post<EstadoAtencion>(`${this.base}/atencion/abrir`, { punto_id: puntoId, servicios: servicios ?? null });
  }
  cerrarPuesto(): Observable<EstadoAtencion> { return this.http.post<EstadoAtencion>(`${this.base}/atencion/cerrar-puesto`, {}); }
  llamar(puntoId: string, turnoId?: string | null): Observable<Turno> {
    return this.http.post<Turno>(`${this.base}/atencion/llamar`, { punto_id: puntoId, turno_id: turnoId ?? null });
  }
  iniciar(turnoId: string): Observable<Turno> { return this.http.post<Turno>(`${this.base}/atencion/iniciar/${turnoId}`, {}); }
  /** Finalizar (ATENDIDO) exige clasificación y nota; "no llegó" y "cancelado" solo llevan motivo opcional. */
  cerrarTurno(turnoId: string, resultado: 'ATENDIDO' | 'NO_SE_PRESENTO' | 'CANCELADO', motivo?: string | null, observaciones?: string | null, clasificacion?: string | null): Observable<Turno> {
    return this.http.post<Turno>(`${this.base}/atencion/cerrar`, { turno_id: turnoId, resultado, motivo: motivo ?? null, observaciones: observaciones ?? null, clasificacion: clasificacion ?? null });
  }
  clasificaciones(todas = false): Observable<Clasificacion[]> { return this.http.get<Clasificacion[]>(`${this.base}/clasificaciones`, { params: { todas } }); }
  crearClasificacion(in_: ClasificacionIn): Observable<Clasificacion> { return this.http.post<Clasificacion>(`${this.base}/clasificaciones`, in_); }
  actualizarClasificacion(id: string, in_: ClasificacionIn): Observable<Clasificacion> { return this.http.put<Clasificacion>(`${this.base}/clasificaciones/${id}`, in_); }
  desactivarClasificacion(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/clasificaciones/${id}`); }
  /** La oficina pide (activo) o retira apoyo a las demás; devuelve quién pide apoyo hoy. */
  pedirApoyo(oficinaId: string, activo: boolean, motivo?: string | null): Observable<Apoyo[]> {
    return this.http.post<Apoyo[]>(`${this.base}/oficinas/${oficinaId}/apoyo`, { activo, motivo: motivo ?? null });
  }
  apoyos(): Observable<Apoyo[]> { return this.http.get<Apoyo[]>(`${this.base}/apoyos`); }
  transferir(turnoId: string, servicioDestinoId: string, motivo?: string | null, mantenerPrioridad = true): Observable<Turno> {
    return this.http.post<Turno>(`${this.base}/atencion/transferir`, { turno_id: turnoId, servicio_destino_id: servicioDestinoId, motivo: motivo ?? null, mantener_prioridad: mantenerPrioridad });
  }
  aplazar(turnoId: string, motivo?: string | null): Observable<Turno> { return this.http.post<Turno>(`${this.base}/atencion/aplazar/${turnoId}`, { motivo: motivo ?? null }); }

  // ── Pantallas ──
  pantallas(oficinaId: string): Observable<Pantalla[]> { return this.http.get<Pantalla[]>(`${this.base}/oficinas/${oficinaId}/pantallas`); }
  crearPantalla(oficinaId: string, in_: PantallaIn): Observable<Pantalla> { return this.http.post<Pantalla>(`${this.base}/oficinas/${oficinaId}/pantallas`, in_); }
  actualizarPantalla(id: string, in_: PantallaIn): Observable<Pantalla> { return this.http.put<Pantalla>(`${this.base}/pantallas/${id}`, in_); }
  rotarCodigoPantalla(id: string): Observable<Pantalla> { return this.http.post<Pantalla>(`${this.base}/pantallas/${id}/rotar-codigo`, {}); }
  desactivarPantalla(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/pantallas/${id}`); }

  // ── Piezas ──
  buscarMedia(q?: string, tipo?: string, activo?: boolean | null, page = 0, size = 30): Observable<Pagina<Media>> {
    let params = new HttpParams().set('page', page).set('size', size);
    if (q) params = params.set('q', q);
    if (tipo) params = params.set('tipo', tipo);
    if (activo !== null && activo !== undefined) params = params.set('activo', activo);
    return this.http.get<Pagina<Media>>(`${this.base}/media`, { params });
  }
  media(id: string): Observable<Media> { return this.http.get<Media>(`${this.base}/media/${id}`); }
  crearMedia(in_: MediaIn): Observable<Media> { return this.http.post<Media>(`${this.base}/media`, in_); }
  actualizarMedia(id: string, in_: MediaIn): Observable<Media> { return this.http.put<Media>(`${this.base}/media/${id}`, in_); }
  subirArchivoMedia(id: string, archivo: File): Observable<Media> {
    const form = new FormData();
    form.append('archivo', archivo, archivo.name);
    return this.http.post<Media>(`${this.base}/media/${id}/archivo`, form);
  }
  desactivarMedia(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/media/${id}`); }
  reporteEmisiones(desde: string, hasta: string, oficinaId?: string | null): Observable<ReporteEmision[]> {
    let params = new HttpParams().set('desde', desde).set('hasta', hasta);
    if (oficinaId) params = params.set('oficinaId', oficinaId);
    return this.http.get<ReporteEmision[]>(`${this.base}/media/reporte`, { params });
  }
  /** URL absoluta de una pieza (las rutas propias vienen relativas a la API). */
  urlMedia(m: Pick<Media, 'url'>): string | null {
    if (!m.url) return null;
    if (m.url.startsWith('http')) return m.url;
    return this.apiBase.urlMediaLocal(m.url) ?? `${this.apiBase.urlActiva()}${m.url}`;
  }

  // ── Listas ──
  playlists(oficinaId?: string | null): Observable<Playlist[]> {
    let params = new HttpParams();
    if (oficinaId) params = params.set('oficinaId', oficinaId);
    return this.http.get<Playlist[]>(`${this.base}/playlists`, { params });
  }
  crearPlaylist(in_: PlaylistIn): Observable<Playlist> { return this.http.post<Playlist>(`${this.base}/playlists`, in_); }
  actualizarPlaylist(id: string, in_: PlaylistIn): Observable<Playlist> { return this.http.put<Playlist>(`${this.base}/playlists/${id}`, in_); }
  desactivarPlaylist(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/playlists/${id}`); }

  // ── Casos y panel ──
  panel(): Observable<Panel> { return this.http.get<Panel>(`${this.base}/panel`); }
  preferencias(): Observable<Preferencia> { return this.http.get<Preferencia>(`${this.base}/preferencias`); }
  guardarPreferencias(in_: Partial<Preferencia>): Observable<Preferencia> { return this.http.put<Preferencia>(`${this.base}/preferencias`, in_); }
  casos(): Observable<Caso[]> { return this.http.get<Caso[]>(`${this.base}/casos`); }
  historialCasos(page = 0, size = 30): Observable<Pagina<Caso>> {
    return this.http.get<Pagina<Caso>>(`${this.base}/casos/historial`, { params: { page, size } });
  }
  caso(id: string): Observable<CasoDetalle> { return this.http.get<CasoDetalle>(`${this.base}/casos/${id}`); }
  abrirCaso(in_: CasoIn): Observable<Caso> { return this.http.post<Caso>(`${this.base}/casos`, in_); }
  actualizarCaso(id: string, in_: CasoPatch): Observable<Caso> { return this.http.patch<Caso>(`${this.base}/casos/${id}`, in_); }
  activarCaso(id: string): Observable<Caso> { return this.http.post<Caso>(`${this.base}/casos/${id}/activar`, {}); }
  pausarCaso(id: string): Observable<Caso> { return this.http.post<Caso>(`${this.base}/casos/${id}/pausar`, {}); }
  cerrarCaso(id: string, resultado?: string | null): Observable<Caso> { return this.http.post<Caso>(`${this.base}/casos/${id}/cerrar`, { resultado: resultado ?? null }); }
  reabrirCaso(id: string): Observable<Caso> { return this.http.post<Caso>(`${this.base}/casos/${id}/reabrir`, {}); }
  reordenarCasos(ids: string[]): Observable<Caso[]> { return this.http.put<Caso[]>(`${this.base}/casos/orden`, ids); }
  agregarNota(casoId: string, texto: string): Observable<Nota> { return this.http.post<Nota>(`${this.base}/casos/${casoId}/notas`, { texto }); }

  // ── Superficie pública (sin sesión) ──
  // ── Voz y locución ──
  vozEstado(): Observable<VozEstado> { return this.http.get<VozEstado>(`${this.base}/voz/estado`); }
  vozVoces(refrescar = false): Observable<VozDisponible[]> { return this.http.get<VozDisponible[]>(`${this.base}/voz/voces`, { params: new HttpParams().set('refrescar', refrescar) }); }
  vozModelos(): Observable<VozModelo[]> { return this.http.get<VozModelo[]>(`${this.base}/voz/modelos`); }
  vozAjustes(oficinaId?: string | null): Observable<VozAjustes> {
    const params = oficinaId ? new HttpParams().set('oficinaId', oficinaId) : undefined;
    return this.http.get<VozAjustes>(`${this.base}/voz/ajustes`, { params });
  }
  guardarVozAjustes(in_: VozAjustesIn): Observable<VozAjustes> { return this.http.put<VozAjustes>(`${this.base}/voz/ajustes`, in_); }
  quitarVozAjustes(oficinaId: string): Observable<void> { return this.http.delete<void>(`${this.base}/voz/ajustes/${oficinaId}`); }
  vozProbar(texto: string, vozId?: string | null, modelo?: string | null, oficinaId?: string | null): Observable<VozAudio> {
    return this.http.post<VozAudio>(`${this.base}/voz/probar`, { texto, voz_id: vozId ?? null, modelo: modelo ?? null, oficina_id: oficinaId ?? null });
  }
  vozProbarLlamado(in_: { oficina_id?: string | null; codigo?: string; punto?: string; area?: string | null; nombre?: string | null; tipo_punto?: 'FIJO' | 'MOVIL' }): Observable<VozAudio> {
    return this.http.post<VozAudio>(`${this.base}/voz/probar-llamado`, in_);
  }
  vozBiblioteca(uso?: string | null, q?: string | null, page = 0, size = 40): Observable<Pagina<VozAudio>> {
    let params = new HttpParams().set('page', page).set('size', size);
    if (uso) params = params.set('uso', uso);
    if (q) params = params.set('q', q);
    return this.http.get<Pagina<VozAudio>>(`${this.base}/voz/biblioteca`, { params });
  }
  vozBorrarAudio(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/voz/biblioteca/${id}`); }
  vozFrases(oficinaId?: string | null, vozId?: string | null): Observable<VozFrase[]> {
    let params = new HttpParams();
    if (oficinaId) params = params.set('oficinaId', oficinaId);
    if (vozId) params = params.set('vozId', vozId);
    return this.http.get<VozFrase[]>(`${this.base}/voz/frases`, { params });
  }
  guardarVozFrase(clave: string, oficinaId: string | null, texto: string): Observable<VozFrase> { return this.http.put<VozFrase>(`${this.base}/voz/frases/${clave}`, { oficina_id: oficinaId, texto }); }
  quitarVozFrase(clave: string, oficinaId: string | null): Observable<void> {
    const params = oficinaId ? new HttpParams().set('oficinaId', oficinaId) : undefined;
    return this.http.delete<void>(`${this.base}/voz/frases/${clave}`, { params });
  }
  escucharVozFrase(clave: string, oficinaId: string | null, vozId: string | null): Observable<VozAudio> {
    let params = new HttpParams();
    if (oficinaId) params = params.set('oficinaId', oficinaId);
    if (vozId) params = params.set('vozId', vozId);
    return this.http.post<VozAudio>(`${this.base}/voz/frases/${clave}/escuchar`, {}, { params });
  }
  generarBiblioteca(oficinaId: string | null, vozId: string | null, claves?: string[]): Observable<VozAudio[]> {
    return this.http.post<VozAudio[]>(`${this.base}/voz/biblioteca/generar`, { oficina_id: oficinaId, voz_id: vozId, claves: claves ?? null });
  }
  // ── Avisos en pantalla ──
  avisos(oficinaId?: string | null): Observable<Aviso[]> {
    const params = oficinaId ? new HttpParams().set('oficinaId', oficinaId) : undefined;
    return this.http.get<Aviso[]>(`${this.base}/avisos`, { params });
  }
  crearAviso(in_: AvisoIn): Observable<Aviso> { return this.http.post<Aviso>(`${this.base}/avisos`, in_); }
  actualizarAviso(id: string, in_: AvisoIn): Observable<Aviso> { return this.http.put<Aviso>(`${this.base}/avisos/${id}`, in_); }
  desactivarAviso(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/avisos/${id}`); }
  emitirAviso(id: string): Observable<Aviso> { return this.http.post<Aviso>(`${this.base}/avisos/${id}/emitir`, {}); }
  publicoAvisos(codigo: string): Observable<Aviso[]> { return this.http.get<Aviso[]>(`${this.basePublica}/pantalla/${codigo}/avisos`); }
  vozClonar(nombre: string, descripcion: string | null, archivos: File[]): Observable<{ voz_id: string; nombre: string }> {
    const form = new FormData();
    form.append('nombre', nombre);
    if (descripcion) form.append('descripcion', descripcion);
    for (const a of archivos) form.append('archivos', a);
    return this.http.post<{ voz_id: string; nombre: string }>(`${this.base}/voz/clonar`, form);
  }
  vozMusica(prompt: string, segundos: number, titulo?: string | null): Observable<Media> {
    return this.http.post<Media>(`${this.base}/voz/musica`, { prompt, segundos, titulo: titulo ?? null });
  }
  /** URL absoluta de un audio generado o de un archivo (el televisor no comparte origen con el API). */
  urlAudio(ruta: string | null): string | null { return this.urlMedia({ url: ruta }); }
  urlAudioLlamado(codigoPantalla: string, turnoId: string): string { return `${this.basePublica}/voz/pantalla/${codigoPantalla}/llamado/${turnoId}`; }
  urlArchivoMedia(mediaId: string): string { return `${this.basePublica}/media/${mediaId}/archivo`; }

  // ── Diseñador: vistas y guiones ──
  vistas(oficinaId?: string | null): Observable<Vista[]> {
    const params = oficinaId ? new HttpParams().set('oficinaId', oficinaId) : undefined;
    return this.http.get<Vista[]>(`${this.base}/vistas`, { params });
  }
  crearVista(in_: VistaIn): Observable<Vista> { return this.http.post<Vista>(`${this.base}/vistas`, in_); }
  actualizarVista(id: string, in_: VistaIn): Observable<Vista> { return this.http.put<Vista>(`${this.base}/vistas/${id}`, in_); }
  duplicarVista(id: string): Observable<Vista> { return this.http.post<Vista>(`${this.base}/vistas/${id}/duplicar`, {}); }
  desactivarVista(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/vistas/${id}`); }
  guiones(oficinaId?: string | null): Observable<Guion[]> {
    const params = oficinaId ? new HttpParams().set('oficinaId', oficinaId) : undefined;
    return this.http.get<Guion[]>(`${this.base}/guiones`, { params });
  }
  crearGuion(in_: GuionIn): Observable<Guion> { return this.http.post<Guion>(`${this.base}/guiones`, in_); }
  actualizarGuion(id: string, in_: GuionIn): Observable<Guion> { return this.http.put<Guion>(`${this.base}/guiones/${id}`, in_); }
  desactivarGuion(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/guiones/${id}`); }
  disenoDePantalla(pantallaId: string): Observable<DisenoResuelto> { return this.http.get<DisenoResuelto>(`${this.base}/pantallas/${pantallaId}/diseno`); }

  publicoVistaPantalla(codigo: string): Observable<VistaPantalla> { return this.http.get<VistaPantalla>(`${this.basePublica}/pantalla/${codigo}`); }
  publicoDiseno(codigo: string): Observable<DisenoResuelto> { return this.http.get<DisenoResuelto>(`${this.basePublica}/pantalla/${codigo}/diseno`); }
  publicoPiezas(codigo: string): Observable<Media[]> { return this.http.get<Media[]>(`${this.basePublica}/pantalla/${codigo}/piezas`); }
  publicoLatido(codigo: string, estado: LatidoReproductor | Record<string, never> = {}): Observable<unknown> { return this.http.post(`${this.basePublica}/pantalla/${codigo}/latido`, estado); }
  /** Reproductor sin identidad: se repite cada 3 s hasta que un admin lo asigna a una pantalla. */
  publicoEmparejar(in_: { reproductor_id: string; tipo: TipoReproductor; version: string; resolucion: string }): Observable<EmparejamientoReproductor> {
    return this.http.post<EmparejamientoReproductor>(`${this.basePublica}/reproductores/emparejar`, in_);
  }
  publicoEmision(codigo: string, mediaId: string, segundos: number): Observable<unknown> {
    return this.http.post(`${this.basePublica}/pantalla/${codigo}/emision`, { media_id: mediaId, segundos });
  }
  publicoCartel(codigo: string): Observable<CartelImprimible> { return this.http.get<CartelImprimible>(`${this.basePublica}/cartel/${codigo}`); }
  publicoServicios(codigo: string): Observable<Servicio[]> { return this.http.get<Servicio[]>(`${this.basePublica}/cartel/${codigo}/servicios`); }
  publicoTomarTurno(codigo: string, in_: TomarTurnoIn): Observable<Tiquete> { return this.http.post<Tiquete>(`${this.basePublica}/cartel/${codigo}/turno`, in_); }
  publicoSeguimiento(turnoId: string): Observable<Turno> { return this.http.get<Turno>(`${this.basePublica}/turno/${turnoId}`); }
  publicoCancelar(turnoId: string): Observable<Turno> { return this.http.post<Turno>(`${this.basePublica}/turno/${turnoId}/cancelar`, {}); }

  // ── Monitor de pantallas y Nodo de Oficina (contrato en PLAN-TURNOS-NODO-OFICINA §8.1) ──
  monitorPantallas(oficinaId: string): Observable<EstadoPantalla[]> { return this.http.get<EstadoPantalla[]>(`${this.base}/oficinas/${oficinaId}/pantallas/monitor`); }
  comandoPantalla(pantallaId: string, comando: ComandoPantalla, datos?: Record<string, unknown>): Observable<unknown> {
    return this.http.post(`${this.base}/pantallas/${pantallaId}/comando`, { comando, datos: datos ?? null });
  }
  asignarReproductor(codigoEmparejamiento: string, pantallaId: string): Observable<unknown> {
    return this.http.post(`${this.base}/reproductores/asignar`, { codigo_emparejamiento: codigoEmparejamiento, pantalla_id: pantallaId });
  }
  nodoDeOficina(oficinaId: string): Observable<NodoOficina> { return this.http.get<NodoOficina>(`${this.base}/oficinas/${oficinaId}/nodo`); }
  codigoRegistroNodo(oficinaId: string): Observable<CodigoRegistroNodo> { return this.http.post<CodigoRegistroNodo>(`${this.base}/oficinas/${oficinaId}/nodo/codigo-registro`, {}); }
  /** `/nodos/**` es público en el gateway y va firmado con el secreto del nodo: la revocación cuelga de la oficina. */
  revocarNodo(oficinaId: string): Observable<unknown> { return this.http.post(`${this.base}/oficinas/${oficinaId}/nodo/revocar`, {}); }
  habilitarNodo(oficinaId: string, habilitado: boolean): Observable<unknown> { return this.http.put(`${this.base}/oficinas/${oficinaId}/nodo/habilitado`, { habilitado }); }
  conflictosNodo(oficinaId: string): Observable<ConflictoNodo[]> { return this.http.get<ConflictoNodo[]>(`${this.base}/oficinas/${oficinaId}/nodo/conflictos`); }
  resolverConflictoNodo(oficinaId: string, opId: string, nota: string): Observable<unknown> { return this.http.post(`${this.base}/oficinas/${oficinaId}/nodo/conflictos/${opId}/resolver`, { nota }); }

  /** Rutas locales del nodo: solo existen en la LAN, se pasa la URL del nodo. */
  panelNodo(urlNodo: string): Observable<PanelNodo> { return this.http.get<PanelNodo>(`${urlNodo}/api/v1/nodo/panel`); }
  estadoPreparacion(urlNodo: string): Observable<PreparacionNodo> { return this.http.get<PreparacionNodo>(`${urlNodo}/api/v1/nodo/preparar`); }
  prepararSinInternet(urlNodo: string): Observable<PreparacionNodo> { return this.http.post<PreparacionNodo>(`${urlNodo}/api/v1/nodo/preparar`, {}); }
  equiposDetectados(urlNodo: string): Observable<EquipoDetectado[]> { return this.http.get<EquipoDetectado[]>(`${urlNodo}/api/v1/nodo/equipos-detectados`); }
  escanearEquipos(urlNodo: string): Observable<EquipoDetectado[]> { return this.http.post<EquipoDetectado[]>(`${urlNodo}/api/v1/nodo/equipos-detectados/escanear`, {}); }

  /** URL del canal SSE de una oficina (con sesión) y de una pantalla (sin sesión). */
  urlEventosOficina(oficinaId: string): string { return `${this.base}/eventos/oficina/${oficinaId}`; }
  urlEventosMios(): string { return `${this.base}/eventos/mios`; }
  urlEventosPantalla(codigo: string): string { return `${this.basePublica}/pantalla/${codigo}/eventos`; }
  urlEventosTurno(turnoId: string): string { return `${this.basePublica}/turno/${turnoId}/eventos`; }
}
