import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { comboDeEjemplo, condicionesDeEjemplo, imagenDeEjemplo, resumenDeEjemplo, ventaRealizada } from '../pruebas/datos-de-prueba';
import { FeriaApi } from './feria-api';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/feria`;

describe('FeriaApi (cliente de /gestion_tesoreria/v2/feria)', () => {
  let api: FeriaApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(FeriaApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('combos: todos por defecto; solo los activos cuando se piden para vender', () => {
    api.combos().subscribe();
    const todos = http.expectOne(r => r.url === `${BASE}/combos`);
    expect(todos.request.method).toBe('GET');
    expect(todos.request.params.has('activos')).toBeFalse();
    todos.flush([comboDeEjemplo()]);

    api.combos(true).subscribe();
    const activos = http.expectOne(r => r.url === `${BASE}/combos`);
    expect(activos.request.params.get('activos')).toBe('true');
    activos.flush([]);
  });

  it('crear, editar, activar/desactivar y ordenar combos van a sus rutas con el cuerpo en snake_case', () => {
    api.crearCombo({ nombre: 'Combo aseo', categoria: 'Aseo', precio: 35000, descripcion: null }).subscribe();
    const crear = http.expectOne(`${BASE}/combos`);
    expect(crear.request.method).toBe('POST');
    expect(crear.request.body).toEqual({ nombre: 'Combo aseo', categoria: 'Aseo', precio: 35000, descripcion: null });
    crear.flush(comboDeEjemplo());

    api.editarCombo(3, { precio: 38000 }).subscribe();
    const editar = http.expectOne(`${BASE}/combos/3`);
    expect(editar.request.method).toBe('PUT');
    expect(editar.request.body).toEqual({ precio: 38000 });
    editar.flush(comboDeEjemplo({ precio: 38000 }));

    api.estadoCombo(3, false).subscribe();
    const estado = http.expectOne(`${BASE}/combos/3/estado`);
    expect(estado.request.method).toBe('POST');
    expect(estado.request.body).toEqual({ activo: false });
    estado.flush(comboDeEjemplo({ activo: false }));

    api.ordenarCombos([5, 3, 4]).subscribe();
    const orden = http.expectOne(`${BASE}/combos/orden`);
    expect(orden.request.method).toBe('POST');
    expect(orden.request.body).toEqual({ ids: [5, 3, 4] });
    orden.flush([]);
  });

  it('condiciones: lo que el servidor permite hoy (cuotas del motor, cantidad máxima, si puede administrar)', () => {
    let recibido: unknown;
    api.condiciones().subscribe(c => (recibido = c));
    const req = http.expectOne(`${BASE}/condiciones`);
    expect(req.request.method).toBe('GET');
    req.flush(condicionesDeEjemplo());
    expect(recibido).toEqual(condicionesDeEjemplo());
  });

  it('vender: POST con la clave de idempotencia; devuelve tal cual lo que diga el servidor', () => {
    let venta: unknown;
    api.vender({ combo_id: 3, numero_documento: '1099999001', cantidad: 2, cuotas: null, feria: 'Feria Madrid', sede: 'SOACHA',
      clave_idempotencia: 'clave-de-prueba-1' }).subscribe(v => (venta = v));
    const req = http.expectOne(`${BASE}/ventas`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ combo_id: 3, numero_documento: '1099999001', cantidad: 2, cuotas: null, feria: 'Feria Madrid',
      sede: 'SOACHA', clave_idempotencia: 'clave-de-prueba-1' });
    req.flush(ventaRealizada({ reintento: true }));
    expect(venta).toEqual(ventaRealizada({ reintento: true }));
  });

  it('ventas y resumen: solo viajan los filtros con valor', () => {
    api.ventas().subscribe();
    const sinFiltros = http.expectOne(r => r.url === `${BASE}/ventas`);
    expect(sinFiltros.request.method).toBe('GET');
    expect(sinFiltros.request.params.keys().length).toBe(0);
    sinFiltros.flush({ items: [], total: 0, pagina: 0, por_pagina: 50 });

    api.ventas({ fecha: '2026-11-11', feria: 'Feria Madrid', q: ' lola ', estado: 'ACTIVA', pagina: 0, por_pagina: 20 }).subscribe();
    const conFiltros = http.expectOne(r => r.url === `${BASE}/ventas`);
    expect(conFiltros.request.params.get('fecha')).toBe('2026-11-11');
    expect(conFiltros.request.params.get('feria')).toBe('Feria Madrid');
    expect(conFiltros.request.params.get('q')).toBe('lola');
    expect(conFiltros.request.params.get('estado')).toBe('ACTIVA');
    expect(conFiltros.request.params.get('pagina')).toBe('0');
    expect(conFiltros.request.params.get('por_pagina')).toBe('20');
    conFiltros.flush({ items: [], total: 0, pagina: 0, por_pagina: 20 });

    api.resumen({ feria: '', ultimas: 10 }).subscribe();
    const resumen = http.expectOne(r => r.url === `${BASE}/resumen`);
    expect(resumen.request.params.has('feria')).toBeFalse();
    expect(resumen.request.params.has('fecha')).toBeFalse();
    expect(resumen.request.params.get('ultimas')).toBe('10');
    resumen.flush(resumenDeEjemplo());
  });

  it('anular: POST a la venta con el motivo; quién anula no viaja', () => {
    api.anular(41, 'Cédula equivocada').subscribe();
    const req = http.expectOne(`${BASE}/ventas/41/anular`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ motivo: 'Cédula equivocada' });
    req.flush({ ok: true, venta_id: 41, estado: 'ANULADA' });
  });

  it('imágenes: la lista sin contenido, la imagen como blob con su versión, subir en multipart «imagen» y quitar con {}', () => {
    let lista: unknown;
    api.imagenes().subscribe(l => (lista = l));
    const listar = http.expectOne(`${BASE}/combos/imagenes`);
    expect(listar.request.method).toBe('GET');
    listar.flush([imagenDeEjemplo()]);
    expect(lista).toEqual([imagenDeEjemplo()]);

    let blob: Blob | null = null;
    api.imagenCombo(3, 7).subscribe(b => (blob = b));
    const ver = http.expectOne(r => r.url === `${BASE}/combos/3/imagen`);
    expect(ver.request.method).toBe('GET');
    expect(ver.request.responseType).toBe('blob');                   // va con el token: no sirve un <img src> directo
    expect(ver.request.params.get('v')).toBe('7');
    ver.flush(new Blob(['jpeg'], { type: 'image/jpeg' }));
    expect(blob).toBeInstanceOf(Blob);

    const archivo = new Blob(['jpeg-reducido'], { type: 'image/jpeg' });
    api.subirImagen(3, archivo, 'combo-aseo.jpg').subscribe();
    const subir = http.expectOne(`${BASE}/combos/3/imagen`);
    expect(subir.request.method).toBe('POST');
    const cuerpo = subir.request.body as FormData;
    expect(cuerpo instanceof FormData).toBeTrue();
    expect((cuerpo.get('imagen') as File).name).toBe('combo-aseo.jpg');
    expect((cuerpo.get('imagen') as File).size).toBe(archivo.size);
    subir.flush(imagenDeEjemplo({ version: 2 }));

    api.quitarImagen(3).subscribe();
    const quitar = http.expectOne(`${BASE}/combos/3/imagen/quitar`);
    expect(quitar.request.method).toBe('POST');
    expect(quitar.request.body).toEqual({});
    quitar.flush({ combo_id: 3, version: null, quitada: true });
  });

  it('imágenes: los rechazos del servidor llegan con su código (se leen con leerErrorApi)', () => {
    let fallo: any = null;
    api.subirImagen(3, new Blob(['x']), 'x.jpg').subscribe({ error: e => (fallo = e) });
    http.expectOne(`${BASE}/combos/3/imagen`).flush(
      { ok: false, codigo: 'IMAGEN_NO_VALIDA', error: 'El archivo no es una imagen JPG, PNG o WEBP.' },
      { status: 400, statusText: 'Bad Request' });
    expect(fallo?.status).toBe(400);
    expect(fallo?.error?.codigo).toBe('IMAGEN_NO_VALIDA');
  });

  it('sin red la venta falla a la vista (estado 0): nunca un guardado falso', () => {
    let fallo: any = null;
    let exito = false;
    api.vender({ combo_id: 3, numero_documento: '1099999001', clave_idempotencia: 'clave-de-prueba-2' })
      .subscribe({ next: () => (exito = true), error: e => (fallo = e) });
    http.expectOne(`${BASE}/ventas`).error(new ProgressEvent('error'), { status: 0 });
    expect(exito).toBeFalse();
    expect(fallo?.status).toBe(0);
  });
});
