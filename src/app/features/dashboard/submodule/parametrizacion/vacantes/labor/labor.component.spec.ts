import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { MatDialog } from '@angular/material/dialog';
import { of, throwError } from 'rxjs';

import { LaborComponent } from './labor.component';
import {
  ParametrizacionVacantesService,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';

describe('LaborComponent (vacantes/labor)', () => {
  let svc: jasmine.SpyObj<ParametrizacionVacantesService>;
  let dialogo: { open: jasmine.Spy };
  let respuestaDialogo: any;

  function configurar() {
    svc = jasmine.createSpyObj<ParametrizacionVacantesService>('ParametrizacionVacantesService', [
      'resumenCadena', 'listarAreas', 'listarEsquemas', 'listarReglas', 'listarCargoAreas', 'cargosHabilitados',
      'opcionesCentro', 'resolverLabor', 'crearArea', 'estadoArea', 'crearRegla', 'estadoEsquema',
      'conciliarCargoArea', 'estadoCargoArea',
    ]);
    svc.resumenCadena.and.returnValue(of({ areas_activas: 6, areas_totales: 21 } as any));
    svc.listarAreas.and.returnValue(of([{ id: 1, codigo: 'CU', nombre: 'Cultivo', activo: true }]));
    svc.listarEsquemas.and.callFake((_a?: boolean, legacy?: boolean) => of(legacy
      ? [
          { id: 1, codigo: 'ALIANZA', nombre: null, tipo_resolucion: 'MES_AREA', activo: true, habilitado_vacantes: true,
            reglas_activas: 12, configuraciones_activas: 0 },
          { id: 2, codigo: 'APOYO', nombre: null, tipo_resolucion: 'MES', activo: true, habilitado_vacantes: false,
            reglas_activas: 100, configuraciones_activas: 0 },
        ]
      : [
          { id: 1, codigo: 'ALIANZA', nombre: null, tipo_resolucion: 'MES_AREA', activo: true, habilitado_vacantes: true,
            reglas_activas: 12, configuraciones_activas: 0 },
          { id: 3, codigo: 'HMVE', nombre: null, tipo_resolucion: 'MES', activo: true, habilitado_vacantes: true,
            reglas_activas: 0, configuraciones_activas: 0 },
        ]) as any);
    svc.listarReglas.and.returnValue(of([
      { id: 5, esquema_id: 1, descripcion_labor: 'CORTE', dia_desde: null, dia_hasta: null, activo: true },
      { id: 6, esquema_id: 1, descripcion_labor: 'SIEMBRA', dia_desde: 1, dia_hasta: 15, activo: true },
    ] as any));
    svc.listarCargoAreas.and.returnValue(of([
      { id: 9, cargo_nombre_origen: 'CORTADOR', esquema_id: 2, area_id: 1, conciliado: false, activo: true },
    ] as any));
    svc.cargosHabilitados.and.returnValue(of([{ id: 1, nombre: 'CORTADOR', porcentaje_arl: 2.436, habilitado_vacantes: true }]));
    svc.opcionesCentro.and.returnValue(of([{ id: 7, etiqueta: 'Finca La Rosa', empresa_usuaria_ref: 100, habilitado_vacantes: true }]));
    svc.resolverLabor.and.returnValue(of({
      centro_costo_id: 7, cargo_id: 1, cargo_nombre: 'CORTADOR', area: { id: 1, codigo: 'CU', nombre: 'Cultivo' },
      esquema: { id: 1, codigo: 'ALIANZA', nombre: null }, configuracion_id: 3, regla_labor_id: 5, codigo_labor: '1CU',
      labor: 'CORTE DE FLOR', tipo_resolucion: 'MES_AREA', origen_resolucion: 'REGLA_LABOR', mes: 11, dia: 27,
    }));
    svc.crearRegla.and.returnValue(of({} as any));
    svc.estadoArea.and.returnValue(of({} as any));
    svc.conciliarCargoArea.and.returnValue(of({} as any));

    respuestaDialogo = undefined;
    dialogo = { open: jasmine.createSpy('open').and.callFake(() => ({ afterClosed: () => of(respuestaDialogo) })) };

    TestBed.configureTestingModule({
      imports: [LaborComponent],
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
    const fixture = TestBed.createComponent(LaborComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('hace las cargas iniciales (las mismas llamadas que la vieja para estas pestañas)', async () => {
    configurar();
    await montar();
    expect(svc.resumenCadena).toHaveBeenCalled();
    expect(svc.listarAreas).toHaveBeenCalledWith(true);
    expect(svc.listarEsquemas).toHaveBeenCalledWith(undefined, false);
    expect(svc.listarEsquemas).toHaveBeenCalledWith(undefined, true);
    expect(svc.listarReglas).toHaveBeenCalledWith({ esquemaId: undefined });
    expect(svc.listarCargoAreas).toHaveBeenCalledWith({ incluirInactivos: false });
    expect(svc.cargosHabilitados).toHaveBeenCalledWith(false);
    expect(svc.opcionesCentro).toHaveBeenCalled();
  });

  it('pinta el marco común con sus cinco pestañas (Cargo → Área marcado como heredado)', async () => {
    configurar();
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-pagina-parametrizacion')).not.toBeNull();
    const pestanas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(pestanas).toEqual(['Áreas operativas', 'Esquemas', 'Reglas', 'Probar labor', 'Cargo → Área (heredado)']);
    // Avisos de cabecera.
    expect(el.textContent).toContain('mapeos cargo → área no están enlazados');
    expect(el.textContent).toContain('HMVE');
  });

  it('deriva las columnas planas (esquemas, reglas, cargo-área) y las áreas retiradas', async () => {
    configurar();
    const fixture = await montar();
    const c = fixture.componentInstance;
    expect(c.areasRetiradas()).toBe(15);
    const alianza: any = c.esquemas()[0];
    expect(alianza.resolucionTxt).toBe('MES + ÁREA');
    expect(alianza.configsTxt).toBe('Sin conectar');
    expect(alianza.estadoTxt).toBe('Activo');
    expect(c.esquemasSinConectar().map(e => e.codigo)).toEqual(['ALIANZA']);
    expect(c.reglas().map((r: any) => r.rangoDias)).toEqual(['mes completo', '1–15']);
    expect((c.cargoAreas()[0] as any).conciliadoTxt).toBe('No');
    expect(c.colAreasVisibles().some(col => col.name === 'activo')).toBeFalse();
  });

  it('?pestana=reglas abre la pestaña de reglas; filtrar por esquema recarga con el id', async () => {
    configurar();
    const fixture = await montar('/?pestana=reglas');
    const c = fixture.componentInstance;
    expect(c.pestanas.indice()).toBe(2);
    c.filtrarPorEsquema(1);
    expect(svc.listarReglas).toHaveBeenCalledWith({ esquemaId: 1 });
  });

  it('los interruptores recargan con el parámetro correcto', async () => {
    configurar();
    const fixture = await montar();
    const c = fixture.componentInstance;
    c.alternarAreasRetiradas(true);
    expect(svc.listarAreas).toHaveBeenCalledWith(undefined);
    c.alternarCargoAreasInactivos(true);
    expect(svc.listarCargoAreas).toHaveBeenCalledWith({ incluirInactivos: true });
    c.alternarEsquemasLegacy(true);
    expect(svc.listarEsquemas.calls.mostRecent().args).toEqual([undefined, true]);
  });

  it('nueva regla limpia los vacíos antes de mandarla (snake_case, null, prioridad 0)', async () => {
    configurar();
    const fixture = await montar();
    respuestaDialogo = { esquema_id: 1, area_id: '', mes: '', dia_desde: '3', dia_hasta: '', descripcion_labor: 'X', prioridad: '' };
    fixture.componentInstance.nuevaRegla();
    expect(svc.crearRegla).toHaveBeenCalledWith(jasmine.objectContaining({
      esquema_id: 1, area_id: null, mes: null, dia_desde: 3, dia_hasta: null, prioridad: 0,
    }));
    // Tras guardar refresca el resumen, como el ok() de la vieja.
    expect(svc.resumenCadena).toHaveBeenCalledTimes(2);
  });

  it('conciliar un mapeo heredado llama al PATCH de conciliar', async () => {
    configurar();
    const fixture = await montar();
    fixture.componentInstance.conciliar(fixture.componentInstance.cargoAreas()[0]);
    expect(svc.conciliarCargoArea).toHaveBeenCalledWith(9);
  });

  it('«Probar labor» llama a resolver-labor con los parámetros en camelCase y pinta el resultado', async () => {
    configurar();
    const fixture = await montar('/?pestana=probar');
    const c = fixture.componentInstance;
    expect(c.puedeProbar()).toBeFalse();
    c.elegirProbarCentro(7);
    c.elegirProbarCargo('CORTADOR');
    c.cambiarProbarFecha('2026-11-27');
    expect(c.puedeProbar()).toBeTrue();
    c.probarLabor();
    expect(svc.resolverLabor).toHaveBeenCalledWith({
      centroCostoId: 7, cargoNombre: 'CORTADOR', fechaIngreso: '2026-11-27', esquemaIdFallback: undefined,
    });
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('CORTE DE FLOR');
  });

  it('«Probar labor» muestra el error funcional del backend con su código', async () => {
    configurar();
    svc.resolverLabor.and.returnValue(throwError(() => ({
      status: 409, error: { error: 'No hay configuración', codigo: 'CONFIGURACION_NO_ENCONTRADA' },
    })));
    const fixture = await montar();
    const c = fixture.componentInstance;
    c.elegirProbarCentro(7);
    c.elegirProbarCargo('CORTADOR');
    c.probarLabor();
    expect(c.errorResolucion()).toBe('No hay configuración [CONFIGURACION_NO_ENCONTRADA]');
    expect(c.resolucion()).toBeNull();
  });
});
