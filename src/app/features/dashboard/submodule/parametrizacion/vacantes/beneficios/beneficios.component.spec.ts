import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { of } from 'rxjs';

import { BeneficiosComponent } from './beneficios.component';
import {
  ParametrizacionVacantesService,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';

describe('BeneficiosComponent (vacantes/beneficios)', () => {
  let svc: jasmine.SpyObj<ParametrizacionVacantesService>;

  function configurar(queryParams: Record<string, string> = {}) {
    svc = jasmine.createSpyObj<ParametrizacionVacantesService>('ParametrizacionVacantesService', [
      'listarSeguros', 'listarPerfilesVacante', 'estadoSeguro', 'estadoPerfilVacante',
    ]);
    svc.listarSeguros.and.returnValue(of([
      { id: 1, nombre: 'Funerario quincenal', valor: 4750, periodicidad: 'QUINCENAL',
        descuento_nomina: true, activo: true, centros_asignados: 186 } as any,
      { id: 2, nombre: 'Retirado', valor: 13169, periodicidad: 'MENSUAL',
        descuento_nomina: false, activo: false, centros_asignados: 0 } as any,
    ]));
    svc.listarPerfilesVacante.and.returnValue(of([
      { id: 1, nombre: 'Rosa', orden: 10, activo: true },
      { id: 2, nombre: 'Clavel', orden: 20, activo: false },
    ]));
    svc.estadoSeguro.and.returnValue(of({} as any));
    svc.estadoPerfilVacante.and.returnValue(of({} as any));

    TestBed.configureTestingModule({
      imports: [BeneficiosComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        { provide: ParametrizacionVacantesService, useValue: svc },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(queryParams) } } },
      ],
    });
  }

  async function montar() {
    const fixture = TestBed.createComponent(BeneficiosComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('hace las cargas iniciales (seguros y producto finca, catálogo entero)', async () => {
    configurar();
    const fixture = await montar();
    // Sin `activo`: la pantalla administra y ve también los retirados.
    expect(svc.listarSeguros).toHaveBeenCalledWith();
    expect(svc.listarPerfilesVacante).toHaveBeenCalledWith();
    const c = fixture.componentInstance;
    expect(c.seguros().length).toBe(2);
    expect(c.segurosInactivos()).toBe(1);
    expect(c.perfilesVacanteInactivos()).toBe(1);
    const s0 = c.seguros()[0] as any;
    expect(s0.centrosTxt).toBe('186 centro(s)');
    expect(s0.descuentoTxt).toBe('Por nómina');
    expect((c.seguros()[1] as any).centrosTxt).toBe('Ninguno todavía');
    // La columna «Activo» solo aparece al pedir ver los retirados.
    expect(c.colSegurosVisibles().some(col => col.name === 'activo')).toBeFalse();
    c.alternarSegurosInactivos(true);
    expect(c.colSegurosVisibles().some(col => col.name === 'activo')).toBeTrue();
  });

  it('pinta el marco común y las dos pestañas en orden', async () => {
    configurar();
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-pagina-parametrizacion .pp-titulo')?.textContent?.trim()).toBe('Beneficios');
    const etiquetas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(etiquetas).toEqual(['Seguros funerarios', 'Producto finca']);
  });

  it('abre en «Producto finca» si se entra con ?pestana=producto-finca (eslabón 5 de la Cadena)', async () => {
    configurar({ pestana: 'producto-finca' });
    const fixture = await montar();
    expect(fixture.componentInstance.tabActivo()).toBe(1);
  });

  it('retirar un seguro y un producto llama al endpoint de estado con el valor invertido', async () => {
    configurar();
    const fixture = await montar();
    const c = fixture.componentInstance;
    c.toggleSeguro(c.seguros()[0]);
    expect(svc.estadoSeguro).toHaveBeenCalledWith(1, false);
    c.togglePerfilVacante(c.perfilesVacante()[1]);
    expect(svc.estadoPerfilVacante).toHaveBeenCalledWith(2, true);
  });
});
