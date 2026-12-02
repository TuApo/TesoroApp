import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of, throwError } from 'rxjs';

import { ParametrizacionVacantesService } from '../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { SalarioMinimoComponent } from './salario-minimo.component';

describe('SalarioMinimoComponent (valores-legales/salario-minimo)', () => {
  const filas = [
    { id: 2, anio: 2026, salario_minimo: 1423500, auxilio_transporte: 200000, observacion: 'Decreto 2026' },
    { id: 1, anio: 2025, salario_minimo: 1423500, auxilio_transporte: 200000, observacion: null },
  ];

  let svc: jasmine.SpyObj<ParametrizacionVacantesService>;
  let dialog: { open: jasmine.Spy };
  let snack: { open: jasmine.Spy };
  let respuestaDialogo: any;

  beforeEach(() => {
    svc = jasmine.createSpyObj<ParametrizacionVacantesService>('ParametrizacionVacantesService',
      ['listarSalarioMinimo', 'guardarSalarioMinimo']);
    svc.listarSalarioMinimo.and.returnValue(of(filas as any));
    svc.guardarSalarioMinimo.and.returnValue(of({} as any));
    respuestaDialogo = undefined;
    dialog = { open: jasmine.createSpy('open').and.callFake(() => ({ afterClosed: () => of(respuestaDialogo) })) };
    snack = { open: jasmine.createSpy('open') };

    TestBed.configureTestingModule({
      imports: [SalarioMinimoComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        { provide: ParametrizacionVacantesService, useValue: svc },
      ],
    });
    // MatDialogModule/MatSnackBarModule del componente traen sus propios proveedores: se pisan aquí.
    TestBed.overrideProvider(MatDialog, { useValue: dialog });
    TestBed.overrideProvider(MatSnackBar, { useValue: snack });
  });

  async function montar() {
    const fixture = TestBed.createComponent(SalarioMinimoComponent);
    await fixture.whenStable();
    return fixture;
  }

  it('carga el salario mínimo al iniciar y formatea los pesos', async () => {
    const fixture = await montar();
    expect(svc.listarSalarioMinimo).toHaveBeenCalledTimes(1);
    const f = fixture.componentInstance.salariosMinimos();
    expect(f.length).toBe(2);
    expect(f[0].salarioTxt).toBe('$' + (1423500).toLocaleString('es-CO', { maximumFractionDigits: 0 }));
    expect(f[0].auxilioTxt).toBe('$' + (200000).toLocaleString('es-CO', { maximumFractionDigits: 0 }));
  });

  it('pinta el marco común, la pestaña y el botón «Nuevo año»', async () => {
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-pagina-parametrizacion .pp-titulo')?.textContent?.trim()).toBe('Salario mínimo y auxilio');
    const pestañas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(pestañas).toEqual(['Salario mínimo y auxilio']);
    expect(el.querySelector('.btn-nuevo-anio')?.textContent).toContain('Nuevo año');
    expect(el.querySelector('app-standard-filter-table')).not.toBeNull();
  });

  it('«Nuevo año» propone el siguiente año y guarda con PUT por año', async () => {
    const fixture = await montar();
    respuestaDialogo = { anio: 2027, salario_minimo: '1500000', auxilio_transporte: '210000', observacion: 'x' };
    fixture.componentInstance.nuevoSalarioMinimo();

    const cfg = dialog.open.calls.mostRecent().args[1];
    expect(cfg.data.title).toBe('Nuevo año');
    expect(cfg.data.value.anio).toBe(Math.max(new Date().getFullYear(), 2027));
    expect(cfg.data.fields.find((c: any) => c.name === 'anio').disabled).toBeFalse();

    expect(svc.guardarSalarioMinimo).toHaveBeenCalledWith(2027,
      { salario_minimo: 1500000, auxilio_transporte: 210000, observacion: 'x' });
    expect(snack.open).toHaveBeenCalledWith('Año agregado', 'OK', { duration: 2500 });
    expect(svc.listarSalarioMinimo).toHaveBeenCalledTimes(2);
  });

  it('«Editar» bloquea el año y guarda sobre el año de la fila', async () => {
    const fixture = await montar();
    respuestaDialogo = { salario_minimo: 1423500, auxilio_transporte: 200000 };
    fixture.componentInstance.editarSalarioMinimo(filas[1] as any);

    const cfg = dialog.open.calls.mostRecent().args[1];
    expect(cfg.data.title).toBe('Salario mínimo 2025');
    expect(cfg.data.fields.find((c: any) => c.name === 'anio').disabled).toBeTrue();
    expect(svc.guardarSalarioMinimo).toHaveBeenCalledWith(2025,
      { salario_minimo: 1423500, auxilio_transporte: 200000, observacion: null });
    expect(snack.open).toHaveBeenCalledWith('Año actualizado', 'OK', { duration: 2500 });
  });

  it('cancelar el diálogo no guarda', async () => {
    const fixture = await montar();
    respuestaDialogo = undefined;
    fixture.componentInstance.nuevoSalarioMinimo();
    expect(svc.guardarSalarioMinimo).not.toHaveBeenCalled();
  });

  it('muestra el {error, codigo} del backend al fallar el guardado', async () => {
    const fixture = await montar();
    svc.guardarSalarioMinimo.and.returnValue(throwError(() => ({ error: { error: 'Año fuera de rango', codigo: 'ANIO' } })));
    respuestaDialogo = { anio: 2027, salario_minimo: 1, auxilio_transporte: 0 };
    fixture.componentInstance.nuevoSalarioMinimo();
    expect(snack.open).toHaveBeenCalledWith('Año fuera de rango [ANIO]', 'Cerrar', { duration: 6000 });
  });

  it('sin detalle del backend usa el mensaje por defecto al cargar', async () => {
    svc.listarSalarioMinimo.and.returnValue(throwError(() => ({ status: 500 })));
    await montar();
    expect(snack.open).toHaveBeenCalledWith('No se pudo cargar el salario mínimo por año', 'Cerrar', { duration: 6000 });
  });
});
