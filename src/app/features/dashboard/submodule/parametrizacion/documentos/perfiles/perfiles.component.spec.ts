import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of } from 'rxjs';

import { ParametrizacionVacantesService } from '../../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { TemporalesService } from '../../../users/services/parametrizacion-vacantes/temporales.service';
import { PerfilesComponent } from './perfiles.component';

describe('PerfilesComponent (documentos/perfiles)', () => {
  const perfiles = [
    { id: 1, codigo: 'ELITE', nombre: 'Élite', temporal_config_ref: 1, version_listado: 'v3', descripcion: null, documentos: 12 },
  ];
  const temporales = [{ id: 1, temporal_key: 'APOYO', nombre_display: 'Apoyo Laboral' }];

  let svc: jasmine.SpyObj<ParametrizacionVacantesService>;
  let temporalesSvc: jasmine.SpyObj<TemporalesService>;
  let snack: { open: jasmine.Spy };

  beforeEach(() => {
    svc = jasmine.createSpyObj<ParametrizacionVacantesService>('ParametrizacionVacantesService', ['listarPerfilesDocumentales']);
    svc.listarPerfilesDocumentales.and.returnValue(of(perfiles as any));
    temporalesSvc = jasmine.createSpyObj<TemporalesService>('TemporalesService', ['listar']);
    temporalesSvc.listar.and.returnValue(of(temporales as any));
    snack = { open: jasmine.createSpy('open') };

    TestBed.configureTestingModule({
      imports: [PerfilesComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: ParametrizacionVacantesService, useValue: svc },
        { provide: TemporalesService, useValue: temporalesSvc },
      ],
    });
    TestBed.overrideProvider(MatSnackBar, { useValue: snack });
  });

  async function montar() {
    const fixture = TestBed.createComponent(PerfilesComponent);
    await fixture.whenStable();
    return fixture;
  }

  it('carga temporales y los perfiles de la temporal por defecto (Apoyo Laboral = 1)', async () => {
    const fixture = await montar();
    expect(temporalesSvc.listar).toHaveBeenCalledOnceWith(false);
    expect(svc.listarPerfilesDocumentales).toHaveBeenCalledOnceWith(1);
    const [f] = fixture.componentInstance.filas();
    expect(f.temporalTxt).toBe('Apoyo Laboral');
    expect(f.versionTxt).toBe('v3');
    expect(f.descripcionTxt).toBe('—');
  });

  it('pinta el marco común y su pestaña', async () => {
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.pp-titulo')?.textContent?.trim()).toBe('Perfiles documentales');
    const pestanas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(pestanas).toEqual(['Perfiles documentales']);
  });

  it('«Todas las temporales» pide sin filtro', async () => {
    const fixture = await montar();
    fixture.componentInstance.cambiarTemporal(null);
    expect(svc.listarPerfilesDocumentales.calls.mostRecent().args[0]).toBeUndefined();
  });
});
