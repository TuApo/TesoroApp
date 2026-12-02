import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '@/environments/environment';
import { parametros } from '../../compartido/utiles/parametros';

/**
 * Cliente de los saldos de tesorería (`/gestion_tesoreria/v2/saldos/**`, ms-payroll;
 * CONTRATO-TESORERIA.md §3.9): la base de saldos para cruzar con nómina, la actualización de
 * saldos con previsualización, el historial de cargas y los retirados con saldo.
 *
 * Todos estos endpoints son de quien ADMINISTRA tesorería: a los demás el servidor responde 403.
 * Todo viaja en snake_case. El cruce (qué sube, qué baja, qué no existe) lo hace el servidor;
 * aquí no se decide nada. Esta API no entra en la cola offline: sin red falla a la vista.
 */

// ── Actualización de saldos ──────────────────────────────────────────────────────────────────────

/** Una fila de la plantilla: `CEDULA, SALDO, DESCUENTO_FONDO, TEMPORAL, USUARIA`. */
export interface FilaSaldo {
  /** Número de fila que ve la persona (opcional; si falta, es su posición en la lista). */
  fila?: number;
  cedula: string;
  /** Tal como se digitó: el servidor decide si es un número válido. */
  saldo: string | number | null;
  /** Vacío = el descuento de fondo no cambia. */
  descuento_fondo?: string | number | null;
  /** Informativas: no se cruzan. */
  temporal?: string | null;
  usuaria?: string | null;
}

export type EstadoFilaCruce = 'OK' | 'SIN_CAMBIO' | 'NO_EXISTE' | 'INVALIDA' | 'DUPLICADA';

export interface FilaCruce {
  fila: number;
  cedula: string | null;
  nombre: string | null;
  temporal: string | null;
  activo: boolean | null;
  saldo_actual: number | null;
  saldo_nuevo: number | null;
  /** Saldo nuevo − saldo actual. */
  diferencia: number | null;
  fondo_actual: number | null;
  fondo_nuevo: number | null;
  estado: EstadoFilaCruce | string;
  mensaje: string | null;
  /** Solo en una carga guardada: la fila quedó escrita. */
  aplicada?: boolean | null;
}

export interface ResumenCruce {
  filas: number;
  /** Filas que cruzaron con una persona (OK + SIN_CAMBIO). */
  validas: number;
  no_encontradas: number;
  invalidas: number;
  duplicadas: number;
  sin_cambio: number;
  suben: number;
  bajan: number;
  total_saldo_actual: number;
  total_saldo_nuevo: number;
}

export interface Previsualizacion {
  /** Firma del cruce: es lo que se confirma al aplicar. */
  huella: string;
  fecha_corte: string;
  resumen: ResumenCruce;
  filas: FilaCruce[];
  /** Constancia guardada del cruce (`null` si la migración de cargas aún no está aplicada). */
  carga_id?: number | null;
  /** El servidor tiene encendido «aplicar saldos». Apagado, aplicar responde 409. */
  aplicar_habilitado?: boolean | null;
  /** Aditiva: el servidor acepta saldos negativos (a favor). Apagado, esas filas salen inválidas. */
  permite_negativos?: boolean | null;
}

export interface SolicitudAplicar {
  /** La previsualización guardada. Si no hay, se reenvían las `filas`. */
  carga_id?: number | null;
  filas?: FilaSaldo[] | null;
  fecha_corte: string;
  huella: string;
  /** Lo que la persona confirmó con sus ojos: si no coincide con el cruce de ese instante, no se aplica. */
  confirmacion: { filas_validas: number; total_saldo_nuevo: number };
  observacion: string;
}

export interface SaldosAplicados {
  ok: true;
  carga_id: number;
  actualizadas: number;
  sin_cambio: number;
  omitidas: number;
  ejecuciones_marcadas: number | null;
}

// ── Último desprendible frente a tesorería (T11) ────────────────────────────────────────────────

export type EstadoDesprendible = 'LEIDO' | 'SIN_DETALLE' | 'NO_DISPONIBLE' | 'SIN_DESPRENDIBLES';

/** Lo que dice el PDF del desprendible en «Detalle de Préstamos» (montos en pesos; null = no aparece). */
export interface DetalleDesprendible {
  concepto: string | null;
  fecha_subida: string | null;
  enlace: string;
  encabezado: string | null;
  con_detalle: boolean;
  saldo_anterior: number | null;
  adelanto_efectivo: number | null;
  adelanto_mercado: number | null;
  saldo_total: number | null;
  descuento_total: number | null;
  saldo_total_final: number | null;
  fondo_empleados: number | null;
  casino: number | null;
}

export interface SaldoTesoreria {
  numero_documento: string;
  nombre: string | null;
  activo: boolean;
  saldos: number;
  fondos: number;
  fondo: number;
  deuda_total: number;
}

