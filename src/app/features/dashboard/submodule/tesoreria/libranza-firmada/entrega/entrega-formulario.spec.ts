import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { EntregaPendiente, faltaEnEntrega } from '../entrega-bono-api';
import { EntregaFormulario } from './entrega-formulario';

describe('EntregaFormulario (R4-T7 d / R4-T8: quién recibe el bono)', () => {
  let fixture: ComponentFixture<EntregaFormulario>;
  let ultimo: EntregaPendiente | null;
  const el = () => fixture.nativeElement as HTMLElement;
  const texto = () => (el().textContent ?? '').replace(/\s+/g, ' ');

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [EntregaFormulario],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
    fixture = TestBed.createComponent(EntregaFormulario);
    fixture.componentRef.setInput('bono', {
      codigo_autorizacion: 'MER-261130-0001', tipo: 'Bono de mercado', valor: 300000, cuotas: 2,
      trabajador_nombre: 'MARIA PEREZ', trabajador_documento: '1099999001',
    });
    ultimo = null;
    fixture.componentInstance.cambio.subscribe(v => (ultimo = v));
    fixture.detectChanges();
    await fixture.whenStable();
  });

  afterEach(() => fixture.destroy());

  it('por defecto lo recibe el titular, con la casilla «Revisé el carné» y el letrero de modo prueba', () => {
    expect(texto()).toContain('Modo prueba');
    expect(texto()).toContain('Lo recibe el titular');
    expect(texto()).toContain('Lo reclama otra persona');
    expect(texto()).toContain('Revisé el carné');
    expect(ultimo?.recibe).toBe('TITULAR');
    const carne = el().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    carne.click();
    fixture.detectChanges();
    expect(ultimo?.carne_revisado).toBeTrue();
  });

  it('otra persona pide nombre, cédula y carta (en pantalla o escaneada), y no deja la cédula del titular', async () => {
    const radios = el().querySelectorAll<HTMLInputElement>('input[type="radio"]');
    radios[1].click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(ultimo?.recibe).toBe('TERCERO');
    expect(texto()).toContain('Llenar carta en pantalla');
    expect(texto()).toContain('Cargar escaneo de la carta física');
    expect(texto()).toContain('Escribe el nombre completo');
    const c = fixture.componentInstance;
    c.escribirNombre('Juan Ruiz');
    c.escribirDocumento('1099999001');
    fixture.detectChanges();
    expect(c.falta()).toContain('titular');
    c.escribirDocumento('52.123.456');
    fixture.detectChanges();
    expect(c.falta()).toContain('Falta la carta');
    expect(ultimo?.tercero_documento).toBe('52123456');
  });

  it('las reglas de lo que falta', () => {
    expect(faltaEnEntrega({ recibe: 'TITULAR', carne_revisado: false })).toBeNull();
    const carta = { clase: 'ESCANEO' as const, archivo: new Blob(['x']), nombre: 'c.jpg' };
    expect(faltaEnEntrega({ recibe: 'TERCERO', carne_revisado: true, tercero_nombre: 'Ana Ruiz', tercero_documento: '52123456', carta })).toBeNull();
    expect(faltaEnEntrega({ recibe: 'TERCERO', carne_revisado: true, tercero_nombre: 'Ana Ruiz', tercero_documento: '52123456' }, false)).toBeNull();
    expect(faltaEnEntrega({ recibe: 'TERCERO', carne_revisado: true, tercero_nombre: 'Ana', tercero_documento: '12', carta })).toContain('cédula');
  });
});
