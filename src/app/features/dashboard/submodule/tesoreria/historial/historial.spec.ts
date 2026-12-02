import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { environment } from '@/environments/environment';
import { microtareas, movimientoDeEjemplo, paginaHistorial } from '../compartido/pruebas/datos-de-prueba';
import { HistorialTesoreria } from './historial';
import { MovimientoHistorial, PaginaHistorial } from './servicios/historial-api';

const RAIZ = `${environment.apiUrl}/gestion_tesoreria/v2`;
const URL_HISTORIAL = `${RAIZ}/historial`;
const URL_FILTROS = `${RAIZ}/historial/filtros`;
const URL_EXCEL = `${RAIZ}/historial/excel`;
const URL_LIBRANZA = (id: number) => `${RAIZ}/autorizaciones/${id}/libranza`;
const CLAVE_COLUMNAS = 'tesoreria-historial:columnas-opcionales';

describe('HistorialTesoreria (historial simple: cédula, fechas, estado y Excel)', () => {
  let fixture: ComponentFixture<HistorialTesoreria>;
  let pantalla: HistorialTesoreria;
  let http: HttpTestingController;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const peticion = (): TestRequest => http.expectOne(r => r.url === URL_HISTORIAL);
  const campo = <T extends HTMLElement>(id: string): T => raiz().querySelector(`#${id}`) as T;

  const dosFilas = (): MovimientoHistorial[] => [
    movimientoDeEjemplo(),
    movimientoDeEjemplo({
      id: 2, numero_documento: '1099999002', nombre: 'LUIS ROJAS', tipo_operacion: 'CALAMIDAD', concepto: 'Dinero Autorizacion',
      monto_autorizado: 250000, monto_ejecutado: null, estado: 'PENDIENTE', ejecutado_por: null, ejecutado_en: null,
      cuotas: 4, observacion: 'Calamidad doméstica', codigo_autorizacion: 'CAL-261111-0001', codigo_ejecucion: null, origen: null,
    }),
  ];

  /** Crea la pantalla y responde lo único que pide al abrir: la primera página (ya no pide listas de filtro). */
  const crear = (respuesta: PaginaHistorial = paginaHistorial(dosFilas(), 30493, { monto_autorizado: 4123456000, monto_ejecutado: 3987654000 })) => {
    fixture = TestBed.createComponent(HistorialTesoreria);
    pantalla = fixture.componentInstance;
    http.expectNone(URL_FILTROS);
    const primera = peticion();
    primera.flush(respuesta);
    fixture.detectChanges();
    return primera;
  };

  /** Elige un estado en la lista «Estado» como lo haría la persona. */
  const elegirEstado = (valor: string) => {
    const lista = campo<HTMLSelectElement>('hist-estado');
    lista.value = valor;
    lista.dispatchEvent(new Event('change'));
  };

  const responder = (items = dosFilas(), total = items.length) => {
    const req = peticion();
    req.flush(paginaHistorial(items, total));
    fixture.detectChanges();
    return req;
  };

  beforeEach(async () => {
    localStorage.removeItem(CLAVE_COLUMNAS);
    TestBed.configureTestingModule({
      imports: [HistorialTesoreria],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
      ],
    });
    await TestBed.compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
    localStorage.removeItem(CLAVE_COLUMNAS);
  });

  // ── Carga inicial ─────────────────────────────────────────────────────────────────────────────

  it('al abrir pide la primera página sin filtros: todas las personas, sin recortar por quien consulta', () => {
    const req = crear();
    expect(req.request.method).toBe('GET');
    // Ni cédula, ni usuario que autoriza, ni fechas: el servidor devuelve lo de todas las personas.
    expect(req.request.params.keys().sort()).toEqual(['pagina', 'por_pagina']);
    expect(req.request.params.get('pagina')).toBe('0');
    expect(req.request.params.get('por_pagina')).toBe('50');

    expect(pantalla.total()).toBe(30493);
    expect(pantalla.filas().length).toBe(2);
    expect(texto()).toContain('Sin filtros: todas las personas y todas las fechas');
    expect(texto()).toContain('ANA MARIA PEREZ GOMEZ');
    expect(texto()).toContain('LUIS ROJAS');
  });

  it('R4 (Nathalia, 13-nov): solo cédula o nombre, desde, hasta, estado, «Actualizar» y «Descargar Excel»', () => {
    crear();
    const ids = Array.from(raiz().querySelectorAll('form.tes-filtros label')).map(l => l.getAttribute('for'));
    expect(ids).toEqual(['hist-texto', 'hist-desde', 'hist-hasta', 'hist-estado']);
    expect(Array.from(raiz().querySelectorAll('form.tes-filtros label')).map(l => l.textContent?.trim()))
      .toEqual(['Cédula o nombre', 'Desde', 'Hasta', 'Estado']);
    expect(Array.from(campo<HTMLSelectElement>('hist-estado').options).map(o => [o.value, o.textContent?.trim()])).toEqual([
      ['', 'Todos'], ['PENDIENTE', 'Pendiente'], ['EJECUTADA', 'Ejecutada'], ['ANULADA', 'Anulada'],
    ]);
    expect(campo<HTMLSelectElement>('hist-estado').value).toBe('');
    const botones = Array.from(raiz().querySelectorAll('.tsr-cabecera .tsr-acciones > *')).map(b => (b.textContent ?? '').replace(/\s+/g, ' ').trim());
    expect(botones).toEqual(['refresh Actualizar', 'download Descargar Excel']);

    // Lo que salió de la pantalla.
    expect(raiz().querySelector('app-tes-mini-tablero')).toBeNull();
    expect(raiz().querySelector('.tsr-cifras, .tes-totales')).toBeNull();
    for (const id of ['hist-temporal', 'hist-sede', 'hist-autorizador', 'hist-sin-ejecutar', 'hist-nota-excel']) {
      expect(campo(id)).withContext(id).toBeNull();
    }
    expect(raiz().querySelector('a[href*="informes"]')).toBeNull();
    // Ni botones de concepto ni de estado ni atajos de fecha (las únicas «chips» son las de «Más columnas»).
    const chips = Array.from(raiz().querySelectorAll('.tes-chip')).map(c => (c.textContent ?? '').replace(/\s+/g, ' ').trim());
    expect(chips).toEqual(['add Sede', 'add Código', 'add Origen', 'add Recibió']);
    expect(raiz().querySelector('[aria-label="Atajos de fecha"], [aria-label="Concepto"], [aria-label="Estado"]')).toBeNull();
    expect(texto()).not.toContain('Autorizados sin ejecutar');
    expect(texto()).not.toContain('Este mes');
  });

  it('es una tabla con las columnas pedidas y una fila por movimiento (no tarjetas sueltas)', () => {
    crear();
    expect(raiz().querySelector('app-tabla-estandar')).not.toBeNull();
    expect(pantalla.columnas().map(c => c.header)).toEqual([
      'Cédula', 'Nombre', 'Fecha y hora', 'Concepto', 'Valor autorizado', 'Valor ejecutado', 'Estado',
      'Autorizado por', 'Ejecutado por', 'Cuotas', 'Observación', 'Temporal',
    ]);
    const t = texto();
    expect(t).toContain('ANA MARIA PEREZ GOMEZ');
    expect(t).toContain('1099999002');
    expect(t).toContain('$ 150.000');
    expect(t).toContain('$ 142.500');
    // Observación solo se pinta en pantallas anchas: se comprueba por la columna, no por el ancho del navegador de pruebas.
    expect(pantalla.columnas().find(c => c.id === 'observacion')!.valor(pantalla.filas()[1])).toBe('Calamidad doméstica');
    // El histórico sin tipo propio enseña el tipo deducido y, debajo, el concepto tal como se guardó.
    expect(t).toContain('Calamidad');
    expect(t).toContain('Dinero Autorizacion');
  });

  it('la fecha se entrega a la tabla como hora de reloj de Bogotá y el dinero como número', () => {
    crear();
    const [fila] = pantalla.filas();
    const columna = (id: string) => pantalla.columnas().find(c => c.id === id)!;
    expect(columna('autorizado_en').valor(fila)).toBe('2026-11-11T18:05:00');
    expect(columna('autorizado_en').formato!(fila)).toMatch(/^11\/11\/2026 6:05/);
    expect(columna('monto_autorizado').valor(fila)).toBe(150000);
    expect(columna('monto_autorizado').copiaTexto!(fila)).toBe('150000');
    expect(columna('monto_ejecutado').formato!(pantalla.filas()[1])).toBe('—');
    expect(columna('estado').badge!(fila)).toEqual({ texto: 'Ejecutada', tono: 'ok' });
  });

  // ── Filtros ───────────────────────────────────────────────────────────────────────────────────

  it('cada filtro va al servidor en snake_case y vuelve a la primera página', () => {
    crear();
    pantalla.paginar({ pagina: 4, porPagina: 50 });
    responder();

    const entrada = campo<HTMLInputElement>('hist-texto');
    entrada.value = '  perez ';
    entrada.dispatchEvent(new Event('input'));
    pantalla.buscarYa();
    let p = responder().request.params;
    expect(p.get('q')).toBe('perez');
    expect(p.get('pagina')).toBe('0');

    pantalla.ponerDesde('2026-11-01');
    responder();
    pantalla.ponerHasta('2026-11-11');
    responder();
    elegirEstado('EJECUTADA');
    p = responder().request.params;

    expect(p.get('q')).toBe('perez');
    expect(p.get('desde')).toBe('2026-11-01');
    expect(p.get('hasta')).toBe('2026-11-11');
    expect(p.get('estado')).toBe('EJECUTADA');
    expect(p.get('pagina')).toBe('0');
    expect(p.keys().sort()).toEqual(['desde', 'estado', 'hasta', 'pagina', 'por_pagina', 'q']);
    expect(pantalla.filtrosPuestos()).toBe(4);
    expect(texto()).toContain('4 filtros puestos');

    // «Todos» quita el estado.
    elegirEstado('');
    p = responder().request.params;
    expect(p.has('estado')).toBeFalse();
    expect(pantalla.filtrosPuestos()).toBe(3);

    elegirEstado('ANULADA');
    responder();
    pantalla.limpiarFiltros();
    p = responder().request.params;
    expect(p.keys().sort()).toEqual(['pagina', 'por_pagina']);
    expect(campo<HTMLInputElement>('hist-texto').value).toBe('');
    expect(campo<HTMLSelectElement>('hist-estado').value).toBe('');
    expect(pantalla.filtrosPuestos()).toBe(0);
  });

  it('«Pendiente» es la base de autorizados sin ejecutar: conserva fechas y persona, y el Excel baja eso', async () => {
    crear();
    pantalla.ponerDesde('2026-11-01');
    responder();
    elegirEstado('PENDIENTE');
    const req = responder(dosFilas(), 3521);
    expect(req.request.params.get('estado')).toBe('PENDIENTE');
    expect(req.request.params.get('desde')).toBe('2026-11-01');

    spyOn(pantalla, 'guardarArchivo');
    const descarga = pantalla.descargarExcel();
    const excel = http.expectOne(r => r.url === URL_EXCEL);
    expect(excel.request.params.get('estado')).toBe('PENDIENTE');
    expect(excel.request.params.get('desde')).toBe('2026-11-01');
    excel.flush(new Blob(['PK']));
    await descarga;
  });

  it('mientras se teclea espera un momento antes de consultar', () => {
    crear();
    jasmine.clock().install();
    try {
      pantalla.alEscribirTexto('10999');
      pantalla.alEscribirTexto('1099999001');
      jasmine.clock().tick(399);
      http.expectNone(r => r.url === URL_HISTORIAL);
      jasmine.clock().tick(2);
      expect(peticion().request.params.get('q')).toBe('1099999001');
    } finally {
      jasmine.clock().uninstall();
    }
    // Una sola consulta por las dos pulsaciones.
    http.expectNone(r => r.url === URL_HISTORIAL);
  });

  it('con «desde» posterior a «hasta» avisa junto a las fechas y no consulta', () => {
    crear();
    pantalla.ponerDesde('2026-11-12');
    responder();
    pantalla.ponerHasta('2026-11-01');
    fixture.detectChanges();
    http.expectNone(r => r.url === URL_HISTORIAL);
    expect(texto()).toContain('La fecha «desde» no puede ser posterior a «hasta».');
  });

  it('abre ya filtrado cuando el enlace trae la persona y el concepto; el concepto se ve y se puede quitar', () => {
    const ruta = TestBed.inject(ActivatedRoute);
    spyOnProperty(ruta.snapshot, 'queryParamMap', 'get').and.returnValue(
      convertToParamMap({ documento: '1099999001', tipo_operacion: 'mercado,feria', desde: '2026-11-01', hasta: 'ayer' }));
    fixture = TestBed.createComponent(HistorialTesoreria);
    pantalla = fixture.componentInstance;
    const p = peticion();
    expect(p.request.params.get('q')).toBe('1099999001');
    expect(p.request.params.get('tipo_operacion')).toBe('MERCADO,FERIA');
    expect(p.request.params.get('desde')).toBe('2026-11-01');
    expect(p.request.params.has('hasta')).toBeFalse();
    p.flush(paginaHistorial([movimientoDeEjemplo()]));
    fixture.detectChanges();
    expect(campo<HTMLInputElement>('hist-texto').value).toBe('1099999001');
    // El concepto no tiene casilla: se dice en una línea, para que nadie crea que ve todo.
    const linea = (campo('hist-filtros-enlace').textContent ?? '').replace(/\s+/g, ' ');
    expect(linea).toContain('También filtrado por lo que traía el enlace: Concepto: Mercado, Feria.');
    expect(pantalla.filtrosPuestos()).toBe(3);

    (campo('hist-filtros-enlace').querySelector('button') as HTMLButtonElement).click();
    const q = responder().request.params;
    expect(q.has('tipo_operacion')).toBeFalse();
    expect(q.get('q')).toBe('1099999001');
    expect(q.get('desde')).toBe('2026-11-01');
    expect(campo('hist-filtros-enlace')).toBeNull();
  });

  // ── Página y orden ────────────────────────────────────────────────────────────────────────────

  it('paginar y ordenar se piden al servidor; ordenar vuelve a la primera página', () => {
    crear();
    pantalla.paginar({ pagina: 3, porPagina: 100 });
    let p = responder().request.params;
    expect(p.get('pagina')).toBe('3');
    expect(p.get('por_pagina')).toBe('100');
    expect(p.has('orden')).toBeFalse();

    pantalla.ordenar({ columna: 'monto_autorizado', direccion: 'desc' });
    p = responder().request.params;
    expect(p.get('orden')).toBe('monto_autorizado,desc');
    expect(p.get('pagina')).toBe('0');
    expect(p.get('por_pagina')).toBe('100');

    pantalla.ordenar(null);
    expect(responder().request.params.has('orden')).toBeFalse();
  });

  it('si el servidor no ordena por esa columna, quita el orden, lo dice y vuelve a pedir', () => {
    crear();
    pantalla.ordenar({ columna: 'temporal', direccion: 'asc' });
    peticion().flush(
      { ok: false, codigo: 'ORDEN_INVALIDO', error: 'No se puede ordenar por «temporal».' },
      { status: 400, statusText: 'Bad Request' });
    const reintento = responder();
    expect(reintento.request.params.has('orden')).toBeFalse();
    expect(pantalla.error()).toBeNull();
    expect(texto()).toContain('No se puede ordenar por esa columna');
    expect(pantalla.filas().length).toBe(2);
  });

  it('una respuesta vieja que llega tarde no pisa a la última consulta', () => {
    crear();
    elegirEstado('PENDIENTE');
    const vieja = peticion();
    elegirEstado('ANULADA');
    expect(vieja.cancelled).toBeTrue();
    const nueva = peticion();
    nueva.flush(paginaHistorial([movimientoDeEjemplo({ id: 9, nombre: 'SOLO ANULADA', estado: 'ANULADA' })], 1));
    fixture.detectChanges();
    expect(pantalla.filas().map(f => f.nombre)).toEqual(['SOLO ANULADA']);
    expect(pantalla.vigentes().estado).toBe('ANULADA');
  });

  // ── Estados de carga, vacío y error ───────────────────────────────────────────────────────────

  it('sin resultados lo dice y no deja descargar', () => {
    crear(paginaHistorial([], 0));
    expect(texto()).toContain('No hay movimientos con estos filtros.');
    expect(pantalla.puedeDescargar()).toBeFalse();
    expect(campo<HTMLButtonElement>('hist-excel').disabled).toBeTrue();
  });

  it('si el historial no carga muestra el mensaje del servidor y deja reintentar', () => {
    fixture = TestBed.createComponent(HistorialTesoreria);
    pantalla = fixture.componentInstance;
    peticion().flush({ ok: false, codigo: 'FILTRO_INVALIDO', error: 'Un filtro de texto no puede pasar de 120 caracteres.' },
      { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();

    expect(texto()).toContain('No se pudo cargar el historial');
    expect(texto()).toContain('Un filtro de texto no puede pasar de 120 caracteres.');
    expect(pantalla.filas()).toEqual([]);
    // Con el error a la vista no se enseña una tabla vacía que parezca «sin resultados».
    expect(raiz().querySelectorAll('section.tes-escondido').length).toBe(1);
    expect(raiz().querySelector('app-tabla-estandar')!.closest('section')!.classList.contains('tes-escondido')).toBeTrue();

    const reintentar = Array.from(raiz().querySelectorAll<HTMLButtonElement>('.tsr-alerta button'))
      .find(b => b.textContent?.includes('Reintentar'))!;
    reintentar.click();
    responder();
    expect(pantalla.error()).toBeNull();
    expect(pantalla.filas().length).toBe(2);
    expect(raiz().querySelectorAll('section.tes-escondido').length).toBe(0);
  });

  it('sin red se ve el error de conexión, no una tabla vacía sin explicación', () => {
    fixture = TestBed.createComponent(HistorialTesoreria);
    pantalla = fixture.componentInstance;
    peticion().error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    fixture.detectChanges();

    expect(pantalla.error()?.sinConexion).toBeTrue();
    expect(texto()).toContain('Sin conexión');
    expect(texto()).toContain('No hay conexión con el servidor');
  });

  it('los montos atípicos se resaltan en su fila (ya no hay sumas arriba que expliquen)', () => {
    crear(paginaHistorial(
      [movimientoDeEjemplo({ id: 7, monto_autorizado: 999999999999.99, atipica: true })], 1,
      { monto_autorizado: 0, monto_ejecutado: 0, atipicas: 3 }));
    expect(texto()).not.toContain('Hay 3 movimientos con un monto imposible');
    expect(pantalla.claseFila(pantalla.filas()[0])).toBe('te-fila--alerta');
    expect(pantalla.claseFila(movimientoDeEjemplo({ estado: 'ANULADA' }))).toBe('te-fila--atenuada');
    expect(raiz().querySelector('.hist-atipica')?.getAttribute('title')).toBe('Monto atípico (error de digitación): no suma en los informes');
  });

  // ── Excel ─────────────────────────────────────────────────────────────────────────────────────

  it('hay un solo Excel: la tabla no ofrece el suyo de la página visible', () => {
    crear();
    expect(raiz().querySelector('app-tabla-estandar .te-btn--excel')).toBeNull();
    expect(campo<HTMLButtonElement>('hist-excel').disabled).toBeFalse();
    expect((campo('hist-excel').textContent ?? '').trim()).toContain('Descargar Excel');
  });

  it('«Descargar Excel» pide al servidor TODO lo filtrado con los filtros y el orden de la pantalla', async () => {
    crear();
    elegirEstado('EJECUTADA');
    responder(dosFilas(), 1200);
    pantalla.ordenar({ columna: 'nombre', direccion: 'asc' });
    responder(dosFilas(), 1200);
    // Lo escrito sin aplicar NO viaja: el Excel debe cuadrar con lo que se ve.
    pantalla.texto.set('a medio escribir');
    const guardar = spyOn(pantalla, 'guardarArchivo');

    const descarga = pantalla.descargarExcel();
    expect(pantalla.descargando()).toBeTrue();
    const req = http.expectOne(r => r.url === URL_EXCEL);
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.get('estado')).toBe('EJECUTADA');
    expect(req.request.params.get('orden')).toBe('nombre,asc');
    expect(req.request.params.has('q')).toBeFalse();
    expect(req.request.params.has('pagina')).toBeFalse();
    expect(req.request.params.has('por_pagina')).toBeFalse();
    const libro = new Blob(['PK-xlsx'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    req.flush(libro);
    await descarga;
    fixture.detectChanges();

    expect(guardar).toHaveBeenCalledTimes(1);
    expect(guardar.calls.mostRecent().args[0]).toBe(libro);
    expect(guardar.calls.mostRecent().args[1]).toMatch(/^historial_tesoreria_\d{8}-\d{4}\.xlsx$/);
    expect(pantalla.descargando()).toBeFalse();
    expect(texto()).toContain('Se descargó el Excel con los 1.200 registros del filtro.');
  });

  it('si el filtro pasa del tope del Excel muestra lo que dice el servidor y no guarda nada', async () => {
    crear();
    const guardar = spyOn(pantalla, 'guardarArchivo');
    const descarga = pantalla.descargarExcel();
    const cuerpo = { ok: false, codigo: 'DEMASIADAS_FILAS', error: 'El filtro trae 61200 filas y el Excel admite hasta 50000. Acota las fechas o los filtros.', total: 61200 };
    http.expectOne(r => r.url === URL_EXCEL)
      .flush(new Blob([JSON.stringify(cuerpo)], { type: 'application/json' }), { status: 400, statusText: 'Bad Request' });
    await descarga;
    fixture.detectChanges();

    expect(guardar).not.toHaveBeenCalled();
    expect(pantalla.errorDescarga()?.codigo).toBe('DEMASIADAS_FILAS');
    expect(texto()).toContain('Son demasiados registros para un solo Excel');
    expect(texto()).toContain('El filtro trae 61200 filas');
    expect(pantalla.descargando()).toBeFalse();
  });

  it('sin red la descarga falla a la vista', async () => {
    crear();
    const guardar = spyOn(pantalla, 'guardarArchivo');
    const descarga = pantalla.descargarExcel();
    http.expectOne(r => r.url === URL_EXCEL).error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    await descarga;
    fixture.detectChanges();
    expect(guardar).not.toHaveBeenCalled();
    expect(pantalla.errorDescarga()?.sinConexion).toBeTrue();
    expect(texto()).toContain('No se descargó el Excel');
  });

  // ── Columnas opcionales ───────────────────────────────────────────────────────────────────────

  it('sede, código y origen son columnas opcionales que se recuerdan', () => {
    crear();
    expect(pantalla.columnas().some(c => c.id === 'codigo_autorizacion')).toBeFalse();

    pantalla.alternarColumna('codigo_autorizacion');
    pantalla.alternarColumna('origen');
    fixture.detectChanges();
    expect(pantalla.columnas().map(c => c.header).slice(-2)).toEqual(['Código', 'Origen']);
    expect(JSON.parse(localStorage.getItem(CLAVE_COLUMNAS) ?? '[]')).toEqual(['codigo_autorizacion', 'origen']);
    expect(pantalla.columnas().find(c => c.id === 'codigo_autorizacion')!.valor(pantalla.filas()[0])).toBe('MER-261111-0007');
    // R4-T6: en la celda (plantilla) y en el formato va el ÚNICO código de ejecución: autorización + «-EJ», también
    // para una fila del escritorio con su código al azar (ese queda como referencia interna, no se pinta).
    const codigo = pantalla.columnas().find(c => c.id === 'codigo_autorizacion')!;
    const escritorio = { ...pantalla.filas()[0], codigo_autorizacion: '1Q1RFTJNE6', codigo_ejecucion: 'CAHVHI6YCY' };
    expect(codigo.formato!(escritorio)).toBe('1Q1RFTJNE6 · 1Q1RFTJNE6-EJ');
    const f0 = pantalla.filas()[0];
    if (f0.codigo_ejecucion) {
      expect(texto()).toContain(`${f0.codigo_autorizacion} · ${f0.codigo_autorizacion}-EJ`);
    }
    const origen = pantalla.columnas().find(c => c.id === 'origen')!;
    expect(origen.valor(pantalla.filas()[0])).toBe('MOSTRADOR');
    expect(origen.valor(pantalla.filas()[1])).toBe('Escritorio');

    // Al volver a abrir la pantalla siguen encendidas.
    fixture.destroy();
    crear();
    expect(pantalla.extras()).toEqual(['codigo_autorizacion', 'origen']);

    // Ocultar la columna por la que se ordenaba devuelve el orden por defecto.
    pantalla.ordenar({ columna: 'origen', direccion: 'asc' });
    responder();
    pantalla.alternarColumna('origen');
    expect(responder().request.params.has('orden')).toBeFalse();
  });

  // ── Detalle y libranza ────────────────────────────────────────────────────────────────────────

  it('desde una fila abre el detalle con ese movimiento', () => {
    crear();
    const abrir = spyOn(TestBed.inject(MatDialog), 'open').and.returnValue({ afterClosed: () => of(undefined) } as any);
    const [fila] = pantalla.filas();
    // El botón «Ver» lo pone la tabla estándar en cada fila porque la pantalla escucha `filaClick`.
    (raiz().querySelector('button.te-ver') as HTMLButtonElement).click();
    expect(abrir).toHaveBeenCalledTimes(1);
    const config = abrir.calls.mostRecent().args[1] as { data: { movimiento: MovimientoHistorial; puedeReimprimir: boolean } };
    expect(config.data.movimiento).toBe(fila);
    expect(config.data.puedeReimprimir).toBeTrue();
    http.expectNone(r => r.url === URL_HISTORIAL);
  });

  it('«ver todo lo de esta persona» deja solo el filtro de su cédula', () => {
    crear();
    elegirEstado('PENDIENTE');
    responder();
    spyOn(TestBed.inject(MatDialog), 'open').and.returnValue({ afterClosed: () => of('persona') } as any);
    pantalla.verDetalle(pantalla.filas()[1]);
    const p = responder().request.params;
    expect(p.get('q')).toBe('1099999002');
    expect(p.has('estado')).toBeFalse();
    expect(campo<HTMLInputElement>('hist-texto').value).toBe('1099999002');
    expect(campo<HTMLSelectElement>('hist-estado').value).toBe('');
  });

  it('reimprime la libranza con los datos del servidor y el generador de Autorizaciones', async () => {
    crear();
    const imprimir = spyOn(pantalla, 'imprimirLibranza').and.resolveTo();
    const [fila] = pantalla.filas();
    const datos = { codigo: 'MER-261111-0007', monto: 150000, cuotas: 2 };

    const reimpresion = pantalla.reimprimirLibranza(fila);
    expect(pantalla.imprimiendo()).toBe(fila.id);
    const req = http.expectOne(URL_LIBRANZA(fila.id));
    expect(req.request.method).toBe('GET');
    req.flush(datos);
    await reimpresion;

    expect(imprimir).toHaveBeenCalledOnceWith(datos as any);
    expect(pantalla.imprimiendo()).toBeNull();
    expect(pantalla.errorLibranza()).toBeNull();
  });

  it('desde el detalle también se reimprime, y si falla lo dice con el nombre de la persona', async () => {
    crear();
    const imprimir = spyOn(pantalla, 'imprimirLibranza').and.resolveTo();
    spyOn(TestBed.inject(MatDialog), 'open').and.returnValue({ afterClosed: () => of('libranza') } as any);
    const [fila] = pantalla.filas();
    pantalla.verDetalle(fila);
    http.expectOne(URL_LIBRANZA(fila.id)).flush(
      { ok: false, codigo: 'AUTORIZACION_NO_EXISTE', error: 'No se encontró la autorización.' },
      { status: 404, statusText: 'Not Found' });
    await microtareas(12);
    fixture.detectChanges();

    expect(imprimir).not.toHaveBeenCalled();
    expect(pantalla.imprimiendo()).toBeNull();
    expect(texto()).toContain('No se imprimió la libranza');
    expect(texto()).toContain('Libranza de ANA MARIA PEREZ GOMEZ: No se encontró la autorización.');
  });

  it('una autorización anulada no ofrece reimprimir la libranza', async () => {
    const anulada = movimientoDeEjemplo({ id: 5, estado: 'ANULADA', monto_ejecutado: null });
    crear(paginaHistorial([movimientoDeEjemplo(), anulada], 2));
    expect(pantalla.puedeReimprimir(anulada)).toBeFalse();
    expect(raiz().querySelectorAll('.hist-accion').length).toBe(1);
    await pantalla.reimprimirLibranza(anulada);
    http.expectNone(URL_LIBRANZA(5));
  });

  // ── Enlaces desde Inicio y alertas del servidor ──────────────────────────────────────────────

  it('el enlace desde Inicio trae sede, temporal y usuario que autoriza: se aplican, se ven y se quitan', () => {
    const ruta = TestBed.inject(ActivatedRoute);
    spyOnProperty(ruta.snapshot, 'queryParamMap', 'get').and.returnValue(convertToParamMap({
      desde: '2026-11-01', hasta: '2026-11-12', sede: 'ZIPAQUIRA_CENTRO', temporal: 'TU ALIANZA', autorizado_por: 'HEIDY TORRES', estado: 'PENDIENTE',
    }));
    const req = crear();
    expect(req.request.params.get('sede')).toBe('ZIPAQUIRA_CENTRO');
    expect(req.request.params.get('temporal')).toBe('TU ALIANZA');
    expect(req.request.params.get('autorizado_por')).toBe('HEIDY TORRES');
    expect(req.request.params.get('estado')).toBe('PENDIENTE');
    expect(campo<HTMLSelectElement>('hist-estado').value).toBe('PENDIENTE');
    const linea = (campo('hist-filtros-enlace').textContent ?? '').replace(/\s+/g, ' ');
    expect(linea).toContain('Sede: ZIPAQUIRA CENTRO · Temporal: TU ALIANZA · Autorizado por: HEIDY TORRES.');
    expect(pantalla.filtrosPuestos()).toBe(6);

    // «Quitar» deja fechas y estado; «Limpiar filtros» quita todo, también lo del enlace.
    pantalla.quitarFiltrosDelEnlace();
    const q = responder().request.params;
    expect(q.keys().sort()).toEqual(['desde', 'estado', 'hasta', 'pagina', 'por_pagina']);
    pantalla.limpiarFiltros();
    expect(responder().request.params.keys().sort()).toEqual(['pagina', 'por_pagina']);
  });

  it('si el último corte del enlace ya termina en punto, la línea no cierra con «..»', () => {
    const ruta = TestBed.inject(ActivatedRoute);
    spyOnProperty(ruta.snapshot, 'queryParamMap', 'get').and.returnValue(convertToParamMap({ sede: 'SOACHA', autorizado_por: 'HEIDY P.' }));
    crear();
    const linea = (campo('hist-filtros-enlace').textContent ?? '').replace(/\s+/g, ' ');
    expect(linea).toContain('Sede: SOACHA · Autorizado por: HEIDY P. Quitar');
    expect(linea).not.toContain('..');
  });

  it('el estado del enlace se toma si es uno de los tres (en minúsculas también); si no, «Todos»', () => {
    const ruta = TestBed.inject(ActivatedRoute);
    const enlace = spyOnProperty(ruta.snapshot, 'queryParamMap', 'get');
    enlace.and.returnValue(convertToParamMap({ estado: 'ejecutada' }));
    let req = crear();
    expect(req.request.params.get('estado')).toBe('EJECUTADA');
    expect(campo<HTMLSelectElement>('hist-estado').value).toBe('EJECUTADA');
    fixture.destroy();

    enlace.and.returnValue(convertToParamMap({ estado: 'VENCIDA' }));
    req = crear();
    expect(req.request.params.has('estado')).toBeFalse();
    expect(campo<HTMLSelectElement>('hist-estado').value).toBe('');
    expect(campo('hist-filtros-enlace')).toBeNull();
  });
});
