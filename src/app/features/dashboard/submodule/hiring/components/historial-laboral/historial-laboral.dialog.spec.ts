import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import { SolicitudesAprobacionService } from '../../service/solicitudes/solicitudes-aprobacion.service';
import { VetadosService } from '../../service/vetados/vetados.service';
import { HistorialLaboralData, HistorialLaboralDialogComponent } from './historial-laboral.dialog';
import { HistorialLaboralService } from './historial-laboral.service';

/** Historial laboral (28-nov-2026), con el caso de la CC 1000459291. */
describe('HistorialLaboralDialogComponent', () => {
  const P211 = {
    id: 211, aplica_o_no_aplica: 'NO_APLICA', motivo_no_aplica: 'MEDIDAS CORRECTIVAS', contratado: false,
    contrato_activo: false, contrato_fecha_ingreso: '2026-03-26', fecha_retiro: '2026-07-28',
    motivo_retiro: 'TERMINACION DE CONTRATO', codigo_contrato: 'COSUB_0660-26', finca: 'GUENSUCA',
  };
  const HOY = { id: 328219, aplica_o_no_aplica: 'APLICA', contratado: false, contrato_activo: true };

  let fixture: ComponentFixture<HistorialLaboralDialogComponent>;
  let procesos: jasmine.SpyObj<RegistroProcesoContratacion>;
  let historial: jasmine.SpyObj<HistorialLaboralService>;
  let vetados: jasmine.SpyObj<VetadosService>;
  let cerrar: jasmine.Spy;
  let data: HistorialLaboralData;

  async function montar(): Promise<HTMLElement> {
    await TestBed.configureTestingModule({
      imports: [HistorialLaboralDialogComponent],
      providers: [
        provideNoopAnimations(), provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: { close: cerrar } },
        { provide: MatDialog, useValue: { open: () => ({ afterClosed: () => of(undefined) }) } },
        { provide: RegistroProcesoContratacion, useValue: procesos },
        { provide: HistorialLaboralService, useValue: historial },
        { provide: VetadosService, useValue: vetados },
        {
          provide: SolicitudesAprobacionService,
          useValue: Object.assign(
            jasmine.createSpyObj('SolicitudesAprobacionService', ['estadoNoAplica', 'avisarCambio']),
            { version: signal(0), respondidas: signal(0) },
          ),
        },
      ],
    }).compileComponents();
    const api = TestBed.inject(SolicitudesAprobacionService) as any;
    api.estadoNoAplica.and.returnValue(of({ bloqueado: false, no_aplica: [], historial: [], levantamientos: [] }));
    fixture = TestBed.createComponent(HistorialLaboralDialogComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => {
    procesos = jasmine.createSpyObj('RegistroProcesoContratacion', ['listProcesosMiniByDocumento']);
    historial = jasmine.createSpyObj('HistorialLaboralService', ['vacantes']);
    vetados = jasmine.createSpyObj('VetadosService', ['listarReportesVetadosPorCedula']);
    cerrar = jasmine.createSpy('close');
    data = { documento: '1000459291', nombre: 'PERSONA DE PRUEBA' };
    procesos.listProcesosMiniByDocumento.and.returnValue(of([HOY, P211]) as any);
    historial.vacantes.and.returnValue(of([
      { proceso_id: 211, publicacion_id: 536, nombre_evaluador: null, vacante_empresa: 'FLORES IPANEMA S.A',
        vacante_finca: 'GUENSUCA', vacante_cargo: 'OPERARIO', vacante_temporal: null, vacante_publicada: null },
    ]));
    vetados.listarReportesVetadosPorCedula.and.returnValue(of([
      { id: 1306, sede: 'Suba', estado: 'REPORTADO', observacion: 'BLOQ. SAGARO', reportado_por: 'Sistema',
        categoria: { clasificacion: 'Restricciòn de ingreso a  finca', descripcion: 'Bloque Temporal' },
        fecha: '2025-08-26T00:20:55Z' },
      { id: 9, categoria: { clasificacion: 'Aspectos personales' }, observacion: 'ANDES /EMBARAZADA' },
    ]));
  });

  it('pinta el veto, el reservado sin su motivo y las dos pestañas con sus conteos', async () => {
    const el = await montar();
    const txt = el.textContent ?? '';
    expect(procesos.listProcesosMiniByDocumento).toHaveBeenCalledWith('1000459291');
    expect(txt).toContain('Reporte 901 (vetados) · 1 reporte');
    expect(txt).toContain('BLOQ. SAGARO');
    expect(txt).toContain('Bloqueo Temporal');
    expect(txt).toContain('Hay 1 reporte reservado');
    expect(txt).not.toContain('EMBARAZADA');
    expect(txt).toContain('Vacantes (2)');
    expect(txt).toContain('1 NO APLICA');
    expect(txt).toContain('Contratos (1)');
    const c = fixture.componentInstance;
    expect(c.filasVac().find(f => f.id === 211)!.concepto).toBe('NO APLICA');
    expect(c.filasCon()[0].codigo_contrato).toBe('COSUB_0660-26');
  });

  it('si falla el Reporte 901 lo avisa, no dice «sin reportes»', async () => {
    vetados.listarReportesVetadosPorCedula.and.returnValue(throwError(() => ({ status: 503 })));
    const el = await montar();
    const txt = el.textContent ?? '';
    expect(txt).toContain('No se pudo consultar el Reporte 901');
    expect(txt).not.toContain('Sin reportes en el Reporte 901');
  });

  it('sin vetos lo dice; si cae la consulta de vacantes sigue con los datos del contrato', async () => {
    vetados.listarReportesVetadosPorCedula.and.returnValue(of([]));
    historial.vacantes.and.returnValue(throwError(() => ({ status: 500 })));
    const el = await montar();
    expect(el.textContent).toContain('Sin reportes en el Reporte 901');
    expect(fixture.componentInstance.vacantesSinDatos()).toBeTrue();
    expect(fixture.componentInstance.filasVac().find(f => f.id === 211)!.finca).toBe('GUENSUCA');
  });

  it('si no cargan los procesos muestra el error con reintentar', async () => {
    procesos.listProcesosMiniByDocumento.and.returnValue(throwError(() => ({ status: 500 })) as any);
    const el = await montar();
    expect(el.textContent).toContain('No fue posible cargar el historial laboral.');
    expect(el.textContent).toContain('Reintentar');
  });

  it('borrar un proceso lo quita de las dos vistas y al cerrar avisa que hubo borrados', async () => {
    data.onEliminar = jasmine.createSpy('onEliminar').and.resolveTo(true);
    await montar();
    const c = fixture.componentInstance;
    await c.eliminar(c.filasVac().find(f => f.id === 211)!);
    expect(data.onEliminar).toHaveBeenCalledWith(P211);
    expect(c.filasVac().map(f => f.id)).toEqual([328219]);
    expect(c.filasCon()).toEqual([]);
    c.cerrar();
    expect(cerrar).toHaveBeenCalledWith(true);
  });

  it('sin onEliminar no hay columna de acciones; cerrar sin borrar devuelve false', async () => {
    await montar();
    const c = fixture.componentInstance;
    expect(c.columnasVacantesConAcciones.some(col => col.name === 'actions')).toBeFalse();
    c.cerrar();
    expect(cerrar).toHaveBeenCalledWith(false);
  });
});
