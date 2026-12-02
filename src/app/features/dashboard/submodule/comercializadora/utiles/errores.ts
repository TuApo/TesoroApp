/**
 * Lectura uniforme de los errores de la API v2 (comercializadora incluida).
 *
 * Es la MISMA de autorizaciones (`tesoreria/autorizaciones/utiles/errores.ts`) y se importa de allí,
 * no se copia: así una escritura sin respuesta clara (sin red, cualquier 5xx —también un 500 a secas—,
 * o un 2xx cuyo cuerpo no dice `ok: true`) se trata igual en todo tesorería: NO es un rechazo, es un
 * resultado incierto (`esResultadoIncierto`) y la pantalla lo dice como «No se sabe si quedó».
 */
export type { ErrorApi } from '../../tesoreria/autorizaciones/utiles/errores';
export {
  ErrorVisible, MENSAJE_ESCRITURA_SIN_RESPUESTA, MENSAJE_SERVICIO_CAIDO, MENSAJE_SIN_CONEXION, MENSAJE_SIN_PERMISO,
  RespuestaInesperada, esResultadoIncierto, leerErrorApi, leerErrorApiDeDescarga, leerErrorDeEscritura,
} from '../../tesoreria/autorizaciones/utiles/errores';
