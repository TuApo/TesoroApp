import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

export type EstadoNovedad = 'ABIERTA' | 'EN_CURSO' | 'BLOQUEADA' | 'CERRADA';
export type PrioridadNovedad = 'BAJA' | 'NORMAL' | 'ALTA' | 'URGENTE';

export const CATEGORIAS_NOVEDAD: Record<string, string> = {
  FALTA_DOCUMENTO: 'Falta un documento',
  DOCUMENTO_EQUIVOCADO: 'Documento equivocado o de otra persona',
  DATOS_INCORRECTOS: 'Datos incorrectos',
  VENCIDO: 'Documento vencido',
  ILEGIBLE: 'Documento ilegible o incompleto',
  OTRA: 'Otra novedad',
};
export const ESTADOS_NOVEDAD: Record<EstadoNovedad, string> = {
  ABIERTA: 'Abierta', EN_CURSO: 'En curso', BLOQUEADA: 'Bloqueada', CERRADA: 'Cerrada',
};
export const MAX_ADJUNTOS = 10;
export const MAX_MB_ADJUNTO = 15;

export interface Novedad {
  id: number;
  categoria: string;
  categoriaNombre: string | null;
  descripcion: string;
  contextoTexto: string | null;
  paraCuando: string | null;
  inmediato: boolean;
  prioridad: PrioridadNovedad;
  estado: EstadoNovedad;
  personaCedula: string | null;
  personaNombre: string | null;
  procesoId: number | null;
  tipoId: number | null;
  tipoNombre: string | null;
  documentoId: number | null;
  pantalla: string;
  url: string | null;
  reportadoPorNombre: string | null;
  mia: boolean;
  creadaEn: string;
  actualizadaEn: string;
  adjuntos: number;
}

export interface AdjuntoNovedad { n: number; nombre: string; mime: string; tamano: number; }
export interface EventoNovedad {
  estadoAnterior: EstadoNovedad | null; estado: EstadoNovedad; comentario: string | null;
  actorNombre: string | null; actor: string; en: string;
}
export interface DetalleNovedad {
  novedad: Novedad; tabla: string[][] | null; adjuntos: AdjuntoNovedad[]; eventos: EventoNovedad[]; puedeAtender: boolean;
}
export interface PaginaNovedades { items: Novedad[]; siguiente: number | null; }

export interface FiltrosNovedades { persona?: string; estado?: string; q?: string; mias?: boolean; }

export interface NovedadNueva {
  categoria: string;
  descripcion: string;
  contextoTexto?: string | null;
  paraCuando?: string | null;
  inmediato?: boolean;
  prioridad?: PrioridadNovedad;
  personaCedula?: string | null;
  personaNombre?: string | null;
  procesoId?: number | null;
  tipoId?: number | null;
  tipoNombre?: string | null;
  documentoId?: number | null;
  pantalla: string;
  url?: string | null;
  tabla?: string[][] | null;
}

/** Lo que la pantalla de origen ya sabe al abrir el reporte. */
export type ContextoNovedad = Partial<NovedadNueva> & { pantalla: string };

/** Filas de una tabla pegada de Excel (tabulador y salto de línea). Vacío si no parece tabla. */
export function tablaDeTexto(texto: string): string[][] {
  if (!texto.includes('\t')) return [];
  return texto.replace(/\r/g, '').split('\n').filter(l => l.trim()).map(l => l.split('\t').map(c => c.trim()));
}

@Injectable({ providedIn: 'root' })
export class NovedadesService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_documental/area/novedades`;

  listar(f: FiltrosNovedades, cursor: number | null, limite: number): Observable<PaginaNovedades> {
    let p = new HttpParams().set('limite', limite);
    for (const [k, v] of Object.entries(f)) if (v) p = p.set(k, String(v).trim());
    if (cursor != null) p = p.set('cursor', cursor);
    return this.http.get<PaginaNovedades>(this.base, { params: p });
  }

  detalle(id: number): Observable<DetalleNovedad> { return this.http.get<DetalleNovedad>(`${this.base}/${id}`); }

  reportar(datos: NovedadNueva, archivos: File[]): Observable<Novedad> {
    const form = new FormData();
    form.append('datos', JSON.stringify(datos));
    archivos.forEach(a => form.append('archivos', a, a.name));
    return this.http.post<Novedad>(this.base, form);
  }

  cambiarEstado(id: number, estado: EstadoNovedad, comentario: string | null): Observable<Novedad> {
    return this.http.post<Novedad>(`${this.base}/${id}/estado`, { estado, comentario });
  }

  adjunto(id: number, n: number): Observable<Blob> {
    return this.http.get(`${this.base}/${id}/adjuntos/${n}`, { responseType: 'blob' });
  }
}
