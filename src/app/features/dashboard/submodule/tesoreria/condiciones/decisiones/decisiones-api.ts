import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

/**
 * «Decisiones pendientes de la reunión» (ronda 2, 24-nov). El servidor (`GET /gestion_tesoreria/v2/decisiones`, solo
 * lectura, lo ven ADMIN, GERENCIA, Heidy y Nathalia) da el valor de hoy y lo medido. Cambiar un valor usa los
 * endpoints de parámetros que YA existían, con su permiso y su historial:
 *   - D1 y D2: `PUT /gestion_tesoreria/reglas/parametros/{codigo}` con `{ valor, comentario }`.
 *   - D3: `PUT /gestion_tesoreria/v2/productos-especiales/parametros` (valida los rangos).
 * Esta pantalla no cambia nada sola: solo cuando alguien lo confirma con un motivo.
 */
export interface ParametroDecision {
  codigo: string;
  existe: boolean;
  valor: string | null;
  editable: boolean | null;
  actualizado_por: string | null;
  actualizado_en: string | null;
}

export interface CargaSaldosResumen {
  id: number;
  estado: string;
  origen: string | null;
  fecha_corte: string | null;
  filas: number;
  validas: number;
  sin_cambio: number;
  suben: number;
  bajan: number;
  personas_que_cambian: number;
}

export interface MedicionD1 {
  ultima_carga: CargaSaldosResumen | null;
  cargas_aplicadas: number | null;
  autorizaciones_por_dia: Array<{ dia: string; escritorio: number; web: number }> | null;
  personas_cambiadas_ultimos_7_dias: number | null;
}

export interface MedicionD2 {
  activos: number;
  activos_con_fondo: number;
  con_las_dos_columnas: number;
  con_el_mismo_valor: number;
  deuda_baja_con_una_vez: number;
  deuda_baja_con_no_contar: number;
}

export interface CupoOpcion {
  cupos_que_suben: number;
  total_que_sube: number;
  promedio_que_sube: number;
  pasan_de_cero_a_tener_cupo: number;
}

export interface MedicionD3 {
  productos_en_el_listado: number | null;
  bonos_con_producto_especial: number | null;
  dias_minimos: number;
  activos_con_dias_minimos: { activos: number; con_dias_minimos: number; sin_fecha_legible: number } | null;
  /** T-A6 (24-nov): ¿deuda en cero para el producto especial? Sin parámetro aún: vale «no». */
  deuda_cero?: { parametro: string; existe: boolean; valor: string } | null;
  cupo_exacto_precio?: boolean;
}

export interface MedicionT10 {
  disponible: boolean;
  firmas?: number;
  en_pantalla?: number;
  fotos_o_escaneos?: number;
  libranzas?: number;
}

export interface Decision {
  clave: 'D1' | 'D2' | 'D3' | 'T10' | string;
  parametros: ParametroDecision[];
  valor_actual: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  medicion: any;
  encender?: { permitido: boolean; motivo: string; apagar_permitido: boolean };
  parche_etl?: { carpeta: string; comprobable_desde_la_plataforma: boolean; instalado: boolean | null };
  caso?: {
    documento: string; fondo_primera_columna: number; fondo_segunda_columna: number;
    deuda_SUMAR: number; deuda_UNA_VEZ: number; deuda_NO_CONTAR: number;
  } | null;
  medicion_cupo?: {
    medido_en: string; fuente: string; personas_medidas: number; UNA_VEZ: CupoOpcion; NO_CONTAR: CupoOpcion;
  };
}

export interface DecisionesReunion {
  consultado_en: string;
  modo_prueba: boolean;
  solo_lectura: boolean;
  decisiones: Decision[];
}

@Injectable({ providedIn: 'root' })
export class DecisionesApi {

  private readonly http = inject(HttpClient);
  private readonly tesoreria = `${environment.apiUrl}/gestion_tesoreria`;

  todas(): Observable<DecisionesReunion> {
    return this.http.get<DecisionesReunion>(`${this.tesoreria}/v2/decisiones`);
  }

  /** El endpoint de parámetros de siempre (deja quién y cuándo; con `comentario` queda el motivo en el historial). */
  cambiarParametro(codigo: string, valor: string, comentario: string): Observable<unknown> {
    return this.http.put(`${this.tesoreria}/reglas/parametros/${encodeURIComponent(codigo)}`, { valor, comentario });
  }

  /**
   * Constancia en la auditoría de tesorería de una decisión ya guardada (los parámetros de decisión no están en el
   * historial de condiciones, así que el PUT de siempre no guarda el motivo). No cambia ningún valor.
   */
  registrar(r: { clave: string; antes: string; despues: string; motivo: string }): Observable<unknown> {
    return this.http.post(`${this.tesoreria}/v2/decisiones/registro`, r);
  }

  /** Los tres números del producto especial, con la validación de su pantalla. */
  cambiarProductoEspecial(p: { tope?: number; cuotas_maximas?: number; dias_minimos?: number }): Observable<unknown> {
    return this.http.put(`${this.tesoreria}/v2/productos-especiales/parametros`, p);
  }
}
