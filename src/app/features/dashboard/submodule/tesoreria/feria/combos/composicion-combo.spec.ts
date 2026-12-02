import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { comboDeEjemplo, microtareas } from '../pruebas/datos-de-prueba';
import { ComposicionComboFeria, errorDeCantidad } from './composicion-combo';

const FERIA = `${environment.apiUrl}/gestion_tesoreria/v2/feria`;
const PRODUCTOS = `${environment.apiUrl}/gestion_tesoreria/v2/comercializadora/productos`;
const URL = (id: number) => `${FERIA}/combos/${id}/composicion`;

describe('ComposicionComboFeria (L-T-C2c: qué productos del inventario lleva un combo)', () => {
  let fixture: ComponentFixture<ComposicionComboFeria>;
  let editor: ComposicionComboFeria;
  let http: HttpTestingController;
  const combo = comboDeEjemplo();
  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => raiz().textContent ?? '';
  const pedirComposicion = (): TestRequest => http.expectOne(r => r.url === URL(combo.id) && r.method === 'GET');

  const crear = async (respuesta: object | { error: object; status: number }, puedeEditar = true) => {
    fixture = TestBed.createComponent(ComposicionComboFeria);
    editor = fixture.componentInstance;
    fixture.componentRef.setInput('combo', combo);
    fixture.componentRef.setInput('puedeEditar', puedeEditar);
    fixture.detectChanges();
    const req = pedirComposicion();
    if ('status' in respuesta) req.flush((respuesta as any).error, { status: (respuesta as any).status, statusText: 'x' });
    else req.flush(respuesta);
    await microtareas();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ComposicionComboFeria],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('carga lo que lleva el combo y explica el modo del servidor', async () => {
    await crear({ combo_id: combo.id, items: [{ sku: 'PRD-1', cantidad: 2 }, { sku: '741064', cantidad: 1 }], modo: 'AVISAR', inventario_activo: true });
    expect(editor.renglones().map(r => `${r.sku}:${r.cantidad}`)).toEqual(['PRD-1:2', '741064:1']);
    expect(texto()).toContain('se vende igual y queda la alerta');
    expect((raiz().querySelector('#fcc-guardar') as HTMLButtonElement).disabled).toBeTrue();   // sin cambios
  });

  it('sin el lote en el servidor (404 o 409 INVENTARIO_NO_DISPONIBLE) lo dice y no ofrece editar', async () => {
    await crear({ error: { message: 'no' }, status: 404 });
    expect(raiz().querySelector('#fcc-no-disponible')).not.toBeNull();
    expect(raiz().querySelector('#fcc-guardar')).toBeNull();
    fixture.destroy();
    await crear({ error: { ok: false, codigo: 'INVENTARIO_NO_DISPONIBLE', error: 'Falta la migración' }, status: 409 });
    expect(raiz().querySelector('#fcc-no-disponible')).not.toBeNull();
  });

  it('agregar del catálogo de comercializadora, cambiar cantidades y guardar la lista ENTERA con PUT', async () => {
    await crear({ combo_id: combo.id, items: [{ sku: 'PRD-1', cantidad: 2 }], modo: 'ESTRICTO', inventario_activo: true });
    expect(texto()).toContain('NO se vende');
    editor.buscar('arroz');
    await new Promise(r => setTimeout(r, 320));
    const buscar = http.expectOne(r => r.url === PRODUCTOS);
    expect(buscar.request.params.get('q')).toBe('arroz');
    buscar.flush([{ sku: 'PRD-9', nombre: 'Arroz libra', unidad: null, ultimo_valor_unitario: 2500 }]);
    fixture.detectChanges();
    (raiz().querySelector('.fcc-resultado') as HTMLButtonElement).click();
    editor.agregar({ sku: 'PRD-9', nombre: 'Arroz libra', unidad: null, ultimo_valor_unitario: 2500 });   // dos veces: no se repite
    editor.escribirCantidad('PRD-9', '3');
    fixture.detectChanges();
    expect(editor.renglones().length).toBe(2);
    (raiz().querySelector('#fcc-guardar') as HTMLButtonElement).click();
    await microtareas();
    const put = http.expectOne(r => r.url === URL(combo.id) && r.method === 'PUT');
    expect(put.request.body).toEqual({ items: [{ sku: 'PRD-1', cantidad: 2 }, { sku: 'PRD-9', cantidad: 3 }] });
    put.flush({ combo_id: combo.id, items: [{ sku: 'PRD-1', cantidad: 2 }, { sku: 'PRD-9', cantidad: 3 }], modo: 'ESTRICTO', inventario_activo: true });
    await microtareas();
    fixture.detectChanges();
    expect(texto()).toContain('Composición guardada');
    expect(editor.renglones()[1].nombre).toBe('Arroz libra');            // el nombre se conserva tras guardar
  });

  it('cantidades mal escritas no se «arreglan»: se dice y no se guarda; un rechazo del servidor se muestra', async () => {
    await crear({ combo_id: combo.id, items: [{ sku: 'PRD-1', cantidad: 2 }], modo: 'AVISAR', inventario_activo: true });
    editor.escribirCantidad('PRD-1', '1,5');
    fixture.detectChanges();
    expect(texto()).toContain('Unidades enteras');
    expect((raiz().querySelector('#fcc-guardar') as HTMLButtonElement).disabled).toBeTrue();
    editor.escribirCantidad('PRD-1', '4');
    fixture.detectChanges();
    void editor.guardar();
    await microtareas();
    http.expectOne(r => r.url === URL(combo.id) && r.method === 'PUT')
      .flush({ ok: false, codigo: 'SKU_NO_EXISTE', error: 'El producto PRD-1 no existe.', skus: ['PRD-1'] }, { status: 400, statusText: 'x' });
    await microtareas();
    fixture.detectChanges();
    expect(texto()).toContain('No se guardó la composición');
    expect(texto()).toContain('PRD-1 no existe');
    expect(errorDeCantidad('0')).not.toBeNull();
    expect(errorDeCantidad('1001')).not.toBeNull();
    expect(errorDeCantidad(' 12 ')).toBeNull();
  });

  it('quien no administra la ve pero no la cambia', async () => {
    await crear({ combo_id: combo.id, items: [{ sku: 'PRD-1', cantidad: 2 }], modo: 'AVISAR', inventario_activo: true }, false);
    expect(raiz().querySelector('#fcc-guardar')).toBeNull();
    expect(raiz().querySelector('#fcc-buscar')).toBeNull();
    expect((raiz().querySelector('#fcc-cantidad-0') as HTMLInputElement).disabled).toBeTrue();
  });
});
