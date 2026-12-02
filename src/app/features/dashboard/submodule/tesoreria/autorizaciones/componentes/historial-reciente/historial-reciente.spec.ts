import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { MovimientoReciente } from '../../servicios/autorizaciones-api';
import { HistorialRecienteAutz } from './historial-reciente';

function movimiento(cambios: Partial<MovimientoReciente> = {}): MovimientoReciente {
  return {
    id: 1, codigo_autorizacion: 'MER-261101-0003', tipo_operacion: 'MERCADO', concepto: 'Mercado',
    monto_autorizado: 100000, monto_ejecutado: 95000, cuotas: 2, estado: 'EJECUTADA',
    autorizado_en: '2026-11-01T15:00:00Z', autorizado_por: 'Carlos Ruiz', sede_autorizacion: 'SOACHA',
    ejecutado_en: '2026-11-01T16:00:00Z', sede_ejecucion: 'FONTIBON', origen: 'MOSTRADOR',
    ...cambios,
  };
}

describe('HistorialRecienteAutz', () => {
  let fixture: ComponentFixture<HistorialRecienteAutz>;

  const pintar = (movimientos: MovimientoReciente[] | null) => {
    fixture = TestBed.createComponent(HistorialRecienteAutz);
    fixture.componentRef.setInput('movimientos', movimientos);
    fixture.detectChanges();
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HistorialRecienteAutz],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
  });

  afterEach(() => fixture?.destroy());

  it('sin movimientos lo dice en vez de pintar una tabla vacía', () => {
    pintar([]);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('no tiene movimientos recientes');
    expect((fixture.nativeElement as HTMLElement).querySelector('table')).toBeNull();
    pintar(null);
    expect((fixture.nativeElement as HTMLElement).querySelector('table')).toBeNull();
  });

  it('pinta valor autorizado y ejecutado, cuotas, estado, sedes y quién autorizó', () => {
    pintar([movimiento()]);
    const t = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(t).toContain('01/11/2026');
    expect(t).toContain('Mercado');
    expect(t).toContain('MER-261101-0003');
    expect(t).toContain('$ 100.000');
    expect(t).toContain('$ 95.000');
    expect(t).toContain('Ejecutada');
    expect(t).toContain('SOACHA → FONTIBON');
    expect(t).toContain('Carlos Ruiz');
  });

  it('marca lo de HOY y deja sin marcar lo anterior', () => {
    pintar([
      movimiento({ id: 1, autorizado_en: new Date().toISOString(), ejecutado_en: null, estado: 'PENDIENTE', monto_ejecutado: null }),
      movimiento({ id: 2 }),
    ]);
    const filas = (fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr');
    expect(filas.length).toBe(2);
    expect(filas[0].classList.contains('de-hoy')).toBeTrue();
    expect(filas[0].textContent).toContain('Hoy');
    expect(filas[0].textContent).toContain('Pendiente');
    expect(filas[1].classList.contains('de-hoy')).toBeFalse();
  });

  it('solo ofrece reimprimir la libranza cuando la pantalla lo pide, y nunca para lo anulado', () => {
    pintar([movimiento()]);
    expect((fixture.nativeElement as HTMLElement).querySelector('td.accion')).toBeNull();

    fixture = TestBed.createComponent(HistorialRecienteAutz);
    fixture.componentRef.setInput('movimientos', [movimiento({ id: 5 }), movimiento({ id: 6, estado: 'ANULADA' })]);
    fixture.componentRef.setInput('conLibranza', true);
    const pedidos: number[] = [];
    const vistas: number[] = [];
    fixture.componentInstance.reimprimir.subscribe(m => pedidos.push(m.id));
    fixture.componentInstance.verLibranza.subscribe(m => vistas.push(m.id));
    fixture.detectChanges();
    // T-A2 (24-nov): por cada libranza, el ojito (vista previa) y «Reimprimir»; lo anulado no tiene ninguno.
    // R4-T7 (30-nov, r4-codigos): y «Firma» (firmar después, quién recibió, carta de autorización).
    const botones = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('td.accion button');
    expect(botones.length).toBe(3);
    expect(botones[2].textContent).toContain('Firma');
    botones[0].click();
    botones[1].click();
    expect(vistas).toEqual([5]);
    expect(pedidos).toEqual([5]);
  });

  it('un histórico sin tipo muestra el concepto que tenía guardado', () => {
    pintar([movimiento({ tipo_operacion: 'OTRO', concepto: 'Seguro Funerario' })]);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Seguro Funerario');
  });

  it('R4-T5: muestra los productos especiales que llevó el bono; sin la clave, como antes', () => {
    pintar([movimiento({ id: 1, productos_texto: 'Kit spa ×1 · Brochas ×2' }), movimiento({ id: 2, codigo_autorizacion: 'MER-261101-0004' })]);
    const filas = (fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr');
    expect(filas[0].querySelector('.productos')?.textContent).toContain('Kit spa ×1 · Brochas ×2');
    expect(filas[1].querySelector('.productos')).toBeNull();
  });
});