export interface UltimoDesprendible {
  cedula: string;
  estado: EstadoDesprendible;
  mensaje: string | null;
  tesoreria: SaldoTesoreria | null;
  desprendible: DetalleDesprendible | null;
  comparacion: { saldo_coincide: boolean; diferencia_saldo: number | null; fondo_en_dos_columnas: boolean } | null;
  recientes: Array<{ concepto: string | null; fecha_subida: string | null }>;
}

/** Lectura masiva de desprendibles (corre en el servidor; la pantalla consulta el avance). */
export interface LecturaDesprendibles {
  id: string;
  estado: 'EN_CURSO' | 'LISTA' | 'FALLIDA' | string;
  solo_con_deuda: boolean;
  iniciada_por: string | null;
  iniciada_en: string;
  terminada_en: string | null;
  total: number;
  hechas: number;
  leidas: number;
  sin_detalle: number;
  no_disponibles: number;
  sin_desprendible: number;
  error: string | null;
  /** Quincena/concepto → cuántas personas se leyeron de ese desprendible. */
  conceptos: Record<string, number>;
  /** Solo en `LISTA`: filas de plantilla (saldo = saldo total final del desprendible; fondo vacío = no cambia). */
  filas?: FilaSaldo[];
}

/** Resultado de deshacer la última carga aplicada. */
export interface SaldosDeshechos {
  ok: true;
  carga_id: number;
  /** Personas a las que se les devolvió el saldo y el fondo de antes. */
  restauradas: number;
  /** Personas que cambiaron después de la carga: no se tocaron. */
  no_restauradas: number;
  /** Hasta 50 cédulas de las no restauradas. */
  cedulas_no_restauradas: string[];
  ejecuciones_desmarcadas: number | null;
}

// ── Cargas guardadas ─────────────────────────────────────────────────────────────────────────────

export interface CargaSaldos {
  id: number;
  estado: 'PREVISUALIZADA' | 'APLICADA' | 'DESHECHA' | string;
  origen: 'EXCEL' | 'WEB' | 'DESPRENDIBLES' | string | null;
  nombre_archivo: string | null;
  fecha_corte: string | null;
  huella: string | null;
  resumen: ResumenCruce;
  actualizadas: number | null;
  omitidas: number | null;
  ejecuciones_marcadas: number | null;
  observacion: string | null;
  creado_por: string | null;
  creado_en: string | null;
  aplicado_en: string | null;
  /** Solo si se deshizo (V52_76). */
  deshecha_en?: string | null;
  deshecha_por?: string | null;
  deshacer_observacion?: string | null;
  restauradas?: number | null;
  no_restauradas?: number | null;
}

export interface Pagina<T> {
  items: T[];
  total: number;
  pagina: number;
  por_pagina: number;
}

export interface DetalleCarga extends CargaSaldos {
  filas: Pagina<FilaCruce>;
}

// ── Base de saldos y retirados ───────────────────────────────────────────────────────────────────

export interface FiltrosBaseSaldos {
  solo_activos?: boolean | null;
  con_saldo?: boolean | null;
  temporal?: string | null;
}

export interface RetiradoConSaldo {
  numero_documento: string;
  nombre: string | null;
  temporal: string | null;
  finca: string | null;
  deuda_total: number;
  /** Solo los conceptos con valor: `{ saldos: 120000, mercados: 80000 }`. */
  desglose: Record<string, number> | null;
  actualizado_en: string | null;
  /** Aditiva: día de retiro según nómina (`YYYY-MM-DD`). */
  fecha_retiro?: string | null;
  /** Aditiva: quincena en que se liquidó («LQ. 16 al 31 de OCTUBRE 2026»). */
  quincena_liquidacion?: string | null;
  /** Aditiva: días transcurridos desde el retiro. */
  dias_desde_retiro?: number | null;
  /** Aditiva: de dónde sale que está retirada. */
  fuente_estado?: 'NOMINA' | 'ESCRITORIO' | string | null;
}

export interface PaginaRetirados extends Pagina<RetiradoConSaldo> {
  totales: { personas: number; deuda_total: number } | null;
  /** Aditiva: personas de TODA la base con saldo negativo (a favor); no depende del filtro. */
  saldos_negativos?: { personas: number; activas: number; suma: number } | null;
}

export interface FiltrosRetirados {
  q?: string | null;
  temporal?: string | null;
}

