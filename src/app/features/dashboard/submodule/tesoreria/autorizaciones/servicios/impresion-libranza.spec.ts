import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { DatosLibranza } from '../libranza/libranza-pdf';
import { microtareas } from '../pruebas/datos-de-prueba';
import { leerErrorApi } from '../utiles/errores';
import { ImpresionLibranza } from './impresion-libranza';

const URL = `${environment.apiUrl}/gestion_tesoreria/v2/autorizaciones/10000700/libranza`;
const FIRMAS = `${environment.apiUrl}/gestion_tesoreria/v2/autorizaciones/10000700/firmas`;
/** R4-T8 (r4-codigos): «Recibió: …» del registro de entrega vigente, que también se consulta al imprimir. */
const ENTREGA = `${environment.apiUrl}/gestion_tesoreria/v2/autorizaciones/10000700/entrega`;
/** PNG de 2×1 px transparente: basta para que jsPDF lo estampe. */
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR42mNkYPhfz8DAwMAAAA0AAf8Y9HwAAAAASUVORK5CYII=';

function pngDePrueba(): Blob {
  const bytes = Uint8Array.from(atob(PNG_BASE64), c => c.charCodeAt(0));
  return new Blob([bytes], { type: 'image/png' });
}

async function esperarPeticion(http: HttpTestingController, url: string) {
  for (let i = 0; i < 40; i++) {
    const hechas = http.match(url);
    if (hechas.length) return hechas[0];
    await new Promise(r => setTimeout(r, 5));
  }
  return http.expectOne(url);
}

const DATOS: DatosLibranza = {
  codigo: 'MER-261111-0007', fecha_solicitud: '2026-11-11T15:30:00Z', tipo_operacion: 'MERCADO', asunto: 'Crédito mercado',
  empresa: { clave: 'ALIANZA', razon_social: 'Tu Alianza SAS', nit: '900864596' },
  persona: { nombre: 'ANA PEREZ', numero_documento: '1099999001', fecha_ingreso: '2026-03-02', centro_costo: 'FINCA UNO' },
  monto: 150000, monto_letras: 'CIENTO CINCUENTA MIL PESOS', cuotas: 2, forma_pago: null, autorizado_por: 'Laura Gómez',
  sede: 'SOACHA', observacion: null,
};

