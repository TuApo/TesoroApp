import { HttpErrorResponse } from '@angular/common/http';

import * as erroresA1 from '../../tesoreria/autorizaciones/utiles/errores';
import * as formatoA1 from '../../tesoreria/autorizaciones/utiles/formato';
import * as idempotenciaA1 from '../../tesoreria/autorizaciones/utiles/idempotencia';
import { correoDeEjemplo } from '../pruebas/datos-de-prueba';
import {
  MENSAJE_ESCRITURA_SIN_RESPUESTA, MENSAJE_SERVICIO_CAIDO, MENSAJE_SIN_CONEXION, MENSAJE_SIN_PERMISO,
  RespuestaInesperada, esResultadoIncierto, leerErrorApi, leerErrorApiDeDescarga, leerErrorDeEscritura,
} from './errores';
import { correoSinEnviar, estadoDeCorreo, estadoDeEnvio } from './etiquetas';
import {
  aNumero, cantidadAlEntrar, cantidadAlSalir, claveSede, conMiles, fechaCorta, fechaHora, leerCantidad, montoAlEntrar,
  montoAlSalir, pesos, tieneCentavos, unidades,
} from './formato';
import { ClaveDeEnvio, nuevoUuid } from './idempotencia';

describe('utilidades de comercializadora', () => {

  describe('formato', () => {
    it('dinero y cantidades con puntos de miles, iguales en cualquier navegador', () => {
      expect(conMiles(11980000)).toBe('11.980.000');
      expect(conMiles('230000')).toBe('230.000');
      expect(conMiles(-1500)).toBe('-1.500');
      expect(conMiles(null)).toBe('');
      expect(pesos(230000)).toBe('$ 230.000');
      expect(pesos(null)).toBe('—');
      expect(unidades(1200)).toBe('1.200');
      expect(unidades(undefined)).toBe('—');
    });

    it('la regla de montos es LA de autorizaciones (importada, no copiada)', () => {
      expect(aNumero).toBe(formatoA1.aNumero);
      expect(tieneCentavos).toBe(formatoA1.tieneCentavos);
      expect(montoAlSalir).toBe(formatoA1.montoAlSalir);
      expect(montoAlEntrar).toBe(formatoA1.montoAlEntrar);
      expect(conMiles).toBe(formatoA1.conMiles);
      expect(pesos).toBe(formatoA1.pesos);
      expect(leerErrorDeEscritura).toBe(erroresA1.leerErrorDeEscritura);
      expect(esResultadoIncierto).toBe(erroresA1.esResultadoIncierto);
      expect(ClaveDeEnvio).toBe(idempotenciaA1.ClaveDeEnvio);
    });

    it('DEFECTO ×100: «4.800,00» es 4.800 (centavos ignorados), no 480.000; los miles con punto se leen bien', () => {
      expect(aNumero('4.800,00')).toBe(4800);
      expect(tieneCentavos('4.800,00')).toBeTrue();
      expect(montoAlSalir('4.800,00')).toBe('4.800');
      expect(aNumero('1.250.000')).toBe(1250000);
      expect(tieneCentavos('1.250.000')).toBeFalse();
      expect(aNumero('100000.50')).toBe(100000);
      expect(aNumero('$ 48 000')).toBe(48000);
      expect(aNumero('abc')).toBeNull();
      expect(montoAlEntrar('1.250.000')).toBe('1250000');
    });

    it('cantidades: enteras; decimales, letras y signos son un error (nunca se quitan caracteres)', () => {
      expect(leerCantidad('50')).toEqual({ valor: 50, error: null });
      expect(leerCantidad(' 1.500 ')).toEqual({ valor: 1500, error: null });
      expect(leerCantidad('')).toEqual({ valor: null, error: null });
      expect(leerCantidad('4,5').error).toBe('Sin decimales: las unidades van enteras.');
      expect(leerCantidad('1.5').error).toBe('Sin decimales: las unidades van enteras.');
      expect(leerCantidad('-3').error).toBe('Solo números: sin letras ni signos.');
      expect(leerCantidad('1a0').error).toBe('Solo números: sin letras ni signos.');
      expect(cantidadAlSalir('1500')).toBe('1.500');
      expect(cantidadAlSalir('4,5')).toBe('4,5');
      expect(cantidadAlEntrar('1.500')).toBe('1500');
      expect(cantidadAlEntrar('4,5')).toBe('4,5');
    });

    it('fechas: los días de calendario no pasan por Date; los instantes van en hora de Bogotá', () => {
      expect(fechaCorta('2026-11-12')).toBe('12/11/2026');
      // 03:30 UTC del 13 son las 22:30 del 12 en Bogotá.
      expect(fechaCorta('2026-11-13T03:30:00Z')).toBe('12/11/2026');
      expect(fechaHora('2026-11-13T03:30:00Z')).toMatch(/^12\/11\/2026 10:30/);
      expect(fechaHora('2026-11-12')).toBe('12/11/2026');
      expect(fechaCorta(null)).toBe('');
      expect(fechaHora('no es fecha')).toBe('no es fecha');
    });

    it('la sede se compara sin tildes, sin mayúsculas y con el guion bajo como espacio', () => {
      expect(claveSede('Zipaquirá')).toBe('ZIPAQUIRA');
      expect(claveSede('ZIPAQUIRÁ')).toBe(claveSede(' zipaquira '));
      expect(claveSede('FACA_PRIMERA')).toBe(claveSede('Faca  Primera'));
      expect(claveSede(null)).toBe('');
    });
  });

  describe('errores de la API', () => {
    it('lee el sobre { codigo, error, ...datos } del servidor', () => {
      const e = leerErrorApi(new HttpErrorResponse({
        status: 409, error: { ok: false, codigo: 'YA_RECIBIDO', error: 'El envío ya fue recibido.', acta_numero: 'ACT-261113-0001' },
      }));
      expect(e.estado).toBe(409);
      expect(e.codigo).toBe('YA_RECIBIDO');
      expect(e.mensaje).toBe('El envío ya fue recibido.');
      expect(e.datos['acta_numero']).toBe('ACT-261113-0001');
      expect(e.sinConexion).toBeFalse();
      expect(e.sinPermiso).toBeFalse();
    });

    it('sin red, sin permiso y servicio caído tienen su propio texto', () => {
      expect(leerErrorApi(new HttpErrorResponse({ status: 0 })).mensaje).toBe(MENSAJE_SIN_CONEXION);
      expect(leerErrorApi(new HttpErrorResponse({ status: 0 })).sinConexion).toBeTrue();
      const prohibido = leerErrorApi(new HttpErrorResponse({ status: 403, error: { message: 'Forbidden' } }));
      expect(prohibido.sinPermiso).toBeTrue();
      expect(prohibido.mensaje).toBe(MENSAJE_SIN_PERMISO);
      expect(leerErrorApi(new HttpErrorResponse({ status: 503 })).mensaje).toBe(MENSAJE_SERVICIO_CAIDO);
      expect(leerErrorApi(new Error('Sin conexión a internet')).sinConexion).toBeTrue();
      expect(leerErrorApi(new Error('otra cosa'), 'Por defecto').mensaje).toBe('Por defecto');
    });

    it('DEFECTO: una escritura sin respuesta clara (sin red, CUALQUIER 5xx, 2xx raro) es incierta, no un rechazo', () => {
      for (const status of [0, 500, 502, 503, 504]) {
        const e = leerErrorDeEscritura(new HttpErrorResponse({ status }));
        expect(esResultadoIncierto(e)).withContext(String(status)).toBeTrue();
        expect(e.mensaje).withContext(String(status)).toBe(MENSAJE_ESCRITURA_SIN_RESPUESTA);
      }
      expect(esResultadoIncierto(leerErrorDeEscritura(new RespuestaInesperada()))).toBeTrue();
      const validacion = leerErrorDeEscritura(new HttpErrorResponse({ status: 400, error: { codigo: 'CANTIDAD_INVALIDA', error: 'Mal' } }));
      expect(validacion.mensaje).toBe('Mal');
      expect(esResultadoIncierto(validacion)).toBeFalse();
      // Un 5xx que SÍ trae código del contrato es una respuesta clara.
      expect(esResultadoIncierto(leerErrorDeEscritura(new HttpErrorResponse({
        status: 503, error: { codigo: 'MIGRACION_PENDIENTE', error: 'No habilitado' },
      })))).toBeFalse();
    });

    it('el error de una descarga llega como blob y se lee igual', async () => {
      const cuerpo = new Blob([JSON.stringify({ ok: false, codigo: 'OFICINA_NO_EXISTE', error: 'No se encontró la oficina.' })]);
      const e = await leerErrorApiDeDescarga(new HttpErrorResponse({ status: 404, error: cuerpo }));
      expect(e.codigo).toBe('OFICINA_NO_EXISTE');
      expect(e.mensaje).toBe('No se encontró la oficina.');
    });
  });

  describe('etiquetas', () => {
    it('cada estado de envío y de correo tiene su texto y su color', () => {
      expect(estadoDeEnvio('ENVIADO').texto).toBe('En camino');
      expect(estadoDeEnvio('RECIBIDO_CON_NOVEDAD').clase).toBe('ambar');
      expect(estadoDeEnvio('RARO').texto).toBe('RARO');
      expect(estadoDeCorreo(correoDeEjemplo()).texto).toBe('Correo enviado');
      expect(estadoDeCorreo(correoDeEjemplo({ estado: 'FALLIDO', enviado: false })).clase).toBe('rojo');
      expect(estadoDeCorreo(correoDeEjemplo({ estado: 'SIN_DESTINATARIO', enviado: false })).texto).toBe('Sin correo de destino');
      expect(estadoDeCorreo(null).texto).toBe('—');
      expect(correoSinEnviar(correoDeEjemplo())).toBeFalse();
      expect(correoSinEnviar(correoDeEjemplo({ estado: 'FALLIDO', enviado: false }))).toBeTrue();
      expect(correoSinEnviar(null)).toBeFalse();
    });
  });

  describe('clave de idempotencia', () => {
    it('es la misma mientras no cambien los datos y otra cuando cambian o se olvida', () => {
      // (La de autorizaciones, importada.)
      const clave = new ClaveDeEnvio();
      const a = clave.para({ oficina: 1, items: [{ nombre: 'Mercado', cantidad: 50 }] });
      expect(clave.para({ oficina: 1, items: [{ nombre: 'Mercado', cantidad: 50 }] })).toBe(a);
      const b = clave.para({ oficina: 1, items: [{ nombre: 'Mercado', cantidad: 51 }] });
      expect(b).not.toBe(a);
      clave.olvidar();
      expect(clave.para({ oficina: 1, items: [{ nombre: 'Mercado', cantidad: 51 }] })).not.toBe(b);
      expect(nuevoUuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    });
  });
});
