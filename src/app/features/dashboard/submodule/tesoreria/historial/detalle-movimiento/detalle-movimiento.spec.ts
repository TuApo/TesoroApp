import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { of } from 'rxjs';

import { movimientoDeEjemplo } from '../../compartido/pruebas/datos-de-prueba';
import { MovimientoHistorial } from '../servicios/historial-api';
import { FirmasLibranzaApi } from '../../libranza-firmada/firmas-libranza-api';
import { DatosDetalleMovimiento, DetalleMovimiento } from './detalle-movimiento';

describe('DetalleMovimiento (detalle de una fila del historial)', () => {
  let fixture: ComponentFixture<DetalleMovimiento>;
  let cerrar: jasmine.Spy;

  const texto = (): string => ((fixture.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');
  const boton = (rotulo: string): HTMLButtonElement | undefined =>
    Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'))
      .find(b => (b.textContent ?? '').includes(rotulo));

  const abrir = (cambios: Partial<MovimientoHistorial> = {}, puedeReimprimir = true) => {
    cerrar = jasmine.createSpy('close');
    const datos: DatosDetalleMovimiento = { movimiento: movimientoDeEjemplo(cambios), puedeReimprimir };
    TestBed.configureTestingModule({
      imports: [DetalleMovimiento],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MAT_DIALOG_DATA, useValue: datos },
        { provide: MatDialogRef, useValue: { close: cerrar } },
        // T10 (modo prueba): el bloque «Libranza firmada» pregunta por las firmas guardadas.
        { provide: FirmasLibranzaApi, useValue: {
          listar: () => of({ transaccion_id: 1, codigo_autorizacion: null, estado: 'EJECUTADA', modo_prueba: true, disponible: true, firmas: [] }),
          archivo: () => of(new Blob()), guardar: () => of({}),
        } },
      ],
    });
    fixture = TestBed.createComponent(DetalleMovimiento);
    fixture.detectChanges();
  };

  afterEach(() => fixture?.destroy());

  it('muestra la autorización y la ejecución completas, con la diferencia entre las dos', () => {
    abrir();
    const t = texto();
    expect(t).toContain('ANA MARIA PEREZ GOMEZ');
    expect(t).toContain('C.C. 1099999001');
    expect(t).toContain('Mercado');
    expect(t).toContain('Ejecutada');
    expect(t).toContain('$ 150.000');
    expect(t).toContain('$ 142.500');
    expect(t).toContain('NATHALIA OVALLE');
    expect(t).toContain('CAJERA SOACHA');
    expect(t).toContain('MER-261111-0007');
    // R4-T6: un solo código de ejecución (autorización + «-EJ»); el que guardó otro programa no se muestra como código.
    expect(t).toContain('MER-261111-0007-EJ');
    expect(t).not.toContain('EJE-261111-0003');
    expect(t).toContain('11/11/2026 6:05');
    expect(t).toContain('Se ejecutaron $ 7.500 menos de lo autorizado.');
    expect(t).toContain('Sin observación.');
    expect(t).toContain('MOSTRADOR');
  });

  it('un pendiente del escritorio dice que no se ha ejecutado y de dónde viene', () => {
    abrir({
      estado: 'PENDIENTE', monto_ejecutado: null, ejecutado_por: null, ejecutado_en: null, codigo_ejecucion: null,
      origen: null, tipo_operacion: 'CALAMIDAD', concepto: 'Dinero Autorizacion', forma_pago: 'TRANSFERENCIA',
      giro_estado: 'PENDIENTE', observacion: 'Calamidad doméstica', cuotas: 0,
    });
    const t = texto();
    expect(t).toContain('Todavía no se ha ejecutado.');
    expect(t).toContain('Programa de escritorio');
    expect(t).toContain('Concepto registrado');
    expect(t).toContain('Dinero Autorizacion');
    expect(t).toContain('Transferencia');
    expect(t).toContain('Giro: pendiente');
    expect(t).toContain('Calamidad doméstica');
    expect(t).not.toContain('Valor ejecutado');
  });

  it('avisa del exceso cuando se ejecutó por encima, y del monto atípico', () => {
    abrir({ monto_autorizado: 100000, monto_ejecutado: 130000 });
    expect(texto()).toContain('Se ejecutaron $ 30.000 por encima de lo autorizado.');
    fixture.destroy();
    TestBed.resetTestingModule();

    abrir({ monto_autorizado: 999999999999.99, atipica: true });
    expect(texto()).toContain('Monto atípico');
    expect(texto()).not.toContain('por encima de lo autorizado');
  });

  it('cada botón cierra el diálogo con la acción que la pantalla debe ejecutar', () => {
    abrir();
    boton('Ver todo lo de esta persona')!.click();
    expect(cerrar).toHaveBeenCalledWith('persona');
    boton('Reimprimir libranza')!.click();
    expect(cerrar).toHaveBeenCalledWith('libranza');
    boton('Cerrar')!.click();
    expect(cerrar.calls.mostRecent().args[0]).toBeUndefined();
  });

  it('sin permiso de reimpresión no ofrece la libranza', () => {
    abrir({ estado: 'ANULADA', monto_ejecutado: null }, false);
    expect(boton('Reimprimir libranza')).toBeUndefined();
    expect(texto()).toContain('Se anuló: no se ejecutó.');
  });

  it('T10 (modo prueba): muestra «Libranza firmada» con sus dos opciones y sin botón para borrar', async () => {
    abrir();
    await fixture.whenStable();
    fixture.detectChanges();
    const t = texto();
    expect(t).toContain('Libranza firmada');
    expect(t).toContain('Modo prueba');
    expect(boton('Firmar en pantalla')).toBeTruthy();
    expect(boton('Adjuntar foto o escaneo')).toBeTruthy();
    expect(boton('Borrar')).toBeUndefined();
  });
});
