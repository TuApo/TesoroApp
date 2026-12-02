import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

export interface Permisos { consultar: boolean; exportar: boolean; gestionar: boolean; bitacora: boolean; predeterminar: boolean; }
export interface TipoDoc { id: number; nombre: string; codigo: string | null; }
export interface EmpresaUsuaria { nombre: string; personas: number; }

export interface DocCelda { id: number; titulo: string | null; fecha: string | null; archivo: string | null; mime: string | null; tamano: number; }
export interface Celda { n: number; ultimo: string | null; docs: DocCelda[]; }
export interface PersonaMasiva {
  cedula: string; nombre: string | null; empresaUsuaria: string | null; oficina: string | null; total: number;
  tipos: Record<string, Celda>;
}
export interface TipoMasivo { id: number; nombre: string; codigo: string | null; personas: number; documentos: number; }
export interface ResultadoMasivo {
  personas: PersonaMasiva[]; tipos: TipoMasivo[]; sinDocumentos: string[]; noEncontradas: string[];
  invalidas: string[]; repetidas: number; totalDocumentos: number;
}

export interface Seccion { nombre: string; tipos: number[]; }
export interface ConfigOrganizacion {
  niveles: string[]; secciones: Seccion[]; otros: string; nombreOtros: string; numerarSecciones: boolean;
  carpetaPersona: string; nombreArchivo: string; soloVigentes: boolean; unPdfPorPersona: boolean;
}
export interface Organizacion {
  id: string; nombre: string; descripcion: string | null; alcance: string; predeterminada: boolean; config: ConfigOrganizacion;
  sistema: boolean; creadoPorNombre: string | null; actualizadoPorNombre: string | null; actualizadoEn: string | null; puedeEditar: boolean;
}
export interface Etiqueta { code: string; nombre: string; }
export interface ListadoOrganizaciones {
  sistema: Organizacion[]; guardadas: Organizacion[]; predeterminadaMasiva: string; predeterminadaIndividual: string;
  niveles: Etiqueta[]; marcadores: Etiqueta[]; puedeCrear: boolean; puedePredeterminar: boolean;
}
export interface OrganizacionIn { nombre: string; descripcion: string | null; alcance: string; predeterminada: boolean; config: ConfigOrganizacion; }
export interface VistaPrevia { archivos: { cedula: string; tipo: string; rutas: string[]; omitido: boolean }[]; descripcion: string[]; }

export interface Criterios {
  cedulas: string[]; tipos: number[]; documentos: number[];
  organizacion: ConfigOrganizacion | null; organizacionNombre: string | null; eleccion: string | null;
}
export type EstadoCaso = 'ABIERTO' | 'CERRADO' | 'ARCHIVADO';
export interface Caso {
  id: number; nombre: string; descripcion: string | null; solicitante: string | null; paraCuando: string | null; criterios: Criterios;
  estado: EstadoCaso; personas: number; creadoPorNombre: string | null; esMio: boolean; creadoEn: string; actualizadoPorNombre: string | null;
  actualizadoEn: string | null; usadoEn: string | null; puedeEditar: boolean; exportaciones: Exportacion[] | null;
}
export interface CasoIn { nombre: string; descripcion: string | null; solicitante: string | null; paraCuando: string | null; criterios: Criterios; estado?: EstadoCaso; }
export interface Plantilla { id: number; nombre: string; tipos: number[]; creadoPor: string; creadoPorNombre: string | null; actualizadoEn: string | null; }

export type EstadoExportacion = 'PENDIENTE' | 'ARMANDO' | 'LISTA' | 'ERROR' | 'VENCIDA' | 'CANCELADA';
export interface Exportacion {
  id: number; casoId: number | null; nombre: string; estado: EstadoExportacion; total: number; avance: number; incluidos: number; omitidos: number;
  bytes: number; error: string | null; solicitadoPorNombre: string | null; esMia: boolean; creadaEn: string; listaEn: string | null;
  venceEn: string | null; personas: number; organizacion: string | null; puedeDescargar: boolean; puedeDetener: boolean;
}

export interface FiltrosBitacora { persona?: string; actor?: string; via?: string; accion?: string; desde?: string; hasta?: string; }
export interface FilaBitacora {
  id: number; creadoEn: string; actorId: string; actorUsuario: string | null; cedula: string | null; personaNombre: string | null;
  via: string; viaNombre: string; accion: string; accionNombre: string; referencia: string | null; ip: string | null;
}
export interface PaginaBitacora { filas: FilaBitacora[]; total: number; totalEsMinimo: boolean; hayMas: boolean; vias: Etiqueta[]; acciones: Etiqueta[]; }
export interface ResumenBitacora {
  personas: { cedula: string; nombre: string | null; consultas: number; quienes: number; ultima: string | null }[];
  actores: { actorId: string; usuario: string | null; consultas: number; personas: number; ultima: string | null }[];
}

