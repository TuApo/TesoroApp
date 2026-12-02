import type { ErrorApi } from '../../autorizaciones/utiles/errores';

/**
 * Texto de un error en las pantallas de CONSULTA (historial, informes).
 *
 * El lector común de errores de la API v2 está escrito pensando en las escrituras del mostrador
 * («No se registró nada…») y, cuando la respuesta no trae el sobre `{ok:false, codigo, error}`,
 * muestra lo que venga en el cuerpo: un «Not Found» o un «Internal Server Error» del servidor web.
 * En una pantalla que solo lee, eso confunde. Aquí:
 *  - sin conexión: un aviso propio, sin hablar de registrar nada;
 *  - 404 sin código: el servidor aún no tiene esa consulta (despliegue pendiente);
 *  - 500 sin código: fallo del servidor, en español;
 *  - con código del contrato: el mensaje del servidor, tal cual.
 */
export const MENSAJE_SIN_RED = 'No hay conexión con el servidor. Revisa la red e inténtalo de nuevo.';
export const MENSAJE_NO_DISPONIBLE =
  'El servidor todavía no ofrece esta consulta. Si sigue pasando, avisa a soporte.';
export const MENSAJE_FALLO_SERVIDOR =
  'El servidor tuvo un problema al responder. Inténtalo de nuevo en un momento.';

export function textoDeError(error: ErrorApi | null | undefined): string {
  if (!error) return '';
  if (error.sinConexion) return MENSAJE_SIN_RED;
  if (!error.codigo) {
    if (error.estado === 404) return MENSAJE_NO_DISPONIBLE;
    if (error.estado >= 500 && ![502, 503, 504].includes(error.estado)) return MENSAJE_FALLO_SERVIDOR;
  }
  return error.mensaje;
}
