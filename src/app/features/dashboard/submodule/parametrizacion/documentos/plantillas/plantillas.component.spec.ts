import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { PlantillasService } from '../../../plantillas-documentos/services/plantillas.service';
import { PlantillasComponent } from './plantillas.component';

describe('PlantillasComponent (documentos/plantillas)', () => {
  let srv: jasmine.SpyObj<PlantillasService>;

  beforeEach(() => {
    srv = jasmine.createSpyObj<PlantillasService>('PlantillasService', ['listar']);
    srv.listar.and.returnValue(of([]));

    TestBed.configureTestingModule({
      imports: [PlantillasComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: PlantillasService, useValue: srv },
      ],
    });
  });

  it('embebe el catálogo existente, que pide las plantillas, dentro del marco y su pestaña', async () => {
    const fixture = TestBed.createComponent(PlantillasComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.pp-titulo')?.textContent?.trim()).toBe('Plantillas');
    const pestanas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(pestanas).toEqual(['Plantillas']);
    expect(el.querySelector('app-plantillas-catalogo')).not.toBeNull();
    expect(srv.listar).toHaveBeenCalledTimes(1);
  });
});
