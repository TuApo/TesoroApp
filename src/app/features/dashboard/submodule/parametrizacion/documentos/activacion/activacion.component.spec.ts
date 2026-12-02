import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of, throwError } from 'rxjs';

import { ParametrizacionVacantesService } from '../../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { TemporalesService } from '../../../users/services/parametrizacion-vacantes/temporales.service';
import { ActivacionComponent } from './activacion.component';

describe('ActivacionComponent (documentos/activacion)', () => {
  const temporales = [
    { id: 1, temporal_key: 'APOYO', nombre_display: 'Apoyo Laboral' },
    { id: 2, temporal_key: 'ALIANZA', nombre_display: 'Tu Alianza' },
  ];
  const resumen = [
    { empresa_vacante_id: 10, empresa_usuaria_ref: 100, temporal_config_ref: 1, nombre_excel: 'Flores A',
      activo: true, documentos: 0, sin_parametrizacion: true, modo_temporal: 'OFF' },
    { empresa_vacante_id: 11, empresa_usuaria_ref: 101, temporal_config_ref: 1, nombre_excel: null,
      activo: false, documentos: 0, sin_parametrizacion: true, modo_temporal: 'OFF' },
  ];

  let svc: jasmine.SpyObj<ParametrizacionVacantesService>;
  let temporalesSvc: jasmine.SpyObj<TemporalesService>;
  let dialog: { open: jasmine.Spy };
  let snack: { open: jasmine.Spy };
  let confirma: boolean;

  beforeEach(() => {
    svc = jasmine.createSpyObj<ParametrizacionVacantesService>('ParametrizacionVacantesService',
      ['listarEmpresas', 'resumenDocumentosEmpresas', 'modoDocumentos', 'listarModosDocumentos', 'fijarModoDocumentos']);
    svc.listarEmpresas.and.returnValue(of([{ id: 11, nombre: 'Rosas B' }] as any));
    svc.resumenDocumentosEmpresas.and.returnValue(of(resumen as any));
    svc.modoDocumentos.and.returnValue(of({ temporal_config_ref: 1, modo: 'OFF', observacion: null, updated_at: null }));
    svc.listarModosDocumentos.and.returnValue(of([{ temporal_config_ref: 1, modo: 'SOMBRA', observacion: null, updated_at: null }]));
    svc.fijarModoDocumentos.and.returnValue(of({ temporal_config_ref: 1, modo: 'ON', observacion: null, updated_at: null }));
    temporalesSvc = jasmine.createSpyObj<TemporalesService>('TemporalesService', ['listar']);
    temporalesSvc.listar.and.returnValue(of(temporales as any));
    confirma = true;
    dialog = { open: jasmine.createSpy('open').and.callFake(() => ({ afterClosed: () => of(confirma) })) };
    snack = { open: jasmine.createSpy('open') };

    TestBed.configureTestingModule({
      imports: [ActivacionComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: ParametrizacionVacantesService, useValue: svc },
        { provide: TemporalesService, useValue: temporalesSvc },
      ],
    });
    TestBed.overrideProvider(MatDialog, { useValue: dialog });
    TestBed.overrideProvider(MatSnackBar, { useValue: snack });
  });

  async function montar() {
    const fixture = TestBed.createComponent(ActivacionComponent);
    await fixture.whenStable();
    return fixture;
  }

  it('hace las cargas iniciales de la temporal por defecto', async () => {
    const fixture = await montar();
    expect(temporalesSvc.listar).toHaveBeenCalledOnceWith(false);
    expect(svc.listarEmpresas).toHaveBeenCalledTimes(1);
    expect(svc.resumenDocumentosEmpresas).toHaveBeenCalledOnceWith(1);
    expect(svc.modoDocumentos).toHaveBeenCalledOnceWith(1);
    expect(svc.listarModosDocumentos).toHaveBeenCalledTimes(1);
    const c = fixture.componentInstance;
    expect(c.modoDocs()).toBe('OFF');
    // La excluida (activo=false) no es un pendiente.
    expect(c.empresasDocsSinParametrizar().map(e => e.empresa_vacante_id)).toEqual([10]);
    expect(c.filasModos()[0].temporalTxt).toBe('Apoyo Laboral');
  });

  it('pinta el marco común, su pestaña y el interruptor', async () => {
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.pp-titulo')?.textContent?.trim()).toBe('Activación por temporal');
    const pestanas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(pestanas).toEqual(['Modo por temporal (OFF/SOMBRA/ON)']);
    expect(el.querySelectorAll('mat-button-toggle').length).toBe(3);
    expect(el.textContent).toContain('Flores A');
  });

  it('pasar a ON confirma avisando de las empresas sin documentos y guarda', async () => {
    const fixture = await montar();
    const grupo = { value: 'ON' } as any;
    fixture.componentInstance.cambiarModoDocs('ON', grupo);
    const data = dialog.open.calls.mostRecent().args[1].data;
    expect(data.titulo).toBe('¿Pasar Apoyo Laboral a ON?');
    expect(data.html).toContain('1 empresa(s) de esta temporal no tienen documentos parametrizados');
    expect(svc.fijarModoDocumentos).toHaveBeenCalledOnceWith(1, { modo: 'ON' });
    expect(fixture.componentInstance.modoDocs()).toBe('ON');
    expect(svc.resumenDocumentosEmpresas).toHaveBeenCalledTimes(2);
    expect(svc.listarModosDocumentos).toHaveBeenCalledTimes(2);
  });

  it('si se cancela, el grupo de botones vuelve al modo anterior y no se guarda', async () => {
    const fixture = await montar();
    confirma = false;
    const grupo = { value: 'SOMBRA' } as any;
    fixture.componentInstance.cambiarModoDocs('SOMBRA', grupo);
    expect(svc.fijarModoDocumentos).not.toHaveBeenCalled();
    expect(grupo.value).toBe('OFF');
  });

  it('si falla el guardado, vuelve atrás y muestra el error del backend', async () => {
    const fixture = await montar();
    svc.fijarModoDocumentos.and.returnValue(throwError(() => ({ error: { error: 'No', codigo: 'X' } })));
    const grupo = { value: 'ON' } as any;
    fixture.componentInstance.cambiarModoDocs('ON', grupo);
    expect(grupo.value).toBe('OFF');
    expect(fixture.componentInstance.modoDocs()).toBe('OFF');
    expect(snack.open.calls.mostRecent().args[0]).toBe('No [X]');
  });
});
