import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { of, timer } from 'rxjs';
import { map } from 'rxjs/operators';

import { CrearEditarVacanteComponent } from './crear-editar-vacante.component';
import { VacancyCascadeService } from '../../service/vacancy-cascade/vacancy-cascade.service';
import { ParametrizacionVacantesService } from '../../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { UtilityServiceService } from '@/app/shared/services/utilityService/utility-service.service';
import { VacantesService } from '../../service/vacantes/vacantes.service';
import { PositionsService } from '../../../positions/services/positions/positions.service';
import { SalarioMinimoService } from '../../../hiring/service/salario-minimo/salario-minimo.service';

const CARGO = 'OPERARIO DE POSCOSECHA Y/O OFICIOS VARIOS';

/** Responde como el backend: más tarde, en un temporizador que NO avisa a Angular. */
const tarde = <T>(ms: number, valor: T) => timer(ms).pipe(map(() => valor));

/** Servicio de relleno: cualquier método devuelve una lista vacía. */
const relleno = (extra: Record<string, unknown> = {}) =>
  new Proxy(extra, { get: (t, k) => (k in t ? (t as any)[k] : () => of([])) });

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('CrearEditarVacanteComponent · reabrir para editar', () => {
  beforeEach(async () => {
    const cascada = relleno({
      listarTemporales: () => tarde(5, [
        { label: 'APOYO LABORAL SAS', valor: 'APOYO LABORAL SAS', configRef: 1, parametrizada: true },
      ]),
      empresasDe: () => tarde(5, [{ ref: 10, nombre: 'EMPRESA X' }]),
      centrosDeVarias: () => tarde(5, [{
        clave: 'c:8265', id: 8265, empresaRef: 10, finca: 'POS. GUACARI', label: 'POS. GUACARI',
        empresa: 'EMPRESA X', direccion: 'Vereda 1', temporal: 'APOYO LABORAL SAS',
        salario: 1423500, auxilio_transporte: true,
      }]),
      modoDe: () => tarde(5, { centro_costo_id: 8265, finca: 'POS. GUACARI', trabaja_por_area: true }),
      areasDe: () => tarde(5, [{ id: 3, codigo: 'PO', nombre: 'Poscosecha' }]),
      // Los cargos son lo último en llegar: el grupo de pago ya se resolvió antes.
      cargosDe: () => tarde(40, [{
        configuracion_id: 1840, cargo_id: 5, cargo_nombre: CARGO, area_id: 3, area_codigo: 'PO',
        esquema_id: 1, esquema_codigo: 'E1', completa: true, activo: true,
      }]),
      resolverLabor: () => tarde(5, { ok: true, resolucion: { labor: 'Labor de prueba', configuracion_id: 1840 } }),
      modoPagoDe: () => tarde(1, { exige_grupo_pago: false }),
      gruposPagoDe: () => of([]),
    });

    await TestBed.configureTestingModule({
      imports: [CrearEditarVacanteComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        { provide: MatDialogRef, useValue: { close: () => {} } },
        {
          provide: MAT_DIALOG_DATA,
          useValue: {
            id: 1789, cargo: CARGO, temporal: 'APOYO LABORAL SAS', finca: 'POS. GUACARI',
            empresa_usuaria_solicita: 'EMPRESA X', area_operativa_codigo: 'PO',
            fechadeIngreso: '2026-11-03', personas_solicitadas: 5, tipo_contratacion: 'Obra Labor',
            municipio: [], oficinas_que_contratan: [],
          },
        },
        { provide: VacancyCascadeService, useValue: cascada },
        { provide: ParametrizacionVacantesService, useValue: relleno() },
        { provide: UtilityServiceService, useValue: relleno({ getUser: () => null }) },
        { provide: VacantesService, useValue: relleno() },
        { provide: PositionsService, useValue: relleno() },
        { provide: SalarioMinimoService, useValue: relleno() },
      ],
    }).compileComponents();
  });

  it('muestra el cargo guardado cuando llegan los cargos autorizados del centro', async () => {
    const fixture = TestBed.createComponent(CrearEditarVacanteComponent);
    await fixture.whenStable();
    // Sin detectChanges() a mano: en la app nadie lo llama, y es justo lo que se prueba.
    await esperar(400);

    const cargo = Array.from(fixture.nativeElement.querySelectorAll('app-smart-select') as NodeListOf<HTMLElement>)
      .find((el) => el.querySelector('mat-label')?.textContent?.trim().startsWith('Cargo'));
    expect(cargo).withContext('el selector de cargos autorizados está en pantalla').toBeTruthy();
    expect(cargo!.querySelector('.mat-mdc-select-value-text')?.textContent ?? '').toContain(CARGO);
  });
});

