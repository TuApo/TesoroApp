import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

export interface Regla { id: number; nombre: string; tipo: string; valor: string | null; severidad: string; activo: boolean; orden: number; }
export interface Validador { id: number; tipoId: number; tipo: string; activo: boolean; reglas: Regla[]; }
export interface TipoDoc { id: number; nombre: string; }
export interface ReglaEntrada { nombre: string; tipo: string; valor: string | null; severidad: string; activo?: boolean; orden?: number; }
export interface Ejecucion { procesados: number; porEstado: Record<string, number>; siguiente: number | ''; }
export interface FilaResultado {
  id: number; documentoId: number; cedula: string; tipo: string; estado: string; errores: number; advertencias: number; ejecutadoEn: string;
}
export interface PaginaResultados { items: FilaResultado[]; siguiente: number | ''; }
export interface DetalleRegla { reglaId: number; nombre: string; severidad: string; cumple: boolean; detalle: string | null; }
export interface DetalleResultado { id: number; tipo: string; estado: string; ejecutadoEn: string; reglas: DetalleRegla[]; }

@Injectable({ providedIn: 'root' })
export class ValidadoresService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_documental/area/validadores`;

  listar(): Observable<Validador[]> { return this.http.get<Validador[]>(this.base); }
  tipos(): Observable<TipoDoc[]> { return this.http.get<TipoDoc[]>(`${this.base}/tipos`); }
  crear(tipoId: number): Observable<{ id: number }> { return this.http.post<{ id: number }>(this.base, { tipoId }); }
  activar(id: number, activo: boolean): Observable<unknown> { return this.http.put(`${this.base}/${id}`, { activo }); }
  crearRegla(id: number, r: ReglaEntrada): Observable<unknown> { return this.http.post(`${this.base}/${id}/reglas`, r); }
  actualizarRegla(id: number, reglaId: number, r: ReglaEntrada): Observable<unknown> { return this.http.put(`${this.base}/${id}/reglas/${reglaId}`, r); }
  ejecutar(id: number, cursor: number | null): Observable<Ejecucion> { return this.http.post<Ejecucion>(`${this.base}/${id}/ejecutar`, { cursor }); }

  resultados(estado: string | null, tipoId: number | null, cursor: number | null): Observable<PaginaResultados> {
    let params = new HttpParams().set('limite', 100);
    if (estado) params = params.set('estado', estado);
    if (tipoId != null) params = params.set('tipoId', tipoId);
    if (cursor != null) params = params.set('cursor', cursor);
    return this.http.get<PaginaResultados>(`${this.base}/resultados`, { params });
  }

  detalle(documentoId: number): Observable<DetalleResultado[]> {
    return this.http.get<DetalleResultado[]>(`${this.base}/resultados/documento/${documentoId}`);
  }
}
