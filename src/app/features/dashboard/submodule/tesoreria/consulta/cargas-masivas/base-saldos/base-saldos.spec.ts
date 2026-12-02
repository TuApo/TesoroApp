import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { opcionesDeFiltro } from '../../../compartido/pruebas/datos-de-prueba';
import { BaseSaldos } from './base-saldos';

const RAIZ = `${environment.apiUrl}/gestion_tesoreria/v2`;
const URL_EXCEL = `${RAIZ}/saldos/excel`;
const URL_FILTROS = `${RAIZ}/historial/filtros`;

describe('BaseSaldos (descargar la base de saldos para cruzar con nómina)', () => {
  let fixture: ComponentFixture<BaseSaldos>;
  let pantalla: BaseSaldos;
  let http: HttpTestingController;
  let sinPermiso: jasmine.Spy;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BaseSaldos],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(BaseSaldos);
    pantalla = fixture.componentInstance;
    sinPermiso = jasmine.createSpy('sinPermiso');
    pantalla.sinPermiso.subscribe(sinPermiso);
    http.expectOne(URL_FILTROS).flush(opcionesDeFiltro());
    fixture.detectChanges();
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('por defecto baja solo las personas activas, de todas las temporales', async () => {
    const guardar = spyOn(pantalla, 'guardarArchivo');
    const descarga = pantalla.descargar();
    expect(pantalla.descargando()).toBeTrue();
    const req = http.expectOne(r => r.url === URL_EXCEL);
    expect(req.request.method).toBe('GET');
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.get('solo_activos')).toBe('true');
    expect(req.request.params.get('con_saldo')).toBe('false');
    expect(req.request.params.has('temporal')).toBeFalse();
    const libro = new Blob(['PK']);
    req.flush(libro);
    await descarga;
    fixture.detectChanges();

    expect(guardar.calls.mostRecent().args[0]).toBe(libro);
    expect(guardar.calls.mostRecent().args[1]).toMatch(/^base_saldos_tesoreria_\d{8}-\d{4}\.xlsx$/);
    expect(pantalla.descargando()).toBeFalse();
    expect(texto()).toContain('Descargada.');
  });

  it('las opciones de la pantalla viajan al servidor', async () => {
    spyOn(pantalla, 'guardarArchivo');
    const opciones = Array.from((raiz().querySelector('#bs-temporal') as HTMLSelectElement).options).map(o => o.textContent?.trim());
    expect(opciones).toEqual(['Todas', 'APOYO LABORAL', 'TU ALIANZA']);

    pantalla.soloActivos.set(false);
    pantalla.conSaldo.set(true);
    pantalla.temporal.set('TU ALIANZA');
    fixture.detectChanges();
    expect(texto()).toContain('más de 50.000 filas');

    const descarga = pantalla.descargar();
    const p = http.expectOne(r => r.url === URL_EXCEL);
    expect(p.request.params.get('solo_activos')).toBe('false');
    expect(p.request.params.get('con_saldo')).toBe('true');
    expect(p.request.params.get('temporal')).toBe('TU ALIANZA');
    p.flush(new Blob(['PK']));
    await descarga;
  });

  it('a quien no administra tesorería el servidor le responde 403 y la pantalla avisa a su anfitriona', async () => {
    const guardar = spyOn(pantalla, 'guardarArchivo');
    const descarga = pantalla.descargar();
    http.expectOne(r => r.url === URL_EXCEL).flush(new Blob(['{}'], { type: 'application/json' }), { status: 403, statusText: 'Forbidden' });
    await descarga;
    fixture.detectChanges();
    expect(guardar).not.toHaveBeenCalled();
    expect(sinPermiso).toHaveBeenCalledTimes(1);
    expect(texto()).toContain('No se descargó la base de saldos');
  });

  it('sin red falla a la vista', async () => {
    const descarga = pantalla.descargar();
    http.expectOne(r => r.url === URL_EXCEL).error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    await descarga;
    fixture.detectChanges();
    expect(pantalla.error()?.sinConexion).toBeTrue();
    expect(texto()).toContain('No hay conexión con el servidor');
    expect(texto()).not.toContain('Descargada.');
  });
});
