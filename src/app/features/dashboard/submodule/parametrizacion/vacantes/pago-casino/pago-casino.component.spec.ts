import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { of, throwError } from 'rxjs';

import { PagoCasinoComponent } from './pago-casino.component';
import {
  ParametrizacionVacantesService,
} from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { TemporalesService } from '@/app/features/dashboard/submodule/users/services/parametrizacion-vacantes/temporales.service';

describe('PagoCasinoComponent (vacantes/pago-casino)', () => {
  let svc: jasmine.SpyObj<ParametrizacionVacantesService>;
  let temporalesSvc: jasmine.SpyObj<TemporalesService>;

  const GRUPOS_CENTRO = [
    { grupo_pago_id: 1, numero: 1, nombre: 'GRUPO 1', asignada: true, calendario_pago_id: 10,
      politica_defecto_id: null, politica_defecto_codigo: null },
    { grupo_pago_id: 2, numero: 2, nombre: 'GRUPO 2', asignada: false, calendario_pago_id: null,
      politica_defecto_id: 5, politica_defecto_codigo: 'CAS-A' },
  ] as any[];

  function configurar(queryParams: Record<string, string> = {}) {
    svc = jasmine.createSpyObj<ParametrizacionVacantesService>('ParametrizacionVacantesService', [
      'listarEmpresas', 'opcionesCentro', 'listarCalendariosPago', 'listarPoliticasCasino', 'listarGruposPago',
      'gruposPagoDeCentro', 'pagoModoDeCentro', 'casinoDeCentro', 'resolverPagoCasino',
      'fijarGruposPagoDeCentro', 'fijarCasinoDeCentro',
    ]);
    temporalesSvc = jasmine.createSpyObj<TemporalesService>('TemporalesService', ['listar']);
    temporalesSvc.listar.and.returnValue(of([{ id: 1, nombre_display: 'Apoyo Laboral' } as any]));
    svc.listarEmpresas.and.returnValue(of([
      { empresa_usuaria_ref: 100, nombre: 'Flores SAS', temporal_config_ref: 1 } as any,
    ]));
    svc.opcionesCentro.and.returnValue(of([
      { id: 7, etiqueta: 'Finca La Rosa', empresa_usuaria_ref: 100, habilitado_vacantes: true },
    ]));
    svc.listarCalendariosPago.and.returnValue(of([
      { id: 10, codigo: 'QUINCENA-15-30', tipo: 'RECURRENTE_MENSUAL', dia_pago_1: 15, dia_pago_2: 30,
        activo: true, centros_asignados: 3, texto_documento: 'los días 15 y 30', estado: 'VIGENTE' } as any,
      { id: 11, codigo: 'VIEJO', tipo: 'FECHAS_ESPECIFICAS', fechas: ['2026-01-15'], ultima_fecha: '2026-01-15',
        activo: false, centros_asignados: 0 } as any,
    ]));
    svc.listarPoliticasCasino.and.returnValue(of([
      { id: 5, codigo: 'CAS-A', ofrece_servicio: true, activo: true, centros_asignados: 2,
        comidas: [{ comida: 'ALMUERZO', valor: 5000 }], grupos_por_defecto: ['GRUPO 2'] } as any,
    ]));
    svc.listarGruposPago.and.returnValue(of([
      { id: 1, numero: 1, nombre: 'GRUPO 1', activo: true, centros_asignados: 0 } as any,
    ]));
    svc.gruposPagoDeCentro.and.returnValue(of(GRUPOS_CENTRO));
    svc.pagoModoDeCentro.and.returnValue(of({ centro_costo_id: 7, temporal_config_ref: 1, exige_grupo_pago: true }));
    svc.casinoDeCentro.and.returnValue(of([{ grupo_pago_id: null, politica_casino_id: 5 } as any]));
    svc.resolverPagoCasino.and.returnValue(of({
      centro_costo_id: 7, grupo_pago_id: 1, grupo_pago_numero: 1, grupo_pago_nombre: 'GRUPO 1',
      calendario_pago_id: 10, calendario_codigo: 'QUINCENA-15-30', calendario_tipo: 'RECURRENTE_MENSUAL',
      calendario_estado: 'VIGENTE', fechas_pago_texto: 'los días 15 y 30', politica_casino_id: 5,
      politica_casino_codigo: 'CAS-A', ofrece_servicio: true, casino_texto: 'Almuerzo $5.000',
      casino_origen: 'CENTRO', advertencias: [],
    } as any));

    TestBed.configureTestingModule({
      imports: [PagoCasinoComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        { provide: ParametrizacionVacantesService, useValue: svc },
        { provide: TemporalesService, useValue: temporalesSvc },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(queryParams) } } },
      ],
    });
  }

  async function montar() {
    const fixture = TestBed.createComponent(PagoCasinoComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('hace las cargas iniciales (catálogos y datos de los filtros)', async () => {
    configurar();
    const fixture = await montar();
    expect(temporalesSvc.listar).toHaveBeenCalledWith(false);
    expect(svc.listarEmpresas).toHaveBeenCalled();
    expect(svc.opcionesCentro).toHaveBeenCalled();
    expect(svc.listarCalendariosPago).toHaveBeenCalled();
    expect(svc.listarPoliticasCasino).toHaveBeenCalled();
    expect(svc.listarGruposPago).toHaveBeenCalled();
    // Sin centro elegido no se pide nada por centro.
    expect(svc.gruposPagoDeCentro).not.toHaveBeenCalled();

    const c = fixture.componentInstance;
    expect(c.calendarios().length).toBe(2);
    expect(c.calendariosActivos().length).toBe(1);
    expect(c.calendariosInactivos()).toBe(1);
    expect((c.calendarios()[0] as any).cuandoTxt).toBe('Días 15 y 30 de cada mes');
    expect((c.politicasCasino()[0] as any).usoTxt).toBe('2 centro(s) · defecto de GRUPO 2');
    expect((c.gruposPago()[0] as any).casinoTxt).toBe('Sin casino por defecto');
  });

  it('pinta el marco común y las seis pestañas en orden', async () => {
    configurar();
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-pagina-parametrizacion .pp-titulo')?.textContent?.trim()).toBe('Pago y casino');
    const etiquetas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(etiquetas).toEqual([
      'Calendarios de pago', 'Grupos de pago', 'Políticas de casino', 'Centro + Pago', 'Centro + Casino', 'Probar',
    ]);
  });

  it('entra por ruta a Centro + Pago con el centro ya cargado (sustituye a TAB_CENTRO_PAGO)', async () => {
    configurar({ pestana: 'centro-pago', centro: '7' });
    const fixture = await montar();
    const c = fixture.componentInstance;
    expect(c.tabActivo()).toBe(3);
    expect(c.centroPagoSel()).toBe(7);
    expect(svc.gruposPagoDeCentro).toHaveBeenCalledWith(7);
    expect(svc.pagoModoDeCentro).toHaveBeenCalledWith(7);
    expect(c.gruposDelCentro()).toBe(1);
    expect(c.pagoSucio()).toBeFalse();
    // Encadenado hacia arriba una vez llegan los centros.
    expect(c.filtrosPago.empresa()).toBe(100);
    expect(c.filtrosPago.temporal()).toBe(1);
  });

  it('Centro + Pago: marcar un grupo sin calendario lo bloquea; guardar manda el reemplazo exacto', async () => {
    configurar({ pestana: 'centro-pago', centro: '7' });
    svc.fijarGruposPagoDeCentro.and.returnValue(of([] as any));
    const fixture = await montar();
    const c = fixture.componentInstance;
    c.alternarGrupoCentro(GRUPOS_CENTRO[1], true);
    expect(c.pagoSucio()).toBeTrue();
    expect(c.gruposSinCalendario().length).toBe(1);
    c.guardarCentroPago();
    expect(svc.fijarGruposPagoDeCentro).not.toHaveBeenCalled();

    c.cambiarCalendarioDeGrupo(GRUPOS_CENTRO[1], 10);
    c.guardarCentroPago();
    expect(svc.fijarGruposPagoDeCentro).toHaveBeenCalledWith(7, [
      { grupo_pago_id: 1, calendario_pago_id: 10 },
      { grupo_pago_id: 2, calendario_pago_id: 10 },
    ]);
  });

  it('entra por ruta a Centro + Casino y resuelve el casino de cada grupo asignado', async () => {
    configurar({ pestana: 'centro-casino', centro: '7' });
    const fixture = await montar();
    const c = fixture.componentInstance;
    expect(c.tabActivo()).toBe(4);
    expect(svc.casinoDeCentro).toHaveBeenCalledWith(7);
    // «Todo el centro» + el único grupo asignado.
    expect(c.filasCasino().map(f => f.etiqueta)).toEqual(['Todo el centro', 'Grupo 1 · GRUPO 1']);
    expect(c.filasCasino()[0].politica_casino_id).toBe(5);
    expect(svc.resolverPagoCasino).toHaveBeenCalledWith({ centroId: 7, grupoPagoId: 1 });
    expect(c.origenResueltoDe(c.filasCasino()[1])).toBe('Todo el centro');
  });

  it('Centro + Casino: una política distinta del defecto del grupo bloquea el guardado', async () => {
    configurar({ pestana: 'centro-casino', centro: '7' });
    svc.gruposPagoDeCentro.and.returnValue(of([{ ...GRUPOS_CENTRO[1], asignada: true }]));
    const fixture = await montar();
    const c = fixture.componentInstance;
    const filaGrupo = c.filasCasino()[1];
    c.cambiarPoliticaDeFila(filaGrupo, 99);
    expect(c.casinoContradice().length).toBe(1);
    c.guardarCentroCasino();
    expect(svc.fijarCasinoDeCentro).not.toHaveBeenCalled();
  });

  it('Probar: resuelve un grupo y enseña el error de negocio con su código', async () => {
    configurar({ pestana: 'probar', centro: '7' });
    const fixture = await montar();
    const c = fixture.componentInstance;
    expect(c.tabActivo()).toBe(5);
    expect(c.gruposProbar().length).toBe(1);
    // Con un solo grupo asignado queda elegido.
    expect(c.grupoProbarSel()).toBe(1);
    c.probarPagoCasino();
    expect(c.resultadoProbar()?.politica_casino_codigo).toBe('CAS-A');

    svc.resolverPagoCasino.and.returnValue(throwError(() => ({
      status: 409, error: { error: 'El grupo no tiene calendario', codigo: 'SIN_CALENDARIO' },
    })));
    c.probarPagoCasino();
    expect(c.resultadoProbar()).toBeNull();
    expect(c.errorProbar()).toEqual({ mensaje: 'El grupo no tiene calendario', codigo: 'SIN_CALENDARIO' });
  });
});