@Injectable({ providedIn: 'root' })
export class ExpedientesService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_documental/area/expedientes`;

  permisos(): Observable<Permisos> { return this.http.get<Permisos>(`${this.base}/permisos`); }
  tipos(): Observable<TipoDoc[]> { return this.http.get<TipoDoc[]>(`${this.base}/tipos`); }
  empresas(): Observable<EmpresaUsuaria[]> { return this.http.get<EmpresaUsuaria[]>(`${this.base}/ubicaciones`); }
  personasDe(empresa: string, oficina?: string): Observable<{ cedulas: string[]; truncado: boolean }> {
    return this.http.get<{ cedulas: string[]; truncado: boolean }>(`${this.base}/ubicaciones/personas`, { params: this.params({ empresa, oficina }) });
  }

  masiva(texto: string, tipos: number[]): Observable<ResultadoMasivo> {
    return this.http.post<ResultadoMasivo>(`${this.base}/masiva`, { texto, tipos });
  }
  contenido(id: number): Observable<Blob> { return this.http.get(`${this.base}/documentos/${id}/contenido`, { responseType: 'blob' }); }

  casos(q: string, estado: EstadoCaso, mios: boolean): Observable<{ filas: Caso[] }> {
    return this.http.get<{ filas: Caso[] }>(`${this.base}/casos`, { params: this.params({ q, estado, mios: mios ? 'true' : '' }) });
  }
  caso(id: number): Observable<Caso> { return this.http.get<Caso>(`${this.base}/casos/${id}`); }
  crearCaso(c: CasoIn): Observable<Caso> { return this.http.post<Caso>(`${this.base}/casos`, c); }
  editarCaso(id: number, c: CasoIn): Observable<Caso> { return this.http.put<Caso>(`${this.base}/casos/${id}`, c); }
  archivarCaso(id: number): Observable<void> { return this.http.delete<void>(`${this.base}/casos/${id}`); }

  plantillas(): Observable<Plantilla[]> { return this.http.get<Plantilla[]>(`${this.base}/plantillas`); }
  guardarPlantilla(nombre: string, tipos: number[]): Observable<Plantilla[]> { return this.http.post<Plantilla[]>(`${this.base}/plantillas`, { nombre, tipos }); }
  quitarPlantilla(id: number): Observable<void> { return this.http.delete<void>(`${this.base}/plantillas/${id}`); }

  pedirExportacion(nombre: string, casoId: number | null, criterios: Criterios): Observable<Exportacion> {
    return this.http.post<Exportacion>(`${this.base}/exportaciones`, { nombre, casoId, criterios });
  }
  exportaciones(casoId?: number): Observable<{ filas: Exportacion[] }> {
    return this.http.get<{ filas: Exportacion[] }>(`${this.base}/exportaciones`, { params: this.params({ casoId }) });
  }
  descargar(id: number): Observable<Blob> { return this.http.get(`${this.base}/exportaciones/${id}/descarga`, { responseType: 'blob' }); }
  detener(id: number): Observable<Exportacion> { return this.http.delete<Exportacion>(`${this.base}/exportaciones/${id}`); }

  organizaciones(): Observable<ListadoOrganizaciones> { return this.http.get<ListadoOrganizaciones>(`${this.base}/organizaciones`); }
  crearOrganizacion(o: OrganizacionIn): Observable<Organizacion> { return this.http.post<Organizacion>(`${this.base}/organizaciones`, o); }
  editarOrganizacion(id: string, o: OrganizacionIn): Observable<Organizacion> { return this.http.put<Organizacion>(`${this.base}/organizaciones/${id}`, o); }
  quitarOrganizacion(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/organizaciones/${id}`); }
  vistaPrevia(config: ConfigOrganizacion): Observable<VistaPrevia> { return this.http.post<VistaPrevia>(`${this.base}/organizaciones/vista-previa`, { config }); }

  bitacora(f: FiltrosBitacora, limite: number, offset: number): Observable<PaginaBitacora> {
    return this.http.get<PaginaBitacora>(`${this.base}/bitacora`, { params: this.params({ ...f, limite, offset }) });
  }
  resumenBitacora(desde?: string, hasta?: string): Observable<ResumenBitacora> {
    return this.http.get<ResumenBitacora>(`${this.base}/bitacora/resumen`, { params: this.params({ desde, hasta }) });
  }
  csvBitacora(f: FiltrosBitacora): Observable<Blob> {
    return this.http.get(`${this.base}/bitacora/csv`, { params: this.params({ ...f }), responseType: 'blob' });
  }

  private params(f: Record<string, unknown>): HttpParams {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== null && v !== '') p = p.set(k, String(v).trim());
    return p;
  }
}
