// Contrato del backend del frente nomina (NominaDigitalController): nómina electrónica, PILA y conciliación.

export type EstadoNe = 'BORRADOR' | 'PENDIENTE_VALIDACION' | 'LISTO' | 'ENVIANDO' | 'ENVIADO' | 'ACEPTADO' | 'ACEPTADO_SIMULADO' | 'RECHAZADO' | 'REEMPLAZADO'
  | 'ELIMINADO' | 'ANULADO' | 'RETIRADO_SIMULACION';

export interface Ventana {
  estado: 'ANTES' | 'ABIERTA' | 'VENCIDA' | 'SIN_REGLA';
  inicio?: string;
  fin?: string;
  ultimo_habil?: string;
  dias_para_vencer?: number;
  tipo_dia?: string;
  pendiente_validacion?: boolean;
  norma?: string;
  mensaje?: string;
}

export interface DocumentoNe {
  id: string;
  empleado_tipo: string;
  empleado_numero: string;
  empleado_nombre: string | null;
  tipo: 'INDIVIDUAL' | 'AJUSTE';
  tipo_nota: 'REEMPLAZAR' | 'ELIMINAR' | null;
  predecesor_id: string | null;
  numero: string | null;
  cune: string | null;
  devengados: number;
  deducciones: number;
  total: number;
  estado: EstadoNe;
  requiere_ajuste: boolean;
  simulado: boolean;
  fuera_de_ventana: boolean;
  faltantes: string[];
  especificacion_estado: string | null;
  modo_emision: string | null;
  motivo: string | null;
  vigente: boolean;
}

export interface MesNe {
  mes: string;
  ventana: Ventana;
  por_estado: Record<string, number>;
  total_vigente: number;
  faltantes: Record<string, number>;
  documentos: DocumentoNe[];
  configuracion: {
    modo: string; ambiente: string; prefijo: string; software_id: string | null; pin_configurado: boolean;
    plantillas?: Record<string, { usable: boolean; estado: string; motivo: string; version: number | null }>;
  };
}

export interface ElementoDoc { elemento: string; nombre: string; valor: string; cantidad: string | null; novedades?: { novedad: string; desde: string | null; hasta: string | null; dias: number | null }[] }

export interface DetalleNe extends DocumentoNe {
  cune_cadena: string | null;
  fecha_gen: string | null;
  hora_gen: string | null;
  contenido: {
    periodo: { liquidacion_inicio: string; liquidacion_fin: string; fechas_pago: string[]; tipos_liquidacion: string[] };
    trabajador: Record<string, unknown>;
    pago: Record<string, unknown>;
    devengados: ElementoDoc[];
    deducciones: ElementoDoc[];
    totales: { devengados: string; deducciones: string; total: string };
    liquidaciones: { run_id: string; run_type: string; payment_date: string; estado: string }[];
    predecesor?: { numero: string; cune: string; fecha_gen: string } | null;
  } | null;
  respuesta: { estado: string; codigos: string[]; mensajes: string[] } | null;
  eventos: { evento: string; detalle: string | null; usuario: string | null; en: string }[];
  notas: { id: string; tipo_nota: string; numero: string | null; estado: string; motivo: string | null }[];
  /** Hay XML firmado guardado: el documento salió en un modo real y la DIAN lo aceptó. Descargarlo es de administradores. */
  soporte_firmado?: boolean;
  /** HABILITACION o PRODUCCION: un XML aceptado en habilitación es de prueba. */
  ambiente_emision?: string | null;
}

export interface GeneracionNe {
  documentos: number; nuevos: number; actualizados: number; sin_cambios: number; en_transito: number; requieren_ajuste: number; anulados: number;
  retirados_de_simulacion: number;
  liquidaciones_sin_fecha_pago: { run_id: string; period_start: string; period_end: string }[];
}

export interface Observacion { campo: string; nivel: 'ERROR' | 'ADVERTENCIA'; mensaje: string }

export interface ValidacionResumen {
  errores: number;
  advertencias: number;
  planilla: Observacion[];
  parametros_pendientes: boolean;
  tipos_cotizante_pendientes: boolean;
  reglas_propuestas: string[];
  vista_previa_marcada: boolean;
  fecha_pago: string;
  conocido_al: string;
}

