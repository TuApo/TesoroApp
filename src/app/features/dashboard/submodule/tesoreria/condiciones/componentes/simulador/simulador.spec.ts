import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { pruebaDeEjemplo } from '../../pruebas/datos-condiciones';
import { SimuladorCondiciones } from './simulador';

const URL = `${environment.apiUrl}/gestion_tesoreria/v2/condiciones/probar`;

describe('SimuladorCondiciones («Pruébalo con un trabajador»)', () => {
  let fixture: ComponentFixture<SimuladorCondiciones>;
  let sim: SimuladorCondiciones;
  let http: HttpTestingController;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');

  beforeEach(() => {
    jasmine.clock().install();
    TestBed.configureTestingModule({
      imports: [SimuladorCondiciones],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SimuladorCondiciones);
    sim = fixture.componentInstance;
    fixture.componentRef.setInput('roles', [{ clave: '', etiqueta: 'Rol sin bono' }, { clave: 'TIENDA', etiqueta: 'TIENDA' }]);
  });

  afterEach(() => {
    http.verify();
    fixture.destroy();
    jasmine.clock().uninstall();
  });

  it('pregunta al servidor con una pausa y pinta HOY y CON TU CAMBIO con la frase', () => {
    fixture.detectChanges();
    http.expectNone(URL);
    jasmine.clock().tick(300);
    const req = http.expectOne(URL);
    expect(req.request.method).toBe('POST');
    expect(req.request.body.propuesta).toBeNull();
    expect(req.request.body.caso).toEqual(jasmine.objectContaining({ tipo_operacion: 'MERCADO', ya_debe: 0, pide: 0, rol: '' }));
    req.flush(pruebaDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('Lleva 20 días en la empresa');
    expect(texto()).toContain('Sí puede');
    expect(texto()).toContain('le quedan $ 350.000');
    expect(texto()).toContain('Ingresó el 22 oct 2026 y lleva 20 días');
  });

  it('varias teclas seguidas = una sola consulta (la última)', () => {
    fixture.detectChanges();
    jasmine.clock().tick(300);
    http.expectOne(URL).flush(pruebaDeEjemplo());
    sim.pide.set(100000);
    fixture.detectChanges();
    jasmine.clock().tick(100);
    sim.pide.set(150000);
    fixture.detectChanges();
    jasmine.clock().tick(300);
    const req = http.expectOne(URL);
    expect(req.request.body.caso.pide).toBe(150000);
    req.flush(pruebaDeEjemplo());
  });

  it('con una propuesta, la tarjeta CON TU CAMBIO se resalta y manda su veredicto; si se pasa del cupo lo dice', () => {
    fixture.componentRef.setInput('propuesta', { pestanas: [{ clave: 'MERCADO', campos: [{ codigo: 'MERCADO_CUOTAS_MAXIMAS', valor: 6 }] }] });
    sim.yaDebe.set(300000);
    sim.pide.set(100000);
    fixture.detectChanges();
    jasmine.clock().tick(300);
    const req = http.expectOne(URL);
    expect(req.request.body.propuesta.pestanas[0].clave).toBe('MERCADO');
    req.flush(pruebaDeEjemplo({
      con_cambio: { puede: false, tope: 350000, bono: 0, usado: 300000, disponible: 50000, le_quedan: 0, motivo: 'Pide más de lo que le queda.', reglas: [] },
    }));
    fixture.detectChanges();
    expect(raiz().querySelector('.sim-v--cambio')?.getAttribute('data-puede')).toBe('false');
    expect(texto()).toContain('Pide más de lo que le queda.');
    expect(texto()).toContain('Se pasa por $ 50.000');
  });

  it('elegir el rol lo avisa (la escalera dibuja su bono) y lo manda en el caso', () => {
    const roles: string[] = [];
    sim.rolCambio.subscribe(r => roles.push(r));
    fixture.detectChanges();
    jasmine.clock().tick(300);
    http.expectOne(URL).flush(pruebaDeEjemplo());
    sim.ponerRol('TIENDA');
    expect(roles).toEqual(['TIENDA']);
    fixture.detectChanges();
    jasmine.clock().tick(300);
    const req = http.expectOne(URL);
    expect(req.request.body.caso.rol).toBe('TIENDA');
    req.flush(pruebaDeEjemplo());
  });

  it('si el simulador falla lo dice con «Reintentar»', () => {
    fixture.detectChanges();
    jasmine.clock().tick(300);
    http.expectOne(URL).flush({}, { status: 500, statusText: 'Error' });
    fixture.detectChanges();
    expect(texto()).toContain('Reintentar');
    sim.reintentar();
    jasmine.clock().tick(1);
    http.expectOne(URL).flush(pruebaDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('Sí puede');
  });
});
