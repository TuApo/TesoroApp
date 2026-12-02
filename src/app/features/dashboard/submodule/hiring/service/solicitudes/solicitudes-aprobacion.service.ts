import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

/**
 * Solicitudes de aprobación de Contratación (28-nov-2026), de dos tipos con la misma forma:
 *  - `remision`: cambiar una remisión ajena; responde quien la hizo.
 *  - `baja`: dar de baja un contrato sin ser de Gestión Humana; responde el jefe de área de la
 *    oficina de quien pide.
 *  - `no-aplica`: dejar seguir a un candidato que quedó NO APLICA (REQ-001, 28-nov-2026); responde
 *    Gestión Humana y aprobar también exige el motivo (queda en el historial del candidato).
 * GERENCIA y ADMIN responden las dos, aunque no les llegue el aviso.
 *
 * El aviso llega a la campana; al abrirlo se ve el detalle ({@link DetalleSolicitud}) y se
 * aprueba o se rechaza (rechazar exige el porqué, que queda en el histórico).
 */
export type TipoSolicitud = 'remision' | 'baja' | 'no-aplica';
export type EstadoSolicitud = 'PENDIENTE' | 'APROBADA' | 'RECHAZADA' | 'CANCELADA' | 'RESUELTA_ADMIN';

export interface VacanteSolicitud {
  id: number;
  finca?: string | null;
  cargo?: string | null;
  empresa?: string | null;
  temporal?: string | null;
  fecha_ingreso?: string | null;
  salario?: number | null;
  activa?: boolean | null;
}

export interface ContratoSolicitud {
  codigo?: string | null;
  firmado?: boolean;
  empresa?: string | null;
  finca?: string | null;
  centro_costo?: string | null;
  temporal?: string | null;
  fecha_ingreso?: string | null;
  activo?: boolean | null;
}

export interface DetalleSolicitud {
  tipo: TipoSolicitud;
  id: number;
  estado: EstadoSolicitud;
  proceso_id: number;
  numero_documento: string | null;
  candidato_nombre: string | null;
  solicitante_id: string;
  solicitante_nombre: string | null;
  solicitante_correo?: string | null;
  destinatarios: { nombre: string; papel: string }[];
  motivo: string;
  /** ISO en UTC con Z. */
  creada_at: string | null;
  respondido_por_nombre?: string | null;
  respondido_por_rol?: string | null;
  respuesta?: string | null;
  respondida_at?: string | null;
  // remisión
  cambio?: string;
  vacante_actual?: VacanteSolicitud | null;
  vacante_pedida?: VacanteSolicitud | null;
  // baja
  oficina?: string | null;
  fecha_retiro?: string | null;
  contrato?: ContratoSolicitud;
  // no-aplica: los NO APLICA tal como estaban al pedir; directo = la levantó alguien de GH al pedirla
  no_aplica?: RegistroNoAplica[];
  directo?: boolean;
  // lo que puede hacer quien mira
  puede_responder: boolean;
  /** GERENCIA/ADMIN respondiendo una remisión ajena: el comentario es obligatorio también al aprobar. */
  requiere_constancia: boolean;
  responde_como?: string | null;
  soy_solicitante: boolean;
}

export interface HistorialSolicitud {
  tipo: TipoSolicitud;
  id: number;
  estado: EstadoSolicitud;
  solicitante_nombre: string | null;
  motivo: string | null;
  respondido_por_nombre: string | null;
  respuesta: string | null;
  creada_at: string | null;
  respondida_at: string | null;
}

export interface SolicitudesDelProceso {
  proceso_id: number;
  pendiente: DetalleSolicitud | null;
  remision_dueno: { usuario_id: string; nombre: string; soy_yo: boolean } | null;
  historial: HistorialSolicitud[];
}

export interface RespuestaSolicitud {
  estado?: EstadoSolicitud;
  detail?: string;
  id?: number;
  destinatarios?: string[];
  oficina?: string | null;
}

/** Un NO APLICA que bloquea a la persona (ms-hr `NoAplicaRepositorio.registros`). */
export interface RegistroNoAplica {
  proceso_id: number;
  motivo: string | null;
  /** El motivo de hoy, si se cambió después de ponerlo. */
  motivo_actual?: string | null;
  registrado_por: string | null;
  evaluador?: string | null;
  /** ISO en UTC con Z. En los de antes del historial, la última modificación del proceso. */
  fecha: string | null;
  anterior_al_historial: boolean;
  proceso_eliminado?: boolean;
}

/** Un cambio del concepto de evaluación (ms-hr `tabla_contratacion_ConceptoHistorial`). */
export interface CambioConcepto {
  id: number;
  proceso_id: number;
  accion: 'CREAR' | 'CAMBIAR' | 'ELIMINAR';
  concepto_anterior: string | null;
  concepto: string | null;
  motivo_no_aplica_anterior: string | null;
  motivo_no_aplica: string | null;
  motivo_espera_anterior: string | null;
  motivo_espera: string | null;
  nombre_evaluador: string | null;
  usuario_nombre: string | null;
  usuario_correo: string | null;
  usuario_rol: string | null;
  origen: string | null;
  fecha: string;
}

