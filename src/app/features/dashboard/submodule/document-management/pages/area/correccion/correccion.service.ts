import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';
import { Pagina, PartirResultado, Pieza, Segmento } from '../paquetes/paquetes.service';

export interface ItemCorreccion {
  id: number; clase: 'PARTIR' | 'MEZCLADO'; estado: 'PENDIENTE' | 'RESUELTO' | 'DESCARTADO'; piezaId: number | null; documentId: number | null;
  cedula: string | null; nombre: string | null; typeId: number | null; tipo: string | null; desde: number | null; hasta: number | null;
  motivo: string | null; nota: string | null; partida: boolean; cambiada: boolean; paqueteId: number | null; archivo: string | null;
  creadoEn: string; actualizadoEn: string;
}
export interface ResumenCorreccion { porClase: Record<string, Record<string, number>>; tiposPendientes: { typeId: number; tipo: string; total: number }[]; }
export interface Evento { accion: string; detalle: Record<string, unknown> | null; actor: string | null; en: string; }
export interface VersionDoc { id: number; numero: number; vigente: boolean; archivo: string | null; subidoEn: string; }
export interface DetalleCorreccion {
  item: ItemCorreccion; bitacora: Evento[]; piezasEnHojas: Pieza[]; versiones: VersionDoc[]; lecturaAjustada: Segmento[]; motivoLectura: string | null;
}
export interface FiltrosCorreccion { clase?: string | null; estado?: string | null; tipo?: number | null; q?: string; cambiada?: boolean; }

@Injectable({ providedIn: 'root' })
export class CorreccionService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_documental/area/correccion`;

  listar(f: FiltrosCorreccion, limite: number, desde: number): Observable<Pagina<ItemCorreccion>> {
    let p = new HttpParams().set('limite', limite).set('desde', desde);
    for (const [k, v] of Object.entries(f)) if (v !== null && v !== undefined && v !== '' && v !== false) p = p.set(k, String(v));
    return this.http.get<Pagina<ItemCorreccion>>(this.base, { params: p });
  }
  resumen(): Observable<ResumenCorreccion> { return this.http.get<ResumenCorreccion>(`${this.base}/resumen`); }
  ver(id: number): Observable<DetalleCorreccion> { return this.http.get<DetalleCorreccion>(`${this.base}/${id}`); }
  crear(c: { piezaId?: number; documentId?: number; motivo?: string }): Observable<ItemCorreccion> {
    return this.http.post<ItemCorreccion>(this.base, { clase: null, piezaId: null, documentId: null, motivo: null, lectura: null, ...c });
  }
  estado(id: number, estado: string, nota: string | null): Observable<ItemCorreccion> { return this.http.post<ItemCorreccion>(`${this.base}/${id}/estado`, { estado, nota }); }
  partir(id: number, segmentos: Segmento[] | null, juntar: boolean, soloSimular: boolean): Observable<PartirResultado> {
    return this.http.post<PartirResultado>(`${this.base}/${id}/partir`, { segmentos, queda: null, juntar, soloSimular });
  }
  asignar(documentId: number, cedula: string, motivo: string | null): Observable<{ documentId: number; antes: string; despues: string; nombre: string | null }> {
    return this.http.post<{ documentId: number; antes: string; despues: string; nombre: string | null }>(`${this.base}/documentos/${documentId}/asignar-persona`, { cedula, motivo });
  }
}
