import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '@/environments/environment';
import type { TipoOperacionTesoreria } from '../tipos';
import { parametros } from '../utiles/parametros';

/**
 * Cliente de los informes de tesorería (`/gestion_tesoreria/v2/informes/**`, ms-payroll;
 * CONTRATO-TESORERIA.md §3.8): el mini tablero que encabeza cada submódulo, el tablero con
 * filtros y el Excel consolidado de todos los bonos.
 *
 * Todo llega en snake_case, tal como lo arma el servidor, y aquí no se calcula ninguna cifra:
 * las sumas, el ticket promedio y los cortes los hace la base de datos. Solo lectura.
 *
 * Esta API no entra en la cola offline: sin red la llamada falla a la vista.
 */

// ── Mini tablero ─────────────────────────────────────────────────────────────────────────────────

export interface PeriodoMini {
  /** Autorizaciones del periodo (lo anulado no cuenta). */
  cantidad: number;
  monto_autorizado: number;
  /** Valor real ejecutado en el periodo (cuenta el día en que se ejecutó). */
  monto_ejecutado: number;
  /** Aditiva: cuántas ejecuciones hubo. */
  cantidad_ejecutada?: number | null;
}

export interface PendientesMini {
  cantidad: number;
  monto: number;
  /** Aditivas: de cuántos días es la ventana y cuántas pendientes más viejas quedan fuera. */
  dias?: number | null;
  antiguas?: number | null;
  /**
   * Aditivas (12-nov): las vencidas y el plazo. Desde L-T-F11corte (13-nov) «vencidas» son solo las vencidas de
   * verdad (F11 encendido y autorizadas desde su corte); antes contaba todas las de más de N días.
   */
  vencidas?: CantidadMonto | null;
  plazo_dias?: number | null;
  vencimiento_activo?: boolean | null;
}

export interface DiaMini {
  /** Día de Bogotá, `YYYY-MM-DD`. */
  fecha: string;
  monto_autorizado: number;
  monto_ejecutado: number;
}

export interface MiniTablero {
  hoy: PeriodoMini;
  pendientes: PendientesMini;
  mes: PeriodoMini;
  ultimos_7_dias: DiaMini[];
}

// ── Tablero ──────────────────────────────────────────────────────────────────────────────────────

export interface CantidadMonto {
  cantidad: number;
  monto: number;
}

export interface KpisTablero {
  autorizado: CantidadMonto;
  /** Con el valor real de cada ejecución. */
  ejecutado: CantidadMonto;
  pendiente: CantidadMonto;
  anulado: CantidadMonto;
  /** Personas distintas con algún movimiento vigente. */
  personas: number;
  /** Valor real medio de una ejecución. */
  ticket_promedio: number;
  /** Ejecutado − autorizado de lo ya ejecutado: negativa = se consumió menos de lo autorizado. */
  diferencia_ejecucion: number;
  /** Aditiva: filas con monto imposible, que no entran en ninguna suma. */
  atipicas?: number | null;
}

export interface CortePorTipo {
  tipo_operacion: TipoOperacionTesoreria | string;
  cantidad: number;
  monto_autorizado: number;
  monto_ejecutado: number;
}

export interface DiaTablero {
  fecha: string;
  cantidad: number;
  monto_autorizado: number;
  monto_ejecutado: number;
}

export interface CorteSede { sede: string | null; cantidad: number; monto: number; }
export interface CorteAutorizador { autorizado_por: string | null; cantidad: number; monto: number; }
export interface CorteTemporal { temporal: string | null; cantidad: number; monto: number; }
export interface CorteCuotas { cuotas: number | null; cantidad: number; monto: number; }

export interface PersonaTop {
  numero_documento: string;
  nombre: string | null;
  cantidad: number;
  monto: number;
}

export interface TableroTesoreria {
  /** El rango que de verdad aplicó el servidor (sin fechas = mes en curso). */
  rango: { desde: string; hasta: string };
  kpis: KpisTablero;
  por_tipo: CortePorTipo[];
  serie_diaria: DiaTablero[];
  por_sede: CorteSede[];
  por_autorizador: CorteAutorizador[];
  por_temporal: CorteTemporal[];
  por_cuotas: CorteCuotas[];
  top_personas: PersonaTop[];
}

/** Filtros del tablero y de su Excel. Fechas en `YYYY-MM-DD` (días de Bogotá, inclusive). */
export interface FiltrosTablero {
  desde?: string | null;
  hasta?: string | null;
  /** Cédula exacta de una persona. */
  documento?: string | null;
  /** Uno o varios tipos (viajan separados por comas). */
  tipo_operacion?: string | string[] | null;
  temporal?: string | null;
  sede?: string | null;
  /** Usuario que autorizó (el servidor filtra igual que el historial). */
  autorizado_por?: string | null;
}

// ── Autorizados sin marcar como ejecutados ───────────────────────────────────────────────────────

export type PlazoSinEjecutar = 'TODAS' | 'VIGENTES' | 'VENCIDAS';

