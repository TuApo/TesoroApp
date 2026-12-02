import { HttpErrorResponse } from '@angular/common/http';

import {
  MENSAJE_ESCRITURA_SIN_RESPUESTA, MENSAJE_SERVICIO_CAIDO, MENSAJE_SIN_CONEXION, MENSAJE_SIN_PERMISO, RespuestaInesperada,
  esResultadoIncierto, leerErrorApi, leerErrorApiDeDescarga, leerErrorDeEscritura,
} from './errores';

describe('utiles/errores (API v2 de tesorería)', () => {

  it('lee el sobre de error del contrato: código estable, mensaje del servidor y datos', () => {
    const e = new HttpErrorResponse({
      status: 409,
      error: {
        ok: false, codigo: 'RECHAZADA_POR_REGLAS', error: 'El valor supera el cupo disponible.',
        cupo_disponible: 50000, reglas_incumplidas: [{ codigo: 'TOPE', nombre: 'Tope', mensaje: 'Supera el tope' }],
      },
    });
    const leido = leerErrorApi(e);
    expect(leido.estado).toBe(409);
    expect(leido.codigo).toBe('RECHAZADA_POR_REGLAS');
    expect(leido.mensaje).toBe('El valor supera el cupo disponible.');
    expect(leido.datos['cupo_disponible']).toBe(50000);
    expect(leido.datos['reglas_incumplidas'].length).toBe(1);
    expect(leido.sinConexion).toBeFalse();
  });

  it('429 DEMASIADAS_CONSULTAS: dice cuántos minutos esperar (y no es un resultado incierto)', () => {
    const e = new HttpErrorResponse({
      status: 429, error: { ok: false, codigo: 'DEMASIADAS_CONSULTAS', error: 'Límite.', reintentar_en_minutos: 12 },
    });
    const leido = leerErrorApi(e);
    expect(leido.codigo).toBe('DEMASIADAS_CONSULTAS');
    expect(leido.mensaje).toBe('Hiciste muchas consultas seguidas. Intenta de nuevo en 12 minutos.');
    expect(esResultadoIncierto(leido)).toBeFalse();
    expect(leerErrorApi(new HttpErrorResponse({ status: 429, error: { codigo: 'DEMASIADAS_CONSULTAS', reintentar_en_minutos: 1 } })).mensaje)
      .toContain('en 1 minuto.');
    expect(leerErrorApi(new HttpErrorResponse({ status: 429, error: null })).mensaje).toContain('Espera un rato');
  });

  it('sin respuesta del servidor dice que no hay conexión (no hay «guardado» falso)', () => {
    const leido = leerErrorApi(new HttpErrorResponse({ status: 0, error: new ProgressEvent('error') }));
    expect(leido.sinConexion).toBeTrue();
    expect(leido.mensaje).toBe(MENSAJE_SIN_CONEXION);
    expect(leido.codigo).toBeNull();
  });

  it('un 403 sin sobre explica que falta el permiso', () => {
    const leido = leerErrorApi(new HttpErrorResponse({ status: 403, error: { message: 'Forbidden' } }));
    expect(leido.sinPermiso).toBeTrue();
    expect(leido.mensaje).toBe(MENSAJE_SIN_PERMISO);
  });

  it('502/503/504 del gateway se explican como servicio que no responde', () => {
    expect(leerErrorApi(new HttpErrorResponse({ status: 503, error: 'Service Unavailable' })).mensaje)
      .toBe(MENSAJE_SERVICIO_CAIDO);
  });

  it('sin mensaje del servidor usa el texto por defecto de la pantalla', () => {
    expect(leerErrorApi(new HttpErrorResponse({ status: 500, error: null }), 'No se pudo autorizar.').mensaje)
      .toBe('No se pudo autorizar.');
  });

  it('un Error del interceptor offline cuenta como sin conexión', () => {
    expect(leerErrorApi(new Error('Sin conexion. No DB.')).sinConexion).toBeTrue();
  });

  it('una escritura sin respuesta pide comprobar antes de repetir (pudo haber quedado hecha)', () => {
    expect(leerErrorDeEscritura(new HttpErrorResponse({ status: 0 })).mensaje).toBe(MENSAJE_ESCRITURA_SIN_RESPUESTA);
    expect(leerErrorDeEscritura(new HttpErrorResponse({ status: 504 })).mensaje).toBe(MENSAJE_ESCRITURA_SIN_RESPUESTA);
    // Con sobre del contrato manda el mensaje del servidor.
    const conSobre = new HttpErrorResponse({ status: 409, error: { ok: false, codigo: 'YA_EJECUTADA', error: 'Ya se ejecutó.' } });
    expect(leerErrorDeEscritura(conSobre).mensaje).toBe('Ya se ejecutó.');
  });

  it('en una descarga lee el sobre aunque el cuerpo del error llegue como blob', async () => {
    const cuerpo = new Blob([JSON.stringify({ ok: false, codigo: 'DEMASIADAS_FILAS', error: 'Acota las fechas.' })],
      { type: 'application/json' });
    const leido = await leerErrorApiDeDescarga(new HttpErrorResponse({ status: 400, error: cuerpo }));
    expect(leido.codigo).toBe('DEMASIADAS_FILAS');
    expect(leido.mensaje).toBe('Acota las fechas.');
  });

  it('resultado incierto: sin respuesta, cualquier 5xx sin código, 2xx con cuerpo inesperado y errores no HTTP', () => {
    const incierto = (e: unknown) => esResultadoIncierto(leerErrorDeEscritura(e));
    expect(incierto(new HttpErrorResponse({ status: 0 }))).toBeTrue();
    expect(incierto(new HttpErrorResponse({ status: 500, error: 'Internal Server Error' }))).toBeTrue();
    expect(incierto(new HttpErrorResponse({ status: 502 }))).toBeTrue();
    expect(incierto(new HttpErrorResponse({ status: 504 }))).toBeTrue();
    expect(incierto(new RespuestaInesperada())).toBeTrue();
    expect(incierto(new Error('algo se rompió en el navegador'))).toBeTrue();
    expect(leerErrorDeEscritura(new HttpErrorResponse({ status: 500 })).mensaje).toBe(MENSAJE_ESCRITURA_SIN_RESPUESTA);
    // Un rechazo con código del contrato NO es incierto, aunque sea 5xx; tampoco un 4xx.
    expect(incierto(new HttpErrorResponse({ status: 500, error: { ok: false, codigo: 'X', error: 'No.' } }))).toBeFalse();
    expect(incierto(new HttpErrorResponse({ status: 409, error: { ok: false, codigo: 'YA_EJECUTADA', error: 'Ya.' } }))).toBeFalse();
    expect(incierto(new HttpErrorResponse({ status: 403 }))).toBeFalse();
    expect(esResultadoIncierto(null)).toBeFalse();
  });
});