export interface LineaPila {
  id: number;
  secuencia: number;
  empleado_tipo: string;
  empleado_numero: string;
  tipo_linea: 'PRINCIPAL' | 'NOVEDAD';
  novedad: string | null;
  tipo_cotizante: string | null;
  dias_pension: number; dias_salud: number; dias_arl: number; dias_ccf: number;
  ibc_pension: number; ibc_salud: number; ibc_arl: number; ibc_ccf: number;
  cot_pension: number; fsp_solidaridad: number; fsp_subsistencia: number; cot_salud: number; cot_arl: number; cot_ccf: number; cot_sena: number; cot_icbf: number;
  total_aportes: number;
  campos: Record<string, string | null>;
  errores: Observacion[];
}

export interface ParametroUsado { clave: string; estado: string; valor: unknown; origen: string; norma: string | null }

export interface Planilla {
  id: string;
  estado: 'BORRADOR' | 'CON_ERRORES' | 'VALIDADA_PREVIA' | 'VALIDADA' | 'CARGANDO' | 'CARGADA' | 'PAGADA' | 'CARGADA_SIMULADA' | 'PAGADA_SIMULADA' | 'ANULADA';
  periodo_no_salud: string;
  periodo_salud: string;
  fecha_pago: string | null;
  cotizantes: number;
  lineas: LineaPila[];
  total_aportes: number;
  totales: Record<string, number>;
  validacion: ValidacionResumen;
  parametros: ParametroUsado[];
  version: number;
  operador: string | null;
  radicado: string | null;
  respuesta: { estado: string; mensajes: string[]; simulado?: boolean } | null;
}

export interface ValidacionPila {
  estado: Planilla['estado'];
  validacion: ValidacionResumen;
  totales: Record<string, number>;
  lineas_con_observaciones: { secuencia: number; empleado: string; tipo_linea: string; novedad: string; errores: Observacion[] }[];
  parametros: ParametroUsado[];
}

export interface TipoCotizante { codigo: string; nombre: string; valid_from: string; valid_to: string | null; conocido_desde: string; conocido_hasta: string | null; norma: string | null; estado: string; nota: string | null }

export interface ControlConciliacion {
  control: 'NETO' | 'DEVENGADOS' | 'DEDUCCIONES' | 'COTIZACION_TRABAJADOR' | 'APORTES_EMPLEADOR' | 'FECHA_PAGO';
  estado: 'CUADRA' | 'DIFERENCIA' | 'NO_DISPONIBLE' | 'SIN_APORTES_EN_LIQUIDACION';
  valores: Record<string, string | null>;
  diferencia: string;
  preliminar: string[];
  motivo?: string | null;
  explicacion?: string;
}

export interface TrabajadorConciliado {
  empleado_tipo: string;
  empleado_numero: string;
  nombre: string | null;
  en_liquidacion: boolean;
  estado: 'CUADRA' | 'CUADRA_PRELIMINAR' | 'DIFERENCIAS' | 'INCOMPLETA';
  controles: ControlConciliacion[];
}

export interface Conciliacion {
  id?: string;
  mes: string;
  estado: 'CUADRA' | 'CUADRA_PRELIMINAR' | 'DIFERENCIAS' | 'INCOMPLETA' | 'SIN_CONCILIAR';
  trabajadores?: number;
  con_diferencias?: number;
  incompletos?: number;
  preliminares?: number;
  liquidaciones_pagadas?: string[];
  liquidaciones_laboradas?: string[];
  liquidaciones_sin_fecha_pago?: string[];
  asiento_sin_tercero?: number;
  planilla_pila?: { estado: string; version: number } | null;
  por_control?: Record<string, number>;
  totales?: Record<string, number | null>;
  detalle?: TrabajadorConciliado[];
  creado_en?: string;
}

