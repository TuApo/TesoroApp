import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';

import { EntregaBonoApi, EntregaDeBono } from '../entrega-bono-api';
import { EntregaBono } from './entrega-bono';

function respuesta(cambios: Partial<EntregaDeBono> = {}): EntregaDeBono {
  return {
    transaccion_id: 900, codigo_autorizacion: 'MER-261130-0001', numero_documento: '1099999001', estado: 'EJECUTADA',
    modo_prueba: true, disponible: true, carta_obligatoria: true, vigente: null, registros: [], ...cambios,
  };
}

describe('EntregaBono (quién recibió el bono, modo prueba)', () => {
  let fixture: ComponentFixture<EntregaBono>;
  let api: { consultar: jasmine.Spy; registrar: jasmine.Spy; carta: jasmine.Spy };
  const texto = () => ((fixture.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');

  async function crear(consulta: unknown, entradas: Record<string, unknown> = {}, registro: unknown = of({ id: 7, texto: 'Recibió: el titular (carné revisado)' })) {
    api = {
      consultar: jasmine.createSpy('consultar').and.returnValue(consulta),
      registrar: jasmine.createSpy('registrar').and.returnValue(registro),
      carta: jasmine.createSpy('carta').and.returnValue(of(new Blob(['%PDF-'], { type: 'application/pdf' }))),
    };
    await TestBed.configureTestingModule({
      imports: [EntregaBono],
      providers: [provideZonelessChangeDetection(), { provide: EntregaBonoApi, useValue: api }],
    }).compileComponents();
    fixture = TestBed.createComponent(EntregaBono);
    fixture.componentRef.setInput('transaccionId', 900);
    for (const [k, v] of Object.entries(entradas)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    await fixture.whenStable();
    // registrar → consultar son dos promesas seguidas: se deja correr la cola antes de mirar.
    await new Promise(r => setTimeout(r, 0));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => fixture?.destroy());

  it('muestra «Recibió: …» del registro vigente y la carta', async () => {
    await crear(of(respuesta({
      vigente: { id: 9, transaccion_id: 900, recibe: 'TERCERO', tercero_nombre: 'ANA RUIZ', tercero_documento: '52123456',
        carta_clase: 'ESCANEO', carta_tipo: 'image/jpeg', con_carta: true, carne_revisado: true, registrada_por: 'cajera@x.co',
        registrada_en: '2026-11-30T12:00:00Z', texto: 'Recibió: ANA RUIZ, C.C. 52123456, con carta (escaneada)' },
    })));
    expect(texto()).toContain('Modo prueba');
    expect(texto()).toContain('Recibió: ANA RUIZ, C.C. 52123456, con carta (escaneada)');
    expect(texto()).toContain('Ver carta');
    expect(texto()).toContain('Guardar otro registro');
  });

  it('con lo llenado antes de ejecutar lo registra de una vez', async () => {
    await crear(of(respuesta()), { pendiente: { recibe: 'TITULAR', carne_revisado: true } });
    expect(api.registrar).toHaveBeenCalledWith(900, { recibe: 'TITULAR', carne_revisado: true });
    expect(texto()).toContain('Quedó registrado');
  });

  it('si el registro falla, ofrece reintentar', async () => {
    await crear(of(respuesta()), { pendiente: { recibe: 'TITULAR', carne_revisado: false } },
      throwError(() => new HttpErrorResponse({ status: 500, error: { codigo: 'X', mensaje: 'falló' } })));
    expect(texto()).toContain('Reintentar');
  });

  it('un bono sin ejecutar no se registra; un servidor viejo lo dice sin romper', async () => {
    await crear(of(respuesta({ estado: 'PENDIENTE' })));
    expect(texto()).toContain('todavía no se ha entregado');
    expect(texto()).not.toContain('Registrar quién recibió');
    fixture.destroy();
    TestBed.resetTestingModule();
    await crear(throwError(() => new HttpErrorResponse({ status: 404, error: {} })));
    expect(texto()).toContain('todavía no está activo');
  });
});
