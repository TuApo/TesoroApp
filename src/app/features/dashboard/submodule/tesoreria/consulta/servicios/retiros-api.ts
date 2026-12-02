import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '@/environments/environment';
import { parametros } from '../../compartido/utiles/parametros';
import type { Pagina } from './saldos-api';

/**
 * Cliente de la carga de retirados (`/gestion_tesoreria/v2/activos/retiros/**`, ms-payroll): la
 * plantilla de personas que se retiraron con el día del retiro (pedido de Nathalia, 13-nov).
 *
 *  - `simular` no cambia a nadie: dice qué pasaría con cada fila y cuánto queda debiendo cada persona.
 *  - `aplicar` deja RETIRADAS en la web y la Tienda a las filas «RETIRAR» de esa revisión (exige su
 *    `huella`); quien debe pasa a «Retirados con saldo».
 *  - Las cargas hechas se listan, se abren y se pueden anular.
 *
 * Solo para quien tiene el permiso (Nathalia, Heidy, Yeny y ADMIN): a los demás el servidor responde
 * 403. Todo viaja en snake_case y los errores llegan como `{codigo, mensaje}`. Esta API no entra en
 * la cola offline (`/gestion_tesoreria/v2/`): sin red falla a la vista.
 */

// ── Revisión ─────────────────────────────────────────────────────────────────────────────────────

/** Una fila de la plantilla, tal como viaja. */
export interface FilaRetiro {
  /** Número de fila que ve la persona (Excel o tabla de la página). */
  fila: number;
  cedula: string;
  /** `AAAA-MM-DD` si venía como fecha de Excel; el texto `DD/MM/AAAA` tal cual se escribió. */
  fecha_retiro: string;
  observacion?: string | null;
}

export type ResultadoRetiro =
  | 'RETIRAR' | 'YA_RETIRADO' | 'NO_EXISTE' | 'CEDULA_INVALIDA' | 'FECHA_INVALIDA' | 'FECHA_FUTURA'
  | 'REPETIDA' | 'INGRESO_POSTERIOR';

export interface FilaRevisionRetiro {
  fila: number;
  cedula: string;
  /** Documentos con que la persona existe (con y sin X). */
  documentos: string[];
  nombre: string | null;
  temporal: string | null;
  /** Ya leída por el servidor (`AAAA-MM-DD`), o `null` si no se entendió. */
  fecha_retiro: string | null;
  observacion: string | null;
  estado_actual: 'ACTIVO' | 'RETIRADO' | null;
  fuente_estado: 'NOMINA' | 'ESCRITORIO' | 'WEB' | null;
  ultimo_retiro: string | null;
  ultimo_ingreso: string | null;
  /** Lo que debe hoy (todas las columnas de deuda). */
  deuda_total: number | null;
  /** Solo las `RETIRAR` se cargan. */
  resultado: ResultadoRetiro | string;
  mensaje: string | null;
}

export interface ResumenRetiros {
  filas: number;
  retirar: number;
  ya_retirado: number;
  no_existe: number;
  invalidas: number;
  ingreso_posterior: number;
  /** De las que se retiran, cuántas deben algo… */
  con_deuda: number;
  /** …y cuánto deben entre todas. */
  deuda_total: number;
}

export interface RevisionRetiros {
  filas: FilaRevisionRetiro[];
  resumen: ResumenRetiros;
  /** Firma de la revisión: es lo que se confirma al aplicar. */
  huella: string;
}

// ── Aplicar ──────────────────────────────────────────────────────────────────────────────────────

export interface SolicitudCargaRetiros {
  /** La MISMA lista que se revisó. */
  filas: FilaRetiro[];
  /** 10 a 500 caracteres. */
  motivo: string;
  huella: string;
  /** La misma clave repetida devuelve la misma respuesta (`repetida: true`): reintentar no carga dos veces. */
  clave_idempotencia: string;
}

export interface RetirosCargados {
  /** `RET-…` */
  carga_id: string;
  aplicadas: number;
  resumen: ResumenRetiros;
  /** El refresco de «Retirados con saldo»: en menos de un minuto se ve. */
  refresco: 'EN_CURSO' | 'PROGRAMADO' | string;
  /** La misma clave ya se había usado: esta es la respuesta de entonces. */
  repetida?: boolean;
}

// ── Cargas hechas ────────────────────────────────────────────────────────────────────────────────

export interface CargaRetiros {
  carga_id: string;
  /** Instante ISO en UTC. */
  en: string;
  por: string | null;
  motivo: string | null;
  filas: number;
  vigentes: number;
  anulada: boolean;
}

export interface FilaCargaRetiros {
  id: number;
  cedula: string;
  /** El documento con que quedó la persona en tesorería. */
  numero_documento: string | null;
  nombre: string | null;
  fecha_retiro: string | null;
  observacion: string | null;
  anulado: boolean;
}

export interface DetalleCargaRetiros {
  carga_id: string;
  en: string;
  por: string | null;
  motivo: string | null;
  anulada: boolean;
  filas: FilaCargaRetiros[];
}

export interface CargaRetirosAnulada {
  carga_id: string;
  anuladas: number;
  refresco: 'EN_CURSO' | 'PROGRAMADO' | string;
}

@Injectable({ providedIn: 'root' })
export class RetirosApi {

  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2/activos/retiros`;

  /** Revisa la lista: qué pasaría con cada fila y cuánto debe cada persona. No cambia a nadie. */
  simular(filas: FilaRetiro[]): Observable<RevisionRetiros> {
    return this.http.post<RevisionRetiros>(`${this.base}/simular`, { filas });
  }

  /** Carga los retiros de una revisión confirmada. Es lo ÚNICO de esta API que cambia el estado de alguien. */
  aplicar(solicitud: SolicitudCargaRetiros): Observable<RetirosCargados> {
    return this.http.post<RetirosCargados>(`${this.base}/aplicar`, solicitud);
  }

  /** Cargas hechas, la más reciente primero (`pagina` base 0). */
  cargas(pagina = 0, porPagina = 25): Observable<Pagina<CargaRetiros>> {
    return this.http.get<Pagina<CargaRetiros>>(`${this.base}/cargas`, { params: parametros({ pagina, por_pagina: porPagina }) });
  }

  /** Una carga con todas sus filas. */
  carga(cargaId: string): Observable<DetalleCargaRetiros> {
    return this.http.get<DetalleCargaRetiros>(`${this.base}/cargas/${encodeURIComponent(cargaId)}`);
  }

  /** Anula una carga entera: sus retiros dejan de valer. */
  anular(cargaId: string, motivo: string): Observable<CargaRetirosAnulada> {
    return this.http.post<CargaRetirosAnulada>(`${this.base}/cargas/${encodeURIComponent(cargaId)}/anular`, { motivo });
  }
}
