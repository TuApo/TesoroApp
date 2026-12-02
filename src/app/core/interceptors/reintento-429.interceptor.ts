import { HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { retry, timer } from 'rxjs';

/**
 * Marca una petición para que NO se reintente ante un 429 (la precarga de catálogos lleva su
 * propio freno y reintentar ahí solo añadiría más carga sobre el cupo agotado).
 */
export const SIN_REINTENTO_429 = new HttpContextToken<boolean>(() => false);

/** Reintentos tras el primer 429. Con la cuota del gateway (50/s, ráfaga 100) bastan dos. */
const MAX_REINTENTOS = 2;
/** Espera base por intento; se suma un azar para que varias peticiones no vuelvan juntas. */
const ESPERA_BASE_MS = 900;
const AZAR_MS = 600;
/** Tope a lo que diga Retry-After: más de esto la pantalla parece colgada. */
const ESPERA_MAX_MS = 5000;

const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * El gateway limita las peticiones por usuario (RequestRateLimiter: 50/s, ráfaga 100) y todas
 * las pestañas de una sesión comparten el mismo cupo. Cuando una ráfaga lo agota, la siguiente
 * pantalla recibía 429 y la mostraba como vacía («0 registros», 2026-11-11).
 *
 * Aquí una LECTURA que recibe 429 se repite sola tras una espera corta (Retry-After si el
 * gateway lo manda, si no 0,9 s / 1,8 s + azar). Las escrituras no se tocan: repetir un POST
 * podría duplicar lo que sí alcanzó a hacer.
 */
export const reintento429Interceptor: HttpInterceptorFn = (req, next) => {
  if (!METODOS_SEGUROS.has(req.method) || req.context.get(SIN_REINTENTO_429)) {
    return next(req);
  }
  return next(req).pipe(
    retry({
      count: MAX_REINTENTOS,
      delay: (error: unknown, intento: number) => {
        if (!(error instanceof HttpErrorResponse) || error.status !== 429) throw error;
        return timer(esperaPara(error, intento));
      },
    }),
  );
};

function esperaPara(error: HttpErrorResponse, intento: number): number {
  const azar = Math.floor(Math.random() * AZAR_MS);
  const cabecera = error.headers?.get('Retry-After');
  const segundos = cabecera != null ? Number(cabecera) : NaN;
  if (Number.isFinite(segundos) && segundos > 0) {
    return Math.min(segundos * 1000, ESPERA_MAX_MS) + azar;
  }
  return Math.min(ESPERA_BASE_MS * intento, ESPERA_MAX_MS) + azar;
}
