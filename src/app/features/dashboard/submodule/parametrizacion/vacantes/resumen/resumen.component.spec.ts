import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';

import { ResumenComponent } from './resumen.component';
import {
  ParametrizacionVacantesService, ResumenCadena,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { TemporalesService } from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/temporales.service';

describe('ResumenComponent (vacantes/resumen)', () => {
  let svc: jasmine.SpyObj<ParametrizacionVacantesService>;
  let temporalesSvc: jasmine.SpyObj<TemporalesService>;

  const RESUMEN: ResumenCadena = {
    empresas_habilitadas: 19, centros_habilitados: 32, areas_activas: 6, areas_totales: 21,
    esquemas_activos: 3, reglas_activas: 0, cargo_areas: 218, configuraciones_activas: 0,
    centro_areas: 40, cargos_maestro: 206, cargos_habilitados: 74, perfiles_vacante_activos: 0,
  };

  function configurar(resumen: ResumenCadena = RESUMEN) {
    svc = jasmine.createSpyObj<ParametrizacionVacantesService>('ParametrizacionVacantesService', [
      'listarEmpresas', 'opcionesCentro', 'resumenCadena', 'resumenPagoCentros', 'listarEsquemas', 'listarCargoAreas',
    ]);
    temporalesSvc = jasmine.createSpyObj<TemporalesService>('TemporalesService', ['listar']);
    temporalesSvc.listar.and.returnValue(of([{ id: 1, nombre_display: 'Apoyo Laboral' } as any]));
    svc.listarEmpresas.and.returnValue(of([
      { id: 3, empresa_usuaria_ref: 100, nombre: 'Flores SAS', temporal_config_ref: 1, activo_vacantes: true } as any,
    ]));
    svc.opcionesCentro.and.returnValue(of([
      { id: 7, etiqueta: 'Finca La Rosa', empresa_usuaria_ref: 100, habilitado_vacantes: true },
      { id: 8, etiqueta: 'Finca Otra', empresa_usuaria_ref: 200, habilitado_vacantes: true },
    ]));
    svc.resumenCadena.and.returnValue(of(resumen));
    svc.resumenPagoCentros.and.returnValue(of([
      { centro_costo_id: 7, finca: 'Finca La Rosa', ccostos: 'CC7', empresa_usuaria_ref: 100, empresa_nombre: 'Flores SAS',
        temporal_config_ref: 1, casino_centro_codigo: null, sin_grupos: false, sin_casino: true, calendario_vencido: false,
        grupos: [{ grupo_pago_id: 1, numero: 1, nombre: 'GRUPO 1', calendario_pago_id: 10, calendario_codigo: 'Q-15-30',
                   calendario_estado: 'VIGENTE', politica_casino_id: null, politica_casino_codigo: null,
                   casino_origen: null, casino_error: null }] },
      { centro_costo_id: 8, finca: 'Finca Otra', ccostos: 'CC8', empresa_usuaria_ref: 200, empresa_nombre: 'Otra SAS',
        temporal_config_ref: 2, casino_centro_codigo: null, sin_grupos: true, sin_casino: true, calendario_vencido: false,
        grupos: [] },
    ] as any));
    svc.listarEsquemas.and.returnValue(of([
      { id: 1, codigo: 'ALIANZA', nombre: 'Alianza', tipo_resolucion: 'MES_AREA', reglas_activas: 10 },
      { id: 2, codigo: 'HMVE', nombre: null, tipo_resolucion: 'MES', reglas_activas: 0 },
    ] as any));
    svc.listarCargoAreas.and.returnValue(of([
      { id: 1, cargo_nombre_origen: 'CORTADOR', esquema_id: 1, area_id: 1, conciliado: false },
      { id: 2, cargo_nombre_origen: 'SUPERVISOR', esquema_id: 1, area_id: 1, conciliado: true },
    ] as any));

    TestBed.configureTestingModule({
      imports: [ResumenComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ParametrizacionVacantesService, useValue: svc },
        { provide: TemporalesService, useValue: temporalesSvc },
      ],
    });
  }

  async function montar() {
    const fixture = TestBed.createComponent(ResumenComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('hace las cargas iniciales (las mismas que pedía la Cadena de la vieja)', async () => {
    configurar();
    await montar();
    expect(temporalesSvc.listar).toHaveBeenCalledWith(false);
    expect(svc.resumenCadena).toHaveBeenCalled();
    expect(svc.resumenPagoCentros).toHaveBeenCalled();
    expect(svc.listarEmpresas).toHaveBeenCalled();
    expect(svc.opcionesCentro).toHaveBeenCalled();
    expect(svc.listarEsquemas).toHaveBeenCalledWith(undefined, false);
    expect(svc.listarCargoAreas).toHaveBeenCalledWith({ incluirInactivos: false });
  });

  it('pinta el marco común y la pestaña «Cadena de configuración»', async () => {
    configurar();
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-pagina-parametrizacion')).not.toBeNull();
    const pestanas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(pestanas).toEqual(['Cadena de configuración']);
  });

  it('pinta los 9 eslabones con sus conteos y cada uno navega por ROUTERLINK a su nieto', async () => {
    configurar();
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    const pasos = el.querySelectorAll('li.cadena-paso');
    expect(pasos.length).toBe(9);
    const hrefs = Array.from(el.querySelectorAll('li.cadena-paso a')).map(a => a.getAttribute('href'));
    expect(hrefs).toEqual([
      '/dashboard/parametrizacion/organizacion/temporales',
      '/dashboard/parametrizacion/organizacion/empresas',
      '/dashboard/parametrizacion/vacantes/centros?pestana=habilitados',
      '/dashboard/parametrizacion/cargos/catalogo?pestana=habilitados',
      '/dashboard/parametrizacion/vacantes/beneficios?pestana=producto-finca',
      '/dashboard/parametrizacion/vacantes/labor?pestana=areas',
      '/dashboard/parametrizacion/vacantes/labor?pestana=esquemas',
      '/dashboard/parametrizacion/vacantes/labor?pestana=reglas',
      '/dashboard/parametrizacion/vacantes/centros?pestana=cargos',
    ]);
    // Conteo de la temporal sale de la lista; el resto del resumen del backend.
    expect(pasos[0].querySelector('.badge-ok')?.textContent?.trim()).toBe('1');
    expect(pasos[2].querySelector('.badge-ok')?.textContent?.trim()).toBe('32');
    // Producto finca vacío pero NO es crítico: el «siguiente paso» es el 8 (reglas).
    expect(pasos[4].querySelector('.badge-vacio')).not.toBeNull();
    expect(el.textContent).toContain('Siguiente paso: 8. Reglas de labor está vacío.');
  });

  it('sin resumen todavía pinta «sin dato» en vez de «vacío»', async () => {
    configurar();
    svc.resumenCadena.and.returnValue(of(null as any));
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('.badge-nd').length).toBe(8);
    expect(fixture.componentInstance.primerPasoVacio()).toBeNull();
  });

  it('pinta los avisos de cabecera de la vieja (sin conciliar y esquemas sin reglas)', async () => {
    configurar();
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(fixture.componentInstance.sinConciliar()).toBe(1);
    expect(el.textContent).toContain('mapeos cargo → área no están enlazados');
    expect(el.textContent).toContain('HMVE');
  });

  it('resumen de pago y casino: filtra encadenado y enlaza a pago-casino por ruta', async () => {
    configurar();
    const fixture = await montar();
    const c = fixture.componentInstance;
    expect(c.filasResumenPago().length).toBe(2);
    expect(c.centrosPagoIncompletos()).toBe(2);
    c.filtrarCadena('centro', 7);
    // Hacia arriba: el centro rellena empresa y temporal.
    expect(c.filtrosCadena.empresa()).toBe(100);
    expect(c.filtrosCadena.temporal()).toBe(1);
    expect(c.filasResumenPago().length).toBe(1);
    await fixture.whenStable();
    const enlaces = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('a[href*="pago-casino"]'))
      .map(a => a.getAttribute('href'));
    expect(enlaces).toContain('/dashboard/parametrizacion/vacantes/pago-casino?pestana=centro-pago&centro=7');
    expect(enlaces).toContain('/dashboard/parametrizacion/vacantes/pago-casino?pestana=centro-casino&centro=7');
    c.limpiarFiltrosCadena();
    expect(c.filasResumenPago().length).toBe(2);
  });

  it('«Recargar todo» vuelve a pedir el resumen', async () => {
    configurar();
    const fixture = await montar();
    svc.resumenCadena.calls.reset();
    fixture.componentInstance.cargarTodo();
    expect(svc.resumenCadena).toHaveBeenCalledTimes(1);
  });
});
