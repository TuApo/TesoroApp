import { HttpErrorResponse } from '@angular/common/http';

import { leerErrorApi } from '../../autorizaciones/utiles/errores';
import { MENSAJE_FALLO_SERVIDOR, MENSAJE_NO_DISPONIBLE, MENSAJE_SIN_RED, textoDeError } from './errores-de-consulta';

const fallo = (status: number, error: unknown) => leerErrorApi(new HttpErrorResponse({ status, error }), 'Por defecto.');

describe('textoDeError (errores en pantallas de consulta de tesorería)', () => {
  it('sin conexión no habla de registrar nada', () => {
    expect(textoDeError(fallo(0, new ProgressEvent('error')))).toBe(MENSAJE_SIN_RED);
    expect(textoDeError(leerErrorApi(new Error('Sin conexion. No DB.'), 'Por defecto.'))).toBe(MENSAJE_SIN_RED);
  });

  it('con el sobre del contrato muestra el mensaje del servidor tal cual', () => {
    const e = fallo(400, { ok: false, codigo: 'RANGO_INVALIDO', error: 'La fecha «desde» no puede ser posterior a «hasta».' });
    expect(textoDeError(e)).toBe('La fecha «desde» no puede ser posterior a «hasta».');
    const noExiste = fallo(404, { ok: false, codigo: 'AUTORIZACION_NO_EXISTE', error: 'No se encontró la autorización.' });
    expect(textoDeError(noExiste)).toBe('No se encontró la autorización.');
  });

  it('un 404 o un 500 del servidor web no se muestran en inglés', () => {
    expect(textoDeError(fallo(404, { timestamp: 'x', status: 404, error: 'Not Found', path: '/gestion_tesoreria/v2/historial' })))
      .toBe(MENSAJE_NO_DISPONIBLE);
    expect(textoDeError(fallo(500, { status: 500, error: 'Internal Server Error' }))).toBe(MENSAJE_FALLO_SERVIDOR);
  });

  it('sin permiso y servicio caído conservan el texto común', () => {
    expect(textoDeError(fallo(403, {}))).toContain('no tiene permiso');
    expect(textoDeError(fallo(503, 'upstream'))).toContain('no está respondiendo');
    expect(textoDeError(null)).toBe('');
  });
});
