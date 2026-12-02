import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../../../../../environments/environment';
import { conAliasCamel, aSnake } from './claves-api';
import { DocumentoTramite, EstadoTramite, ResultadoSubida } from './tramite-eps.service';

const BASE = `${environment.apiUrl}/gestion_afiliaciones/envios-eps`;

/** Destinos del selector de estado. REABIERTO = volver a «Por remitir» desde «Rechazado». */
export type DestinoEstado = EstadoTramite | 'REABIERTO';

/** Documento EPS (formato por plantilla) archivado en el trámite, etapa FORMATO. */
export interface DocumentoEpsResultado {
  generado: boolean; regenerado: boolean; documento: DocumentoTramite | null;
  plantilla: string | null; version: number | null; detalles: string[];
}

/**
 * Acciones explícitas del trámite EPS (ms-hr, sin migración):
 *  - cambio de estado con nota (`POST /tramites/{id}/estado`), que deja la línea «anterior → nuevo»
 *    en el historial del trámite y, por tanto, en la bitácora del caso;
 *  - Documento EPS por plantilla generado y archivado en el trámite (`POST /tramites/{id}/documento-eps`).
 */
@Injectable({ providedIn: 'root' })
export class TramiteEstadoService {
  private http = inject(HttpClient);

  cambiarEstado(tramiteId: number, estado: DestinoEstado, nota: string | null, radicadoNumero?: string | null): Observable<ResultadoSubida> {
    return this.http.post<ResultadoSubida>(`${BASE}/tramites/${tramiteId}/estado`,
      aSnake({ estado, nota: nota || null, radicadoNumero: radicadoNumero || null })).pipe(map(r => conAliasCamel(r)));
  }

  /** Sin `regenerar`, si ya hay uno archivado lo devuelve sin generar otro. */
  documentoEps(tramiteId: number, regenerar: boolean): Observable<DocumentoEpsResultado> {
    const params = new HttpParams().set('regenerar', String(regenerar));
    return this.http.post<DocumentoEpsResultado>(`${BASE}/tramites/${tramiteId}/documento-eps`, null, { params })
      .pipe(map(r => conAliasCamel(r)));
  }
}
