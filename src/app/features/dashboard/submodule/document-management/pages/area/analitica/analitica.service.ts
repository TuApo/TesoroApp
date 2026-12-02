import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

export interface Kpis {
  subidos: number; subidosAnterior: number; deltaPct: number | null; reemplazos: number; bytes: number; personas: number;
  pendientes: number; fallidos: number; leidos: number; sinUsuario: number;
}
export interface Punto { periodo: string; subidos: number; reemplazos: number; fallidos: number; }
export interface Conteo { clave: string; etiqueta: string; total: number; }
export interface Alerta { tono: 'mal' | 'aviso' | 'info'; titulo: string; detalle: string; recomendacion: string; }
export interface Analisis {
  desde: string; hasta: string; granularidad: string; anteriorDesde: string; anteriorHasta: string;
  kpis: Kpis; serie: Punto[]; porTipo: Conteo[]; porOrigen: Conteo[] | null; calor: number[][]; alertas: Alerta[]; generadoEn: string;
}
export interface PersonaRendimiento { id: string; nombre: string | null; subidos: number; reemplazos: number; total: number; }
export interface Rendimiento { desde: string; hasta: string; personas: PersonaRendimiento[]; subidos: number; reemplazos: number; sinAtribuir: number; }
export interface ConteoRetencion { documentos: number; bytes: number; }
export interface TipoRetencion {
  tipoId: number; nombre: string; dias: number; diasConfigurados: number; simulado: boolean; disposicion: string | null;
  hoy: ConteoRetencion; en30Dias: ConteoRetencion; en90Dias: ConteoRetencion;
}
export interface PreviewRetencion { generadoEn: string; soloInforma: boolean; mensaje: string; tipos: TipoRetencion[]; }
export interface TipoDocumental { id: number; nombre: string; }

@Injectable({ providedIn: 'root' })
export class AnaliticaService {
  private readonly http = inject(HttpClient);
  private readonly area = `${environment.apiUrl}/gestion_documental/area`;

  analizar(desde: string, hasta: string, granularidad: string): Observable<Analisis> {
    let params = new HttpParams().set('desde', desde).set('hasta', hasta);
    if (granularidad) params = params.set('granularidad', granularidad);
    return this.http.get<Analisis>(`${this.area}/analitica`, { params });
  }

  rendimiento(desde: string, hasta: string): Observable<Rendimiento> {
    return this.http.get<Rendimiento>(`${this.area}/analitica/rendimiento`, { params: { desde, hasta } });
  }

  retencion(tipoId?: number | null, dias?: number | null): Observable<PreviewRetencion> {
    let params = new HttpParams();
    if (tipoId != null && dias != null) params = params.set('tipoId', tipoId).set('dias', dias);
    return this.http.get<PreviewRetencion>(`${this.area}/retencion-preview`, { params });
  }

  tipos(): Observable<TipoDocumental[]> {
    return this.http.get<TipoDocumental[]>(`${this.area}/validadores/tipos`);
  }
}
