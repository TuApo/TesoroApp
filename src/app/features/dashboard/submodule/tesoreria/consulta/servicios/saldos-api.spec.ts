import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { SaldosApi } from './saldos-api';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/saldos`;

describe('SaldosApi (cliente de /gestion_tesoreria/v2/saldos)', () => {
  let api: SaldosApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(SaldosApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('plantilla y base de saldos se piden como blob; la base manda sus opciones en snake_case', () => {
    api.plantilla().subscribe();
    const plantilla = http.expectOne(`${BASE}/plantilla`);
    expect(plantilla.request.method).toBe('GET');
    expect(plantilla.request.responseType).toBe('blob');
    plantilla.flush(new Blob(['x']));

    api.baseExcel({ solo_activos: false, con_saldo: true, temporal: 'TU ALIANZA' }).subscribe();
    const base = http.expectOne(r => r.url === `${BASE}/excel`);
    expect(base.request.responseType).toBe('blob');
    expect(base.request.params.get('solo_activos')).toBe('false');
    expect(base.request.params.get('con_saldo')).toBe('true');
    expect(base.request.params.get('temporal')).toBe('TU ALIANZA');
    base.flush(new Blob(['x']));

    api.baseExcel().subscribe();
    const porDefecto = http.expectOne(r => r.url === `${BASE}/excel`);
    expect(porDefecto.request.params.keys()).toEqual([]);
    porDefecto.flush(new Blob(['x']));
  });

  it('previsualizar un Excel va como multipart con el campo «file» y la fecha de corte', () => {
    const archivo = new File(['PK'], 'saldos_nov.xlsx');
    api.previsualizarExcel(archivo, '2026-11-15').subscribe();
    const req = http.expectOne(`${BASE}/previsualizar`);
    expect(req.request.method).toBe('POST');
    const cuerpo = req.request.body as FormData;
    expect(cuerpo instanceof FormData).toBeTrue();
    expect((cuerpo.get('file') as File).name).toBe('saldos_nov.xlsx');
    expect(cuerpo.get('fecha_corte')).toBe('2026-11-15');
    req.flush({});

    api.previsualizarExcel(archivo).subscribe();
    const sinFecha = http.expectOne(`${BASE}/previsualizar`);
    expect((sinFecha.request.body as FormData).has('fecha_corte')).toBeFalse();
    sinFecha.flush({});
  });

  it('previsualizar filas digitadas va como JSON {filas, fecha_corte}', () => {
    const filas = [{ fila: 1, cedula: '1099999001', saldo: '150.000', descuento_fondo: null }];
    api.previsualizarFilas(filas, '2026-11-15').subscribe();
    const req = http.expectOne(`${BASE}/previsualizar`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ filas, fecha_corte: '2026-11-15' });
    req.flush({});
  });

  it('aplicar manda la huella y la confirmación de conteos, sin nombre de quien aplica (sale del JWT)', () => {
    const solicitud = {
      carga_id: 12, fecha_corte: '2026-11-15', huella: 'abc',
      confirmacion: { filas_validas: 4, total_saldo_nuevo: 520000 }, observacion: 'Corte de noviembre',
    };
    api.aplicar(solicitud).subscribe();
    const req = http.expectOne(`${BASE}/aplicar`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(solicitud);
    expect(Object.keys(req.request.body)).not.toContain('aplicado_por');
    req.flush({ ok: true, carga_id: 13, actualizadas: 3, sin_cambio: 1, omitidas: 3, ejecuciones_marcadas: 0 });
  });

  it('cargas: lista paginada, detalle por estado y Excel de una carga', () => {
    api.cargas(2, 25).subscribe();
    const lista = http.expectOne(r => r.url === `${BASE}/cargas`);
    expect(lista.request.params.get('pagina')).toBe('2');
    expect(lista.request.params.get('por_pagina')).toBe('25');
    lista.flush({ items: [], total: 0, pagina: 2, por_pagina: 25 });

    api.carga(12, 'NO_EXISTE', 1, 100).subscribe();
    const detalle = http.expectOne(r => r.url === `${BASE}/cargas/12`);
    expect(detalle.request.params.get('estado')).toBe('NO_EXISTE');
    expect(detalle.request.params.get('pagina')).toBe('1');
    expect(detalle.request.params.get('por_pagina')).toBe('100');
    detalle.flush({});

    api.carga(12).subscribe();
    const todas = http.expectOne(r => r.url === `${BASE}/cargas/12`);
    expect(todas.request.params.has('estado')).toBeFalse();
    todas.flush({});

    api.cargaExcel(12).subscribe();
    const excel = http.expectOne(`${BASE}/cargas/12/excel`);
    expect(excel.request.responseType).toBe('blob');
    excel.flush(new Blob(['x']));
  });

  it('retirados: filtros, orden y paginación; su Excel con los mismos filtros y sin paginar', () => {
    api.retirados({ q: ' perez ', temporal: '' }, 1, 100, 'nombre,asc').subscribe();
    const lista = http.expectOne(r => r.url === `${BASE}/retirados`);
    expect(lista.request.params.get('q')).toBe('perez');
    expect(lista.request.params.has('temporal')).toBeFalse();
    expect(lista.request.params.get('pagina')).toBe('1');
    expect(lista.request.params.get('por_pagina')).toBe('100');
    expect(lista.request.params.get('orden')).toBe('nombre,asc');
    lista.flush({ items: [], total: 0, pagina: 1, por_pagina: 100, totales: { personas: 0, deuda_total: 0 } });

    api.retiradosExcel({ q: 'perez', temporal: 'TU ALIANZA' }).subscribe();
    const excel = http.expectOne(r => r.url === `${BASE}/retirados/excel`);
    expect(excel.request.responseType).toBe('blob');
    expect(excel.request.params.get('q')).toBe('perez');
    expect(excel.request.params.get('temporal')).toBe('TU ALIANZA');
    expect(excel.request.params.has('pagina')).toBeFalse();
    excel.flush(new Blob(['x']));
  });
});
