import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '@/environments/environment';
import { parametros } from '../../compartido/utiles/parametros';
import type { Pagina } from './saldos-api';

/**
 * Cliente de la Gestión de trabajadores (`/gestion_tesoreria/v2/trabajadores/**`, ms-payroll; R9):
 * ver el cupo de todas las personas, bloquear y desbloquear (una a una o en lote) y extender a mano
 * el cupo de mercado por orden de gerencia.
 *
 * Solo para Nathalia, la señora Heidy, Yeny y ADMIN: el servidor decide y a los demás responde 403.
 * Todo viaja en snake_case. Quién hizo cada cambio sale del JWT, no del cuerpo. Esta API no entra en
 * la cola offline: sin red falla a la vista y no queda nada «pendiente de enviar».
 */

// ── Lista ────────────────────────────────────────────────────────────────────────────────────────

/** De dónde sale el bloqueo que manda hoy. */
export type OrigenBloqueo = 'WEB' | 'ESCRITORIO' | 'DESBLOQUEADO_WEB' | 'NINGUNO';

/** Filtro «bloqueo» de la lista y del Excel. */
export type FiltroBloqueo = 'EFECTIVO' | 'ESCRITORIO' | 'WEB' | 'DESBLOQUEADO_WEB' | 'DE_NUEVO' | 'NINGUNO';

export interface BloqueoEscritorio {
  bloqueado: boolean;
  /** Instante ISO (UTC) en que lo bloqueó el escritorio. */
  fecha: string | null;
  motivo: string | null;
}

export interface DecisionWeb {
  estado: 'BLOQUEADO' | 'DESBLOQUEADO' | string;
  motivo: string | null;
  por: string | null;
  /** Instante ISO (UTC). */
  en: string | null;
}

export interface BloqueoTrabajador {
  /** Lo que vale hoy (escritorio + decisión web). */
  efectivo: boolean;
  origen: OrigenBloqueo | string;
  escritorio: BloqueoEscritorio | null;
  web: DecisionWeb | null;
  /** Aclaración del servidor («Bloqueado de nuevo por el escritorio…»). */
  nota: string | null;
  /** Se devuelve al bloquear o desbloquear: si otra persona cambió algo antes, el servidor responde 409. */
  version: number;
}

/** Cupo de un concepto al corte del día. */
export interface CupoAlCorte {
  elegible: boolean;
  tope: number | null;
  cupo: number | null;
  motivo: string | null;
}

export interface CupoDeLista {
  fuente: 'CORTE' | string;
  mercado: CupoAlCorte | null;
  prestamo: CupoAlCorte | null;
}

export interface ExtensionResumen {
  id: number;
  monto: number;
  /** Instante ISO (UTC). */
  vence_en: string | null;
  ordenado_por: string | null;
}

export interface Trabajador {
  numero_documento: string;
  nombre: string | null;
  temporal: string | null;
  finca: string | null;
  activo: boolean;
  deuda_total: number;
  bloqueo: BloqueoTrabajador;
  cupo: CupoDeLista | null;
  extension_vigente: ExtensionResumen | null;
}

export interface CorteCupo {
  id: number;
  /** Día de calendario `YYYY-MM-DD`. */
  fecha_corte: string;
  /** Instante ISO (UTC). */
  generado_en: string | null;
}

export interface PaginaTrabajadores extends Pagina<Trabajador> {
  /** El corte del que sale el cupo de la lista; `null` si aún no hay ninguno. */
  corte: CorteCupo | null;
  /** Apagado: lo decidido aquí todavía no se aplica al autorizar. */
  motor_usa_decisiones_web: boolean;
}

export interface FiltrosTrabajadores {
  /** Cédula o nombre. */
  q?: string | null;
  /** `true` activos, `false` retirados, vacío todos. */
  activo?: boolean | null;
  bloqueo?: FiltroBloqueo | null;
  temporal?: string | null;
  con_deuda?: boolean | null;
  cupo?: 'CERO' | 'CON_CUPO' | null;
  /** Solo `true` filtra; `false` equivale a no filtrar. */
  con_extension?: boolean | null;
}

/** Campos por los que ordena el servidor (`orden=campo,asc|desc`). */
export const ORDENES_TRABAJADORES = [
  'nombre', 'numero_documento', 'deuda_total', 'cupo_mercado', 'cupo_prestamo', 'fecha_bloqueo', 'temporal',
] as const;

// ── Detalle ──────────────────────────────────────────────────────────────────────────────────────

/** Cupo calculado en este instante (no al corte). */
export interface CupoAlMomento {
  aprobado: boolean;
  motivo: string | null;
  tope: number | null;
  cupo: number | null;
  deuda: number | null;
  comprometido: number | null;
}

export type AccionGestion =
  'BLOQUEAR' | 'DESBLOQUEAR' | 'EXTENSION_REGISTRAR' | 'EXTENSION_ANULAR' | 'EXTENSION_USAR' | 'EXTENSION_VENCER';

export interface EventoGestion {
  id: number;
  numero_documento: string;
  accion: AccionGestion | string;
  motivo: string | null;
  por: string | null;
  por_rol: string | null;
  /** Instante ISO (UTC). */
  en: string | null;
  /** Cómo estaba en el escritorio en ese momento. */
  escritorio_bloqueado: boolean | null;
  escritorio_fecha_bloqueo: string | null;
  escritorio_observacion: string | null;
  /** Presente si vino de un cambio en lote. */
  lote_id: string | null;
}

export interface ExtensionVigente extends ExtensionResumen {
  motivo: string | null;
  registrado_por: string | null;
  registrado_en: string | null;
}

export interface ConfigExtension {
  monto_maximo: number;
  dias_vigencia: number;
}

