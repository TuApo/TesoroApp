/**
 * Pestaña "Contratación" — pruebas de componente.
 *
 * Guarda pago y transporte, referencias y traslados. Se le quitaron los
 * validadores obligatorios a cuatro campos (sub centro de costo, grupo y los
 * clasificadores 2 y 3) y eso no se había verificado más allá de que compilara:
 * si el formulario quedara inválido por otro lado, el guardado no dispararía y
 * nadie se enteraría.
 */
import { ChangeDetectorRef } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { of, throwError, Subject } from 'rxjs';
import Swal from 'sweetalert2';

import { HiringQuestionsComponent } from './hiring-questions.component';
import { GestionDocumentalService } from '../../service/gestion-documental/gestion-documental.service';
import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import { VacantesService } from '../../service/vacantes/vacantes.service';
import { FarmsService } from '../../../farms/services/farms/farms.service';
import { PositionsService } from '../../../positions/services/positions/positions.service';
import { UtilityServiceService } from '@/app/shared/services/utilityService/utility-service.service';
import { PipelineNavService } from '../../service/pipeline-nav/pipeline-nav.service';
import { CedulaCamaraService } from '../cedula-camara/cedula-camara.service';
import { SalarioMinimoService } from '../../service/salario-minimo/salario-minimo.service';
import { resolverCodigoCompania } from '@/app/shared/data/labores-por-mes.data';

/** Lo que sirve `db_admin.salario_minimo_vigencia` (2025 y 2026 reales). */
const VIGENCIAS = [
  { anio: 2025, salario_minimo: '1423500.00', auxilio_transporte: '200000.00' },
  { anio: 2026, salario_minimo: '1750905.00', auxilio_transporte: '249095.00' },
];

function candidato(contrato: any = {}) {
  return {
    numero_documento: '1082490391',
    tipo_doc: 'CC',
    primer_nombre: 'LEIVIS',
    primer_apellido: 'BAZA',
    entrevistas: [{
      oficina: 'FACA_PRIMERA',
      proceso: { id: 1, publicacion: 10, contrato: { codigo_contrato: '180005', ...contrato } },
    }],
  };
}

/**
 * Lo que responde la Remisión (Preguntas al usuario) y queda en el contrato: sin esto
 * "Contratar" dice que faltan forma de pago, cuenta y seguro funerario.
 */
const PAGO_REMISION = { forma_de_pago: 'Daviplata', numero_para_pagos: '3001234567', seguro_funerario: false };

