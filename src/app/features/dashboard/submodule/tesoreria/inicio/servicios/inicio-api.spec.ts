import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { InicioApi, ResumenInicio, armarResumen } from './inicio-api';

const V2 = `${environment.apiUrl}/gestion_tesoreria/v2`;

describe('InicioApi (resumen operativo de Inicio)', () => {
  let api: InicioApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(InicioApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('acceso (D1): lo que diga el servidor; 404 = servidor anterior (null); otros errores se propagan', () => {
    const vistos: Array<unknown> = [];
    api.acceso().subscribe(a => vistos.push(a));
    http.expectOne(`${V2}/inicio/acceso`).flush({ ver_cifras: false });
    api.acceso().subscribe(a => vistos.push(a));
    http.expectOne(`${V2}/inicio/acceso`).flush({ ver_cifras: true });
    api.acceso().subscribe(a => vistos.push(a));
    http.expectOne(`${V2}/inicio/acceso`).flush('', { status: 404, statusText: 'Not Found' });
    expect(vistos).toEqual([{ ver_cifras: false }, { ver_cifras: true }, null]);

    let error: unknown = null;
    api.acceso().subscribe({ error: e => (error = e) });
    http.expectOne(`${V2}/inicio/acceso`).flush({}, { status: 403, statusText: 'Forbidden' });
    expect((error as { status: number }).status).toBe(403);
  });

  it('pide /v2/inicio/resumen con los filtros puestos y marca el origen SERVIDOR', () => {
    let r: ResumenInicio | undefined;
    api.resumen({ desde: '2026-11-01', hasta: '2026-11-12', documento: '', autorizado_por: 'NATHALIA OVALLE' }).subscribe(x => (r = x));
    const req = http.expectOne(q => q.url === `${V2}/inicio/resumen`);
    expect(req.request.params.get('desde')).toBe('2026-11-01');
    expect(req.request.params.get('autorizado_por')).toBe('NATHALIA OVALLE');
    expect(req.request.params.has('documento')).toBeFalse();
    req.flush({ pendientes: { cantidad: 3, monto: 300000 }, alertas: [{ codigo: 'CUPO_EN_CERO', nivel: 'ALTA', titulo: '131 activos sin cupo' }] });
    expect(r!.origen).toBe('SERVIDOR');
    expect(r!.pendientes!.monto).toBe(300000);
    expect(r!.alertas.length).toBe(1);
    expect(r!.giros).toBeNull();
  });

  it('si el servidor aún no lo tiene (404), lo arma con mini, giros y programados', () => {
    let r: ResumenInicio | undefined;
    api.resumen().subscribe(x => (r = x));
    http.expectOne(`${V2}/inicio/resumen`).flush({}, { status: 404, statusText: 'Not Found' });
    http.expectOne(q => q.url === `${V2}/informes/mini`).flush({
      hoy: { cantidad: 0, monto_autorizado: 0, monto_ejecutado: 0 },
      pendientes: { cantidad: 34, monto: 3400000, dias: 30, antiguas: 4052 },
      mes: { cantidad: 0, monto_autorizado: 0, monto_ejecutado: 0 }, ultimos_7_dias: [],
    });
    const giros = http.expectOne(q => q.url === `${V2}/giros`);
    expect(giros.request.params.get('estado')).toBe('PENDIENTE');
    giros.flush({ items: [], total: 2, totales: { pendientes_de_giro: { cantidad: 2, monto: 500000 } } });
    const prog = http.expectOne(q => q.url === `${V2}/programados`);
    expect(prog.request.params.get('estado')).toBe('EN_ESTUDIO');
    prog.flush({ items: [{ monto: 200000 }, { monto: 150000 }], total: 2 });

    expect(r!.origen).toBe('ARMADO');
    expect(r!.pendientes).toEqual(jasmine.objectContaining({ cantidad: 34, monto: 3400000, antiguas: 4052 }));
    expect(r!.giros!.por_aprobar).toEqual({ cantidad: 2, monto: 500000 });
    expect(r!.programados!.en_estudio).toEqual({ cantidad: 2, monto: 350000 });
    expect(r!.alertas.map(a => a.codigo)).toEqual(['PENDIENTES_VIEJAS', 'GIROS_PENDIENTES']);
    expect(r!.alertas[0].destino!.filtros).toEqual({ vista: 'sin-ejecutar' });
    expect(r!.alertas[0].titulo).toContain('de hace más de 30 días');   // el 30 es el `dias` que mandó el servidor
  });

  it('en el respaldo, lo que no se puede ver (403) queda en null y no tumba el resto', () => {
    const r = armarResumen({ pendientes: { cantidad: 1, monto: 100000 } }, null, null);
    expect(r.giros).toBeNull();
    expect(r.programados).toBeNull();
    expect(r.pendientes!.cantidad).toBe(1);
    expect(r.alertas).toEqual([]);
  });

  it('otros errores del resumen (500, sin red) se propagan a la pantalla', () => {
    let error: unknown;
    api.resumen().subscribe({ error: e => (error = e) });
    http.expectOne(`${V2}/inicio/resumen`).flush({}, { status: 500, statusText: 'Error' });
    expect(error).toBeDefined();
  });

  it('en el respaldo, con vencidas del servidor la alerta dice su plazo (sin días escritos en el código) y lleva a «Bonos sin ejecutar»', () => {
    const r = armarResumen({ pendientes: { cantidad: 9, monto: 900000, vencidas: { cantidad: 4, monto: 400000 }, plazo_dias: 5 } }, null, null);
    expect(r.alertas[0].titulo).toBe('4 bonos vencidos sin marcar como ejecutados (más de 5 días)');
    expect(r.alertas[0].destino).toEqual({ ruta: '/dashboard/tesoreria/informes', filtros: { vista: 'sin-ejecutar', plazo: 'VENCIDAS' } });
    const sinPlazo = armarResumen({ pendientes: { cantidad: 9, monto: 900000, antiguas: 3 } }, null, null);
    expect(sinPlazo.alertas[0].titulo).toBe('3 autorizaciones sin ejecutar de hace tiempo');
  });

  it('en el respaldo, con `fuera_de_plazo` (L-T-F11corte) cuenta por antigüedad real y lleva a la lista completa', () => {
    const apagado = armarResumen({ pendientes: { cantidad: 9, monto: 900000, plazo_dias: 5,
      fuera_de_plazo: { cantidad: 3521, monto: 619700000 }, vencidas: { cantidad: 0, monto: 0 } } }, null, null);
    expect(apagado.alertas.length).toBe(1);
    expect(apagado.alertas[0].titulo).toBe('3.521 bonos autorizados hace más de 5 días sin marcar como entregados');
    expect(apagado.alertas[0].monto).toBe(619700000);
    expect(apagado.alertas[0].destino).toEqual({ ruta: '/dashboard/tesoreria/informes', filtros: { vista: 'sin-ejecutar', plazo: 'TODAS' } });
    expect(apagado.pendientes!.fuera_de_plazo).toEqual({ cantidad: 3521, monto: 619700000 });

    const mezcla = armarResumen({ pendientes: { cantidad: 9, monto: 900000, plazo_dias: 5,
      fuera_de_plazo: { cantidad: 30, monto: 3000000 }, vencidas: { cantidad: 4, monto: 400000 } } }, null, null);
    expect(mezcla.alertas[0].detalle).toContain('4 ya vencieron');
  });
});
