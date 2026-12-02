import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { imagenDeEjemplo } from '../pruebas/datos-de-prueba';
import { ImagenesCombos, servidorSinImagenes } from './imagenes-combos';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/feria`;
const URL_IMAGENES = `${BASE}/combos/imagenes`;
const URL_IMAGEN = (id: number) => `${BASE}/combos/${id}/imagen`;

describe('ImagenesCombos (las imágenes de los combos, descargadas con el token y guardadas en memoria)', () => {
  let imagenes: ImagenesCombos;
  let http: HttpTestingController;

  const descarga = (id: number): TestRequest => http.expectOne(r => r.url === URL_IMAGEN(id) && r.method === 'GET');
  const blob = (texto: string) => new Blob([texto], { type: 'image/jpeg' });

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    imagenes = TestBed.inject(ImagenesCombos);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('pide qué combos tienen imagen, descarga cada una UNA vez (con ?v=versión) y la da como URL local', () => {
    expect(imagenes.url(3)).toBeNull();
    expect(imagenes.disponible()).toBeNull();

    imagenes.refrescar();
    http.expectOne(URL_IMAGENES).flush([imagenDeEjemplo({ combo_id: 3, version: 1 }), imagenDeEjemplo({ combo_id: 5, version: 4 })]);
    expect(imagenes.disponible()).toBeTrue();
    expect(imagenes.tiene(3)).toBeTrue();
    expect(imagenes.tiene(4)).toBeFalse();
    expect(imagenes.url(3)).toBeNull();                                  // aún no bajó

    const tres = descarga(3);
    expect(tres.request.params.get('v')).toBe('1');
    expect(tres.request.responseType).toBe('blob');
    const cinco = descarga(5);
    expect(cinco.request.params.get('v')).toBe('4');
    tres.flush(blob('tres'));
    cinco.flush(blob('cinco'));
    expect(imagenes.url(3)).toMatch(/^blob:/);
    expect(imagenes.url(5)).toMatch(/^blob:/);
    expect(imagenes.url(4)).toBeNull();

    // Otra vez la misma versión: no se descarga de nuevo y la URL es la misma.
    const antes = imagenes.url(3);
    imagenes.refrescar();
    http.expectOne(URL_IMAGENES).flush([imagenDeEjemplo({ combo_id: 3, version: 1 }), imagenDeEjemplo({ combo_id: 5, version: 4 })]);
    http.expectNone(r => r.url.endsWith('/imagen'));
    expect(imagenes.url(3)).toBe(antes);
  });

  it('mientras una imagen baja, otro refresco no la pide otra vez; y una lista vieja no pisa la más reciente', () => {
    imagenes.refrescar();
    http.expectOne(URL_IMAGENES).flush([imagenDeEjemplo({ combo_id: 3, version: 1 })]);
    imagenes.refrescar();                                                // la imagen sigue bajando
    http.expectOne(URL_IMAGENES).flush([imagenDeEjemplo({ combo_id: 3, version: 1 })]);
    descarga(3).flush(blob('tres'));                                     // una sola petición
    expect(imagenes.url(3)).toMatch(/^blob:/);

    imagenes.refrescar();
    imagenes.refrescar();
    const [vieja, nueva] = http.match(URL_IMAGENES);
    nueva.flush([imagenDeEjemplo({ combo_id: 3, version: 1 })]);
    vieja.flush([]);                                                     // llegó tarde: no borra la imagen
    expect(imagenes.url(3)).toMatch(/^blob:/);
  });

  it('cambia la versión: descarga la nueva y suelta la URL vieja; si ya no tiene imagen, la quita', () => {
    const soltadas = spyOn(URL, 'revokeObjectURL').and.callThrough();
    imagenes.refrescar();
    http.expectOne(URL_IMAGENES).flush([imagenDeEjemplo({ combo_id: 3, version: 1 })]);
    descarga(3).flush(blob('v1'));
    const v1 = imagenes.url(3)!;

    imagenes.refrescar();
    http.expectOne(URL_IMAGENES).flush([imagenDeEjemplo({ combo_id: 3, version: 2 })]);
    expect(imagenes.url(3)).toBeNull();                                  // la vieja ya no es la que es
    expect(soltadas).toHaveBeenCalledWith(v1);
    const nueva = descarga(3);
    expect(nueva.request.params.get('v')).toBe('2');
    nueva.flush(blob('v2'));
    const v2 = imagenes.url(3)!;
    expect(v2).toMatch(/^blob:/);
    expect(v2).not.toBe(v1);

    imagenes.refrescar();
    http.expectOne(URL_IMAGENES).flush([]);
    expect(imagenes.url(3)).toBeNull();
    expect(imagenes.tiene(3)).toBeFalse();
    expect(soltadas).toHaveBeenCalledWith(v2);
  });

  for (const estado of [404, 405, 409]) {
    it(`servidor sin el lote (${estado} en la lista): sin imágenes, sin error, y se sabe que no hay dónde subirlas`, () => {
      imagenes.refrescar();
      http.expectOne(URL_IMAGENES).flush(
        estado === 409 ? { ok: false, codigo: 'MIGRACION_PENDIENTE', error: 'La tabla de imágenes de combos todavía no existe.' } : {},
        { status: estado, statusText: 'x' });
      expect(imagenes.disponible()).toBeFalse();
      expect(imagenes.url(3)).toBeNull();
    });
  }

  it('si la lista falla por la red, se queda lo que ya se veía', () => {
    imagenes.refrescar();
    http.expectOne(URL_IMAGENES).flush([imagenDeEjemplo({ combo_id: 3, version: 1 })]);
    descarga(3).flush(blob('tres'));
    const url = imagenes.url(3);

    imagenes.refrescar();
    http.expectOne(URL_IMAGENES).error(new ProgressEvent('error'), { status: 0 });
    expect(imagenes.url(3)).toBe(url);
    expect(imagenes.disponible()).toBeTrue();
  });

  it('una imagen que no baja no rompe nada: ese combo se ve sin imagen, los demás sí, y se reintenta al refrescar', () => {
    imagenes.refrescar();
    http.expectOne(URL_IMAGENES).flush([imagenDeEjemplo({ combo_id: 3, version: 1 }), imagenDeEjemplo({ combo_id: 4, version: 1 })]);
    descarga(3).flush(new Blob([JSON.stringify({ ok: false, codigo: 'IMAGEN_NO_EXISTE' })]), { status: 404, statusText: 'Not Found' });
    descarga(4).flush(blob('cuatro'));
    expect(imagenes.url(3)).toBeNull();
    expect(imagenes.url(4)).toMatch(/^blob:/);

    imagenes.refrescar();
    http.expectOne(URL_IMAGENES).flush([imagenDeEjemplo({ combo_id: 3, version: 1 }), imagenDeEjemplo({ combo_id: 4, version: 1 })]);
    descarga(3).flush(blob('tres'));                                     // la 4 ya estaba: no se pide
    expect(imagenes.url(3)).toMatch(/^blob:/);
  });

  it('recordar: la imagen recién subida se ve ya, sin descargarla; y una lista vieja que llega después no la pisa', () => {
    imagenes.refrescar();                                                // pedida ANTES de subir
    const vieja = http.expectOne(URL_IMAGENES);

    imagenes.recordar(12, 1, blob('recien-subida'));
    expect(imagenes.url(12)).toMatch(/^blob:/);
    vieja.flush([]);                                                     // no sabía de la nueva: se ignora
    expect(imagenes.url(12)).toMatch(/^blob:/);

    imagenes.refrescar();
    http.expectOne(URL_IMAGENES).flush([imagenDeEjemplo({ combo_id: 12, version: 1 })]);
    http.expectNone(r => r.url === URL_IMAGEN(12));
    expect(imagenes.url(12)).toMatch(/^blob:/);

    // Sin versión válida no hace nada (la traerá el próximo refrescar).
    imagenes.recordar(13, null, blob('x'));
    expect(imagenes.url(13)).toBeNull();
  });

  it('filas sin versión o sin combo en la lista se ignoran (Number(null) sería 0: no es una versión)', () => {
    imagenes.refrescar();
    http.expectOne(URL_IMAGENES).flush([
      { combo_id: 14, version: null }, { combo_id: null, version: 2 }, imagenDeEjemplo({ combo_id: 3, version: 1 }),
    ]);
    expect(imagenes.tiene(14)).toBeFalse();
    expect(imagenes.tiene(0)).toBeFalse();
    descarga(3).flush(blob('tres'));
    expect(imagenes.url(3)).toMatch(/^blob:/);
  });

  it('olvidar: el combo queda sin imagen al instante', () => {
    imagenes.recordar(12, 3, blob('x'));
    expect(imagenes.tiene(12)).toBeTrue();
    imagenes.olvidar(12);
    expect(imagenes.tiene(12)).toBeFalse();
    expect(imagenes.url(12)).toBeNull();
  });

  it('servidorSinImagenes: solo 404, 405, 409 y 501 cuentan como «el servidor no tiene imágenes»', () => {
    const error = (status: number) => new HttpErrorResponse({ status });
    expect([404, 405, 409, 501].map(s => servidorSinImagenes(error(s)))).toEqual([true, true, true, true]);
    expect([0, 400, 403, 500, 503].map(s => servidorSinImagenes(error(s)))).toEqual([false, false, false, false, false]);
    expect(servidorSinImagenes(new Error('x'))).toBeFalse();
  });
});
