import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '@/environments/environment';
import type { EstadoCruceArl } from './carga-arl.utils';

/** Una fila que se manda a cruzar (fecha `yyyy-MM-dd`). */
export interface FilaPedidoArl {
  documento: string;
  ingreso_arl: string;
}

/** Una fila cruzada (contrato de ms-hr, snake_case explicito en el servidor). */
export interface FilaCruceArl {
  documento: string;
  ingreso_arl: string | null;
  /** CONTRATACION | NOMINA | NINGUNA: de donde salio la fecha de la plataforma. */
  fuente: 'CONTRATACION' | 'NOMINA' | 'NINGUNA';
  ingreso_plataforma: string | null;
  /** Dias de la ARL menos los de la plataforma (positivo = la ARL dice despues). */
  diferencia_dias: number | null;
  estado: EstadoCruceArl;
  contratacion_ingreso: string | null;
  contratacion_codigo: string | null;
  contratacion_centro_costo: string | null;
  contratacion_empresa: string | null;
  contratacion_retiro: string | null;
  nomina_ingreso: string | null;
  nomina_finca: string | null;
  nomina_retiro: string | null;
  nomina_temporal: string | null;
}

export interface RespuestaCruceArl {
  filas: FilaCruceArl[];
  resumen: Record<EstadoCruceArl, number>;
  tolerancia_dias: number;
}

/**
 * Carga masiva ARL (S-3): `POST /Incapacidades/v2/arl/cruce` de SOLO LECTURA en ms-hr. No guarda el
 * archivo ni cambia nada: solo compara.
 */
@Injectable({ providedIn: 'root' })
export class CargaArlService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}/Incapacidades/v2/arl/cruce`;

  cruzar(filas: FilaPedidoArl[], toleranciaDias: number): Observable<RespuestaCruceArl> {
    return this.http.post<RespuestaCruceArl>(this.url, { filas, tolerancia_dias: toleranciaDias });
  }
}
