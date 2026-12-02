import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { RecibirVender } from './recibir-vender';

const BASE = '/gestion_tesoreria/v2/comercializadora/mercados';

const tablero = (stock = 3) => ({
  dia: '2026-11-23', minimo_por_defecto: 3, es_comercializadora: false, columnas: [],
  oficinas: [{
    id: 1, nombre: 'Soacha', destino: 'SOACHA', encargado_nombre: null, minimo_general: null, stock_total: stock, en_camino: 0,
    por_reponer: 0, articulos: [{
      articulo_tipo: 'COMBO', articulo_id: 5, nombre: 'Combo 75', precio: 75000, activo: true, imagen_version: null, categoria: null,
      stock, en_camino: 0, minimo: 3, nivel: stock > 3 ? 'OK' : stock > 0 ? 'MINIMO' : 'AGOTADO', vendidas_hoy: 0, vendidas_7d: 0,
    }],
  }],
  alertas: [], resumen: { oficinas: 1, oficinas_por_reponer: 0, oficinas_con_agotados: 0, unidades_en_camino: 0, vendidas_hoy: 0, valor_hoy: 0, vendidas_7d: 0, valor_7d: 0 },
});

const envio = () => ({
  id: 9, numero: 'ENV-261123-0001', oficina_id: 1, oficina: 'Soacha', estado: 'EN_CAMINO', observacion: null, total_unidades: 10,
  total_valor: 750000, enviado_por: 'brandon', enviado_en: '2026-11-23T12:00:00Z', acta_numero: null, recibido_por: null,
  recibido_en: null, observacion_recepcion: null, anulado_por: null, anulado_en: null, motivo_anulacion: null,
  items: [{ linea: 1, articulo_tipo: 'COMBO', articulo_id: 5, nombre: 'Combo 75', cantidad: 10, precio: 75000, subtotal: 750000,
    recibidas: null, averias: null, faltantes: null, observacion: null }],
});

