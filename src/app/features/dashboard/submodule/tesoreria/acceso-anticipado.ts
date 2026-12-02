/**
 * Interruptor de las pantallas NUEVAS de tesorería y comercializadora (`/dashboard/tesoreria/**`,
 * `/dashboard/comercializadora/**`).
 *
 * Por qué existe: el front se despliega a producción en cualquier momento con lo que haya en disco,
 * también por sesiones ajenas a este trabajo. Mientras un lote no esté probado y su backend
 * desplegado, sus pantallas no deben quedar alcanzables por URL para todo el mundo. Con el
 * interruptor apagado el enrutador ni siquiera las reconoce (`canMatch` falso: la URL cae donde
 * caía antes de que existieran).
 *
 * Quien las necesita abrir antes de la publicación (pruebas, la funcional, la demo) lo activa en SU
 * navegador desde la consola: `localStorage.setItem('tuapo.tesoreria.nueva', '1')` y recarga
 * (`removeItem` para volver). No concede ningún permiso: el backend sigue exigiendo el rol.
 *
 * Al publicar (menú nuevo desplegado y lotes en verde) se pone `TESORERIA_NUEVA_PUBLICADA = true`.
 */
export const TESORERIA_NUEVA_PUBLICADA = true; // PUBLICADA 13-nov-2026 (OK del usuario; menú V163_30 v4). Volver a false = reversa del front.

export const CLAVE_ACCESO_ANTICIPADO = 'tuapo.tesoreria.nueva';

/** `true` si este navegador puede abrir las pantallas nuevas de tesorería. */
export function tesoreriaNuevaVisible(): boolean {
  if (TESORERIA_NUEVA_PUBLICADA) return true;
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(CLAVE_ACCESO_ANTICIPADO) === '1';
  } catch {
    return false; // almacenamiento bloqueado o render en servidor: como si estuviera apagado
  }
}
