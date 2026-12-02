import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of, throwError } from 'rxjs';

import { ParametrizacionVacantesService } from '../../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { TiposComponent } from './tipos.component';

describe('TiposComponent (documentos/tipos)', () => {
  const tipos = [
    { id: 1, codigo: 'CONTRATO', nombre: 'Contrato', naturaleza: 'GENERADO', plantilla_codigo: 'CONTRATO_OBRA',
      etapa: 'CONTRATACION', vigencia_dias: null, condicion: null, activo: true, empresas_asignadas: 3 },
    { id: 2, codigo: 'CEDULA', nombre: 'Cédula', naturaleza: 'SOPORTE_CARGADO', plantilla_codigo: null,
      etapa: 'SELECCION', vigencia_dias: 30, condicion: 'CARGO_CRITICO', activo: false, empresas_asignadas: 0 },
  ];

  let svc: jasmine.SpyObj<ParametrizacionVacantesService>;
  let dialog: { open: jasmine.Spy };
  let snack: { open: jasmine.Spy };
  let respuestaDialogo: any;

  beforeEach(() => {
    svc = jasmine.createSpyObj<ParametrizacionVacantesService>('ParametrizacionVacantesService',
      ['listarTiposDocumentales', 'crearTipoDocumental', 'actualizarTipoDocumental', 'estadoTipoDocumental']);
    svc.listarTiposDocumentales.and.returnValue(of(tipos as any));
    svc.crearTipoDocumental.and.returnValue(of({} as any));
    svc.actualizarTipoDocumental.and.returnValue(of({} as any));
    svc.estadoTipoDocumental.and.returnValue(of({} as any));
    respuestaDialogo = undefined;
    dialog = { open: jasmine.createSpy('open').and.callFake(() => ({ afterClosed: () => of(respuestaDialogo) })) };
    snack = { open: jasmine.createSpy('open') };

    TestBed.configureTestingModule({
      imports: [TiposComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        { provide: ParametrizacionVacantesService, useValue: svc },
      ],
    });
    TestBed.overrideProvider(MatDialog, { useValue: dialog });
    TestBed.overrideProvider(MatSnackBar, { useValue: snack });
  });

  async function montar() {
    const fixture = TestBed.createComponent(TiposComponent);
    await fixture.whenStable();
    return fixture;
  }

  it('carga el catálogo (también los inactivos) y deriva las columnas de texto', async () => {
    const fixture = await montar();
    expect(svc.listarTiposDocumentales).toHaveBeenCalledOnceWith();
    const [a, b] = fixture.componentInstance.tiposDocs() as any[];
    expect(a.naturalezaTxt).toBe('Generado');
    expect(a.condicionTxt).toBe('Siempre');
    expect(a.vigenciaTxt).toBe('Sin vigencia');
    expect(a.asignadasTxt).toBe('3 empresa(s)');
    expect(b.plantillaTxt).toBe('—');
    expect(b.vigenciaTxt).toBe('30 días');
    expect(b.condicionTxt).toBe('Cargo crítico');
    expect(b.asignadasTxt).toBe('Ninguna');
    expect(fixture.componentInstance.tiposDocsInactivos()).toBe(1);
  });

  it('pinta el marco común, su pestaña y el botón «Nuevo tipo»', async () => {
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-pagina-parametrizacion .pp-titulo')?.textContent?.trim()).toBe('Tipos documentales');
    const pestanas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(pestanas).toEqual(['Tipos documentales']);
    expect(el.textContent).toContain('Nuevo tipo');
    expect(el.querySelector('app-standard-filter-table')).not.toBeNull();
  });

  it('«Generado» sin plantilla no se crea: avisa y reabre el diálogo con lo escrito', async () => {
    const fixture = await montar();
    let veces = 0;
    dialog.open.and.callFake(() => ({
      afterClosed: () => of(++veces === 1
        ? { codigo: 'nuevo', nombre: 'Nuevo', naturaleza: 'GENERADO', etapa: 'INGRESO', plantilla_codigo: ' ' }
        : undefined),
    }));
    fixture.componentInstance.nuevoTipoDoc();
    expect(svc.crearTipoDocumental).not.toHaveBeenCalled();
    expect(snack.open.calls.mostRecent().args[0]).toContain('necesita código de plantilla');
    expect(dialog.open).toHaveBeenCalledTimes(2);
  });

  it('crea con el código en MAYÚSCULAS y condición por defecto', async () => {
    const fixture = await montar();
    respuestaDialogo = { codigo: ' nuevo_doc ', nombre: ' Nuevo ', naturaleza: 'CONSULTA', etapa: 'INGRESO',
      vigencia_dias: '15', nombre_listado: '', observacion: null };
    fixture.componentInstance.nuevoTipoDoc();
    expect(svc.crearTipoDocumental).toHaveBeenCalledOnceWith(jasmine.objectContaining({
      codigo: 'NUEVO_DOC', nombre: 'Nuevo', condicion: 'NINGUNA', vigencia_dias: 15, nombre_listado: '', observacion: null,
    }));
    expect(svc.listarTiposDocumentales).toHaveBeenCalledTimes(2);
  });

  it('editar no manda el código', async () => {
    const fixture = await montar();
    respuestaDialogo = { nombre: 'Contrato 2', naturaleza: 'GENERADO', plantilla_codigo: 'X', etapa: 'CONTRATACION' };
    fixture.componentInstance.editarTipoDoc(fixture.componentInstance.tiposDocs()[0]);
    const body = svc.actualizarTipoDocumental.calls.mostRecent().args[1];
    expect(svc.actualizarTipoDocumental.calls.mostRecent().args[0]).toBe(1);
    expect('codigo' in body).toBeFalse();
  });

  it('si el backend rechaza desactivar (EN_USO) muestra su error y recarga', async () => {
    const fixture = await montar();
    svc.estadoTipoDocumental.and.returnValue(throwError(() => ({ error: { error: 'Lo usan 3 empresas', codigo: 'EN_USO' } })));
    fixture.componentInstance.toggleTipoDoc(fixture.componentInstance.tiposDocs()[0]);
    expect(svc.estadoTipoDocumental).toHaveBeenCalledOnceWith(1, false);
    expect(snack.open.calls.mostRecent().args[0]).toBe('Lo usan 3 empresas [EN_USO]');
    expect(svc.listarTiposDocumentales).toHaveBeenCalledTimes(2);
  });
});