export interface DetalleTrabajador extends Omit<Trabajador, 'extension_vigente'> {
  cupo_al_momento: { mercado: CupoAlMomento | null; prestamo: CupoAlMomento | null } | null;
  corte: CorteCupo | null;
  /** Los últimos 50 eventos, el más reciente primero. */
  historial: EventoGestion[];
  motor_usa_decisiones_web: boolean;
  extension_vigente: ExtensionVigente | null;
  extension_config: ConfigExtension | null;
}

// ── Escrituras ───────────────────────────────────────────────────────────────────────────────────

export interface SolicitudBloqueo {
  /** 10 a 500 caracteres. */
  motivo: string;
  /** `bloqueo.version` de lo que se está viendo. */
  version: number;
  clave_idempotencia: string;
}

/** La fila actualizada y qué pasó. */
export type RespuestaBloqueo = Trabajador & { resultado?: string | null };

export type AccionLote = 'BLOQUEAR' | 'DESBLOQUEAR';

export interface SolicitudLote {
  accion: AccionLote;
  /** Hasta 1.000 cédulas. */
  documentos: string[];
  motivo: string;
  /** `true`: solo cuenta, no cambia nada. */
  simular: boolean;
}

export type ResultadoLote = 'CAMBIA' | 'SIN_CAMBIO' | 'NO_EXISTE' | 'YA_APLICADA' | 'CAMBIO_CONCURRENTE';

export interface RespuestaLote {
  accion: AccionLote;
  simular: boolean;
  lote_id: string | null;
  conteo: Partial<Record<ResultadoLote | string, number>>;
  filas: { documento: string; resultado: ResultadoLote | string }[];
  motor_usa_decisiones_web: boolean;
}

export interface SolicitudExtension {
  /** Pesos enteros, múltiplo de 10.000, > 0 y ≤ `extension_config.monto_maximo`. */
  monto: number;
  /** Quién la ordenó («Señora Heidy»). */
  ordenado_por: string;
  motivo: string;
  clave_idempotencia: string;
}

/** La persona como en el detalle y qué pasó (`REGISTRADA`, `ANULADA`). */
export type RespuestaExtension = DetalleTrabajador & { resultado?: string | null };

export interface FiltrosHistorialGestion {
  documento?: string | null;
  /** Días `YYYY-MM-DD`, los dos inclusive. */
  desde?: string | null;
  hasta?: string | null;
}

@Injectable({ providedIn: 'root' })
export class TrabajadoresApi {

  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2/trabajadores`;

  /** Lista paginada (`pagina` base 0) con el cupo al corte de hoy. */
  listar(filtros: FiltrosTrabajadores = {}, pagina = 0, porPagina = 50, orden: string | null = null): Observable<PaginaTrabajadores> {
    return this.http.get<PaginaTrabajadores>(this.base, {
      params: parametros({ ...limpiarFiltros(filtros), orden, pagina, por_pagina: porPagina }),
    });
  }

  /** Excel con los mismos filtros, sin paginar (400 `DEMASIADAS_FILAS` si pasa de 60.000). */
  excel(filtros: FiltrosTrabajadores = {}): Observable<Blob> {
    return this.http.get(`${this.base}/excel`, { params: parametros(limpiarFiltros(filtros)), responseType: 'blob' });
  }

  /** Una persona con su cupo en este momento, su extensión y sus últimos 50 eventos. */
  persona(documento: string): Observable<DetalleTrabajador> {
    return this.http.get<DetalleTrabajador>(`${this.base}/${encodeURIComponent(documento)}`);
  }

  /** Historial de gestión (todas las personas o una), paginado. */
  historial(filtros: FiltrosHistorialGestion = {}, pagina = 0, porPagina = 50): Observable<Pagina<EventoGestion>> {
    return this.http.get<Pagina<EventoGestion>>(`${this.base}/historial`, {
      params: parametros({ ...filtros, pagina, por_pagina: porPagina }),
    });
  }

  bloquear(documento: string, solicitud: SolicitudBloqueo): Observable<RespuestaBloqueo> {
    return this.http.post<RespuestaBloqueo>(`${this.base}/${encodeURIComponent(documento)}/bloqueo`, solicitud);
  }

  desbloquear(documento: string, solicitud: SolicitudBloqueo): Observable<RespuestaBloqueo> {
    return this.http.post<RespuestaBloqueo>(`${this.base}/${encodeURIComponent(documento)}/desbloqueo`, solicitud);
  }

  /** Bloquear o desbloquear una lista de cédulas. Con `simular` solo cuenta qué pasaría. */
  lote(solicitud: SolicitudLote): Observable<RespuestaLote> {
    return this.http.post<RespuestaLote>(`${this.base}/bloqueos/masivo`, solicitud);
  }

  /** Extiende el cupo de mercado (una sola vez, para la siguiente autorización de Bono mercado). */
  extender(documento: string, solicitud: SolicitudExtension): Observable<RespuestaExtension> {
    return this.http.post<RespuestaExtension>(`${this.base}/${encodeURIComponent(documento)}/extension`, solicitud);
  }

  /** Anula una extensión que todavía no se ha usado (409 `EXTENSION_YA_USADA` si ya se usó). */
  anularExtension(id: number, motivo: string): Observable<RespuestaExtension> {
    return this.http.post<RespuestaExtension>(`${this.base}/extensiones/${encodeURIComponent(String(id))}/anular`, { motivo });
  }
}

/** `con_extension=false` no es un filtro: no se manda. */
function limpiarFiltros(filtros: FiltrosTrabajadores): FiltrosTrabajadores {
  return { ...filtros, con_extension: filtros.con_extension ? true : null };
}
