import { provideZonelessChangeDetection } from '@angular/core';
import {
  ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, flush as vaciarTemporizadores, tick,
} from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';

import { environment } from '@/environments/environment';
import { DetalleRetirado, PaginaLiquidaciones, RetiradoLiquidacion } from './retirados-api';
import {
  RetiradosConSaldo, SONDEO_LECTURA_MS, TEXTO_MODO_PRUEBA_RETIRADOS, sinEndpoint, textoDeCobertura, textoDeLosDescuentos,
  textoDelAvance, textoDelEstado, textoDespuesDelRetiro, totalConSigno,
} from './retirados-con-saldo';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/retirados/liquidaciones`;
const URL_EXCEL = `${BASE}/excel`;
const URL_LECTURA = `${BASE}/lectura`;
const URL_ACTUALIZAR = `${BASE}/actualizar`;

/** Datos inventados (no son personas reales). */
const fila = (o: Partial<RetiradoLiquidacion> = {}): RetiradoLiquidacion => ({
  clave: '1099999001', numero_documento: '1099999001', nombre: 'ANA PRUEBA RETIRO', empresa: 'TU ALIANZA SAS',
  centro_costo: 'FINCA DE PRUEBA SAS', fecha_retiro: '2026-11-01', concepto: 'Ret. 01 al 15 de Noviembre de 2026',
  plantilla: 'ALIANZA', total_a_pagar: -658874, neto_nomina: 339719, total_liquidacion: 266807,
  descuento_prestamos: 1265400, prestamo_mercado: 1265400, prestamo_efectivo: 0, saldo_anterior: 0, cuadra: true,
  descuentos: [{ concepto: 'Préstamo (Mercado)', valor: 1265400 }], descuentos_texto: 'Préstamo (Mercado) $1.265.400',
  enlace_pdf: 'https://drive.google.com/file/d/prueba/view', estado_nomina: 'RETIRADO', fecha_reingreso: null,
  saldo_por_descontar: 0, aviso: null, mercados_despues_retiro: 3, valor_despues_retiro: 450000, a_cobrar: 450000,
  proveedores: ['PROVEEDOR_UNO'], sacado_despues_liquidacion: 0, deuda_pendiente: 658874,
  ...o,
});

const dos = (): RetiradoLiquidacion[] => [
  fila(),
  fila({
    clave: 'X1234567', numero_documento: 'X1234567', nombre: null, empresa: 'APOYO LABORAL TS SAS', total_a_pagar: -120500,
    estado_nomina: 'REINGRESO', fecha_reingreso: '2026-11-10', saldo_por_descontar: 120500, enlace_pdf: null,
    aviso: 'Saldo de liquidación anterior por descontar: $120.500', mercados_despues_retiro: 0, valor_despues_retiro: 0, a_cobrar: 0,
    descuentos_texto: '', descuentos: [{ concepto: 'Préstamo (Efectivo)', valor: 300000 }],
  }),
];

const respuesta = (items = dos(), o: Partial<PaginaLiquidaciones> = {}): PaginaLiquidaciones => ({
  modo_prueba: true, items, total: items.length, pagina: 0, por_pagina: 50,
  resumen: {
    personas: 37, total_negativo: -9500000, deuda_pendiente: 9800000, mercados_despues_retiro: 40,
    valor_despues_retiro: 6000000, a_cobrar: 5100000, retirados: 30, reingresados: 7,
  },
  empresas: ['APOYO LABORAL TS SAS', 'TU ALIANZA SAS'],
  lectura: { estado: 'LISTA', terminada_en: '2026-11-30T02:10:00Z', poblacion: 4783, pendientes: 120, hechas: 120 },
  cobertura: { leidas: 4700, negativas: 37, sin_total: 0, no_disponibles: 0, suma_negativas: -9500000, ventana_dias: 365 },
  ...o,
});

describe('RetiradosConSaldo v2 (liquidaciones de retiro negativas)', () => {
  let fixture: ComponentFixture<RetiradosConSaldo>;
  let pantalla: RetiradosConSaldo;
  let http: HttpTestingController;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const porId = <T extends HTMLElement = HTMLElement>(id: string): T | null => raiz().querySelector<T>(`#${id}`);
  const peticion = (): TestRequest => http.expectOne(r => r.url === BASE);

  const crear = (r: PaginaLiquidaciones = respuesta()): TestRequest => {
    fixture = TestBed.createComponent(RetiradosConSaldo);
    pantalla = fixture.componentInstance;
    const primera = peticion();
    primera.flush(r);
    fixture.detectChanges();
    return primera;
  };

  const responder = (r: PaginaLiquidaciones = respuesta()): TestRequest => {
    const req = peticion();
    req.flush(r);
    fixture.detectChanges();
    return req;
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RetiradosConSaldo],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('al abrir pide los RETIRADOS y pinta letrero, resumen, cobertura y la tabla con el total a pagar en rojo', () => {
    const req = crear();
    expect(req.request.params.keys().sort()).toEqual(['estado', 'pagina', 'por_pagina']);
    expect(req.request.params.get('estado')).toBe('RETIRADO');
    expect(req.request.params.get('pagina')).toBe('0');

    expect(raiz().querySelector('app-tes-modo-prueba')).not.toBeNull();
    expect(texto()).toContain(TEXTO_MODO_PRUEBA_RETIRADOS);
    expect(texto()).toContain('cuenta de cobro a los proveedores');

    const resumen = (porId('rs-resumen')?.textContent ?? '').replace(/\s+/g, ' ');
    expect(resumen).toContain('37');
    expect(resumen).toContain('− $ 9.500.000');
    expect(resumen).toContain('$ 6.000.000');
    expect(resumen).toContain('40 mercados');
    expect(resumen).toContain('$ 5.100.000');
    expect(resumen).toContain('A cobrar a proveedores');
    expect(porId('rs-cobertura')?.textContent).toContain('Leídas 4.700 liquidaciones de los últimos 365 días; última lectura: 29/11/2026');

    // Pestañas con sus conteos (Todos = retirados + reingresados).
    expect(porId('rs-pestana-RETIRADO')?.getAttribute('aria-selected')).toBe('true');
    expect(porId('rs-pestana-RETIRADO')?.textContent).toContain('30');
    expect(porId('rs-pestana-REINGRESO')?.textContent).toContain('7');
    expect(porId('rs-pestana-TODOS')?.textContent).toContain('37');

    // Empresas del select: las de la respuesta.
    const opciones = Array.from(porId<HTMLSelectElement>('rs-empresa')!.options).map(o => o.value);
    expect(opciones).toEqual(['', 'APOYO LABORAL TS SAS', 'TU ALIANZA SAS']);

    // Tabla.
    expect(texto()).toContain('ANA PRUEBA RETIRO');
    expect(texto()).toContain('Sin nombre');
    const negativos = Array.from(raiz().querySelectorAll('.rs-negativo')).map(e => e.textContent?.trim());
    expect(negativos).toContain('− $ 658.874');
    expect(negativos).toContain('− $ 120.500');
    expect(texto()).toContain('Préstamo (Mercado) $1.265.400');
    expect(texto()).toContain('Préstamo (Efectivo) $ 300.000');
    expect(texto()).toContain('3 mercados · $ 450.000');
    expect(texto()).toContain('Reingresó el 10/11/2026');
    expect(raiz().querySelector('[title="Saldo de liquidación anterior por descontar: $120.500"]')).not.toBeNull();
    const pdf = raiz().querySelector<HTMLAnchorElement>('a.rs-pdf');
    expect(pdf?.href).toBe('https://drive.google.com/file/d/prueba/view');
    expect(pdf?.target).toBe('_blank');
    expect(pdf?.rel).toContain('noopener');
    expect(raiz().querySelectorAll('a.rs-pdf').length).toBe(1);   // la segunda no tiene PDF
    expect(porId<HTMLButtonElement>('rs-excel')!.disabled).toBeFalse();
  });

  it('las pestañas piden el estado al servidor y vuelven a la primera página', () => {
    crear();
    pantalla.paginar({ pagina: 3, porPagina: 50 });
    responder();

    porId<HTMLButtonElement>('rs-pestana-REINGRESO')!.click();
    const reingreso = responder().request.params;
    expect(reingreso.get('estado')).toBe('REINGRESO');
    expect(reingreso.get('pagina')).toBe('0');
    expect(porId('rs-pestana-REINGRESO')?.getAttribute('aria-selected')).toBe('true');
    expect(texto()).toContain('se descuenta en el nuevo contrato');

    porId<HTMLButtonElement>('rs-pestana-TODOS')!.click();
    expect(responder().request.params.get('estado')).toBe('TODOS');

    // Flechas del teclado entre pestañas.
    raiz().querySelector('[role="tablist"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(responder().request.params.get('estado')).toBe('RETIRADO');

    // La misma pestaña no vuelve a consultar.
    porId<HTMLButtonElement>('rs-pestana-RETIRADO')!.click();
    http.expectNone(r => r.url === BASE);
  });

  it('filtros: cédula o nombre con espera de 400 ms, empresa, fechas de retiro, orden, página y limpiar', fakeAsync(() => {
    crear();
    const campo = porId<HTMLInputElement>('rs-texto')!;
    campo.value = ' perez ';
    campo.dispatchEvent(new Event('input'));
    tick(399);
    http.expectNone(r => r.url === BASE);
    tick(1);
    expect(responder().request.params.get('q')).toBe('perez');

    const empresa = porId<HTMLSelectElement>('rs-empresa')!;
    empresa.value = 'TU ALIANZA SAS';
    empresa.dispatchEvent(new Event('change'));
    expect(responder().request.params.get('empresa')).toBe('TU ALIANZA SAS');

    pantalla.ponerDesde('2026-11-01');
    expect(responder().request.params.get('desde')).toBe('2026-11-01');
    // Al revés no se consulta y se dice qué corregir.
    pantalla.ponerHasta('2026-10-01');
    fixture.detectChanges();
    http.expectNone(r => r.url === BASE);
    expect(texto()).toContain('La fecha «desde» queda después de «hasta».');
    pantalla.ponerHasta('2026-11-30');
    const rango = responder().request.params;
    expect(rango.get('desde')).toBe('2026-11-01');
    expect(rango.get('hasta')).toBe('2026-11-30');
    expect(texto()).not.toContain('La fecha «desde» queda después de «hasta».');

    pantalla.paginar({ pagina: 2, porPagina: 100 });
    expect(responder().request.params.get('pagina')).toBe('2');
    pantalla.ordenar({ columna: 'a_cobrar', direccion: 'desc' });
    const p = responder().request.params;
    expect(p.get('orden')).toBe('a_cobrar,desc');
    expect(p.get('pagina')).toBe('0');
    expect(p.get('por_pagina')).toBe('100');
    expect(p.get('q')).toBe('perez');
    expect(p.get('estado')).toBe('RETIRADO');

    porId<HTMLButtonElement>('rs-limpiar')!.click();
    expect(responder().request.params.keys().sort()).toEqual(['estado', 'orden', 'pagina', 'por_pagina']);
    expect(porId('rs-limpiar')).toBeNull();

    vaciarTemporizadores();
    discardPeriodicTasks();
  }));

  it('si el servidor no ordena por esa columna (ORDEN_INVALIDO) vuelve al orden por defecto una vez', () => {
    crear();
    pantalla.ordenar({ columna: 'centro_costo', direccion: 'asc' });
    peticion().flush({ ok: false, codigo: 'ORDEN_INVALIDO', error: 'No se puede ordenar por centro_costo.' },
      { status: 400, statusText: 'Bad Request' });
    const otra = responder();
    expect(otra.request.params.has('orden')).toBeFalse();
    expect(pantalla.orden()).toBeNull();
    expect(pantalla.error()).toBeNull();
  });

  it('el Excel baja todo el filtro que está en pantalla, con el estado de la pestaña', async () => {
    crear();
    pantalla.cambiarEstado('REINGRESO');
    responder();
    pantalla.ponerEmpresa('TU ALIANZA SAS');
    responder();
    pantalla.texto.set('sin aplicar');
    const guardar = spyOn(pantalla, 'guardarArchivo');
    const descarga = pantalla.descargarExcel();
    const req = http.expectOne(r => r.url === URL_EXCEL);
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.get('estado')).toBe('REINGRESO');
    expect(req.request.params.get('empresa')).toBe('TU ALIANZA SAS');
    expect(req.request.params.has('q')).toBeFalse();
    expect(req.request.params.has('pagina')).toBeFalse();
    const libro = new Blob(['PK']);
    req.flush(libro);
    await descarga;
    expect(guardar.calls.mostRecent().args[0]).toBe(libro);
    expect(guardar.calls.mostRecent().args[1]).toMatch(/^retirados_con_saldo_\d{8}-\d{4}\.xlsx$/);
    expect(pantalla.errorDescarga()).toBeNull();
  });

  it('«Actualizar» lanza la lectura, muestra el avance cada 5 s, recarga al terminar y deja de consultar', fakeAsync(() => {
    crear();
    porId<HTMLButtonElement>('rs-actualizar')!.click();
    const lanzar = http.expectOne(URL_ACTUALIZAR);
    expect(lanzar.request.method).toBe('POST');
    lanzar.flush({ estado: 'EN_CURSO', iniciada_en: '2026-11-30T12:00:00Z', terminada_en: null, pendientes: 120, hechas: 40 });
    fixture.detectChanges();
    expect(porId('rs-avance')?.textContent).toContain('Leyendo liquidaciones: 40/120');
    expect(porId<HTMLButtonElement>('rs-actualizar')!.disabled).toBeTrue();
    expect(porId('rs-actualizar')?.textContent).toContain('Leyendo PDF…');

    tick(SONDEO_LECTURA_MS - 1);
    http.expectNone(URL_LECTURA);
    tick(1);
    http.expectOne(URL_LECTURA).flush({ estado: 'EN_CURSO', pendientes: 120, hechas: 80 });
    fixture.detectChanges();
    expect(porId('rs-avance')?.textContent).toContain('Leyendo liquidaciones: 80/120');

    tick(SONDEO_LECTURA_MS);
    http.expectOne(URL_LECTURA).flush({
      estado: 'LISTA', pendientes: 120, hechas: 120, terminada_en: '2026-11-30T12:05:00Z',
      cobertura: { leidas: 4740, negativas: 38, ventana_dias: 365 },
    });
    // Al terminar recarga la lista con los mismos filtros.
    const recarga = peticion();
    expect(recarga.request.params.get('estado')).toBe('RETIRADO');
    recarga.flush(respuesta(dos(), {
      lectura: { estado: 'LISTA', terminada_en: '2026-11-30T12:05:00Z' },
      cobertura: { leidas: 4740, negativas: 38, ventana_dias: 365 },
    }));
    fixture.detectChanges();
    expect(porId('rs-avance')).toBeNull();
    expect(porId('rs-cobertura')?.textContent).toContain('Leídas 4.740 liquidaciones');
    expect(porId<HTMLButtonElement>('rs-actualizar')!.disabled).toBeFalse();

    tick(SONDEO_LECTURA_MS * 4);
    http.expectNone(URL_LECTURA);   // terminó: ya no consulta más
    vaciarTemporizadores();
    discardPeriodicTasks();
  }));

  it('abierta con una lectura en curso sigue su avance, y deja de consultar al salir de la pantalla', fakeAsync(() => {
    crear(respuesta(dos(), { lectura: { estado: 'EN_CURSO', pendientes: 10, hechas: 2 } }));
    expect(porId('rs-avance')?.textContent).toContain('Leyendo liquidaciones: 2/10');
    tick(SONDEO_LECTURA_MS);
    http.expectOne(URL_LECTURA).flush({ estado: 'EN_CURSO', pendientes: 10, hechas: 5 });
    fixture.destroy();
    tick(SONDEO_LECTURA_MS * 4);
    http.expectNone(URL_LECTURA);
    vaciarTemporizadores();
    discardPeriodicTasks();
  }));

  it('sin el endpoint nuevo en el servidor (404/405/501) lo dice con calma, sin error rojo ni sondeo, y deshabilita Actualizar y Excel', fakeAsync(() => {
    const NOTA = 'La lista de liquidaciones negativas aún no está publicada en el servidor. Vuelve a intentarlo en unos minutos.';
    fixture = TestBed.createComponent(RetiradosConSaldo);
    pantalla = fixture.componentInstance;
    peticion().flush({ error: 'Not Found' }, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();

    const nota = porId('rs-no-publicado');
    expect(nota?.classList).toContain('info');
    expect((nota?.textContent ?? '').replace(/\s+/g, ' ')).toContain(NOTA);
    expect(raiz().querySelector('.tsr-alerta.critica')).toBeNull();
    expect(texto()).not.toContain('No se pudo cargar la lista');
    expect(pantalla.error()).toBeNull();
    expect(porId<HTMLButtonElement>('rs-actualizar')!.disabled).toBeTrue();
    expect(porId<HTMLButtonElement>('rs-excel')!.disabled).toBeTrue();
    expect(raiz().querySelectorAll('section.tsr-tarjeta.tes-escondido').length).toBe(1);   // la tabla, escondida
    pantalla.actualizar();
    http.expectNone(URL_ACTUALIZAR);
    tick(SONDEO_LECTURA_MS * 3);
    http.expectNone(URL_LECTURA);

    // 405 y 501 también son «aún no publicado».
    porId<HTMLButtonElement>('rs-reintentar-publicado')!.click();
    peticion().flush({}, { status: 405, statusText: 'Method Not Allowed' });
    fixture.detectChanges();
    expect(porId('rs-no-publicado')).not.toBeNull();
    porId<HTMLButtonElement>('rs-reintentar-publicado')!.click();
    peticion().flush({}, { status: 501, statusText: 'Not Implemented' });
    fixture.detectChanges();
    expect(porId('rs-no-publicado')).not.toBeNull();
    expect(raiz().querySelector('.tsr-alerta.critica')).toBeNull();

    // Ya publicado: la lista sale y los botones vuelven.
    porId<HTMLButtonElement>('rs-reintentar-publicado')!.click();
    responder();
    expect(porId('rs-no-publicado')).toBeNull();
    expect(texto()).toContain('ANA PRUEBA RETIRO');
    expect(porId<HTMLButtonElement>('rs-actualizar')!.disabled).toBeFalse();
    expect(porId<HTMLButtonElement>('rs-excel')!.disabled).toBeFalse();
    expect(raiz().querySelectorAll('.tes-escondido').length).toBe(0);
    vaciarTemporizadores();
    discardPeriodicTasks();
  }));

  it('si el avance de la lectura responde 404 deja de consultar en silencio, sin alerta', fakeAsync(() => {
    crear(respuesta(dos(), { lectura: { estado: 'EN_CURSO', pendientes: 10, hechas: 2 } }));
    tick(SONDEO_LECTURA_MS);
    http.expectOne(URL_LECTURA).flush({ error: 'Not Found' }, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    expect(porId('rs-error-lectura')).toBeNull();
    expect(porId('rs-avance')).toBeNull();
    expect(raiz().querySelector('.tsr-alerta.critica')).toBeNull();
    expect(pantalla.sondeando()).toBeFalse();
    tick(SONDEO_LECTURA_MS * 4);
    http.expectNone(URL_LECTURA);
    vaciarTemporizadores();
    discardPeriodicTasks();
  }));

  it('avisa si nunca se han leído los PDF o si la última lectura falló', () => {
    crear(respuesta([], { total: 0, lectura: { estado: 'NUNCA' }, cobertura: null }));
    expect(porId('rs-nunca')?.textContent).toContain('Aún no se han leído los PDF: usa «Actualizar»');
    expect(texto()).toContain('No hay liquidaciones de retiro con total negativo para este filtro.');
    expect(porId<HTMLButtonElement>('rs-excel')!.disabled).toBeTrue();

    pantalla.cargar();
    responder(respuesta(dos(), { lectura: { estado: 'FALLIDA', error: 'Drive no respondió.' } }));
    expect(porId('rs-nunca')).toBeNull();
    expect(porId('rs-fallida')?.textContent).toContain('Drive no respondió.');
  });

  it('con 403 explica que es solo para quien administra tesorería y no pinta la tabla', () => {
    fixture = TestBed.createComponent(RetiradosConSaldo);
    pantalla = fixture.componentInstance;
    peticion().flush({}, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(pantalla.sinPermiso()).toBeTrue();
    expect(texto()).toContain('Esta pantalla es solo para quien administra tesorería');
    expect(texto()).toContain('ver los retirados con saldo');
    expect(raiz().querySelector('app-tabla-estandar')).toBeNull();
  });

  it('sin red muestra el error con reintento y esconde la tabla sin destruirla', () => {
    crear();
    pantalla.cargar();
    peticion().error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    fixture.detectChanges();
    expect(texto()).toContain('Sin conexión');
    expect(raiz().querySelectorAll('section.tsr-tarjeta.tes-escondido').length).toBe(1);
    (Array.from(raiz().querySelectorAll<HTMLButtonElement>('.tsr-alerta button')).find(b => b.textContent?.includes('Reintentar'))!).click();
    responder();
    expect(pantalla.error()).toBeNull();
    expect(raiz().querySelectorAll('.tes-escondido').length).toBe(0);
  });

  it('«Ver detalle» trae el desglose y los mercados de la persona; se cierra; un 404 se explica', () => {
    crear();
    raiz().querySelector<HTMLButtonElement>('button.te-ver')!.click();
    fixture.detectChanges();
    expect(porId('rs-detalle')?.textContent).toContain('Cargando el detalle');
    const detalle: DetalleRetirado = {
      ...fila(),
      aviso: 'Si reingresa, se le descuenta $658.874.',
      mercados: [
        { id: 1, fecha: '2026-10-28T15:00:00Z', codigo_autorizacion: 'AUT-0001', codigo_ejecucion: 'EJ-0001', tipo: 'MERCADO',
          proveedor: 'PROVEEDOR_UNO', valor: 200000, a_cobrar: 0, despues_del_retiro: false, en_liquidacion: true },
        { id: 2, fecha: '2026-11-05T15:00:00Z', codigo_autorizacion: 'AUT-0002', codigo_ejecucion: 'EJ-0002', tipo: 'MERCADO',
          proveedor: 'PROVEEDOR_DOS', valor: 450000, a_cobrar: 450000, despues_del_retiro: true, en_liquidacion: false },
      ],
    };
    const req = http.expectOne(`${BASE}/1099999001`);
    expect(req.request.method).toBe('GET');
    req.flush(detalle);
    fixture.detectChanges();

    const panel = (porId('rs-detalle')?.textContent ?? '').replace(/\s+/g, ' ');
    expect(panel).toContain('ANA PRUEBA RETIRO');
    expect(panel).toContain('Neto de nómina');
    expect(panel).toContain('$ 339.719');
    expect(panel).toContain('Prestaciones');
    expect(panel).toContain('$ 266.807');
    expect(panel).toContain('Descuento de préstamos');
    expect(panel).toContain('$ 1.265.400');
    expect(panel).toContain('− $ 658.874');
    expect(porId('rs-cuadra')?.textContent).toContain('✓ Cuadra con el PDF');
    expect(panel).toContain('Si reingresa, se le descuenta $658.874.');
    expect(panel).toContain('Préstamo (Mercado)');
    expect(panel).toContain('PROVEEDOR_DOS');
    expect(panel).toContain('AUT-0002');
    expect(panel).toContain('EJ-0002');
    expect(panel).toContain('$ 450.000');
    expect(panel).toContain('Sí');
    expect(panel).toContain('No');
    expect(raiz().querySelectorAll('app-tabla-estandar').length).toBe(2);

    porId<HTMLButtonElement>('rs-cerrar-detalle')!.click();
    fixture.detectChanges();
    expect(porId('rs-detalle')).toBeNull();

    pantalla.verDetalle(fila({ numero_documento: '1099999002' }));
    http.expectOne(`${BASE}/1099999002`).flush(
      { ok: false, codigo: 'NO_ES_RETIRADO_CON_SALDO', error: 'Esa cédula no tiene una liquidación de retiro negativa leída.' },
      { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    const error = (porId('rs-detalle')?.textContent ?? '').replace(/\s+/g, ' ');
    expect(error).toContain('No se pudo cargar el detalle');
    expect(error).toContain('Esa cédula no tiene una liquidación de retiro negativa leída.');
    expect(error).toContain('Reintentar');
  });

  it('funciones puras: estado, después del retiro, total con signo, descuentos, avance y cobertura', () => {
    expect(textoDelEstado({ estado_nomina: 'RETIRADO', fecha_reingreso: null })).toBe('Retirado');
    expect(textoDelEstado({ estado_nomina: 'REINGRESO', fecha_reingreso: '2026-11-10' })).toBe('Reingresó el 10/11/2026');
    expect(textoDelEstado({ estado_nomina: 'REINGRESO', fecha_reingreso: null })).toBe('Reingresó');

    expect(textoDespuesDelRetiro({ mercados_despues_retiro: 3, valor_despues_retiro: 450000 })).toBe('3 mercados · $ 450.000');
    expect(textoDespuesDelRetiro({ mercados_despues_retiro: 1, valor_despues_retiro: 80000 })).toBe('1 mercado · $ 80.000');
    expect(textoDespuesDelRetiro({ mercados_despues_retiro: 0, valor_despues_retiro: 0 })).toBe('Nada');
    expect(textoDespuesDelRetiro({ mercados_despues_retiro: null, valor_despues_retiro: null })).toBe('Nada');

    expect(totalConSigno(-658874)).toBe('− $ 658.874');
    expect(totalConSigno(0)).toBe('$ 0');
    expect(totalConSigno(1500)).toBe('$ 1.500');
    expect(totalConSigno(null)).toBe('—');

    expect(textoDeLosDescuentos({ descuentos_texto: ' Préstamo (Mercado) $1.265.400 ', descuentos: [] })).toBe('Préstamo (Mercado) $1.265.400');
    expect(textoDeLosDescuentos({ descuentos_texto: null, descuentos: [{ concepto: 'Casino', valor: 20000 }, { concepto: 'Fondo', valor: 5000 }] }))
      .toBe('Casino $ 20.000 · Fondo $ 5.000');
    expect(textoDeLosDescuentos({ descuentos_texto: '', descuentos: null })).toBe('—');

    expect(textoDelAvance({ estado: 'EN_CURSO', hechas: 1200, pendientes: 4783 })).toBe('Leyendo liquidaciones: 1.200/4.783');
    expect(textoDelAvance({ estado: 'EN_CURSO', hechas: 3 })).toBe('Leyendo liquidaciones: 3');

    expect(textoDeCobertura({ leidas: 4700, negativas: 37, ventana_dias: 365 }, { estado: 'LISTA', terminada_en: null }))
      .toBe('Leídas 4.700 liquidaciones de los últimos 365 días.');
    expect(textoDeCobertura({ leidas: 1, negativas: 1, ventana_dias: 365 }, null)).toBe('Leída 1 liquidación de los últimos 365 días.');
    expect(textoDeCobertura({ leidas: 10, negativas: 1, ventana_dias: 365 }, { estado: 'LISTA', terminada_en: '2026-11-30' }))
      .toBe('Leídas 10 liquidaciones de los últimos 365 días; última lectura: 30/11/2026.');
    expect(textoDeCobertura(null, null)).toBe('');

    expect(sinEndpoint({ estado: 404 })).toBeTrue();
    expect(sinEndpoint({ estado: 405 })).toBeTrue();
    expect(sinEndpoint({ estado: 501 })).toBeTrue();
    expect(sinEndpoint({ estado: 500 })).toBeFalse();
    expect(sinEndpoint({ estado: 0 })).toBeFalse();
    expect(sinEndpoint(null)).toBeFalse();
  });
});
