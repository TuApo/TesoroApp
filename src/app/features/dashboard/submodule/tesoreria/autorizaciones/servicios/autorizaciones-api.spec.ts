import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { SIN_REINTENTO_429, reintento429Interceptor } from '@/app/core/interceptors/reintento-429.interceptor';
import { leerErrorApi } from '../utiles/errores';
import {
  AutorizacionCreada, AutorizacionesApi, CupoPanel, PanelPersona, SolicitudAutorizacion, cupoDescontandoEjecutado,
  esAutorizacionCreada, esEjecucionRealizada, esIdValido, libranzaDesdeAutorizacion, productosComoParametro,
} from './autorizaciones-api';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2`;

describe('AutorizacionesApi (cliente de /gestion_tesoreria/v2)', () => {
  let api: AutorizacionesApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(AutorizacionesApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('panel: pide por documento y tipo de operación, y solo manda valor y cuotas si los hay', () => {
    api.panel(' 1099999001 ', 'MERCADO').subscribe();
    const sinMonto = http.expectOne(r => r.url === `${BASE}/personas/1099999001/panel`);
    expect(sinMonto.request.method).toBe('GET');
    expect(sinMonto.request.params.get('tipo_operacion')).toBe('MERCADO');
    expect(sinMonto.request.params.has('monto')).toBeFalse();
    expect(sinMonto.request.params.has('cuotas')).toBeFalse();
    sinMonto.flush({ existe: true, numero_documento: '1099999001' });

    api.panel('1099999001', 'CALAMIDAD', 150000, 3).subscribe();
    const conMonto = http.expectOne(r => r.url === `${BASE}/personas/1099999001/panel`);
    expect(conMonto.request.params.get('tipo_operacion')).toBe('CALAMIDAD');
    expect(conMonto.request.params.get('monto')).toBe('150000');
    expect(conMonto.request.params.get('cuotas')).toBe('3');
    conMonto.flush({ existe: true, numero_documento: '1099999001' });
  });

  it('R4-T5: el panel manda el carrito como productos=id:cant (y solo si hay líneas válidas)', () => {
    api.panel('1099999001', 'MERCADO', 120000, 2, null, productosComoParametro([{ id: 12, cantidad: 1 }, { id: 15, cantidad: 2 }]))
      .subscribe();
    const req = http.expectOne(r => r.url === `${BASE}/personas/1099999001/panel`);
    expect(req.request.params.get('productos')).toBe('12:1,15:2');
    expect(req.request.params.has('producto_especial_id')).toBeFalse();
    req.flush({ existe: true, numero_documento: '1099999001' });

    expect(productosComoParametro([])).toBeNull();
    expect(productosComoParametro(null)).toBeNull();
    expect(productosComoParametro([{ id: 0, cantidad: 1 }, { id: 7, cantidad: 0 }, { id: 9, cantidad: 1.5 }])).toBeNull();
    expect(productosComoParametro([{ id: 7, cantidad: 3 }])).toBe('7:3');
  });

  it('autorizar: POST en snake_case, sin nombre de quien autoriza (sale del JWT)', () => {
    api.autorizar({
      numero_documento: '1099999001', tipo_operacion: 'MERCADO', monto: 150000, cuotas: 3,
      observacion: 'Bicicleta', sede: 'SOACHA',
    }).subscribe();
    const req = http.expectOne(`${BASE}/autorizaciones`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      numero_documento: '1099999001', tipo_operacion: 'MERCADO', monto: 150000, cuotas: 3,
      observacion: 'Bicicleta', sede: 'SOACHA',
    });
    expect(Object.keys(req.request.body)).not.toContain('autorizado_por');
    req.flush({ ok: true, id: 10000700, codigo_autorizacion: 'MER-261111-0001' });
  });

  it('libranza: por id y por código', () => {
    api.libranza(10000700).subscribe();
    http.expectOne(`${BASE}/autorizaciones/10000700/libranza`).flush({});
    api.libranzaPorCodigo('MER-261111-0001').subscribe();
    http.expectOne(`${BASE}/autorizaciones/por-codigo/MER-261111-0001/libranza`).flush({});
  });

  it('ejecución: lista paginada (base 0), consulta por número y POST con el valor real', () => {
    api.pendientesDeEjecucion({ q: 'perez', pagina: 2, por_pagina: 25, sede: '', desde: null }).subscribe();
    const lista = http.expectOne(r => r.url === `${BASE}/ejecucion/pendientes`);
    expect(lista.request.params.get('q')).toBe('perez');
    expect(lista.request.params.get('pagina')).toBe('2');
    expect(lista.request.params.get('por_pagina')).toBe('25');
    // Lo vacío no viaja: para el servidor «sin filtro» es que el parámetro no esté.
    expect(lista.request.params.has('sede')).toBeFalse();
    expect(lista.request.params.has('desde')).toBeFalse();
    lista.flush({ items: [], total: 0, pagina: 2, por_pagina: 25 });

    api.autorizacionParaEjecutar(' AUT-123/45 ').subscribe();
    http.expectOne(`${BASE}/ejecucion/autorizaciones/AUT-123%2F45`).flush({});

    api.ejecutar({ codigo_autorizacion: 'MER-261111-0001', valor_real: 140000, numero_factura: 'F-1' }).subscribe();
    const ejecutar = http.expectOne(`${BASE}/ejecucion`);
    expect(ejecutar.request.method).toBe('POST');
    expect(ejecutar.request.body).toEqual({ codigo_autorizacion: 'MER-261111-0001', valor_real: 140000, numero_factura: 'F-1' });
    ejecutar.flush({ ok: true });
  });

  it('calamidad y giros: filtros, Excel como blob y marcar girado', () => {
    api.calamidades({ documento: '123', desde: '2026-11-01', hasta: '2026-11-11', pagina: 0 }).subscribe();
    const lista = http.expectOne(r => r.url === `${BASE}/calamidad`);
    expect(lista.request.params.get('documento')).toBe('123');
    expect(lista.request.params.get('desde')).toBe('2026-11-01');
    expect(lista.request.params.get('hasta')).toBe('2026-11-11');
    lista.flush({ items: [], total: 0, pagina: 0, por_pagina: 50 });

    api.calamidadesExcel('2026-11-01', '2026-11-11').subscribe();
    const excel = http.expectOne(r => r.url === `${BASE}/calamidad/excel`);
    expect(excel.request.responseType).toBe('blob');
    expect(excel.request.params.get('desde')).toBe('2026-11-01');
    excel.flush(new Blob(['x']));

    api.giros({ estado: 'PENDIENTE', q: 'ana' }).subscribe();
    const giros = http.expectOne(r => r.url === `${BASE}/giros`);
    expect(giros.request.params.get('estado')).toBe('PENDIENTE');
    giros.flush({ items: [], total: 0, pagina: 0, por_pagina: 50 });

    api.marcarGirado(10000701, { fecha_giro: '2026-11-11', referencia: 'TRF-9' }).subscribe();
    const girar = http.expectOne(`${BASE}/giros/10000701`);
    expect(girar.request.method).toBe('POST');
    expect(girar.request.body).toEqual({ fecha_giro: '2026-11-11', referencia: 'TRF-9' });
    girar.flush({ ok: true });
  });

  it('programado: solicitar, estudiar (aprobar / negar / anular), quincenas, base y pago', () => {
    api.solicitarProgramado({ numero_documento: '123', monto: 200000, cuotas: 4 }).subscribe();
    const solicitar = http.expectOne(`${BASE}/programados`);
    expect(solicitar.request.method).toBe('POST');
    expect(solicitar.request.body).toEqual({ numero_documento: '123', monto: 200000, cuotas: 4 });
    solicitar.flush({ ok: true });

    api.programados({ estado: 'EN_ESTUDIO', pagina: 0, por_pagina: 50 }).subscribe();
    const lista = http.expectOne(r => r.url === `${BASE}/programados` && r.method === 'GET');
    expect(lista.request.params.get('estado')).toBe('EN_ESTUDIO');
    lista.flush({ items: [], total: 0, pagina: 0, por_pagina: 50 });

    api.aprobarProgramado(7, { quincena_pago: '2026-11-15' }).subscribe();
    const aprobar = http.expectOne(`${BASE}/programados/7/aprobar`);
    expect(aprobar.request.body).toEqual({ quincena_pago: '2026-11-15' });
    aprobar.flush({ ok: true });

    api.negarProgramado(7, 'No cumple antigüedad').subscribe();
    expect(http.expectOne(`${BASE}/programados/7/negar`).request.body).toEqual({ motivo: 'No cumple antigüedad' });

    api.anularProgramado(7, 'Se arrepintió').subscribe();
    expect(http.expectOne(`${BASE}/programados/7/anular`).request.body).toEqual({ motivo: 'Se arrepintió' });

    api.quincenasProgramados().subscribe();
    http.expectOne(`${BASE}/programados/quincenas`).flush([]);

    api.baseDeQuincena('2026-11-15').subscribe();
    const base = http.expectOne(r => r.url === `${BASE}/programados/base-quincena`);
    expect(base.request.params.get('quincena')).toBe('2026-11-15');
    base.flush({ items: [] });

    api.baseDeQuincenaExcel('2026-11-15').subscribe();
    const excel = http.expectOne(r => r.url === `${BASE}/programados/base-quincena/excel`);
    expect(excel.request.responseType).toBe('blob');
    excel.flush(new Blob(['x']));

    api.pagarProgramados({ quincena: '2026-11-15', ids: [7, 8], fecha_pago: '2026-11-15' }).subscribe();
    const pagar = http.expectOne(`${BASE}/programados/pagar`);
    expect(pagar.request.body).toEqual({ quincena: '2026-11-15', ids: [7, 8], fecha_pago: '2026-11-15' });
    pagar.flush({ ok: true });
  });

  it('arma la libranza con lo que hay en pantalla cuando el servidor no la entrega', () => {
    const panel: PanelPersona = {
      existe: true, numero_documento: '1099999001',
      persona: {
        nombre: 'ANA PEREZ', codigo: null, temporal: 'APOYO LABORAL', finca: 'FLORES LA ESPERANZA',
        centro_costo: 'FLORES LA ESPERANZA', ingreso: '2026-03-02', ingreso_texto: '2/03/2026', dias_trabajados: 254,
        activo: true, bloqueado: false, observacion_bloqueo: null,
        empresa: { clave: 'APOYO', razon_social: 'APOYO LABORAL TS SAS', nit: '900814587' },
      },
    };
    const creada = {
      ok: true, id: 1, codigo_autorizacion: 'MER-261111-0001', tipo_operacion: 'MERCADO', estado: 'PENDIENTE',
      monto: 150000, cuotas: 3, observacion: 'Bicicleta', forma_pago: null, autorizado_por: 'Laura Gómez',
      autorizado_en: '2026-11-11T15:00:00Z', vence_en: null, cupo_restante: 650000, con_excepcion_de_rol: false,
      advertencias: [],
    } as AutorizacionCreada;

    const datos = libranzaDesdeAutorizacion(panel, creada, 'SOACHA');
    expect(datos.codigo).toBe('MER-261111-0001');
    expect(datos.empresa.clave).toBe('APOYO');
    expect(datos.persona).toEqual({
      nombre: 'ANA PEREZ', numero_documento: '1099999001', fecha_ingreso: '2026-03-02', centro_costo: 'FLORES LA ESPERANZA',
    });
    expect(datos.monto).toBe(150000);
    expect(datos.cuotas).toBe(3);
    expect(datos.sede).toBe('SOACHA');
    expect(datos.observacion).toBe('Bicicleta');
  });

  it('cupo descontando lo comprado sin reflejar: manda el servidor, y si no, la resta simple (nunca negativa)', () => {
    const cupo = (c: Partial<CupoPanel>) => ({ cupo_disponible: 600000, ejecutado_sin_reflejar: 0, ...c }) as CupoPanel;
    expect(cupoDescontandoEjecutado(null)).toBeNull();
    expect(cupoDescontandoEjecutado(cupo({}))).toBeNull();                                         // nada comprado
    expect(cupoDescontandoEjecutado(cupo({ ejecutado_sin_reflejar: 30000 }))).toBe(570000);
    expect(cupoDescontandoEjecutado(cupo({ ejecutado_sin_reflejar: 700000 }))).toBe(0);
    expect(cupoDescontandoEjecutado(cupo({ ejecutado_sin_reflejar: 30000, cupo_descontando_ejecutado: 500000 }))).toBe(500000);
    // Si ya resta del cupo, el cupo viene descontado: no aplica.
    expect(cupoDescontandoEjecutado(cupo({ ejecutado_sin_reflejar: 30000, ejecutado_sin_reflejar_resta_cupo: true }))).toBeNull();
  });

  it('un 2xx solo es «hecho» si trae id real y cuadra con lo enviado', () => {
    const enviado: SolicitudAutorizacion = { numero_documento: '100', tipo_operacion: 'MERCADO', monto: 150000, cuotas: 2 };
    const bien = { ok: true, id: 7, codigo_autorizacion: 'MER-1', numero_documento: '100', tipo_operacion: 'MERCADO', monto: 150000, cuotas: 2 };
    expect(esAutorizacionCreada(bien, enviado)).toBeTrue();
    expect(esAutorizacionCreada({ ...bien, id: null }, enviado)).toBeFalse();              // Number(null) = 0 ya no pasa
    expect(esAutorizacionCreada({ ...bien, id: 0 }, enviado)).toBeFalse();
    expect(esAutorizacionCreada({ ...bien, monto: 15000 }, enviado)).toBeFalse();
    expect(esAutorizacionCreada({ ...bien, monto: null }, enviado)).toBeFalse();
    expect(esAutorizacionCreada({ ...bien, cuotas: 3 }, enviado)).toBeFalse();
    expect(esAutorizacionCreada({ ...bien, numero_documento: '200' }, enviado)).toBeFalse();
    expect(esAutorizacionCreada({ ...bien, tipo_operacion: 'CALAMIDAD' }, enviado)).toBeFalse();
    expect(esAutorizacionCreada(null, enviado)).toBeFalse();
    expect(esIdValido('15')).toBeTrue();
    expect(esIdValido('')).toBeFalse();

    const ejec = { codigo_autorizacion: 'MER-1', valor_real: 120000 };
    const hecha = { ok: true, codigo_autorizacion: 'MER-1', monto_autorizado: 150000, monto_ejecutado: 120000 };
    expect(esEjecucionRealizada(hecha, ejec)).toBeTrue();
    expect(esEjecucionRealizada({ ...hecha, monto_ejecutado: 150000 }, ejec)).toBeFalse();
    expect(esEjecucionRealizada({ ...hecha, monto_autorizado: null }, ejec)).toBeFalse();
    expect(esEjecucionRealizada({ ...hecha, codigo_autorizacion: 'MER-2' }, ejec)).toBeFalse();
  });
});

/**
 * El interceptor global repite las lecturas que reciben 429 (límite del gateway). Las consultas con límite
 * de NEGOCIO por cuenta van marcadas con `SIN_REINTENTO_429`: su 429 `DEMASIADAS_CONSULTAS` llega una sola
 * vez (sin ~3 s de espera ni filas de más en el rastro) y la pantalla muestra los minutos.
 */
describe('AutorizacionesApi · 429 de negocio con el interceptor de reintento real', () => {
  let api: AutorizacionesApi;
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
    api = TestBed.inject(AutorizacionesApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    jasmine.clock().uninstall();
  });

  const casos: { nombre: string; llamar: () => any; url: string }[] = [
    { nombre: 'validar comprobante', llamar: () => api.validarComprobante('MER-261111-0007'),
      url: `${BASE}/autorizaciones/por-codigo/MER-261111-0007/validacion` },
    { nombre: 'libranza por id', llamar: () => api.libranza(10000700), url: `${BASE}/autorizaciones/10000700/libranza` },
    { nombre: 'libranza por código', llamar: () => api.libranzaPorCodigo('MER-261111-0007'),
      url: `${BASE}/autorizaciones/por-codigo/MER-261111-0007/libranza` },
    { nombre: 'detalle de ejecución por número', llamar: () => api.autorizacionParaEjecutar('MER-261111-0007'),
      url: `${BASE}/ejecucion/autorizaciones/MER-261111-0007` },
  ];

  for (const caso of casos) {
    it(`${caso.nombre}: el 429 DEMASIADAS_CONSULTAS llega UNA sola vez y trae los minutos`, () => {
      const errores: unknown[] = [];
      caso.llamar().subscribe({ error: (e: unknown) => errores.push(e) });
      const req = http.expectOne(caso.url);
      expect(req.request.context.get(SIN_REINTENTO_429)).toBeTrue();
      req.flush(CUERPO_429, { status: 429, statusText: 'Too Many Requests' });
      jasmine.clock().tick(20000);                       // más que cualquier espera del interceptor
      http.expectNone(caso.url);                          // no hubo segundo intento
      expect(errores.length).toBe(1);
      expect(errores[0] instanceof HttpErrorResponse).toBeTrue();
      expect(leerErrorApi(errores[0]).mensaje).toBe('Hiciste muchas consultas seguidas. Intenta de nuevo en 9 minutos.');
    });
  }

  it('control: una lectura SIN la marca (el panel) sí se repite tras un 429 del gateway', () => {
    const recibidos: unknown[] = [];
    api.panel('1099999001', 'MERCADO').subscribe({ next: r => recibidos.push(r) });
    const url = `${BASE}/personas/1099999001/panel`;
    const primera = http.expectOne(r => r.url === url);
    expect(primera.request.context.get(SIN_REINTENTO_429)).toBeFalse();
    primera.flush(null, { status: 429, statusText: 'Too Many Requests' });
    jasmine.clock().tick(20000);
    http.expectOne(r => r.url === url).flush({ existe: true, numero_documento: '1099999001' });
    expect(recibidos.length).toBe(1);
  });
});
