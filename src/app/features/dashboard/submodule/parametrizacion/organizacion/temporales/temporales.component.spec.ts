import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { TemporalesService } from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/temporales.service';
import { TemporalesComponent } from './temporales.component';

describe('TemporalesComponent (organizacion/temporales)', () => {
  let temporalesSvc: jasmine.SpyObj<TemporalesService>;

  beforeEach(() => {
    temporalesSvc = jasmine.createSpyObj<TemporalesService>('TemporalesService', ['listar', 'guardar']);
    temporalesSvc.listar.and.returnValue(of([
      { id: 1, temporal_key: 'APOYO_LABORAL', nombre_display: 'Apoyo Laboral TS SAS', activa: true },
    ]));
    temporalesSvc.guardar.and.returnValue(of({ temporal_key: 'APOYO_LABORAL', nombre_display: 'x' }));

    TestBed.configureTestingModule({
      imports: [TemporalesComponent],
      providers: [
        provideZonelessChangeDetection(), provideNoopAnimations(), provideRouter([]),
        { provide: TemporalesService, useValue: temporalesSvc },
      ],
    });
  });

  async function montar() {
    const fixture = TestBed.createComponent(TemporalesComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('al iniciar pide las temporales activas', async () => {
    const fixture = await montar();
    expect(temporalesSvc.listar).toHaveBeenCalledOnceWith(false);
    expect(fixture.componentInstance.temporales().length).toBe(1);
  });

  it('pinta el marco común y la pestaña «Temporales»', async () => {
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-pagina-parametrizacion')).not.toBeNull();
    const pestanas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(pestanas).toEqual(['Temporales']);
    expect(el.querySelector('app-standard-filter-table')).not.toBeNull();
  });

  it('«Ver retiradas» vuelve a pedir el listado con inactivas', async () => {
    const fixture = await montar();
    fixture.componentInstance.alternarTemporalesInactivas(true);
    expect(temporalesSvc.listar.calls.mostRecent().args).toEqual([true]);
  });

  it('retirar una temporal reenvía la fila completa por el PUT de upsert con activa=false', async () => {
    const fixture = await montar();
    fixture.componentInstance.toggleTemporal(
      { id: 1, temporal_key: 'APOYO_LABORAL', nombre_display: 'Apoyo', nit: '9001', activa: true });
    expect(temporalesSvc.guardar).toHaveBeenCalledWith('APOYO_LABORAL', jasmine.objectContaining({
      temporal_key: 'APOYO_LABORAL', nombre_display: 'Apoyo', nit: '9001', activa: false,
    }));
    // Tras guardar recarga el listado.
    expect(temporalesSvc.listar).toHaveBeenCalledTimes(2);
  });
});
