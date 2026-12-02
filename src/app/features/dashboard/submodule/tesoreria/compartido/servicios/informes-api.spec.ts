import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { InformesApi } from './informes-api';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/informes`;

describe('InformesApi (cliente de /gestion_tesoreria/v2/informes)', () => {
  let api: InformesApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(InformesApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('mini: GET con el tipo de operación, o sin parámetro cuando resume todo', () => {
    api.mini('FERIA').subscribe();
    const conTipo = http.expectOne(r => r.url === `${BASE}/mini`);
    expect(conTipo.request.method).toBe('GET');
    expect(conTipo.request.params.get('tipo_operacion')).toBe('FERIA');
    conTipo.flush({});

    api.mini().subscribe();
    const sinTipo = http.expectOne(r => r.url === `${BASE}/mini`);
    expect(sinTipo.request.params.keys()).toEqual([]);
    sinTipo.flush({});
  });

  it('tablero: manda los filtros en snake_case, omite los vacíos y une los tipos con comas', () => {
    api.tablero({
      desde: '2026-11-01', hasta: '2026-11-11', documento: ' 1099999001 ',
      tipo_operacion: ['MERCADO', 'FERIA'], temporal: '', sede: null,
    }).subscribe();
    const req = http.expectOne(r => r.url === `${BASE}/tablero`);
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('desde')).toBe('2026-11-01');
    expect(req.request.params.get('hasta')).toBe('2026-11-11');
    expect(req.request.params.get('documento')).toBe('1099999001');
    expect(req.request.params.get('tipo_operacion')).toBe('MERCADO,FERIA');
    expect(req.request.params.has('temporal')).toBeFalse();
    expect(req.request.params.has('sede')).toBeFalse();
    req.flush({});
  });

  it('tablero sin filtros no manda nada: el servidor responde el mes en curso', () => {
    api.tablero().subscribe();
    const req = http.expectOne(r => r.url === `${BASE}/tablero`);
    expect(req.request.params.keys()).toEqual([]);
    req.flush({});
  });

  it('excel: pide el consolidado como blob con los mismos filtros', () => {
    let recibido: Blob | undefined;
    api.excel({ desde: '2026-11-01', hasta: '2026-11-11', tipo_operacion: [] }).subscribe(b => (recibido = b));
    const req = http.expectOne(r => r.url === `${BASE}/excel`);
    expect(req.request.method).toBe('GET');
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.get('desde')).toBe('2026-11-01');
    expect(req.request.params.has('tipo_operacion')).toBeFalse();
    const libro = new Blob(['xlsx'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    req.flush(libro);
    expect(recibido).toBe(libro);
  });
});
