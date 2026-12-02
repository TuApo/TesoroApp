import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { ActivosApi } from './activos-api';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/activos/simulaciones`;

describe('ActivosApi (cliente de /gestion_tesoreria/v2/activos, solo simulación)', () => {
  let api: ActivosApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(ActivosApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('generar es un POST sin datos: lo único que se guarda es la foto de la comparación', () => {
    api.generar().subscribe();
    const req = http.expectOne(BASE);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({});
    req.flush({ id: 3 }, { status: 201, statusText: 'Created' });
  });

  it('el cliente no tiene ninguna llamada para aplicar una simulación', () => {
    const metodos = Object.getOwnPropertyNames(ActivosApi.prototype).filter(m => m !== 'constructor').sort();
    expect(metodos).toEqual(['excel', 'filas', 'generar', 'simulacion', 'simulaciones']);
  });

  it('lista y detalle de simulaciones', () => {
    api.simulaciones().subscribe();
    const lista = http.expectOne(r => r.url === BASE && r.method === 'GET');
    expect(lista.request.params.get('pagina')).toBe('0');
    expect(lista.request.params.get('por_pagina')).toBe('10');
    lista.flush({ items: [], total: 0, pagina: 0, por_pagina: 10 });

    api.simulacion(3).subscribe();
    http.expectOne(`${BASE}/3`).flush({ id: 3 });
  });

  it('filas: acción (una o varias), búsqueda, deuda, ingreso, orden y paginación en snake_case', () => {
    api.filas(3, { accion: ['ACTIVAR', 'CREAR'], q: ' perez ', con_deuda: true, ingreso_desde: '2026-08-13', orden: 'deuda_total,desc' }, 2, 100).subscribe();
    const req = http.expectOne(r => r.url === `${BASE}/3/filas`);
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('accion')).toBe('ACTIVAR,CREAR');
    expect(req.request.params.get('q')).toBe('perez');
    expect(req.request.params.get('con_deuda')).toBe('true');
    expect(req.request.params.get('ingreso_desde')).toBe('2026-08-13');
    expect(req.request.params.get('orden')).toBe('deuda_total,desc');
    expect(req.request.params.get('pagina')).toBe('2');
    expect(req.request.params.get('por_pagina')).toBe('100');
    req.flush({ items: [], total: 0, pagina: 2, por_pagina: 100 });

    api.filas(3, { accion: 'INACTIVAR', q: null, con_deuda: null }).subscribe();
    const simple = http.expectOne(r => r.url === `${BASE}/3/filas`);
    expect(simple.request.params.keys().sort()).toEqual(['accion', 'pagina', 'por_pagina']);
    simple.flush({ items: [], total: 0, pagina: 0, por_pagina: 50 });
  });

  it('excel: los mismos filtros, sin paginación y como blob', () => {
    api.excel(3, { accion: 'INACTIVAR', con_deuda: true }).subscribe();
    const req = http.expectOne(r => r.url === `${BASE}/3/excel`);
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.get('accion')).toBe('INACTIVAR');
    expect(req.request.params.get('con_deuda')).toBe('true');
    expect(req.request.params.has('pagina')).toBeFalse();
    req.flush(new Blob(['x']));
  });
});