describe('RecibirVender (la oficina recibe con acta y vende de a uno)', () => {
  let fixture: ComponentFixture<RecibirVender>;
  let pantalla: RecibirVender;
  let http: HttpTestingController;
  const esperar = () => new Promise(r => setTimeout(r, 0));

  beforeEach(async () => {
    try { localStorage.removeItem('tuapo.comer.oficina'); } catch { /* sin almacenamiento */ }
    await TestBed.configureTestingModule({
      imports: [RecibirVender],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(RecibirVender);
    pantalla = fixture.componentInstance;
    http.expectOne(r => r.url.endsWith(`${BASE}/mis-oficinas`)).flush({
      todas: false, es_comercializadora: false, sedes: ['SOACHA'], oficinas: [{ id: 1, nombre: 'Soacha', destino: 'SOACHA' }],
    });
    await esperar();
    // Ronda 3: la pantalla mira una vez si el servidor ya tiene firma del recibido, devolución y libranza.
    http.expectOne(r => r.url.endsWith(`${BASE}/ventas/libranza/condiciones`)).flush({
      activa: true, cuotas_por_defecto: 2, cuotas_maximas: 6, cuotas_sin_observacion: 2, maximo_por_venta: 10 });
    http.expectOne(r => r.url.endsWith(`${BASE}/tablero`)).flush(tablero());
    http.expectOne(r => r.url.endsWith(`${BASE}/envios`)).flush({ items: [envio()], total: 1, pagina: 0, por_pagina: 50, por_estado: {} });
    http.expectOne(r => r.url.endsWith(`${BASE}/ventas`)).flush({ desde: '2026-11-23', hasta: '2026-11-23', unidades: 0, valor: 0, items: [] });
    await esperar();
    fixture.detectChanges();
  });

  it('con un servidor sin la ronda 3 recibe como antes, sin firma (no se rompe si la web sale antes que el servidor)', async () => {
    pantalla.servidorRonda3.set(false);
    pantalla.abrirRecepcion(envio() as never);
    const firmando = pantalla.firmarActa();
    const req = http.expectOne(r => r.url.endsWith(`${BASE}/envios/9/recepcion`));
    expect(req.request.body.firma).toBeUndefined();
    req.flush({ ...envio(), estado: 'RECIBIDO', acta_numero: 'ACT-261123-0002' });
    await esperar();
    http.expectOne(r => r.url.endsWith(`${BASE}/tablero`)).flush(tablero());
    http.expectOne(r => r.url.endsWith(`${BASE}/envios`)).flush({ items: [], total: 0, pagina: 0, por_pagina: 50, por_estado: {} });
    http.expectOne(r => r.url.endsWith(`${BASE}/ventas`)).flush({ desde: '', hasta: '', unidades: 0, valor: 0, items: [] });
    await firmando;
    expect(pantalla.actaHecha()?.acta_numero).toBe('ACT-261123-0002');
  });

  afterEach(() => http.verify());

  it('con una sola oficina la elige sola y muestra el envío en camino y la caja para vender', () => {
    const texto = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(pantalla.oficinaId()).toBe(1);
    expect(texto).toContain('ENV-261123-0001');
    expect(texto).toContain('Combo 75');
    expect(texto).toContain('Vendí 1');
  });

  it('«Vendí 1» manda la venta de esa oficina y ese combo, y deja deshacer', async () => {
    const boton = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.mc-vender')!;
    boton.click();
    const req = http.expectOne(r => r.url.endsWith(`${BASE}/ventas`) && r.method === 'POST');
    expect(req.request.body).toEqual(jasmine.objectContaining({ oficina_id: 1, articulo_tipo: 'COMBO', articulo_id: 5, cantidad: 1 }));
    expect(req.request.body.clave_idempotencia).toBeTruthy();
    req.flush({ id: 77, referencia: 'VTA-77', oficina_id: 1, articulo_tipo: 'COMBO', articulo_id: 5, articulo: 'Combo 75', cantidad: 1,
      precio_unitario: 75000, total: 75000, estado: 'ACTIVA', stock: 2, minimo: 3, nivel: 'MINIMO', dia: '2026-11-23', vendido_en: '' });
    await esperar();
    http.expectOne(r => r.url.endsWith(`${BASE}/ventas`) && r.method === 'GET').flush({ desde: '', hasta: '', unidades: 1, valor: 75000, items: [] });
    await esperar();
    fixture.detectChanges();
    expect(pantalla.aviso()?.texto).toContain('Quedan 2');
    expect(pantalla.aviso()?.venta?.id).toBe(77);
    expect(pantalla.cajas()[0].stock).toBe(2);
  });

  it('el acta con algo faltante no se firma sin contar qué pasó', async () => {
    pantalla.abrirRecepcion(envio() as never);
    pantalla.cambiar(1, 'recibidas', 8);
    expect(pantalla.hayNovedad()).toBeTrue();
    await pantalla.firmarActa();
    expect(pantalla.errorActa()).toContain('cuenta qué pasó');
    http.expectNone(r => r.url.includes('/recepcion'));
  });

  it('el acta sin novedad no sale sin firma; con la aprobación sale con lo enviado y la firma (C-A1)', async () => {
    pantalla.abrirRecepcion(envio() as never);
    await pantalla.firmarActa();
    expect(pantalla.errorActa()).toContain('Firma');
    http.expectNone(r => r.url.includes('/recibido'));
    pantalla.firmaActa.set({ clase: 'APROBACION', aprobado: true, nombre: null });
    const firmando = pantalla.firmarActa();
    const req = http.expectOne(r => r.url.endsWith(`${BASE}/envios/9/recibido`));
    expect(req.request.body.items).toEqual([{ linea: 1, recibidas: 10, averias: 0, observacion: null }]);
    expect(req.request.body.firma).toEqual(jasmine.objectContaining({ clase: 'APROBACION', aprobado: true }));
    expect(req.request.body.clave_idempotencia).toBeTruthy();
    req.flush({ envio: { ...envio(), estado: 'RECIBIDO', acta_numero: 'ACT-261123-0001' }, oficina: { id: 1, nombre: 'Soacha' },
      empresa: { razon_social: 'X', nit: '1' }, devolucion: null, firmas: [] });
    await esperar();
    http.expectOne(r => r.url.endsWith(`${BASE}/tablero`)).flush(tablero(13));
    http.expectOne(r => r.url.endsWith(`${BASE}/envios`)).flush({ items: [], total: 0, pagina: 0, por_pagina: 50, por_estado: {} });
    http.expectOne(r => r.url.endsWith(`${BASE}/ventas`)).flush({ desde: '', hasta: '', unidades: 0, valor: 0, items: [] });
    await firmando;
    expect(pantalla.actaHecha()?.acta_numero).toBe('ACT-261123-0001');
  });

  it('devolver el envío pide motivo y firma, y manda los dos (C-A1)', async () => {
    pantalla.pedirDevolucion(envio() as never);
    await pantalla.devolver();
    expect(pantalla.errorDevolucion()).toContain('por qué');
    pantalla.motivoDevolucion.set('Llegó todo mojado');
    await pantalla.devolver();
    expect(pantalla.errorDevolucion()).toContain('Firma');
    http.expectNone(r => r.url.includes('/devolucion'));
    pantalla.firmaDevolucion.set({ clase: 'TRAZO', imagen: 'data:image/png;base64,iVBORw0KGgo=', nombre: 'Ana' });
    const devolviendo = pantalla.devolver();
    const req = http.expectOne(r => r.url.endsWith(`${BASE}/envios/9/devolucion`));
    expect(req.request.body).toEqual({ motivo: 'Llegó todo mojado', firma: jasmine.objectContaining({ clase: 'TRAZO', nombre: 'Ana' }) });
    req.flush({ envio: { ...envio(), estado: 'DEVUELTO' }, oficina: { id: 1, nombre: 'Soacha' }, empresa: { razon_social: 'X', nit: '1' },
      devolucion: { por: 'ana', en: '2026-11-25T20:00:00Z', motivo: 'Llegó todo mojado' }, firmas: [] });
    await esperar();
    http.expectOne(r => r.url.endsWith(`${BASE}/tablero`)).flush(tablero());
    http.expectOne(r => r.url.endsWith(`${BASE}/envios`)).flush({ items: [], total: 0, pagina: 0, por_pagina: 50, por_estado: {} });
    http.expectOne(r => r.url.endsWith(`${BASE}/ventas`)).flush({ desde: '', hasta: '', unidades: 0, valor: 0, items: [] });
    await devolviendo;
    expect(pantalla.devuelto()?.estado).toBe('DEVUELTO');
    expect(pantalla.devolviendo()).toBeNull();
  });
});
