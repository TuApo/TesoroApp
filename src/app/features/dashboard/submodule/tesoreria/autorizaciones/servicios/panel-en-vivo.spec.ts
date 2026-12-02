import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { PanelEnVivo } from './panel-en-vivo';

const URL_PANEL = (doc: string) => `${environment.apiUrl}/gestion_tesoreria/v2/personas/${doc}/panel`;

describe('PanelEnVivo (cupo en tiempo real)', () => {
  let vivo: PanelEnVivo;
  let http: HttpTestingController;

  const panel = (cupo: number) => ({ existe: true, numero_documento: '100', cupo: { aprobado: true, cupo_disponible: cupo } });

  beforeEach(() => {
    jasmine.clock().install();
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), PanelEnVivo],
    });
    vivo = TestBed.inject(PanelEnVivo);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    jasmine.clock().uninstall();
  });

  it('abrir consulta de inmediato y deja el panel al llegar', () => {
    vivo.abrir('100', 'MERCADO');
    expect(vivo.cargando()).toBeTrue();
    http.expectOne(r => r.url === URL_PANEL('100')).flush(panel(800000));
    expect(vivo.cargando()).toBeFalse();
    expect(vivo.panel()?.cupo?.cupo_disponible).toBe(800000);
  });

  it('al teclear espera ~400 ms y hace UNA sola consulta con el último valor', () => {
    vivo.abrir('100', 'MERCADO');
    http.expectOne(r => r.url === URL_PANEL('100')).flush(panel(800000));

    vivo.recalcular(2, 2);
    jasmine.clock().tick(150);
    vivo.recalcular(25, 2);
    jasmine.clock().tick(150);
    vivo.recalcular(250000, 2);
    expect(vivo.recalculando()).toBeTrue();
    jasmine.clock().tick(399);
    http.expectNone(r => r.url === URL_PANEL('100'));

    jasmine.clock().tick(1);
    const req = http.expectOne(r => r.url === URL_PANEL('100'));
    expect(req.request.params.get('monto')).toBe('250000');
    expect(req.request.params.get('cuotas')).toBe('2');
    req.flush(panel(800000));
    expect(vivo.recalculando()).toBeFalse();
  });

  it('reunión 20-nov: elegir un producto especial vuelve a preguntar YA con producto_especial_id; al abrir otra persona se suelta', () => {
    vivo.abrir('100', 'MERCADO');
    http.expectOne(r => r.url === URL_PANEL('100')).flush(panel(800000));

    vivo.elegirProductoEspecial(7);
    const conProducto = http.expectOne(r => r.url === URL_PANEL('100'));
    expect(conProducto.request.params.get('producto_especial_id')).toBe('7');
    conProducto.flush(panel(1064000));
    expect(vivo.panel()?.cupo?.cupo_disponible).toBe(1064000);

    // El mismo producto no vuelve a preguntar.
    vivo.elegirProductoEspecial(7);
    http.expectNone(r => r.url === URL_PANEL('100'));

    vivo.abrir('200', 'MERCADO');
    const otra = http.expectOne(r => r.url === URL_PANEL('200'));
    expect(otra.request.params.has('producto_especial_id')).toBeFalse();
    otra.flush(panel(500000));
  });

  it('R4-T5: el carrito va como productos=id:cant; con una línea también producto_especial_id, con varias solo productos', () => {
    vivo.abrir('100', 'MERCADO');
    http.expectOne(r => r.url === URL_PANEL('100')).flush(panel(800000));
    expect(vivo.panelSinProductos()?.cupo?.cupo_disponible).toBe(800000);
    expect(vivo.productosDelPanel()).toBeNull();

    vivo.elegirProductos([{ id: 12, cantidad: 1 }], 80000);
    const una = http.expectOne(r => r.url === URL_PANEL('100'));
    expect(una.request.params.get('productos')).toBe('12:1');
    expect(una.request.params.get('producto_especial_id')).toBe('12');
    expect(una.request.params.get('monto')).toBe('80000');
    una.flush(panel(600000));
    expect(vivo.productosDelPanel()).toBe('12:1');
    // El panel sin productos se conserva: de él sale el tope de la persona.
    expect(vivo.panelSinProductos()?.cupo?.cupo_disponible).toBe(800000);

    vivo.elegirProductos([{ id: 12, cantidad: 1 }, { id: 15, cantidad: 2 }], 120000);
    const varias = http.expectOne(r => r.url === URL_PANEL('100'));
    expect(varias.request.params.get('productos')).toBe('12:1,15:2');
    expect(varias.request.params.has('producto_especial_id')).toBeFalse();
    varias.flush(panel(600000));

    // El mismo carrito con el mismo valor no vuelve a preguntar.
    vivo.elegirProductos([{ id: 12, cantidad: 1 }, { id: 15, cantidad: 2 }], 120000);
    http.expectNone(r => r.url === URL_PANEL('100'));

    // Soltarlo no pregunta; la recarga que sigue va sin productos.
    vivo.soltarProductos();
    http.expectNone(r => r.url === URL_PANEL('100'));
    vivo.recargar(null, null);
    const sin = http.expectOne(r => r.url === URL_PANEL('100'));
    expect(sin.request.params.has('productos')).toBeFalse();
    sin.flush(panel(450000));
    expect(vivo.productosDelPanel()).toBeNull();
    expect(vivo.panelSinProductos()?.cupo?.cupo_disponible).toBe(450000);
  });

  it('descarta la respuesta vieja: si se cambió el valor mientras llegaba, no pisa el panel', () => {
    vivo.abrir('100', 'MERCADO');
    http.expectOne(r => r.url === URL_PANEL('100')).flush(panel(800000));

    vivo.recalcular(100000, 2);
    jasmine.clock().tick(400);
    const vieja = http.expectOne(r => r.url === URL_PANEL('100'));

    // Antes de que llegue la respuesta, la cajera cambia el valor: la consulta en curso se cancela.
    vivo.recalcular(300000, 2);
    expect(vieja.cancelled).toBeTrue();
    jasmine.clock().tick(400);
    const nueva = http.expectOne(r => r.url === URL_PANEL('100'));
    expect(nueva.request.params.get('monto')).toBe('300000');
    nueva.flush(panel(500000));
    expect(vivo.panel()?.cupo?.cupo_disponible).toBe(500000);
  });

  it('al cambiar de persona, la respuesta de la anterior no aparece', () => {
    vivo.abrir('100', 'MERCADO');
    const primera = http.expectOne(r => r.url === URL_PANEL('100'));
    vivo.abrir('200', 'MERCADO');
    expect(primera.cancelled).toBeTrue();
    http.expectOne(r => r.url === URL_PANEL('200'))
      .flush({ existe: true, numero_documento: '200', cupo: { aprobado: true, cupo_disponible: 100000 } });
    expect(vivo.panel()?.numero_documento).toBe('200');
  });

  it('si falla una actualización conserva el último panel y avisa', () => {
    vivo.abrir('100', 'MERCADO');
    http.expectOne(r => r.url === URL_PANEL('100')).flush(panel(800000));
    vivo.recalcular(50000, 2);
    jasmine.clock().tick(400);
    http.expectOne(r => r.url === URL_PANEL('100')).error(new ProgressEvent('error'), { status: 0 });
    expect(vivo.panel()?.cupo?.cupo_disponible).toBe(800000);
    expect(vivo.error()?.sinConexion).toBeTrue();
    expect(vivo.recalculando()).toBeFalse();
  });

  it('cerrar suelta a la persona y cancela lo pendiente', () => {
    vivo.abrir('100', 'MERCADO');
    http.expectOne(r => r.url === URL_PANEL('100')).flush(panel(800000));
    vivo.recalcular(50000, 2);
    vivo.cerrar();
    jasmine.clock().tick(1000);
    http.expectNone(r => r.url === URL_PANEL('100'));
    expect(vivo.panel()).toBeNull();
  });
});
