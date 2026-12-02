import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { MatDialog } from '@angular/material/dialog';
import { of, throwError } from 'rxjs';

import { CentrosComponent } from './centros.component';
import {
  ParametrizacionVacantesService,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';

describe('CentrosComponent (vacantes/centros)', () => {
  let svc: jasmine.SpyObj<ParametrizacionVacantesService>;
  let dialogo: { open: jasmine.Spy };
  /** Lo que «devuelve» el siguiente DynamicFormDialog al cerrarse. */
  let respuestaDialogo: any;

  const CONFIGS = [
    { id: 1, centro_costo_id: 7, centro_nombre: 'Finca La Rosa', cargo_nombre_origen: 'CORTADOR', area_id: 1, esquema_id: 1, activo: true },
    { id: 2, centro_costo_id: 8, centro_nombre: 'Finca Otra', cargo_nombre_origen: 'SUPERVISOR', area_id: 1, esquema_id: 1, activo: true },
  ] as any[];

  function configurar() {
    svc = jasmine.createSpyObj<ParametrizacionVacantesService>('ParametrizacionVacantesService', [
      'listarEmpresas', 'opcionesCentro', 'cargosHabilitados', 'listarAreas', 'listarEsquemas',
      'listarConfiguraciones', 'listarCentros', 'areasDeCentro', 'fijarAreasDeCentro', 'estadoCentro',
      'crearCentro', 'actualizarCentro', 'segurosDeCentro', 'fijarSegurosDeCentro',
      'crearConfiguracion', 'actualizarConfiguracion', 'estadoConfiguracion',
    ]);
    svc.listarEmpresas.and.returnValue(of([
      { id: 3, empresa_usuaria_ref: 100, nombre: 'Flores SAS', nit: '800', activo_vacantes: true } as any,
      { id: 4, empresa_usuaria_ref: 200, nombre: 'Retirada SAS', nit: '900', activo_vacantes: false } as any,
    ]));
    svc.opcionesCentro.and.returnValue(of([
      { id: 7, etiqueta: 'Finca La Rosa', empresa_usuaria_ref: 100, habilitado_vacantes: true },
      { id: 8, etiqueta: 'Finca Otra', empresa_usuaria_ref: 100, habilitado_vacantes: true },
    ]));
    svc.cargosHabilitados.and.returnValue(of([{ id: 1, nombre: 'CORTADOR', porcentaje_arl: 2.436, habilitado_vacantes: true }]));
    svc.listarAreas.and.returnValue(of([{ id: 1, codigo: 'CU', nombre: 'Cultivo', activo: true }]));
    svc.listarEsquemas.and.returnValue(of([
      { id: 1, codigo: 'ALIANZA', nombre: null, tipo_resolucion: 'MES_AREA', activo: true, habilitado_vacantes: true },
      { id: 2, codigo: 'APOYO', nombre: null, tipo_resolucion: 'MES_AREA', activo: true, habilitado_vacantes: false },
    ] as any));
    svc.listarConfiguraciones.and.returnValue(of(CONFIGS));
    svc.listarCentros.and.returnValue(of([
      { id: 7, empresa_usuaria_ref: 100, finca: 'Finca La Rosa', habilitado_vacantes: true, areas: null,
        nombre_gestor: null, correos_activos: null } as any,
    ]));
    svc.areasDeCentro.and.returnValue(of([
      { area_id: 1, codigo: 'CU', nombre: 'Cultivo', asignada: true, relacion_id: 9 },
      { area_id: 2, codigo: 'PO', nombre: 'Poscosecha', asignada: false, relacion_id: null },
    ]));
    svc.fijarAreasDeCentro.and.returnValue(of([]));
    svc.estadoCentro.and.returnValue(of({} as any));
    svc.crearConfiguracion.and.returnValue(of({} as any));

    respuestaDialogo = undefined;
    dialogo = { open: jasmine.createSpy('open').and.callFake(() => ({ afterClosed: () => of(respuestaDialogo) })) };

    TestBed.configureTestingModule({
      imports: [CentrosComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ParametrizacionVacantesService, useValue: svc },
      ],
    });
    TestBed.overrideProvider(MatDialog, { useValue: dialogo });
  }

  async function montar(url = '/') {
    await TestBed.inject(Router).navigateByUrl(url);
    const fixture = TestBed.createComponent(CentrosComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('hace las cargas iniciales (empresas, centros, cargos, áreas, esquemas, configuraciones)', async () => {
    configurar();
    await montar();
    expect(svc.listarEmpresas).toHaveBeenCalled();
    expect(svc.opcionesCentro).toHaveBeenCalled();
    expect(svc.cargosHabilitados).toHaveBeenCalledWith(false);
    expect(svc.listarAreas).toHaveBeenCalledWith(true);
    expect(svc.listarEsquemas).toHaveBeenCalledWith(undefined, true);
    expect(svc.listarConfiguraciones).toHaveBeenCalled();
    // Sin empresa elegida no se piden centros (igual que la vieja).
    expect(svc.listarCentros).not.toHaveBeenCalled();
  });

  it('pinta el marco común con sus tres pestañas', async () => {
    configurar();
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-pagina-parametrizacion')).not.toBeNull();
    const pestanas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(pestanas).toEqual(['Centros habilitados', 'Áreas del centro', 'Cargos del centro']);
    expect(el.textContent).toContain('Selecciona una o varias empresas usuarias');
  });

  it('solo ofrece empresas habilitadas y al elegir una pide sus centros y deriva las columnas', async () => {
    configurar();
    const fixture = await montar();
    const c = fixture.componentInstance;
    expect(c.empresasFiltradas().map(e => e.empresa_usuaria_ref)).toEqual([100]);
    c.buscadorEmpresa.set('flores');
    expect(c.empresasFiltradas().length).toBe(1);
    c.buscadorEmpresa.set('nada que ver');
    expect(c.empresasFiltradas().length).toBe(0);

    c.seleccionarEmpresas([100]);
    expect(svc.listarCentros).toHaveBeenCalledWith([100], false);
    const fila: any = c.centros()[0];
    expect(fila.estadoTxt).toBe('Habilitado');
    expect(fila.areasTxt).toBe('Sin áreas');
    expect(fila.gestorTxt).toBe('Sin gestor');
    expect(fila.correos_activos).toBe(0);
    // Con una sola empresa no se pinta la columna Empresa.
    expect(c.colCentrosVisibles().some(col => col.name === 'empresa_nombre')).toBeFalse();

    c.alternarNoHabilitados(true);
    expect(svc.listarCentros).toHaveBeenCalledWith([100], true);
  });

  it('«Nuevo centro» exige UNA empresa', async () => {
    configurar();
    const fixture = await montar();
    fixture.componentInstance.nuevoCentro();
    expect(dialogo.open).not.toHaveBeenCalled();
  });

  it('el interruptor de la fila excluye/habilita el centro', async () => {
    configurar();
    const fixture = await montar();
    const c = fixture.componentInstance;
    c.seleccionarEmpresas([100]);
    c.toggleCentro(c.centros()[0]);
    expect(svc.estadoCentro).toHaveBeenCalledWith(7, false);
  });

  it('?pestana=areas&centro=7 abre «Áreas del centro» con el centro cargado y guarda lo marcado', async () => {
    configurar();
    const fixture = await montar('/?pestana=areas&centro=7');
    const c = fixture.componentInstance;
    expect(c.pestanas.indice()).toBe(1);
    expect(svc.areasDeCentro).toHaveBeenCalledWith(7);
    expect([...c.areasMarcadas()]).toEqual([1]);
    expect(c.areasSucio()).toBeFalse();

    c.marcarArea(2, true);
    expect(c.areasSucio()).toBeTrue();
    c.guardarAreasCentro();
    expect(svc.fijarAreasDeCentro).toHaveBeenCalledWith(7, jasmine.arrayWithExactContents([1, 2]));
  });

  it('?pestana=cargos&centro=8 filtra «Cargos del centro» y la nueva configuración trae el centro', async () => {
    configurar();
    const fixture = await montar('/?pestana=cargos&centro=8');
    const c = fixture.componentInstance;
    expect(c.pestanas.indice()).toBe(2);
    expect(c.configuracionesVisibles().map(x => x.id)).toEqual([2]);
    c.filtrarCentroCargos(null);
    expect(c.configuracionesVisibles().length).toBe(2);

    c.filtrarCentroCargos(8);
    respuestaDialogo = { centro_costo_id: '8', cargo_nombre_origen: 'CORTADOR', area_id: 1, esquema_id: 1, tipo_labor: 'PARAMETRIZADA' };
    c.nuevaConfiguracion();
    const datos = dialogo.open.calls.mostRecent().args[1].data;
    expect(datos.value.centro_costo_id).toBe(8);
    // Solo esquemas del alcance en una configuración nueva.
    const esquema = datos.fields.find((f: any) => f.name === 'esquema_id');
    expect(esquema.options.map((o: any) => o.value)).toEqual([1]);
    expect(svc.crearConfiguracion).toHaveBeenCalledWith(jasmine.objectContaining({ centro_costo_id: 8 }));
  });

  it('un error del backend no rompe la pantalla', async () => {
    configurar();
    svc.listarConfiguraciones.and.returnValue(throwError(() => ({ error: { error: 'Fallo', codigo: 'X' } })));
    const fixture = await montar();
    expect(fixture.componentInstance.configuraciones()).toEqual([]);
  });
});