@Injectable({ providedIn: 'root' })
export class SaldosApi {

  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2/saldos`;

  /** Plantilla vacía de actualización de saldos (con su hoja de instrucciones). */
  plantilla(): Observable<Blob> {
    return this.http.get(`${this.base}/plantilla`, { responseType: 'blob' });
  }

  /** Base de saldos del programa, para cruzarla con nómina. Por defecto, solo activos. */
  baseExcel(filtros: FiltrosBaseSaldos = {}): Observable<Blob> {
    return this.http.get(`${this.base}/excel`, { params: parametros(filtros), responseType: 'blob' });
  }

  /** Cruza el Excel de nómina con la base. No cambia el saldo de nadie. */
  previsualizarExcel(archivo: File, fechaCorte?: string | null): Observable<Previsualizacion> {
    const cuerpo = new FormData();
    cuerpo.append('file', archivo, archivo.name);
    if (fechaCorte) cuerpo.append('fecha_corte', fechaCorte);
    return this.http.post<Previsualizacion>(`${this.base}/previsualizar`, cuerpo);
  }

  /** Cruza las filas digitadas o pegadas en la pantalla. No cambia el saldo de nadie. */
  previsualizarFilas(filas: FilaSaldo[], fechaCorte?: string | null,
                     origen: 'WEB' | 'DESPRENDIBLES' = 'WEB', nombre: string | null = null): Observable<Previsualizacion> {
    const cuerpo: Record<string, unknown> = { filas, fecha_corte: fechaCorte || null };
    if (origen !== 'WEB') cuerpo['origen'] = origen;
    if (nombre) cuerpo['nombre'] = nombre;
    return this.http.post<Previsualizacion>(`${this.base}/previsualizar`, cuerpo);
  }

  /** «Cruce con desprendibles»: arranca la lectura en segundo plano (202). Si ya hay una corriendo, devuelve esa. */
  iniciarLecturaDesprendibles(soloConDeuda = true): Observable<LecturaDesprendibles> {
    return this.http.post<LecturaDesprendibles>(`${this.base}/desprendibles/lectura`, { solo_con_deuda: soloConDeuda });
  }

  /** Avance de la lectura; al terminar (`LISTA`) trae las filas para previsualizar. */
  lecturaDesprendibles(id: string): Observable<LecturaDesprendibles> {
    return this.http.get<LecturaDesprendibles>(`${this.base}/desprendibles/lectura/${encodeURIComponent(id)}`);
  }

  /**
   * Aplica una previsualización confirmada. Es lo que cambia saldos (con «deshacer»). Lo enciende o
   * apaga el parámetro `SALDOS_APLICAR_WEB` del servidor: apagado responde 409 `APLICAR_DESHABILITADO`.
   */
  aplicar(solicitud: SolicitudAplicar): Observable<SaldosAplicados> {
    return this.http.post<SaldosAplicados>(`${this.base}/aplicar`, solicitud);
  }

  /**
   * Deshace la carga APLICADA más reciente: devuelve el saldo y el fondo de antes a quien no haya
   * cambiado después. 409 `NO_ES_LA_ULTIMA` / `CARGA_NO_APLICADA`, 400 `OBSERVACION_REQUERIDA`.
   */
  deshacer(cargaId: number, observacion: string): Observable<SaldosDeshechos> {
    return this.http.post<SaldosDeshechos>(`${this.base}/cargas/${cargaId}/deshacer`, { observacion });
  }

  /**
   * El último desprendible de nómina de la persona (leído del PDF) frente a sus saldos en tesorería.
   * Solo lee. Puede tardar unos segundos (baja el PDF de Drive la primera vez).
   */
  ultimoDesprendible(cedula: string): Observable<UltimoDesprendible> {
    return this.http.get<UltimoDesprendible>(`${this.base}/desprendibles/${encodeURIComponent(cedula.trim())}/ultimo`);
  }

  /** Cargas hechas (previsualizadas y aplicadas), la más reciente primero. */
  cargas(pagina = 0, porPagina = 25): Observable<Pagina<CargaSaldos>> {
    return this.http.get<Pagina<CargaSaldos>>(`${this.base}/cargas`, { params: parametros({ pagina, por_pagina: porPagina }) });
  }

  /** Una carga con sus filas (antes y después), paginadas y, si se pide, de un solo estado. */
  carga(id: number, estado: string | null = null, pagina = 0, porPagina = 50): Observable<DetalleCarga> {
    return this.http.get<DetalleCarga>(`${this.base}/cargas/${id}`, { params: parametros({ estado, pagina, por_pagina: porPagina }) });
  }

  /** Excel de una carga: resumen y cruce fila a fila. */
  cargaExcel(id: number): Observable<Blob> {
    return this.http.get(`${this.base}/cargas/${id}/excel`, { responseType: 'blob' });
  }

  /** Personas inactivas que todavía deben algo (`pagina` base 0). Por defecto, quien más debe primero. */
  retirados(filtros: FiltrosRetirados = {}, pagina = 0, porPagina = 50, orden: string | null = null): Observable<PaginaRetirados> {
    return this.http.get<PaginaRetirados>(`${this.base}/retirados`, {
      params: parametros({ ...filtros, pagina, por_pagina: porPagina, orden }),
    });
  }

  retiradosExcel(filtros: FiltrosRetirados = {}): Observable<Blob> {
    return this.http.get(`${this.base}/retirados/excel`, { params: parametros(filtros), responseType: 'blob' });
  }
}
