import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';

import { environment } from '@/environments/environment';
import { SIN_COLA_OFFLINE } from '@/app/core/turnos-api-base/nodo.interceptor';
import { conectarSse, tokenActual } from '../../turnos/service/sse.util';
import {
  ActividadCatalogo, ComandoVr, EmparejarVisor, EstadoConexion, EventoStream, EventoVr, FiltroHistorial, NuevaPersonaInvitada,
  NuevaSesion, Pagina, PersonaVr, RecordJuego, ResumenCandidatoVr, SalaVr, SesionResumen, SesionVr, TipoComando,
  VisorVr,
} from '../models/vr.models';
import { VrFuente } from './vr-fuente';

export const VR_BASE = `${environment.apiUrl}/api/v1/vr`;

/**
 * Cliente real de ms-vr. Ninguna petición pasa por la cola offline: un `pause` o un
 * `start_session` reproducido minutos después actuaría sobre otra persona. Sin red, falla
 * a la vista y la operadora lo repite.
 */
@Injectable({ providedIn: 'root' })
export class VrHttpFuente extends VrFuente {
  private http = inject(HttpClient);
  private ctx = () => ({ context: new HttpContext().set(SIN_COLA_OFFLINE, true) });

  salas() { return this.http.get<SalaVr[]>(`${VR_BASE}/salas`, this.ctx()); }
  crearSala(nombre: string) { return this.http.post<SalaVr>(`${VR_BASE}/salas`, { nombre }, this.ctx()); }

  visores() { return this.http.get<VisorVr[]>(`${VR_BASE}/visores`, this.ctx()); }
  emparejar(body: EmparejarVisor) { return this.http.post<VisorVr>(`${VR_BASE}/visores/emparejar`, body, this.ctx()); }
  editarVisor(id: number, cambios: Partial<Pick<VisorVr, 'nombre' | 'color' | 'sala_id'>>) {
    return this.http.patch<VisorVr>(`${VR_BASE}/visores/${id}`, cambios, this.ctx());
  }
  revocarVisor(id: number) { return this.http.delete<void>(`${VR_BASE}/visores/${id}/token`, this.ctx()); }
  comandoVisor(visorId: number, tipo: TipoComando, datos: Record<string, unknown> = {}) {
    return this.http.post<ComandoVr>(`${VR_BASE}/visores/${visorId}/comandos`, { tipo, datos }, this.ctx());
  }

  buscarPersonas(q: string) {
    return this.http.get<PersonaVr[]>(`${VR_BASE}/personas/buscar`, { ...this.ctx(), params: { q } });
  }
  crearPersona(body: NuevaPersonaInvitada) { return this.http.post<PersonaVr>(`${VR_BASE}/personas`, body, this.ctx()); }

  crearSesion(body: NuevaSesion) { return this.http.post<SesionVr>(`${VR_BASE}/sesiones`, body, this.ctx()); }
  sesion(id: string) { return this.http.get<SesionVr>(`${VR_BASE}/sesiones/${encodeURIComponent(id)}`, this.ctx()); }
  eventos(id: string, desde?: number | null) {
    const params = desde != null ? new HttpParams().set('desde', String(desde)) : undefined;
    return this.http.get<EventoVr[]>(`${VR_BASE}/sesiones/${encodeURIComponent(id)}/eventos`, { ...this.ctx(), params });
  }
  comando(sesionId: string, tipo: TipoComando, datos: Record<string, unknown> = {}) {
    return this.http.post<ComandoVr>(`${VR_BASE}/sesiones/${encodeURIComponent(sesionId)}/comandos`, { tipo, datos }, this.ctx());
  }
  vincular(sesionId: string, persona: { persona_id?: number | string; numero_documento?: string }) {
    return this.http.post<SesionVr>(`${VR_BASE}/sesiones/${encodeURIComponent(sesionId)}/vincular`, persona, this.ctx());
  }

  historial(f: FiltroHistorial): Observable<Pagina<SesionResumen>> {
    let params = new HttpParams().set('page', String(f.page)).set('size', String(f.size));
    for (const k of ['desde', 'hasta', 'persona', 'visor', 'modo', 'estado', 'aprobado'] as const) {
      const v = f[k];
      if (v !== undefined && v !== null && v !== '') params = params.set(k, String(v));
    }
    // Acepta lista plana, Page de Spring (content/total_elements) o {filas,total}.
    return this.http.get<any>(`${VR_BASE}/sesiones`, { ...this.ctx(), params }).pipe(map(r => {
      if (Array.isArray(r)) return { filas: r, total: r.length };
      const filas = r?.content ?? r?.contenido ?? r?.items ?? r?.filas ?? [];
      return { filas, total: Number(r?.total_elements ?? r?.totalElements ?? r?.total ?? filas.length) };
    }));
  }

  informePdf(sesionId: string) {
    return this.http.get(`${VR_BASE}/sesiones/${encodeURIComponent(sesionId)}/informe.pdf`, { ...this.ctx(), responseType: 'blob' });
  }
  certificadoPdf(certificadoId: number) {
    return this.http.get(`${VR_BASE}/certificados/${certificadoId}.pdf`, { ...this.ctx(), responseType: 'blob' });
  }
  anularCertificado(certificadoId: number, motivo: string) {
    return this.http.post<void>(`${VR_BASE}/certificados/${certificadoId}/anular`, { motivo }, this.ctx());
  }

  actividades() { return this.http.get<ActividadCatalogo[]>(`${VR_BASE}/actividades`, this.ctx()); }
  informeCargosPdf(sesionId: string) {
    return this.http.get(`${VR_BASE}/sesiones/${encodeURIComponent(sesionId)}/informe-cargos.pdf`, { ...this.ctx(), responseType: 'blob' });
  }

  records(juego?: string | null) {
    const params = juego ? new HttpParams().set('juego', juego) : undefined;
    return this.http.get<RecordJuego[]>(`${VR_BASE}/juegos/records`, { ...this.ctx(), params });
  }
  resumenCandidato(numeroDocumento: string) {
    return this.http.get<ResumenCandidatoVr>(`${VR_BASE}/candidatos/${encodeURIComponent(numeroDocumento)}/resumen`, this.ctx());
  }

  stream(onEvento: (e: EventoStream) => void, onEstado: (e: EstadoConexion) => void) {
    return conectarSse(`${VR_BASE}/eventos/stream`, {
      token: tokenActual(),
      onEstado,
      onEvento: (nombre, datos) => {
        if (nombre === 'visor' || nombre === 'sesion' || nombre === 'evento' || nombre === 'alerta') {
          onEvento({ nombre, datos } as EventoStream);
        }
      },
    });
  }
}