describe('HiringQuestionsComponent', () => {
  let fixture: ComponentFixture<HiringQuestionsComponent>;
  let comp: HiringQuestionsComponent;
  let procesos: jasmine.SpyObj<RegistroProcesoContratacion>;
  let docs: jasmine.SpyObj<GestionDocumentalService>;
  /** Vigencias que devuelve el mock; una prueba puede vaciarlas antes de crear el componente. */
  let vigencias: any[] = VIGENCIAS;
  const salarioMinimoMock = { vigencias: () => of(vigencias) };

  beforeEach(async () => {
    procesos = jasmine.createSpyObj('RegistroProcesoContratacion',
      ['updateProcesoByDocumento', 'getCandidatoPorDocumento']);
    procesos.updateProcesoByDocumento.and.returnValue(of({ proceso: {} } as any));
    procesos.getCandidatoPorDocumento.and.returnValue(of(null as any));

    docs = jasmine.createSpyObj('GestionDocumentalService',
      ['getDocuments', 'guardarDocumento', 'obtenerDocumentosPorTipo', 'getDocumentosDeCandidato', 'invalidarDocumentos',
       'armarCedulaAmpliada']);
    docs.getDocuments.and.returnValue(of([]));
    docs.armarCedulaAmpliada.and.returnValue(of({ estado: 'SIN_CARAS', id: null }));
    docs.getDocumentosDeCandidato.and.returnValue(of([]));
    docs.obtenerDocumentosPorTipo.and.returnValue(of([]));
    docs.guardarDocumento.and.returnValue(of({ id: 1 }));

    await TestBed.configureTestingModule({
      imports: [HiringQuestionsComponent, NoopAnimationsModule],
      providers: [
        // El rail de dos capas lo provee `RecruitmentPipelineComponent`; probando
        // el hijo suelto hay que darlo a mano.
        PipelineNavService,
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RegistroProcesoContratacion, useValue: procesos },
        { provide: GestionDocumentalService, useValue: docs },
        { provide: VacantesService, useValue: { obtenerVacante: () => of(null) } },
        { provide: FarmsService, useValue: { list: () => of([]) } },
        { provide: PositionsService, useValue: { list: () => of([]) } },
        { provide: UtilityServiceService, useValue: { getUser: () => Promise.resolve({}) } },
        { provide: SalarioMinimoService, useValue: salarioMinimoMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(HiringQuestionsComponent);
    comp = fixture.componentInstance;
  });

  function abrir(cand: any) {
    fixture.componentRef.setInput('candidatoSeleccionado', cand);
    fixture.detectChanges();
  }

  /** Deja válidos todos los obligatorios de "Pago y Transporte". */
  function llenarCompleto() {
    comp.pagoTransporteForm.patchValue({
      Ccostos: 'CC-1', porcentajeARL: 0.522, cesantias: 'PORVENIR', horasExtras: false,
      fechaIngreso: '2026-09-01', fechaContrato: '2026-09-01',
      subCentroCostos: 'SUB-1', grupo: 'GRUPO 1', categoria: 'CARROS', operacion: 'CARROS',
      sublabor: 'CARROS', auxilio_transporte: 'Sí', usaRuta: false,
    });
  }

  /** Los nueve con casilla de "Centro de costos y transporte" (pedido 2026-10-29: todos obligatorios). */
  const CENTRO_COSTOS_Y_TRANSPORTE = ['Ccostos', 'subCentroCostos', 'grupo', 'categoria', 'operacion',
                                      'sublabor', 'auxilio_transporte', 'usaRuta', 'cesantias'];

  // ─────────────────────────────────────────────────────────────
  describe('campos que dejaron de ser obligatorios', () => {

    // Sub centro, grupo, categoría, operación y cesantías salieron de aquí el 2026-10-29:
    // la sección "Centro de costos y transporte" pasó a ser obligatoria entera.
    const OPCIONALES = ['porcentajeARL', 'carnetCentroCosto', 'valorTransporte', 'porcentajeHorasExtras'];

    beforeEach(() => fixture.detectChanges());

    for (const campo of OPCIONALES) {
      it(`"${campo}" es válido estando vacío`, () => {
        const ctrl = comp.pagoTransporteForm.get(campo)!;
        ctrl.setValue(null);
        expect(ctrl.valid).withContext(`${campo} no debería exigir valor`).toBeTrue();
      });
    }

    it('ninguno aporta errores al formulario', () => {
      for (const campo of OPCIONALES) comp.pagoTransporteForm.get(campo)!.setValue(null);
      for (const campo of OPCIONALES) {
        expect(comp.pagoTransporteForm.get(campo)!.errors).toBeNull();
      }
    });
  });

  // ─────────────────────────────────────────────────────────────
  describe('campos que SIGUEN siendo obligatorios', () => {

    beforeEach(() => fixture.detectChanges());

    // `porcentajeARL` y `cesantias` dejaron de estar aquí (2026-09-08): salieron de
    // la ficha y un obligatorio invisible deja el formulario inválido para siempre.
    // `formaPago` tampoco: desde 2026-10-29 se pregunta en la Remisión (ver más abajo).
    const REQUERIDOS = ['fechaIngreso', ...CENTRO_COSTOS_Y_TRANSPORTE];

    for (const campo of REQUERIDOS) {
      it(`"${campo}" sigue exigiendo valor`, () => {
        const ctrl = comp.pagoTransporteForm.get(campo)!;
        ctrl.setValue(null);
        expect(ctrl.valid).withContext(`${campo} debería seguir siendo obligatorio`).toBeFalse();
      });
    }
  });

  // ─────────────────────────────────────────────────────────────
  describe('"Centro de costos y transporte": amarillo en lo que falta', () => {

    beforeEach(() => fixture.detectChanges());

    it('vacíos se marcan desde que se abre, sin esperar a que los toquen', () => {
      for (const campo of CENTRO_COSTOS_Y_TRANSPORTE) {
        comp.pagoTransporteForm.get(campo)!.setValue(null);
        expect(comp.campoVacio(campo)).withContext(campo).toBeTrue();
      }
    });

    it('lleno deja de ser amarillo; un NO también es respuesta', () => {
      llenarCompleto();
      for (const campo of CENTRO_COSTOS_Y_TRANSPORTE) {
        expect(comp.campoVacio(campo)).withContext(campo).toBeFalse();
      }
      expect(comp.pagoTransporteForm.get('usaRuta')!.value).toBeFalse();
    });

    it('la plantilla pone la clase fe-vacio de la entrevista en el campo vacío', async () => {
      await fixture.whenStable();
      comp.pagoTransporteForm.get('sublabor')!.setValue(null);
      comp.pagoTransporteForm.get('categoria')!.setValue('CARROS');
      fixture.detectChanges();
      const campo = (nombre: string) => (fixture.nativeElement as HTMLElement)
        .querySelector(`[formcontrolname="${nombre}"]`)?.closest('mat-form-field');
      expect(campo('sublabor')?.classList).toContain('fe-vacio');
      expect(campo('categoria')?.classList).not.toContain('fe-vacio');
    });

    it('"Contratar" los nombra en el aviso de lo que falta', fakeAsync(() => {
      abrir(candidato());
      const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true }) as any);
      llenarCompleto();
      comp.pagoTransporteForm.patchValue({ sublabor: '', usaRuta: null, cesantias: null });

      comp.contratar();
      tick();

      const opts = fire.calls.allArgs().map(a => a[0] as any)
        .find(o => o?.title === 'Faltan datos para contratar');
      expect(opts).toBeTruthy();
      expect(opts.html).toContain('Clasificador 4');
      expect(opts.html).toContain('¿Usa ruta?');
      expect(opts.html).toContain('Fondo de cesantías (AFC)');
    }));
  });

  // ─────────────────────────────────────────────────────────────
  describe('tipos documentales de referencias y traslados', () => {

    it('usa los ids correctos de producción', () => {
      fixture.detectChanges();
      const mapa = (comp as any).typeMap;
      expect(mapa.personal1).toBe(16, 'REFERENCIA_PERSONAL');
      expect(mapa.familiar1).toBe(17, 'REFERENCIA_FAMILIAR');
      expect(mapa.traslado).toBe(18, 'TRASLADOS');
      expect(mapa.laboral1).toBe(86, 'REFERENCIA_LABORAL');
    });

    it('las referencias personales y familiares tienen dos cupos', () => {
      fixture.detectChanges();
      const mapa = (comp as any).typeMap;
      expect(mapa.personal1).toBe(mapa.personal2);
      expect(mapa.familiar1).toBe(mapa.familiar2);
      expect(mapa.laboral1).toBe(mapa.laboral2);
    });
  });

  // ─────────────────────────────────────────────────────────────
  describe('llenado desde el candidato', () => {

    it('abre un candidato con contrato sin reventar', () => {
      expect(() => abrir(candidato())).not.toThrow();
      expect(comp.pagoTransporteForm).toBeTruthy();
    });

    it('un candidato sin contrato no revienta el componente', () => {
      expect(() => abrir({
        numero_documento: '999',
        entrevistas: [{ proceso: { id: 2 } }],
      })).not.toThrow();
    });

    it('sin candidato tampoco revienta', () => {
      expect(() => fixture.detectChanges()).not.toThrow();
    });
  });

  // ─────────────────────────────────────────────────────────────
  describe('guardado automático de Pago y Transporte (sin botón "Cargar")', () => {

    it('a medias guarda lo respondido sin marcar contratado ni pedir código', fakeAsync(() => {
      abrir(candidato());
      comp.pagoTransporteForm.patchValue({ cesantias: 'PORVENIR' });
      comp.pagoTransporteForm.get('Ccostos')!.setValue(null);
      expect(comp.pagoTransporteForm.valid).toBeFalse();

      let error: any = null;
      comp.cargarPagoTransporte({ silencioso: true }).catch(e => (error = e));
      tick();

      expect(error).toBeNull();
      const body = procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any;
      expect(body.contratado).toBeUndefined();
      expect(body.contrato).toBeUndefined();
      expect(body.contrato_detalle.cesantias).toBe('PORVENIR');
    }));

    it('no manda forma de pago, cuenta ni seguro: los escribe la Remisión', fakeAsync(() => {
      abrir(candidato(PAGO_REMISION));
      llenarCompleto();
      comp.cargarPagoTransporte({ silencioso: true });
      tick();
      const d = (procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any).contrato_detalle;
      for (const clave of ['forma_de_pago', 'numero_para_pagos', 'identification_number_tarjeta',
        'seguro_funerario', 'seguro_funerario_id', 'seguro_funerario_valor']) {
        expect(clave in d).withContext(clave).toBeFalse();
      }
    }));

    it('completo TAMPOCO contrata (eso es del botón), pero sí guarda la fecha de ingreso', fakeAsync(() => {
      abrir(candidato());
      llenarCompleto();
      expect(comp.pagoTransporteForm.valid).toBeTrue();
      comp.cargarPagoTransporte({ silencioso: true });
      tick();
      const body = procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any;
      expect(body.contratado).toBeUndefined();
      expect(body.contrato).toBeUndefined();
      // La piden los documentos de contratación, que se generan antes de contratar.
      expect(body.contrato_detalle.fecha_ingreso).toBe('2026-09-01');
      // 2026-11-25: la Fecha Firma de Contrato es automática (la pone la firma): no viaja.
      expect('fecha_contrato' in body.contrato_detalle).toBeFalse();
    }));

    it('la Fecha Firma de Contrato ya no es obligatoria (se llena sola al firmar)', () => {
      abrir(candidato());
      llenarCompleto();
      comp.pagoTransporteForm.patchValue({ fechaContrato: null });
      expect(comp.pagoTransporteForm.valid).toBeTrue();
    });

    it('ya contratado, corregir la fecha de ingreso no vuelve a contratar', fakeAsync(() => {
      const cand = candidato();
      (cand.entrevistas[0].proceso as any).contratado = true;
      abrir(cand);
      llenarCompleto();
      comp.cargarPagoTransporte({ silencioso: true });
      tick();
      const body = procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any;
      expect(body.contratado).toBeUndefined();
      expect(body.contrato_detalle.fecha_ingreso).toBe('2026-09-01');
    }));

    it('un fallo del backend llega al indicador en vez de a un aviso', fakeAsync(() => {
      abrir(candidato());
      procesos.updateProcesoByDocumento.and.returnValue(throwError(() => ({ status: 500 })));
      let error: any = null;
      comp.cargarPagoTransporte({ silencioso: true }).catch(e => (error = e));
      tick();
      expect(error).toEqual({ status: 500 });
    }));
  });

  // ─────────────────────────────────────────────────────────────
  describe('botón "Contratar"', () => {

    it('con obligatorios vacíos dice qué falta y no escribe nada', fakeAsync(() => {
      abrir(candidato());
      const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true }) as any);
      procesos.updateProcesoByDocumento.calls.reset();

      comp.contratar();
      tick();

      expect(procesos.updateProcesoByDocumento).not.toHaveBeenCalled();
      // La carga del candidato abre su propio "Cargando…": se busca el aviso concreto.
      const opts = fire.calls.allArgs().map(a => a[0] as any)
        .find(o => o?.title === 'Faltan datos para contratar');
      expect(opts).toBeTruthy();
      // 2026-11-25: la Fecha Firma de Contrato es automática: ya no es un faltante.
      expect(opts.html).not.toContain('Fecha firma de contrato');
      expect(opts.html).toContain('Fecha de ingreso');
      // Las preguntas de la Remisión se miran en el contrato guardado y se dice dónde van.
      expect(opts.html).toContain('Forma de pago (en Selección › Remisión)');
      expect(opts.html).toContain('Número de cuenta / tarjeta (en Selección › Remisión)');
      expect(opts.html).toContain('Seguro funerario (en Selección › Remisión)');
    }));

    it('con la ficha completa pero sin las preguntas de la Remisión tampoco contrata', fakeAsync(() => {
      abrir(candidato({ forma_de_pago: 'Daviplata', numero_para_pagos: '3001234567' }));
      const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true }) as any);
      procesos.updateProcesoByDocumento.calls.reset();
      llenarCompleto();

      comp.contratar();
      tick();

      expect(procesos.updateProcesoByDocumento).not.toHaveBeenCalled();
      const opts = fire.calls.allArgs().map(a => a[0] as any)
        .find(o => o?.title === 'Faltan datos para contratar');
      expect(opts.html).toContain('Seguro funerario (en Selección › Remisión)');
      expect(opts.html).not.toContain('Forma de pago');
    }));

    it('si se cancela la confirmación no contrata', fakeAsync(() => {
      abrir(candidato(PAGO_REMISION));
      spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: false }) as any);
      procesos.updateProcesoByDocumento.calls.reset();
      llenarCompleto();

      comp.contratar();
      tick();

      expect(procesos.updateProcesoByDocumento).not.toHaveBeenCalled();
    }));

    it('la confirmación muestra el nombre y el documento para preguntarlos', fakeAsync(() => {
      abrir(candidato(PAGO_REMISION));
      const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: false }) as any);
      llenarCompleto();

      comp.contratar();
      tick();

      const opts = fire.calls.allArgs().map(a => a[0] as any)
        .find(o => o?.title === 'Preguntar los siguientes datos');
      expect(opts).toBeTruthy();
      expect(opts.html).toContain('Nombre: <b>LEIVIS BAZA</b>');
      expect(opts.html).toContain('Número de documento: <b>CC 1082490391</b>');
    }));

    it('confirmado: marca contratado, fija la fecha de ingreso y pide el código', fakeAsync(() => {
      abrir(candidato(PAGO_REMISION));
      spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true }) as any);
      procesos.updateProcesoByDocumento.calls.reset();
      llenarCompleto();

      comp.contratar();
      tick();

      expect(procesos.updateProcesoByDocumento).toHaveBeenCalledTimes(1);
      const body = procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any;
      expect(body.contratado).toBeTrue();
      expect(body.contrato.generar_codigo).toBeTrue();
      expect(body.contrato_detalle.fecha_ingreso).toBe('2026-09-01');
      expect(comp.contratando()).toBeFalse();
    }));

    it('ya contratado: muestra el estado en vez del botón y no vuelve a contratar', fakeAsync(() => {
      const cand = candidato();
      (cand.entrevistas[0].proceso as any).contratado = true;
      abrir(cand);
      const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true }) as any);
      procesos.updateProcesoByDocumento.calls.reset();

      expect(comp.yaContratado()).toBeTrue();
      expect(comp.codigoContratoActual()).toBe('180005');
      comp.contratar();
      tick();

      const titulos = fire.calls.allArgs().map(a => (a[0] as any)?.title);
      expect(titulos).not.toContain('Preguntar los siguientes datos');
      expect(titulos).not.toContain('Faltan datos para contratar');
      expect(procesos.updateProcesoByDocumento).not.toHaveBeenCalled();
      fixture.detectChanges();
      const texto = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(texto).toContain('Contratado · contrato 180005');
    }));
  });

  // ─────────────────────────────────────────────────────────────
  // Novedad 8 (2026-11-10): "¿cómo generamos una ALERTA al finalizar la contratación de
  // que la ARL no coincide con la fecha del contrato?". ms-hr ya da 409 ARL_REQUERIDA al
  // pasar a contratado, pero no a los exentos, y no vuelve a mirar si después se corrige
  // la fecha de ingreso de alguien ya contratado.
  describe('ARL contra la fecha de ingreso', () => {

    const REGLA = { aplica: true, excepcional: false, desde: '2026-10-21', salto: null };

    /** Candidato con su afiliación a la ARL; `bloqueo` es `proceso.arl_bloqueo` de ms-hr. */
    function conArl(inicio: string | null, bloqueo: any = REGLA, extra: any = {}) {
      const cand = candidato(PAGO_REMISION);
      Object.assign(cand.entrevistas[0].proceso as any, {
        arl: inicio
          ? { proceso_id: 1, arl_nombre: 'SURA', fecha_inicio_afiliacion: inicio, tipo_cotizante: 'DEPENDIENTE', documento_id: 9 }
          : null,
        arl_bloqueo: bloqueo,
        ...extra,
      });
      return cand;
    }

    /** La confirmación de "Contratar" (la carga del candidato abre su propio "Cargando…"). */
    function confirmacion(fire: jasmine.Spy): any {
      return fire.calls.allArgs().map(a => a[0] as any)
        .find(o => o?.title === 'Preguntar los siguientes datos' || o?.title === 'No se puede contratar todavía');
    }

    /** La ficha es OnPush: un `setValue` desde la prueba no la marca para repintar. */
    function repintar() {
      fixture.debugElement.injector.get(ChangeDetectorRef).markForCheck();
      fixture.detectChanges();
    }

    it('coinciden: las dos fechas lado a lado y se contrata como siempre', fakeAsync(() => {
      abrir(conArl('2026-09-01'));
      const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true }) as any);
      procesos.updateProcesoByDocumento.calls.reset();
      llenarCompleto();

      comp.contratar();
      tick();

      const opts = confirmacion(fire);
      expect(opts.title).toBe('Preguntar los siguientes datos');
      expect(opts.html).toContain('Fecha de ingreso');
      expect(opts.html).toContain('ARL inicia');
      expect(opts.html.match(/01\/09\/2026/g)?.length).toBe(2);
      expect(opts.html).not.toContain('no coincide');
      expect(opts.confirmButtonText).toBe('Sí, contratar');
      expect(procesos.updateProcesoByDocumento).toHaveBeenCalledTimes(1);
      expect((procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any).contratado).toBeTrue();
    }));

    it('distintas y la regla aplica: bloque rojo, solo "Corregir" y no escribe nada', fakeAsync(() => {
      abrir(conArl('2026-09-03'));
      // Aunque el Swal falso dijera "confirmado", no se contrata: ms-hr respondería 409.
      const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true }) as any);
      procesos.updateProcesoByDocumento.calls.reset();
      llenarCompleto();

      comp.contratar();
      tick();

      const opts = confirmacion(fire);
      expect(opts.title).toBe('No se puede contratar todavía');
      expect(opts.html).toContain('La ARL no coincide con la fecha de ingreso');
      expect(opts.html).toContain('01/09/2026');
      expect(opts.html).toContain('03/09/2026');
      expect(opts.html).toContain('Selección → ARL');
      expect(opts.showConfirmButton).toBeFalse();
      expect(opts.cancelButtonText).toBe('Corregir');
      expect(procesos.updateProcesoByDocumento).not.toHaveBeenCalled();
    }));

    it('"Corregir" lleva a la fecha de ingreso', fakeAsync(() => {
      abrir(conArl('2026-09-03'));
      tick();
      fixture.detectChanges();
      spyOn(Swal, 'fire').and.returnValue(
        Promise.resolve({ isConfirmed: false, dismiss: Swal.DismissReason.cancel }) as any);
      llenarCompleto();
      const input = (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLInputElement>('input[formcontrolname="fechaIngreso"]');
      expect(input).withContext('la pestaña Pago y Transporte debería estar pintada').toBeTruthy();
      const foco = spyOn(input!, 'focus').and.callThrough();

      comp.contratar();
      tick();

      expect(foco).toHaveBeenCalled();
      expect(comp.pagoTransporteForm.get('fechaIngreso')!.touched).toBeTrue();
    }));

    for (const [caso, bloqueo, texto] of [
      ['contratación excepcional', { aplica: false, excepcional: true, salto: null }, 'contratación excepcional'],
      ['proceso anterior al corte', { aplica: false, excepcional: false, desde: '2026-10-21', salto: null }, 'anterior al 21/10/2026'],
      ['salto de un ADMIN', { ...REGLA, salto: { por: 'ANA ADMIN', motivo: 'urgencia' } }, 'ANA ADMIN'],
    ] as const) {
      it(`distintas pero exento (${caso}): avisa y deja "Contratar de todas formas"`, fakeAsync(() => {
        abrir(conArl('2026-09-03', bloqueo));
        const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true }) as any);
        procesos.updateProcesoByDocumento.calls.reset();
        llenarCompleto();

        comp.contratar();
        tick();

        const opts = confirmacion(fire);
        expect(opts.title).toBe('Preguntar los siguientes datos');
        expect(opts.html).toContain('La ARL no coincide con la fecha de ingreso');
        expect(opts.html).toContain(texto);
        expect(opts.showConfirmButton).toBeTrue();
        expect(opts.confirmButtonText).toBe('Contratar de todas formas');
        expect(opts.cancelButtonText).toBe('Corregir');
        expect(procesos.updateProcesoByDocumento).toHaveBeenCalledTimes(1);
      }));
    }

    it('sin ARL: lo dice en ámbar sin inventar un bloqueo (si aplica, lo da ms-hr)', fakeAsync(() => {
      abrir(conArl(null, { aplica: false, excepcional: false, desde: '2026-10-21', salto: null }));
      const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true }) as any);
      procesos.updateProcesoByDocumento.calls.reset();
      llenarCompleto();

      comp.contratar();
      tick();

      const opts = confirmacion(fire);
      expect(opts.title).toBe('Preguntar los siguientes datos');
      expect(opts.html).toContain('No hay certificado de la ARL');
      expect(opts.html).not.toContain('No se puede contratar así');
      expect(opts.confirmButtonText).toBe('Sí, contratar');
      expect(procesos.updateProcesoByDocumento).toHaveBeenCalledTimes(1);
    }));

    it('sin certificado y con la regla: se contrata (no es obligatorio desde 2026-11-11)', fakeAsync(() => {
      abrir(conArl(null));
      const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true }) as any);
      procesos.updateProcesoByDocumento.calls.reset();
      llenarCompleto();

      comp.contratar();
      tick();

      const opts = confirmacion(fire);
      expect(opts.title).toBe('Preguntar los siguientes datos');
      expect(opts.html).toContain('Se puede contratar sin el certificado');
      expect(opts.confirmButtonText).toBe('Sí, contratar');
      expect(procesos.updateProcesoByDocumento).toHaveBeenCalledTimes(1);
      expect((procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any).contratado).toBeTrue();
    }));

    describe('ya contratado: corregir la fecha de ingreso', () => {

      /** Avisos modales de "la ARL ya no coincide" que se abrieron. */
      const avisos = (fire: jasmine.Spy) => fire.calls.allArgs().map(a => a[0] as any)
        .filter(o => o?.title === 'La ARL ya no coincide con la fecha de ingreso');

      it('avisa con un modal y las dos fechas, una vez por cambio', fakeAsync(() => {
        abrir(conArl('2026-09-01', REGLA, { contratado: true }));
        tick();
        const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({}) as any);
        const ctrl = comp.pagoTransporteForm.get('fechaIngreso')!;

        ctrl.setValue(new Date(2026, 8, 5)); // el calendario entrega un Date
        comp.alCambiarFechaIngreso();
        expect(avisos(fire).length).toBe(1);
        const aviso = avisos(fire)[0];
        expect(aviso.toast).toBeUndefined();
        expect(aviso.html).toContain('05/09/2026');
        expect(aviso.html).toContain('01/09/2026');
        expect(aviso.html).toContain('Vuelve a cargar en <b>Selección → ARL</b>');

        // La misma fecha otra vez (otro "change", o en otro formato): no repite.
        ctrl.setValue('2026-09-05');
        comp.alCambiarFechaIngreso();
        expect(avisos(fire).length).toBe(1);

        // Otra fecha que tampoco coincide: otro aviso.
        ctrl.setValue(new Date(2026, 8, 6));
        comp.alCambiarFechaIngreso();
        expect(avisos(fire).length).toBe(2);

        // Vuelve a coincidir: nada. Si se vuelve a desviar, es otro cambio y se avisa.
        ctrl.setValue('2026-09-01');
        comp.alCambiarFechaIngreso();
        expect(avisos(fire).length).toBe(2);
        ctrl.setValue(new Date(2026, 8, 6));
        comp.alCambiarFechaIngreso();
        expect(avisos(fire).length).toBe(3);
      }));

      it('sin ARL registrada no avisa', fakeAsync(() => {
        abrir(conArl(null, REGLA, { contratado: true }));
        tick();
        const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({}) as any);
        comp.pagoTransporteForm.get('fechaIngreso')!.setValue('2026-09-05');
        comp.alCambiarFechaIngreso();
        expect(fire).not.toHaveBeenCalled();
      }));

      it('el aviso sale del (dateChange) del campo, no de cada valor', fakeAsync(() => {
        abrir(conArl('2026-09-01', REGLA, { contratado: true }));
        tick();
        fixture.detectChanges();
        const alCambiar = spyOn(comp, 'alCambiarFechaIngreso');
        const input = (fixture.nativeElement as HTMLElement)
          .querySelector<HTMLInputElement>('input[formcontrolname="fechaIngreso"]')!;

        // Un parche del código (p. ej. la recarga) no es un cambio de la persona.
        comp.pagoTransporteForm.get('fechaIngreso')!.setValue('2026-09-05');
        expect(alCambiar).not.toHaveBeenCalled();
        // Salir del campo tras escribirla (evento "change" del input).
        input.dispatchEvent(new Event('change'));
        expect(alCambiar).toHaveBeenCalledTimes(1);
      }));

      it('la casilla dice que no coincide mientras no se corrija', fakeAsync(() => {
        abrir(conArl('2026-09-01', REGLA, { contratado: true }));
        tick();
        const texto = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
        const ctrl = comp.pagoTransporteForm.get('fechaIngreso')!;

        ctrl.setValue('2026-09-05');
        repintar();
        expect(texto()).toContain('No coincide con la ARL, que inicia el 01/09/2026.');

        ctrl.setValue('2026-09-01');
        repintar();
        expect(texto()).not.toContain('No coincide con la ARL');
      }));
    });

    it('sin contratar: aviso corto (toast) al cambiar la fecha, también uno por cambio', fakeAsync(() => {
      abrir(conArl('2026-09-01'));
      tick();
      const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({}) as any);
      const toasts = () => fire.calls.allArgs().map(a => a[0] as any).filter(o => o?.title === 'No coincide con la ARL');

      comp.pagoTransporteForm.get('fechaIngreso')!.setValue('2026-09-05');
      comp.alCambiarFechaIngreso();
      comp.alCambiarFechaIngreso();

      expect(toasts().length).toBe(1);
      expect(toasts()[0].toast).toBeTrue();
      expect(toasts()[0].text).toContain('(05/09/2026)');
      expect(toasts()[0].text).toContain('(01/09/2026)');
      expect(toasts()[0].text).toContain('No se podrá contratar así.');
      expect(fire.calls.allArgs().some(a => (a[0] as any)?.title === 'La ARL ya no coincide con la fecha de ingreso'))
        .toBeFalse();
    }));
  });

  // ─────────────────────────────────────────────────────────────
  // Cada guardado automático hace que el pipeline recargue a la persona y le
  // pase una referencia NUEVA. Eso abría "Cargando…" con cada campo (parpadeo) y
  // cerraba cualquier Swal visible, también la confirmación de "Contratar".
  describe('recarga tras un guardado automático', () => {

    const titulos = (fire: jasmine.Spy) => fire.calls.allArgs().map(a => (a[0] as any)?.title);

    it('al abrir a la persona sí muestra "Cargando…"', fakeAsync(() => {
      const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({}) as any);
      abrir(candidato());
      tick();
      expect(titulos(fire)).toContain('Cargando…');
    }));

    it('la recarga de la misma persona no abre ningún diálogo', fakeAsync(() => {
      const cand = candidato();
      abrir(cand);
      tick();
      const fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({}) as any);

      abrir({ ...cand });   // lo que hace `recargarCandidato` tras guardar
      tick();

      expect(docs.getDocumentosDeCandidato).toHaveBeenCalled();
      expect(titulos(fire)).not.toContain('Cargando…');
    }));

    it('no cierra un diálogo ajeno que esté abierto (p. ej. la confirmación)', fakeAsync(() => {
      const cand = candidato();
      abrir(cand);
      tick();
      const ajeno = document.createElement('div');
      spyOn(Swal, 'isVisible').and.returnValue(true);
      spyOn(Swal, 'getPopup').and.returnValue(ajeno);
      const close = spyOn(Swal, 'close');

      abrir({ ...cand });
      tick();

      expect(close).not.toHaveBeenCalled();
    }));

    it('sí cierra su propio "Cargando…"', fakeAsync(() => {
      const propio = document.createElement('div');
      propio.classList.add('hq-cargando-docs');
      spyOn(Swal, 'fire').and.returnValue(Promise.resolve({}) as any);
      spyOn(Swal, 'isVisible').and.returnValue(true);
      spyOn(Swal, 'getPopup').and.returnValue(propio);
      const close = spyOn(Swal, 'close');

      abrir(candidato());
      tick();

      expect(close).toHaveBeenCalled();
    }));
  });

  // ─────────────────────────────────────────────────────────────
  describe('documento de identidad', () => {

    it('la tarjeta se nombra según el tipo de documento', () => {
      abrir({ ...candidato(), tipo_doc: 'PPT' });
      expect(comp.nombreDocumento()).toBe('Permiso por protección temporal');
    });

    it('sin tipo se asume cédula de ciudadanía', () => {
      abrir({ ...candidato(), tipo_doc: '' });
      expect(comp.nombreDocumento()).toBe('Cédula de ciudadanía');
    });

    it('si ya está en el expediente deja verlo', () => {
      docs.getDocuments.and.returnValue(of([{ id: 77, type: 29 }]));
      docs.armarCedulaAmpliada.and.returnValue(of({ estado: 'YA_ESTABA', id: 77 }));
      abrir(candidato());
      expect(comp.cedulaSubida()).toBeTrue();
      expect(comp.cedulaDocumentoId()).toBe(77);
    });

    it('si las caras del formulario son más nuevas, muestra el rehecho', () => {
      docs.getDocuments.and.returnValue(of([{ id: 77, type: 29 }]));
      docs.armarCedulaAmpliada.and.returnValue(of({ estado: 'CREADA', id: 120 }));
      abrir(candidato());
      expect(comp.cedulaDocumentoId()).toBe(120);
    });

    it('con el backend sin la ruta nueva, lo que ya había se sigue viendo', () => {
      docs.getDocuments.and.returnValue(of([{ id: 77, type: 29 }]));
      docs.armarCedulaAmpliada.and.returnValue(throwError(() => ({ status: 404 })));
      abrir(candidato());
      expect(comp.cedulaSubida()).toBeTrue();
      expect(comp.cedulaDocumentoId()).toBe(77);
    });

    it('sin documento arma el ampliado desde las caras del formulario', () => {
      docs.armarCedulaAmpliada.and.returnValue(of({ estado: 'CREADA', id: 91 }));
      abrir(candidato());
      // Con el tipo de la ficha (ADR-010): el servidor lo recibe canónico.
      expect(docs.armarCedulaAmpliada).toHaveBeenCalledWith('1082490391', 'CC');
      expect(comp.cedulaSubida()).toBeTrue();
      expect(comp.cedulaDocumentoId()).toBe(91);
    });

    it('sin caras en el formulario sigue "sin subir"', () => {
      abrir(candidato());
      expect(docs.armarCedulaAmpliada).toHaveBeenCalled();
      expect(comp.cedulaSubida()).toBeFalse();
      expect(comp.cedulaDocumentoId()).toBeNull();
    });

    it('"Tomar con cámara" deja la hoja al 150 % en la tarjeta y avisa al pipeline', () => {
      spyOn(Swal, 'fire').and.returnValue(Promise.resolve({} as any));
      abrir(candidato());
      let avisos = 0;
      comp.guardado.subscribe(() => avisos++);

      comp.alTomarCedulaConCamara({ cedula: '1082490391', id: 130, estado: 'CREADA' });

      expect(comp.cedulaSubida()).toBeTrue();
      expect(comp.cedulaDocumentoId()).toBe(130);
      expect(avisos).toBe(1);
    });

    it('la hoja tomada para OTRA persona no se pinta en esta tarjeta', () => {
      spyOn(Swal, 'fire').and.returnValue(Promise.resolve({} as any));
      abrir(candidato());
      comp.alTomarCedulaConCamara({ cedula: '999', id: 131, estado: 'CREADA' });
      expect(comp.cedulaDocumentoId()).toBeNull();
    });

    it('se refresca si la foto se tomó desde otro sitio (la ficha en Selección)', () => {
      abrir(candidato());
      const camara = TestBed.inject(CedulaCamaraService);

      camara.ultimaArmada.set({ cedula: '1082490391', id: 140, estado: 'YA_ESTABA' });
      fixture.detectChanges();
      expect(comp.cedulaDocumentoId()).toBe(140);

      camara.ultimaArmada.set({ cedula: '5555', id: 141, estado: 'CREADA' });
      fixture.detectChanges();
      expect(comp.cedulaDocumentoId()).toBe(140);
    });

    it('con pasaporte no ofrece la cámara (no es una tarjeta de dos caras)', () => {
      abrir({ ...candidato(), tipo_doc: 'PA' });
      expect(comp.cedulaConCamara()).toBeFalse();
      abrir({ ...candidato(), tipo_doc: 'PPT' });
      expect(comp.cedulaConCamara()).toBeTrue();
    });
  });

  // ─────────────────────────────────────────────────────────────
  // Tras capturar, la X había que pulsarla dos veces: la primera solo
  // descartaba la captura local porque la imagen guardada no estaba descargada.
  describe('quitar la huella (X)', () => {
    const RUTA = '/gestion_contratacion/biometria/file/1082490391/huella?empresa=apoyo-laboral';
    let biometria: jasmine.Spy;
    let eliminar: jasmine.Spy;

    beforeEach(() => {
      const p = procesos as any;
      biometria = p.getBiometriaPorCedula = jasmine.createSpy('getBiometriaPorCedula')
        .and.returnValue(of({ huellas: {} }));
      eliminar = p.eliminarHuella = jasmine.createSpy('eliminarHuella').and.returnValue(of({}));
      p.ultimoCotejoHuellaCedula = jasmine.createSpy('ultimoCotejoHuellaCedula')
        .and.returnValue(throwError(() => ({ status: 404 })));
      spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true }) as any);
    });

    it('recién capturada y ya guardada: una sola X la quita también del expediente', async () => {
      biometria.and.returnValue(of({ huellas: { 'apoyo-laboral': { file_url: RUTA, updated_at: 't1' } } }));
      abrir(candidato());
      await fixture.whenStable();
      comp.fingerprintImageApoyo = 'data:image/png;base64,AAA';

      biometria.and.returnValue(of({ huellas: {} }));
      await comp.borrarHuella('apoyo-laboral');

      expect(eliminar).toHaveBeenCalledOnceWith('1082490391', 'apoyo-laboral');
      expect(comp.fingerprintImageApoyo).toBeNull();
      expect(comp.tieneHuellaGuardada('apoyo-laboral')).toBeFalse();
    });

    it('si la relectura tras subir aún no llegó, la espera antes de decidir', async () => {
      abrir(candidato());
      await fixture.whenStable();
      comp.fingerprintImageApoyo = 'data:image/png;base64,AAA';

      // El servidor ya la tiene, pero el mapa local sigue vacío.
      biometria.and.returnValue(of({ huellas: { 'apoyo-laboral': { file_url: RUTA, updated_at: 't1' } } }));
      eliminar.and.callFake(() => { biometria.and.returnValue(of({ huellas: {} })); return of({}); });
      await comp.borrarHuella('apoyo-laboral');

      expect(eliminar).toHaveBeenCalledTimes(1);
      expect(comp.tieneHuellaGuardada('apoyo-laboral')).toBeFalse();
    });

    it('captura que no llegó a guardarse: se descarta sin llamar al servidor', async () => {
      abrir(candidato());
      await fixture.whenStable();
      comp.fingerprintImageApoyo = 'data:image/png;base64,AAA';

      await comp.borrarHuella('apoyo-laboral');

      expect(eliminar).not.toHaveBeenCalled();
      expect(comp.fingerprintImageApoyo).toBeNull();
    });
  });

  // El backend elige la referencia (cédula con huella o contratación anterior) y
  // dice con `mostrar` si hay algo que pintar.
  describe('cotejo de la huella', () => {
    const base = {
      ok: true, id: 1, coincide: false, mensaje: 'x', detalle: null, puntaje: null, umbral: null,
      empresa: 'apoyo-laboral', usuario: null, created_at: null,
    };

    beforeEach(() => {
      const p = procesos as any;
      p.getBiometriaPorCedula = jasmine.createSpy().and.returnValue(of({ huellas: {} }));
      p.ultimoCotejoHuellaCedula = jasmine.createSpy().and.returnValue(throwError(() => ({ status: 404 })));
      p.cotejarHuellaCedula = jasmine.createSpy();
    });

    it('sin referencia no muestra nada: ni bloque ni botón', async () => {
      (procesos as any).cotejarHuellaCedula.and.returnValue(of({
        ...base, resultado: 'SIN_REFERENCIA', mostrar: false, origen_referencia: 'NINGUNA',
      }));
      abrir(candidato());
      await comp.cotejarHuella('apoyo-laboral');

      expect(comp.cotejoOculto('apoyo-laboral')).toBeTrue();
      expect(comp.cotejoDe('apoyo-laboral')).toBeNull();
    });

    it('contra la cédula conserva el rótulo de siempre', async () => {
      (procesos as any).cotejarHuellaCedula.and.returnValue(of({
        ...base, resultado: 'COINCIDE', coincide: true, mostrar: true, origen_referencia: 'CEDULA',
        puntaje: 41, umbral: 30, imagen_referencia: 'data:image/png;base64,AAA', recorte_cedula: 'data:image/png;base64,AAA',
      }));
      abrir(candidato());
      await comp.cotejarHuella('apoyo-laboral');

      const c = comp.cotejoDe('apoyo-laboral')!;
      expect(comp.rotuloReferencia(c)).toBe('En la cédula');
      expect(comp.imagenReferencia(c)).toBe('data:image/png;base64,AAA');
    });

    it('contra una contratación anterior lo rotula con la fecha', async () => {
      (procesos as any).cotejarHuellaCedula.and.returnValue(of({
        ...base, resultado: 'NO_CONFIRMADO', mostrar: true, origen_referencia: 'HUELLA_ANTERIOR',
        referencia_fecha: '2026-03-10T15:00:00Z', puntaje: 12, umbral: 40,
        imagen_referencia: 'data:image/png;base64,BBB', recorte_cedula: null,
      }));
      abrir(candidato());
      await comp.cotejarHuella('apoyo-laboral');

      const c = comp.cotejoDe('apoyo-laboral')!;
      expect(comp.rotuloReferencia(c)).toBe('Contratación anterior — 10/03/2026');
      expect(comp.imagenReferencia(c)).toBe('data:image/png;base64,BBB');
      expect(comp.cotejoOculto('apoyo-laboral')).toBeFalse();
    });

    describe('al recargar (F5, volver al paso, otro funcionario)', () => {
      const RUTA = '/gestion_contratacion/biometria/file/1082490391/huella?empresa=apoyo-laboral';
      beforeEach(() => {
        (procesos as any).getBiometriaPorCedula.and.returnValue(of({
          huellas: { 'apoyo-laboral': { file_url: RUTA, updated_at: 't1' } },
        }));
      });

      it('lee el último cotejo del backend sin volver a cotejar', async () => {
        (procesos as any).ultimoCotejoHuellaCedula.and.returnValue(of({
          ...base, id: 33, resultado: 'COINCIDE', coincide: true, mostrar: true, origen_referencia: 'CEDULA',
          puntaje: 44, umbral: 30, desactualizado: false,
        }));
        abrir(candidato());
        await fixture.whenStable();

        expect((procesos as any).cotejarHuellaCedula).not.toHaveBeenCalled();
        const c = comp.cotejoDe('apoyo-laboral')!;
        expect(c.puntaje).toBe(44);
        expect(comp.estaCargandoCotejo('apoyo-laboral')).toBeFalse();
        // La imagen se pide al backend, que la regenera desde el documento usado.
        const http = TestBed.inject(HttpTestingController);
        comp.imagenReferencia(c);
        expect(http.match(r => r.url.includes('/cotejo-cedula/1082490391/referencia') && r.url.includes('id=33')).length)
          .toBe(1);
      });

      it('mientras llega el GET muestra "cargando", no el estado vacío', async () => {
        const pendiente = new Subject<any>();
        (procesos as any).ultimoCotejoHuellaCedula.and.returnValue(pendiente.asObservable());
        abrir(candidato());
        await new Promise(r => setTimeout(r));

        expect(comp.estaCargandoCotejo('apoyo-laboral')).toBeTrue();
        pendiente.next({ ...base, resultado: 'NO_CONFIRMADO', mostrar: true, origen_referencia: 'CEDULA' });
        pendiente.complete();
        await fixture.whenStable();
        expect(comp.estaCargandoCotejo('apoyo-laboral')).toBeFalse();
      });

      it('con datos nuevos muestra el resultado anterior con el aviso', async () => {
        (procesos as any).ultimoCotejoHuellaCedula.and.returnValue(of({
          ...base, resultado: 'NO_CONFIRMADO', mostrar: true, origen_referencia: 'CEDULA', desactualizado: true,
        }));
        abrir(candidato());
        await fixture.whenStable();

        expect(comp.cotejoDe('apoyo-laboral')).not.toBeNull();
        expect(comp.cotejoDesactualizado('apoyo-laboral')).toBeTrue();
        expect((procesos as any).cotejarHuellaCedula).not.toHaveBeenCalled();
      });

      it('sin referencia tampoco aparece nada al recargar', async () => {
        (procesos as any).ultimoCotejoHuellaCedula.and.returnValue(of({
          ...base, resultado: 'SIN_REFERENCIA', mostrar: false, origen_referencia: 'NINGUNA', desactualizado: false,
        }));
        abrir(candidato());
        await fixture.whenStable();
        expect(comp.cotejoOculto('apoyo-laboral')).toBeTrue();
      });

      it('sin referencia pero con una cédula nueva ofrece volver a cotejar', async () => {
        (procesos as any).ultimoCotejoHuellaCedula.and.returnValue(of({
          ...base, resultado: 'SIN_REFERENCIA', mostrar: false, origen_referencia: 'NINGUNA', desactualizado: true,
        }));
        abrir(candidato());
        await fixture.whenStable();
        expect(comp.cotejoOculto('apoyo-laboral')).toBeFalse();
        expect(comp.cotejoDe('apoyo-laboral')).toBeNull();   // → botón "Cotejar huella" con el aviso
      });
    });

    it('si el POST falla, queda ERROR y no un resultado que luego desaparece', async () => {
      (procesos as any).cotejarHuellaCedula.and.returnValue(throwError(() => ({ status: 500 })));
      abrir(candidato());
      await comp.cotejarHuella('apoyo-laboral');
      expect(comp.cotejoDe('apoyo-laboral')!.resultado).toBe('ERROR');
      expect(comp.imagenReferencia(comp.cotejoDe('apoyo-laboral')!)).toBeNull();
    });

    it('un backend sin el campo `mostrar` se sigue viendo', async () => {
      (procesos as any).cotejarHuellaCedula.and.returnValue(of({ ...base, resultado: 'NO_CONFIRMADO' }));
      abrir(candidato());
      await comp.cotejarHuella('apoyo-laboral');
      expect(comp.cotejoDe('apoyo-laboral')).not.toBeNull();
    });
  });

  describe('guardado de datos de obra', () => {

    it('no llama al backend si no hay candidato', fakeAsync(() => {
      fixture.detectChanges();
      comp.guardarDatosObra();
      tick();
      expect(procesos.updateProcesoByDocumento).not.toHaveBeenCalled();
    }));

    it('manda el número de documento en el payload', fakeAsync(() => {
      abrir(candidato());
      comp.datosObraForm.patchValue({ descripcionObra: 'CORTE DE FLOR' });

      comp.guardarDatosObra();
      tick();

      expect(procesos.updateProcesoByDocumento).toHaveBeenCalled();
      const payload = procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any;
      expect(payload.numero_documento).toBe('1082490391');
      expect(payload.contrato_detalle.descripcion_de_obra).toBe('CORTE DE FLOR');
    }));

    it('los campos vacíos viajan como null, no como cadena vacía', fakeAsync(() => {
      abrir(candidato());
      comp.datosObraForm.patchValue({ descripcionObra: '', centroCosto: '  ' });

      comp.guardarDatosObra();
      tick();

      const payload = procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any;
      expect(payload.contrato_detalle.descripcion_de_obra).toBeNull();
      expect(payload.contrato_detalle.centro_costo_obra).toBeNull();
    }));
  });

  // ─────────────────────────────────────────────────────────────
  // Ruta, recargo de horas extras y temporal (V57).
  //
  // Los tres son campos nuevos del tab; `temporal` tenía columna desde la
  // migración del legacy pero ningún guardado la escribía. Lo que se prueba es
  // el viaje completo: cargar lo guardado → guardar → volver a cargar.
  describe('ruta, recargo de HE y temporal', () => {

    /**
     * Guarda el tab como lo hace el guardado automático y devuelve el payload. Silencioso
     * porque desde 2026-10-29 "Centro de costos y transporte" es obligatorio entero y aquí
     * se prueba la FORMA del payload (incluido `usa_ruta` en blanco), no el botón Contratar.
     */
    function guardarYLeerDetalle(): any {
      comp.pagoTransporteForm.patchValue({
        Ccostos: 'CC-1',
        porcentajeARL: 0.522,
        cesantias: 'PORVENIR',
        horasExtras: false,
        fechaIngreso: '2026-09-01',
        fechaContrato: '2026-09-01',
      });
      comp.cargarPagoTransporte({ silencioso: true });
      tick();
      return procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any;
    }

    it('existen; valor y recargo no son obligatorios (usaRuta sí, desde 2026-10-29)', () => {
      fixture.detectChanges();
      expect(comp.pagoTransporteForm.get('usaRuta')).withContext('falta el control usaRuta').toBeTruthy();
      for (const campo of ['valorTransporte', 'porcentajeHorasExtras']) {
        const ctrl = comp.pagoTransporteForm.get(campo)!;
        expect(ctrl).withContext(`falta el control ${campo}`).toBeTruthy();
        ctrl.setValue(null);
        expect(ctrl.valid).withContext(`${campo} no debe ser obligatorio`).toBeTrue();
      }
    });

    it('carga lo que ya está guardado en el contrato', () => {
      abrir(candidato({
        temporal: 'TA',
        usa_ruta: true,
        valor_transporte: 12000,
        porcentaje_horas_extras: 25,
      }));

      expect(comp.pagoTransporteForm.get('temporal')!.value).toBe('TA');
      expect(comp.pagoTransporteForm.get('usaRuta')!.value).toBeTrue();
      expect(comp.pagoTransporteForm.get('valorTransporte')!.value).toBe(12000);
      expect(comp.pagoTransporteForm.get('porcentajeHorasExtras')!.value).toBe(25);
    });

    it('un contrato histórico sin las columnas nuevas los deja sin responder', () => {
      // NULL es "no se preguntó". Un `false` aquí afirmaría que no usa ruta.
      abrir(candidato());

      expect(comp.pagoTransporteForm.get('usaRuta')!.value).toBeNull();
      expect(comp.pagoTransporteForm.get('valorTransporte')!.value).toBeNull();
      expect(comp.pagoTransporteForm.get('porcentajeHorasExtras')!.value).toBeNull();
    });

    it('usa ruta = SÍ viaja como true junto al valor', fakeAsync(() => {
      abrir(candidato());
      comp.pagoTransporteForm.patchValue({ usaRuta: true, valorTransporte: 12000 });

      const payload = guardarYLeerDetalle();

      expect(payload.contrato_detalle.usa_ruta).toBeTrue();
      expect(payload.contrato_detalle.valor_transporte).toBe(12000);
    }));

    it('usa ruta = NO viaja como false, no como null', fakeAsync(() => {
      // `false` es una respuesta y tiene que persistirse como tal.
      abrir(candidato());
      comp.pagoTransporteForm.patchValue({ usaRuta: false });

      const payload = guardarYLeerDetalle();

      expect(payload.contrato_detalle.usa_ruta).toBeFalse();
    }));

    it('sin responder viaja como null para poder dejarlo en blanco', fakeAsync(() => {
      abrir(candidato());
      comp.pagoTransporteForm.patchValue({ usaRuta: null });

      const payload = guardarYLeerDetalle();

      expect(payload.contrato_detalle.usa_ruta).toBeNull();
    }));

    it('el valor del transporte solo aplica si usa ruta', () => {
      fixture.detectChanges();

      comp.pagoTransporteForm.patchValue({ usaRuta: false, valorTransporte: null });
      expect(comp.estadoCampo('valorTransporte')).toBe('normal');

      comp.pagoTransporteForm.patchValue({ usaRuta: true, valorTransporte: 12000 });
      expect(comp.estadoCampo('valorTransporte')).toBe('completo');
    });

    it('el recargo de HE es independiente del porcentaje ARL', fakeAsync(() => {
      abrir(candidato());
      comp.pagoTransporteForm.patchValue({ porcentajeARL: 0.522, porcentajeHorasExtras: 25 });

      const payload = guardarYLeerDetalle();

      // Dos claves distintas y dos valores distintos: ni se pisan ni se comparten.
      expect(payload.contrato_detalle.porcentaje_arl).toBe(0.522);
      expect(payload.contrato_detalle.porcentaje_horas_extras).toBe(25);
    }));

    it('la temporal viaja al guardar, que es lo que faltaba', fakeAsync(() => {
      abrir(candidato({ temporal: 'AL' }));

      const payload = guardarYLeerDetalle();

      expect(payload.contrato_detalle.temporal).toBe('AL');
    }));

    it('sin temporal resuelta no se manda la clave, para no borrar la guardada', fakeAsync(() => {
      abrir(candidato());
      comp.pagoTransporteForm.get('temporal')!.setValue('');

      const payload = guardarYLeerDetalle();

      expect('temporal' in payload.contrato_detalle).toBeFalse();
    }));

    it('el cargo se muestra pero NO se guarda: su fuente es la vacante', fakeAsync(() => {
      abrir(candidato());

      const payload = guardarYLeerDetalle();

      expect(comp.pagoTransporteForm.get('cargo')).toBeTruthy();
      expect('cargo' in payload.contrato_detalle).toBeFalse();
    }));

    it('no se rompió el contrato del payload existente', fakeAsync(() => {
      abrir(candidato());
      // El guardado del botón "Contratar": exige el formulario completo.
      llenarCompleto();
      comp.cargarPagoTransporte();
      tick();
      const payload = procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any;

      expect(payload.numero_documento).toBe('1082490391');
      expect(payload.contratado).toBeTrue();
      expect(payload.contrato.generar_codigo).toBeTrue();
      // Los datos de obra siguen viajando en el mismo guardado.
      expect('descripcion_de_obra' in payload.contrato_detalle).toBeTrue();
    }));
  });

  // ─────────────────────────────────────────────────────────────
  // Ficha de CONTRATACIÓN: los 9 campos que se pidieron con un origen concreto.
  describe('ficha de contratación', () => {

    /** Reabre el componente con una vacante concreta detrás del proceso (y, si hace falta, filas del maestro). */
    async function abrirConVacante(vac: any, contrato: any = {}, filasMaestro: any[] = [], resolucion: any = null) {
      TestBed.resetTestingModule();
      await TestBed.configureTestingModule({
        imports: [HiringQuestionsComponent, NoopAnimationsModule],
        providers: [
          PipelineNavService, provideHttpClient(), provideHttpClientTesting(),
          { provide: RegistroProcesoContratacion, useValue: procesos },
          { provide: GestionDocumentalService, useValue: docs },
          { provide: VacantesService, useValue: { obtenerVacante: () => of(vac) } },
          { provide: FarmsService, useValue: { list: () => of(filasMaestro), resolverPorVacante: () => of(resolucion) } },
            { provide: PositionsService, useValue: { list: () => of([]) } },
          { provide: UtilityServiceService, useValue: { getUser: () => Promise.resolve({}) } },
        { provide: SalarioMinimoService, useValue: salarioMinimoMock },
        ],
      }).compileComponents();
      fixture = TestBed.createComponent(HiringQuestionsComponent);
      comp = fixture.componentInstance;
      fixture.componentRef.setInput('candidatoSeleccionado', candidato(contrato));
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    }

    const VACANTE = {
      cargo: 'OPERARIO DE CORTE',
      temporal: 'TA',
      salario: 1750905,
      auxilio_transporte: 'Si',
      empresa_usuaria_solicita: 'THE ELITE FLOWER',
      fechadeIngreso: '2026-09-15',
      finca: 'GUAYMARAL',
    };

    // ── Grupo de pago: viene de la requisición elegida en la Remisión; aquí NO se elige ──
    describe('grupo de pago', () => {
      const enPantalla = (testid: string) =>
        (fixture.nativeElement as HTMLElement).querySelector(`[data-testid="${testid}"]`);

      it('con grupo en la requisición se trae y queda de solo lectura', async () => {
        await abrirConVacante({ ...VACANTE, grupo_pago_nombre_snapshot: 'GRUPO 2' });

        expect(comp.pagoTransporteForm.get('grupo')!.value).toBe('GRUPO 2');
        expect(comp.ayudaGrupo).toBe('Viene de la requisición (GRUPO 2).');
        expect((enPantalla('grupo-requisicion') as HTMLInputElement)?.readOnly).toBeTrue();
        expect(comp.campoVacio('grupo')).toBeFalse();
      });

      it('sin grupo en la requisición NO se ofrece elegirlo: amarillo y a completar en la vacante', async () => {
        await abrirConVacante({ ...VACANTE, grupo_pago_nombre_snapshot: null });
        comp.pagoTransporteForm.get('grupo')!.setValue(null);
        fixture.detectChanges();

        expect((enPantalla('grupo-requisicion') as HTMLInputElement)?.readOnly)
          .withContext('sigue siendo de solo lectura').toBeTrue();
        expect((fixture.nativeElement as HTMLElement).querySelector('mat-select[formcontrolname="grupo"]'))
          .withContext('no hay desplegable de grupo').toBeNull();
        expect(comp.ayudaGrupo).toBe('La requisición no trae grupo: agrégalo editando la vacante.');
        expect(comp.campoVacio('grupo')).toBeTrue();
        expect(comp.camposFaltantes().some((f) => f.startsWith('Grupo (viene de la requisición'))).toBeTrue();
      });
    });

    // ── Auxilio de transporte y ruta (pedido 2026-10-14) ──
    const valorEnPantalla = (testid: string): string | null => {
      fixture.detectChanges();
      const el = fixture.nativeElement.querySelector(`[data-testid="${testid}"]`) as HTMLInputElement | null;
      return el ? el.value : null;
    };

    it('la vacante PROPONE el auxilio, pero se puede cambiar aquí', async () => {
      await abrirConVacante(VACANTE);
      const ctrl = comp.pagoTransporteForm.get('auxilio_transporte')!;

      expect(ctrl.value).toBe('Sí');
      expect(ctrl.enabled).withContext('ya no viene bloqueado por la vacante').toBeTrue();
      ctrl.setValue('No');
      expect(ctrl.valid).toBeTrue();
    });

    it('auxilio SI muestra el valor mensual del año, en pesos y de solo lectura', async () => {
      await abrirConVacante(VACANTE); // fecha de ingreso 2026-09-15

      expect(valorEnPantalla('valor-auxilio')).toBe('$ 249.095');
      const input = fixture.nativeElement.querySelector('[data-testid="valor-auxilio"]') as HTMLInputElement;
      expect(input.readOnly).toBeTrue();
    });

    it('auxilio NO esconde el valor', async () => {
      await abrirConVacante(VACANTE);
      comp.pagoTransporteForm.get('auxilio_transporte')!.setValue('No');

      expect(valorEnPantalla('valor-auxilio')).toBeNull();
    });

    it('el año del contrato decide el valor (2025 → $ 200.000)', async () => {
      await abrirConVacante(VACANTE, { fecha_contrato: '2025-11-03', fecha_ingreso: '2025-11-03' });

      expect(valorEnPantalla('valor-auxilio')).toBe('$ 200.000');
    });

    it('ruta SI no muestra ningún valor de ruta (se quitó de la pantalla)', async () => {
      await abrirConVacante(VACANTE);
      comp.pagoTransporteForm.get('usaRuta')!.setValue(true);
      expect(valorEnPantalla('valor-ruta')).toBeNull();
    });

    it('sin vigencias configuradas dice "Sin configurar" sin romper', async () => {
      vigencias = [];
      try {
        await abrirConVacante(VACANTE);
        comp.pagoTransporteForm.get('usaRuta')!.setValue(true);

        expect(valorEnPantalla('valor-auxilio')).toBe('Sin configurar');
      } finally {
        vigencias = VIGENCIAS;
      }
    });

    it('los valores son informativos: no viajan en el guardado (el SI/NO sí, desde 2026-11-09)', fakeAsync(() => {
      abrir(candidato());
      llenarCompleto();
      comp.pagoTransporteForm.patchValue({ auxilio_transporte: 'Sí', usaRuta: true, valorTransporte: null });

      comp.cargarPagoTransporte({ silencioso: true });
      tick();

      const det = (procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any).contrato_detalle;
      // El SI/NO se guarda en el contrato (ms-hr V80_3); el valor mensual no viaja.
      expect(det.auxilio_transporte).toBeTrue();
      // `valor_transporte` sigue siendo lo que había en el contrato (aquí nada), no el auxilio.
      expect(det.valor_transporte).toBeNull();
      expect(det.usa_ruta).toBeTrue();
    }));

    // ── Novedad 2026-11-09: "al contratar se pone NO pero en la ficha sale SI" ──
    it('el NO elegido se guarda en el contrato', fakeAsync(() => {
      abrir(candidato());
      llenarCompleto();
      comp.pagoTransporteForm.patchValue({ auxilio_transporte: 'No' });

      comp.cargarPagoTransporte({ silencioso: true });
      tick();

      const det = (procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any).contrato_detalle;
      expect(det.auxilio_transporte).toBeFalse();
    }));

    it('sin respuesta no se manda: no borra lo guardado', fakeAsync(() => {
      abrir(candidato());
      llenarCompleto();
      comp.pagoTransporteForm.patchValue({ auxilio_transporte: null });

      comp.cargarPagoTransporte({ silencioso: true });
      tick();

      const det = (procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any).contrato_detalle;
      expect('auxilio_transporte' in det).toBeFalse();
    }));

    it('lo guardado en el contrato manda sobre lo que propone la vacante', async () => {
      await abrirConVacante(VACANTE /* la vacante dice Si */, { auxilio_transporte: false });

      expect(comp.pagoTransporteForm.get('auxilio_transporte')!.value).toBe('No');
    });

    it('con el contrato en NULL la vacante sigue proponiendo', async () => {
      await abrirConVacante(VACANTE, { auxilio_transporte: null });

      expect(comp.pagoTransporteForm.get('auxilio_transporte')!.value).toBe('Sí');
    });

    // ── Novedad 2026-11-09: "con TU ALIANZA, si cambio el CCOSTOS se vuelve APOYO LABORAL" ──
    it('un Ccostos que solo existe en Apoyo no pasa a Apoyo un proceso de Tu Alianza', async () => {
      const apoyo = { Ccostos: '8301', Temporal: 'Apoyo Laboral TS', 'Empresa ': 'THE ELITE FLOWER S.A.S. C.I.', Sublabor: 'MADRID' };
      await abrirConVacante({ ...VACANTE, temporal: 'TU ALIANZA SAS' }, {}, [apoyo]);
      comp.pagoTransporteForm.patchValue({ Ccostos: '8301', sublabor: 'FACATATIVA' });

      await comp.autollenarDesdeCentroCosto();
      fixture.detectChanges();

      expect(comp.pagoTransporteForm.get('temporal')!.value).toBe('TU ALIANZA SAS');
      expect(comp.pagoTransporteForm.get('sublabor')!.value).withContext('no toma datos de ese centro').toBe('FACATATIVA');
      expect(comp.avisoCcostos()).toContain('APOYO LABORAL');
      expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="aviso-ccostos"]')).toBeTruthy();
    });

    it('con el Ccostos en las dos temporales toma la fila de la del proceso', async () => {
      const apoyo = { Ccostos: '8301', Temporal: 'Apoyo Laboral TS', Sublabor: 'MADRID' };
      const alianza = { Ccostos: '8301', Temporal: 'TU ALIANZA S.A.S', Sublabor: 'FACATATIVA' };
      await abrirConVacante({ ...VACANTE, temporal: 'TU ALIANZA SAS' }, {}, [apoyo, alianza]);
      comp.pagoTransporteForm.patchValue({ Ccostos: '8301', sublabor: null });

      await comp.autollenarDesdeCentroCosto();

      expect(comp.pagoTransporteForm.get('sublabor')!.value).toBe('FACATATIVA');
      expect(comp.avisoCcostos()).toBe('');
    });

    // ── 2026-11-11: «quita esa unión con la contratación» (CC 1050456854: SAGARO con el centro de FLORES DEL RIO) ──
    describe('el maestro de centros de costo ya no llena el centro del contrato', () => {
      const RESOLUCION = {
        criterio: 'finca', total: 1, opciones: [{ id: 8190 }],
        comun: {
          ccostos: 'CC8190', empresa: 'FLORES DEL RIO & CIA S.A.S', ciudad: 'SUBA',
          centro_de_costo: 'CENTRO DE COSTO FLORES DEL RIO', subcentro: 'SUB-1', sublabor: 'CORTE',
        },
      };
      const FILA = {
        Ccostos: 'CC8190', Temporal: 'TU ALIANZA S.A.S', 'Empresa ': 'FLORES DEL RIO & CIA S.A.S',
        Ciudad: 'SUBA', 'Centro de costo': 'CENTRO DE COSTO FLORES DEL RIO', Sublabor: 'CORTE',
      };
      const valor = (c: string) => comp.pagoTransporteForm.get(c)!.value;
      const vacio = (c: string) => String(valor(c) ?? '').trim() === '';

      it('al abrir la vacante no propone Ccostos, empresa, ciudad, sucursal, carné ni código', async () => {
        await abrirConVacante({ ...VACANTE, temporal: 'TU ALIANZA SAS', finca: 'FLORES DEL RIO' }, {}, [], RESOLUCION);

        for (const c of HiringQuestionsComponent.CAMPOS_CENTRO_A_MANO) {
          expect(vacio(c)).withContext(`${c} no debe venir del maestro`).toBeTrue();
        }
        // Lo demás del maestro sigue proponiéndose.
        expect(valor('subCentroCostos')).toBe('SUB-1');
        expect(valor('sublabor')).toBe('CORTE');
      });

      it('al digitar el Ccostos tampoco los llena', async () => {
        await abrirConVacante({ ...VACANTE, temporal: 'TU ALIANZA SAS' }, {}, [FILA]);
        comp.pagoTransporteForm.patchValue({ Ccostos: 'CC8190', sublabor: null });

        await comp.autollenarDesdeCentroCosto();

        for (const c of ['empresaGrupoElite', 'ciudadLabor', 'sucursal', 'carnetCentroCosto', 'codigoCompania']) {
          expect(vacio(c)).withContext(`${c} no debe venir del maestro`).toBeTrue();
        }
        expect(valor('Ccostos')).toBe('CC8190');
        expect(valor('sublabor')).toBe('CORTE');
      });

      it('al cambiar de Ccostos no pisa lo escrito a mano ni la empresa usuaria de la vacante', async () => {
        await abrirConVacante({ ...VACANTE, temporal: 'TU ALIANZA SAS' },
          { Ccentro_de_costos: 'CC8324', empresa_grupo_elite: 'FLORES SÁGARO S.A', carnet_centro_costo: 'SAGARO' }, [FILA]);
        // Cambio de finca: antes este camino REEMPLAZABA empresa y carné por los del maestro.
        (comp as any).ccostosAutollenado = 'CC8324';
        comp.pagoTransporteForm.patchValue({ Ccostos: 'CC8190' });

        await comp.autollenarDesdeCentroCosto();

        expect(valor('empresaGrupoElite')).toBe('FLORES SÁGARO S.A');
        expect(valor('carnetCentroCosto')).toBe('SAGARO');
        expect(comp.datosObraForm.get('empresaUsuaria')!.value).toBe('THE ELITE FLOWER');
      });

      it('empresa, carné y ciudad tienen casilla para escribirlos', async () => {
        await abrirConVacante(VACANTE);
        const el = fixture.nativeElement as HTMLElement;

        for (const c of ['Ccostos', 'empresaGrupoElite', 'carnetCentroCosto', 'ciudadLabor', 'sucursal']) {
          const input = el.querySelector(`input[formcontrolname="${c}"]`) as HTMLInputElement | null;
          expect(input).withContext(`${c} sin casilla`).toBeTruthy();
          expect(comp.pagoTransporteForm.get(c)!.enabled).withContext(`${c} editable`).toBeTrue();
        }
      });

      it('el código de compañía sale de la empresa escrita, no del maestro', async () => {
        await abrirConVacante(VACANTE);
        comp.pagoTransporteForm.patchValue({ empresaGrupoElite: 'THE ELITE FLOWER S.A.S. C.I.', codigoCompania: 'VIEJO' });

        comp.alSalirDeEmpresaGrupo();
        expect(valor('codigoCompania')).toBe(resolverCodigoCompania('THE ELITE FLOWER S.A.S. C.I.') || null);

        comp.pagoTransporteForm.patchValue({ empresaGrupoElite: '' });
        comp.alSalirDeEmpresaGrupo();
        expect(valor('codigoCompania')).withContext('sin empresa no queda el código de otra').toBeNull();
      });
    });

    it('cargo y temporal se llenan solos desde la vacante', async () => {
      await abrirConVacante(VACANTE);

      expect(comp.pagoTransporteForm.get('cargo')!.value).toBe('OPERARIO DE CORTE');
      expect(comp.pagoTransporteForm.get('temporal')!.value).toBe('TA');
    });

    it('el salario se trae de la vacante', async () => {
      await abrirConVacante(VACANTE);

      expect(comp.pagoTransporteForm.get('salario')!.value).toBe(1750905);
    });

    it('la empresa usuaria refleja la de la vacante sin ser una segunda copia editable', async () => {
      await abrirConVacante(VACANTE);

      expect(comp.pagoTransporteForm.get('empresaUsuaria')!.value).toBe('THE ELITE FLOWER');
      // Espejo: deshabilitado, para que no haya dos escritores del mismo campo.
      expect(comp.pagoTransporteForm.get('empresaUsuaria')!.disabled).toBeTrue();
    });

    it('cargo y temporal no se pueden editar a mano', async () => {
      await abrirConVacante(VACANTE);

      expect(comp.pagoTransporteForm.get('cargo')!.disabled).toBeTrue();
      expect(comp.pagoTransporteForm.get('temporal')!.disabled).toBeTrue();
    });

    it('la sucursal se llena a mano: queda editable', async () => {
      await abrirConVacante(VACANTE);

      expect(comp.pagoTransporteForm.get('sucursal')!.enabled).toBeTrue();
    });

    // ── Fecha de ingreso: propuesta por la vacante, editable, sin tocarla ──
    it('la fecha de ingreso se propone desde la vacante', async () => {
      await abrirConVacante(VACANTE);

      expect(comp.pagoTransporteForm.get('fechaIngreso')!.value).toBe('2026-09-15');
      expect(comp.fechaIngresoEditada()).toBeFalse();
    });

    it('lo ya guardado en el contrato gana sobre la propuesta de la vacante', async () => {
      await abrirConVacante(VACANTE, { fecha_ingreso: '2026-09-20' });

      expect(comp.pagoTransporteForm.get('fechaIngreso')!.value).toBe('2026-09-20');
      // Y se ve la traza de que difieren.
      expect(comp.fechaIngresoEditada()).toBeTrue();
      expect(comp.fechaIngresoVacante).toBe('2026-09-15');
    });

    it('editarla NO manda nada de la vacante en el payload', fakeAsync(() => {
      abrir(candidato());
      comp.pagoTransporteForm.patchValue({
        Ccostos: 'CC-1', porcentajeARL: 0.522, cesantias: 'PORVENIR', horasExtras: false,
        fechaIngreso: '2026-09-20', fechaContrato: '2026-09-20',
      });

      comp.cargarPagoTransporte({ silencioso: true });
      tick();

      const payload = procesos.updateProcesoByDocumento.calls.mostRecent().args[0] as any;
      // La fecha editada va al CONTRATO...
      expect(payload.contrato_detalle.fecha_ingreso).toBe('2026-09-20');
      // ...y no se toca la publicación ni ninguna clave de la vacante.
      expect('publicacion' in payload).toBeFalse();
      expect('vacante_fecha_ingreso' in payload).toBeFalse();
      expect('fechadeIngreso' in payload.contrato_detalle).toBeFalse();
    }));

    it('horas extras es un booleano y NO es una respuesta válida cuenta como llena', () => {
      fixture.detectChanges();
      const ctrl = comp.pagoTransporteForm.get('horasExtras')!;

      ctrl.setValue(false);
      expect(ctrl.valid).toBeTrue();
      expect(comp.campoCompleto('horasExtras')).toBeTrue();
    });
  });

  // ─────────────────────────────────────────────────────────────
  describe('indicador verde de completitud', () => {

    beforeEach(() => fixture.detectChanges());

    it('un campo vacío no está completo', () => {
      comp.pagoTransporteForm.get('cesantias')!.setValue(null);
      expect(comp.campoCompleto('cesantias')).toBeFalse();
    });

    it('un select con opción válida está completo', () => {
      comp.pagoTransporteForm.get('cesantias')!.setValue('PORVENIR');
      expect(comp.campoCompleto('cesantias')).toBeTrue();
    });

    it('un booleano en NO está completo', () => {
      comp.pagoTransporteForm.get('horasExtras')!.setValue(false);
      expect(comp.campoCompleto('horasExtras')).toBeTrue();
    });

    it('un campo inválido no se pone verde', () => {
      // El número de cuenta, que era el ejemplo, se fue a la Remisión: un obligatorio
      // vaciado a mano sirve igual.
      const ctrl = comp.pagoTransporteForm.get('subCentroCostos')!;
      ctrl.setValue('');
      ctrl.markAsTouched();

      expect(comp.estadoCampo('subCentroCostos')).toBe('error');
      expect(comp.campoCompleto('subCentroCostos')).toBeFalse();
    });

    it('un readonly con dato se pone verde', () => {
      // `salario` va deshabilitado: Angular lo reporta inválido y aun así el dato
      // está resuelto y tiene que verse completo.
      comp.pagoTransporteForm.get('salario')!.setValue(1750905);
      expect(comp.campoCompleto('salario')).toBeTrue();
    });

    it('un condicional que no aplica no cuenta como pendiente ni se pinta', () => {
      // Sin ruta, su valor no existe.
      comp.pagoTransporteForm.get('usaRuta')!.setValue(false);
      comp.pagoTransporteForm.get('valorTransporte')!.setValue(5000);

      expect(comp.estadoCampo('valorTransporte')).toBe('normal');
    });

    it('el mismo condicional sí cuenta cuando aplica', () => {
      comp.pagoTransporteForm.get('usaRuta')!.setValue(true);
      comp.pagoTransporteForm.get('valorTransporte')!.setValue(5000);

      expect(comp.campoCompleto('valorTransporte')).toBeTrue();
    });

    it('no se necesita guardar para ponerse verde', () => {
      comp.pagoTransporteForm.get('grupo')!.setValue('GRUPO 1');

      expect(comp.campoCompleto('grupo')).toBeTrue();
      expect(procesos.updateProcesoByDocumento).not.toHaveBeenCalled();
    });

    it('los datos que llegan guardados aparecen verdes al recargar', () => {
      abrir(candidato({ cesantias: 'PORVENIR', grupo: 'GRUPO 1', horas_extras: false }));

      expect(comp.campoCompleto('cesantias')).toBeTrue();
      expect(comp.campoCompleto('grupo')).toBeTrue();
      expect(comp.campoCompleto('horasExtras')).toBeTrue();
    });
  });
});