export const ESTADO_NE: Record<string, { texto: string; chip: string; icono: string }> = {
  BORRADOR: { texto: 'Borrador', chip: 'fin-chip', icono: 'edit_note' },
  PENDIENTE_VALIDACION: { texto: 'Solo simulador', chip: 'fin-chip fin-chip--warn', icono: 'science' },
  LISTO: { texto: 'Listo', chip: 'fin-chip fin-chip--info', icono: 'task' },
  ENVIANDO: { texto: 'Enviando', chip: 'fin-chip fin-chip--info', icono: 'hourglass_top' },
  ENVIADO: { texto: 'Enviado, por confirmar', chip: 'fin-chip fin-chip--info', icono: 'send' },
  ACEPTADO: { texto: 'Aceptado por la DIAN', chip: 'fin-chip fin-chip--ok', icono: 'task_alt' },
  ACEPTADO_SIMULADO: { texto: 'Aceptado por el simulador', chip: 'fin-chip fin-chip--warn', icono: 'science' },
  RECHAZADO: { texto: 'Rechazado', chip: 'fin-chip fin-chip--danger', icono: 'block' },
  REEMPLAZADO: { texto: 'Reemplazado', chip: 'fin-chip fin-chip--violeta', icono: 'swap_horiz' },
  ELIMINADO: { texto: 'Eliminado', chip: 'fin-chip fin-chip--violeta', icono: 'delete_sweep' },
  ANULADO: { texto: 'Anulado', chip: 'fin-chip', icono: 'cancel' },
  RETIRADO_SIMULACION: { texto: 'Retirado (simulación o habilitación)', chip: 'fin-chip', icono: 'history' },
};

export const ESTADO_PLANILLA: Record<string, { texto: string; chip: string }> = {
  BORRADOR: { texto: 'Borrador', chip: 'fin-chip' },
  CON_ERRORES: { texto: 'Con errores', chip: 'fin-chip fin-chip--danger' },
  VALIDADA_PREVIA: { texto: 'Vista previa (pendiente de validación)', chip: 'fin-chip fin-chip--warn' },
  VALIDADA: { texto: 'Validada', chip: 'fin-chip fin-chip--ok' },
  CARGANDO: { texto: 'Carga por confirmar', chip: 'fin-chip fin-chip--info' },
  CARGADA: { texto: 'Cargada al operador', chip: 'fin-chip fin-chip--info' },
  PAGADA: { texto: 'Pagada', chip: 'fin-chip fin-chip--ok' },
  CARGADA_SIMULADA: { texto: 'Cargada en el simulador', chip: 'fin-chip fin-chip--warn' },
  PAGADA_SIMULADA: { texto: 'Pago simulado', chip: 'fin-chip fin-chip--warn' },
  ANULADA: { texto: 'Anulada', chip: 'fin-chip' },
};

export const ESTADO_CONCILIACION: Record<string, { texto: string; chip: string; icono: string }> = {
  CUADRA: { texto: 'Cuadra', chip: 'fin-chip fin-chip--ok', icono: 'check_circle' },
  CUADRA_PRELIMINAR: { texto: 'Cuadra en preliminar', chip: 'fin-chip fin-chip--warn', icono: 'science' },
  DIFERENCIA: { texto: 'Diferencia', chip: 'fin-chip fin-chip--danger', icono: 'error' },
  DIFERENCIAS: { texto: 'Con diferencias', chip: 'fin-chip fin-chip--danger', icono: 'error' },
  NO_DISPONIBLE: { texto: 'Falta un producto', chip: 'fin-chip fin-chip--warn', icono: 'hourglass_empty' },
  INCOMPLETA: { texto: 'Incompleta', chip: 'fin-chip fin-chip--warn', icono: 'hourglass_empty' },
  SIN_APORTES_EN_LIQUIDACION: { texto: 'Sin aportes en la liquidación', chip: 'fin-chip fin-chip--danger', icono: 'report' },
  SIN_CONCILIAR: { texto: 'Sin conciliar', chip: 'fin-chip', icono: 'radio_button_unchecked' },
};

export const PRODUCTOS: Record<string, string> = {
  liquidacion: 'Liquidación', asiento: 'Asiento', dispersion: 'Dispersión', nomina_electronica: 'Nómina electrónica', pila: 'PILA',
};

export const CONTROLES: Record<string, string> = {
  NETO: 'Neto a pagar', DEVENGADOS: 'Devengados', DEDUCCIONES: 'Deducciones', COTIZACION_TRABAJADOR: 'Cotización del trabajador',
  APORTES_EMPLEADOR: 'Aportes del empleador', FECHA_PAGO: 'Fecha de pago',
};

/** Mes anterior al actual en AAAA-MM: la nómina electrónica se transmite el mes siguiente al pago. */
export function mesAnterior(): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}
