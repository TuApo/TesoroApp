import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, from, throwError, firstValueFrom } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import Swal from 'sweetalert2';
import { environment } from '@/environments/environment';
import { SolicitudesAprobacionService } from '../solicitudes/solicitudes-aprobacion.service';

/**
 * Remisión con dueño (25-nov-2026). Quien remite a un candidato queda como dueño de la
 * remisión; otro usuario que la quiera cambiar le pide permiso, y mientras la solicitud esté
 * pendiente el candidato queda bloqueado. Solo ADMIN pasa sin permiso, dejando constancia.
 *
 * ms-hr responde 409 con `codigo`:
 *  - REMISION_AJENA: se ofrece pedir permiso (motivo obligatorio) → POST solicitudes.
 *  - REMISION_ADMIN_MOTIVO: ADMIN escribe el porqué y se reintenta con `motivo_admin_remision`.
 *  - REMISION_EN_SOLICITUD: el candidato está bloqueado; solo se informa.
 */
export interface EstadoRemision {
  proceso_id: number;
  publicacion_id?: number | null;
  dueno?: { usuario_id: string; nombre: string; remitido_at: string } | null;
  soy_dueno?: boolean;
  es_admin?: boolean;
  bloqueado?: boolean;
  soy_solicitante?: boolean;
  solicitud_pendiente?: {
    id: number;
    solicitante_nombre: string;
    creador_nombre: string;
    publicacion_actual: number | null;
    publicacion_pedida: number | null;
    motivo: string;
    creada_at: string;
  } | null;
}

export const CODIGOS_REMISION = ['REMISION_AJENA', 'REMISION_ADMIN_MOTIVO', 'REMISION_EN_SOLICITUD', 'BAJA_EN_SOLICITUD'];

@Injectable({ providedIn: 'root' })
export class RemisionCandadoService {
  private http = inject(HttpClient);
  /** Pill «… en solicitud» del candidato (28-nov): se relee cuando algo cambia aquí. */
  private solicitudes = inject(SolicitudesAprobacionService);
  private base = `${(environment.apiUrl || '').replace(/\/$/, '')}/gestion_contratacion/remision`;

  /** Sube cada vez que algo cambia (solicitud enviada, respondida…) para que el aviso relea. */
  readonly version = signal(0);

  estado(procesoId: number | string): Observable<EstadoRemision> {
    return this.http.get<EstadoRemision>(`${this.base}/estado/${procesoId}/`);
  }
  solicitar(body: { proceso_id: number; motivo: string; cambio: Record<string, any> }): Observable<any> {
    return this.http.post(`${this.base}/solicitudes/`, body);
  }
  aprobar(id: number, body: { comentario?: string; motivo?: string }): Observable<any> {
    return this.http.post(`${this.base}/solicitudes/${id}/aprobar/`, body);
  }
  rechazar(id: number, body: { comentario?: string; motivo?: string }): Observable<any> {
    return this.http.post(`${this.base}/solicitudes/${id}/rechazar/`, body);
  }
  cancelar(id: number): Observable<any> {
    return this.http.post(`${this.base}/solicitudes/${id}/cancelar/`, {});
  }

  /** ¿Es un 409 del candado de remisión? */
  esDelCandado(err: any): boolean {
    return err?.status === 409 && CODIGOS_REMISION.includes(err?.error?.codigo);
  }

  /**
   * Resuelve un 409 del candado. ADMIN con motivo → reintenta `reintentar` con la constancia.
   * Remisión ajena → ofrece pedir permiso y, enviada o no, vuelve a fallar con un `detail`
   * claro (quien llamó lo pinta como siempre). Otro error → se relanza tal cual.
   */
  manejar<T>(err: any, data: Record<string, any>, reintentar: (d: Record<string, any>) => Observable<T>): Observable<T> {
    if (!this.esDelCandado(err)) return throwError(() => err);
    const cuerpo = err.error ?? {};
    switch (cuerpo.codigo) {
      case 'REMISION_ADMIN_MOTIVO':
        return from(this.pedirTexto(
          'Constancia de ADMIN',
          `${cuerpo.detail ?? ''} Escribe por qué haces este cambio (queda registrado).`,
          'Motivo del cambio',
          'Guardar con constancia',
        )).pipe(switchMap((motivo) => motivo
          ? reintentar({ ...data, motivo_admin_remision: motivo })
          : throwError(() => this.cancelado('Cambio cancelado: falta la constancia de ADMIN.', err))));
      case 'REMISION_AJENA':
        return from(this.ofrecerSolicitud(cuerpo, data)).pipe(switchMap((detail) => throwError(() => this.cancelado(detail, err))));
      default: // REMISION_EN_SOLICITUD / BAJA_EN_SOLICITUD: el candidato está bloqueado
        this.version.update((v) => v + 1);
        this.solicitudes.avisarCambio();
        return throwError(() => err);
    }
  }

  private async ofrecerSolicitud(cuerpo: any, data: Record<string, any>): Promise<string> {
    Swal.close();
    const motivo = await this.pedirTexto(
      'Esta remisión tiene dueño',
      `${cuerpo.detail} Si la pides, ${cuerpo.creador_nombre} recibe un aviso y un correo, `
        + 'y el candidato queda bloqueado hasta que responda.',
      '¿Por qué necesitas cambiarla?',
      `Pedir permiso a ${cuerpo.creador_nombre}`,
    );
    if (!motivo) return 'No se cambió la remisión: es de ' + cuerpo.creador_nombre + '.';
    try {
      const cambio: Record<string, any> = {};
      for (const k of ['publicacion', 'vacante_tipo', 'vacante_salario', 'vacante_fecha_prueba',
        'vacante_direccion', 'vacante_detalle_cargo']) {
        if (k in data) cambio[k] = data[k];
      }
      if (!('publicacion' in cambio)) cambio['publicacion'] = cuerpo.publicacion_pedida ?? null;
      const r: any = await firstValueFrom(this.solicitar({ proceso_id: cuerpo.proceso_id, motivo, cambio }));
      this.version.update((v) => v + 1);
      this.solicitudes.avisarCambio();
      await Swal.fire({ icon: 'success', title: 'Solicitud enviada', text: r?.detail });
      return r?.detail || 'Solicitud enviada.';
    } catch (e: any) {
      const msg = e?.error?.detail || 'No se pudo enviar la solicitud.';
      await Swal.fire({ icon: 'error', title: 'No se envió', text: msg });
      return msg;
    }
  }

  /** Pide un texto obligatorio (mínimo 5 letras). null si se cancela. */
  async pedirTexto(titulo: string, texto: string, placeholder: string, boton: string): Promise<string | null> {
    Swal.close();
    const { value, isConfirmed } = await Swal.fire({
      title: titulo,
      text: texto,
      input: 'textarea',
      inputPlaceholder: placeholder,
      showCancelButton: true,
      confirmButtonText: boton,
      cancelButtonText: 'Cancelar',
      inputValidator: (v) => (!v || v.trim().length < 5) ? 'Escribe el motivo (mínimo 5 letras).' : null,
    });
    return isConfirmed && value ? String(value).trim() : null;
  }

  /** Error que ya se le explicó a la persona: quien llamó lo pinta con este `detail`. */
  private cancelado(detail: string, original: any): any {
    return { ...original, status: 409, error: { ...(original?.error ?? {}), detail, message: detail }, remisionManejada: true };
  }
}
