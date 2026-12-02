import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { environment } from '@/environments/environment';
import { filaSimulada, simulacionDeEjemplo } from '../compartido/pruebas/datos-de-prueba';
import { PersonalActivo, hallazgosDe } from './personal-activo';
import { FilaSimulada, Simulacion } from './servicios/activos-api';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/activos/simulaciones`;

describe('PersonalActivo (simulación: compara contratación con tesorería y no cambia a nadie)', () => {
  let fixture: ComponentFixture<PersonalActivo>;
  let pantalla: PersonalActivo;
  let http: HttpTestingController;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const lista = (): TestRequest => http.expectOne(r => r.url === BASE && r.method === 'GET');
  const filas = (id = 3): TestRequest => http.expectOne(r => r.url === `${BASE}/${id}/filas`);
  const pagina = (items: FilaSimulada[], total = items.length) => ({ items, total, pagina: 0, por_pagina: 50 });

  /** Crea la pantalla con una lista de simulaciones y responde las filas de la primera (si tiene detalle). */
  const crear = (simulaciones: Simulacion[] = [simulacionDeEjemplo(), simulacionDeEjemplo({ id: 2, generado_en: '2026-11-11T20:00:00Z' })]) => {
    fixture = TestBed.createComponent(PersonalActivo);
    pantalla = fixture.componentInstance;
    lista().flush({ items: simulaciones, total: simulaciones.length, pagina: 0, por_pagina: 10 });
    fixture.detectChanges();
    if (simulaciones[0] && simulaciones[0].detalle_disponible !== false) {
      filas(simulaciones[0].id).flush(pagina([filaSimulada(), filaSimulada({ numero_documento: '1099999002', nombre: 'LUIS ROJAS' })], 97));
      fixture.detectChanges();
    }
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PersonalActivo],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('deja MUY claro que es una simulación y no ofrece ningún botón para aplicarla', () => {
    crear();
    expect(texto()).toContain('Esto es solo una simulación: no cambia a nadie');
    expect(texto()).toContain('No activa, inactiva ni crea a ninguna persona');
    const botones = Array.from(raiz().querySelectorAll('button')).map(b => (b.textContent ?? '').toLowerCase());
    expect(botones.some(t => t.includes('aplicar'))).toBeFalse();
    expect(botones.some(t => /\bactivar\b|\binactivar\b|\bcrear\b/.test(t) && !t.includes('simulación'))).toBeFalse();
  });

  it('al abrir trae la última simulación y empieza por quienes tesorería tiene activos y contratación ya no', () => {
    fixture = TestBed.createComponent(PersonalActivo);
    pantalla = fixture.componentInstance;
    const l = lista();
    expect(l.request.params.get('por_pagina')).toBe('10');
    l.flush({ items: [simulacionDeEjemplo()], total: 1, pagina: 0, por_pagina: 10 });
    const f = filas();
    expect(f.request.params.get('accion')).toBe('INACTIVAR');
    expect(f.request.params.get('pagina')).toBe('0');
    expect(f.request.params.has('q')).toBeFalse();
    expect(f.request.params.has('con_deuda')).toBeFalse();
    f.flush(pagina([filaSimulada()], 97));
    fixture.detectChanges();
    expect(pantalla.simulacion()?.id).toBe(3);
    expect(pantalla.total()).toBe(97);
    expect(texto()).toContain('ANA MARIA PEREZ GOMEZ');
  });

  it('presenta las cifras como diagnóstico: 41.216 y 24.378 no son una lista de trabajo', () => {
    crear();
    const aviso = (raiz().querySelector('#pa-dato')?.textContent ?? '').replace(/\s+/g, ' ');
    expect(aviso).toContain('Lee estas cifras como un diagnóstico, no como una lista de trabajo');
    expect(aviso).toContain('72.297');
    expect(aviso).toContain('6.800');
    expect(aviso).toContain('activaría a 41.216');
    expect(aviso).toContain('crearía a 24.378');
    expect(aviso).toContain('Nadie lo va a hacer desde aquí');

    const hallazgos = Array.from(raiz().querySelectorAll('.pa-hallazgo')).map(h => (h.textContent ?? '').replace(/\s+/g, ' ').trim());
    expect(hallazgos.length).toBe(4);
    expect(hallazgos[0]).toContain('97');
    expect(hallazgos[0]).toContain('Activas en tesorería y ya no en contratación');
    expect(hallazgos[0]).toContain('23 de ellas con deuda');
    expect(hallazgos[1]).toContain('41.216');
    expect(hallazgos[1]).toContain('Diagnóstico del dato de contratación');
    expect(hallazgos[1]).toContain('1.855 con ingreso en los últimos 90 días');
    expect(hallazgos[2]).toContain('24.378');
    expect(hallazgos[3]).toContain('6.703');
    expect(hallazgos[3]).toContain('40 activas en tesorería sin contrato');
  });

  it('si contratación y tesorería se parecen, no pone el aviso de dato poco fiable', () => {
    const s = simulacionDeEjemplo();
    crear([{ ...s, resumen: { ...s.resumen, activar: 12, crear: 30, activos_contratacion: 6850 } }]);
    expect(pantalla.datoPocoFiable()).toBeFalse();
    expect(raiz().querySelector('#pa-dato')).toBeNull();
    expect(hallazgosDe({ ...s.resumen, inactivar: 0, activos_sin_contrato: 0, dias_ingreso_reciente: 0 }).map(h => h.nota)).toEqual([
      '23 de ellas con deuda', 'Diagnóstico del dato de contratación', 'Diagnóstico del dato de contratación', 'Nada que revisar',
    ]);
  });

  it('cada diferencia filtra la tabla en el servidor, junto con búsqueda, deuda, ingreso y orden', () => {
    crear();
    (raiz().querySelectorAll('.pa-hallazgo')[2] as HTMLButtonElement).click();
    let p = filas().request.params;
    expect(p.get('accion')).toBe('CREAR');
    expect(pantalla.tituloDeLaVista()).toBe('Activas en contratación que no existen en tesorería');

    pantalla.texto.set(' perez ');
    pantalla.buscarYa();
    http.expectOne(r => r.url === `${BASE}/3/filas`).flush(pagina([]));
    pantalla.alternarConDeuda();
    http.expectOne(r => r.url === `${BASE}/3/filas`).flush(pagina([]));
    pantalla.ponerIngresoDesde('2026-08-13');
    http.expectOne(r => r.url === `${BASE}/3/filas`).flush(pagina([]));
    pantalla.paginar({ pagina: 3, porPagina: 100 });
    http.expectOne(r => r.url === `${BASE}/3/filas`).flush(pagina([]));
    pantalla.ordenar({ columna: 'deuda_total', direccion: 'desc' });
    p = filas().request.params;
    expect(p.get('accion')).toBe('CREAR');
    expect(p.get('q')).toBe('perez');
    expect(p.get('con_deuda')).toBe('true');
    expect(p.get('ingreso_desde')).toBe('2026-08-13');
    expect(p.get('orden')).toBe('deuda_total,desc');
    expect(p.get('pagina')).toBe('0');
    expect(p.get('por_pagina')).toBe('100');
  });

  it('generar pide la simulación, avisa de que no cambió a nadie y la deja elegida', () => {
    crear();
    (raiz().querySelector('#pa-generar') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(pantalla.generando()).toBeTrue();
    expect(texto()).toContain('Comparando…');
    const req = http.expectOne(r => r.url === BASE && r.method === 'POST');
    expect(req.request.body).toEqual({});
    req.flush(simulacionDeEjemplo({ id: 4 }), { status: 201, statusText: 'Created' });

    lista().flush({ items: [simulacionDeEjemplo({ id: 4 }), simulacionDeEjemplo()], total: 2, pagina: 0, por_pagina: 10 });
    filas(4).flush(pagina([filaSimulada()], 97));
    fixture.detectChanges();
    expect(pantalla.simulacion()?.id).toBe(4);
    expect(pantalla.generando()).toBeFalse();
    expect(texto()).toContain('Simulación generada. No se cambió a ninguna persona.');
  });

  it('si ya hay una reciente (409 SIMULACION_RECIENTE) no es un error: se muestra esa', () => {
    crear();
    pantalla.generar();
    http.expectOne(r => r.url === BASE && r.method === 'POST').flush(
      { ok: false, codigo: 'SIMULACION_RECIENTE', error: 'Ya hay una simulacion de hace menos de 10 minutos (la 2). Consultala en vez de generar otra.', id: 2, minutos_entre_simulaciones: 10 },
      { status: 409, statusText: 'Conflict' });
    lista().flush({ items: [simulacionDeEjemplo(), simulacionDeEjemplo({ id: 2 })], total: 2, pagina: 0, por_pagina: 10 });
    filas(2).flush(pagina([filaSimulada()], 97));
    fixture.detectChanges();
    expect(pantalla.errorGenerar()).toBeNull();
    expect(pantalla.simulacion()?.id).toBe(2);
    expect(texto()).toContain('Ya hay una simulacion de hace menos de 10 minutos (la 2).');
    expect(texto()).toContain('Se muestra esa.');
  });

  it('si la respuesta de generar no llega (tarda), no asusta ni invita a repetir: pide actualizar la lista', () => {
    crear();
    pantalla.generar();
    http.expectOne(r => r.url === BASE && r.method === 'POST').flush('timeout', { status: 504, statusText: 'Gateway Timeout' });
    fixture.detectChanges();
    expect(pantalla.errorGenerar()).toBeNull();
    expect(texto()).toContain('La simulación puede estar terminando de generarse');

    pantalla.generar();
    http.expectOne(r => r.url === BASE && r.method === 'POST').flush(
      { ok: false, codigo: 'SIMULACION_EN_CURSO', error: 'Ya se esta generando una simulacion. Espera a que termine.' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(texto()).toContain('Ya se está generando una simulación');
  });

  it('sin ninguna simulación invita a generar la primera', () => {
    crear([]);
    expect(texto()).toContain('Todavía no hay ninguna simulación.');
    expect(raiz().querySelector('app-tabla-estandar')).toBeNull();
  });

  it('de una simulación vieja solo queda el resumen: no pide filas', () => {
    crear([simulacionDeEjemplo({ detalle_disponible: false })]);
    http.expectNone(r => r.url.endsWith('/filas'));
    expect(texto()).toContain('De esta simulación solo se conserva el resumen');
    expect(raiz().querySelectorAll('.pa-hallazgo').length).toBe(4);
  });

  it('cambiar de simulación trae las filas de la otra', () => {
    crear();
    pantalla.elegirPorId('2');
    const f = filas(2);
    expect(f.request.params.get('accion')).toBe('INACTIVAR');
    f.flush(pagina([filaSimulada()], 90));
    fixture.detectChanges();
    expect(pantalla.simulacion()?.id).toBe(2);
    expect(pantalla.total()).toBe(90);
  });

  it('exporta a Excel las personas de la diferencia y los filtros que están en pantalla', async () => {
    crear();
    const guardar = spyOn(pantalla, 'guardarArchivo');
    const descarga = pantalla.descargarExcel();
    const req = http.expectOne(r => r.url === `${BASE}/3/excel`);
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.get('accion')).toBe('INACTIVAR');
    expect(req.request.params.has('pagina')).toBeFalse();
    const libro = new Blob(['PK']);
    req.flush(libro);
    await descarga;
    expect(guardar).toHaveBeenCalledOnceWith(libro, 'simulacion_activos_3_inactivar.xlsx');
  });

  it('con 403 explica que es solo para quien administra tesorería y no deja generar', () => {
    fixture = TestBed.createComponent(PersonalActivo);
    pantalla = fixture.componentInstance;
    lista().flush({}, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(pantalla.sinPermiso()).toBeTrue();
    expect(texto()).toContain('Esta pantalla es solo para quien administra tesorería');
    expect((raiz().querySelector('#pa-generar') as HTMLButtonElement).disabled).toBeTrue();
  });

  it('sin red muestra el error de conexión con reintento', () => {
    fixture = TestBed.createComponent(PersonalActivo);
    pantalla = fixture.componentInstance;
    lista().error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    fixture.detectChanges();
    expect(texto()).toContain('Sin conexión');
    expect(texto()).toContain('No hay conexión con el servidor');
    (Array.from(raiz().querySelectorAll<HTMLButtonElement>('.tsr-alerta button')).find(b => b.textContent?.includes('Reintentar'))!).click();
    lista().flush({ items: [], total: 0, pagina: 0, por_pagina: 10 });
    fixture.detectChanges();
    expect(pantalla.errorLista()).toBeNull();
  });
});
