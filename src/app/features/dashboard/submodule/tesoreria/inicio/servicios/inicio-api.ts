import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, forkJoin, of, throwError } from 'rxjs';
import { catchError, map } from 'rxjs/operators';

import { environment } from '@/environments/environment';
import { parametros } from '../../compartido/utiles/parametros';

/**
 * Cliente del resumen operativo de Inicio (`GET /gestion_tesoreria/v2/inicio/resumen`, ms-payroll;
 * pacto en `/var/tmp/tesoreria-20261111/PACTO-INICIO-CONDICIONES.md` §1): lo que requiere atención
 * hoy —autorizaciones sin ejecutar, préstamos en estudio, giros por aprobar— y las alertas.
 *
 * Las gráficas de Inicio NO salen de aquí: usan `GET /v2/informes/tablero` (ya desplegado).
 *
 * Mientras el servidor no tenga el resumen (404), se arma lo mismo con lo que ya existe:
 * `/v2/informes/mini`, `/v2/giros` y `/v2/programados`. Cada pieza que falte (404/403/red) queda
 * en `null` y su tarjeta no se pinta: Inicio nunca se cae porque falte un extra.
 *
 * Solo lectura; no entra en la cola offline.
 */

export interface CantidadMonto {
  cantidad: number;
  monto: number;
}

export interface TramoPendiente {
  /** `HOY`, `1_7`, `8_15`, `16_30`, `MAS_30` (el servidor puede mandar otros). */
  tramo: string;
  etiqueta: string;
  cantidad: number;
  monto: number;
}

export interface PendientesInicio extends CantidadMonto {
  por_antiguedad?: TramoPendiente[] | null;
  por_tipo?: Array<{ tipo_operacion: string; cantidad: number; monto: number }> | null;
  vencen_hoy?: number | null;
  /** De cuántos días es la ventana (solo cuando lo arma el front con el mini tablero). */
  dias?: number | null;
  /** Pendientes más viejas que la ventana (ídem). */
  antiguas?: number | null;
  /**
   * Aditivas (12-nov): las vencidas y el plazo. Desde L-T-F11corte (13-nov) «vencidas» son solo las vencidas de
   * verdad (F11 encendido y autorizadas desde su corte) y `fuera_de_plazo` las de más de N días, venzan o no.
   * Sin `fuera_de_plazo` (servidor anterior), «vencidas» eran todas las de más de N días.
   */
  vencidas?: CantidadMonto | null;
  fuera_de_plazo?: CantidadMonto | null;
  plazo_dias?: number | null;
}

export interface DestinoAlerta {
  /** Ruta absoluta de la app (`/dashboard/tesoreria/historial`). */
  ruta: string;
  filtros?: Record<string, string | number | null> | null;
}

export interface AlertaInicio {
  codigo: string;
  /** `ALTA` | `MEDIA` | `INFO` (otro valor se pinta como `INFO`). */
  nivel: string;
  titulo: string;
  detalle?: string | null;
  cantidad?: number | null;
  monto?: number | null;
  destino?: DestinoAlerta | null;
}

export interface CapacidadesInicio {
  operar?: boolean;
  administrar?: boolean;
  girar?: boolean;
  comercializadora?: boolean;
  editar_condiciones?: boolean;
  /** Aditiva (D1, 16-nov). */
  ver_cifras?: boolean;
}

export interface ResumenInicio {
  generado_en?: string | null;
  pendientes: PendientesInicio | null;
  programados: {
    en_estudio: CantidadMonto | null;
    aprobados_proxima_quincena?: (CantidadMonto & { quincena: string }) | null;
  } | null;
  /** `null` si quien entra no puede girar (o el servidor no lo tiene). */
  giros: { por_aprobar: CantidadMonto | null } | null;
  alertas: AlertaInicio[];
  capacidades?: CapacidadesInicio | null;
  /** `SERVIDOR`: vino de `/inicio/resumen`. `ARMADO`: lo armó el front con los endpoints sueltos. */
  origen: 'SERVIDOR' | 'ARMADO';
}

/** Filtros de Inicio. Fechas `YYYY-MM-DD` (días de Bogotá, inclusive). */
/**
 * Si quien entra puede ver las cifras de Tesorería (`GET /v2/inicio/acceso`, D1 del usuario 16-nov). Lo decide el
 * servidor; el front no lo deduce de los roles. Sin cifras, Inicio muestra solo los accesos a los submódulos.
 */
