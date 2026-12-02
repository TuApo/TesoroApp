import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { FarmsComponent } from '@/app/features/dashboard/submodule/farms/pages/farms/farms.component';
import {
  CentroVacante, EmpresaVacante, ParametrizacionVacantesService,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { TemporalesService } from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/temporales.service';
import { CentrosComponent } from './centros.component';

@Component({ selector: 'app-farms', standalone: true, template: '<p class="stub-farms">maestro</p>' })
class FarmsStubComponent {}

const EMPRESA = {
  id: 7, empresa_usuaria_ref: 70, nombre: 'SAGARO SAS', nit: '800013638', nombre_excel: 'SAGARO',
  temporal_config_ref: 1, activo_vacantes: true,
} as unknown as EmpresaVacante;

const CENTRO = {
  id: 33, empresa_usuaria_ref: 70, empresa_nombre: 'SAGARO SAS', finca: 'FINCA 1', ccostos: '01',
  habilitado_vacantes: true, nombre_gestor: null, areas: null, correos_activos: null,
} as unknown as CentroVacante;

describe('CentrosComponent (organizacion/centros)', () => {
  let svc: jasmine.SpyObj<ParametrizacionVacantesService>;
  let temporalesSvc: jasmine.SpyObj<TemporalesService>;

  function configurar(queryParams?: Record<string, string>) {
    svc = jasmine.createSpyObj<ParametrizacionVacantesService>('ParametrizacionVacantesService', [
      'permisosContactos', 'oficinas', 'rolesContacto', 'listarEmpresas', 'listarCentros',
      'crearCentro', 'actualizarCentro', 'estadoCentro',
    ]);
    svc.permisosContactos.and.returnValue(of({ puede_editar: true }));
    svc.oficinas.and.returnValue(of([]));
    svc.rolesContacto.and.returnValue(of([]));
    svc.listarEmpresas.and.returnValue(of([EMPRESA]));
    svc.listarCentros.and.returnValue(of([CENTRO]));
    svc.estadoCentro.and.returnValue(of(CENTRO));
    temporalesSvc = jasmine.createSpyObj<TemporalesService>('TemporalesService', ['listar']);
    temporalesSvc.listar.and.returnValue(of([{ id: 1, temporal_key: 'APOYO', nombre_display: 'Apoyo Laboral' }]));

    TestBed.configureTestingModule({
      imports: [CentrosComponent],
      providers: [
        provideZonelessChangeDetection(), provideNoopAnimations(), provideRouter([]),
        { provide: ParametrizacionVacantesService, useValue: svc },
        { provide: TemporalesService, useValue: temporalesSvc },
        ...(queryParams ? [{ provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(queryParams) } } }] : []),
      ],
    });
    TestBed.overrideComponent(CentrosComponent, {
      remove: { imports: [FarmsComponent] },
      add: { imports: [FarmsStubComponent] },
    });
  }

  async function montar() {
    const fixture = TestBed.createComponent(CentrosComponent);
    // Dos vueltas: el maestro de «Datos del centro» vive en el cuerpo de la pestaña,
    // que mat-tabs adjunta en la vuelta siguiente a la primera.
    for (let i = 0; i < 2; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
    return fixture;
  }

  it('al iniciar pide permiso/oficinas/roles de contactos, temporales y empresas; sin empresa no pide centros', async () => {
    configurar();
    await montar();
    expect(svc.permisosContactos).toHaveBeenCalledTimes(1);
    expect(svc.oficinas).toHaveBeenCalledTimes(1);
    expect(svc.rolesContacto).toHaveBeenCalledTimes(1);
    expect(temporalesSvc.listar).toHaveBeenCalledOnceWith(false);
    expect(svc.listarEmpresas).toHaveBeenCalledTimes(1);
    expect(svc.listarCentros).not.toHaveBeenCalled();
  });

  it('pinta el marco común, las tres pestañas y el maestro embebido', async () => {
    configurar();
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-pagina-parametrizacion')).not.toBeNull();
    const pestanas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    // Sin sub-pestañas: crear/editar/habilitar el centro de vacantes vive en Vacantes › Centros habilitados.
    expect(pestanas).toEqual(['Datos del centro', 'Gestor y correos', 'Carga masiva de gestores']);
    expect(el.querySelector('.stub-farms')).not.toBeNull();
  });

  it('elegir empresas pide sus centros por referencia', async () => {
    configurar();
    const fixture = await montar();
    fixture.componentInstance.seleccionarEmpresas([70]);
    expect(svc.listarCentros).toHaveBeenCalledOnceWith([70], false);
    expect((fixture.componentInstance.centros()[0] as any).gestorTxt).toBe('Sin gestor');
  });

  it('?pestana=gestor&empresa=70 abre «Gestor y correos» con la empresa ya elegida', async () => {
    configurar({ pestana: 'gestor', empresa: '70' });
    const fixture = await montar();
    expect(fixture.componentInstance.tabActivo()).toBe(1);
    expect(fixture.componentInstance.empresasSel()).toEqual([70]);
    expect(svc.listarCentros).toHaveBeenCalledOnceWith([70], false);
  });
});
