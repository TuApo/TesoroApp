import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';

import { environment } from '@/environments/environment';
import { inventarioDeEjemplo, microtareas, resumenDeEjemplo } from '../pruebas/datos-de-prueba';
import { InventarioPorOficina } from './inventario';
import { sinMiniTablero } from '../pruebas/mini-tablero-doble';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/comercializadora/inventario`;

describe('InventarioPorOficina (existencias por oficina y qué reponer)', () => {
  let fixture: ComponentFixture<InventarioPorOficina>;
  let pantalla: InventarioPorOficina;
  let http: HttpTestingController;

  const elemento = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => elemento().textContent ?? '';

  /** Responde las dos consultas de la carga (resumen e inventario). */
  const responderCarga = async (resumen = resumenDeEjemplo(), filas = inventarioDeEjemplo()) => {
    http.expectOne(`${BASE}/resumen`).flush(resumen);
    http.expectOne(r => r.url === BASE).flush(filas);
    await microtareas();
    fixture.detectChanges();
  };

  const crear = async () => {
    fixture = TestBed.createComponent(InventarioPorOficina);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    await responderCarga();
  };

  beforeEach(async () => {
    sinMiniTablero(InventarioPorOficina);
    await TestBed.configureTestingModule({
      imports: [InventarioPorOficina],
      providers: [
        provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(),
        provideNoopAnimations(), provideRouter([]),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('muestra los totales, una tarjeta por oficina y arranca en «Por reponer»', async () => {
    await crear();
    const t = texto();
    expect(t).toContain('Unidades disponibles');
    expect(t).toContain('$ 3.138.000');
    expect(t).toContain('Con 5 unidades o menos');
    expect(elemento().querySelectorAll('.com-oficina').length).toBe(4);
    expect(t).toContain('50 en camino');
    expect(t).toContain('Sede sin oficina');
    expect(pantalla.vista()).toBe('reponer');
    // Lo más urgente primero: el agotado de Zipaquirá y luego el Mercado de Soacha.
    expect(pantalla.porReponer().map(f => f.oficina)).toEqual(['Zipaquirá', 'Soacha']);
  });

  it('no calcula nada: las existencias y el mínimo son los del servidor', async () => {
    await crear();
    pantalla.vista.set('todo');
    fixture.detectChanges();
    expect(pantalla.inventario().length).toBe(4);
    expect(pantalla.inventario()[0].disponible).toBe(3);
    expect(texto()).toContain('Kit aseo');
    expect(texto()).toContain('TOCANCIPÁ');
  });

  it('al tocar una oficina filtra las dos tablas por esa sede (sin importar tildes) y al volver a tocarla, las suelta', async () => {
    await crear();
    const zipaquira = pantalla.tarjetas()[2];
    pantalla.elegir(zipaquira);
    fixture.detectChanges();
    expect(pantalla.elegida()?.oficina).toBe('Zipaquirá');
    expect(pantalla.porReponer().length).toBe(1);
    pantalla.vista.set('todo');
    expect(pantalla.inventario().map(f => f.sku)).toEqual(['773194']);
    expect(pantalla.columnas().map(c => c.id)).not.toContain('oficina');
    fixture.detectChanges();
    expect(texto()).toContain('Viendo solo Zipaquirá');

    pantalla.elegir(zipaquira);
    expect(pantalla.sede()).toBeNull();
    expect(pantalla.inventario().length).toBe(4);
    expect(pantalla.columnas().map(c => c.id)).toContain('oficina');
  });

  it('«solo lo que tiene existencias» quita lo agotado', async () => {
    await crear();
    pantalla.vista.set('todo');
    pantalla.soloConExistencias.set(true);
    expect(pantalla.inventario().map(f => f.disponible)).toEqual([3, 26, 20]);
  });

  it('el Excel se pide al servidor, de la oficina elegida si hay una', async () => {
    await crear();
    const guardar = spyOn(URL, 'createObjectURL').and.returnValue('blob:prueba');

    const todo = pantalla.descargarExcel();
    const req = http.expectOne(r => r.url === `${BASE}/excel`);
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.has('oficina_id')).toBeFalse();
    req.flush(new Blob(['xlsx']));
    await todo;
    expect(guardar).toHaveBeenCalledTimes(1);

    pantalla.elegir(pantalla.tarjetas()[0]);
    const deSoacha = pantalla.descargarExcel();
    const req2 = http.expectOne(r => r.url === `${BASE}/excel`);
    expect(req2.request.params.get('oficina_id')).toBe('1');
    req2.flush(new Blob(['xlsx']));
    await deSoacha;
    expect(pantalla.errorDescarga()).toBeNull();
  });

  it('si el Excel responde 403 explica que es de la comercializadora, sin tumbar la pantalla', async () => {
    await crear();
    const descarga = pantalla.descargarExcel();
    http.expectOne(r => r.url === `${BASE}/excel`).flush(new Blob(['{}']), { status: 403, statusText: 'Forbidden' });
    await descarga;
    fixture.detectChanges();
    expect(pantalla.errorDescarga()?.sinPermiso).toBeTrue();
    expect(texto()).toContain('lo descargan la comercializadora y tesorería');
    expect(pantalla.resumen()).not.toBeNull();
  });

  it('sin mercancía ni oficinas explica por dónde empezar', async () => {
    fixture = TestBed.createComponent(InventarioPorOficina);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    const vacio = resumenDeEjemplo();
    vacio.oficinas = [];
    vacio.por_reponer = [];
    await responderCarga(vacio, []);
    expect(texto()).toContain('Todavía no hay oficinas ni mercancía registrada.');
  });

  it('sin red lo dice y deja reintentar; «Actualizar» vuelve a pedir las dos consultas', async () => {
    fixture = TestBed.createComponent(InventarioPorOficina);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(`${BASE}/resumen`).error(new ProgressEvent('error'), { status: 0 });
    http.expectOne(r => r.url === BASE).flush([]);
    await microtareas();
    fixture.detectChanges();
    expect(pantalla.error()?.sinConexion).toBeTrue();
    expect(texto()).toContain('No se pudo cargar el inventario');

    const recarga = pantalla.cargar();
    await responderCarga();
    await recarga;
    expect(pantalla.error()).toBeNull();
    expect(pantalla.filas().length).toBe(4);
  });

  it('con 403 explica que no tiene permiso en vez de mostrar tablas vacías', async () => {
    fixture = TestBed.createComponent(InventarioPorOficina);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(`${BASE}/resumen`).flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    http.expectOne(r => r.url === BASE).flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    await microtareas();
    fixture.detectChanges();
    expect(pantalla.sinPermiso()).toBeTrue();
    expect(texto()).toContain('Tu usuario no puede ver el inventario');
    expect(elemento().querySelector('app-tabla-estandar')).toBeNull();
  });

  it('cada oficina dice la cuenta simple: recibió, vendió y cuántas quedan (lo del servidor)', async () => {
    await crear();
    const soacha = Array.from(elemento().querySelectorAll('.com-oficina')).find(b => b.textContent?.includes('Soacha'));
    expect(soacha?.querySelector('.linea.cuenta')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Recibió 50 · vendió 21 · quedan 29');
  });
});
