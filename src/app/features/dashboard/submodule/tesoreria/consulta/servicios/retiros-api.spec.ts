import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { RetirosApi, SolicitudCargaRetiros } from './retiros-api';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/activos/retiros`;

describe('RetirosApi (cliente de /gestion_tesoreria/v2/activos/retiros)', () => {
  let api: RetirosApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(RetirosApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('simular manda solo {filas}, en snake_case, y devuelve la revisión tal cual', () => {
    const filas = [
      { fila: 2, cedula: '1099999001', fecha_retiro: '2026-11-15', observacion: 'Renuncia' },
      { fila: 3, cedula: 'X5551234', fecha_retiro: '14/11/2026', observacion: null },
    ];
    let huella = '';
    api.simular(filas).subscribe(r => (huella = r.huella));
    const req = http.expectOne(`${BASE}/simular`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ filas });
    req.flush({
      filas: [], huella: 'h-1',
      resumen: { filas: 2, retirar: 1, ya_retirado: 1, no_existe: 0, invalidas: 0, ingreso_posterior: 0, con_deuda: 1, deuda_total: 150000 },
    });
    expect(huella).toBe('h-1');
  });

  it('aplicar manda la misma lista, el motivo, la huella y la clave de idempotencia (sin quién: sale del JWT)', () => {
    const solicitud: SolicitudCargaRetiros = {
      filas: [{ fila: 2, cedula: '1099999001', fecha_retiro: '2026-11-15', observacion: null }],
      motivo: 'Retiros de la primera quincena de noviembre',
      huella: 'h-1',
      clave_idempotencia: '7c1f3a52-1111-4222-8333-944455556666',
    };
    let carga = '';
    api.aplicar(solicitud).subscribe(r => (carga = r.carga_id));
    const req = http.expectOne(`${BASE}/aplicar`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(solicitud);
    expect(Object.keys(req.request.body)).not.toContain('por');
    req.flush({ carga_id: 'RET-20261120-0001', aplicadas: 1, resumen: {}, refresco: 'EN_CURSO' });
    expect(carga).toBe('RET-20261120-0001');
  });

  it('cargas: lista paginada en el servidor (pagina base 0, por_pagina)', () => {
    api.cargas(2, 50).subscribe();
    const lista = http.expectOne(r => r.url === `${BASE}/cargas`);
    expect(lista.request.method).toBe('GET');
    expect(lista.request.params.get('pagina')).toBe('2');
    expect(lista.request.params.get('por_pagina')).toBe('50');
    lista.flush({ items: [], total: 0, pagina: 2, por_pagina: 50 });

    api.cargas().subscribe();
    const porDefecto = http.expectOne(r => r.url === `${BASE}/cargas`);
    expect(porDefecto.request.params.get('pagina')).toBe('0');
    expect(porDefecto.request.params.get('por_pagina')).toBe('25');
    porDefecto.flush({ items: [], total: 0, pagina: 0, por_pagina: 25 });
  });

  it('detalle y anular van por el id de la carga (escapado) y anular manda solo {motivo}', () => {
    api.carga('RET-20261120-0001').subscribe();
    const detalle = http.expectOne(`${BASE}/cargas/RET-20261120-0001`);
    expect(detalle.request.method).toBe('GET');
    detalle.flush({ carga_id: 'RET-20261120-0001', en: '2026-11-20T14:00:00Z', por: 'nathalia', motivo: 'x', anulada: false, filas: [] });

    api.anular('RET/raro', 'Se cargó el archivo equivocado').subscribe();
    const anular = http.expectOne(`${BASE}/cargas/RET%2Fraro/anular`);
    expect(anular.request.method).toBe('POST');
    expect(anular.request.body).toEqual({ motivo: 'Se cargó el archivo equivocado' });
    anular.flush({ carga_id: 'RET/raro', anuladas: 3, refresco: 'PROGRAMADO' });
  });

  it('un error del contrato llega tal cual a quien llama ({codigo, mensaje})', () => {
    let estado = 0;
    let codigo = '';
    api.aplicar({ filas: [], motivo: 'x', huella: 'h', clave_idempotencia: 'c' }).subscribe({
      error: e => { estado = e.status; codigo = e.error?.codigo; },
    });
    http.expectOne(`${BASE}/aplicar`).flush(
      { codigo: 'CAMBIO_DESDE_LA_REVISION', mensaje: 'Algo cambió desde la revisión.' },
      { status: 409, statusText: 'Conflict' });
    expect(estado).toBe(409);
    expect(codigo).toBe('CAMBIO_DESDE_LA_REVISION');
  });
});
