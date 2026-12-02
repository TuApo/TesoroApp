import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { ComercializadoraApi } from './comercializadora-api';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/comercializadora`;

describe('ComercializadoraApi (rutas, parámetros y cuerpos de la API v2)', () => {
  let api: ComercializadoraApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(ComercializadoraApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('oficinas: todas, solo activas, crear y editar', () => {
    api.oficinas().subscribe();
    const todas = http.expectOne(r => r.url === `${BASE}/oficinas`);
    expect(todas.request.method).toBe('GET');
    expect(todas.request.params.has('activas')).toBeFalse();
    todas.flush([]);

    api.oficinas(true).subscribe();
    const activas = http.expectOne(r => r.url === `${BASE}/oficinas`);
    expect(activas.request.params.get('activas')).toBe('true');
    activas.flush([]);

    api.crearOficina({ nombre: 'Madrid', encargado_correo: 'madrid@tuapo.co' }).subscribe();
    const crear = http.expectOne(`${BASE}/oficinas`);
    expect(crear.request.method).toBe('POST');
    expect(crear.request.body).toEqual({ nombre: 'Madrid', encargado_correo: 'madrid@tuapo.co' });
    crear.flush({ ok: true });

    api.actualizarOficina(7, { encargado_nombre: 'Luisa', activa: false }).subscribe();
    const editar = http.expectOne(`${BASE}/oficinas/7`);
    expect(editar.request.method).toBe('PUT');
    expect(editar.request.body).toEqual({ encargado_nombre: 'Luisa', activa: false });
    editar.flush({ ok: true });
  });

  it('productos: busca con q y límite; sin texto no manda q', () => {
    api.productos('  merca ', 12).subscribe();
    const con = http.expectOne(r => r.url === `${BASE}/productos`);
    expect(con.request.params.get('q')).toBe('merca');
    expect(con.request.params.get('limite')).toBe('12');
    con.flush([]);

    api.productos('').subscribe();
    const sin = http.expectOne(r => r.url === `${BASE}/productos`);
    expect(sin.request.params.has('q')).toBeFalse();
    sin.flush([]);
  });

  it('registrar un envío manda oficina, renglones y la clave del formulario; nunca quién envía', () => {
    api.registrarEnvio({
      oficina_id: 1, observacion: 'Camión de las 2', clave_idempotencia: 'k-1',
      items: [{ sku: null, nombre: 'Mercado', cantidad: 50, valor_unitario: 230000 }],
    }).subscribe();
    const req = http.expectOne(`${BASE}/envios`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      oficina_id: 1, observacion: 'Camión de las 2', clave_idempotencia: 'k-1',
      items: [{ sku: null, nombre: 'Mercado', cantidad: 50, valor_unitario: 230000 }],
    });
    expect(Object.keys(req.request.body)).not.toContain('enviado_por');
    req.flush({ ok: true });
  });

  it('lista de envíos: estados separados por coma, una `sede` por oficina del usuario, fechas, búsqueda y página', () => {
    api.envios({
      estado: ['RECIBIDO', 'RECIBIDO_CON_NOVEDAD'], oficina_id: 3, sede: ['SOACHA', ' ZIPAQUIRÁ ', ''],
      desde: '2026-11-01', hasta: '2026-11-12', q: ' ENV-26 ', pagina: 2, por_pagina: 25,
    }).subscribe();
    const req = http.expectOne(r => r.url === `${BASE}/envios`);
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('estado')).toBe('RECIBIDO,RECIBIDO_CON_NOVEDAD');
    expect(req.request.params.get('oficina_id')).toBe('3');
    expect(req.request.params.getAll('sede')).toEqual(['SOACHA', 'ZIPAQUIRÁ']);
    expect(req.request.params.get('desde')).toBe('2026-11-01');
    expect(req.request.params.get('hasta')).toBe('2026-11-12');
    expect(req.request.params.get('q')).toBe('ENV-26');
    expect(req.request.params.get('pagina')).toBe('2');
    expect(req.request.params.get('por_pagina')).toBe('25');
    req.flush({ items: [], total: 0, pagina: 2, por_pagina: 25, totales: { envios: 0, unidades: 0, valor: 0 }, por_estado: {} });
  });

  it('lista de envíos sin filtros: solo página 0 de 50', () => {
    api.envios().subscribe();
    const req = http.expectOne(r => r.url === `${BASE}/envios`);
    expect(req.request.params.keys().sort()).toEqual(['pagina', 'por_pagina']);
    expect(req.request.params.get('pagina')).toBe('0');
    expect(req.request.params.get('por_pagina')).toBe('50');
    req.flush({ items: [], total: 0, pagina: 0, por_pagina: 50, totales: { envios: 0, unidades: 0, valor: 0 }, por_estado: {} });
  });

  it('detalle, anular (con motivo) y reenviar correo (con o sin tipo)', () => {
    api.envio(40).subscribe();
    http.expectOne(`${BASE}/envios/40`).flush({});

    api.anularEnvio(40, 'Se digitó mal la oficina').subscribe();
    const anular = http.expectOne(`${BASE}/envios/40/anular`);
    expect(anular.request.method).toBe('POST');
    expect(anular.request.body).toEqual({ motivo: 'Se digitó mal la oficina' });
    anular.flush({ ok: true });

    api.reenviarCorreo(40, 'ACTA').subscribe();
    const conTipo = http.expectOne(`${BASE}/envios/40/reenviar-correo`);
    expect(conTipo.request.body).toEqual({ tipo: 'ACTA' });
    conTipo.flush({ ok: true });

    api.reenviarCorreo(40).subscribe();
    const sinTipo = http.expectOne(`${BASE}/envios/40/reenviar-correo`);
    expect(sinTipo.request.body).toEqual({});
    sinTipo.flush({ ok: true });
  });

  it('recepción: cuerpo con lo recibido por renglón y la clave; acta y reenvío del acta por la oficina', () => {
    const recepcion = {
      observacion: 'Llegó una caja rota', clave_idempotencia: 'k-r',
      items: [{ item_id: 401, cantidad_recibida: 48, averias: 1, faltantes: 2, observacion: 'Una caja rota' }],
    };
    api.recibir(40, recepcion).subscribe();
    const req = http.expectOne(`${BASE}/envios/40/recepcion`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(recepcion);
    expect(Object.keys(req.request.body)).not.toContain('recibido_por');
    req.flush({ ok: true });

    api.acta(40).subscribe();
    expect(http.expectOne(`${BASE}/envios/40/acta`).request.method).toBe('GET');

    api.reenviarActa(40).subscribe();
    const reenviar = http.expectOne(`${BASE}/envios/40/acta/reenviar-correo`);
    expect(reenviar.request.method).toBe('POST');
    reenviar.flush({ ok: true });
  });

  it('inventario: filtros opcionales, resumen y Excel como blob', () => {
    api.inventario().subscribe();
    const todo = http.expectOne(r => r.url === `${BASE}/inventario`);
    expect(todo.request.params.keys()).toEqual([]);
    todo.flush([]);

    api.inventario({ oficina_id: 1, q: ' mercado ', solo_disponible: true }).subscribe();
    const filtrado = http.expectOne(r => r.url === `${BASE}/inventario`);
    expect(filtrado.request.params.get('oficina_id')).toBe('1');
    expect(filtrado.request.params.get('q')).toBe('mercado');
    expect(filtrado.request.params.get('solo_disponible')).toBe('true');
    filtrado.flush([]);

    api.resumenInventario().subscribe();
    http.expectOne(`${BASE}/inventario/resumen`).flush({});

    api.excelInventario(1).subscribe();
    const excel = http.expectOne(r => r.url === `${BASE}/inventario/excel`);
    expect(excel.request.responseType).toBe('blob');
    expect(excel.request.params.get('oficina_id')).toBe('1');
    excel.flush(new Blob(['x']));

    api.excelInventario().subscribe();
    const excelTodo = http.expectOne(r => r.url === `${BASE}/inventario/excel`);
    expect(excelTodo.request.params.has('oficina_id')).toBeFalse();
    excelTodo.flush(new Blob(['x']));
  });
});
