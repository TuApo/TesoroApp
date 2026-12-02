import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { NivelComer } from './nivel-stock';
import { MercadosApi } from '../servicios/mercados-api';

describe('NivelComer (estantería del stock)', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] }));

  const pintar = (stock: number, minimo: number, nivel: 'OK' | 'MINIMO' | 'AGOTADO' | 'SIN_MOVIMIENTO') => {
    const f = TestBed.createComponent(NivelComer);
    f.componentRef.setInput('stock', stock);
    f.componentRef.setInput('minimo', minimo);
    f.componentRef.setInput('nivel', nivel);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  };

  it('llena una casilla por unidad y marca el mínimo', () => {
    const el = pintar(4, 3, 'OK');
    expect(el.querySelectorAll('.casilla').length).toBe(8);
    expect(el.querySelectorAll('.casilla.llena').length).toBe(4);
    expect(el.querySelectorAll('.casilla.minimo').length).toBe(1);
    expect(el.querySelector('.nivel')?.getAttribute('aria-label')).toContain('4 unidades');
  });

  it('con más de 20 unidades muestra el resto', () => {
    const el = pintar(35, 3, 'OK');
    expect(el.querySelectorAll('.casilla').length).toBe(20);
    expect(el.querySelector('.resto')?.textContent).toContain('+15');
  });

  it('agotado y por reponer cambian el color', () => {
    expect(pintar(0, 3, 'AGOTADO').querySelector('.nivel')?.className).toContain('agotado');
    expect(pintar(2, 3, 'MINIMO').querySelector('.nivel')?.className).toContain('minimo-alcanzado');
  });
});

describe('MercadosApi (rutas del servidor)', () => {
  let api: MercadosApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(MercadosApi);
    http = TestBed.inject(HttpTestingController);
  });

  it('vende por /mercados/ventas con la clave de idempotencia', () => {
    api.vender({ oficina_id: 1, articulo_tipo: 'COMBO', articulo_id: 5, cantidad: 1, clave_idempotencia: 'k1' }).subscribe();
    const r = http.expectOne(req => req.url.endsWith('/gestion_tesoreria/v2/comercializadora/mercados/ventas'));
    expect(r.request.method).toBe('POST');
    expect(r.request.body.clave_idempotencia).toBe('k1');
    r.flush({});
  });

  it('pide el tablero de una oficina por oficina_id', () => {
    api.tablero(3).subscribe();
    const r = http.expectOne(req => req.url.endsWith('/mercados/tablero'));
    expect(r.request.params.get('oficina_id')).toBe('3');
    r.flush({});
  });

  it('sube la foto del combo como multipart al catálogo', () => {
    api.subirImagen('COMBO', 7, new Blob(['x'], { type: 'image/jpeg' }), 'combo.jpg').subscribe();
    const r = http.expectOne(req => req.url.endsWith('/catalogo/imagenes/COMBO/7'));
    expect(r.request.body instanceof FormData).toBeTrue();
    r.flush({ ok: true, imagen_version: 1 });
  });
});
