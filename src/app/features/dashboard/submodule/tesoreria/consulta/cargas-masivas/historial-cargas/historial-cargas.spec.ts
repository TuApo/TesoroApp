import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { environment } from '@/environments/environment';
import { cargaDeEjemplo, detalleDeCarga } from '../../../compartido/pruebas/datos-de-prueba';
import { CargaSaldos } from '../../servicios/saldos-api';
import { HistorialCargas, estadoDeCarga, origenDeCarga } from './historial-cargas';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/saldos/cargas`;

describe('HistorialCargas (cargas de saldos hechas, con el antes y el después)', () => {
  let fixture: ComponentFixture<HistorialCargas>;
  let pantalla: HistorialCargas;
  let http: HttpTestingController;
  let sinPermiso: jasmine.Spy;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const lista = (): TestRequest => http.expectOne(r => r.url === BASE);

  const crear = (cargas: CargaSaldos[] = [cargaDeEjemplo(), cargaDeEjemplo({ id: 11, estado: 'APLICADA', origen: 'WEB', nombre_archivo: null, actualizadas: 3, aplicado_en: '2026-11-10T20:00:00Z', observacion: 'Corte de octubre' })]) => {
    fixture = TestBed.createComponent(HistorialCargas);
    pantalla = fixture.componentInstance;
    sinPermiso = jasmine.createSpy('sinPermiso');
    pantalla.sinPermiso.subscribe(sinPermiso);
    const req = lista();
    req.flush({ items: cargas, total: cargas.length, pagina: 0, por_pagina: 25 });
    fixture.detectChanges();
    return req;
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HistorialCargas],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('lista las cargas paginadas, diciendo cuáles solo fueron cruce y cuáles se aplicaron', () => {
    const req = crear();
    expect(req.request.params.get('pagina')).toBe('0');
    expect(req.request.params.get('por_pagina')).toBe('25');
    expect(pantalla.cargas().length).toBe(2);
    expect(estadoDeCarga(pantalla.cargas()[0])).toEqual({ texto: 'Solo cruce', tono: 'neutro' });
    expect(estadoDeCarga(pantalla.cargas()[1])).toEqual({ texto: 'Aplicada', tono: 'ok' });
    expect(origenDeCarga(pantalla.cargas()[0])).toBe('Excel · saldos_nov.xlsx');
    expect(origenDeCarga(pantalla.cargas()[1])).toBe('Digitada en la web');
    expect(estadoDeCarga({ ...pantalla.cargas()[1], estado: 'DESHECHA' })).toEqual({ texto: 'Deshecha', tono: 'warn' });
    expect(origenDeCarga({ ...pantalla.cargas()[1], origen: 'DESPRENDIBLES', nombre_archivo: null })).toBe('Leída de los desprendibles');
    expect(texto()).toContain('NATHALIA OVALLE');

    pantalla.paginar({ pagina: 1, porPagina: 50 });
    const segunda = lista();
    expect(segunda.request.params.get('pagina')).toBe('1');
    expect(segunda.request.params.get('por_pagina')).toBe('50');
    segunda.flush({ items: [], total: 2, pagina: 1, por_pagina: 50 });
  });

  it('abre una carga con su resumen y sus filas, y filtra las filas por estado en el servidor', () => {
    crear();
    (raiz().querySelector('button.te-ver') as HTMLButtonElement).click();
    const detalle = http.expectOne(r => r.url === `${BASE}/12`);
    expect(detalle.request.params.has('estado')).toBeFalse();
    expect(detalle.request.params.get('pagina')).toBe('0');
    detalle.flush(detalleDeCarga());
    fixture.detectChanges();

    expect(texto()).toContain('Carga n.º 12 · solo cruce (no cambió saldos)');
    expect(texto()).toContain('Corte del 15/11/2026');
    expect(pantalla.detalle()?.filas.items.length).toBe(7);

    pantalla.verEstado('NO_EXISTE');
    const filtrado = http.expectOne(r => r.url === `${BASE}/12`);
    expect(filtrado.request.params.get('estado')).toBe('NO_EXISTE');
    const d = detalleDeCarga();
    filtrado.flush({ ...d, filas: { items: d.filas.items.filter(f => f.estado === 'NO_EXISTE'), total: 1, pagina: 0, por_pagina: 50 } });
    fixture.detectChanges();
    expect(pantalla.detalle()?.filas.total).toBe(1);

    pantalla.paginarFilas({ pagina: 2, porPagina: 100 });
    const pagina = http.expectOne(r => r.url === `${BASE}/12`);
    expect(pagina.request.params.get('pagina')).toBe('2');
    expect(pagina.request.params.get('por_pagina')).toBe('100');
    expect(pagina.request.params.get('estado')).toBe('NO_EXISTE');
    pagina.flush(detalleDeCarga());

    pantalla.cerrarDetalle();
    fixture.detectChanges();
    expect(raiz().querySelector('#hc-detalle')).toBeNull();
  });

  it('baja el Excel de una carga', async () => {
    crear();
    const guardar = spyOn(pantalla, 'guardarArchivo');
    const descarga = pantalla.descargarExcel({ id: 12 });
    const req = http.expectOne(`${BASE}/12/excel`);
    expect(req.request.responseType).toBe('blob');
    const libro = new Blob(['PK']);
    req.flush(libro);
    await descarga;
    expect(guardar).toHaveBeenCalledOnceWith(libro, 'carga_saldos_12.xlsx');
    expect(pantalla.descargandoId()).toBeNull();
  });

  it('sin cargas lo dice', () => {
    crear([]);
    expect(texto()).toContain('Todavía no se ha hecho ninguna carga de saldos.');
  });

  it('si el servidor aún no tiene las tablas (409 MIGRACION_PENDIENTE) lo explica sin sonar a fallo', () => {
    fixture = TestBed.createComponent(HistorialCargas);
    pantalla = fixture.componentInstance;
    lista().flush({ ok: false, codigo: 'MIGRACION_PENDIENTE', error: 'Las tablas de cargas de saldos todavia no existen en la base.' },
      { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(texto()).toContain('Todavía no hay historial de cargas');
    expect(raiz().querySelector('.tsr-alerta.critica')).toBeNull();
    expect(raiz().querySelector('app-tabla-estandar')).toBeNull();
  });

  it('con 403 avisa a la pantalla anfitriona; con otro error deja reintentar', () => {
    fixture = TestBed.createComponent(HistorialCargas);
    pantalla = fixture.componentInstance;
    sinPermiso = jasmine.createSpy('sinPermiso');
    pantalla.sinPermiso.subscribe(sinPermiso);
    lista().flush({}, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(sinPermiso).toHaveBeenCalledTimes(1);

    pantalla.cargar();
    lista().flush('caído', { status: 503, statusText: 'Service Unavailable' });
    fixture.detectChanges();
    expect(texto()).toContain('No se pudo cargar el historial de cargas');
    (Array.from(raiz().querySelectorAll<HTMLButtonElement>('.tsr-alerta button')).find(b => b.textContent?.includes('Reintentar'))!).click();
    lista().flush({ items: [cargaDeEjemplo()], total: 1, pagina: 0, por_pagina: 25 });
    fixture.detectChanges();
    expect(pantalla.error()).toBeNull();
    expect(pantalla.cargas().length).toBe(1);
  });
});