export interface LevantamientoNoAplica {
  id: number;
  proceso_id: number | null;
  estado: EstadoSolicitud;
  directo: boolean | number;
  motivo: string;
  solicitante_nombre: string | null;
  oficina: string | null;
  respondido_por_nombre: string | null;
  respondido_por_rol: string | null;
  respuesta: string | null;
  creada_at: string | null;
  respondida_at: string | null;
}

/** `GET /gestion_contratacion/no-aplica/{documento}`. */
export interface EstadoNoAplica {
  documento: string;
  candidato_nombre?: string | null;
  bloqueado: boolean;
  no_aplica: RegistroNoAplica[];
  levantamiento_vigente: {
    id: number; respondido_por_nombre: string | null; respondido_por_rol: string | null;
    respuesta: string | null; directo: boolean | number; solicitante_nombre: string | null; respondida_at: string | null;
  } | null;
  pendiente: DetalleSolicitud | null;
  puede_levantar: boolean;
  historial: CambioConcepto[];
  levantamientos: LevantamientoNoAplica[];
  minimo_motivo: number;
  minimo_justificacion: number;
}

/** `?solicitud=baja-12` (o `remision-4`, `no-aplica-3`) en el enlace de un aviso → qué abrir. */
export function solicitudDesdeEnlace(valor: string | null | undefined): { tipo: TipoSolicitud; id: number } | null {
  const m = /[?&]solicitud=(remision|baja|no-aplica)-(\d+)/.exec(String(valor ?? ''));
  return m ? { tipo: m[1] as TipoSolicitud, id: Number(m[2]) } : null;
}

/** Códigos 409 de ms-hr cuando el candidato está bloqueado por una solicitud pendiente. */
export const CODIGOS_BLOQUEO_SOLICITUD = ['REMISION_EN_SOLICITUD', 'BAJA_EN_SOLICITUD'];

@Injectable({ providedIn: 'root' })
export class SolicitudesAprobacionService {
  private http = inject(HttpClient);
  private base = `${(environment.apiUrl || '').replace(/\/$/, '')}/gestion_contratacion/solicitudes`;

  /** Sube cada vez que una solicitud cambia (enviada, respondida, retirada): quien la pinta relee. */
  readonly version = signal(0);
  /** Sube solo cuando una se respondió o retiró: el pipeline relee al candidato (contrato/remisión). */
  readonly respondidas = signal(0);

  delProceso(procesoId: number | string): Observable<SolicitudesDelProceso> {
    return this.http.get<SolicitudesDelProceso>(`${this.base}/proceso/${procesoId}/`);
  }

  detalle(tipo: TipoSolicitud, id: number): Observable<DetalleSolicitud> {
    return this.http.get<DetalleSolicitud>(`${this.base}/${tipo}/${id}/`);
  }

  pedirBaja(body: { proceso_id: number; fecha_retiro: string; motivo: string; confirmar_baja_firmado?: boolean }):
    Observable<RespuestaSolicitud> {
    return this.http.post<RespuestaSolicitud>(`${this.base}/baja/`, body);
  }

  /** Bloqueo por NO APLICA de la persona, con el historial del concepto y las solicitudes. */
  estadoNoAplica(documento: string): Observable<EstadoNoAplica> {
    const raiz = this.base.replace(/\/solicitudes$/, '');
    return this.http.get<EstadoNoAplica>(`${raiz}/no-aplica/${encodeURIComponent(documento.trim())}/`);
  }

  /** Pide a Gestión Humana levantar el NO APLICA (si quien pide es de GH, queda aprobada por él). */
  pedirLevantamientoNoAplica(body: { numero_documento: string; proceso_id?: number | null; motivo: string }):
    Observable<RespuestaSolicitud> {
    return this.http.post<RespuestaSolicitud>(`${this.base}/no-aplica/`, body);
  }

  aprobar(tipo: TipoSolicitud, id: number, body: { comentario?: string; confirmar_baja_firmado?: boolean }):
    Observable<RespuestaSolicitud> {
    return this.http.post<RespuestaSolicitud>(`${this.base}/${tipo}/${id}/aprobar/`, body);
  }

  rechazar(tipo: TipoSolicitud, id: number, body: { comentario: string }): Observable<RespuestaSolicitud> {
    return this.http.post<RespuestaSolicitud>(`${this.base}/${tipo}/${id}/rechazar/`, body);
  }

  cancelar(tipo: TipoSolicitud, id: number): Observable<RespuestaSolicitud> {
    return this.http.post<RespuestaSolicitud>(`${this.base}/${tipo}/${id}/cancelar/`, {});
  }

  avisarCambio(respondida = false): void {
    this.version.update((v) => v + 1);
    if (respondida) this.respondidas.update((v) => v + 1);
  }
}
