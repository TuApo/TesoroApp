import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '@/environments/environment';
import { RespuestaLote, RespuestaVerificacion } from './verificacion';

/**
 * Cliente del verificador de deuda por lista de cédulas (R4-T2; contrato r4-motor §2 y su cambio del 30-nov,
 * ms-payroll, snake_case). Solo lee: no cambia el saldo de nadie. La API v2 de tesorería no entra en la cola offline.
 *
 * Lo normal es el LOTE EN SEGUNDO PLANO: en el gateway todo `/gestion_tesoreria/**` comparte un circuito que marca
 * «lenta» cualquier llamada de más de 3 s y corta a los 30 s; verificar cédulas baja PDF de Drive, así que la petición
 * solo arranca el lote (202) y la pantalla pregunta el avance (rápido). `verificar` (síncrono) es solo el respaldo
 * para un servidor que todavía no tiene los lotes, y se llama de a pocas cédulas.
 */
@Injectable({ providedIn: 'root' })
export class VerificadorDeudaApi {

  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2/saldos/desprendibles/verificar`;

  /** Arranca el lote (hasta 1.000 cédulas; 400 `DEMASIADAS_CEDULAS` si pasa). Responde 202 enseguida. */
  iniciarLote(cedulas: readonly string[]): Observable<RespuestaLote> {
    return this.http.post<RespuestaLote>(`${this.base}/lotes`, { cedulas: [...cedulas] });
  }

  /** Avance del lote: `desde` = filas que la pantalla ya tiene (llegan solo las nuevas). 404 `LOTE_NO_EXISTE`. */
  consultarLote(id: string, desde: number): Observable<RespuestaLote> {
    return this.http.get<RespuestaLote>(`${this.base}/lotes/${encodeURIComponent(id)}`,
      { params: { desde: String(Math.max(0, Math.floor(desde))) } });
  }

  cancelarLote(id: string): Observable<RespuestaLote> {
    return this.http.post<RespuestaLote>(`${this.base}/lotes/${encodeURIComponent(id)}/cancelar`, {});
  }

  /** El `.xlsx` del lote (hojas «Verificación» y «Sacado después») con lo procesado. */
  excelLote(id: string): Observable<Blob> {
    return this.http.get(`${this.base}/lotes/${encodeURIComponent(id)}/excel`, { responseType: 'blob' });
  }

  /** RESPALDO (servidor sin lotes): síncrono, de a 5 cédulas por llamada (`TAMANO_LOTE_RESPALDO`). */
  verificar(cedulas: readonly string[]): Observable<RespuestaVerificacion> {
    return this.http.post<RespuestaVerificacion>(this.base, { cedulas: [...cedulas] });
  }
}