/**
 * Pedido 2026-10-29: toda requisición lleva grupo de pago, también las de Tu Alianza, porque
 * Contratación lo toma de la requisición elegida en la Remisión y no lo pregunta. Antes el
 * grupo solo se pedía si `pago-modo` decía `exige_grupo_pago` (temporales con grupos), y las de
 * Tu Alianza se publicaban sin él.
 */
describe('CrearEditarVacanteComponent · grupo de pago en Tu Alianza', () => {
  const GRUPOS_SIN_ASIGNAR = [
    { grupo_pago_id: 5, numero: 2, nombre: 'GRUPO 2', asignada: false },
    { grupo_pago_id: 4, numero: 1, nombre: 'GRUPO 1', asignada: false },
  ];

  beforeEach(async () => {
    const cascada = relleno({
      listarTemporales: () => tarde(5, [
        { label: 'TU ALIANZA SAS', valor: 'TU ALIANZA SAS', configRef: 2, parametrizada: true },
      ]),
      empresasDe: () => tarde(5, [{ ref: 72, nombre: 'FLORES SAGARO S.A' }]),
      centrosDeVarias: () => tarde(5, [{
        clave: 'c:8324', id: 8324, empresaRef: 72, finca: 'SAGARO', label: 'SAGARO',
        empresa: 'FLORES SAGARO S.A', direccion: 'Via Suba Cota', temporal: 'TU ALIANZA SAS',
        salario: 1750905, auxilio_transporte: true,
      }]),
      modoDe: () => tarde(5, { centro_costo_id: 8324, finca: 'SAGARO', trabaja_por_area: false }),
      // El backend sigue diciendo que Tu Alianza no exige grupo: ya no se le hace caso.
      modoPagoDe: () => tarde(1, { exige_grupo_pago: false }),
      gruposPagoDe: () => of(GRUPOS_SIN_ASIGNAR),
    });

    await TestBed.configureTestingModule({
      imports: [CrearEditarVacanteComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        { provide: MatDialogRef, useValue: { close: () => {} } },
        {
          // Requisición de Tu Alianza publicada SIN grupo (como la 1782).
          provide: MAT_DIALOG_DATA,
          useValue: {
            id: 1782, cargo: CARGO, temporal: 'TU ALIANZA SAS', finca: 'SAGARO',
            empresa_usuaria_solicita: 'FLORES SAGARO S.A',
            fechadeIngreso: '2026-11-03', personas_solicitadas: 5, tipo_contratacion: 'Obra Labor',
            municipio: [], oficinas_que_contratan: [], grupo_pago_ref: null,
          },
        },
        { provide: VacancyCascadeService, useValue: cascada },
        { provide: ParametrizacionVacantesService, useValue: relleno() },
        { provide: UtilityServiceService, useValue: relleno({ getUser: () => null }) },
        { provide: VacantesService, useValue: relleno() },
        { provide: PositionsService, useValue: relleno() },
        { provide: SalarioMinimoService, useValue: relleno() },
      ],
    }).compileComponents();
  });

  it('al reabrirla sin grupo exige grupo, propone GRUPO 1 y pide su calendario', async () => {
    const fixture = TestBed.createComponent(CrearEditarVacanteComponent);
    await fixture.whenStable();
    await esperar(200);
    const comp = fixture.componentInstance as any;

    expect(comp.exigeGrupoPago).withContext('Tu Alianza también exige grupo').toBeTrue();
    expect(comp.vacanteForm.get('grupo_pago_ref').value).withContext('GRUPO 1 propuesto').toBe(4);
    expect(comp.vacanteForm.get('grupo_pago_nombre_snapshot').value).toBe('GRUPO 1');
    expect(comp.grupoPorAsignar).withContext('el centro aún no tiene el grupo: se pide calendario').toBeTrue();
    expect(comp.vacanteForm.get('calendario_pago_nuevo').hasError('required')).toBeTrue();
  });
});
