import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

export type OrigenCargue = 'HISTORICO' | 'MASIVA_CARPETA' | 'INDIVIDUAL';

export interface Cargue {
  versionId: number;
  documentoId: number;
  cedula: string;
  tipo: string;
  archivo: string | null;
  tamano: number;
  subidoEn: string;
  subidoPor: string | null;
  origen: OrigenCargue;
  ocr: string;
  version: number;
  nombre: string | null;
}

export interface FiltrosCargues {
  cedula?: string;
  archivo?: string;
  origen?: string;
  desde?: string;
  hasta?: string;
}

export interface PaginaCargues { items: Cargue[]; siguiente: number | ''; }
export interface ResumenCargues { total: number; porOrigen: Record<string, number>; sinOcr: number; }

@Injectable({ providedIn: 'root' })
export class CarguesService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_documental/area/cargues`;

  listar(f: FiltrosCargues, cursor: number | null, limite: number): Observable<PaginaCargues> {
    let params = this.params(f).set('limite', limite);
    if (cursor != null) params = params.set('cursor', cursor);
    return this.http.get<PaginaCargues>(this.base, { params });
  }

  resumen(f: FiltrosCargues): Observable<ResumenCargues> {
    return this.http.get<ResumenCargues>(`${this.base}/resumen`, { params: this.params(f) });
  }

  private params(f: FiltrosCargues): HttpParams {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(f)) if (v) p = p.set(k, String(v).trim());
    return p;
  }
}
