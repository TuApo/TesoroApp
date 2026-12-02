import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { MiniTableroTesoreria } from '../../tesoreria/compartido/mini-tablero/mini-tablero';
import { MiniTableroTesoreriaDoble } from '../../tesoreria/compartido/mini-tablero/mini-tablero.doble';
import { envioDeEjemplo, paginaDeEnvios, resumenDeEjemplo } from '../pruebas/datos-de-prueba';
import { hoyBogota } from '../utiles/formato';
import {
  MiniTableroComercializadora, armarCifras, indicadoresDe, inicioDeMes, rangoDelMes,
} from './mini-tablero-comer';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/comercializadora`;
const microtareas = () => new Promise<void>(r => setTimeout(r, 0));

describe('MiniTableroComercializadora (§F6: cifras de la mercancía en el mini tablero compartido)', () => {
  let fixture: ComponentFixture<MiniTableroComercializadora>;
  let http: HttpTestingController;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  /** Lo que recibe el mini tablero compartido (el doble guarda sus entradas). */
  const compartido = (): MiniTableroTesoreriaDoble =>
    fixture.debugElement.query(By.directive(MiniTableroTesoreriaDoble)).componentInstance as MiniTableroTesoreriaDoble;
  const pedidas = (): { envios: TestRequest; inventario: TestRequest } => ({
    envios: http.expectOne(r => r.url === `${BASE}/envios`),
    inventario: http.expectOne(`${BASE}/inventario/resumen`),
  });
  const indicador = (etiqueta: string) => compartido().indicadores()?.find(i => i.etiqueta === etiqueta);

  const crear = (sedes: string[] | null = null) => {
    fixture = TestBed.createComponent(MiniTableroComercializadora);
    if (sedes) fixture.componentRef.setInput('sedes', sedes);
    fixture.componentRef.setInput('alcance', 'Comercializadora · Envíos');
    fixture.detectChanges();
  };

  beforeEach(async () => {
    TestBed.overrideComponent(MiniTableroComercializadora, {
      remove: { imports: [MiniTableroTesoreria] },
      add: { imports: [MiniTableroTesoreriaDoble] },
    });
    await TestBed.configureTestingModule({
      imports: [MiniTableroComercializadora],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('pinta el compartido en modo propio (lista vacía y «ocupado» mientras carga, solo filtro de fechas) y pide lo que va del mes', async () => {
    crear();
    expect(compartido().titulo()).toBe('Comercializadora · Envíos');
    expect(compartido().indicadores()).toEqual([]);                    // nunca null: null sería el modo tesorería
    expect(compartido().ocupado()).toBeTrue();
    expect(compartido().filtros()).toEqual(['fechas']);
    const { envios, inventario } = pedidas();
    const hoy = hoyBogota();
    expect(envios.request.params.get('desde')).toBe(inicioDeMes(hoy));
    expect(envios.request.params.get('hasta')).toBe(hoy);
    expect(envios.request.params.get('por_pagina')).toBe('1');
    expect(envios.request.params.has('sede')).toBeFalse();
    envios.flush(paginaDeEnvios([envioDeEjemplo({ total: 1630000, total_unidades: 15 })], 9));
    inventario.flush(resumenDeEjemplo());
    await microtareas();
    fixture.detectChanges();

    expect(compartido().ocupado()).toBeFalse();
    expect(compartido().indicadores()?.map(i => i.etiqueta)).toEqual(['Enviado', 'En camino', 'Recibidos', 'Disponible hoy', 'Por reponer']);
    expect(indicador('Enviado')?.valor).toBe('$ 1.630.000');
    expect(indicador('Enviado')?.nota).toContain('9 envíos');
    expect(indicador('En camino')?.valor).toBe('3 envíos');               // por_estado.ENVIADO
    expect(indicador('En camino')?.nota).toContain('62 und');             // en tránsito de todas las oficinas
    expect(indicador('Recibidos')?.valor).toBe('14');
    expect(indicador('Recibidos')?.nota).toContain('2 con novedad');
    expect(indicador('Recibidos')?.tono).toBe('aviso');
    expect(indicador('Disponible hoy')?.valor).toBe('49 und');
    expect(indicador('Por reponer')?.valor).toBe('2');
    expect(indicador('Por reponer')?.tono).toBe('malo');                  // hay un agotado
    expect(indicador('Por reponer')?.nota).toContain('1 agotado');
    expect(indicador('Por reponer')?.nota).not.toContain('agotados');
    expect(indicador('Recibidos')?.nota).toContain('1 anulado');
    expect(indicador('Recibidos')?.nota).not.toContain('anulados');
  });

  it('con las sedes de quien recibe, los envíos se piden de esas sedes y el inventario cuenta solo sus tarjetas', async () => {
    crear(['SOACHA']);
    const { envios, inventario } = pedidas();
    expect(envios.request.params.getAll('sede')).toEqual(['SOACHA']);
    envios.flush(paginaDeEnvios());
    inventario.flush(resumenDeEjemplo());
    await microtareas();
    fixture.detectChanges();
    expect(indicador('Disponible hoy')?.valor).toBe('29 und');
    expect(indicador('Disponible hoy')?.nota).toContain('1 oficina');
    expect(indicador('En camino')?.nota).toContain('50 und');
  });

  it('el filtro de fechas del compartido vuelve a pedir el período; «Al día» vuelve al mes', async () => {
    crear();
    let p = pedidas();
    p.envios.flush(paginaDeEnvios());
    p.inventario.flush(resumenDeEjemplo());
    await microtareas();
    fixture.detectChanges();
    const emitidos: unknown[] = [];
    fixture.componentInstance.rangoCambio.subscribe(r => emitidos.push(r));

    compartido().filtrosCambio.emit({ atajo: 'fechas', desde: '2026-11-01', hasta: '2026-11-05', documento: null, usuario: null });
    p = pedidas();
    expect(p.envios.request.params.get('desde')).toBe('2026-11-01');
    expect(p.envios.request.params.get('hasta')).toBe('2026-11-05');
    p.envios.flush(paginaDeEnvios());
    p.inventario.flush(resumenDeEjemplo());
    await microtareas();
    fixture.detectChanges();
    expect(indicador('Enviado')?.nota).toContain('01/11/2026 a 05/11/2026');

    compartido().filtrosCambio.emit({ atajo: 'resumen', desde: null, hasta: null, documento: null, usuario: null });
    p = pedidas();
    expect(p.envios.request.params.get('desde')).toBe(inicioDeMes(hoyBogota()));
    p.envios.flush(paginaDeEnvios());
    p.inventario.flush(resumenDeEjemplo());
    expect(emitidos.length).toBe(2);
  });

  it('sin permiso o sin el servicio no pinta nada propio; si falla la red deja una línea con «Reintentar»', async () => {
    crear();
    let p = pedidas();
    p.envios.flush({ error: 'x' }, { status: 403, statusText: 'Forbidden' });   // la otra consulta se cancela sola
    await microtareas();
    fixture.detectChanges();
    expect(compartido().indicadores()).toEqual([]);
    expect(compartido().ocupado()).toBeFalse();                           // lista vacía y sin carga: el compartido no ocupa sitio
    expect(raiz().textContent).not.toContain('no está disponible');

    fixture.componentInstance.recargar();
    p = pedidas();
    p.envios.error(new ProgressEvent('error'), { status: 0 });
    await microtareas();
    fixture.detectChanges();
    expect(raiz().textContent).toContain('no está disponible');
    (raiz().querySelector('.mtc-reintentar') as HTMLButtonElement).click();
    p = pedidas();
    p.envios.flush(paginaDeEnvios());
    p.inventario.flush(resumenDeEjemplo());
  });

  it('armarCifras, indicadoresDe y rangoDelMes: sumas por las tarjetas que tocan, sin inventar nada', () => {
    const c = armarCifras(paginaDeEnvios([]), resumenDeEjemplo(), ['zipaquira']);
    expect(c.oficinas).toBe(1);
    expect(c.agotados).toBe(1);
    expect(c.disponible.unidades).toBe(0);
    expect(rangoDelMes('2026-11-12')).toEqual({ desde: '2026-11-01', hasta: '2026-11-12' });
    const hoy = indicadoresDe(c, { desde: '2026-11-12', hasta: '2026-11-12' });
    expect(hoy[0].nota).toContain('12/11/2026');
    expect(hoy[0].nota).not.toContain(' a ');
    expect(hoy[4].tono).toBe('malo');
  });
});
