/**
 * Contratos del panel de integraciones de ms-fincore (GET /integraciones/panel y /integraciones/entregas).
 * En snake_case como los devuelve la API. Los campos que el conector puede no tener llegan en null.
 */

export type EstadoConector = 'OK' | 'DEGRADADO' | 'ERROR' | 'SILENCIO' | 'SIN_DATOS';

export interface ResumenIntegraciones {
  total: number;
  ok: number;
  degradado: number;
  error: number;
  silencio: number;
  sin_datos: number;
}

export interface SilencioConector {
  /** Null o 0: la alerta de silencio está apagada para este conector. */
  umbral_horas: number | null;
  horas_sin_mensajes: number | null;
  alertado: boolean;
}

export interface ColaConector {
  pendientes: number;
  dlq: number;
  proximo_intento_en: string | null;
}

export interface ConectorIntegracion {
  canal: string;
  instancia: string;
  nombre: string | null;
  modo: string | null;
  estado: EstadoConector | string;
  ultimo_ok_en: string | null;
  ultimo_mensaje_en: string | null;
  ultimo_error_en: string | null;
  ultimo_error: string | null;
  silencio: SilencioConector | null;
  cola: ColaConector | null;
  operaciones: Record<string, boolean> | null;
}

export interface PanelIntegraciones {
  generado_en: string | null;
  resumen: ResumenIntegraciones | null;
  conectores: ConectorIntegracion[] | null;
}

export interface EntregaIntegracion {
  id: string;
  canal: string;
  instancia: string;
  tipo: string;
  clave: string | null;
  estado: string;
  intentos: number;
  max_intentos: number | null;
  proximo_intento_en: string | null;
  ultimo_http: number | null;
  ultimo_error: string | null;
  creado_en: string | null;
}
