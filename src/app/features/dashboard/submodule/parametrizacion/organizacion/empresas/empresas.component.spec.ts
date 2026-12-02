import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import {
  EmpresaDocumentos, EmpresaVacante, ParametrizacionVacantesService,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { TemporalesService } from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/temporales.service';
import { EmpresasComponent } from './empresas.component';

const EMPRESA = {
  id: 7, empresa_usuaria_ref: 70, nombre: 'SAGARO SAS', nit: '800013638', nombre_excel: 'SAGARO',
  tipo_conciliacion: 'EXACTA', temporal: null, temporal_config_ref: 1, activo_vacantes: true,
  existe_en_maestro: true, representante_legal: null, representante_legal_documento: '123',
  direccion: null, telefono: null, correo: null,
} as unknown as EmpresaVacante;

const DETALLE = {
  empresa_vacante_id: 7, empresa_usuaria_ref: 70, temporal_config_ref: 1, nombre_excel: 'SAGARO',
  codigo_compania: 'SG', representante_legal_documento: '123', correo_datos_personales: null,
  telefono_datos_personales: null, sin_parametrizacion: false, documentos: [], totales: {},
} as unknown as EmpresaDocumentos;

describe('EmpresasComponent (organizacion/empresas)', () => {
  let svc: jasmine.SpyObj<ParametrizacionVacantesService>;
  let temporalesSvc: jasmine.SpyObj<TemporalesService>;

  beforeEach(() => {
    svc = jasmine.createSpyObj<ParametrizacionVacantesService>('ParametrizacionVacantesService', [
      'listarEmpresas', 'empresasCandidatas', 'habilitarEmpresa', 'actualizarEmpresa', 'estadoEmpresa',
      'documentosDeEmpresa', 'actualizarDatosDocumentales',
    ]);
    svc.listarEmpresas.and.returnValue(of([EMPRESA]));
    svc.documentosDeEmpresa.and.returnValue(of(DETALLE));
    svc.estadoEmpresa.and.returnValue(of(EMPRESA));
    temporalesSvc = jasmine.createSpyObj<TemporalesService>('TemporalesService', ['listar']);
    temporalesSvc.listar.and.returnValue(of([{ id: 1, temporal_key: 'APOYO', nombre_display: 'Apoyo Laboral' }]));

    TestBed.configureTestingModule({
      imports: [EmpresasComponent],
      providers: [
        provideZonelessChangeDetection(), provideNoopAnimations(), provideRouter([]),
        { provide: ParametrizacionVacantesService, useValue: svc },
        { provide: TemporalesService, useValue: temporalesSvc },
      ],
    });
  });

  async function montar() {
    const fixture = TestBed.createComponent(EmpresasComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('al iniciar pide temporales y empresas, y resuelve la columna «Temporal»', async () => {
    const fixture = await montar();
    expect(temporalesSvc.listar).toHaveBeenCalledOnceWith(false);
    expect(svc.listarEmpresas).toHaveBeenCalledTimes(1);
    expect((fixture.componentInstance.empresas()[0] as any).temporalTxt).toBe('Apoyo Laboral');
  });

  it('pinta el marco común y las pestañas «Empresas usuarias» y «Datos documentales»', async () => {
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-pagina-parametrizacion')).not.toBeNull();
    const pestanas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(pestanas).toEqual(['Empresas usuarias', 'Datos documentales']);
  });

  it('abrir los datos documentales de una empresa los lee de su endpoint', async () => {
    const fixture = await montar();
    fixture.componentInstance.seleccionarEmpresaDatos(EMPRESA);
    expect(svc.documentosDeEmpresa).toHaveBeenCalledOnceWith(7);
    expect(fixture.componentInstance.detalleDatos()?.codigo_compania).toBe('SG');
  });

  it('excluir de vacantes llama al endpoint de estado y recarga', async () => {
    const fixture = await montar();
    fixture.componentInstance.toggleEmpresa(EMPRESA);
    expect(svc.estadoEmpresa).toHaveBeenCalledOnceWith(7, false);
    expect(svc.listarEmpresas).toHaveBeenCalledTimes(2);
  });
});
