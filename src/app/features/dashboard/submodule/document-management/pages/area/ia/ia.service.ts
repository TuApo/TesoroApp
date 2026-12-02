import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

export interface EstadoIa {
  habilitada: boolean; configurada: boolean; servicioOk: boolean; documentosActivos: number; documentosIndexados: number;
  fragmentos: number | null; mensaje: string | null;
}
export interface FuenteIa {
  n: number; documentoId: number; cedula: string; tipo: string; titulo: string | null; pagina: number | null;
  seccion: string | null; texto: string; puntaje: number;
}
export interface RespuestaIa {
  estado: 'LISTA' | 'SIN_RESULTADOS' | 'APAGADA' | 'NO_DISPONIBLE'; mensaje: string | null; respuesta: string | null;
  fuentes: FuenteIa[]; cedulas: string[];
}
export interface ConsultaIa { id: number; accion: string; pregunta: string; estado: string; fuentes: string | null; creadoEn: string; }
export interface RestriccionIa { tipoId: number; tipo: string; roles: string; }

@Injectable({ providedIn: 'root' })
export class IaService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_documental/area/ia`;

  estado(): Observable<EstadoIa> { return this.http.get<EstadoIa>(`${this.base}/estado`); }

  preguntar(pregunta: string, cedula: string | null): Observable<RespuestaIa> {
    return this.http.post<RespuestaIa>(`${this.base}/preguntar`, { pregunta, cedula: cedula || null });
  }

  consultas(): Observable<ConsultaIa[]> { return this.http.get<ConsultaIa[]>(`${this.base}/consultas`); }

  restricciones(): Observable<RestriccionIa[]> { return this.http.get<RestriccionIa[]>(`${this.base}/restricciones`); }

  restringir(tipoId: number, roles: string[]): Observable<unknown> {
    return this.http.put(`${this.base}/restricciones/${tipoId}`, { roles });
  }
}
