import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideEchartsCore } from 'ngx-echarts';

import { environment } from '@/environments/environment';
import { opcionesDeFiltro, tableroDeEjemplo } from '../compartido/pruebas/datos-de-prueba';
import { MiniTableroTesoreria } from '../compartido/mini-tablero/mini-tablero';
import { MiniTableroTesoreriaDoble } from '../compartido/mini-tablero/mini-tablero.doble';
import { TableroTesoreria } from '../compartido/servicios/informes-api';
import { rangoRapido } from '../compartido/utiles/rangos';
import { TarjetaGrafica } from './componentes/tarjeta-grafica/tarjeta-grafica';
import { InformesTesoreria, indicadoresDe } from './informes';

const RAIZ = `${environment.apiUrl}/gestion_tesoreria/v2`;
const URL_TABLERO = `${RAIZ}/informes/tablero`;
const URL_EXCEL = `${RAIZ}/informes/excel`;
const URL_FILTROS = `${RAIZ}/historial/filtros`;

describe('InformesTesoreria (tablero con filtros, gráficas y Excel consolidado)', () => {
  let fixture: ComponentFixture<InformesTesoreria>;
  let pantalla: InformesTesoreria;
  let http: HttpTestingController;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const peticion = (): TestRequest => http.expectOne(r => r.url === URL_TABLERO);
  const campo = <T extends HTMLElement>(id: string): T => raiz().querySelector(`#${id}`) as T;

  /** Crea la pantalla y responde lo que pide al abrir: listas de filtro y el tablero del mes. */
  const crear = (tablero: TableroTesoreria = tableroDeEjemplo()) => {
    fixture = TestBed.createComponent(InformesTesoreria);
    pantalla = fixture.componentInstance;
    http.expectOne(URL_FILTROS).flush(opcionesDeFiltro());
    const primera = peticion();
    primera.flush(tablero);
    fixture.detectChanges();
    return primera;
  };

  const responder = (tablero: TableroTesoreria = tableroDeEjemplo()) => {
    const req = peticion();
    req.flush(tablero);
    fixture.detectChanges();
    return req;
  };

  const sinMovimientos = (): TableroTesoreria => tableroDeEjemplo({
    kpis: {
      autorizado: { cantidad: 0, monto: 0 }, ejecutado: { cantidad: 0, monto: 0 }, pendiente: { cantidad: 0, monto: 0 },
      anulado: { cantidad: 0, monto: 0 }, personas: 0, ticket_promedio: 0, diferencia_ejecucion: 0, atipicas: 0,
    },
    por_tipo: [], serie_diaria: [], por_sede: [], por_autorizador: [], por_temporal: [], por_cuotas: [], top_personas: [],
  });

  beforeEach(async () => {
    const lienzo = {
      setOption: () => undefined, resize: () => undefined, dispose: () => undefined, isDisposed: () => false,
      on: () => undefined, off: () => undefined,
    };
    TestBed.configureTestingModule({
      imports: [InformesTesoreria],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    // ECharts de mentira: el dibujo real se comprueba en graficas.spec.ts.
    TestBed.overrideComponent(TarjetaGrafica, {
      set: { providers: [provideEchartsCore({ echarts: { init: () => lienzo } as any })] },
    });
    // El mini tablero de arriba pide su propio resumen: se prueba aparte (mini-tablero.spec.ts).
    TestBed.overrideComponent(InformesTesoreria, {
      remove: { imports: [MiniTableroTesoreria] },
      add: { imports: [MiniTableroTesoreriaDoble] },
    });
    await TestBed.compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  // ── Carga inicial ─────────────────────────────────────────────────────────────────────────────

  it('al abrir pide el tablero del mes en curso y pinta indicadores, gráficas y personas', () => {
    const mes = rangoRapido('mes');
    const req = crear();
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('desde')).toBe(mes.desde);
    expect(req.request.params.get('hasta')).toBe(mes.hasta);
    expect(req.request.params.keys().sort()).toEqual(['desde', 'hasta']);
    expect(pantalla.atajoActivo()).toBe('mes');

    const t = texto();
    // El rango rotulado es el que aplicó el servidor.
    expect(t).toContain('Del 01/11/2026 al 11/11/2026');
    expect(t).toContain('$ 52.345.000');
    expect(t).toContain('420 autorizaciones vigentes');
    expect(t).toContain('$ 48.100.000');
    expect(t).toContain('380 ejecuciones, por su valor real');
    expect(t).toContain('$ 3.400.000');
    expect(t).toContain('$ 845.000');
    expect(t).toContain('395');
    expect(t).toContain('$ 126.579');
    expect(t).toContain('Se consumió menos de lo autorizado');

    const titulos = Array.from(raiz().querySelectorAll('app-tes-tarjeta-grafica h2')).map(h => (h.textContent ?? '').replace(/\s+/g, ' ').trim());
    expect(titulos.map(x => x.split(' ').slice(1).join(' '))).toEqual([
      'Día a día', 'Por concepto', 'Por número de cuotas', 'Por sede', 'Quién autorizó', 'Por temporal',
    ]);
    expect(raiz().querySelectorAll('.tg-lienzo').length).toBe(6);

    const top = Array.from(raiz().querySelectorAll('.inf-top-fila')).map(f => (f.textContent ?? '').replace(/\s+/g, ' ').trim());
    expect(top.length).toBe(3);
    expect(top[0]).toContain('ANA MARIA PEREZ GOMEZ');
    expect(top[0]).toContain('1099999001 · 3 autorizaciones');
    expect(top[0]).toContain('$ 800.000');
    expect(top[2]).toContain('Sin nombre');
    expect(pantalla.topPersonas().map(f => f.porcentaje)).toEqual([100, 50, 31]);
  });

  it('las gráficas salen de lo que mandó el servidor', () => {
    crear();
    expect((pantalla.porTipo().opciones as any).xAxis.data).toEqual(['Mercado', 'Calamidad', 'Feria']);
    expect((pantalla.serieDiaria().opciones as any).xAxis.data.length).toBe(11);
    expect((pantalla.porSede().opciones as any).yAxis.data).toEqual(['SOACHA', 'ZIPAQUIRA CENTRO', 'Sin dato']);
    expect(pantalla.porCuotas().tabla.filas.length).toBe(3);
    expect(pantalla.porAutorizador().tabla.filas[0]).toEqual(['NATHALIA OVALLE', '300', '$ 40.000.000']);
    expect(pantalla.porTemporal().tabla.filas.length).toBe(2);
  });

  it('indicadoresDe explica cada cifra, también cuando se ejecutó por encima', () => {
    const k = tableroDeEjemplo().kpis;
    const porEncima = indicadoresDe({ ...k, diferencia_ejecucion: 250000, pendiente: { cantidad: 1, monto: 80000 }, anulado: { cantidad: 1, monto: 10000 } });
    expect(porEncima.map(i => i.etiqueta)).toEqual([
      'Autorizado', 'Ejecutado', 'Pendiente por ejecutar', 'Anulado', 'Personas', 'Ticket promedio', 'Diferencia al ejecutar',
    ]);
    expect(porEncima[2].nota).toBe('1 autorización sin ejecutar');
    expect(porEncima[2].clase).toBe('aviso');
    expect(porEncima[3].nota).toContain('1 anulada');
    expect(porEncima[6].valor).toBe('$ 250.000');
    expect(porEncima[6].nota).toBe('Se ejecutó por encima de lo autorizado');
    expect(porEncima[6].clase).toBe('aviso');

    const igual = indicadoresDe({ ...k, diferencia_ejecucion: 0, pendiente: { cantidad: 0, monto: 0 } });
    expect(igual[2].clase).toBe('');
    expect(igual[6].nota).toBe('Lo ejecutado coincide con lo autorizado');
    expect(indicadoresDe(k)[6].valor).toBe('$ 1.245.000');
  });

  // ── Filtros ───────────────────────────────────────────────────────────────────────────────────

  it('fechas, concepto, temporal y sede van al servidor en snake_case', () => {
    crear();
    pantalla.ponerDesde('2026-10-01');
    responder();
    pantalla.ponerHasta('2026-10-31');
    responder();
    pantalla.alternarTipo('MERCADO');
    responder();
    pantalla.alternarTipo('FERIA');
    responder();
    pantalla.ponerTemporal('APOYO LABORAL');
    responder();
    pantalla.ponerSede('ZIPAQUIRA_CENTRO');
    const p = responder(tableroDeEjemplo({ rango: { desde: '2026-10-01', hasta: '2026-10-31' } })).request.params;

    expect(p.get('desde')).toBe('2026-10-01');
    expect(p.get('hasta')).toBe('2026-10-31');
    expect(p.get('tipo_operacion')).toBe('MERCADO,FERIA');
    expect(p.get('temporal')).toBe('APOYO LABORAL');
    expect(p.get('sede')).toBe('ZIPAQUIRA_CENTRO');
    expect(p.has('documento')).toBeFalse();
    expect(texto()).toContain('Del 01/10/2026 al 31/10/2026 · Mercado, Feria · APOYO LABORAL · sede ZIPAQUIRA CENTRO');

    pantalla.alternarTipo('MERCADO');
    expect(responder().request.params.get('tipo_operacion')).toBe('FERIA');
  });

  it('pinta las temporales y sedes que manda el servidor, y los atajos de fecha', () => {
    crear();
    const opciones = (id: string) => Array.from(campo<HTMLSelectElement>(id).options).map(o => o.textContent?.trim());
    expect(opciones('inf-temporal')).toEqual(['Todas', 'APOYO LABORAL', 'TU ALIANZA']);
    expect(opciones('inf-sede')).toEqual(['Todas', 'FONTIBON', 'SOACHA', 'ZIPAQUIRA CENTRO']);

    const pasado = rangoRapido('mes_pasado');
    const boton = Array.from(raiz().querySelectorAll<HTMLButtonElement>('.tes-chip')).find(b => b.textContent?.trim() === 'Mes pasado')!;
    boton.click();
    const p = responder().request.params;
    expect(p.get('desde')).toBe(pasado.desde);
    expect(p.get('hasta')).toBe(pasado.hasta);
    expect(boton.getAttribute('aria-pressed')).toBe('true');
    // La casilla muestra DD/MM/AAAA (campo de fecha de tesorería); el filtro viaja como AAAA-MM-DD.
    const dmy = (d: string) => d.split('-').reverse().join('/');
    expect(campo<HTMLInputElement>('inf-desde').value).toBe(dmy(pasado.desde));
    expect(campo<HTMLInputElement>('inf-hasta').value).toBe(dmy(pasado.hasta));
  });

  it('filtra por persona desde el buscador, la deja a la vista y se puede quitar', () => {
    crear();
    expect(raiz().querySelector('app-buscador-persona')).not.toBeNull();

    pantalla.elegirPersona({ numero_documento: '1099999001', nombre: 'ANA MARIA PEREZ GOMEZ' } as any);
    const conPersona = responder();
    expect(conPersona.request.params.get('documento')).toBe('1099999001');
    expect(raiz().querySelector('app-buscador-persona')).toBeNull();
    expect((raiz().querySelector('.inf-persona')?.textContent ?? '')).toContain('ANA MARIA PEREZ GOMEZ');
    expect(texto()).toContain('ANA MARIA PEREZ GOMEZ (1099999001)');

    (raiz().querySelector('.inf-persona button') as HTMLButtonElement).click();
    expect(responder().request.params.has('documento')).toBeFalse();
    expect(raiz().querySelector('app-buscador-persona')).not.toBeNull();
  });

  it('tocar a alguien de «Personas con más valor» abre el informe solo de esa persona', () => {
    crear();
    (raiz().querySelectorAll('.inf-top-fila')[1] as HTMLButtonElement).click();
    const p = responder().request.params;
    expect(p.get('documento')).toBe('1099999002');
    expect(pantalla.persona()).toEqual({ documento: '1099999002', nombre: 'LUIS ROJAS' });
  });

  it('«Ver en el historial» lleva el mismo rango y los mismos filtros', () => {
    crear();
    pantalla.alternarTipo('CALAMIDAD');
    responder();
    pantalla.elegirPersona({ numero_documento: '1099999001', nombre: 'ANA' } as any);
    responder();
    expect(pantalla.enlaceHistorial()).toEqual({
      desde: '2026-11-01', hasta: '2026-11-11', documento: '1099999001', tipo_operacion: 'CALAMIDAD',
    });
    const enlace = raiz().querySelector('a.tsr-boton') as HTMLAnchorElement;
    expect(enlace.getAttribute('href')).toContain('/dashboard/tesoreria/historial?');
    expect(enlace.getAttribute('href')).toContain('documento=1099999001');
  });

  it('con «desde» posterior a «hasta» avisa y no consulta', () => {
    crear();
    pantalla.ponerDesde('2099-01-01');
    fixture.detectChanges();
    http.expectNone(r => r.url === URL_TABLERO);
    expect(texto()).toContain('La fecha «desde» no puede ser posterior a «hasta».');
  });

  it('una respuesta vieja que llega tarde no pisa a la última', () => {
    crear();
    pantalla.ponerTemporal('APOYO LABORAL');
    const vieja = peticion();
    pantalla.ponerTemporal('TU ALIANZA');
    expect(vieja.cancelled).toBeTrue();
    responder();
    expect(pantalla.vigentes().temporal).toBe('TU ALIANZA');
  });

  // ── Estados de carga, vacío y error ───────────────────────────────────────────────────────────

  it('mientras llega el primer tablero dice que está cargando', () => {
    fixture = TestBed.createComponent(InformesTesoreria);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    expect(texto()).toContain('Cargando el informe…');
    expect(pantalla.puedeDescargar()).toBeFalse();
    http.expectOne(URL_FILTROS).flush(opcionesDeFiltro());
    peticion().flush(tableroDeEjemplo());
    fixture.detectChanges();
    expect(texto()).not.toContain('Cargando el informe…');
  });

  it('sin movimientos en el rango lo dice, no pinta gráficas vacías y no deja descargar', () => {
    crear(sinMovimientos());
    expect(texto()).toContain('No hay movimientos de tesorería con estos filtros.');
    expect(raiz().querySelectorAll('app-tes-tarjeta-grafica').length).toBe(0);
    expect(campo<HTMLButtonElement>('inf-excel').disabled).toBeTrue();
    // Los indicadores sí se ven, en cero.
    expect(raiz().querySelectorAll('.tes-totales .tsr-cifra').length).toBe(7);
  });

  it('si el informe no carga muestra el mensaje del servidor y deja reintentar', () => {
    fixture = TestBed.createComponent(InformesTesoreria);
    pantalla = fixture.componentInstance;
    http.expectOne(URL_FILTROS).flush(opcionesDeFiltro());
    peticion().flush(
      { ok: false, codigo: 'RANGO_MUY_AMPLIO', error: 'El informe admite hasta 366 dias y el rango pedido tiene 400.', dias: 400 },
      { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();

    expect(texto()).toContain('El rango de fechas es demasiado amplio');
    expect(texto()).toContain('El informe admite hasta 366 dias y el rango pedido tiene 400.');
    expect(pantalla.tablero()).toBeNull();

    const reintentar = Array.from(raiz().querySelectorAll<HTMLButtonElement>('.tsr-alerta button'))
      .find(b => b.textContent?.includes('Reintentar'))!;
    reintentar.click();
    responder();
    expect(pantalla.error()).toBeNull();
    expect(texto()).toContain('$ 52.345.000');
  });

  it('sin red se ve el error de conexión y no quedan cifras viejas en pantalla', () => {
    crear();
    pantalla.ponerSede('SOACHA');
    peticion().error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    fixture.detectChanges();
    expect(pantalla.error()?.sinConexion).toBeTrue();
    expect(texto()).toContain('Sin conexión');
    expect(texto()).toContain('No hay conexión con el servidor. Revisa la red e inténtalo de nuevo.');
    expect(texto()).not.toContain('$ 52.345.000');
  });

  it('si fallan las listas de filtro el tablero sigue funcionando', () => {
    fixture = TestBed.createComponent(InformesTesoreria);
    pantalla = fixture.componentInstance;
    http.expectOne(URL_FILTROS).flush('', { status: 404, statusText: 'Not Found' });
    peticion().flush(tableroDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('$ 52.345.000');
    expect(pantalla.tiposDisponibles()).toEqual(['MERCADO', 'FERIA', 'CALAMIDAD', 'PROGRAMADO', 'OTRO']);
  });

  it('avisa de los montos atípicos que quedaron fuera de las cifras', () => {
    const t = tableroDeEjemplo();
    crear({ ...t, kpis: { ...t.kpis, atipicas: 3 } });
    expect(texto()).toContain('Hay 3 movimientos con un monto imposible');
  });

  // ── Excel consolidado ─────────────────────────────────────────────────────────────────────────

  it('el Excel consolidado se pide con los filtros de lo que está en pantalla', async () => {
    crear();
    pantalla.alternarTipo('MERCADO');
    responder();
    // Un cambio sin aplicar (rango al revés) no viaja al Excel.
    pantalla.desde.set('2027-01-01');
    const guardar = spyOn(pantalla, 'guardarArchivo');

    const descarga = pantalla.descargarExcel();
    expect(pantalla.descargando()).toBeTrue();
    const req = http.expectOne(r => r.url === URL_EXCEL);
    expect(req.request.method).toBe('GET');
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.get('tipo_operacion')).toBe('MERCADO');
    expect(req.request.params.get('desde')).toBe(rangoRapido('mes').desde);
    expect(req.request.params.get('hasta')).toBe(rangoRapido('mes').hasta);
    const libro = new Blob(['PK-xlsx']);
    req.flush(libro);
    await descarga;
    fixture.detectChanges();

    expect(guardar).toHaveBeenCalledOnceWith(libro, 'informe_tesoreria_2026-11-01_a_2026-11-11.xlsx');
    expect(pantalla.descargando()).toBeFalse();
    expect(texto()).toContain('Se descargó el Excel consolidado');
  });

  it('a quien no administra tesorería el servidor le niega el consolidado y la pantalla lo explica', async () => {
    crear();
    const guardar = spyOn(pantalla, 'guardarArchivo');
    const descarga = pantalla.descargarExcel();
    http.expectOne(r => r.url === URL_EXCEL)
      .flush(new Blob(['{}'], { type: 'application/json' }), { status: 403, statusText: 'Forbidden' });
    await descarga;
    fixture.detectChanges();

    expect(guardar).not.toHaveBeenCalled();
    expect(pantalla.errorDescarga()?.sinPermiso).toBeTrue();
    expect(texto()).toContain('El Excel consolidado es solo para quien administra tesorería');
    expect(texto()).toContain('Tu usuario no tiene permiso para hacer esto');
  });

  it('si el consolidado pasa del tope muestra lo que dice el servidor', async () => {
    crear();
    spyOn(pantalla, 'guardarArchivo');
    const descarga = pantalla.descargarExcel();
    const cuerpo = { ok: false, codigo: 'DEMASIADAS_FILAS', error: 'El filtro trae 61200 filas y el Excel admite hasta 50000. Acota las fechas o los filtros.' };
    http.expectOne(r => r.url === URL_EXCEL)
      .flush(new Blob([JSON.stringify(cuerpo)], { type: 'application/json' }), { status: 400, statusText: 'Bad Request' });
    await descarga;
    fixture.detectChanges();
    expect(texto()).toContain('Son demasiados registros para un solo Excel');
    expect(texto()).toContain('El filtro trae 61200 filas');
  });
});
