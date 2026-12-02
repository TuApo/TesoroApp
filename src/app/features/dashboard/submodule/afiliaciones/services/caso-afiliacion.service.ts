import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../../../../../environments/environment';
import { conAliasCamel } from './claves-api';
import { TramiteEps } from './tramite-eps.service';

const BASE = `${environment.apiUrl}/gestion_afiliaciones`;

export type EstadoPaso = 'hecho' | 'curso' | 'pendiente' | 'mal';
export type FuenteArchivo = 'EXPEDIENTE' | 'TRAMITE' | 'BITACORA';

/** Un paso del proceso; `fecha` es un día (yyyy-MM-dd) o un instante ISO. */
export interface PasoCaso { clave: string; titulo: string; estado: EstadoPaso; fecha: string | null; usuario: string | null; detalle: string | null; }

/** Un archivo que se puede previsualizar; `fuente` dice por dónde se descarga. */
export interface ArchivoCaso {
  fuente: FuenteArchivo; id: number | null; documentId: number | null; versionId: number | null;
  nombre: string | null; mime: string | null; tamanoBytes: number | null; fecha: string | null; usuario: string | null;
}

export interface DocumentoCheck {
  clave: string; titulo: string; estado: 'ok' | 'falta' | 'aviso'; total: number; detalle: string | null;
  fecha: string | null; usuario: string | null; archivos: ArchivoCaso[];
}

export type CategoriaEvento = 'CONTRATACION' | 'CONFIRMACION' | 'CONTACTO' | 'EDICION' | 'GENERACION' | 'TRAMITE' | 'ENVIO' | 'DOCUMENTO' | 'NOTA';

export interface EventoCaso {
  id: string; tipo: 'SISTEMA' | 'NOTA' | 'ADJUNTO'; categoria: CategoriaEvento; titulo: string; detalle: string | null;
  usuario: string | null; fecha: string | null; adjuntos: ArchivoCaso[];
}

export interface Participante { usuario: string; movimientos: number; ultimo: string | null; }

export interface CasoExpediente {
  procesoId: number; candidatoId: number | null; cedula: string | null; nombre: string | null; eps: string | null;
  estadoClave: string; estadoTexto: string;
  tramite: TramiteEps | null; tramiteCreadoAhora: boolean; tramiteAviso: string | null;
  pasos: PasoCaso[]; documentos: DocumentoCheck[]; eventos: EventoCaso[]; participantes: Participante[];
}

export interface Publicado { evento: EventoCaso; detalles: string[]; }

/**
 * Expediente del caso de afiliación por contrato (ms-hr V82): pasos, checklist de documentos,
 * línea de tiempo unificada y bitácora (chat) con notas y adjuntos.
 */
@Injectable({ providedIn: 'root' })
export class CasoAfiliacionService {
  private http = inject(HttpClient);

  /** Trae el expediente. Por defecto ms-hr abre el trámite EPS si el contrato no tiene. */
  caso(procesoId: number, abrirTramite = true): Observable<CasoExpediente> {
    const params = new HttpParams().set('abrir_tramite', String(abrirTramite));
    return this.http.get<CasoExpediente>(`${BASE}/procesos/${procesoId}/caso`, { params }).pipe(map(r => conAliasCamel(r)));
  }

  publicar(procesoId: number, mensaje: string | null, archivos: File[]): Observable<Publicado> {
    const fd = new FormData();
    if (mensaje) fd.append('mensaje', mensaje);
    archivos.forEach(f => fd.append('files', f, f.name));
    return this.http.post<Publicado>(`${BASE}/procesos/${procesoId}/bitacora`, fd).pipe(map(r => conAliasCamel(r)));
  }

  /** Descarga cualquier archivo del expediente según su fuente. */
  descargar(a: ArchivoCaso): Observable<Blob> {
    switch (a.fuente) {
      case 'BITACORA':
        return this.http.get(`${BASE}/bitacora/adjuntos/${a.id}`, { responseType: 'blob' });
      case 'TRAMITE':
        return this.http.get(`${BASE}/envios-eps/documentos/${a.id}`, { responseType: 'blob' });
      default: {
        const qs = a.versionId == null ? '' : `?versionId=${a.versionId}`;
        return this.http.get(`${environment.apiUrl}/api/v1/documents/${a.documentId}/download${qs}`, { responseType: 'blob' });
      }
    }
  }
}