export interface AccesoInicio {
  ver_cifras: boolean;
  /**
   * Aditiva (tes-back-cond, 16-nov): las mismas capacidades del resumen. Hoy Inicio NO las usa: los accesos salen
   * del árbol de permisos del menú. Quedan tipadas para quien las necesite.
   */
  capacidades?: CapacidadesInicio | null;
}

export interface FiltrosInicio {
  desde?: string | null;
  hasta?: string | null;
  documento?: string | null;
  autorizado_por?: string | null;
}

@Injectable({ providedIn: 'root' })
export class InicioApi {

  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2`;

  /**
   * Si quien entra puede ver las cifras. `null` = el servidor aún no tiene el endpoint (404/405): Inicio se ve
   * como antes. Cualquier otro error se propaga (la pantalla no enseña cifras y ofrece reintentar).
   */
  acceso(): Observable<AccesoInicio | null> {
    return this.http.get<AccesoInicio>(`${this.base}/inicio/acceso`).pipe(
      catchError((e: unknown) => (esNoExiste(e) ? of(null) : throwError(() => e))),
    );
  }

  /**
   * El resumen operativo. Si el servidor aún no lo tiene (404), lo arma con lo que ya existe.
   * Cualquier otro error (red, 500, 403) se propaga: la pantalla decide cómo avisarlo.
   */
  resumen(filtros: FiltrosInicio = {}): Observable<ResumenInicio> {
    return this.http.get<Partial<ResumenInicio>>(`${this.base}/inicio/resumen`, { params: parametros(filtros) }).pipe(
      map(r => normalizar(r)),
      catchError((e: unknown) => (esNoExiste(e) ? this.armar() : throwError(() => e))),
    );
  }

  /** Respaldo: mini tablero (pendientes) + giros pendientes + programados en estudio. */
  armar(): Observable<ResumenInicio> {
    const nada = <T>() => catchError<T, Observable<null>>(() => of(null));
    return forkJoin({
      mini: this.http.get<RespuestaMini>(`${this.base}/informes/mini`).pipe(nada()),
      giros: this.http.get<RespuestaGiros>(`${this.base}/giros`, {
        params: parametros({ estado: 'PENDIENTE', por_pagina: 1 }),
      }).pipe(nada()),
      programados: this.http.get<RespuestaPagina>(`${this.base}/programados`, {
        params: parametros({ estado: 'EN_ESTUDIO', por_pagina: 200 }),
      }).pipe(nada()),
    }).pipe(map(({ mini, giros, programados }) => armarResumen(mini, giros, programados)));
  }
}

// ── Respaldo ─────────────────────────────────────────────────────────────────────────────────────

interface RespuestaMini {
  pendientes?: {
    cantidad?: number; monto?: number; dias?: number | null; antiguas?: number | null;
    vencidas?: CantidadMonto | null; fuera_de_plazo?: CantidadMonto | null; plazo_dias?: number | null;
  } | null;
}

interface RespuestaGiros {
  total?: number;
  totales?: { pendientes_de_giro?: CantidadMonto | null; cantidad?: number; monto?: number } | null;
}

interface RespuestaPagina {
  total?: number;
  items?: Array<{ monto?: number | null }> | null;
}

/** Visible para las pruebas. */
export function armarResumen(
  mini: RespuestaMini | null, giros: RespuestaGiros | null, programados: RespuestaPagina | null,
): ResumenInicio {
  const p = mini?.pendientes ?? null;
  const pendientes: PendientesInicio | null = p
    ? { cantidad: num(p.cantidad), monto: num(p.monto), dias: p.dias ?? null, antiguas: p.antiguas ?? null,
        vencidas: p.vencidas ?? null, fuera_de_plazo: p.fuera_de_plazo ?? null, plazo_dias: p.plazo_dias ?? null }
    : null;

  const porGirar = giros
    ? (giros.totales?.pendientes_de_giro ?? { cantidad: num(giros.total), monto: num(giros.totales?.monto) })
    : null;

  const enEstudio = programados
    ? {
      cantidad: num(programados.total),
      // Con más de una página solo se suma lo traído: la cifra exacta la dará `/inicio/resumen`.
      monto: (programados.items ?? []).reduce((s, x) => s + num(x?.monto), 0),
    }
    : null;

  const alertas: AlertaInicio[] = [];
  // Los días salen SIEMPRE del servidor (el plazo AUTORIZACION_DIAS_VIGENCIA o la ventana del resumen); sin número, no se dice.
  const vencidas = num(p?.vencidas?.cantidad);
  const fuera = num(p?.fuera_de_plazo?.cantidad);
  const antiguas = num(p?.antiguas);
  if (fuera > 0) {
    // Como el servidor (L-T-F11corte): por antigüedad real, vengan o no, y a la lista completa (la más vieja primero).
    alertas.push({
      codigo: 'PENDIENTES_VIEJAS',
      nivel: 'MEDIA',
      titulo: `${fuera === 1 ? '1 bono autorizado' : `${fuera.toLocaleString('es-CO')} bonos autorizados`} hace más de ${p?.plazo_dias ?? '—'} días sin marcar como entregados`,
      detalle: vencidas > 0
        ? `${vencidas.toLocaleString('es-CO')} ya vencieron (no restan cupo ni se pueden entregar); los demás siguen restando cupo.`
        : 'Siguen restando cupo a esas personas. Revisa quién los autorizó: o se entregaron sin marcar o hay que anularlos.',
      cantidad: fuera,
      monto: num(p?.fuera_de_plazo?.monto),
      destino: { ruta: '/dashboard/tesoreria/informes', filtros: { vista: 'sin-ejecutar', plazo: 'TODAS' } },
    });
  } else if (vencidas > 0) {
    alertas.push({
      codigo: 'PENDIENTES_VIEJAS',
      nivel: 'MEDIA',
      titulo: `${vencidas === 1 ? '1 bono vencido' : `${vencidas.toLocaleString('es-CO')} bonos vencidos`} sin marcar como ejecutados${p?.plazo_dias ? ` (más de ${p.plazo_dias} días)` : ''}`,
      detalle: 'Si la cajera los entregó, hay que marcarlos; si no, que se anulen.',
      cantidad: vencidas,
      monto: num(p?.vencidas?.monto),
      destino: { ruta: '/dashboard/tesoreria/informes', filtros: { vista: 'sin-ejecutar', plazo: 'VENCIDAS' } },
    });
  } else if (antiguas > 0) {
    alertas.push({
      codigo: 'PENDIENTES_VIEJAS',
      nivel: 'MEDIA',
      titulo: `${antiguas === 1 ? '1 autorización' : `${antiguas.toLocaleString('es-CO')} autorizaciones`} sin ejecutar${p?.dias ? ` de hace más de ${p.dias} días` : ' de hace tiempo'}`,
      detalle: 'Siguen restando cupo mientras no se ejecuten o se anulen.',
      cantidad: antiguas,
      destino: { ruta: '/dashboard/tesoreria/informes', filtros: { vista: 'sin-ejecutar' } },
    });
  }
  if (porGirar && porGirar.cantidad > 0) {
    alertas.push({
      codigo: 'GIROS_PENDIENTES',
      nivel: 'INFO',
      titulo: `${porGirar.cantidad === 1 ? '1 préstamo' : `${porGirar.cantidad.toLocaleString('es-CO')} préstamos`} por calamidad esperando giro`,
      monto: porGirar.monto,
      cantidad: porGirar.cantidad,
      destino: { ruta: '/dashboard/tesoreria/autorizaciones/prestamo-calamidad/giros' },
    });
  }

  return {
    pendientes,
    programados: enEstudio ? { en_estudio: enEstudio } : null,
    giros: porGirar ? { por_aprobar: porGirar } : null,
    alertas,
    capacidades: null,
    origen: 'ARMADO',
  };
}

function normalizar(r: Partial<ResumenInicio> | null | undefined): ResumenInicio {
  return {
    generado_en: r?.generado_en ?? null,
    pendientes: r?.pendientes ?? null,
    programados: r?.programados ?? null,
    giros: r?.giros ?? null,
    alertas: Array.isArray(r?.alertas) ? r!.alertas! : [],
    capacidades: r?.capacidades ?? null,
    origen: 'SERVIDOR',
  };
}

function esNoExiste(e: unknown): boolean {
  return e instanceof HttpErrorResponse && (e.status === 404 || e.status === 405);
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
