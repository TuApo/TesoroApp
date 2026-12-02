import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';
import type { TipoCotizante } from '../recruitment-pipeline/arl.rules';
import type { EstadoCargaArl, EstadoCruceArl } from './arl-masivo.util';

/** Un certificado (o una persona de un consolidado) del lote, tal como lo devuelve ms-hr. */
export interface ItemLoteArl {
  id: number;
  lote_id: number;
  archivo: string;
  tamano_bytes: number | null;
  cedula: string | null;
  candidato_id: number | null;
  proceso_id: number | null;
  nombre: string | null;
  oficina: string | null;
  estado_cruce: EstadoCruceArl;
  mensaje: string | null;
  /** El PDF lista a varias personas: hay un ítem por cédula, todos con el mismo archivo. */
  consolidado: boolean | null;
  /** Fecha de ingreso del proceso (la del contrato; si no, la de la vacante). */
  fecha_ingreso: string | null;
  /** Certificado ARL que ya tenía enlazado el proceso («SURA · inicio 2026-11-03 · documento 99»), o null. */
  arl_previa: string | null;
  /** OK/AVISO: se puede subir (lo calcula ms-hr). */
  subible?: boolean;
  clase_riesgo_cargo: number | null;
  porcentaje_cargo: number | string | null;
  arl_nombre: string | null;
  fecha_inicio_afiliacion: string | null;
  tipo_cotizante: TipoCotizante | null;
  clase_riesgo: number | null;
  porcentaje_cotizacion: number | string | null;
  estado_carga: EstadoCargaArl;
  error: string | null;
  documento_id: number | null;
}

export interface LoteArl {
  id: number;
  creado_por: string | null;
  arl: string | null;
  total: number;
  subidos: number;
  fallidos: number;
  estado: 'REVISION' | 'SUBIENDO' | 'TERMINADO' | string;
  created_at: string | null;
}

export interface RespuestaLoteArl {
  lote: LoteArl;
  items: ItemLoteArl[];
}

/** Lo que el operador confirmó para un ítem. */
export interface ItemArlParaSubir {
  id: number;
  arl_nombre: string | null;
  fecha_inicio_afiliacion: string | null;
  tipo_cotizante: TipoCotizante | null;
  clase_riesgo: number | null;
  porcentaje_cotizacion: number | null;
  /** Por qué se carga un certificado que no muestra la cédula ni el nombre (ms-hr lo exige). */
  identidad_justificacion?: string;
}

/** Un archivo para la vista previa. */
export interface ArchivoPreviewArl {
  nombre: string;
  tamano: number;
  cedula?: string | null;
  /** Cédulas leídas del texto del PDF: solo cuentan si el nombre no trae la de nadie registrado (consolidado). */
  cedulas_texto?: string[];
}

/**
 * API de la carga masiva de certificados ARL (ms-hr, `/gestion_contratacion/arl-masivo`).
 */
@Injectable({ providedIn: 'root' })
export class ArlMasivoService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_contratacion/arl-masivo`;

  /** Lee la cédula de cada nombre (o del texto) y la cruza con el proceso. No sube nada. */
  preview(archivos: ArchivoPreviewArl[], arl?: string | null, loteId?: number | null): Observable<RespuestaLoteArl> {
    return this.http.post<RespuestaLoteArl>(`${this.base}/preview/`, {
      archivos, arl: arl || null, lote_id: loteId ?? null,
    });
  }

  /** Vuelve a cruzar una fila con la cédula escrita a mano. */
  corregirCedula(itemId: number, cedula: string): Observable<ItemLoteArl> {
    return this.http.patch<ItemLoteArl>(`${this.base}/items/${itemId}/`, { cedula });
  }

  /** Sube una tanda: el PDF de cada ítem va en la parte `archivo_<id>`. */
  subir(loteId: number, tanda: { archivo: File; item: ItemArlParaSubir }[]): Observable<RespuestaLoteArl> {
    const fd = new FormData();
    fd.append('items', JSON.stringify(tanda.map((t) => t.item)));
    for (const t of tanda) fd.append(`archivo_${t.item.id}`, t.archivo, t.archivo.name);
    return this.http.post<RespuestaLoteArl>(`${this.base}/lotes/${loteId}/subir/`, fd);
  }

  lote(id: number): Observable<RespuestaLoteArl> {
    return this.http.get<RespuestaLoteArl>(`${this.base}/lotes/${id}/`);
  }

  recientes(): Observable<LoteArl[]> {
    return this.http.get<LoteArl[]>(`${this.base}/lotes/`);
  }
}
