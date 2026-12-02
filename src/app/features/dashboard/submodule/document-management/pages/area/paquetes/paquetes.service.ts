import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

export type EstadoPaquete = 'PENDIENTE' | 'EN_REVISION' | 'COMPLETO';
export type EstadoPieza = 'PROPUESTA' | 'REVISADA' | 'PUBLICADA';

export interface PaqueteResumen {
  id: number; cedula: string; nombre: string | null; estado: EstadoPaquete; origen: string;
  archivos: number; piezas: number; publicadas: number; sinClasificar: number; actualizadoEn: string;
}
export interface Pieza {
  id: number; archivoId: number; desde: number; hasta: number; typeId: number | null; tipo: string | null;
  anio: number | null; contrato: string | null; datos: Record<string, unknown> | null; confianza: number | null;
  origen: string; estado: EstadoPieza; grupoHojas: string | null; nombreFinal: string | null;
  documentId: number | null; versionId: number | null; vigente: boolean | null;
}
export interface ArchivoPaquete {
  id: number; nombre: string; sha256: string; tamano: number; paginas: number; lecturaEstado: string | null;
  piezas: Pieza[]; hojasSinAsignar: [number, number][];
}
export interface PaqueteDetalle { paquete: PaqueteResumen; notas: string | null; archivos: ArchivoPaquete[]; iaDisponible: boolean; }
export interface Pagina<T> { items: T[]; total: number; }
export interface SubirRespuesta {
  paqueteId: number; cedula: string; paqueteCreado: boolean; archivosCreados: number; archivosExistentes: number;
  paginas: number; rechazados: string[];
}
export interface PiezaEntrada {
  desde: number; hasta: number; typeId: number | null; anio: number | null; contrato: string | null;
  datos: Record<string, unknown> | null; grupoHojas: string | null;
}
export interface PublicarItem {
  piezaId: number; ok: boolean; documentId: number | null; versionId: number | null; nombreFinal: string | null;
  vigente: boolean | null; yaPublicada: boolean; error: string | null;
}
export interface PublicarRespuesta { publicadas: number; fallidas: number; pendientes: number; items: PublicarItem[]; estadoPaquete: EstadoPaquete; }
export interface Segmento { desde: number; hasta: number; typeId: number | null; }
export interface PartirResultado { piezaId: number; ok: boolean; mensaje: string; partes: number; simulado: boolean; }
export interface ParteAnalisis {
  desde: number; hasta: number; motivo: string; typeId: number | null; tipo: string | null;
  confianza: number | null; motivoTipo: string | null; cedula: string | null;
}
export interface Analisis { archivoId: number; hojas: number; hojasConTexto: number; partes: ParteAnalisis[]; aplicado: boolean; aviso: string | null; }

@Injectable({ providedIn: 'root' })
export class PaquetesService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_documental/area/paquetes`;

  listar(q: string, estado: string | null, limite: number, desde: number): Observable<Pagina<PaqueteResumen>> {
    let params = new HttpParams().set('limite', limite).set('desde', desde);
    if (q.trim()) params = params.set('q', q.trim());
    if (estado) params = params.set('estado', estado);
    return this.http.get<Pagina<PaqueteResumen>>(this.base, { params });
  }
  ver(id: number): Observable<PaqueteDetalle> { return this.http.get<PaqueteDetalle>(`${this.base}/${id}`); }
  editar(id: number, c: { nombre?: string; notas?: string }): Observable<PaqueteResumen> { return this.http.patch<PaqueteResumen>(`${this.base}/${id}`, c); }

  subir(cedula: string, nombre: string | null, typeId: number | null, archivos: File[]): Observable<SubirRespuesta> {
    const f = new FormData();
    f.append('cedula', cedula);
    if (nombre) f.append('nombre', nombre);
    if (typeId != null) f.append('typeId', String(typeId));
    archivos.forEach(a => f.append('archivos', a, a.name));
    return this.http.post<SubirRespuesta>(`${this.base}/subir`, f);
  }

  hoja(archivoId: number, n: number, dpi: number): Observable<Blob> {
    return this.http.get(`${this.base}/archivos/${archivoId}/hojas/${n}`, { params: { dpi }, responseType: 'blob' });
  }
  contenido(archivoId: number): Observable<Blob> { return this.http.get(`${this.base}/archivos/${archivoId}/contenido`, { responseType: 'blob' }); }
  guardarPiezas(archivoId: number, piezas: PiezaEntrada[], revisadas: boolean): Observable<PaqueteDetalle> {
    return this.http.put<PaqueteDetalle>(`${this.base}/archivos/${archivoId}/piezas`, { piezas, revisadas });
  }
  quitarArchivo(archivoId: number): Observable<PaqueteResumen> { return this.http.delete<PaqueteResumen>(`${this.base}/archivos/${archivoId}`); }
  mover(archivoId: number, cedula: string): Observable<PaqueteResumen> { return this.http.post<PaqueteResumen>(`${this.base}/archivos/${archivoId}/mover`, { cedula, nombre: null }); }
  analizar(archivoId: number, aplicar: boolean): Observable<Analisis> {
    return this.http.post<Analisis>(`${this.base}/archivos/${archivoId}/analizar`, null, { params: { aplicar } });
  }
  leerIa(archivoId: number): Observable<{ iniciada: boolean }> { return this.http.post<{ iniciada: boolean }>(`${this.base}/archivos/${archivoId}/leer-ia`, null); }
  publicar(id: number, piezaIds: number[] | null, incluirPropuestas: boolean): Observable<PublicarRespuesta> {
    return this.http.post<PublicarRespuesta>(`${this.base}/${id}/publicar`, { piezaIds, incluirPropuestas, confianzaMinima: null });
  }
  partir(piezaId: number, segmentos: Segmento[], juntar: boolean, soloSimular: boolean): Observable<PartirResultado[]> {
    return this.http.post<PartirResultado[]>(`${this.base}/piezas/partir`, { items: [{ piezaId, segmentos, queda: null, juntar }], soloSimular });
  }
  reclasificar(piezaId: number, typeId: number): Observable<void> { return this.http.post<void>(`${this.base}/piezas/${piezaId}/reclasificar`, { typeId }); }
}