describe('ImpresionLibranza', () => {
  let servicio: ImpresionLibranza;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    servicio = TestBed.inject(ImpresionLibranza);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('imprime con los datos del servidor (sirve para reimprimir)', async () => {
    const promesa = servicio.imprimir(10000700, { salida: 'ninguna', logo: null });
    http.expectOne(URL).flush(DATOS);
    // T10 (modo prueba): pregunta si hay firma en pantalla; sin firmas, la libranza sale como siempre.
    (await esperarPeticion(http, FIRMAS)).flush({ transaccion_id: 10000700, disponible: true, modo_prueba: true, firmas: [] });
    (await esperarPeticion(http, ENTREGA)).flush({ vigente: null });
    const r = await promesa;
    expect(r.textos.some(t => t.texto.includes('firmada en pantalla'))).toBeFalse();
    expect(r.conDatosDePantalla).toBeFalse();
    expect(r.nombreArchivo).toBe('Libranza_ANA_PEREZ_MER-261111-0007.pdf');
    expect(r.textos.some(t => t.texto.includes('TU ALIANZA SAS'))).toBeTrue();
  });

  it('T10: con firma en pantalla guardada, la libranza la estampa y lo dice', async () => {
    const promesa = servicio.imprimir(10000700, { salida: 'ninguna', logo: null });
    http.expectOne(URL).flush({ ...DATOS, id: 10000700 });
    (await esperarPeticion(http, FIRMAS)).flush({
      transaccion_id: 10000700, disponible: true, modo_prueba: true,
      firmas: [{ id: 5, clase: 'TRAZO', momento: 'AUTORIZAR', tipo: 'image/png', tamano: 70, guardada_por: 'x', guardada_en: '2026-11-24T15:10:00Z' }],
    });
    (await esperarPeticion(http, `${FIRMAS}/5/archivo`)).flush(pngDePrueba());
    (await esperarPeticion(http, ENTREGA)).flush({ vigente: null });
    const r = await promesa;
    expect(r.textos.some(t => t.texto.includes('firmada en pantalla'))).toBeTrue();
    // La fecha de firma (día de Bogotá) queda escrita.
    expect(r.textos.some(t => t.texto === '24')).toBeTrue();
  });

  it('T10: si la consulta de firmas falla, imprime igual sin firma', async () => {
    const promesa = servicio.imprimir(10000700, { salida: 'ninguna', logo: null });
    http.expectOne(URL).flush(DATOS);
    (await esperarPeticion(http, FIRMAS)).flush({ ok: false }, { status: 500, statusText: 'Error' });
    (await esperarPeticion(http, ENTREGA)).flush({ vigente: null });
    const r = await promesa;
    expect(r.mitades).toBe(2);
    expect(r.textos.some(t => t.texto.includes('firmada en pantalla'))).toBeFalse();
  });

  it('si el servidor no responde usa los datos de pantalla, y lo dice', async () => {
    const promesa = servicio.imprimir(10000700, { salida: 'ninguna', logo: null }, { ...DATOS, monto_letras: null });
    http.expectOne(URL).error(new ProgressEvent('error'), { status: 0 });
    const r = await promesa;
    expect(r.conDatosDePantalla).toBeTrue();
    expect(r.mitades).toBe(2);
  });

  it('429 por muchas consultas: con datos de pantalla imprime con esos; sin ellos, dice cuántos minutos esperar', async () => {
    const promesa = servicio.imprimir(10000700, { salida: 'ninguna', logo: null }, DATOS);
    http.expectOne(URL).flush({ ok: false, codigo: 'DEMASIADAS_CONSULTAS', error: 'x', reintentar_en_minutos: 7 },
      { status: 429, statusText: 'Too Many Requests' });
    const r = await promesa;
    expect(r.conDatosDePantalla).toBeTrue();

    let fallo: unknown = null;
    const sinRespaldo = servicio.imprimir(10000700, { salida: 'ninguna', logo: null }).catch(e => { fallo = e; });
    http.expectOne(URL).flush({ ok: false, codigo: 'DEMASIADAS_CONSULTAS', error: 'x', reintentar_en_minutos: 7 },
      { status: 429, statusText: 'Too Many Requests' });
    await sinRespaldo;
    expect(leerErrorApi(fallo).mensaje).toBe('Hiciste muchas consultas seguidas. Intenta de nuevo en 7 minutos.');
  });

  it('una autorización anulada no se imprime, y el error trae el texto para la persona', async () => {
    let fallo: unknown = null;
    const promesa = servicio.imprimir(10000700, { salida: 'ninguna', logo: null }).catch(e => { fallo = e; });
    http.expectOne(URL).flush({ ...DATOS, id: 10000700, estado: 'ANULADA' });
    await promesa;
    const leido = leerErrorApi(fallo);
    expect(leido.codigo).toBe('ANULADA');
    expect(leido.mensaje).toContain('está anulada');
  });

  it('sin datos de respaldo, el fallo del servidor se propaga', async () => {
    let fallo: unknown = null;
    const promesa = servicio.imprimir(10000700, { salida: 'ninguna', logo: null }).catch(e => { fallo = e; });
    http.expectOne(URL).flush({ ok: false, codigo: 'AUTORIZACION_NO_EXISTE', error: 'No existe.' }, { status: 404, statusText: 'Not Found' });
    await promesa;
    await microtareas(2);
    expect(fallo).not.toBeNull();
  });

  it('si el servidor RESPONDE que no (403, 404), no imprime con los datos de pantalla', async () => {
    for (const estado of [403, 404]) {
      let fallo: unknown = null;
      const promesa = servicio.imprimir(10000700, { salida: 'ninguna', logo: null }, DATOS).catch(e => { fallo = e; });
      http.expectOne(URL).flush({ ok: false, codigo: 'X', error: 'No.' }, { status: estado, statusText: 'No' });
      await promesa;
      expect(leerErrorApi(fallo).estado).withContext(String(estado)).toBe(estado);
    }
  });

  it('con datos de pantalla incompletos no imprime y dice qué falta', async () => {
    let fallo: unknown = null;
    const incompletos = { ...DATOS, monto: 0, empresa: { clave: '', razon_social: '', nit: '' } };
    const promesa = servicio.imprimir(10000700, { salida: 'ninguna', logo: null }, incompletos).catch(e => { fallo = e; });
    http.expectOne(URL).error(new ProgressEvent('error'), { status: 0 });
    await promesa;
    const leido = leerErrorApi(fallo);
    expect(leido.codigo).toBe('LIBRANZA_INCOMPLETA');
    expect(leido.mensaje).toContain('falta el valor, la empresa');
  });
});
