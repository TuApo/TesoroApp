import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '@/environments/environment';
import { parametros } from '../../compartido/utiles/parametros';

/**
 * Cliente de la simulación de personal activo (`/gestion_tesoreria/v2/activos/**`, ms-payroll;
 * CONTRATO-TESORERIA.md §3.10).
 *
 * Es SOLO simulación: generar una guarda una foto de lo que pasaría si el personal activo de
 * tesorería saliera de contratación; consultar y exportar la leen. No existe un endpoint de
 * aplicar y nada de aquí cambia a ninguna persona. Solo para quien administra tesorería (403 al resto).
 */

export type AccionSimulada = 'ACTIVAR' | 'INACTIVAR' | 'CREAR' | 'SIN_CAMBIO';

export interface ResumenSimulacion {
  activar: number;
  inactivar: number;
  crear: number;
  sin_cambio: number;
  activos_contratacion: number;
  activos_tesoreria: number;
  inactivar_con_deuda: number;
  /** Aditivas. */
  activos_sin_contrato?: number | null;
  activar_ingreso_reciente?: number | null;
  crear_ingreso_reciente?: number | null;
  dias_ingreso_reciente?: number | null;
}

export interface Simulacion {
  id: number;
  generado_en: string | null;
  generado_por: string | null;
  fuente: string | null;
  resumen: ResumenSimulacion;
  /** Día de Bogotá contra el que se evaluaron los retiros. */
  fecha_referencia?: string | null;
  duracion_ms?: number | null;
  /** De las simulaciones viejas solo se conserva el resumen. */
  detalle_disponible?: boolean | null;
}

export interface FilaSimulada {
  numero_documento: string;
  nombre: string | null;
  accion: AccionSimulada | string;
  /** Ya en palabras. */
  motivo: string | null;
  motivo_codigo?: string | null;
  contrato: {
    fecha_ingreso: string | null;
    fecha_retiro: string | null;
    temporal: string | null;
    empresa_usuaria: string | null;
    centro_costo: string | null;
    activo: boolean | null;
    tipo_documento?: string | null;
    proceso_id?: number | null;
  } | null;
  tesoreria: {
    existe: boolean;
    activo: boolean | null;
    ingreso: string | null;
    temporal: string | null;
    deuda_total: number | null;
  } | null;
}

export interface Pagina<T> {
  items: T[];
  total: number;
  pagina: number;
  por_pagina: number;
}

export interface FiltrosFilasSimuladas {
  /** Una o varias acciones (viajan separadas por comas). */
  accion?: string | string[] | null;
  q?: string | null;
  con_deuda?: boolean | null;
  /** Solo contratos con ingreso desde ese día (`YYYY-MM-DD`). */
  ingreso_desde?: string | null;
  orden?: string | null;
}

@Injectable({ providedIn: 'root' })
export class ActivosApi {

  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2/activos/simulaciones`;

  /**
   * Genera una simulación nueva (tarda varios segundos: lee toda contratación). El servidor
   * admite una cada cierto tiempo: 409 `SIMULACION_RECIENTE` trae el `id` de la que ya existe.
   */
  generar(): Observable<Simulacion> {
    return this.http.post<Simulacion>(this.base, {});
  }

  simulaciones(pagina = 0, porPagina = 10): Observable<Pagina<Simulacion>> {
    return this.http.get<Pagina<Simulacion>>(this.base, { params: parametros({ pagina, por_pagina: porPagina }) });
  }

  simulacion(id: number): Observable<Simulacion> {
    return this.http.get<Simulacion>(`${this.base}/${id}`);
  }

  filas(id: number, filtros: FiltrosFilasSimuladas = {}, pagina = 0, porPagina = 50): Observable<Pagina<FilaSimulada>> {
    return this.http.get<Pagina<FilaSimulada>>(`${this.base}/${id}/filas`, {
      params: parametros({ ...filtros, pagina, por_pagina: porPagina }),
    });
  }

  /** Excel de las filas del filtro (sin paginar). */
  excel(id: number, filtros: FiltrosFilasSimuladas = {}): Observable<Blob> {
    return this.http.get(`${this.base}/${id}/excel`, { params: parametros(filtros), responseType: 'blob' });
  }
}
