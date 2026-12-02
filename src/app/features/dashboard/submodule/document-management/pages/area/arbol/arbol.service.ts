import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

export interface TipoNodo {
  id: number; nombre: string; nombreBase: string; codigo: string | null; padreId: number | null; modo: string; activo: boolean;
  documentos: number; piezas: number; dudosas: number; muestras: number; tienePerfil: boolean;
}
export interface ArbolRespuesta { tipos: TipoNodo[]; piezasSinClasificar: number; }
export interface TipoFicha {
  id: number; nombre: string; descripcion: string | null; palabrasClave: string[]; hojasMin: number | null; hojasMax: number | null;
  perfil: { titulos?: string[]; frases?: string[]; campos?: string[]; muestras?: number; hojas?: { min: number; max: number; tipica: number } } | null;
  perfilEn: string | null;
}
export interface Ejemplo { piezaId: number; archivoId: number; cedula: string; archivo: string; desde: number; hasta: number; anio: number | null; etiqueta: string; confianza: number | null; documentId: number | null; }
export interface Sugerencia {
  id: number; piezaId: number; archivoId: number; cedula: string; archivo: string; desde: number; hasta: number;
  tipoActualId: number | null; tipoActual: string | null; sugeridoId: number; sugerido: string; confianza: number | null; clase: string; motivo: string | null;
}
export interface Reconfirmacion { revisadas: number; ok: number; dudosas: number; sugeridas: number; sinTexto: number; siguiente: number | null; }
export interface Muestra { id: number; typeId: number; etiqueta: string | null; nombre: string; paginas: number; tieneTexto: boolean; piezaId: number | null; creadoEn: string; }
export interface FusionAvance { movidos: number; pendientes: number; terminada: boolean; }

@Injectable({ providedIn: 'root' })
export class ArbolService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_documental/area/arbol`;

  arbol(inactivos: boolean): Observable<ArbolRespuesta> { return this.http.get<ArbolRespuesta>(this.base, { params: { inactivos } }); }
  crear(nombre: string, padreId: number | null, modo: string): Observable<{ id: number }> { return this.http.post<{ id: number }>(this.base, { nombre, padreId, modo }); }
  cambiar(id: number, c: { nombre?: string; padreId?: number; quitarPadre?: boolean; modo?: string; activo?: boolean }): Observable<void> {
    return this.http.patch<void>(`${this.base}/${id}`, { nombre: null, padreId: null, quitarPadre: null, modo: null, activo: null, ...c });
  }
  ficha(id: number): Observable<TipoFicha> { return this.http.get<TipoFicha>(`${this.base}/${id}/ficha`); }
  guardarReglas(id: number, r: { descripcion: string | null; palabrasClave: string[]; hojasMin: number | null; hojasMax: number | null }): Observable<TipoFicha> {
    return this.http.put<TipoFicha>(`${this.base}/${id}/reglas`, r);
  }
  perfil(id: number): Observable<TipoFicha> { return this.http.post<TipoFicha>(`${this.base}/${id}/perfil`, null); }
  fusionar(id: number, destinoId: number): Observable<FusionAvance> { return this.http.post<FusionAvance>(`${this.base}/${id}/fusionar`, { destinoId }); }
  ejemplos(id: number): Observable<Ejemplo[]> { return this.http.get<Ejemplo[]>(`${this.base}/${id}/ejemplos`); }
  dudosos(id: number): Observable<Sugerencia[]> { return this.http.get<Sugerencia[]>(`${this.base}/${id}/dudosos`); }
  reconfirmar(id: number, cursor: number | null): Observable<Reconfirmacion> {
    return this.http.post<Reconfirmacion>(`${this.base}/${id}/reconfirmar`, null, { params: cursor == null ? {} : { cursor } });
  }
  aplicar(ids: number[]): Observable<{ aplicadas: number }> { return this.http.post<{ aplicadas: number }>(`${this.base}/sugerencias/aplicar`, { ids }); }
  descartar(ids: number[]): Observable<{ descartadas: number }> { return this.http.post<{ descartadas: number }>(`${this.base}/sugerencias/descartar`, { ids }); }
  muestras(id: number): Observable<Muestra[]> { return this.http.get<Muestra[]>(`${this.base}/${id}/muestras`); }
  subirMuestra(id: number, archivo: File, etiqueta: string | null): Observable<Muestra> {
    const f = new FormData();
    f.append('archivo', archivo, archivo.name);
    if (etiqueta) f.append('etiqueta', etiqueta);
    return this.http.post<Muestra>(`${this.base}/${id}/muestras`, f);
  }
  quitarMuestra(id: number): Observable<void> { return this.http.delete<void>(`${this.base}/muestras/${id}`); }
}
