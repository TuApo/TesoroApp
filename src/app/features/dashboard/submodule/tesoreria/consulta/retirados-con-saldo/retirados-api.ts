import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '@/environments/environment';
import { parametros } from '../../compartido/utiles/parametros';

/**
 * Cliente de «Retirados con saldo» v2 (`/gestion_tesoreria/v2/retirados/**`, ms-payroll; R4-T9…T11, reunión 27-nov;
 * contrato en `reuniones/20261127/r4-retirados-contrato.md`).
 *
 * Solo salen las personas retiradas según la nómina cuya LIQUIDACIÓN DE RETIRO quedó con total a pagar NEGATIVO (leído
 * del PDF): sirve para la cuenta de cobro a los proveedores que entregaron mercados después del retiro y para descontar
 * el saldo si la persona reingresa. Todo es de quien ADMINISTRA tesorería (403 para los demás) y viaja en snake_case.
 * Esta API no entra en la cola offline: sin red falla a la vista.
 */

/** Estado según la nómina. */
export type EstadoNomina = 'RETIRADO' | 'REINGRESO';

/** Filtro de estado de la lista (`TODOS` = los dos). */
export type FiltroEstado = EstadoNomina | 'TODOS';

/** Avance de la lectura de los PDF en segundo plano. */
export type EstadoLectura = 'NUNCA' | 'EN_CURSO' | 'LISTA' | 'FALLIDA';

export interface DescuentoLiquidacion {
  concepto: string;
  valor: number | null;
}

/** Una persona-deuda: su liquidación de retiro negativa y lo que se le entregó después. */
export interface RetiradoLiquidacion {
  clave: string;
  numero_documento: string;
  nombre: string | null;
  empresa: string | null;
  centro_costo: string | null;
  finca?: string | null;
  sede?: string | null;
  fecha_ingreso?: string | null;
  fecha_retiro: string | null;
  /** Nombre de la liquidación en nómina: «Ret. 01 al 15 de Noviembre de 2026». */
  concepto: string | null;
  fecha_subida?: string | null;
  fecha_envio?: string | null;
  plantilla?: 'ALIANZA' | 'TRES_COPIAS' | string | null;
  /** TOTAL A PAGAR del PDF: siempre negativo en esta lista. */
  total_a_pagar: number | null;
  /** `null` en la plantilla de tres copias. */
  neto_nomina?: number | null;
  total_liquidacion?: number | null;
  descuento_prestamos?: number | null;
  prestamo_mercado?: number | null;
  prestamo_efectivo?: number | null;
  saldo_anterior?: number | null;
  /** neto + liquidación − préstamos = total (`null` si no aplica). */
  cuadra?: boolean | null;
  descuentos?: DescuentoLiquidacion[] | null;
  descuentos_texto?: string | null;
  enlace_pdf?: string | null;
  estado_nomina: EstadoNomina | string;
  /** `null` si no reingresó. */
  fecha_reingreso?: string | null;
  temporal_actual?: string | null;
  ya_en_desprendible_posterior?: boolean | null;
  desprendible_posterior?: string | null;
  /** R4-T10: lo que se suma a la deuda al reingresar (0 si sigue retirado). */
  saldo_por_descontar?: number | null;
  aviso?: string | null;
  mercados_despues_retiro?: number | null;
  valor_despues_retiro?: number | null;
  a_cobrar?: number | null;
  proveedores?: string[] | null;
  sacado_despues_liquidacion?: number | null;
  deuda_pendiente?: number | null;
}

/** Un mercado (u otra ejecución) hecho después del retiro o después de subir la liquidación. */
export interface MercadoDespuesRetiro {
  id: number | string;
  /** Instante ISO (UTC). */
  fecha: string | null;
  codigo_autorizacion: string | null;
  codigo_ejecucion: string | null;
  tipo: string | null;
  proveedor: string | null;
  ejecutado_por?: string | null;
  valor: number | null;
  a_cobrar: number | null;
  despues_del_retiro: boolean;
  en_liquidacion: boolean;
}

export interface DetalleRetirado extends RetiradoLiquidacion {
  mercados?: MercadoDespuesRetiro[] | null;
}

export interface ResumenRetirados {
  personas: number;
  total_negativo: number;
  deuda_pendiente?: number;
  mercados_despues_retiro: number;
  valor_despues_retiro: number;
  a_cobrar: number;
  /** Conteos por estado con los demás filtros (para las pestañas). */
  retirados: number;
  reingresados: number;
  suma_retirados?: number;
  suma_reingresados?: number;
}

export interface LecturaLiquidaciones {
  estado: EstadoLectura | string;
  id?: number | null;
  motivo?: string | null;
  iniciada_por?: string | null;
  iniciada_en?: string | null;
  terminada_en?: string | null;
  poblacion?: number | null;
  pendientes?: number | null;
  hechas?: number | null;
  leidas?: number | null;
  negativas_nuevas?: number | null;
  sin_total?: number | null;
  no_disponibles?: number | null;
  error?: string | null;
}

