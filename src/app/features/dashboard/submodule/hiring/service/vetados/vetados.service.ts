import { Injectable, Inject, PLATFORM_ID, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Observable, catchError, from, switchMap, throwError } from 'rxjs';
import { CABECERA_DESDE_CACHE } from '../../../../../../core/interceptors/offline.interceptor';
import { SyncService } from '../../../../../../core/sync/sync.service';
import { isPlatformBrowser } from '@angular/common';
import { environment } from '@/environments/environment';
import { sinTildesDeep } from '../../shared/sin-tildes.helper';

@Injectable({
  providedIn: 'root'
})
export class VetadosService {

  private apiUrl = environment.apiUrl;
  private readonly sync = inject(SyncService);

  constructor(private http: HttpClient, @Inject(PLATFORM_ID) private platformId: Object) { }

  // Enviar reporte de candidato vetado (queda guardado sin tildes ni ñ)
  enviarReporte(reporte: any, sede: string): Observable<any> {
    reporte.sede = sede;
    return this.http.post(`${this.apiUrl}/vetados/vetados/`, sinTildesDeep(reporte));
  }

  // Listar reportes de candidatos vetados
  listarReportesVetados(): Observable<any> {
    return this.http.get(`${this.apiUrl}/vetados/vetados`,);
  }

  /**
   * Reportes de una cédula. Con red, el servidor. Sin red, la caché de esa consulta (solo existe si se
   * precargó) unida a la lista que bajó el motor de sync: la caché pudo guardarse antes del reporte.
   * Sin lista completa en el equipo, y sin red, lanza `LISTA_VETADOS_NO_DISPONIBLE`: no se puede afirmar
   * que la persona no tiene reportes, y quien llama lo debe decir.
   */
  listarReportesVetadosPorCedula(cedula: string): Observable<any> {
    return this.http.get<any[]>(`${this.apiUrl}/vetados/vetados/${cedula}`, { observe: 'response' }).pipe(
      switchMap(r => r.headers.has(CABECERA_DESDE_CACHE) ? from(this.conListaLocal(cedula, r.body, null)) : [r.body]),
      catchError(e => esSinServidor(e) ? from(this.conListaLocal(cedula, null, e)) : throwError(() => e)),
    );
  }

  private async conListaLocal(cedula: string, cache: any[] | null, error: unknown): Promise<any[]> {
    const local = await this.sync.vetadosDeCedula(cedula).catch(() => ({ lista: false, filas: [] as any[] }));
    const filas = [...(Array.isArray(cache) ? cache : [])];
    for (const f of local.filas) if (!filas.some(x => String(x?.id) === String(f.id))) filas.push(f);
    if (filas.length || local.lista) return filas;
    throw Object.assign(new Error('Sin red y sin la lista de vetados en este equipo'), { codigo: 'LISTA_VETADOS_NO_DISPONIBLE', causa: error });
  }

  // Traer datos de nombre completo de candidato
  traerNombreCompletoCandidato(cedula: string): Observable<any> {

    return this.http.get(`${this.apiUrl}/contratacion/traerNombreCompletoCandidato/${cedula}`,);
  }

  // Eliminar reporte de candidato vetado
  eliminarReporte(id: string): Observable<any> {

    return this.http.delete(`${this.apiUrl}/vetados/vetados/delete/${id}`,);
  }

  // Actualizar reporte de candidato vetado
  async actualizarReporte(reporte: any, Categoria: any): Promise<Observable<any>> {
    let nombreRol = "";
    Categoria.autorizado_por = nombreRol;
    // cambiar de id a categoria_id de categoria
    Categoria.categoria_id = Categoria.id;
    return this.http.put(`${this.apiUrl}/vetados/vetados/update/${reporte.id}`, Categoria);
  }

  uploadReporte901(file: File): Observable<any> {
    const fd = new FormData();
    fd.append('file', file);
    return this.http.post<any>(`${this.apiUrl}/vetados/bulk-upload/`, fd);
  }

  //------------------------ categorias ------------------------
  // Listar categorias de vetados
  listarCategorias(): Observable<any> {
    return this.http.get(`${this.apiUrl}/vetados/categorias`,);
  }

}

/** Sin red, o el gateway sin el servicio: lo que la lista local puede responder. Un 4xx no lo es. */
function esSinServidor(e: unknown): boolean {
  const st = (e as HttpErrorResponse)?.status;
  return st === undefined || st === 0 || st >= 500;
}
