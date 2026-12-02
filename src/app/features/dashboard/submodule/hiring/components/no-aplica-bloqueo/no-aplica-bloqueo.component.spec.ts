import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { of } from 'rxjs';
import Swal from 'sweetalert2';
import { EstadoNoAplica, SolicitudesAprobacionService } from '../../service/solicitudes/solicitudes-aprobacion.service';
import { NoAplicaBloqueoComponent } from './no-aplica-bloqueo.component';

/** REQ-001 (28-nov-2026): el caso de CC 1000459291. */
function estado(parcial: Partial<EstadoNoAplica> = {}): EstadoNoAplica {
  return {
    documento: '1000459291', candidato_nombre: 'EVER JAIRO FABREGA GONZALEZ', bloqueado: true,
    no_aplica: [
      { proceso_id: 328219, motivo: 'No lo reciben en la finca La Primavera', registrado_por: 'ANDREA SOTELO',
        fecha: '2026-11-28T16:16:00Z', anterior_al_historial: false },
      { proceso_id: 211, motivo: 'MEDIDAS CORRECTIVAS', registrado_por: null, fecha: '2026-03-25T21:38:36Z',
        anterior_al_historial: true },
    ],
    levantamiento_vigente: null, pendiente: null, puede_levantar: false,
    historial: [
      { id: 2, proceso_id: 328219, accion: 'CAMBIAR', concepto_anterior: 'APLICA', concepto: 'NO_APLICA',
        motivo_no_aplica_anterior: null, motivo_no_aplica: 'No lo reciben en la finca La Primavera',
        motivo_espera_anterior: null, motivo_espera: null, nombre_evaluador: null, usuario_nombre: 'ANDREA SOTELO',
        usuario_correo: null, usuario_rol: 'CONTRATACION', origen: 'PATCH /x', fecha: '2026-11-28T16:16:00Z' },
    ],
    levantamientos: [
      { id: 7, proceso_id: 328219, estado: 'RECHAZADA', directo: 0, motivo: 'La finca Sagaro sí lo recibe',
        solicitante_nombre: 'SANDRA M. CAMACHO S.', oficina: 'SUBA', respondido_por_nombre: 'KAREN VARGAS IBAGUE',
        respondido_por_rol: 'JEFE-DE-AREA', respuesta: 'Tiene medidas correctivas vigentes',
        creada_at: '2026-11-28T16:20:00Z', respondida_at: '2026-11-28T16:40:00Z' },
    ],
    minimo_motivo: 15, minimo_justificacion: 15,
    ...parcial,
  };
}

describe('NoAplicaBloqueoComponent (REQ-001)', () => {
  let fixture: ComponentFixture<NoAplicaBloqueoComponent>;
  let api: jasmine.SpyObj<SolicitudesAprobacionService> & { version: any; respondidas: any };

  beforeEach(async () => {
    api = jasmine.createSpyObj('SolicitudesAprobacionService',
      ['estadoNoAplica', 'pedirLevantamientoNoAplica', 'avisarCambio']) as any;
    api.version = signal(0);
    api.respondidas = signal(0);
    api.estadoNoAplica.and.returnValue(of(estado()));
    await TestBed.configureTestingModule({
      imports: [NoAplicaBloqueoComponent],
      providers: [
        { provide: SolicitudesAprobacionService, useValue: api },
        { provide: MatDialog, useValue: { open: () => ({ afterClosed: () => of(undefined) }) } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(NoAplicaBloqueoComponent);
    fixture.componentRef.setInput('documento', '1000459291');
    fixture.componentRef.setInput('procesoId', 328219);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('muestra el bloqueo con cada NO APLICA, su motivo y quién', () => {
    const t: string = fixture.nativeElement.textContent;
    expect(t).toContain('Candidato bloqueado por NO APLICA');
    expect(t).toContain('No lo reciben en la finca La Primavera');
    expect(t).toContain('ANDREA SOTELO');
    expect(t).toContain('MEDIDAS CORRECTIVAS');
    expect(t).toContain('Solicitar autorización a Gestión Humana');
  });

  it('el historial junta cambios del concepto y solicitudes, lo más reciente primero', () => {
    const filas = fixture.componentInstance.filas();
    expect(filas.map((f) => f.titulo)).toEqual([
      'Rechazó el levantamiento', 'Pidió levantar el NO APLICA', 'APLICA → NO APLICA · proceso 328219',
    ]);
    expect(filas[0].quien).toBe('KAREN VARGAS IBAGUE · JEFE-DE-AREA');
  });

  it('pedir manda el motivo y el proceso, y relee', async () => {
    spyOn(Swal, 'fire').and.returnValues(
      Promise.resolve({ isConfirmed: true, value: '  La finca   Sagaro sí lo recibe  ' } as any),
      Promise.resolve({ isConfirmed: false } as any),
    );
    api.pedirLevantamientoNoAplica.and.returnValue(of({ estado: 'PENDIENTE', detail: 'Solicitud enviada a KAREN.' }));
    expect(await fixture.componentInstance.pedir()).toBeTrue();
    expect(api.pedirLevantamientoNoAplica).toHaveBeenCalledWith({
      numero_documento: '1000459291', proceso_id: 328219, motivo: 'La finca Sagaro sí lo recibe',
    });
    expect(api.avisarCambio).toHaveBeenCalledWith(false);
    expect(api.estadoNoAplica.calls.count()).toBeGreaterThan(1);
  });

  it('con una solicitud pendiente no ofrece otra', async () => {
    api.estadoNoAplica.and.returnValue(of(estado({
      pendiente: { tipo: 'no-aplica', id: 9, solicitante_nombre: 'SANDRA', destinatarios: [{ nombre: 'KAREN', papel: 'GH' }],
        creada_at: '2026-11-28T16:20:00Z', puede_responder: false } as any,
    })));
    await fixture.componentInstance.recargar();
    fixture.detectChanges();
    const t: string = fixture.nativeElement.textContent;
    expect(t).toContain('SANDRA pidió levantarlo');
    expect(t).not.toContain('Solicitar autorización a Gestión Humana');
  });

  it('sin bloqueo pero levantado, lo dice', async () => {
    api.estadoNoAplica.and.returnValue(of(estado({
      bloqueado: false,
      levantamiento_vigente: { id: 8, respondido_por_nombre: 'KAREN VARGAS IBAGUE', respondido_por_rol: 'JEFE-DE-AREA',
        respuesta: 'Cumplió las medidas correctivas', directo: 0, solicitante_nombre: 'SANDRA', respondida_at: '2026-11-28T17:00:00Z' },
    })));
    await fixture.componentInstance.recargar();
    fixture.detectChanges();
    const t: string = fixture.nativeElement.textContent;
    expect(t).toContain('Restricción por NO APLICA levantada');
    expect(t).toContain('Cumplió las medidas correctivas');
    expect(t).not.toContain('Candidato bloqueado');
  });
});
