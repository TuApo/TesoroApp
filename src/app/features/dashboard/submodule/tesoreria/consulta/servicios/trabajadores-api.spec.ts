import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { TrabajadoresApi } from './trabajadores-api';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/trabajadores`;

describe('TrabajadoresApi (cliente de /gestion_tesoreria/v2/trabajadores)', () => {
  let api: TrabajadoresApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(TrabajadoresApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lista: filtros en snake_case, sin los vacíos, con orden y paginación', () => {
    api.listar({
      q: ' perez ', activo: false, bloqueo: 'WEB', temporal: '', con_deuda: true, cupo: 'CERO', con_extension: true,
    }, 2, 100, 'deuda_total,desc').subscribe();
    const req = http.expectOne(r => r.url === BASE);
    expect(req.request.method).toBe('GET');
    const p = req.request.params;
    expect(p.get('q')).toBe('perez');
    expect(p.get('activo')).toBe('false');
    expect(p.get('bloqueo')).toBe('WEB');
    expect(p.has('temporal')).toBeFalse();
    expect(p.get('con_deuda')).toBe('true');
    expect(p.get('cupo')).toBe('CERO');
    expect(p.get('con_extension')).toBe('true');
    expect(p.get('orden')).toBe('deuda_total,desc');
    expect(p.get('pagina')).toBe('2');
    expect(p.get('por_pagina')).toBe('100');
    req.flush({ items: [], total: 0, pagina: 2, por_pagina: 100, corte: null, motor_usa_decisiones_web: false });
  });

  it('lista por defecto: página 0 de 50, sin orden; «con extensión» apagado no viaja', () => {
    api.listar({ con_extension: false }).subscribe();
    const req = http.expectOne(r => r.url === BASE);
    expect(req.request.params.keys().sort()).toEqual(['pagina', 'por_pagina']);
    expect(req.request.params.get('pagina')).toBe('0');
    expect(req.request.params.get('por_pagina')).toBe('50');
    req.flush({ items: [], total: 0, pagina: 0, por_pagina: 50, corte: null, motor_usa_decisiones_web: true });
  });

  it('el Excel va como blob con los mismos filtros y sin paginar', () => {
    api.excel({ q: 'perez', bloqueo: 'EFECTIVO' }).subscribe();
    const req = http.expectOne(r => r.url === `${BASE}/excel`);
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.get('q')).toBe('perez');
    expect(req.request.params.get('bloqueo')).toBe('EFECTIVO');
    expect(req.request.params.has('pagina')).toBeFalse();
    req.flush(new Blob(['x']));
  });

  it('detalle e historial: la cédula va en la ruta; el historial filtra por cédula y fechas', () => {
    api.persona('X1099999001').subscribe();
    const detalle = http.expectOne(`${BASE}/X1099999001`);
    expect(detalle.request.method).toBe('GET');
    detalle.flush({});

    api.historial({ documento: '1099999001', desde: '2026-11-01', hasta: '2026-11-20' }, 1, 25).subscribe();
    const hist = http.expectOne(r => r.url === `${BASE}/historial`);
    expect(hist.request.params.get('documento')).toBe('1099999001');
    expect(hist.request.params.get('desde')).toBe('2026-11-01');
    expect(hist.request.params.get('hasta')).toBe('2026-11-20');
    expect(hist.request.params.get('pagina')).toBe('1');
    expect(hist.request.params.get('por_pagina')).toBe('25');
    hist.flush({ items: [], total: 0, pagina: 1, por_pagina: 25 });
  });

  it('bloquear y desbloquear mandan motivo, versión y clave, sin quién lo hace (sale del JWT)', () => {
    const cuerpo = { motivo: 'Orden de gerencia del 20-nov', version: 3, clave_idempotencia: 'abc' };
    api.bloquear('1099999001', cuerpo).subscribe();
    const bloqueo = http.expectOne(`${BASE}/1099999001/bloqueo`);
    expect(bloqueo.request.method).toBe('POST');
    expect(bloqueo.request.body).toEqual(cuerpo);
    expect(Object.keys(bloqueo.request.body)).not.toContain('por');
    bloqueo.flush({});

    api.desbloquear('1099999001', cuerpo).subscribe();
    const desbloqueo = http.expectOne(`${BASE}/1099999001/desbloqueo`);
    expect(desbloqueo.request.method).toBe('POST');
    expect(desbloqueo.request.body).toEqual(cuerpo);
    desbloqueo.flush({});
  });

  it('el lote va con acción, cédulas, motivo y si es simulación', () => {
    const solicitud = { accion: 'DESBLOQUEAR' as const, documentos: ['1', '2'], motivo: 'Pago al día confirmado', simular: true };
    api.lote(solicitud).subscribe();
    const req = http.expectOne(`${BASE}/bloqueos/masivo`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(solicitud);
    req.flush({ accion: 'DESBLOQUEAR', simular: true, lote_id: null, conteo: { CAMBIA: 2 }, filas: [], motor_usa_decisiones_web: true });
  });

  it('extender y anular la extensión', () => {
    const solicitud = { monto: 50000, ordenado_por: 'Señora Heidy', motivo: 'Calamidad familiar', clave_idempotencia: 'k1' };
    api.extender('1099999001', solicitud).subscribe();
    const extension = http.expectOne(`${BASE}/1099999001/extension`);
    expect(extension.request.method).toBe('POST');
    expect(extension.request.body).toEqual(solicitud);
    extension.flush({ resultado: 'REGISTRADA' });

    api.anularExtension(7, 'Se registró por error').subscribe();
    const anular = http.expectOne(`${BASE}/extensiones/7/anular`);
    expect(anular.request.method).toBe('POST');
    expect(anular.request.body).toEqual({ motivo: 'Se registró por error' });
    anular.flush({ resultado: 'ANULADA' });
  });
});
