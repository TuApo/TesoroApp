import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { SIN_REINTENTO_429 } from '@/app/core/interceptors/reintento-429.interceptor';
import { environment } from '@/environments/environment';
import type { DatosLibranza } from '../../autorizaciones/libranza/libranza-pdf';
import type { TipoOperacionTesoreria } from '../../compartido/tipos';
import { parametros } from '../../compartido/utiles/parametros';

/**
 * Cliente del historial de tesorería (`/gestion_tesoreria/v2/historial/**`, ms-payroll;
 * CONTRATO-TESORERIA.md §3.5): la tabla paginada con sus totales, los valores de los filtros y
 * la descarga a Excel de todo lo filtrado.
 *
 * Filtrar, ordenar, paginar y sumar lo hace el servidor: aquí solo viajan los parámetros, en
 * snake_case. Solo lectura. Esta API no entra en la cola offline: sin red la llamada falla a la vista.
 */

/** Un movimiento de tesorería (una fila de `tesoreria_transacciones`). */
export interface MovimientoHistorial {
  id: number;
  numero_documento: string;
  nombre: string | null;
  /** Instante ISO en UTC. */
  autorizado_en: string | null;
  /** Para los históricos lo deduce el servidor del texto del concepto. */
  tipo_operacion: TipoOperacionTesoreria | string | null;
  /** Concepto tal como quedó guardado («Mercado», «Dinero Autorizacion»…). */
  concepto: string | null;
  monto_autorizado: number | null;
  /** Valor real de la ejecución; `null` si no se ha ejecutado. */
  monto_ejecutado: number | null;
  estado: string;
  autorizado_por: string | null;
  ejecutado_por: string | null;
  ejecutado_en: string | null;
  cuotas: number | null;
  observacion: string | null;
  temporal: string | null;
  finca: string | null;
  sede_autorizacion: string | null;
  sede_ejecucion: string | null;
  codigo_autorizacion: string | null;
  /**
   * R4-T6: el ÚNICO código de ejecución de la plataforma (autorización + «-EJ»), ya calculado por el servidor; el front
   * lo pasa igual por `codigoEjecucion` (`autorizaciones/utiles/codigos`) por si habla con un servidor anterior.
   */
  codigo_ejecucion: string | null;
  /** R4-T6: el código que guardó el escritorio o la tienda aliada, solo como referencia interna (no es otro código). */
  codigo_ejecucion_interno?: string | null;
  /** R4-T8: quién recibió el bono («Recibió: el titular (carné revisado)» o «Recibió: X, C.C. Y, con carta …»). */
  recibio?: string | null;
  /** `MOSTRADOR`, `FERIA`… o `null` cuando viene del programa de escritorio. */
  origen: string | null;
  forma_pago: string | null;
  giro_estado: string | null;
  vence_en: string | null;
  /** Monto imposible (error de digitación): se ve, pero no entra en los totales. */
  atipica: boolean;
}

export interface TotalesHistorial {
  monto_autorizado: number;
  monto_ejecutado: number;
  /** Aditiva: filas del filtro que quedaron fuera de las sumas por monto imposible. */
  atipicas?: number | null;
}

export interface PaginaHistorial {
  items: MovimientoHistorial[];
  total: number;
  /** Base 0. */
  pagina: number;
  por_pagina: number;
  /** Sumas de TODO lo filtrado, no de la página. */
  totales: TotalesHistorial | null;
}

/** Filtros del historial y de su Excel. Fechas en `YYYY-MM-DD` (días de Bogotá, inclusive). */
export interface FiltrosHistorial {
  /** Texto libre: cédula, nombre o código. */
  q?: string | null;
  /** Cédula exacta. */
  documento?: string | null;
  /** Uno o varios tipos (viajan separados por comas). */
  tipo_operacion?: string | string[] | null;
  estado?: string | string[] | null;
  desde?: string | null;
  hasta?: string | null;
  autorizado_por?: string | null;
  ejecutado_por?: string | null;
  temporal?: string | null;
  sede?: string | null;
  origen?: string | null;
  min_cuotas?: number | null;
  con_observacion?: boolean | null;
}

/** Orden de la tabla: una clave de `MovimientoHistorial` y su sentido. */
export interface OrdenHistorial {
  campo: string;
  direccion: 'asc' | 'desc';
}

/** Valores de los desplegables: lo que de verdad aparece en los datos. */
export interface OpcionesFiltroHistorial {
  temporales: string[];
  sedes: string[];
  autorizadores: string[];
  origenes: string[];
  estados: string[];
  tipos_operacion: string[];
  /** Aditiva. */
  ejecutores?: string[];
}

@Injectable({ providedIn: 'root' })
export class HistorialApi {

  private readonly http = inject(HttpClient);
  private readonly raiz = `${environment.apiUrl}/gestion_tesoreria/v2`;
  private readonly base = `${this.raiz}/historial`;

  /** Una página del historial (`pagina` base 0) con los totales de todo el filtro. */
  historial(
    filtros: FiltrosHistorial = {}, pagina = 0, porPagina = 50, orden: OrdenHistorial | null = null,
  ): Observable<PaginaHistorial> {
    return this.http.get<PaginaHistorial>(this.base, {
      params: parametros({ ...filtros, pagina, por_pagina: porPagina, orden: textoDeOrden(orden) }),
    });
  }

  /**
   * Excel de TODO lo filtrado (no solo la página). El servidor admite hasta 50.000 filas; por
   * encima responde 400 `DEMASIADAS_FILAS` y hay que acotar el filtro.
   */
  excel(filtros: FiltrosHistorial = {}, orden: OrdenHistorial | null = null): Observable<Blob> {
    return this.http.get(`${this.base}/excel`, {
      params: parametros({ ...filtros, orden: textoDeOrden(orden) }),
      responseType: 'blob',
    });
  }

  /** Valores para los desplegables de filtro (temporales, sedes, autorizadores…). */
  opcionesDeFiltro(): Observable<OpcionesFiltroHistorial> {
    return this.http.get<OpcionesFiltroHistorial>(`${this.base}/filtros`);
  }

  /**
   * Datos de la libranza de un movimiento, para reimprimirla (contrato §3.3). Sirve para
   * cualquier transacción, también las que vinieron del programa de escritorio.
   *
   * Tiene límite de NEGOCIO por cuenta (L-T-AUD): pasado el tope responde 429 `DEMASIADAS_CONSULTAS` con
   * `reintentar_en_minutos`. Va con `SIN_REINTENTO_429` para que el interceptor global no la repita: repetirla
   * solo tarda ~3 s más y le cuenta al servidor dos consultas que nadie pidió. La pantalla muestra los minutos.
   */
  libranza(transaccionId: number): Observable<DatosLibranza> {
    return this.http.get<DatosLibranza>(`${this.raiz}/autorizaciones/${transaccionId}/libranza`, {
      context: new HttpContext().set(SIN_REINTENTO_429, true),
    });
  }
}

/** `{campo:'nombre', direccion:'asc'}` → `nombre,asc` (formato del parámetro `orden`). */
export function textoDeOrden(orden: OrdenHistorial | null | undefined): string | null {
  return orden?.campo ? `${orden.campo},${orden.direccion === 'asc' ? 'asc' : 'desc'}` : null;
}
