/**
 * Tipos que comparten las pantallas nuevas de tesorería (consulta, historial, informes).
 *
 * Los valores son los de la API v2 (`/gestion_tesoreria/v2/**`, CONTRATO-TESORERIA.md §3.0):
 * snake_case y en mayúsculas, tal como los manda el servidor.
 */

/** Tipos de operación de tesorería, tal como los devuelve la API v2. */
export type TipoOperacionTesoreria = 'MERCADO' | 'FERIA' | 'CALAMIDAD' | 'PROGRAMADO' | 'OTRO';

/**
 * Tipos y estados que existen según el contrato. Solo sirven para pintar los filtros cuando
 * `GET /v2/historial/filtros` no responde; con respuesta, mandan los del servidor.
 */
export const TIPOS_OPERACION: readonly TipoOperacionTesoreria[] = ['MERCADO', 'FERIA', 'CALAMIDAD', 'PROGRAMADO', 'OTRO'];
export const ESTADOS_TRANSACCION: readonly string[] = ['PENDIENTE', 'EJECUTADA', 'ANULADA'];
