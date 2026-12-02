import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { SIN_REINTENTO_429, reintento429Interceptor } from '@/app/core/interceptors/reintento-429.interceptor';
import { environment } from '@/environments/environment';
import { leerErrorApi } from '../../autorizaciones/utiles/errores';
import { HistorialApi, textoDeOrden } from './historial-api';

const RAIZ = `${environment.apiUrl}/gestion_tesoreria/v2`;
const BASE = `${RAIZ}/historial`;

describe('HistorialApi (cliente de /gestion_tesoreria/v2/historial)', () => {
  let api: HistorialApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(HistorialApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('historial sin filtros: solo la paginación (página 0, 50 por página)', () => {
    api.historial().subscribe();
    const req = http.expectOne(r => r.url === BASE);
    expect(req.request.method).toBe('GET');
    expect(req.request.params.keys().sort()).toEqual(['pagina', 'por_pagina']);
    expect(req.request.params.get('pagina')).toBe('0');
    expect(req.request.params.get('por_pagina')).toBe('50');
    req.flush({ items: [], total: 0, pagina: 0, por_pagina: 50, totales: { monto_autorizado: 0, monto_ejecutado: 0 } });
  });

  it('historial: filtros en snake_case, listas con comas, orden «campo,sentido» y sin vacíos', () => {
    api.historial({
      q: ' perez ', tipo_operacion: ['MERCADO', 'FERIA'], estado: ['EJECUTADA'], desde: '2026-11-01', hasta: '2026-11-11',
      autorizado_por: 'NATHALIA OVALLE', temporal: 'APOYO LABORAL', sede: '', origen: null,
    }, 3, 100, { campo: 'monto_autorizado', direccion: 'desc' }).subscribe();
    const req = http.expectOne(r => r.url === BASE);
    const p = req.request.params;
    expect(p.get('q')).toBe('perez');
    expect(p.get('tipo_operacion')).toBe('MERCADO,FERIA');
    expect(p.get('estado')).toBe('EJECUTADA');
    expect(p.get('desde')).toBe('2026-11-01');
    expect(p.get('hasta')).toBe('2026-11-11');
    expect(p.get('autorizado_por')).toBe('NATHALIA OVALLE');
    expect(p.get('temporal')).toBe('APOYO LABORAL');
    expect(p.get('pagina')).toBe('3');
    expect(p.get('por_pagina')).toBe('100');
    expect(p.get('orden')).toBe('monto_autorizado,desc');
    expect(p.has('sede')).toBeFalse();
    expect(p.has('origen')).toBeFalse();
    req.flush({ items: [], total: 0, pagina: 3, por_pagina: 100, totales: null });
  });

  it('excel: los mismos filtros y orden, sin paginación y como blob', () => {
    let recibido: Blob | undefined;
    api.excel({ q: '1099999001', estado: ['PENDIENTE', 'EJECUTADA'] }, { campo: 'nombre', direccion: 'asc' })
      .subscribe(b => (recibido = b));
    const req = http.expectOne(r => r.url === `${BASE}/excel`);
    expect(req.request.method).toBe('GET');
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.get('q')).toBe('1099999001');
    expect(req.request.params.get('estado')).toBe('PENDIENTE,EJECUTADA');
    expect(req.request.params.get('orden')).toBe('nombre,asc');
    expect(req.request.params.has('pagina')).toBeFalse();
    expect(req.request.params.has('por_pagina')).toBeFalse();
    const libro = new Blob(['xlsx']);
    req.flush(libro);
    expect(recibido).toBe(libro);
  });

  it('opciones de filtro y datos de libranza van a sus rutas del contrato', () => {
    api.opcionesDeFiltro().subscribe();
    const filtros = http.expectOne(`${BASE}/filtros`);
    expect(filtros.request.method).toBe('GET');
    filtros.flush({ temporales: [], sedes: [], autorizadores: [], origenes: [], estados: [], tipos_operacion: [] });

    api.libranza(10000611).subscribe();
    const libranza = http.expectOne(`${RAIZ}/autorizaciones/10000611/libranza`);
    expect(libranza.request.method).toBe('GET');
    libranza.flush({});
  });

  it('textoDeOrden arma «campo,sentido» y calla si no hay orden', () => {
    expect(textoDeOrden({ campo: 'autorizado_en', direccion: 'asc' })).toBe('autorizado_en,asc');
    expect(textoDeOrden({ campo: 'cuotas', direccion: 'desc' })).toBe('cuotas,desc');
    expect(textoDeOrden(null)).toBeNull();
  });
});

/**
 * El interceptor global repite las lecturas que reciben 429 (límite del gateway). La libranza tiene límite de
 * NEGOCIO por cuenta (L-T-AUD): su 429 `DEMASIADAS_CONSULTAS` debe llegar UNA sola vez, sin ~3 s de espera ni
 * consultas de más en el rastro del servidor (hallazgo de tes-pruebas-2: [200,200,429,429,429] al reimprimir).
 */
describe('HistorialApi · 429 de negocio con el interceptor de reintento real', () => {
  let api: HistorialApi;
  let http: HttpTestingController;
  const CUERPO_429 = { ok: false, codigo: 'DEMASIADAS_CONSULTAS', error: 'Límite.', reintentar_en_minutos: 9 };

  beforeEach(() => {
    jasmine.clock().install();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withInterceptors([reintento429Interceptor])),
        provideHttpClientTesting(),
      ],
    });
    api = TestBed.inject(HistorialApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    jasmine.clock().uninstall();
  });

  it('reimprimir la libranza: el 429 DEMASIADAS_CONSULTAS llega una sola vez y trae los minutos', () => {
    const errores: unknown[] = [];
    api.libranza(7).subscribe({ error: (e: unknown) => errores.push(e) });
    const url = `${RAIZ}/autorizaciones/7/libranza`;
    const req = http.expectOne(url);
    expect(req.request.context.get(SIN_REINTENTO_429)).toBeTrue();
    req.flush(CUERPO_429, { status: 429, statusText: 'Too Many Requests' });
    jasmine.clock().tick(20000);                         // más que cualquier espera del interceptor
    http.expectNone(url);                                 // no hubo segundo intento
    expect(errores.length).toBe(1);
    expect(errores[0] instanceof HttpErrorResponse).toBeTrue();
    expect(leerErrorApi(errores[0]).mensaje).toBe('Hiciste muchas consultas seguidas. Intenta de nuevo en 9 minutos.');
  });

  it('control: la tabla del historial (sin la marca) sí se repite tras un 429 del gateway', () => {
    const recibidos: unknown[] = [];
    api.historial().subscribe({ next: r => recibidos.push(r) });
    const primera = http.expectOne(r => r.url === BASE);
    expect(primera.request.context.get(SIN_REINTENTO_429)).toBeFalse();
    primera.flush(null, { status: 429, statusText: 'Too Many Requests' });
    jasmine.clock().tick(20000);
    http.expectOne(r => r.url === BASE).flush({ items: [], total: 0, pagina: 0, por_pagina: 50, totales: null });
    expect(recibidos.length).toBe(1);
  });
});
