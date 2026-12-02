/**
 * Búsqueda de candidato y cola de turnos — pruebas de componente.
 *
 * Es la puerta de entrada de toda la pantalla: acá se digita la cédula. O sea
 * que es donde más basura entra. Se prueba el camino normal y, sobre todo, el
 * uso torpe: cédulas con puntos, con espacios, vacías, letras, doble clic en
 * buscar, y el refresco automático de la cola.
 */
import { ComponentFixture, TestBed, fakeAsync, tick, discardPeriodicTasks } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { of, throwError } from 'rxjs';
import Swal from 'sweetalert2';

import { SearchForCandidateComponent } from './search-for-candidate.component';
import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import { VetadosService } from '../../service/vetados/vetados.service';
import { UtilityServiceService } from '@/app/shared/services/utilityService/utility-service.service';
import { DocumentosParametrizadosService } from '../../service/documentos-parametrizados/documentos-parametrizados.service';

const CANDIDATO = { numero_documento: '1082490391', tipo_doc: 'CC', primer_nombre: 'LEIVIS' };

describe('SearchForCandidateComponent', () => {
  let fixture: ComponentFixture<SearchForCandidateComponent>;
  let comp: SearchForCandidateComponent;
  let registro: jasmine.SpyObj<RegistroProcesoContratacion>;
  let docsParam: jasmine.SpyObj<DocumentosParametrizadosService>;

  beforeEach(async () => {
    // Estado de la firma del contrato (ms-templates): por defecto, ninguna solicitud.
    docsParam = jasmine.createSpyObj('DocumentosParametrizadosService', ['estadoFirma']);
    docsParam.estadoFirma.and.returnValue(of({ ultima: null } as any));

    registro = jasmine.createSpyObj('RegistroProcesoContratacion', [
      'getCandidatoPorDocumento', 'getCandidatosRecientes',
      'asegurarEstadoRobot', 'encolarCandidato',
    ]);
    registro.getCandidatoPorDocumento.and.returnValue(of(CANDIDATO as any));
    registro.getCandidatosRecientes.and.returnValue(of([] as any));
    registro.asegurarEstadoRobot.and.returnValue(of({} as any));
    registro.encolarCandidato.and.returnValue(of({} as any));

    await TestBed.configureTestingModule({
      imports: [SearchForCandidateComponent, NoopAnimationsModule],
      providers: [
        { provide: RegistroProcesoContratacion, useValue: registro },
        {
          provide: VetadosService,
          useValue: {
            consultar: () => of(null),
            list: () => of([]),
            // La búsqueda ahora consulta vetados en CADA búsqueda (antes esa
            // consulta vivía en un método muerto que nadie invocaba).
            listarReportesVetadosPorCedula: () => of([]),
            enviarReporte: () => of({}),
          },
        },
        {
          provide: UtilityServiceService,
          useValue: { getUser: () => Promise.resolve({ sede: { nombre: 'FACA_PRIMERA' } }) },
        },
        { provide: MatDialog, useValue: { open: () => ({ afterClosed: () => of(undefined) }) } },
        { provide: DocumentosParametrizadosService, useValue: docsParam },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SearchForCandidateComponent);
    comp = fixture.componentInstance;
  });

  // ───────────────────────────────────────────────────────────
  describe('cédulas que digita la gente', () => {

    it('con espacios alrededor la recorta antes de buscar', () => {
      comp.cedula = '   1082490391   ';
      comp.buscarCandidato();
      // El tercer argumento es el tipo de documento del selector: con cédulas
      // duplicadas (CC vs C.C/CE) desambigua qué titular pide al backend.
      expect(registro.getCandidatoPorDocumento).toHaveBeenCalledWith('1082490391', true, 'CC');
    });

    it('vacía NO dispara ninguna consulta', () => {
      comp.cedula = '';
      comp.buscarCandidato();
      expect(registro.getCandidatoPorDocumento).not.toHaveBeenCalled();
    });

    it('solo espacios NO dispara ninguna consulta', () => {
      comp.cedula = '     ';
      comp.buscarCandidato();
      expect(registro.getCandidatoPorDocumento).not.toHaveBeenCalled();
    });

    it('si el candidato no existe, avisa y emite null', () => {
      registro.getCandidatoPorDocumento.and.returnValue(of(null as any));
      const emitido: any[] = [];
      comp.candidatoSeleccionado.subscribe(v => emitido.push(v));

      comp.cedula = '9999999999';
      comp.buscarCandidato();

      expect(emitido).toEqual([null]);
    });

    it('un error del backend no tumba el componente', () => {
      registro.getCandidatoPorDocumento.and.returnValue(
        throwError(() => ({ status: 500 })));
      comp.cedula = '1082490391';
      expect(() => comp.buscarCandidato()).not.toThrow();
    });

    it('asegura la fila del robot en CADA búsqueda', () => {
      // Es lo que evita que el candidato quede sin antecedentes pedidos.
      comp.cedula = '1082490391';
      comp.buscarCandidato();
      expect(registro.asegurarEstadoRobot).toHaveBeenCalledWith(
        jasmine.objectContaining({ numero_documento: '1082490391' }));
    });

    it('si asegurarEstadoRobot falla, la búsqueda sigue', () => {
      registro.asegurarEstadoRobot.and.returnValue(throwError(() => ({ status: 500 })));
      comp.cedula = '1082490391';
      comp.buscarCandidato();
      expect(registro.getCandidatoPorDocumento)
        .withContext('el robot es accesorio: la consulta no depende de él')
        .toHaveBeenCalled();
    });

    it('buscar dos veces seguidas (doble clic) no rompe nada', () => {
      comp.cedula = '1082490391';
      comp.buscarCandidato();
      comp.buscarCandidato();
      expect(registro.getCandidatoPorDocumento).toHaveBeenCalledTimes(2);
    });
  });

  // ───────────────────────────────────────────────────────────
  describe('cola de turnos', () => {

    it('encola cuando el toggle está encendido', () => {
      comp.encolarEnTabla = true;
      comp.cedula = '1082490391';
      comp.buscarCandidato();
      expect(registro.encolarCandidato).toHaveBeenCalled();
    });

    it('NO encola cuando el toggle está apagado', () => {
      comp.encolarEnTabla = false;
      comp.cedula = '1082490391';
      comp.buscarCandidato();
      expect(registro.encolarCandidato).not.toHaveBeenCalled();
    });

    it('el refresco automático es de 15 segundos, no de 3', () => {
      // A 3 s eran ~1.200 requests/hora por cada TesoroApp abierto contra un
      // endpoint que consulta candidatos, entrevistas y estados de robots.
      expect((comp as any).RECIENTES_REFRESH_MS).toBe(15000);
    });

    it('el refresco no arranca si la ventana está oculta', fakeAsync(() => {
      spyOnProperty(document, 'hidden', 'get').and.returnValue(true);
      fixture.detectChanges();
      tick(16000);
      expect(registro.getCandidatosRecientes)
        .withContext('con la app minimizada nadie mira la cola')
        .not.toHaveBeenCalled();
      discardPeriodicTasks();
    }));

    it('un error al refrescar no deja el spinner girando para siempre', fakeAsync(() => {
      registro.getCandidatosRecientes.and.returnValue(throwError(() => ({ status: 0 })));
      fixture.detectChanges();
      tick(100);
      expect(comp.recientesLoading).toBeFalse();
      discardPeriodicTasks();
    }));

    it('quita repetidos de la cola', () => {
      const dupes = [
        { numero_documento: '1', apellidos_nombres: 'A' },
        { numero_documento: '1', apellidos_nombres: 'A' },
        { numero_documento: '2', apellidos_nombres: 'B' },
      ];
      const limpio = (comp as any).dedupeRecientes(dupes);
      expect(limpio.length).toBe(2);
    });

    it('una cola vacía no revienta', () => {
      expect(() => (comp as any).dedupeRecientes([])).not.toThrow();
    });

    it('una cola nula no revienta', () => {
      expect(() => (comp as any).dedupeRecientes(null)).not.toThrow();
    });
  });

  // ───────────────────────────────────────────────────────────
  describe('carnet masivo desde la cola', () => {

    it('manda las cédulas que hay en la cola', () => {
      comp.recientes = [
        { numero_documento: '1' } as any,
        { numero_documento: '2' } as any,
      ];
      const emitido: string[][] = [];
      comp.carnetMasivo.subscribe(v => emitido.push(v));

      comp.pedirCarnetMasivo();

      expect(emitido[0]).toEqual(['1', '2']);
    });

    it('con la cola vacía manda una lista vacía, no revienta', () => {
      comp.recientes = [];
      const emitido: string[][] = [];
      comp.carnetMasivo.subscribe(v => emitido.push(v));

      expect(() => comp.pedirCarnetMasivo()).not.toThrow();
      expect(emitido[0]).toEqual([]);
    });

    it('descarta las filas sin cédula', () => {
      comp.recientes = [
        { numero_documento: '1' } as any,
        { numero_documento: '' } as any,
        { numero_documento: null } as any,
      ];
      const emitido: string[][] = [];
      comp.carnetMasivo.subscribe(v => emitido.push(v));

      comp.pedirCarnetMasivo();

      expect(emitido[0]).toEqual(['1']);
    });
  });
  // ───────────────────────────────────────────────────────────
  describe('contrato activo al consultar (novedad 2026-11-10)', () => {
    /** Deja correr la cadena de avisos (promesas encadenadas). */
    const drenar = async () => { for (let i = 0; i < 6; i++) await new Promise<void>((ok) => setTimeout(ok)); };
    const conContrato = (proceso: any) => ({
      ...CANDIDATO,
      entrevistas: [{ id: 1, proceso }],
    });
    const contratado = {
      id: 320500, contratado: true, created_at: '2026-11-03T13:00:00Z',
      contrato: {
        codigo_contrato: '1000123', fecha_ingreso: '2026-11-04', empresa_usuaria: 'FLORES DE LA SABANA',
        ccentro_de_costos: 'SAN MATEO', temporal: 'TA', contrato_activo: true,
      },
    };
    let fire: jasmine.Spy;
    const titulos = () => fire.calls.all().map((c) => (typeof c.args[0] === 'string' ? c.args[0] : c.args[0]?.title));

    beforeEach(() => {
      fire = spyOn(Swal, 'fire').and.callFake((() => Promise.resolve({ isConfirmed: true })) as any);
    });

    it('avisa con empresa, finca, fecha de ingreso, código, temporal y firma', async () => {
      docsParam.estadoFirma.and.returnValue(of({
        ultima: { estado: 'FIRMADA', firmada_en: '2026-11-04T15:00:00Z' },
      } as any));
      registro.getCandidatoPorDocumento.and.returnValue(of(conContrato(contratado) as any));
      comp.cedula = '1082490391';
      comp.buscarCandidato();
      await drenar();

      const aviso = fire.calls.all().map((c) => c.args[0]).find((a: any) => a?.title === 'Tiene un contrato activo');
      expect(aviso).toBeTruthy();
      expect(aviso.html).toContain('SAN MATEO');
      expect(aviso.html).toContain('04/11/2026');
      expect(aviso.html).toContain('1000123');
      expect(aviso.html).toContain('TU ALIANZA');
      expect(aviso.html).toContain('FLORES DE LA SABANA');
      expect(aviso.html).toContain('Firmados');
      expect(docsParam.estadoFirma).toHaveBeenCalledWith('1082490391');
    });

    it('sin contrato activo (solo el código reservado) no avisa nada', async () => {
      registro.getCandidatoPorDocumento.and.returnValue(of(conContrato({
        id: 320600, contrato: { codigo_contrato: '1000200', contrato_activo: true },
      }) as any));
      comp.cedula = '1082490391';
      comp.buscarCandidato();
      await drenar();
      expect(titulos()).not.toContain('Tiene un contrato activo');
      expect(docsParam.estadoFirma).not.toHaveBeenCalled();
    });

    it('si no se puede consultar la firma, lo dice y avisa igual', async () => {
      docsParam.estadoFirma.and.returnValue(throwError(() => ({ status: 503 })));
      registro.getCandidatoPorDocumento.and.returnValue(of(conContrato(contratado) as any));
      comp.cedula = '1082490391';
      comp.buscarCandidato();
      await drenar();
      const aviso = fire.calls.all().map((c) => c.args[0]).find((a: any) => a?.title === 'Tiene un contrato activo');
      expect(aviso.html).toContain('No se pudo consultar');
    });

    it('un contrato de la época Django cuenta como firmado sin preguntar', async () => {
      registro.getCandidatoPorDocumento.and.returnValue(of(conContrato({
        id: 50000, contrato: { fecha_ingreso: '2025-03-01', ccentro_de_costos: 'TIKIYA', temporal: 'AL' },
      }) as any));
      comp.cedula = '1082490391';
      comp.buscarCandidato();
      await drenar();
      expect(docsParam.estadoFirma).not.toHaveBeenCalled();
      const aviso = fire.calls.all().map((c) => c.args[0]).find((a: any) => a?.title === 'Tiene un contrato activo');
      expect(aviso.html).toContain('APOYO LABORAL');
      expect(aviso.html).toContain('01/03/2025');
    });

    it('vetados y contrato activo salen uno DETRÁS de otro, no encima', async () => {
      const vetados = TestBed.inject(VetadosService) as any;
      spyOn(vetados, 'listarReportesVetadosPorCedula').and.returnValue(of([{ id: 1 }]));
      let cerrarVetados!: () => void;
      fire.and.callFake(((opts: any) => opts?.title === 'Persona con reporte'
        ? new Promise((ok) => { cerrarVetados = () => ok({ isConfirmed: true }); })
        : Promise.resolve({ isConfirmed: true })) as any);
      registro.getCandidatoPorDocumento.and.returnValue(of(conContrato(contratado) as any));

      comp.cedula = '1082490391';
      comp.buscarCandidato();
      await drenar();
      expect(titulos()).toEqual(['Persona con reporte']);

      cerrarVetados();
      await drenar();
      expect(titulos()).toEqual(['Persona con reporte', 'Tiene un contrato activo']);
    });

    it('el aviso de una búsqueda vieja no sale si ya se buscó a otra persona', async () => {
      const vetados = TestBed.inject(VetadosService) as any;
      spyOn(vetados, 'listarReportesVetadosPorCedula').and.returnValue(of([{ id: 1 }]));
      let cerrarVetados!: () => void;
      fire.and.callFake(((opts: any) => opts?.title === 'Persona con reporte' && !cerrarVetados
        ? new Promise((ok) => { cerrarVetados = () => ok({ isConfirmed: true }); })
        : Promise.resolve({ isConfirmed: true })) as any);
      registro.getCandidatoPorDocumento.and.returnValue(of(conContrato(contratado) as any));
      comp.cedula = '1082490391';
      comp.buscarCandidato();
      await drenar();

      // Otra persona, sin contrato, mientras el aviso de vetados sigue abierto.
      registro.getCandidatoPorDocumento.and.returnValue(of({ ...CANDIDATO, numero_documento: '222' } as any));
      comp.cedula = '222';
      comp.buscarCandidato();
      cerrarVetados();
      await drenar();
      expect(titulos()).not.toContain('Tiene un contrato activo');
    });
  });
});
