import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpEvent } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

export type RenewalMode = 'NONE' | 'FIXED_PERIOD' | 'ANNUAL' | 'CUSTOM_DATE';

export interface RenewalConfig {
  mode: RenewalMode;
  validityDays?: number | null;
  /** Día fijo de vencimiento, MM-DD. */
  annualExpiryDate?: string | null;
  alertBeforeDays?: number | null;
  alertEmail?: boolean | null;
  alertDashboard?: boolean | null;
}

export interface AcceptanceConditions {
  requiresPhoto?: boolean | null;
  requiresSignature?: boolean | null;
  requiredFields?: string[] | null;
  mustContainPhrases?: string[] | null;
  minPages?: number | null;
  maxPages?: number | null;
  blockOnFailure?: boolean | null;
}

/** De dónde llega lo que se guarda con un tipo. CARPETA: no recibe archivos, agrupa otros tipos. */
export type TipoFuente = 'MODULO' | 'FORMULARIO' | 'PERIODICO' | 'CARGUE' | 'FORANEO' | 'CARPETA';

export interface FuenteTipo {
  tipo: TipoFuente;
  /** Dónde se ve en TuApo, en palabras («Nómina › Novedades»). */
  modulo?: string | null;
  /** Ruta absoluta de la app para abrir esa pantalla. */
  ruta?: string | null;
  automatico?: boolean | null;
  formularioId?: string | null;
  formularioNombre?: string | null;
  frecuencia?: 'DIARIA' | 'SEMANAL' | 'QUINCENAL' | 'MENSUAL' | 'TRIMESTRAL' | 'SEMESTRAL' | 'ANUAL' | 'BAJO_DEMANDA' | null;
  sistema?: string | null;
  detalle?: string | null;
}

/** Fila de GET /gestion_documental/area/tipos. `name` es el nombre visible; `nombreBase`, el `name` real de la tabla. */
export interface TipoFila {
  id: number;
  name: string;
  nombreBase: string;
  codigo: string | null;
  parentId: number | null;
  estado: boolean;
  collectionMode: string;
  slotCount: number;
  retentionDays: number;
  skipOcr: boolean;
  documentos: number;
  referencias: number;
  fuente: FuenteTipo | null;
  renovacion: RenewalConfig | null;
  condiciones: AcceptanceConditions | null;
  exigido: boolean;
}

/** El nodo que pintan el visor 3D, la lista y el panel. */
export interface DocumentTypeNode {
  id: number;
  /** codigo ?? name. */
  code: string;
  name: string;
  nombre_base?: string;
  codigo?: string | null;
  parent_id: number | null;
  estado: boolean;
  collection_mode?: string;
  slot_count?: number;
  retention_days?: number;
  skip_ocr?: boolean;
  documentos?: number;
  acceptance_conditions?: AcceptanceConditions | null;
  renewal_config?: RenewalConfig | null;
  fuente?: FuenteTipo | null;
  is_required?: boolean;
  /** Muestras activas: el clasificador de paquetes las usa para reconocerlo. */
  referencias?: number;
  subtypes: DocumentTypeNode[];
}

export interface Ficha {
  fuente: FuenteTipo | null;
  renovacion: RenewalConfig | null;
  condiciones: AcceptanceConditions | null;
  exigido: boolean;
}

export interface PermisosEstructura {
  estructura: boolean;
  referencias: boolean;
  retencionPreview: boolean;
}

export interface Muestra {
  id: number;
  typeId: number;
  etiqueta: string | null;
  nombre: string;
  paginas: number;
  tieneTexto: boolean;
  piezaId: number | null;
  creadoEn: string;
}

@Injectable({ providedIn: 'root' })
export class EstructuraService {
  private readonly http = inject(HttpClient);
  private readonly tipos_ = `${environment.apiUrl}/gestion_documental/area/tipos`;
  private readonly arbol_ = `${environment.apiUrl}/gestion_documental/area/arbol`;

  tipos(): Observable<TipoFila[]> { return this.http.get<TipoFila[]>(this.tipos_); }
  permisos(): Observable<PermisosEstructura> { return this.http.get<PermisosEstructura>(`${this.tipos_}/permisos`); }
  crear(r: { nombre: string; padreId: number | null; modo: string; skipOcr: boolean; ficha: Ficha }): Observable<{ id: number }> {
    return this.http.post<{ id: number }>(this.tipos_, r);
  }
  /** El nombre va al nombre visible: `table_document_type.name` no cambia. */
  editar(id: number, c: { nombre?: string; activo?: boolean; skipOcr?: boolean }): Observable<void> {
    return this.http.patch<void>(`${this.tipos_}/${id}`, c);
  }
  guardarFicha(id: number, f: Ficha): Observable<void> { return this.http.put<void>(`${this.tipos_}/${id}/ficha`, f); }
  /** 0 días = sin plazo. Hasta 500 ids. No borra ni marca documentos. */
  cambiarRetencion(ids: number[], retentionDays: number): Observable<{ actualizados: number }> {
    return this.http.patch<{ actualizados: number }>(`${this.tipos_}/retencion`, { ids, retentionDays });
  }

  muestras(id: number): Observable<Muestra[]> { return this.http.get<Muestra[]>(`${this.arbol_}/${id}/muestras`); }
  subirMuestra(id: number, archivo: File, etiqueta?: string | null): Observable<HttpEvent<Muestra>> {
    const f = new FormData();
    f.append('archivo', archivo, archivo.name);
    if (etiqueta) f.append('etiqueta', etiqueta);
    return this.http.post<Muestra>(`${this.arbol_}/${id}/muestras`, f, { reportProgress: true, observe: 'events' });
  }
  quitarMuestra(id: number): Observable<void> { return this.http.delete<void>(`${this.arbol_}/muestras/${id}`); }
  contenidoMuestra(id: number): Observable<Blob> { return this.http.get(`${this.arbol_}/muestras/${id}/contenido`, { responseType: 'blob' }); }
  hojaMuestra(id: number, n: number): Observable<Blob> { return this.http.get(`${this.arbol_}/muestras/${id}/hojas/${n}`, { responseType: 'blob' }); }
}
