import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';

import { SaldosApi, UltimoDesprendible } from '../../servicios/saldos-api';
import { SaldoDesprendible } from './saldo-desprendible';

/** Datos de ejemplo (no de una persona real): el caso de la reunión del 20-nov con otros números. */
function leido(cambios: Partial<UltimoDesprendible> = {}): UltimoDesprendible {
  return {
    cedula: '1000000001', estado: 'LEIDO', mensaje: null,
    tesoreria: { numero_documento: '1000000001', nombre: 'PERSONA DE EJEMPLO', activo: true,
      saldos: 0, fondos: 200000, fondo: 236000, deuda_total: 436000 },
    desprendible: { concepto: 'NOMINA DEL 01 al 15 NOVIEMBRE 2026', fecha_subida: '2026-11-13',
      enlace: 'https://drive.google.com/file/d/abc/view', encabezado: 'NOMINA DEL 01 AL 15 NOVIEMBRE 2026', con_detalle: true,
      saldo_anterior: 0, adelanto_efectivo: 0, adelanto_mercado: 55000, saldo_total: 55000, descuento_total: 55000,
      saldo_total_final: 0, fondo_empleados: 244500, casino: 19800 },
    comparacion: { saldo_coincide: true, diferencia_saldo: 0, fondo_en_dos_columnas: true },
    recientes: [{ concepto: 'NOMINA DEL 01 al 15 NOVIEMBRE 2026', fecha_subida: '2026-11-13' }],
    ...cambios,
  };
}

describe('SaldoDesprendible (Tesorería › Consulta › saldo según el último desprendible)', () => {
  let fixture: ComponentFixture<SaldoDesprendible>;
  let api: { ultimoDesprendible: jasmine.Spy };
  const texto = () => ((fixture.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');

  async function crear(cedula: string | null, respuesta: unknown): Promise<void> {
    api = { ultimoDesprendible: jasmine.createSpy('ultimoDesprendible').and.returnValue(respuesta) };
    await TestBed.configureTestingModule({
      imports: [SaldoDesprendible],
      providers: [provideZonelessChangeDetection(), { provide: SaldosApi, useValue: api }],
    }).compileComponents();
    fixture = TestBed.createComponent(SaldoDesprendible);
    fixture.componentRef.setInput('cedula', cedula);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => fixture?.destroy());

  it('muestra el saldo final del desprendible al lado del de tesorería y avisa el fondo contado en dos columnas', async () => {
    await crear('1000000001', of(leido()));
    expect(api.ultimoDesprendible).toHaveBeenCalledOnceWith('1000000001');
    const t = texto();
    expect(t).toContain('Saldo total final (desprendible)');
    expect(t).toContain('Coincide con el desprendible');
    expect(t).toContain('Fondo de empleados');
    expect(t).toContain('puede estar contado dos veces');
    expect((fixture.nativeElement as HTMLElement).querySelector('a')?.getAttribute('href')).toBe('https://drive.google.com/file/d/abc/view');
  });

  it('si no coincide, dice la diferencia y que se corrige con la carga de saldos', async () => {
    await crear('1000000001', of(leido({ comparacion: { saldo_coincide: false, diferencia_saldo: 120000, fondo_en_dos_columnas: false } })));
    expect(texto()).toContain('se corrige con la carga de saldos');
    expect(texto()).not.toContain('puede estar contado dos veces');
  });

  it('sin desprendibles o sin el bloque de préstamos, lo explica con el mensaje del servidor', async () => {
    await crear('1000000001', of(leido({ estado: 'SIN_DESPRENDIBLES', mensaje: 'No hay desprendibles de nomina cargados para esta cedula.',
      desprendible: null, comparacion: null })));
    expect(texto()).toContain('No hay desprendibles de nomina cargados');
  });

  it('si el servidor aún no tiene la consulta (404 sin código), lo dice sin romper la pantalla', async () => {
    await crear('1000000001', throwError(() => new HttpErrorResponse({ status: 404, error: null })));
    expect(texto()).toContain('todavía no está disponible en el servidor');
  });

  it('sin cédula no consulta; mientras lee, lo indica', async () => {
    await crear(null, of(leido()));
    expect(api.ultimoDesprendible).not.toHaveBeenCalled();
    fixture.destroy();
    TestBed.resetTestingModule();
    await crear('1000000001', new Subject<UltimoDesprendible>());
    expect(texto()).toContain('Leyendo el último desprendible');
  });
});
