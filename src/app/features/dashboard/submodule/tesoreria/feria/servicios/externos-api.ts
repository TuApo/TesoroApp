import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '@/environments/environment';

/**
 * Bono feria › Proveedores externos (R4-C4, reunión del 27-nov-2026): `/gestion_tesoreria/v2/feria/externos/**`
 * (ms-payroll). Todo en snake_case, como lo arma el servidor; quién carga o deshace sale de la sesión.
 *
 * Revisar y confirmar mandan el MISMO archivo: el servidor lo vuelve a analizar al confirmar y no carga nada si algo
 * cambió. Confirmar lleva una `clave_idempotencia`: el doble clic devuelve la misma carga.
 */

export interface ProveedorConocido { nombre: string; nit: string | null }

export interface CondicionesExternos {
  activo: boolean;
  /** `CARGAR_MARCADA` (por defecto) · `RECHAZAR`. */
  excede_cupo: 'CARGAR_MARCADA' | 'RECHAZAR' | string;
  valor_maximo_linea: number;
  filas_maximas: number;
  dias_atras: number;
  observacion_minima: number;
  cuotas_por_defecto: number;
  cuotas_maximas: number;
  proveedores: ProveedorConocido[];
}

export type EstadoFila = 'OK' | 'EXCEDE_CUPO' | 'ERROR';

export interface FilaRevisada {
  fila: number;
  estado: EstadoFila | string;
  numero_documento: string | null;
  nombre_en_archivo: string | null;
  nombre_persona: string | null;
  descripcion: string | null;
  fecha_venta: string | null;
  valor: number | null;
  cuotas: number;
  cupo_antes: number | null;
  observacion: string | null;
  errores: string[];
  advertencias: string[];
}

export interface Revision {
  proveedor: string | null;
  proveedor_nit: string | null;
  feria: string | null;
  archivo_nombre: string | null;
  archivo_sha256: string;
  errores_archivo: string[];
  resumen: {
    lineas: number; ok: number; excede_cupo: number; errores: number; personas: number;
    total: number; total_ok: number; total_excede: number;
  };
  excede_cupo_modo: string;
  observacion_minima: number;
  puede_confirmar: boolean;
  filas: FilaRevisada[];
}

export interface CargaExterna {
  id: number;
  proveedor: string;
  proveedor_nit: string | null;
  feria: string;
  archivo_nombre: string | null;
  lineas: number;
  lineas_excede: number;
  total: number;
  estado: 'ACTIVA' | 'DESHECHA' | string;
  cargada_por: string | null;
  cargada_en: string | null;
  deshecha_por: string | null;
  deshecha_en: string | null;
  motivo_deshacer: string | null;
  lineas_activas: number;
  total_activo: number;
  lineas_descontadas: number;
  puede_deshacer: boolean;
  /** Solo en el detalle. */
  lineas_detalle?: LineaExterna[];
  /** Solo al confirmar: true si esa clave ya había cargado (no se cargó otra vez). */
  reintento?: boolean;
}

export interface LineaExterna {
  id: number;
  fila: number;
  numero_documento: string;
  nombre: string | null;
  nombre_en_archivo: string | null;
  descripcion: string;
  fecha_venta: string | null;
  valor: number;
  cuotas: number;
  valor_cuota: number;
  excede_cupo: boolean;
  cupo_al_cargar: number | null;
  observacion: string | null;
  transaccion_id: number;
  codigo_autorizacion: string;
  codigo_ejecucion: string | null;
  estado: 'ACTIVA' | 'ANULADA' | string;
  estado_transaccion: string | null;
  /** Ya entró en un corte de saldos: no se puede anular aquí. */
  descontada: boolean;
  anulada_por: string | null;
  anulada_en: string | null;
  motivo_anulacion: string | null;
}

function parametros(valores: Record<string, string | number | null | undefined>): HttpParams {
  let p = new HttpParams();
  for (const [k, v] of Object.entries(valores)) {
    if (v !== null && v !== undefined && String(v).trim() !== '') p = p.set(k, String(v).trim());
  }
  return p;
}

@Injectable({ providedIn: 'root' })
export class FeriaExternosApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2/feria/externos`;

  condiciones(): Observable<CondicionesExternos> {
    return this.http.get<CondicionesExternos>(`${this.base}/condiciones`);
  }

  plantilla(proveedor?: string | null, nit?: string | null, feria?: string | null): Observable<Blob> {
    return this.http.get(`${this.base}/plantilla`, { params: parametros({ proveedor, nit, feria }), responseType: 'blob' });
  }

  revisar(archivo: File): Observable<Revision> {
    const f = new FormData();
    f.append('archivo', archivo, archivo.name);
    return this.http.post<Revision>(`${this.base}/previsualizar`, f);
  }

  confirmar(archivo: File, clave: string, observaciones: Record<number, string>): Observable<CargaExterna> {
    const f = new FormData();
    f.append('archivo', archivo, archivo.name);
    f.append('clave_idempotencia', clave);
    f.append('observaciones', JSON.stringify(observaciones));
    return this.http.post<CargaExterna>(`${this.base}/confirmar`, f);
  }

  cargas(filtro: { proveedor?: string | null; feria?: string | null; limite?: number } = {}): Observable<{ items: CargaExterna[] }> {
    return this.http.get<{ items: CargaExterna[] }>(`${this.base}/cargas`, { params: parametros(filtro) });
  }

  carga(id: number): Observable<CargaExterna> {
    return this.http.get<CargaExterna>(`${this.base}/cargas/${id}`);
  }

  deshacer(id: number, motivo: string): Observable<CargaExterna> {
    return this.http.post<CargaExterna>(`${this.base}/cargas/${id}/deshacer`, { motivo });
  }

  anularLinea(id: number, motivo: string): Observable<CargaExterna> {
    return this.http.post<CargaExterna>(`${this.base}/lineas/${id}/anular`, { motivo });
  }

  descuentos(id: number): Observable<Blob> {
    return this.http.get(`${this.base}/cargas/${id}/descuentos`, { responseType: 'blob' });
  }

  cuentaDeCobro(id: number): Observable<Blob> {
    return this.http.get(`${this.base}/cargas/${id}/cuenta-cobro`, { responseType: 'blob' });
  }

  descuentosDeFeria(feria: string): Observable<Blob> {
    return this.http.get(`${this.base}/descuentos`, { params: parametros({ feria }), responseType: 'blob' });
  }
}
