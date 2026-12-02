import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { CampoFecha } from './campo-fecha';
import { FechaDmyTesoreria, aDia, aFecha } from './fecha-dmy';

describe('CampoFecha (fechas DD/MM/AAAA de tesorería)', () => {
  let fixture: ComponentFixture<CampoFecha>;
  let campo: CampoFecha;
  let emitidos: string[];
  const entrada = (): HTMLInputElement => (fixture.nativeElement as HTMLElement).querySelector('input') as HTMLInputElement;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [CampoFecha], providers: [provideZonelessChangeDetection()] });
    fixture = TestBed.createComponent(CampoFecha);
    campo = fixture.componentInstance;
    emitidos = [];
    campo.cambio.subscribe(v => emitidos.push(v));
    fixture.componentRef.setInput('idCampo', 'prueba-fecha');
    fixture.componentRef.setInput('valor', '2026-11-05');
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  it('muestra el día en DD/MM/AAAA, sin importar el idioma del equipo', () => {
    expect(entrada().id).toBe('prueba-fecha');
    expect(entrada().value).toBe('05/11/2026');
  });

  it('lo tecleado a la colombiana sale como AAAA-MM-DD; algo que no es fecha sale vacío y se marca', () => {
    entrada().value = '5/11/26';
    entrada().dispatchEvent(new Event('input'));
    entrada().dispatchEvent(new Event('change'));
    expect(emitidos.at(-1)).toBe('2026-11-05');

    entrada().value = '31/02/2026';
    entrada().dispatchEvent(new Event('input'));
    entrada().dispatchEvent(new Event('change'));
    expect(emitidos.at(-1)).toBe('');
    expect(campo.invalida).toBeTrue();
  });

  it('el adaptador lee 05/11/2026 como 5 de noviembre (no 11 de mayo) y rechaza fechas que no existen', () => {
    const a = TestBed.runInInjectionContext(() => new FechaDmyTesoreria());
    expect(aDia(a.parse('05/11/2026'))).toBe('2026-11-05');
    expect(aDia(a.parse('2026-11-05'))).toBe('2026-11-05');
    expect(a.isValid(a.parse('31/02/2026') as Date)).toBeFalse();
    expect(aFecha('no-es-fecha')).toBeNull();
    expect(aDia(aFecha('2026-01-31'))).toBe('2026-01-31');
  });
});