export interface CorteSinEjecutar {
  cantidad: number;
  monto: number;
  vigentes?: number | null;
  monto_vigentes?: number | null;
  /** Desde L-T-F11corte: solo las vencidas de verdad (antes, todas las de más de N días). */
  vencidas: number;
  monto_vencidas: number;
  /** Aditivas (L-T-F11corte): las de más de N días, venzan o no (incluye las vencidas). */
  fuera_de_plazo?: number | null;
  monto_fuera_de_plazo?: number | null;
  mas_antigua_dias?: number | null;
}

export interface FilaSinEjecutar {
  id: number;
  codigo_autorizacion: string | null;
  numero_documento: string;
  nombre: string | null;
  autorizado_en: string;
  autorizado_por: string | null;
  /** Sede (punto) donde se autorizó. */
  sede: string | null;
  tipo_operacion: string | null;
  monto: number;
  cuotas: number | null;
  /** Días desde que se autorizó. */
  dias: number;
  /** Días que le quedan antes de vencer; `null` = no puede vencer (F11 apagado o autorizado antes de su corte). */
  dias_para_vencer: number | null;
  vencida: boolean;
  /** Aditiva (L-T-F11corte): `false` = este bono no vence aunque pase el plazo. Ausente = servidor anterior. */
  puede_vencer?: boolean | null;
  observacion: string | null;
}

export interface InformeSinEjecutar {
  /** El plazo de vigencia (AUTORIZACION_DIAS_VIGENCIA). */
  plazo_dias: number;
  vencimiento_activo: boolean;
  /** Aditiva (L-T-F11corte): desde cuándo (ISO) se autorizan los bonos que pueden vencer; `null` = nada vence. */
  vencen_desde?: string | null;
  generado_en?: string | null;
  resumen: {
    cantidad: number;
    monto: number;
    vigentes: CantidadMonto;
    vencidas: CantidadMonto;
    /** Aditiva (L-T-F11corte): de más de N días, venzan o no (incluye las vencidas). */
    fuera_de_plazo?: CantidadMonto | null;
    autorizadores: number;
    sedes: number;
    personas: number;
    mas_antigua_dias: number | null;
  };
  por_autorizador: Array<CorteSinEjecutar & { autorizado_por: string | null }>;
  por_sede: Array<CorteSinEjecutar & { sede: string | null }>;
  por_antiguedad: Array<{ tramo: string; etiqueta: string; cantidad: number; monto: number }>;
  items: FilaSinEjecutar[];
  total: number;
  pagina: number;
  por_pagina: number;
}

export interface FiltrosSinEjecutar {
  desde?: string | null;
  hasta?: string | null;
  autorizado_por?: string | null;
  sede?: string | null;
  documento?: string | null;
  tipo_operacion?: string | null;
  plazo?: PlazoSinEjecutar | null;
}

@Injectable({ providedIn: 'root' })
export class InformesApi {

  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2/informes`;

  /** Hoy, pendientes, mes y últimos 7 días de un tipo de operación (`null` = todos). */
  mini(tipoOperacion: TipoOperacionTesoreria | null = null): Observable<MiniTablero> {
    return this.http.get<MiniTablero>(`${this.base}/mini`, { params: parametros({ tipo_operacion: tipoOperacion }) });
  }

  /** Indicadores y cortes del rango. Sin fechas el servidor responde el mes en curso. */
  tablero(filtros: FiltrosTablero = {}): Observable<TableroTesoreria> {
    return this.http.get<TableroTesoreria>(`${this.base}/tablero`, { params: parametros(filtros) });
  }

  /**
   * Excel consolidado de todos los bonos del filtro (hojas Resumen, Mercado, Feria, Calamidad,
   * Programado). Solo para quien administra tesorería: a los demás el servidor responde 403.
   */
  excel(filtros: FiltrosTablero = {}): Observable<Blob> {
    return this.http.get(`${this.base}/excel`, { params: parametros(filtros), responseType: 'blob' });
  }

  /**
   * Bonos autorizados que nadie marcó como ejecutados (vigentes y vencidos), por cajera, por punto y
   * por antigüedad, con el detalle paginado. Para quien administra tesorería (a los demás, 403).
   */
  sinEjecutar(filtros: FiltrosSinEjecutar = {}, pagina = 0, porPagina = 50, orden: string | null = null): Observable<InformeSinEjecutar> {
    return this.http.get<InformeSinEjecutar>(`${this.base}/sin-ejecutar`, {
      params: parametros({ ...filtros, pagina, por_pagina: porPagina, orden }),
    });
  }

  /** Excel del informe «sin ejecutar» (Resumen, Por autorizador, Por punto, Detalle). */
  sinEjecutarExcel(filtros: FiltrosSinEjecutar = {}): Observable<Blob> {
    return this.http.get(`${this.base}/sin-ejecutar/excel`, { params: parametros(filtros), responseType: 'blob' });
  }
}
