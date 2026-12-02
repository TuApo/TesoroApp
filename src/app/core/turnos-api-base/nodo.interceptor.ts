import { HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';

import { TurnosApiBase } from './turnos-api-base.service';

/**
 * Esta petición no pasa por la cola offline. Sin esto, con el cable de internet caído un «Llamar»
 * dirigido al nodo se guardaría en SQLite con un 200 falso, y el turno nunca se llamaría (I2).
 */
export const SIN_COLA_OFFLINE = new HttpContextToken<boolean>(() => false);

/**
 * Solo Electron. Añade la identidad del equipo a lo que va al nodo y saca de la cola offline todo
 * lo de turnos en una oficina con nodo: es el nodo quien guarda esas operaciones.
 */
export const nodoInterceptor: HttpInterceptorFn = (req, next) => {
  const base = inject(TurnosApiBase);
  const alNodo = base.esUrlDelNodo(req.url);
  if (!alNodo && !base.esTurnosConNodo(req.url)) return next(req);
  const preparada = req.clone({
    context: req.context.set(SIN_COLA_OFFLINE, true),
    setHeaders: alNodo ? base.cabecerasNodo() : {},
  });
  return next(preparada).pipe(
    catchError((e: unknown) => {
      if (alNodo && e instanceof HttpErrorResponse && e.status === 503 && e.error?.codigo === 'SOLO_CON_INTERNET') {
        return throwError(() => new HttpErrorResponse({
          error: { ...e.error, message: e.error?.message || 'Esto solo se puede hacer con internet. Mientras tanto, la atención sigue funcionando.' },
          status: e.status, statusText: e.statusText, url: e.url ?? undefined, headers: e.headers,
        }));
      }
      // La sonda iba atrasada: el nodo ya cedió. La siguiente llamada irá a la nube y el asesor repite.
      if (alNodo && e instanceof HttpErrorResponse && e.status === 409 && e.error?.codigo === 'NODO_EN_NUBE') {
        base.aplicarModo('NUBE');
        return throwError(() => new HttpErrorResponse({
          error: { ...e.error, message: e.error?.message || 'Volvió internet. Repita la operación, por favor.' },
          status: e.status, statusText: e.statusText, url: e.url ?? undefined, headers: e.headers,
        }));
      }
      return throwError(() => e);
    }),
  );
};
