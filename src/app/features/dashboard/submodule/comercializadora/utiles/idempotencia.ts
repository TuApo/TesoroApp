/**
 * Clave de idempotencia de un formulario (`clave_idempotencia` de la API v2): la misma de
 * autorizaciones, importada de allí.
 *
 * Cómo la usan las pantallas de comercializadora: la clave se pide UNA vez, al primer envío, y
 * viaja dentro de la petición que queda congelada; un reintento reenvía exactamente esa petición.
 * Solo se olvida cuando el servidor confirmó el resultado (o cuando se comprobó que ya había
 * quedado): cerrar o volver a abrir el formulario NO la olvida.
 */
export { ClaveDeEnvio, nuevoUuid } from '../../tesoreria/autorizaciones/utiles/idempotencia';
