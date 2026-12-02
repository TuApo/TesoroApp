/**
 * Pestaña "Remisión" — pruebas de componente.
 *
 * Asigna la vacante y arma la remisión para entrevista o prueba técnica. Lo que
 * más importa acá es que la TEMPORAL se deduzca bien (decide el logo y el
 * código del formato) y que las fechas no salgan corridas o en formato raro,
 * porque ese papel se imprime y se le entrega a la persona.
 *
 * Incluye el uso torpe: vacantes a medio llenar, fechas basura, candidatos sin
 * contrato.
 */
import { Component, input, output } from '@angular/core';
import { registerLocaleData } from '@angular/common';
import localeEsCo from '@angular/common/locales/es-CO';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import Swal from 'sweetalert2';

import { HelpInformationComponent } from './help-information.component';
import { FormEntrevistaComponent } from '../form-entrevista/form-entrevista.component';
import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import { VacantesService } from '../../service/vacantes/vacantes.service';
import { CodigoCentroVacanteService } from '../../service/vacantes/codigo-centro-vacante.service';
import { GestionParametrizacionService } from '../../../users/services/gestion-parametrizacion/gestion-parametrizacion.service';
import { UtilityServiceService } from '@/app/shared/services/utilityService/utility-service.service';
import { PipelineNavService } from '../../service/pipeline-nav/pipeline-nav.service';
import { FarmsService } from '../../../farms/services/farms/farms.service';
import { ParametrizacionVacantesService } from '../../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { TarjetasService } from '../../service/tarjetas.service';

/**
 * La ficha de Selección que envuelve a la Remisión. Aquí solo se proyecta la Remisión:
 * la ficha real, pintada con un candidato, sale a leer la cédula y el expediente.
 */
@Component({ selector: 'app-form-entrevista', template: '<ng-content />' })
class FormEntrevistaFalsa {
  candidatoSeleccionado = input<any>(null);
  modificacionForzada = input(false);
  modificadoPor = input('');
  consultaSeq = input(0);
  documentoBuscado = input<string | null>(null);
  fotoUrl = input<string | null>(null);
  datosObra = input<any[]>([]);
  bloqueado = input(false);
  fotoSolicitada = output<void>();
  irAPaso = output<any>();
  guardado = output<void>();
  entrevistaEnviada = output<any>();
}

// La pestaña se pinta en es-CO (fechas y pesos); la app lo registra en main.ts.
registerLocaleData(localeEsCo, 'es-CO');

