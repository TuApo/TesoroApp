import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

export interface OpcionCliente { valor: string; texto: string; total: number | null; }
export interface ContextoSolicitudes {
  usuarioId: string; puedeAtender: boolean; puedeMarcarAdministracion: boolean;
  tipos: string[]; estados: string[]; prioridades: string[]; tiposDocumento: string[]; clientes: OpcionCliente[];
}
export interface Solicitud {
  id: number; tipo: string; estado: string; prioridad: string; titulo: string; descripcion: string | null;
  datos: Record<string, any>; clienteClave: string | null; clienteNombre: string | null;
  solicitanteId: string; solicitanteNombre: string | null; asignadoId: string | null; asignadoNombre: string | null;
  venceEn: string | null; motivoResolucion: string | null; administracionEstado: string;
  creadaEn: string | null; actualizadaEn: string | null; cerradaEn: string | null;
}
export interface EventoSolicitud { id: number; tipo: string; texto: string | null; actorId: string | null; actorNombre: string | null; en: string | null; }
export interface DetalleSolicitud { solicitud: Solicitud; eventos: EventoSolicitud[]; aviso?: string; }
export interface NuevaSolicitud {
  tipo: string; prioridad: string; descripcion: string | null; datos: Record<string, unknown>;
  clienteClave: string | null; clienteNombre: string | null;
}
export interface FiltrosSolicitudes { estado?: string; tipo?: string; q?: string; abiertas?: boolean; }
export interface VerificacionDocumento { tieneUsuario: boolean; esCandidato: boolean; nombre: string | null; }

@Injectable({ providedIn: 'root' })
export class SolicitudesService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_documental/area/solicitudes`;

  contexto(): Observable<ContextoSolicitudes> { return this.http.get<ContextoSolicitudes>(`${this.base}/contexto`); }

  listar(f: FiltrosSolicitudes, cursor: number | null, limite: number): Observable<{ items: Solicitud[]; siguiente: number | '' }> {
    let p = new HttpParams().set('limite', limite);
    if (f.estado) p = p.set('estado', f.estado);
    if (f.tipo) p = p.set('tipo', f.tipo);
    if (f.q?.trim()) p = p.set('q', f.q.trim());
    if (f.abiertas) p = p.set('abiertas', true);
    if (cursor != null) p = p.set('cursor', cursor);
    return this.http.get<{ items: Solicitud[]; siguiente: number | '' }>(this.base, { params: p });
  }

  crear(n: NuevaSolicitud): Observable<{ id: number }> { return this.http.post<{ id: number }>(this.base, n); }
  detalle(id: number): Observable<DetalleSolicitud> { return this.http.get<DetalleSolicitud>(`${this.base}/${id}`); }
  comentar(id: number, texto: string): Observable<DetalleSolicitud> { return this.accion(id, 'comentar', texto); }
  tomar(id: number): Observable<DetalleSolicitud> { return this.accion(id, 'tomar', null); }
  aprobar(id: number, texto: string | null): Observable<DetalleSolicitud> { return this.accion(id, 'aprobar', texto); }
  rechazar(id: number, texto: string): Observable<DetalleSolicitud> { return this.accion(id, 'rechazar', texto); }
  cancelar(id: number, texto: string | null): Observable<DetalleSolicitud> { return this.accion(id, 'cancelar', texto); }
  administracionHecha(id: number, texto: string | null): Observable<DetalleSolicitud> { return this.accion(id, 'administracion-hecha', texto); }

  verificarDocumento(documento: string): Observable<VerificacionDocumento> {
    return this.http.get<VerificacionDocumento>(`${this.base}/verificar-documento`, { params: new HttpParams().set('documento', documento.trim()) });
  }

  private accion(id: number, nombre: string, texto: string | null): Observable<DetalleSolicitud> {
    return this.http.post<DetalleSolicitud>(`${this.base}/${id}/${nombre}`, { texto });
  }
}
