import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

/**
 * Quién recibió el bono y la carta de autorización a un tercero (R4-T7 d / R4-T8, reunión del 27-nov; MODO PRUEBA).
 * Servidor: `/gestion_tesoreria/v2/autorizaciones/{id}/entrega` (ms-payroll, V52_82). Un registro guardado no se borra
 * ni se cambia: si hace falta se guarda otro y el más reciente es el que vale (Historial, Excel, libranza reimpresa).
 */
export type QuienRecibe = 'TITULAR' | 'TERCERO';
/** `PANTALLA`: carta llenada y firmada en pantalla (PDF). `ESCANEO`: foto o escaneo de la carta física. */
export type ClaseCarta = 'PANTALLA' | 'ESCANEO';

export interface RegistroEntrega {
  id: number;
  transaccion_id: number;
  recibe: QuienRecibe;
  tercero_nombre: string | null;
  tercero_documento: string | null;
  carta_clase: ClaseCarta | null;
  carta_tipo: string | null;
  con_carta: boolean;
  carne_revisado: boolean | null;
  registrada_por: string | null;
  /** ISO UTC. */
  registrada_en: string | null;
  /** «Recibió: …», la misma frase del Historial y del Excel. */
  texto: string | null;
}

export interface EntregaDeBono {
  transaccion_id: number;
  codigo_autorizacion: string | null;
  numero_documento: string | null;
  estado: string | null;
  modo_prueba: boolean;
  /** `false` mientras la base no tenga la tabla (V52_82). */
  disponible: boolean;
  /** Si un tercero necesita la carta (parámetro `tesoreria.v2.entrega.carta-obligatoria`, por defecto sí). */
  carta_obligatoria: boolean;
  vigente: RegistroEntrega | null;
  registros: RegistroEntrega[];
}

/** Lo que la cajera llenó antes de ejecutar (se registra apenas el bono queda ejecutado). */
export interface EntregaPendiente {
  recibe: QuienRecibe;
  carne_revisado: boolean;
  tercero_nombre?: string | null;
  tercero_documento?: string | null;
  carta?: { clase: ClaseCarta; archivo: Blob; nombre: string } | null;
}

export interface ResumenFirmas {
  firmas: number;
  ultima_firma: string | null;
  entrega: RegistroEntrega | null;
}

/** `true` si el servidor todavía no tiene el registro de entrega (sin la ruta o sin la migración). */
export function servidorSinEntrega(e: unknown): boolean {
  if (!(e instanceof HttpErrorResponse)) return false;
  const codigo = e.error && typeof e.error === 'object' ? (e.error as { codigo?: string }).codigo : undefined;
  if (codigo === 'MIGRACION_PENDIENTE') return true;
  return [404, 405, 501].includes(e.status) && codigo !== 'AUTORIZACION_NO_EXISTE';
}

/** Solo los dígitos de una cédula («1.020.304» → «1020304»). */
export function soloDigitos(texto: string | null | undefined): string {
  return String(texto ?? '').replace(/\D/g, '');
}

/** Qué le falta a lo que se llenó para poder registrarlo; `null` si está completo. */
export function faltaEnEntrega(e: EntregaPendiente | null | undefined, cartaObligatoria = true,
                               documentoTitular: string | null = null): string | null {
  if (!e || e.recibe !== 'TERCERO') return null;
  if (String(e.tercero_nombre ?? '').trim().length < 3) return 'Escribe el nombre completo de quien recibe.';
  const doc = soloDigitos(e.tercero_documento);
  if (doc.length < 5 || doc.length > 15) return 'Escribe la cédula de quien recibe (solo números, de 5 a 15 cifras).';
  if (documentoTitular && doc === soloDigitos(documentoTitular)) return 'Esa cédula es la del titular: marca «Lo recibe el titular».';
  if (cartaObligatoria && !e.carta) return 'Falta la carta de autorización: llénala en pantalla o carga el escaneo.';
  return null;
}

@Injectable({ providedIn: 'root' })
export class EntregaBonoApi {

  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2`;

  consultar(transaccionId: number): Observable<EntregaDeBono> {
    return this.http.get<EntregaDeBono>(`${this.base}/autorizaciones/${transaccionId}/entrega`);
  }

  registrar(transaccionId: number, e: EntregaPendiente): Observable<RegistroEntrega> {
    const datos = new FormData();
    datos.append('recibe', e.recibe);
    datos.append('carne_revisado', e.carne_revisado ? 'si' : 'no');
    if (e.recibe === 'TERCERO') {
      datos.append('tercero_nombre', String(e.tercero_nombre ?? '').trim());
      datos.append('tercero_documento', soloDigitos(e.tercero_documento));
      if (e.carta) {
        datos.append('carta_clase', e.carta.clase);
        datos.append('carta', e.carta.archivo, e.carta.nombre);
      }
    }
    return this.http.post<RegistroEntrega>(`${this.base}/autorizaciones/${transaccionId}/entrega`, datos);
  }

  carta(transaccionId: number, entregaId: number): Observable<Blob> {
    return this.http.get(`${this.base}/autorizaciones/${transaccionId}/entrega/${entregaId}/carta`, { responseType: 'blob' });
  }

  /** Firmas y entrega vigente de varias transacciones (listados). */
  resumen(ids: number[]): Observable<{ modo_prueba: boolean; resumen: Record<string, ResumenFirmas> }> {
    return this.http.get<{ modo_prueba: boolean; resumen: Record<string, ResumenFirmas> }>(`${this.base}/libranza-firmas/resumen`,
      { params: { ids: ids.slice(0, 100).join(',') } });
  }
}
