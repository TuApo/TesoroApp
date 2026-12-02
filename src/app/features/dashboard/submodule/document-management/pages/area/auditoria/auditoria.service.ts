import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

export type EstadoCelda = 'OK' | 'SIN_ASIGNAR' | 'FALTA';

export interface ColumnaExigida { id: number; nombre: string; nivel: 'PERSONA' | 'CONTRATO'; }
export interface OpcionesAuditoria {
  exigidos: ColumnaExigida[];
  catalogo: ColumnaExigida[];
  empresas: string[];
  oficinas: string[];
  temporales: string[];
}
export interface FilaMatriz {
  procesoId: number;
  cedula: string;
  nombre: string | null;
  codigoContrato: string | null;
  fechaIngreso: string | null;
  fechaRetiro: string | null;
  activo: boolean;
  temporal: string | null;
  empresaUsuaria: string | null;
  oficina: string | null;
  exigidos: number;
  cumplidos: number;
  sinAsignar: number;
  faltan: number;
  pct: number;
  celdas: Record<string, { estado: EstadoCelda; documentoId: number | null }>;
}
export interface Matriz {
  columnas: ColumnaExigida[];
  items: FilaMatriz[];
  siguiente: number | null;
  revisados: number;
  parcial: boolean;
  total: number | null;
}
export interface FiltrosMatriz {
  empresa?: string;
  oficina?: string;
  temporal?: string;
  situacion?: string;
  cedula?: string;
  ingresoDesde?: string;
  ingresoHasta?: string;
  estado?: string;
  tipos?: number[];
}
export interface PorTipo { id: number; nombre: string; nivel: string; ok: number; sinAsignar: number; faltan: number; pct: number; }
export interface PorGrupo { nombre: string; contratos: number; completos: number; pct: number; }
export interface Tablero {
  contratos: number; completos: number; incompletos: number; pct: number; truncado: boolean; calculadoEn: string;
  porTipo: PorTipo[]; porEmpresa: PorGrupo[]; porOficina: PorGrupo[];
}
export interface Huerfano { owner: string; motivo: string; documentos: number; ultimoDocumentoId: number; ultimoTipo: string | null; }
export interface PaginaHuerfanos { items: Huerfano[]; siguiente: string | null; revisados: number; }
export interface EventoBitacora {
  id: number; accion: string; cedula: string | null; documentoId: number | null; tipoId: number | null; tipo: string | null;
  procesoId: number | null; novedadId: number | null; detalle: string | null; actor: string; actorNombre: string | null; en: string;
}
export interface PaginaBitacora { items: EventoBitacora[]; siguiente: number | null; }
export interface FiltrosBitacora { accion?: string; cedula?: string; desde?: string; hasta?: string; }

/** Claves snake_case: es la respuesta del expediente por contrato. */
export interface ExpedientePersona {
  cedula: string;
  proceso_id: number | null;
  contract_number: string | null;
  contratos: { proceso_id: number; codigo_contrato: string | null; fecha_ingreso: string | null; contrato_activo: boolean | null;
    empresa_usuaria: string | null; seleccionado: boolean; tiene_contrato: boolean }[];
  exigidos: { type_id: number; type_name: string; nivel: string; estado: EstadoCelda; document_id: number | null; file_url: string | null;
    uploaded_at: string | null; asignacion: string | null }[];
  sin_asignar: { document_id: number; type_id: number; type_name: string; file_url: string | null; file_name?: string | null }[];
  avisos: string[];
}

@Injectable({ providedIn: 'root' })
export class AuditoriaService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_documental/area/auditoria`;

  opciones(): Observable<OpcionesAuditoria> { return this.http.get<OpcionesAuditoria>(`${this.base}/opciones`); }

  matriz(f: FiltrosMatriz, cursor: number | null, limite: number): Observable<Matriz> {
    let p = this.params(f).set('limite', limite);
    if (cursor != null) p = p.set('cursor', cursor);
    return this.http.get<Matriz>(`${this.base}/matriz`, { params: p });
  }

  exportar(f: FiltrosMatriz): Observable<Blob> {
    return this.http.get(`${this.base}/exportar`, { params: this.params(f), responseType: 'blob' });
  }

  tablero(f: FiltrosMatriz): Observable<Tablero> {
    const { empresa, oficina, temporal, situacion } = f;
    return this.http.get<Tablero>(`${this.base}/tablero`, { params: this.params({ empresa, oficina, temporal, situacion }) });
  }

  persona(cedula: string, procesoId: number | null): Observable<ExpedientePersona> {
    let p = new HttpParams().set('cedula', cedula);
    if (procesoId != null) p = p.set('procesoId', procesoId);
    return this.http.get<ExpedientePersona>(`${this.base}/persona`, { params: p });
  }

  subir(cedula: string, tipoId: number, procesoId: number | null, archivo: File): Observable<unknown> {
    const form = new FormData();
    form.append('cedula', cedula);
    form.append('tipoId', String(tipoId));
    if (procesoId != null) form.append('procesoId', String(procesoId));
    form.append('archivo', archivo, archivo.name);
    return this.http.post(`${this.base}/subir`, form);
  }

  asignar(documentoId: number, procesoId: number): Observable<unknown> {
    return this.http.post(`${this.base}/asignar`, { documentoId, procesoId });
  }

  huerfanos(cursor: string | null, limite: number): Observable<PaginaHuerfanos> {
    let p = new HttpParams().set('limite', limite);
    if (cursor) p = p.set('cursor', cursor);
    return this.http.get<PaginaHuerfanos>(`${this.base}/huerfanos`, { params: p });
  }

  bitacora(f: FiltrosBitacora, cursor: number | null, limite: number): Observable<PaginaBitacora> {
    let p = this.params(f).set('limite', limite);
    if (cursor != null) p = p.set('cursor', cursor);
    return this.http.get<PaginaBitacora>(`${this.base}/bitacora`, { params: p });
  }

  private params(f: object): HttpParams {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(f)) {
      if (Array.isArray(v)) { if (v.length) p = p.set(k, v.join(',')); }
      else if (v) p = p.set(k, String(v).trim());
    }
    return p;
  }
}