describe('HelpInformationComponent', () => {
  let fixture: ComponentFixture<HelpInformationComponent>;
  let comp: HelpInformationComponent;
  let dialog: jasmine.SpyObj<MatDialog>;
  let updateProcesoByDocumento: jasmine.Spy;

  beforeEach(async () => {
    updateProcesoByDocumento = jasmine.createSpy('updateProcesoByDocumento').and.returnValue(of({ proceso: {} }));
    dialog = jasmine.createSpyObj('MatDialog', ['open']);
    dialog.open.and.returnValue({ afterClosed: () => of(true) } as any);

    await TestBed.configureTestingModule({
      imports: [HelpInformationComponent, NoopAnimationsModule],
      providers: [
        // El rail de dos capas lo provee `RecruitmentPipelineComponent`; probando
        // el hijo suelto hay que darlo a mano.
        PipelineNavService,
        // El hijo `form-entrevista` lee la ruta para preasignar la oficina.
        provideRouter([]),
        {
          provide: RegistroProcesoContratacion,
          useValue: {
            updateProcesoByDocumento,
            getCandidatoPorDocumento: () => of(null),
            getDetalleCargoConteo: () => of([]),
          },
        },
        { provide: VacantesService, useValue: { obtenerVacantes: () => of([]), listar: () => of([]), listarVacantes: () => of([]) } },
        {
          provide: GestionParametrizacionService,
          useValue: { listMetaValoresByTablaCodigo: () => of([]), listDatosByTablaCodigo: () => of([]) },
        },
        {
          provide: UtilityServiceService,
          useValue: {
            getUser: () => Promise.resolve({}),
            // Elegir vacante deduce el tipo con esto; mismo criterio que el real.
            normalizeText: (v: any) => String(v ?? '').normalize('NFD')
              .replace(/\p{Diacritic}/gu, '').replace(/\s+/g, ' ').trim().toUpperCase(),
          },
        },
        { provide: MatDialog, useValue: dialog },
        // Preguntas al usuario: el centro de la finca y su único seguro funerario.
        { provide: FarmsService, useValue: { resolverPorVacante: () => of({ opciones: [{ id: 100 }] }) } },
        {
          provide: ParametrizacionVacantesService,
          useValue: {
            segurosDeCentro: () => of([{ seguro_funerario_id: 1, nombre: 'Ordinario', valor: 4750, periodicidad: 'QUINCENAL', asignada: true }]),
          },
        },
        { provide: TarjetasService, useValue: { resolverAsignacion: () => of(null) } },
        // Abreviatura = código de costo del centro; aquí, por finca.
        {
          provide: CodigoCentroVacanteService,
          useValue: { resolver: () => of((v: any) => (v?.finca === 'EL CLAVEL' ? 'CLVPOM' : null)) },
        },
      ],
    })
      .overrideComponent(HelpInformationComponent, {
        remove: { imports: [FormEntrevistaComponent] },
        add: { imports: [FormEntrevistaFalsa] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(HelpInformationComponent);
    comp = fixture.componentInstance;
    (comp as any).dialog = dialog;

    // El aviso "temporal por descarte" de generarRemision es un toast real;
    // sin el spy dejaba DOM y timers de SweetAlert vivos entre tests.
    spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: false } as any);
  });

  const temporalDe = (v: any) => (comp as any).temporalDeVacante(v).temporal;
  const temporalRaw = (v: any) => (comp as any).temporalDeVacante(v);
  const aFecha = (v: any) => (comp as any).aDDMMAAAA(v);

  // ───────────────────────────────────────────────────────────
  describe('deducir la temporal (decide logo y código del formato)', () => {

    it('reconoce TU ALIANZA', () => {
      expect(temporalDe({ temporal: 'TU ALIANZA SAS' })).toBe('alianza');
    });

    it('reconoce APOYO LABORAL', () => {
      expect(temporalDe({ temporal: 'APOYO LABORAL SAS' })).toBe('apoyo');
    });

    it('no le importan las minúsculas', () => {
      expect(temporalDe({ temporal: 'tu alianza sas' })).toBe('alianza');
    });

    it('aguanta espacios de más', () => {
      expect(temporalDe({ temporal: '  TU ALIANZA  ' })).toBe('alianza');
    });

    it('si la vacante no trae temporal, mira la empresa usuaria', () => {
      expect(temporalDe({ temporal: null, empresa_usuaria_solicita: 'TU ALIANZA' })).toBe('alianza');
    });

    it('sin nada de información cae en Apoyo, marcado como "por descarte"', () => {
      // Es el comportamiento histórico; el flag avisa al operador que el
      // membrete no salió de la vacante sino de un default.
      expect(temporalRaw({})).toEqual({ temporal: 'apoyo', porDefecto: true });
    });

    it('una vacante null no revienta', () => {
      expect(() => temporalDe(null)).not.toThrow();
    });

    it('una temporal con nombre inventado cae en Apoyo por descarte', () => {
      expect(temporalRaw({ temporal: 'EMPRESA X' })).toEqual({ temporal: 'apoyo', porDefecto: true });
    });

    it('deducir de la temporal o de la empresa usuaria NO es "por descarte"', () => {
      expect(temporalRaw({ temporal: 'APOYO LABORAL SAS' }).porDefecto).toBeFalse();
      expect(temporalRaw({ empresa_usuaria_solicita: 'APOYO LABORAL TS' }).porDefecto).toBeFalse();
      expect(temporalRaw({ empresa_usuaria_solicita: 'TU ALIANZA' }).porDefecto).toBeFalse();
    });
  });

  // ───────────────────────────────────────────────────────────
  describe('fechas del formato impreso', () => {

    it('convierte ISO a dd/mm/aaaa', () => {
      expect(aFecha('2026-08-04')).toBe('04/08/2026');
    });

    it('convierte ISO con hora a dd/mm/aaaa', () => {
      expect(aFecha('2026-08-04T13:45:00')).toBe('04/08/2026');
    });

    it('una fecha vacía queda vacía, no "Invalid Date"', () => {
      expect(aFecha('')).toBe('');
      expect(aFecha(null)).toBe('');
      expect(aFecha(undefined)).toBe('');
    });

    it('texto basura NO produce "NaN/NaN/NaN"', () => {
      const r = aFecha('lo que sea');
      expect(r).not.toContain('NaN');
    });

    it('un número suelto no revienta', () => {
      expect(() => aFecha(12345)).not.toThrow();
    });

    it('la fecha de hoy sale en dd/mm/aaaa', () => {
      const hoy = (comp as any).hoyDDMMAAAA();
      expect(hoy).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    });
  });

  // ───────────────────────────────────────────────────────────
  describe('código de contrato para el recuadro de la remisión', () => {

    const codigoDe = (c: any) => (comp as any).codigoContratoDe(c);

    it('un candidato sin entrevistas devuelve cadena vacía', () => {
      expect(codigoDe({ entrevistas: [] })).toBe('');
    });

    it('un candidato null no revienta', () => {
      expect(() => codigoDe(null)).not.toThrow();
    });

    it('sin contrato devuelve cadena vacía, no "undefined"', () => {
      const r = codigoDe({ entrevistas: [{ proceso: {} }] });
      expect(r).toBe('');
      expect(r).not.toContain('undefined');
    });
  });

  // ───────────────────────────────────────────────────────────
  describe('remisión', () => {

    it('abre el diálogo con ancho fijo para que no se corte', () => {
      comp.generarRemision();
      expect(dialog.open).toHaveBeenCalled();
      const config = dialog.open.calls.mostRecent().args[1] as any;
      expect(config.width).withContext('sin ancho, Material lo limita a 80vw y corta el contenido')
        .toBeTruthy();
      expect(config.maxWidth).toBeTruthy();
    });

    it('sin candidato tampoco revienta', () => {
      expect(() => comp.generarRemision()).not.toThrow();
    });

    it('los datos del candidato viajan al diálogo', () => {
      fixture.componentRef.setInput('candidatoSeleccionado', {
        numero_documento: '1082490391',
        primer_nombre: 'LEIVIS', primer_apellido: 'BAZA',
        entrevistas: [{ proceso: {} }],
      });

      comp.generarRemision();

      const data = (dialog.open.calls.mostRecent().args[1] as any).data;
      expect(data.cedula).toBe('1082490391');
      expect(data.nombreCandidato).toContain('LEIVIS');
    });

    it('avisa cuando la temporal salió por descarte, sin bloquear el diálogo', () => {
      comp.generarRemision(); // sin vacante → porDefecto=true

      expect(dialog.open).toHaveBeenCalled();
      expect(Swal.fire).toHaveBeenCalled();
      const arg = (Swal.fire as jasmine.Spy).calls.mostRecent().args[0] as any;
      expect(arg.title).toContain('Temporal no definida');
    });

    it('los campos que se llenan a mano van VACÍOS a propósito', () => {
      fixture.componentRef.setInput('candidatoSeleccionado', {
        numero_documento: '1', entrevistas: [{ proceso: {} }],
      });

      comp.generarRemision();

      const data = (dialog.open.calls.mostRecent().args[1] as any).data;
      expect(data.area).toBe('');
      expect(data.preguntarPor).toBe('');
      expect(data.gestionHumana).toBe('');
    });
  });

  /**
   * El desplegable de la vacante: mismo criterio que el selector de la ficha.
   * Antes exigía que lo tecleado apareciera SEGUIDO dentro de un mismo campo,
   * así que tres palabras repartidas entre empresa, finca y cargo no
   * encontraban nada.
   */
  describe('búsqueda de vacantes en el desplegable', () => {
    const V = (id: number, empresa: string, finca: string, cargo: string, codigo: string | null = null) => ({
      id,
      empresa_usuaria_solicita: empresa,
      finca,
      cargo,
      codigo_elite: codigo,
      temporal: 'APOYO LABORAL SAS',
      oficinas_que_contratan: [{ nombre: 'SOACHA', numeroDeGenteRequerida: 5, ruta: false }],
      // Los cupos salen de `personas_solicitadas`, NO de las oficinas: sin esto
      // `falt()` da 0 y el desplegable esconde la vacante por estar llena.
      personas_solicitadas: 5,
      conteo_estados: { contratado: 1 },
      activo: true,
    }) as any;

    beforeEach(() => {
      comp.vacantes.set([
        V(1, 'JARDINES DE LOS ANDES', 'LA ROSA', 'COSECHA', 'JA-11'),
        V(2, 'JARDINES DE LOS ANDES', 'EL CLAVEL', 'POSCOSECHA', 'JA-12'),
        V(3, 'FLORES DE LOS ANDES', 'LA ROSA', 'SUPERVISOR', 'FA-01'),
      ]);
    });

    /** Los cargos que quedan visibles, aplanando el árbol empresa → vacantes. */
    function cargos(): string[] {
      return comp.vacantesAgrupadas()
        .flatMap((e: any) => e.vacantes)
        .map((v: any) => v.cargo);
    }

    it('sin consulta salen todas', () => {
      comp.searchVacanteCtrl.setValue('');
      expect(cargos().sort()).toEqual(['COSECHA', 'POSCOSECHA', 'SUPERVISOR']);
    });

    it('varias palabras en campos distintos encuentran la vacante', () => {
      comp.searchVacanteCtrl.setValue('jardines rosa cosecha');
      expect(cargos()).toEqual(['COSECHA']);
    });

    it('el orden de las palabras da igual', () => {
      comp.searchVacanteCtrl.setValue('cosecha rosa jardines');
      expect(cargos()).toEqual(['COSECHA']);
    });

    it('si falta una palabra no sale', () => {
      comp.searchVacanteCtrl.setValue('jardines rosa supervisor');
      expect(cargos()).toEqual([]);
    });

    it('busca sin tildes y por código', () => {
      comp.searchVacanteCtrl.setValue('FA-01');
      expect(cargos()).toEqual(['SUPERVISOR']);
    });

    it('busca por la abreviatura (código del centro) y la muestra', () => {
      comp.searchVacanteCtrl.setValue('clvpom');
      expect(cargos()).toEqual(['POSCOSECHA']);
      expect(comp.abreviatura({ finca: 'EL CLAVEL' })).toBe('CLVPOM');
      expect(comp.abreviatura({ finca: 'LA ROSA' })).toBeNull();
    });

    it('con búsqueda, la vacante ya elegida que no coincide no se cuela en la lista', () => {
      comp.selectedVacanteId.set(3);
      comp.searchVacanteCtrl.setValue('jardines rosa');
      expect(cargos()).toEqual(['COSECHA']);
      // Sigue seleccionada (opción oculta) para que el campo no se vacíe.
      expect(comp.seleccionFueraDeLista()).toBe(3);
      comp.searchVacanteCtrl.setValue('');
      expect(comp.seleccionFueraDeLista()).toBeNull();
    });

    it('no ofrece las inactivas ni las completas', () => {
      comp.vacantes.set([
        V(1, 'JARDINES', 'LA ROSA', 'COSECHA'),
        { ...V(2, 'JARDINES', 'LA ROSA', 'INACTIVA'), activo: false },
        { ...V(3, 'JARDINES', 'LA ROSA', 'COMPLETA'), conteo_estados: { contratado: 5 } },
      ]);
      comp.searchVacanteCtrl.setValue('');
      expect(cargos()).toEqual(['COSECHA']);
    });

    it('ofrece las que no tienen oficina declarada', () => {
      comp.vacantes.set([{ ...V(1, 'JARDINES', 'LA ROSA', 'SIN OFICINA'), oficinas_que_contratan: [] }]);
      comp.searchVacanteCtrl.setValue('');
      expect(cargos()).toEqual(['SIN OFICINA']);
      expect(comp.oficinasResumen([])).toBe('Sin oficina');
    });

    it('se busca por la fecha de creación y se muestra', () => {
      comp.vacantes.set([
        { ...V(1, 'JARDINES', 'LA ROSA', 'COSECHA'), fecha_publicado: '2026-09-12' },
        { ...V(2, 'JARDINES', 'LA ROSA', 'POSCOSECHA'), fecha_publicado: '2026-08-01' },
      ]);
      comp.searchVacanteCtrl.setValue('2026-09-12');
      expect(cargos()).toEqual(['COSECHA']);
      expect(comp.fechaCreacion({ fecha_publicado: '2026-09-12' })).toContain('Creada 2026-09-12');
    });
  });


  // ───────────────────────────────────────────────────────────
  describe('dirección de la empresa en la remisión', () => {
    // Las 45 vacantes activas traen `direccion` (la de la empresa/finca), pero
    // el campo se llenaba con `ubicacionPruebaTecnica`, que casi siempre viene
    // vacía o dice solo "SUBA". El formato impreso ya usaba `direccion`.
    const V = (id: number, o: Partial<{ empresa: string; finca: string; direccion: string | null; ubicacion: string | null }> = {}) => ({
      id,
      cargo: 'COSECHA',
      empresa_usuaria_solicita: o.empresa ?? 'FLORES DE LOS ANDES',
      finca: o.finca ?? 'LA ROSA',
      direccion: o.direccion === undefined ? 'Km 4 via Suba-Cota' : o.direccion,
      ubicacionPruebaTecnica: o.ubicacion ?? null,
      prueba_ocontratacion: 'Prueba',
      activo: true,
    }) as any;

    const direccion = () => comp.vacantesForm.get('direccionEmpresa')!.value;

    it('al elegir la vacante se llena con la dirección de la empresa, no con el lugar de la prueba', () => {
      comp.vacantes.set([V(1, { ubicacion: 'SUBA' })]);
      comp.onVacanteIdChange(1);
      expect(direccion()).toBe('Km 4 via Suba-Cota');
    });

    it('si la vacante no trae dirección, usa el lugar de la prueba técnica', () => {
      comp.vacantes.set([V(1, { direccion: null, ubicacion: 'Sede MADRID - sala de pruebas' })]);
      comp.onVacanteIdChange(1);
      expect(direccion()).toBe('Sede MADRID - sala de pruebas');
    });

    it('cambiar de vacante reemplaza la dirección que venía de la anterior', () => {
      comp.vacantes.set([
        V(1, { direccion: 'Km 4 via Suba-Cota' }),
        V(2, { empresa: 'FLORES IPANEMA S.A.S', finca: 'GUENSUCA', direccion: 'Km 2 Via El Rosal-Subachoque' }),
      ]);
      comp.onVacanteIdChange(1);
      comp.onVacanteIdChange(2);
      expect(direccion()).toBe('Km 2 Via El Rosal-Subachoque');
    });

    it('lo escrito a mano NO se pisa al cambiar de vacante', () => {
      comp.vacantes.set([
        V(1),
        V(2, { empresa: 'FLORES IPANEMA S.A.S', finca: 'GUENSUCA', direccion: 'Km 2 Via El Rosal-Subachoque' }),
      ]);
      comp.onVacanteIdChange(1);
      comp.vacantesForm.get('direccionEmpresa')!.setValue('Portería 2, bloque B');
      comp.onVacanteIdChange(2);
      expect(direccion()).toBe('Portería 2, bloque B');
    });

    it('sugiere la de la vacante, el lugar de prueba y las de la misma empresa o finca, sin repetir', () => {
      const elegida = V(1, { direccion: 'Km 4 via Suba-Cota', ubicacion: 'SUBA' });
      comp.vacantes.set([
        elegida,
        V(2, { finca: 'LA ROSA', direccion: 'km 4  VÍA suba-cota' }),            // misma, otra escritura
        V(3, { empresa: 'FLORES DE LOS ANDES', finca: 'MONTEVERDE', direccion: 'Km a via Funza La punta' }),
        V(4, { empresa: 'OTRA EMPRESA', finca: 'OTRA', direccion: 'Calle 13' }),  // ajena: no sale
        V(5, { empresa: 'FLORES DE LOS ANDES S.', finca: 'LA ROSA', direccion: 'Vereda Chorrillo' }),
      ]);
      comp.vacanteSeleccionada.set(elegida);

      const dirs = comp.direccionesEmpresa().map((d: any) => d.direccion);
      expect(dirs).toEqual(['Km 4 via Suba-Cota', 'SUBA', 'Vereda Chorrillo', 'Km a via Funza La punta']);
    });

    it('lo tecleado filtra las sugerencias', () => {
      const elegida = V(1, { ubicacion: 'SUBA' });
      comp.vacantes.set([elegida, V(3, { finca: 'MONTEVERDE', direccion: 'Km a via Funza La punta' })]);
      comp.vacanteSeleccionada.set(elegida);

      comp.vacantesForm.get('direccionEmpresa')!.setValue('funza');
      expect(comp.direccionesParaMostrar().map((d: any) => d.direccion)).toEqual(['Km a via Funza La punta']);
    });
  });
  // ───────────────────────────────────────────────────────────
  // Forma de pago, cuenta y seguro funerario (pedido 29-oct, antes en Contratación).
  // Obligatorias: sin ellas la Remisión no se completa y Exámenes de ingreso sigue cerrado.
  describe('preguntas al usuario', () => {
    const VAC = {
      id: 7, cargo: 'COSECHA', empresa_usuaria_solicita: 'FLORES DE LOS ANDES', finca: 'LA ROSA',
      prueba_ocontratacion: 'Contratacion', fechadeIngreso: '2026-11-03', salario: '1750905',
      activo: true, oficinas_que_contratan: [],
    } as any;
    const CAND = {
      id: 1, numero_documento: '1082490391', tipo_doc: 'CC',
      entrevistas: [{ proceso: { id: 5, publicacion: 7, contrato: null } }],
    };
    const nav = () => TestBed.inject(PipelineNavService);

    function remitir() {
      fixture.componentRef.setInput('candidatoSeleccionado', CAND);
      comp.vacantes.set([VAC]);
      fixture.detectChanges();
      TestBed.tick();
    }

    it('sin responderlas la Remisión queda incompleta (cierra Exámenes de ingreso)', () => {
      remitir();
      const a = nav().avance('remision')!;
      expect(a.hechos).toBeLessThan(a.total);
    });

    it('respondidas, la Remisión se completa', async () => {
      remitir();
      await fixture.whenStable();
      comp.preguntas.form.patchValue({ formaPago: 'Daviplata', numeroPagos: '3001234567', seguroFunerario: false });
      const a = nav().avance('remision')!;
      expect(a.hechos).toBe(a.total);
    });

    it('viajan al contrato en el mismo guardado de la remisión', async () => {
      remitir();
      await fixture.whenStable();
      comp.preguntas.form.patchValue({ formaPago: 'Daviplata', numeroPagos: '3001234567', seguroFunerario: true });

      await comp.guardarVacantes({ silencioso: true });

      const body = updateProcesoByDocumento.calls.mostRecent().args[0];
      expect(body.publicacion).toBe(7);
      expect(body.contrato_detalle).toEqual(jasmine.objectContaining({
        forma_de_pago: 'Daviplata', numero_para_pagos: '3001234567',
        seguro_funerario: true, seguro_funerario_id: 1, seguro_funerario_valor: 4750,
      }));
    });

    it('sin nada respondido no manda contrato', async () => {
      remitir();
      await comp.guardarVacantes({ silencioso: true });

      expect('contrato_detalle' in updateProcesoByDocumento.calls.mostRecent().args[0]).toBeFalse();
    });

    it('al abrir a la persona se ve lo que ya tiene el contrato', () => {
      fixture.componentRef.setInput('candidatoSeleccionado', {
        ...CAND,
        entrevistas: [{ proceso: { id: 5, publicacion: 7, contrato: { forma_de_pago: 'Bancolombia', numero_para_pagos: '123', seguro_funerario: false } } }],
      });
      fixture.detectChanges();

      expect(comp.preguntas.form.get('formaPago')!.value).toBe('Bancolombia');
      expect(comp.preguntas.form.get('seguroFunerario')!.value).toBeFalse();
    });
  });

  // ───────────────────────────────────────────────────────────
  describe('cambiar la vacante de alguien ya contratado (CC 1050456854)', () => {
    const V = (id: number) => ({
      id, cargo: 'COSECHA', empresa_usuaria_solicita: id === 1 ? 'FLORES DEL RIO' : 'FLORES SAGARO S.A',
      finca: id === 1 ? 'FLORES DEL RIO' : 'SAGARO', direccion: 'Km 1', prueba_ocontratacion: 'Contratacion', activo: true,
    }) as any;
    const contratado = (si: boolean) => fixture.componentRef.setInput('candidatoSeleccionado', {
      id: 60535, numero_documento: '1050456854',
      entrevistas: [{ proceso: { id: 326039, contratado: si, contrato: { empresa_usuaria: 'FLORES DEL RIO', carnet_centro_costo: 'CENTRO DE COSTO FLORES DEL RIO' } } }],
    });

    beforeEach(() => {
      comp.vacantes.set([V(1), V(2)]);
      comp.onVacanteIdChange(1);
      (Swal.fire as jasmine.Spy).calls.reset();
    });

    it('si no está contratado cambia sin preguntar', async () => {
      contratado(false);
      expect(await comp.elegirVacante(2)).toBeTrue();
      expect(Swal.fire).not.toHaveBeenCalled();
      expect(comp.selectedVacanteId()).toBe(2);
    });

    it('contratado: pregunta y, si dice que no, deja la vacante y el selector como estaban', async () => {
      contratado(true);
      const selector = { value: 2 } as any;
      expect(await comp.elegirVacante(2, selector)).toBeFalse();
      expect(Swal.fire).toHaveBeenCalledTimes(1);
      const arg = (Swal.fire as jasmine.Spy).calls.mostRecent().args[0] as any;
      expect(arg.title).toBe('Esta persona ya está contratada');
      expect(arg.text).toContain('FLORES DEL RIO');
      expect(comp.selectedVacanteId()).toBe(1);
      expect(selector.value).toBe(1);
    });

    it('contratado: si confirma, cambia', async () => {
      contratado(true);
      (Swal.fire as jasmine.Spy).and.resolveTo({ isConfirmed: true } as any);
      expect(await comp.elegirVacante(2)).toBeTrue();
      expect(comp.selectedVacanteId()).toBe(2);
    });

    it('contratado: volver a elegir la misma vacante no pregunta', async () => {
      contratado(true);
      expect(await comp.elegirVacante(1)).toBeTrue();
      expect(Swal.fire).not.toHaveBeenCalled();
    });
  });
});