export interface CoberturaLiquidaciones {
  leidas: number;
  negativas: number;
  sin_total?: number;
  no_disponibles?: number;
  suma_negativas?: number;
  ventana_dias: number;
}

/** `GET /liquidaciones/lectura`: la lectura con la cobertura dentro. */
export interface EstadoDeLectura extends LecturaLiquidaciones {
  cobertura?: CoberturaLiquidaciones | null;
}

export interface PaginaLiquidaciones {
  modo_prueba?: boolean;
  items: RetiradoLiquidacion[];
  total: number;
  pagina: number;
  por_pagina: number;
  resumen?: ResumenRetirados | null;
  empresas?: string[] | null;
  lectura?: LecturaLiquidaciones | null;
  cobertura?: CoberturaLiquidaciones | null;
  parametros?: Record<string, unknown> | null;
}

export interface FiltrosLiquidaciones {
  /** Cédula o nombre. */
  q?: string | null;
  empresa?: string | null;
  estado?: FiltroEstado | null;
  /** Fecha de retiro, `YYYY-MM-DD`. */
  desde?: string | null;
  hasta?: string | null;
  proveedor?: string | null;
}

@Injectable({ providedIn: 'root' })
export class RetiradosApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2/retirados`;

  /**
   * Una página (base 0) de la lista. Por defecto, el total a pagar más negativo primero.
   * `orden` = `<columna>,asc|desc`; una columna desconocida responde 400 `ORDEN_INVALIDO`.
   */
  lista(filtros: FiltrosLiquidaciones = {}, pagina = 0, porPagina = 50, orden: string | null = null): Observable<PaginaLiquidaciones> {
    return this.http.get<PaginaLiquidaciones>(`${this.base}/liquidaciones`, {
      params: parametros({ ...filtros, pagina, por_pagina: porPagina, orden }),
    });
  }

  /** Una persona con sus mercados posteriores. 404 `NO_ES_RETIRADO_CON_SALDO`. */
  detalle(cedula: string): Observable<DetalleRetirado> {
    return this.http.get<DetalleRetirado>(`${this.base}/liquidaciones/${encodeURIComponent(cedula.trim())}`);
  }

  /** Excel de todo el filtro (sin página): hoja por persona-deuda y «Cuenta de cobro por proveedor». */
  excel(filtros: FiltrosLiquidaciones = {}): Observable<Blob> {
    return this.http.get(`${this.base}/liquidaciones/excel`, { params: parametros(filtros), responseType: 'blob' });
  }

  /** Avance de la lectura de los PDF (la que va o la última terminada). */
  lectura(): Observable<EstadoDeLectura> {
    return this.http.get<EstadoDeLectura>(`${this.base}/liquidaciones/lectura`);
  }

  /** Lanza la lectura de los PDF en segundo plano (o devuelve la que ya va). */
  actualizar(): Observable<LecturaLiquidaciones> {
    return this.http.post<LecturaLiquidaciones>(`${this.base}/liquidaciones/actualizar`, {});
  }

  /**
   * R4-T11: el total a pagar de los desprendibles más recientes de una cédula (Consulta › Desprendibles). Responde al
   * instante; lo que aún no se ha leído viene `LEYENDO` y se vuelve a preguntar mientras `pendientes > 0`.
   * Pide permiso de OPERAR tesorería (no de administrar).
   */
  totalesDesprendibles(cedula: string): Observable<TotalesDeDesprendibles> {
    return this.http.get<TotalesDeDesprendibles>(`${this.base}/desprendibles/${encodeURIComponent(cedula.trim())}/totales`);
  }
}

/** Cómo quedó la lectura del total de un desprendible. */
export type EstadoTotalDesprendible = 'LEIDO' | 'LEYENDO' | 'SIN_TOTAL' | 'NO_DISPONIBLE';

/** Total a pagar de un desprendible (fila de `tabla_desprendibles`), leído de su PDF. */
export interface TotalDesprendible {
  /** El mismo `id` de la fila que trae `/Desprendibles/traerDesprendibles`. */
  id: number;
  concepto: string | null;
  fecha_subida: string | null;
  es_liquidacion: boolean;
  /** Liquidación: TOTAL A PAGAR; quincena: lo consignado. Puede ser negativo. */
  total_a_pagar: number | null;
  estado: EstadoTotalDesprendible | string;
  enlace: string | null;
}

export interface TotalesDeDesprendibles {
  cedula: string;
  modo_prueba: boolean;
  /** Cuántos desprendibles (los más recientes) se leen. */
  recientes?: number;
  /** Cuántos siguen `LEYENDO` en segundo plano. */
  pendientes?: number;
  desprendibles: TotalDesprendible[];
}
