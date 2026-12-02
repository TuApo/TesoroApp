/**
 * Pruebas de la vista de REGISTRO DE INCAPACIDAD.
 *
 * Cubren lo exigido por el enunciado:
 *  - autocompletado tras seleccionar al empleado (incluido el bug historico
 *    del fondo de pensiones: debe salir de `afp.afp`, NUNCA de `afp.afc`);
 *  - calculo de la edad desde `fecha_nacimiento` (en sus DOS formatos
 *    reales) y descarte de la basura conocida;
 *  - disparo de la validacion con debounce de 400 ms y cancelacion;
 *  - visibilidad condicional de los soportes (la dicta el backend);
 *  - bloqueo del boton "Guardar y validar".
 */

import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { FormControl } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { Subject, of } from 'rxjs';

import {
  RegistroIncapacidadComponent,
  cargoDeContratacion,
  documentoDeFormatoSaludTotal,
  normalizarDocumento,
} from './registro-incapacidad.component';
import Swal from 'sweetalert2';
import {
  CatalogosIncapacidad,
  DatosContratacionResponse,
  EmpleadoBusqueda,
  SoporteIncapacidad,
  TipoSoporte,
  ValidacionResponse,
} from '../../models/incapacidad-v2.model';

// ─────────────────────────────────────────────────────────────────────────
// Datos de apoyo
// ─────────────────────────────────────────────────────────────────────────

const CATALOGOS: CatalogosIncapacidad = {
  tiposIncapacidad: [
    { codigo: 'ENFERMEDAD_GENERAL', etiqueta: 'Enfermedad general' },
    { codigo: 'ACCIDENTE_TRABAJO', etiqueta: 'Accidente de trabajo' },
    { codigo: 'ENFERMEDAD_LABORAL', etiqueta: 'Enfermedad laboral' },
    { codigo: 'ACCIDENTE_TRANSITO', etiqueta: 'Accidente de transito' },
    { codigo: 'LICENCIA_MATERNIDAD', etiqueta: 'Licencia de maternidad' },
    { codigo: 'LICENCIA_PATERNIDAD', etiqueta: 'Licencia de paternidad' },
  ],
  estados: [{ codigo: 'RECIBIDA', etiqueta: 'Recibida' }],
  estadosDocumento: [
    { codigo: 'OK', etiqueta: 'Completa' },
    { codigo: 'INCOMPLETA', etiqueta: 'Incompleta' },
    { codigo: 'PRESCRITA', etiqueta: 'Prescrita', automatico: true },
    { codigo: 'NO_CUMPLE', etiqueta: 'No cumple', automatico: true },
  ],
  responsablesPago: [
    { codigo: 'EPS_Y_EMPLEADOR', etiqueta: 'EPS y empleador' },
    { codigo: 'NO_PAGAR', etiqueta: 'No pagar' },
  ],
  tiposSoporte: [{ codigo: 'INCAPACIDAD_MEDICA', etiqueta: 'Incapacidad' }],
};

const EMPLEADO: EmpleadoBusqueda = {
  cedula: '1001',
  nombreCompleto: 'JUAN CARLOS PEREZ GOMEZ',
  tipoDocumento: 'CC',
  empresa: 'APOYO LABORAL TS SAS',
  centroCosto: 'CC-100',
  temporal: 'AL',
  numeroContrato: 'K-9',
  fechaIngreso: '2020-03-01',
  // Llega con espacio final, como en produccion.
  eps: 'NUEVA EPS ',
  afp: 'PORVENIR',
  oficina: 'CHIA',
};

const DATOS_CONTRATACION: DatosContratacionResponse = {
  datos_basicos: {
    numerodeceduladepersona: '1001',
    tipodedocumento: 'CC',
    primer_apellido: 'PEREZ',
    segundo_apellido: 'GOMEZ',
    primer_nombre: 'JUAN',
    segundo_nombre: 'CARLOS',
    genero: 'MASCULINO',
    primercorreoelectronico: 'juan@correo.com',
    celular: '3001234567',
    whatsapp: '3001234567',
    fecha_nacimiento: '1990-05-12',
    oficina: 'CHIA',
    // Solo esta poblado en el 41% de los casos: la vista NO debe usarlo.
    edadTrabajador: 99,
  },
  contratacion: {
    codigo_contrato: 'K-9',
    fecha_contratacion: '2020-03-01',
    temporal: 'AL',
    cargo: 'OPERARIO',
    fechaIngreso: '2020-03-01',
    centro_de_costos: 'CC-100',
    nombre_eps_afiliada: 'NUEVA EPS ',
    nombre_afp: 'PORVENIR',
    empresaUsuaraYCCentrodeCosto: 'APOYO LABORAL TS SAS',
  },
  afp: {
    eps: 'NUEVA EPS ',
    // `afp` = pension obligatoria. `afc` = CESANTIAS (bug del form viejo).
    afp: 'PORVENIR',
    afc: 'PROTECCION CESANTIAS',
  },
};

function validacionBase(cambios: Partial<ValidacionResponse> = {}): ValidacionResponse {
  return {
    dias: 3,
    diasEmpresa: 2,
    diasEntidad: 1,
    entidadResponsable: 'EPS',
    responsablePago: 'EPS_Y_EMPLEADOR',
    esProrroga: false,
    prorrogaDeId: null,
    tieneTraslape: false,
    idsTraslapados: [],
    cumpleCotizacion: true,
    diasDesdeIngreso: 1800,
    estaPrescrita: false,
    diasHabilesTranscurridos: 2,
    diasAcumuladosDiagnostico: 3,
    superado180: false,
    superado540: false,
    proximoA180: false,
    estadoDocumentoResultante: 'OK',
    estadoSugerido: 'RECIBIDA',
    puedeValidar: true,
    motivosBloqueo: [],
    soportes: [
      {
        tipo: 'INCAPACIDAD_MEDICA',
        etiqueta: 'Incapacidad',
        visible: true,
        obligatorio: true,
        cargado: false,
      },
      {
        tipo: 'HISTORIAL_CLINICO',
        etiqueta: 'Historia clinica',
        visible: true,
        obligatorio: false,
        cargado: false,
      },
      {
        tipo: 'FURAT',
        etiqueta: 'FURAT',
        visible: false,
        obligatorio: false,
        cargado: false,
      },
      {
        tipo: 'REGISTRO_CIVIL',
        etiqueta: 'Registro civil',
        visible: false,
        obligatorio: false,
        cargado: false,
      },
    ],
    alertas: [{ nivel: 'INFO', codigo: 'R1_DIAS', mensaje: 'Incapacidad de 3 dias.' }],
    ...cambios,
  };
}

// ─────────────────────────────────────────────────────────────────────────

describe('RegistroIncapacidadComponent', () => {
  let fixture: ComponentFixture<RegistroIncapacidadComponent>;
  let comp: RegistroIncapacidadComponent;
  let http: HttpTestingController;
  /**
   * Ventana del radicado (reunion 2026-10-20): espiada para que ningun guardado de estas pruebas
   * deje un SweetAlert real abierto en el DOM (es un singleton y le cambiaba el estado a las pruebas
   * de otras pantallas que tambien lo usan).
   */
  let ventanaSwal: jasmine.Spy;

  /** Matriz de EPS minima (V43): la lista CERRADA que puebla el selector. */
  const EPS_MATRIZ = [
    {
      nombre: 'NUEVA EPS',
      formaCargue: 'UN_SOLO_PDF',
      formaCargueEtiqueta: 'Un solo PDF',
      requiereSoporteEps: false,
      orden: 90,
    },
    {
      nombre: 'SALUD TOTAL EPS',
      formaCargue: 'PDF_POR_DOCUMENTO',
      formaCargueEtiqueta: 'PDF por cada documento',
      requiereSoporteEps: true,
      orden: 100,
    },
    {
      nombre: 'SURA EPS',
      formaCargue: 'UN_SOLO_PDF',
      formaCargueEtiqueta: 'Un solo PDF',
      requiereSoporteEps: false,
      orden: 110,
    },
  ];

  /** Resuelve las peticiones que el componente dispara al construirse. */
  function resolverCargaInicial(): void {
    http
      .expectOne((r) => r.url.endsWith('/Incapacidades/v2/catalogos'))
      .flush(CATALOGOS);
    http
      .expectOne((r) => r.url.endsWith('/Incapacidades/v2/eps-matriz'))
      .flush(EPS_MATRIZ);
  }

  /** Selecciona al empleado y responde la consulta de contratacion. */
  function seleccionarEmpleado(datos: DatosContratacionResponse = DATOS_CONTRATACION): void {
    comp.alSeleccionarEmpleado(EMPLEADO);
    http
      .expectOne((r) => r.url.includes('/contratacion/datosIncapacidadContratacion/1001'))
      .flush(datos);
  }

  /** Elige un PDF valido para un tipo de soporte, como haria el usuario. */
  function elegirPdf(tipo: TipoSoporte, nombre = 'inc.pdf'): void {
    comp.alElegirArchivo(
      eventoDeArchivo(new File(['x'], nombre, { type: 'application/pdf' })),
      tipo,
    );
  }

  /**
   * Dispara el guardado y atiende la validacion FRESCA que `guardar()` pide antes de
   * evaluar los gates (soporte minimo, aviso NO PAGAR) — asi los gates nunca corren
   * sobre el resultado viejo del debounce de 400 ms.
   */
  function guardarYFlushValidar(
    conValidacion: boolean,
    respuesta: ValidacionResponse = validacionBase(),
  ): void {
    comp.guardar(conValidacion);
    http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar')).flush(respuesta);
  }

  /** Deja el formulario con el nucleo minimo que dispara la validacion. */
  function completarIncapacidad(): void {
    comp.form.controls.incapacidad.patchValue({
      tipoIncapacidad: 'ENFERMEDAD_GENERAL',
      fechaInicio: new Date(2025, 0, 10),
      fechaFin: new Date(2025, 0, 12),
      codigoDiagnostico: 'J00',
      eps: 'NUEVA EPS',
    });
  }

  beforeEach(async () => {
    ventanaSwal = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true } as never));
    // El usuario logueado con sede evita el GET de oficinas y deja
    // Oficina / Nombre de quien recibe en solo lectura.
    localStorage.setItem(
      'user',
      JSON.stringify({
        id: 'u-1',
        email: 'admin@nova-col.com',
        datos_basicos: { nombres: 'ANA', apellidos: 'RUIZ' },
        sede: { id: 3, nombre: 'CHIA' },
        rol: { id: 1, nombre: 'ADMIN' },
      }),
    );
    localStorage.setItem('token', 'Bearer token-de-prueba');

    await TestBed.configureTestingModule({
      imports: [RegistroIncapacidadComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideHttpClient(),
        provideHttpClientTesting(),
        // La ruta hermana `registro/:id` reutiliza esta pantalla: el
        // componente lee `paramMap`, asi que el router debe existir.
        provideRouter([]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(RegistroIncapacidadComponent);
    comp = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  afterEach(() => {
    localStorage.removeItem('user');
    localStorage.removeItem('token');
  });

  // ── Arranque ────────────────────────────────────────────────────────

  it('se crea y pide los catalogos una sola vez', () => {
    expect(comp).toBeTruthy();
    resolverCargaInicial();
    http.verify();
  });

  it('el selector de EPS ofrece la matriz de cartera EN SU ORDEN, no alfabetico', () => {
    resolverCargaInicial();
    expect(comp.opcionesEps()).toEqual(['NUEVA EPS', 'SALUD TOTAL EPS', 'SURA EPS']);
    http.verify();
  });

  it('si la matriz de EPS falla, degrada a la lista del endpoint legacy', () => {
    http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/catalogos')).flush(CATALOGOS);
    http
      .expectOne((r) => r.url.endsWith('/Incapacidades/v2/eps-matriz'))
      .flush({ error: 'sin matriz' }, { status: 503, statusText: 'Service Unavailable' });
    http
      .expectOne((r) => r.url.endsWith('/Incapacidades/traerTodaslistas'))
      .flush({ codigos: [], eps: [{ nombreeps: 'NUEVA EPS ' }, { nombreeps: 'SURA ' }], IPSNames: [] });
    expect(comp.opcionesEps()).toEqual(['NUEVA EPS', 'SURA']);
    http.verify();
  });

  it('la ARL nace fija en ARL SURA (la funcional: nunca cambia)', () => {
    resolverCargaInicial();
    expect(comp.form.controls.personal.controls.arl.value).toBe('ARL SURA');
    http.verify();
  });

  it('accidente de trabajo: la casilla de la incapacidad muestra la ARL y la EPS deja de ser obligatoria', () => {
    resolverCargaInicial();
    const eps = comp.form.controls.incapacidad.controls.eps;
    eps.setValue('');
    expect(eps.hasError('required')).toBeTrue();

    comp.form.controls.incapacidad.controls.tipoIncapacidad.setValue('ACCIDENTE_TRABAJO');
    fixture.detectChanges();
    expect(comp.cobraArl()).toBeTrue();
    expect(eps.valid).toBeTrue();
    const texto = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(texto).toContain('ARL (a quien se cobra)');

    comp.form.controls.incapacidad.controls.tipoIncapacidad.setValue('ENFERMEDAD_GENERAL');
    fixture.detectChanges();
    expect(comp.cobraArl()).toBeFalse();
    expect(eps.hasError('required')).toBeTrue();
  });

  it('sin :id en la ruta arranca en modo alta y no consulta ninguna incapacidad', () => {
    resolverCargaInicial();
    expect(comp.esEdicion()).toBe(false);
    expect(comp.idEdicion()).toBeNull();
    expect(comp.etiquetaGuardar()).toBe('Guardar como Recibida');
    http.verify();
  });

  it('autocompleta Oficina y Nombre de quien recibe desde el usuario logueado', () => {
    resolverCargaInicial();
    expect(comp.form.controls.oficina.controls.oficina.value).toBe('CHIA');
    expect(comp.form.controls.oficina.controls.nombreQuienRecibe.value).toBe('ANA RUIZ');
    // Con sede asignada ambos van bloqueados y NO se piden las sedes.
    expect(comp.oficinaBloqueada()).toBe(true);
    expect(comp.nombreBloqueado()).toBe(true);
    http.verify();
  });

  // ── A) Autocompletado tras seleccionar al empleado ───────────────────

  describe('autocompletado del trabajador', () => {
    beforeEach(() => {
      resolverCargaInicial();
    });

    it('rellena la informacion personal en el orden pedido (apellidos y nombres)', () => {
      seleccionarEmpleado();
      const p = comp.form.controls.personal.getRawValue();

      expect(p.tipoDocumento).toBe('CC');
      expect(p.numeroDocumento).toBe('1001');
      expect(p.primerApellido).toBe('PEREZ');
      expect(p.segundoApellido).toBe('GOMEZ');
      expect(p.primerNombre).toBe('JUAN');
      expect(p.segundoNombre).toBe('CARLOS');
      expect(p.sexo).toBe('MASCULINO');
      expect(p.celular).toBe('3001234567');
      expect(p.correo).toBe('juan@correo.com');
      expect(p.empresa).toBe('APOYO LABORAL TS SAS');
      expect(p.centroCosto).toBe('CC-100');
    });

    it('usa afp.afp como fondo de pensiones y NUNCA afp.afc (cesantias)', () => {
      seleccionarEmpleado();
      expect(comp.form.controls.personal.controls.fondoPension.value).toBe('PORVENIR');
      expect(comp.form.controls.personal.controls.fondoPension.value).not.toBe(
        'PROTECCION CESANTIAS',
      );
    });

    it('normaliza la EPS con espacios finales y la copia a la incapacidad', () => {
      seleccionarEmpleado();
      expect(comp.form.controls.personal.controls.epsAfiliacion.value).toBe('NUEVA EPS');
      expect(comp.form.controls.incapacidad.controls.eps.value).toBe('NUEVA EPS');
    });

    it('traduce el codigo crudo de temporal (AL -> Apoyo Laboral)', () => {
      seleccionarEmpleado();
      expect(comp.form.controls.personal.controls.temporal.value).toBe('Apoyo Laboral');
    });

    it('marca como editables solo los campos que contratacion no trajo', () => {
      seleccionarEmpleado({
        ...DATOS_CONTRATACION,
        datos_basicos: { ...DATOS_CONTRATACION.datos_basicos, celular: '' },
      });

      expect(comp.completarManual('celular')).toBe(true);
      expect(comp.soloLectura('celular')).toBe(false);
      expect(comp.soloLectura('primerApellido')).toBe(true);
      expect(comp.completarManual('primerApellido')).toBe(false);
    });

    it('cancela la consulta anterior si se elige otro trabajador (switchMap)', () => {
      comp.alSeleccionarEmpleado(EMPLEADO);
      const primera = http.expectOne((r) =>
        r.url.includes('/contratacion/datosIncapacidadContratacion/1001'),
      );

      comp.alSeleccionarEmpleado({ ...EMPLEADO, cedula: '2002' });
      expect(primera.cancelled).toBe(true);

      http
        .expectOne((r) => r.url.includes('/contratacion/datosIncapacidadContratacion/2002'))
        .flush(DATOS_CONTRATACION);
      expect(comp.cargandoPersona()).toBe(false);
    });

    it('ante un 404 muestra un mensaje accionable y permite el modo manual', () => {
      comp.alSeleccionarEmpleado(EMPLEADO);
      http
        .expectOne((r) => r.url.includes('/contratacion/datosIncapacidadContratacion/1001'))
        .flush({}, { status: 404, statusText: 'Not Found' });

      expect(comp.errorPersona()).toContain('1001');
      expect(comp.cargandoPersona()).toBe(false);

      comp.activarModoManual();
      expect(comp.modoManual()).toBe(true);
      expect(comp.errorPersona()).toBe('');
      expect(comp.soloLectura('primerApellido')).toBe(false);
    });
  });

  // ── Casos de Salud (20-nov-2026): respaldo de la ultima incapacidad y aviso de contrato ──

  describe('respaldo de la ultima incapacidad y aviso de contrato', () => {
    /** CC 41951535: la ficha existe, pero contratacion no tiene ni contrato ni contacto. */
    const SIN_CONTRATO: EmpleadoBusqueda = {
      ...EMPLEADO,
      cedula: '41951535',
      nombreCompleto: 'ALBA LUCIA HERRERA',
      empresa: '',
      centroCosto: '',
      temporal: '',
      numeroContrato: '',
      fechaIngreso: '',
      eps: '',
      afp: '',
      candidatoId: 102144,
    };
    const DATOS_SIN_CONTRATO: DatosContratacionResponse = {
      datos_basicos: {
        numerodeceduladepersona: '41951535',
        tipodedocumento: 'CC',
        primer_apellido: 'Herrera',
        primer_nombre: 'Alba',
        segundo_nombre: 'Lucia',
      },
      contratacion: {},
      afp: {},
      ultima_incapacidad: {
        id: 65824,
        fecha_inicio: '10/10/2026',
        empresa: 'Carnation',
        centro_costo: 'Carnation',
        temporal: 'Apoyo Laboral',
        numero_contrato: '701604',
        cargo: '',
        fecha_ingreso: '16/06/2016',
        eps: 'SALUD TOTAL',
        afp: 'PORVENIR',
        arl: 'ARL SURA',
        celular: '3109998877',
        correo: 'alba@correo.co',
        oficina: 'SUBA',
      },
      aviso_contrato: {
        texto: 'Contratación no tiene ningún contrato de esta persona; en nómina aparece un ingreso del 07/06/2016 (ZZ CARNATION).',
        motivos: ['INGRESO_EN_NOMINA_POSTERIOR'],
        nomina_ingreso: '07/06/2016',
        nomina_finca: 'ZZ CARNATION',
      },
    };
    const esDe =
      (cedula: string) =>
      (r: { url: string }): boolean =>
        r.url.includes(`/contratacion/datosIncapacidadContratacion/${cedula}`);

    beforeEach(() => {
      resolverCargaInicial();
    });

    it('sin contrato ni contacto: llena con la ultima incapacidad, editable y con el aviso de su fecha', () => {
      comp.alSeleccionarEmpleado(SIN_CONTRATO);
      http.expectOne(esDe('41951535')).flush(DATOS_SIN_CONTRATO);
      const p = comp.form.controls.personal.getRawValue();

      expect(p.empresa).toBe('Carnation');
      expect(p.centroCosto).toBe('Carnation');
      expect(p.temporal).toBe('Apoyo Laboral');
      expect(p.numeroContrato).toBe('701604');
      expect(p.celular).toBe('3109998877');
      expect(p.whatsapp).toBe('3109998877');
      expect(p.correo).toBe('alba@correo.co');
      expect(p.fondoPension).toBe('PORVENIR');
      // "SALUD TOTAL" se canoniza contra la matriz.
      expect(p.epsAfiliacion).toBe('SALUD TOTAL EPS');
      expect(p.fechaIngreso?.getFullYear()).toBe(2016);
      expect(p.fechaIngreso?.getMonth()).toBe(5);
      expect(p.fechaIngreso?.getDate()).toBe(16);

      for (const clave of ['empresa', 'centroCosto', 'celular', 'correo', 'epsAfiliacion', 'fechaIngreso']) {
        expect(comp.deRespaldo(clave)).withContext(clave).toBe(true);
        expect(comp.soloLectura(clave)).withContext(clave).toBe(false);
        expect(comp.completarManual(clave)).withContext(clave).toBe(false);
      }
      expect(comp.textoRespaldo()).toBe('Tomado de la incapacidad del 10/10/2026: confírmalo');
      // Lo que si vino de contratacion sigue en solo lectura.
      expect(comp.soloLectura('primerApellido')).toBe(true);
      // El aviso de contratacion queda visible.
      expect(comp.avisoContrato()?.texto).toContain('07/06/2016 (ZZ CARNATION)');
    });

    it('lo que contratacion SI trae manda sobre el respaldo', () => {
      comp.alSeleccionarEmpleado(EMPLEADO);
      http.expectOne(esDe('1001')).flush({
        ...DATOS_CONTRATACION,
        datos_basicos: { ...DATOS_CONTRATACION.datos_basicos, celular: '', whatsapp: '' },
        ultima_incapacidad: { fecha_inicio: '01/09/2026', celular: '3110000000', empresa: 'OTRA EMPRESA' },
      });
      const p = comp.form.controls.personal.getRawValue();
      expect(p.empresa).toBe('APOYO LABORAL TS SAS');
      expect(comp.deRespaldo('empresa')).toBe(false);
      expect(p.celular).toBe('3110000000');
      expect(comp.deRespaldo('celular')).toBe(true);
      expect(comp.avisoContrato()).toBeNull();
    });

    it('INC-1: al cambiar de persona o limpiar no queda ni el respaldo ni el aviso de la anterior', () => {
      comp.alSeleccionarEmpleado(SIN_CONTRATO);
      http.expectOne(esDe('41951535')).flush(DATOS_SIN_CONTRATO);
      expect(comp.camposDeRespaldo().size).toBeGreaterThan(0);

      comp.alSeleccionarEmpleado(EMPLEADO);
      // Mientras llega la nueva persona ya no se ve nada de la anterior.
      expect(comp.camposDeRespaldo().size).toBe(0);
      expect(comp.avisoContrato()).toBeNull();
      http.expectOne(esDe('1001')).flush(DATOS_CONTRATACION);
      expect(comp.form.controls.personal.controls.celular.value).toBe('3001234567');
      expect(comp.fechaRespaldo()).toBe('');

      comp.alSeleccionarEmpleado(SIN_CONTRATO);
      http.expectOne(esDe('41951535')).flush(DATOS_SIN_CONTRATO);
      comp.alLimpiarEmpleado();
      expect(comp.camposDeRespaldo().size).toBe(0);
      expect(comp.avisoContrato()).toBeNull();
    });
  });

  // ── Reunion de Salud (20-nov-2026): el contrato vigente sale de NOMINA ──

  describe('contrato tomado de nomina (reingreso que contratacion no tiene)', () => {
    /** Contratacion tiene el contrato K-9 de 2020; nomina le paga un reingreso del 14/10/2026. */
    const DATOS_NOMINA: DatosContratacionResponse = {
      ...DATOS_CONTRATACION,
      fuente_contrato: 'NOMINA',
      contratacion_vigente: {
        codigo_contrato: '',
        fecha_contratacion: '14/10/2026',
        temporal: 'TA',
        cargo: '',
        fechaIngreso: '14/10/2026',
        centro_de_costos: 'POS MORADO',
        centro_costo_carnet: 'POS MORADO',
        nombre_eps_afiliada: 'NUEVA EPS ',
        nombre_afp: 'PORVENIR',
        empresaUsuaraYCCentrodeCosto: '',
        origen_campos: {
          fechaIngreso: 'NOMINA',
          centroCosto: 'NOMINA',
          temporal: 'NOMINA',
          eps: 'CONTRATO_ANTERIOR',
          afp: 'CONTRATO_ANTERIOR',
        },
      },
      contrato_nomina: { fecha_ingreso: '14/10/2026', finca: 'POS MORADO', fecha_retiro: '', vigente: true, temporal: 'TA' },
      aviso_contrato: {
        texto: 'Se tomó el ingreso del 14/10/2026 (POS MORADO) que aparece en nómina: contratación no tiene ese contrato registrado.',
        motivos: ['INGRESO_EN_NOMINA_POSTERIOR', 'CONTRATO_TOMADO_DE_NOMINA'],
      },
    };

    beforeEach(() => {
      resolverCargaInicial();
    });

    it('usa el contrato de nomina y NO el contrato viejo del buscador', () => {
      comp.alSeleccionarEmpleado(EMPLEADO);
      http
        .expectOne((r) => r.url.includes('/contratacion/datosIncapacidadContratacion/1001'))
        .flush(DATOS_NOMINA);
      const p = comp.form.controls.personal.getRawValue();

      expect(p.fechaIngreso?.getFullYear()).toBe(2026);
      expect(p.fechaIngreso?.getMonth()).toBe(9);
      expect(p.fechaIngreso?.getDate()).toBe(14);
      expect(p.centroCosto).toBe('POS MORADO');
      expect(p.temporal).toBe('Tu Alianza');
      // Nomina no trae numero de contrato ni empresa: se piden, no se toman del contrato viejo (K-9).
      expect(p.numeroContrato).toBe('');
      expect(p.empresa).toBe('');
      expect(comp.completarManual('numeroContrato')).toBe(true);
      expect(comp.completarManual('empresa')).toBe(true);
      // Lo de la persona se conserva.
      expect(p.fondoPension).toBe('PORVENIR');

      for (const clave of ['fechaIngreso', 'centroCosto', 'temporal']) {
        expect(comp.deRespaldo(clave)).withContext(clave).toBe(true);
        expect(comp.soloLectura(clave)).withContext(clave).toBe(false);
      }
      expect(comp.textoRespaldo('fechaIngreso')).toBe('Tomado de nómina (ingreso del 14/10/2026): confírmalo');
      expect(comp.textoRespaldo('fondoPension')).toBe('Del contrato anterior de esta persona: confírmalo');
      expect(comp.avisoDeNomina(comp.avisoContrato())).toBe(true);
    });

    it('al cambiar de persona no queda el origen de nomina de la anterior', () => {
      comp.alSeleccionarEmpleado(EMPLEADO);
      http
        .expectOne((r) => r.url.includes('/contratacion/datosIncapacidadContratacion/1001'))
        .flush(DATOS_NOMINA);
      expect(comp.origenCampos().size).toBeGreaterThan(0);
      comp.alLimpiarEmpleado();
      expect(comp.origenCampos().size).toBe(0);
      expect(comp.ingresoNomina()).toBe('');
    });

    it('el titulo del aviso dice de donde salio el contrato (ronda 2, 24-nov)', () => {
      const deNomina = { texto: 'x', motivos: ['INGRESO_EN_NOMINA_POSTERIOR', 'CONTRATO_TOMADO_DE_NOMINA'] };
      // Reingreso: contratacion tiene un contrato anterior.
      expect(comp.tituloAvisoContrato({ ...deNomina, codigo_contrato: '157894', nomina_ingreso: '14/10/2026' }))
        .toBe('Contrato tomado de nómina · reingreso 14/10/2026');
      // Sin ningun contrato en contratacion (caso Alba Lucia): es su ingreso, no un reingreso.
      expect(comp.tituloAvisoContrato({ ...deNomina, nomina_ingreso: '07/06/2016' }))
        .toBe('Contrato tomado de nómina · ingreso 07/06/2016');
      // Sin la fecha en el aviso usa la del contrato de nomina aplicado.
      comp.alSeleccionarEmpleado(EMPLEADO);
      http
        .expectOne((r) => r.url.includes('/contratacion/datosIncapacidadContratacion/1001'))
        .flush(DATOS_NOMINA);
      expect(comp.tituloAvisoContrato(comp.avisoContrato())).toBe('Contrato tomado de nómina · ingreso 14/10/2026');
      // Un aviso que no es de nomina conserva su titulo.
      expect(comp.tituloAvisoContrato({ texto: 'x', motivos: ['INGRESO_EN_NOMINA_POSTERIOR'] }))
        .toBe('Revisa la vinculación antes de guardar');
    });

    it('sin fuente NOMINA todo sigue como antes (contrato del buscador y de contratacion)', () => {
      comp.alSeleccionarEmpleado(EMPLEADO);
      http
        .expectOne((r) => r.url.includes('/contratacion/datosIncapacidadContratacion/1001'))
        .flush({ ...DATOS_CONTRATACION, fuente_contrato: 'CONTRATACION' });
      const p = comp.form.controls.personal.getRawValue();
      expect(p.numeroContrato).toBe('K-9');
      expect(p.empresa).toBe('APOYO LABORAL TS SAS');
      expect(comp.origenCampos().size).toBe(0);
      expect(comp.soloLectura('numeroContrato')).toBe(true);
    });
  });

  // ── Tipo de documento antes de buscar y cargo (reunion 2026-10-05) ──

  describe('tipo de documento antes de buscar', () => {
    const esBusqueda = (r: { url: string }) => r.url.endsWith('/Incapacidades/v2/empleados/buscar');

    beforeEach(() => {
      resolverCargaInicial();
    });

    it('sin tipo el buscador esta deshabilitado y no busca', async () => {
      expect(comp.tipoBusqueda()).toBe('');
      let resultado: EmpleadoBusqueda[] | undefined;
      comp.buscarEmpleado('1001').subscribe((r) => (resultado = r));
      expect(resultado).toEqual([]);
      http.expectNone(esBusqueda);
      http.expectNone((r) => r.url.includes('/contratacion/empleados/buscar'));

      fixture.detectChanges();
      await fixture.whenStable();
      const input = (fixture.nativeElement as HTMLElement).querySelector(
        '.reg-buscador-persona input',
      ) as HTMLInputElement;
      expect(input.disabled).toBeTrue();

      comp.alCambiarTipoBusqueda('CC');
      fixture.detectChanges();
      await fixture.whenStable();
      expect(input.disabled).toBeFalse();
    });

    it('ofrece la lista canonica (CC, CE, PPT, TI, PA) y ya no NIT', () => {
      expect(comp.tiposDocumento.map((t) => t.valor)).toEqual(['CC', 'CE', 'PPT', 'TI', 'PA']);
    });

    it('con numero busca por documento ENVIANDO el tipo y deja solo las fichas de ese tipo', () => {
      comp.alCambiarTipoBusqueda('CC');
      let resultado: EmpleadoBusqueda[] = [];
      comp.buscarEmpleado('1001').subscribe((r) => (resultado = r));

      const req = http.expectOne(esBusqueda);
      expect(req.request.params.get('q')).toBe('1001');
      expect(req.request.params.get('tipo')).toBe('CC');
      expect(req.request.params.get('limit')).toBe('15');
      req.flush([
        { ...EMPLEADO, tipoDocumentoCanonico: 'CC' },
        { ...EMPLEADO, tipoDocumento: 'PET', tipoDocumentoCanonico: 'PPT' },
      ]);

      expect(resultado.length).toBe(1);
      expect(resultado[0].tipoDocumentoCanonico).toBe('CC');
      http.expectNone((r) => r.url.includes('/contratacion/empleados/buscar'));
    });

    it('una X inicial buscada como CC cambia el tipo a PPT y avisa', () => {
      comp.alCambiarTipoBusqueda('CC');
      comp.buscarEmpleado('X1234567').subscribe();

      const req = http.expectOne(esBusqueda);
      expect(req.request.params.get('tipo')).toBe('PPT');
      req.flush([]);
      expect(comp.tipoBusqueda()).toBe('PPT');
      expect(comp.avisoTipoBusqueda()).toContain('PPT');
    });

    it('por nombre no manda el tipo (el servidor no lo admite) pero filtra por el elegido', () => {
      comp.alCambiarTipoBusqueda('PPT');
      let resultado: EmpleadoBusqueda[] = [];
      comp.buscarEmpleado('perez').subscribe((r) => (resultado = r));

      const req = http.expectOne(esBusqueda);
      expect(req.request.params.has('tipo')).toBeFalse();
      // Backend anterior (sin tipoDocumentoCanonico): se canoniza el crudo en el navegador.
      req.flush([
        { ...EMPLEADO, tipoDocumento: 'C.C' },
        { ...EMPLEADO, cedula: '2002', tipoDocumento: 'P.P.T' },
      ]);
      expect(resultado.map((e) => e.cedula)).toEqual(['2002']);
    });

    it('por nombre pide el tope del servidor y recorta a 15 DESPUES de filtrar por tipo (revision)', () => {
      // Con limit=15 los homonimos CC tapaban a la unica ficha PPT y el buscador decia "sin
      // resultados" aunque la persona existiera.
      comp.alCambiarTipoBusqueda('PPT');
      let resultado: EmpleadoBusqueda[] = [];
      comp.buscarEmpleado('maria').subscribe((r) => (resultado = r));

      const req = http.expectOne(esBusqueda);
      expect(req.request.params.has('tipo')).toBeFalse();
      expect(req.request.params.get('limit')).toBe('50');
      const homonimosCc = Array.from({ length: 30 }, (_, i) => ({
        ...EMPLEADO,
        cedula: String(5000 + i),
        tipoDocumentoCanonico: 'CC',
      }));
      const ppt = Array.from({ length: 20 }, (_, i) => ({
        ...EMPLEADO,
        cedula: String(9000 + i),
        tipoDocumentoCanonico: 'PPT',
      }));
      req.flush([...homonimosCc, ...ppt]);

      expect(resultado.length).toBe(15);
      expect(resultado.every((e) => e.tipoDocumentoCanonico === 'PPT')).toBeTrue();
      expect(resultado[0].cedula).toBe('9000');
    });

    it('una X inicial con CE (o TI, PA) tambien pasa a PPT: ms-hr la fuerza igual (revision)', () => {
      comp.alCambiarTipoBusqueda('CE');
      let resultado: EmpleadoBusqueda[] = [];
      comp.buscarEmpleado('X1234567').subscribe((r) => (resultado = r));

      const req = http.expectOne(esBusqueda);
      expect(req.request.params.get('tipo')).toBe('PPT');
      req.flush([{ ...EMPLEADO, cedula: '1234567', tipoDocumento: 'PET', tipoDocumentoCanonico: 'PPT' }]);
      // Antes quedaba en CE y el filtro del navegador descartaba la ficha PPT que si existia.
      expect(comp.tipoBusqueda()).toBe('PPT');
      expect(resultado.map((e) => e.cedula)).toEqual(['1234567']);
      expect(comp.avisoTipoBusqueda()).toContain('PPT');
    });

    it('cambiar el tipo limpia el buscador y suelta a la persona elegida', () => {
      comp.alCambiarTipoBusqueda('CC');
      seleccionarEmpleado();
      expect(comp.personaCargada()).toBeTrue();

      comp.alCambiarTipoBusqueda('PPT');

      expect(comp.empleado()).toBeNull();
      expect(comp.form.controls.personal.controls.numeroDocumento.value).toBe('');
      expect(comp.form.controls.personal.controls.cargo.value).toBe('');
      expect(comp.tipoBusqueda()).toBe('PPT');
      // Revision: el tipo de "Informacion personal" (visible desde el principio) sigue al de arriba.
      expect(comp.form.controls.personal.controls.tipoDocumento.value).toBe('PPT');
    });

    it('escribe el tipo CANONICO en personal.tipoDocumento, no el crudo de contratacion', () => {
      comp.alCambiarTipoBusqueda('PPT');
      comp.alSeleccionarEmpleado({ ...EMPLEADO, tipoDocumento: 'PET', tipoDocumentoCanonico: 'PPT' });
      http
        .expectOne((r) => r.url.includes('/contratacion/datosIncapacidadContratacion/1001'))
        .flush({
          ...DATOS_CONTRATACION,
          datos_basicos: { ...DATOS_CONTRATACION.datos_basicos, tipodedocumento: 'P.P.T' },
        });
      expect(comp.form.controls.personal.controls.tipoDocumento.value).toBe('PPT');
    });

    it('en modo manual el tipo arranca con el escogido para buscar', () => {
      comp.alCambiarTipoBusqueda('CE');
      comp.alSeleccionarEmpleado({ ...EMPLEADO, tipoDocumento: '' });
      http
        .expectOne((r) => r.url.includes('/contratacion/datosIncapacidadContratacion/1001'))
        .flush({}, { status: 404, statusText: 'Not Found' });
      comp.activarModoManual();
      expect(comp.form.controls.personal.controls.tipoDocumento.value).toBe('CE');
    });

    it('al editar, el selector arranca con el canonico del tipo guardado y manda el cargo guardado', () => {
      comp['aplicarIncapacidadExistente']({
        id: 9,
        cedula: '1001',
        tipoDocumento: 'C.C',
        nombreCompleto: 'PEREZ GOMEZ JUAN CARLOS',
        cargo: 'SUPERVISOR DE CAMPO',
      });
      expect(comp.tipoBusqueda()).toBe('CC');

      http
        .expectOne((r) => r.url.includes('/contratacion/datosIncapacidadContratacion/1001'))
        .flush(DATOS_CONTRATACION);
      // Contratacion dice OPERARIO, pero el cargo corregido y guardado manda.
      expect(comp.form.controls.personal.controls.cargo.value).toBe('SUPERVISOR DE CAMPO');
      expect(comp.form.controls.personal.controls.tipoDocumento.value).toBe('CC');
    });
  });

  describe('cargo', () => {
    beforeEach(() => {
      resolverCargaInicial();
    });

    it('se llena desde contratacion.cargo y queda editable', async () => {
      seleccionarEmpleado();
      expect(comp.form.controls.personal.controls.cargo.value).toBe('OPERARIO');

      fixture.detectChanges();
      await fixture.whenStable();
      const input = (fixture.nativeElement as HTMLElement).querySelector(
        'input[formcontrolname="cargo"]',
      ) as HTMLInputElement;
      expect(input).not.toBeNull();
      expect(input.readOnly).toBeFalse();
    });

    it('descarta lo que no es un cargo (tipo de proceso) y deja el campo vacio', () => {
      seleccionarEmpleado({
        ...DATOS_CONTRATACION,
        contratacion: { ...DATOS_CONTRATACION.contratacion, cargo: 'Autorización de ingreso' },
      });
      expect(comp.form.controls.personal.controls.cargo.value).toBe('');
    });

    it('cargoDeContratacion filtra la basura conocida y recorta a 160', () => {
      expect(cargoDeContratacion('  OPERARIO   DE CAMPO ')).toBe('OPERARIO DE CAMPO');
      expect(cargoDeContratacion('PRUEBA TECNICA')).toBe('');
      expect(cargoDeContratacion('Prueba técnica')).toBe('');
      expect(cargoDeContratacion('autorizacion de ingreso')).toBe('');
      expect(cargoDeContratacion('')).toBe('');
      expect(cargoDeContratacion(null)).toBe('');
      expect(cargoDeContratacion('A'.repeat(200)).length).toBe(160);
    });

    it('el formulario de Salud Total recibe el cargo (antes iba vacio fijo)', () => {
      seleccionarEmpleado();
      comp.form.controls.personal.controls.cargo.setValue('AUXILIAR DE CAMPO');
      const dialogo = fixture.debugElement.injector.get(MatDialog);
      const abrir = spyOn(dialogo, 'open').and.returnValue({
        afterClosed: () => of(undefined),
      } as never);

      comp.abrirFormularioSaludTotal();

      const config = abrir.calls.mostRecent().args[1] as { data: { cargo: string } };
      expect(config.data.cargo).toBe('AUXILIAR DE CAMPO');
    });

    it('el cargo corregido en el dialogo de Salud Total vuelve al registro (revision)', () => {
      // Antes el PDF salia con el cargo corregido y la incapacidad se guardaba con el de
      // contratacion: el formato y la base decian cosas distintas.
      seleccionarEmpleado();
      expect(comp.form.controls.personal.controls.cargo.value).toBe('OPERARIO');
      const cargoDelDialogo = new FormControl('OPERARIO', { nonNullable: true });
      const cerrado = new Subject<File | undefined>();
      const dialogo = fixture.debugElement.injector.get(MatDialog);
      spyOn(dialogo, 'open').and.returnValue({
        componentInstance: { form: { controls: { cargo: cargoDelDialogo } } },
        afterClosed: () => cerrado.asObservable(),
      } as never);

      comp.abrirFormularioSaludTotal();
      cargoDelDialogo.setValue('  SUPERVISOR DE CAMPO ');
      cerrado.next(new File([new Uint8Array([37, 80, 68, 70])], 'st.pdf', { type: 'application/pdf' }));

      expect(comp.form.controls.personal.controls.cargo.value).toBe('SUPERVISOR DE CAMPO');
    });

    it('si el dialogo de Salud Total se cancela, el cargo del registro no cambia (revision)', () => {
      seleccionarEmpleado();
      const cargoDelDialogo = new FormControl('OPERARIO', { nonNullable: true });
      const dialogo = fixture.debugElement.injector.get(MatDialog);
      spyOn(dialogo, 'open').and.returnValue({
        componentInstance: { form: { controls: { cargo: cargoDelDialogo } } },
        afterClosed: () => of(undefined),
      } as never);

      cargoDelDialogo.setValue('OTRO');
      comp.abrirFormularioSaludTotal();

      expect(comp.form.controls.personal.controls.cargo.value).toBe('OPERARIO');
    });
  });

  // ── C) Calculo de la edad ───────────────────────────────────────────

  describe('calculo de la edad', () => {
    beforeEach(() => {
      resolverCargaInicial();
    });

    it('la calcula desde fecha_nacimiento en formato ISO', () => {
      seleccionarEmpleado();
      const esperada = new Date().getFullYear() - 1990 - (esAntesDelCumple(4, 12) ? 1 : 0);
      expect(comp.edad()).toBe(esperada);
    });

    it('la calcula igual con el formato dd/MM/yyyy (los dos conviven en la base)', () => {
      seleccionarEmpleado({
        ...DATOS_CONTRATACION,
        datos_basicos: { ...DATOS_CONTRATACION.datos_basicos, fecha_nacimiento: '12/05/1990' },
      });
      const esperada = new Date().getFullYear() - 1990 - (esAntesDelCumple(4, 12) ? 1 : 0);
      expect(comp.edad()).toBe(esperada);
    });

    it('descarta la basura real de la tabla y NO cae en edadTrabajador', () => {
      seleccionarEmpleado({
        ...DATOS_CONTRATACION,
        datos_basicos: { ...DATOS_CONTRATACION.datos_basicos, fecha_nacimiento: '0001-01-01' },
      });
      expect(comp.edad()).toBeNull();
      // `edadTrabajador` valia 99 y sigue sin usarse.
      expect(comp.edad()).not.toBe(99);
      expect(comp.completarManual('fechaNacimiento')).toBe(true);
    });
  });

  // ── E) Validacion en vivo con debounce ──────────────────────────────

  describe('validacion en vivo', () => {
    beforeEach(() => {
      resolverCargaInicial();
      seleccionarEmpleado();
    });

    it('NO llama a validar antes de los 400 ms y llama una sola vez despues', fakeAsync(() => {
      completarIncapacidad();

      tick(399);
      http.expectNone((r) => r.url.endsWith('/Incapacidades/v2/validar'));

      tick(1);
      const req = http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar'));
      expect(req.request.method).toBe('POST');
      req.flush(validacionBase());

      expect(comp.validacion()?.dias).toBe(3);
      expect(comp.validando()).toBe(false);
      flush();
    }));

    it('envia las fechas en yyyy-MM-dd sin desfase de zona horaria', fakeAsync(() => {
      completarIncapacidad();
      tick(400);

      const req = http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar'));
      const cuerpo = req.request.body as Record<string, unknown>;
      expect(cuerpo['fechaInicio']).toBe('2025-01-10');
      expect(cuerpo['fechaFin']).toBe('2025-01-12');
      expect(cuerpo['fechaIngreso']).toBe('2020-03-01');
      expect(cuerpo['cedula']).toBe('1001');
      req.flush(validacionBase());
      flush();
    }));

    it('agrupa varios cambios seguidos en UNA sola peticion', fakeAsync(() => {
      completarIncapacidad();
      tick(200);
      comp.form.controls.incapacidad.controls.fechaFin.setValue(new Date(2025, 0, 15));
      tick(200);
      comp.form.controls.incapacidad.controls.fechaFin.setValue(new Date(2025, 0, 20));
      tick(400);

      const peticiones = http.match((r) => r.url.endsWith('/Incapacidades/v2/validar'));
      expect(peticiones.length).toBe(1);
      expect((peticiones[0].request.body as Record<string, unknown>)['fechaFin']).toBe(
        '2025-01-20',
      );
      peticiones[0].flush(validacionBase());
      flush();
    }));

    it('no llama a validar mientras falte el nucleo minimo', fakeAsync(() => {
      comp.form.controls.incapacidad.controls.tipoIncapacidad.setValue('ENFERMEDAD_GENERAL');
      tick(600);
      http.expectNone((r) => r.url.endsWith('/Incapacidades/v2/validar'));
      expect(comp.validacion()).toBeNull();
      flush();
    }));

    it('no llama a validar si la fecha final es anterior a la de inicio', fakeAsync(() => {
      comp.form.controls.incapacidad.patchValue({
        tipoIncapacidad: 'ENFERMEDAD_GENERAL',
        fechaInicio: new Date(2025, 0, 20),
        fechaFin: new Date(2025, 0, 10),
      });
      tick(600);
      http.expectNone((r) => r.url.endsWith('/Incapacidades/v2/validar'));
      expect(comp.camposFaltantes()).toContain(
        'La fecha final no puede ser anterior a la de inicio',
      );
      flush();
    }));

    it('muestra un mensaje si la validacion falla y no deja el panel a medias', fakeAsync(() => {
      completarIncapacidad();
      tick(400);
      http
        .expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar'))
        .flush({}, { status: 500, statusText: 'Server Error' });

      expect(comp.errorValidacion()).toBeTruthy();
      expect(comp.validando()).toBe(false);
      expect(comp.validacion()).toBeNull();
      flush();
    }));

    it('pinta el reparto de dias empresa vs entidad', fakeAsync(() => {
      completarIncapacidad();
      tick(400);
      http
        .expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar'))
        .flush(validacionBase({ dias: 10, diasEmpresa: 2, diasEntidad: 8 }));

      const reparto = comp.repartoDias();
      expect(reparto?.total).toBe(10);
      expect(reparto?.pctEmpresa).toBe(20);
      expect(reparto?.pctEntidad).toBe(80);
      flush();
    }));
  });

  // ── F) Visibilidad condicional de los soportes ──────────────────────

  describe('soportes', () => {
    beforeEach(() => {
      resolverCargaInicial();
      seleccionarEmpleado();
    });

    it('no muestra ningun cargador antes de validar', () => {
      expect(comp.soportesVisibles().length).toBe(0);
      expect(comp.soportesVista().length).toBe(0);
    });

    it('muestra SOLO los soportes que el backend marca visibles y en el orden pedido', fakeAsync(() => {
      completarIncapacidad();
      tick(400);
      http
        .expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar'))
        .flush(validacionBase());

      const tipos = comp.soportesVista().map((s) => s.tipo);
      expect(tipos).toEqual(['INCAPACIDAD_MEDICA', 'HISTORIAL_CLINICO']);
      expect(comp.soportesVista()[0].obligatorio).toBe(true);
      expect(comp.soportesVista()[1].obligatorio).toBe(false);
      flush();
    }));

    it('cambia la visibilidad cuando el backend cambia de opinion (accidente de trabajo)', fakeAsync(() => {
      completarIncapacidad();
      tick(400);
      http
        .expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar'))
        .flush(validacionBase());
      expect(comp.soportesVista().map((s) => s.tipo)).toEqual([
        'INCAPACIDAD_MEDICA',
        'HISTORIAL_CLINICO',
      ]);

      comp.form.controls.incapacidad.controls.tipoIncapacidad.setValue('ACCIDENTE_TRABAJO');
      tick(400);
      http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar')).flush(
        validacionBase({
          soportes: [
            {
              tipo: 'INCAPACIDAD_MEDICA',
              etiqueta: 'Incapacidad',
              visible: true,
              obligatorio: true,
              cargado: false,
            },
            {
              tipo: 'FURAT',
              etiqueta: 'FURAT',
              visible: true,
              obligatorio: true,
              cargado: false,
            },
            {
              tipo: 'HISTORIAL_CLINICO',
              etiqueta: 'Historia clinica',
              visible: false,
              obligatorio: false,
              cargado: false,
            },
          ],
        }),
      );

      expect(comp.soportesVista().map((s) => s.tipo)).toEqual(['INCAPACIDAD_MEDICA', 'FURAT']);
      expect(comp.soportesFaltantes()).toEqual(['Incapacidad', 'FURAT']);
      flush();
    }));

    it('rechaza un archivo que no sea PDF, JPG o PNG', fakeAsync(() => {
      completarIncapacidad();
      tick(400);
      http
        .expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar'))
        .flush(validacionBase());

      const evento = eventoDeArchivo(new File(['x'], 'malo.docx', { type: 'application/msword' }));
      comp.alElegirArchivo(evento, 'INCAPACIDAD_MEDICA');

      expect(comp.errorArchivo()).toContain('malo.docx');
      expect(comp.tiposCargados()).toEqual([]);
      flush();
    }));

    it('rechaza un archivo de mas de 10 MB', fakeAsync(() => {
      completarIncapacidad();
      tick(400);
      http
        .expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar'))
        .flush(validacionBase());

      const grande = new File(['x'], 'enorme.pdf', { type: 'application/pdf' });
      Object.defineProperty(grande, 'size', { value: 11 * 1024 * 1024 });
      comp.alElegirArchivo(eventoDeArchivo(grande), 'INCAPACIDAD_MEDICA');

      expect(comp.errorArchivo()).toContain('10 MB');
      expect(comp.tiposCargados()).toEqual([]);
      flush();
    }));

    it('acepta un PDF valido y lo cuenta como soporte cargado', fakeAsync(() => {
      completarIncapacidad();
      tick(400);
      http
        .expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar'))
        .flush(validacionBase());

      comp.alElegirArchivo(
        eventoDeArchivo(new File(['x'], 'incapacidad.pdf', { type: 'application/pdf' })),
        'INCAPACIDAD_MEDICA',
      );

      expect(comp.errorArchivo()).toBe('');
      expect(comp.tiposCargados()).toEqual(['INCAPACIDAD_MEDICA']);
      expect(comp.soportesFaltantes()).toEqual([]);

      // El cambio de soportes vuelve a disparar la validacion.
      tick(400);
      const revalidacion = http.match((r) => r.url.endsWith('/Incapacidades/v2/validar'));
      for (const req of revalidacion) req.flush(validacionBase());
      flush();
    }));
  });

  // ── G) Bloqueo del boton "Guardar y validar" ────────────────────────

  describe('boton Guardar y validar', () => {
    beforeEach(() => {
      resolverCargaInicial();
      seleccionarEmpleado();
    });

    /** Devuelve el boton verde de la barra de acciones. */
    function botonValidar(): HTMLButtonElement {
      return fixture.nativeElement.querySelector('.reg-btn--validar') as HTMLButtonElement;
    }

    it('arranca bloqueado porque todavia no hay validacion', async () => {
      expect(comp.puedeValidar()).toBe(false);
      await fixture.whenStable();
      expect(botonValidar().disabled).toBe(true);
      expect(comp.tooltipValidar()).toContain('Faltan datos');
    });

    it('sigue bloqueado si el backend dice puedeValidar = false', fakeAsync(() => {
      completarIncapacidad();
      tick(400);
      http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar')).flush(
        validacionBase({
          puedeValidar: false,
          motivosBloqueo: ['Falta la historia clinica', 'La incapacidad esta prescrita'],
        }),
      );

      expect(comp.puedeValidar()).toBe(false);
      expect(comp.motivosBloqueo()).toContain('La incapacidad esta prescrita');
      expect(comp.tooltipValidar()).toContain('prescrita');
      flush();
    }));

    it('se habilita cuando el backend dice puedeValidar = true y no falta nada', fakeAsync(() => {
      completarIncapacidad();
      tick(400);
      http
        .expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar'))
        .flush(validacionBase({ puedeValidar: true, motivosBloqueo: [] }));

      expect(comp.camposFaltantes()).toEqual([]);
      expect(comp.puedeValidar()).toBe(true);
      flush();
    }));

    it('sigue bloqueado si el backend valida pero falta un campo obligatorio del formulario', fakeAsync(() => {
      completarIncapacidad();
      tick(400);
      http
        .expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar'))
        .flush(validacionBase({ puedeValidar: true }));
      expect(comp.puedeValidar()).toBe(true);

      // La oficina NUNCA puede guardarse vacia.
      comp.form.controls.oficina.controls.oficina.setValue('');
      expect(comp.camposFaltantes()).toContain('Oficina');
      expect(comp.puedeValidar()).toBe(false);
      flush();
    }));

    it('"Guardar como Recibida" nunca esta atado a form.invalid: dice QUE falta', () => {
      // Sin fechas ni tipo el formulario es invalido, pero el boton sigue vivo.
      expect(comp.puedeGuardar()).toBe(true);

      comp.guardar(false);

      expect(comp.intentoGuardar()).toBe(true);
      expect(comp.camposFaltantes().length).toBeGreaterThan(0);
      expect(comp.camposFaltantes()).toContain('Tipo de incapacidad');
      // Y no se envio nada al backend.
      http.expectNone((r) => r.url.endsWith('/Incapacidades/v2'));
    });
  });

  // ── Guardado completo ───────────────────────────────────────────────

  describe('guardado', () => {
    beforeEach(fakeAsync(() => {
      resolverCargaInicial();
      seleccionarEmpleado();
      completarIncapacidad();
      tick(400);
      http
        .expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar'))
        .flush(validacionBase());
      flush();
    }));

    it('al guardar abre la ventana central con el numero de radicado y el codigo unico (reunion 2026-10-20)', fakeAsync(() => {
      const ventana = ventanaSwal;
      ventana.calls.reset();
      elegirPdf('INCAPACIDAD_MEDICA');
      tick(400);
      for (const req of http.match((r) => r.url.endsWith('/Incapacidades/v2/validar'))) {
        req.flush(validacionBase());
      }
      guardarYFlushValidar(false);
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'))
        .flush({ id: 55, codigoUnico: '1001_20250110', codigoConsecutivo: 'APCH001' });
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/55/soportes'))
        .flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({
          id: 55,
          codigoUnico: '1001_20250110',
          codigoConsecutivo: 'APCH001',
          cedula: '1001',
          nombreCompleto: 'PEREZ ANA',
          soportesCargados: ['INCAPACIDAD_MEDICA'],
        });

      expect(ventana).toHaveBeenCalledTimes(1);
      const opciones = ventana.calls.mostRecent().args[0] as unknown as { title: string; html: string };
      expect(opciones.title).toContain('radicada con éxito');
      expect(opciones.html).toContain('APCH001');
      expect(opciones.html).toContain('100120250110');
      expect(opciones.html).toContain('RECIBIDA');
      flush();
    }));

    it('crea la incapacidad y sube los soportes por el endpoint v2 anclado en el id', fakeAsync(() => {
      elegirPdf('INCAPACIDAD_MEDICA');
      tick(400);
      for (const req of http.match((r) => r.url.endsWith('/Incapacidades/v2/validar'))) {
        req.flush(validacionBase());
      }

      guardarYFlushValidar(false);

      const creacion = http.expectOne(
        (r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'),
      );
      const cuerpo = creacion.request.body as Record<string, unknown>;
      expect(cuerpo['oficina']).toBe('CHIA');
      // El backend lo llama `recibidoPor`: cualquier otro nombre es un 400.
      expect(cuerpo['recibidoPor']).toBe('ANA RUIZ');
      expect(cuerpo['afp']).toBe('PORVENIR');
      // Reunion 2026-10-05: el cargo viaja en el request (y el tipo, canonico).
      expect(cuerpo['cargo']).toBe('OPERARIO');
      expect(cuerpo['tipoDocumento']).toBe('CC');
      creacion.flush({ id: 55, codigoUnico: '1001_20250110' });

      // La subida ancla en el ID NUMERICO (el multipart legacy respondia 404
      // porque resolvia el consecutivo contra la tabla vieja).
      const subida = http.expectOne(
        (r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/55/soportes'),
      );
      const formData = subida.request.body as FormData;
      expect(formData.get('tipoSoporte')).toBe('INCAPACIDAD_MEDICA');
      expect((formData.get('file') as File).name).toBe('inc.pdf');
      // El navegador pone el boundary: no se fuerza Content-Type.
      expect(subida.request.headers.has('Content-Type')).toBe(false);
      http.expectNone((r) => r.url.includes('/documentos/upload'));
      subida.flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });

      // Tras subir se RELEE: `soportesCargados` lo recalcula el servidor.
      const relectura = http.expectOne(
        (r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'),
      );
      relectura.flush({ id: 55, soportesCargados: ['INCAPACIDAD_MEDICA'] });

      expect(comp.resultado()?.incapacidad.id).toBe(55);
      expect(comp.resultado()?.incapacidad.soportesCargados).toEqual(['INCAPACIDAD_MEDICA']);
      expect(comp.resultado()?.validada).toBe(false);
      expect(comp.guardando()).toBe(false);
      flush();
    }));

    it('con "Guardar y validar" promueve DESPUES de que los soportes esten arriba', fakeAsync(() => {
      elegirPdf('INCAPACIDAD_MEDICA');
      tick(400);
      for (const req of http.match((r) => r.url.endsWith('/Incapacidades/v2/validar'))) {
        req.flush(validacionBase());
      }

      guardarYFlushValidar(true);

      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'))
        .flush({ id: 55 });

      // Todavia NO se promueve: primero el archivo.
      http.expectNone((r) => r.url.endsWith('/Incapacidades/v2/55/validar'));

      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/55/soportes'))
        .flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({ id: 55, soportesCargados: ['INCAPACIDAD_MEDICA'] });

      // Y solo ahora la promocion.
      const promocion = http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/55/validar'));
      expect(promocion.request.method).toBe('POST');
      promocion.flush({ id: 55, estado: 'VALIDADA', soportesCargados: ['INCAPACIDAD_MEDICA'] });

      expect(comp.resultado()?.validada).toBe(true);
      expect(comp.resultado()?.incapacidad.estado).toBe('VALIDADA');
      flush();
    }));

    it('un soporte rechazado con 400 no tumba el guardado y deja mensaje de reintento', fakeAsync(() => {
      elegirPdf('INCAPACIDAD_MEDICA');
      tick(400);
      for (const req of http.match((r) => r.url.endsWith('/Incapacidades/v2/validar'))) {
        req.flush(validacionBase());
      }

      guardarYFlushValidar(false);
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'))
        .flush({ id: 55 });

      http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/55/soportes')).flush(
        { message: 'El archivo debe ser PDF, JPG o PNG.' },
        { status: 400, statusText: 'Bad Request' },
      );
      // Aun asi se relee: el servidor manda sobre soportesCargados.
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({ id: 55, soportesCargados: [] });

      const archivo = comp.archivos()['INCAPACIDAD_MEDICA'];
      expect(archivo?.estado).toBe('error');
      // Mensaje del backend, en espanol, tal cual.
      expect(archivo?.mensajeError).toBe('El archivo debe ser PDF, JPG o PNG.');
      // La incapacidad SI quedo guardada.
      expect(comp.resultado()?.incapacidad.id).toBe(55);
      flush();
    }));

    it('distingue el fallo de red y el reintento vuelve a pegarle al endpoint v2', fakeAsync(() => {
      elegirPdf('INCAPACIDAD_MEDICA');
      tick(400);
      for (const req of http.match((r) => r.url.endsWith('/Incapacidades/v2/validar'))) {
        req.flush(validacionBase());
      }

      guardarYFlushValidar(false);
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'))
        .flush({ id: 55 });
      http
        .expectOne((r) => r.url.endsWith('/Incapacidades/v2/55/soportes'))
        .error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({ id: 55, soportesCargados: [] });

      expect(comp.archivos()['INCAPACIDAD_MEDICA']?.mensajeError).toContain('Sin conexion');

      comp.reintentarSoporte('INCAPACIDAD_MEDICA');
      const reintento = http.expectOne(
        (r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/55/soportes'),
      );
      reintento.flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({ id: 55, soportesCargados: ['INCAPACIDAD_MEDICA'] });

      expect(comp.archivos()['INCAPACIDAD_MEDICA']?.estado).toBe('cargado');
      expect(comp.resultado()?.incapacidad.soportesCargados).toEqual(['INCAPACIDAD_MEDICA']);
      flush();
    }));

    it('quitar un soporte ya subido borra tambien el vinculo en el servidor', fakeAsync(() => {
      elegirPdf('INCAPACIDAD_MEDICA');
      tick(400);
      for (const req of http.match((r) => r.url.endsWith('/Incapacidades/v2/validar'))) {
        req.flush(validacionBase());
      }

      guardarYFlushValidar(false);
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'))
        .flush({ id: 55 });
      http
        .expectOne((r) => r.url.endsWith('/Incapacidades/v2/55/soportes'))
        .flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({ id: 55, soportesCargados: ['INCAPACIDAD_MEDICA'] });

      comp.quitarArchivo('INCAPACIDAD_MEDICA');

      const borrado = http.expectOne(
        (r) => r.url.endsWith('/Incapacidades/v2/55/soportes/INCAPACIDAD_MEDICA'),
      );
      expect(borrado.request.method).toBe('DELETE');
      borrado.flush(null, { status: 204, statusText: 'No Content' });

      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({ id: 55, soportesCargados: [] });

      expect(comp.tiposCargados()).toEqual([]);
      // El cambio de soportes revalida.
      tick(400);
      for (const req of http.match((r) => r.url.endsWith('/Incapacidades/v2/validar'))) {
        req.flush(validacionBase());
      }
      flush();
    }));

    it('un segundo guardado ACTUALIZA y no crea un duplicado', fakeAsync(() => {
      elegirPdf('INCAPACIDAD_MEDICA');
      tick(400);
      for (const req of http.match((r) => r.url.endsWith('/Incapacidades/v2/validar'))) {
        req.flush(validacionBase());
      }

      guardarYFlushValidar(false);
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'))
        .flush({ id: 55, consecutivoSistema: 'INC-55' });
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/55/soportes'))
        .flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({ id: 55, soportesCargados: ['INCAPACIDAD_MEDICA'] });
      expect(comp.idEfectivo()).toBe(55);
      expect(comp.etiquetaGuardar()).toBe('Guardar cambios');

      guardarYFlushValidar(false);
      const segunda = http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/55'));
      expect(segunda.request.method).toBe('PUT');
      segunda.flush({ id: 55, consecutivoSistema: 'INC-55' });
      // El archivo local sigue elegido: se re-sube (reemplaza) y se relee.
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/55/soportes'))
        .flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({ id: 55, soportesCargados: ['INCAPACIDAD_MEDICA'] });
      flush();
    }));

    it('traduce el 409 de la promocion a motivos y deja la incapacidad en RECIBIDA', fakeAsync(() => {
      elegirPdf('INCAPACIDAD_MEDICA');
      tick(400);
      for (const req of http.match((r) => r.url.endsWith('/Incapacidades/v2/validar'))) {
        req.flush(validacionBase());
      }

      guardarYFlushValidar(true);

      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'))
        .flush({ id: 77, consecutivoSistema: 'INC-77' });
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/77/soportes'))
        .flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/77'))
        .flush({ id: 77, soportesCargados: ['INCAPACIDAD_MEDICA'] });

      http
        .expectOne((r) => r.url.endsWith('/Incapacidades/v2/77/validar'))
        .flush({ motivosBloqueo: ['Falta el FURAT'] }, { status: 409, statusText: 'Conflict' });

      expect(comp.resultado()?.validada).toBe(false);
      expect(comp.motivosDialogo()).toEqual(['Falta el FURAT']);
      flush();
    }));

    // ── Reunion 2026-08-20: minimo de soportes para RECIBIR ─────────────

    it('sin el soporte de la incapacidad NO se guarda: mensaje claro y cero peticiones', fakeAsync(() => {
      guardarYFlushValidar(false);

      http.expectNone((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'));
      expect(comp.errorGuardado()).toContain('Incapacidad');
      expect(comp.soportesBloqueantesGuardar()).toContain('Incapacidad');
      flush();
    }));

  });

  // ── Reunion 2026-08-20: aviso prominente cuando el motor dice NO PAGAR ──

  describe('aviso NO PAGAR al guardar', () => {
    beforeEach(fakeAsync(() => {
      resolverCargaInicial();
      seleccionarEmpleado();
      completarIncapacidad();
      tick(400);
      // La validacion en vivo dice NO PAGAR desde el arranque de este escenario.
      http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/validar')).flush(
        validacionBase({
          responsablePago: 'NO_PAGAR',
          cumpleCotizacion: false,
          alertas: [
            {
              nivel: 'CRITICA',
              codigo: 'NO_CUMPLE_COTIZACION',
              mensaje: 'No cumple el tiempo minimo de cotizacion: no se paga.',
            },
          ],
        }),
      );
      flush();
    }));

    it('abre el aviso con el motivo critico y solo guarda si el usuario confirma', fakeAsync(() => {
      elegirPdf('INCAPACIDAD_MEDICA');
      tick(400);
      for (const req of http.match((r) => r.url.endsWith('/Incapacidades/v2/validar'))) {
        req.flush(
          validacionBase({
            responsablePago: 'NO_PAGAR',
            cumpleCotizacion: false,
            alertas: [
              {
                nivel: 'CRITICA',
                codigo: 'NO_CUMPLE_COTIZACION',
                mensaje: 'No cumple el tiempo minimo de cotizacion: no se paga.',
              },
            ],
          }),
        );
      }

      expect(comp.motivosNoPagar()).toEqual([
        'No cumple el tiempo minimo de cotizacion: no se paga.',
      ]);

      // El dialogo se confirma: el guardado debe continuar.
      const dialogo = comp['dialogo'] as MatDialog;
      const abrir = spyOn(dialogo, 'open').and.returnValue({
        afterClosed: () => of(true),
      } as unknown as ReturnType<MatDialog['open']>);

      guardarYFlushValidar(
        false,
        validacionBase({
          responsablePago: 'NO_PAGAR',
          cumpleCotizacion: false,
          alertas: [
            {
              nivel: 'CRITICA',
              codigo: 'NO_CUMPLE_COTIZACION',
              mensaje: 'No cumple el tiempo minimo de cotizacion: no se paga.',
            },
          ],
        }),
      );

      expect(abrir).toHaveBeenCalled();
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'))
        .flush({ id: 91, consecutivoSistema: 'INC-91' });
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/91/soportes'))
        .flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/91'))
        .flush({ id: 91, soportesCargados: ['INCAPACIDAD_MEDICA'] });
      flush();
    }));

    it('si el usuario cancela el aviso, no se envia nada', fakeAsync(() => {
      elegirPdf('INCAPACIDAD_MEDICA');
      tick(400);
      for (const req of http.match((r) => r.url.endsWith('/Incapacidades/v2/validar'))) {
        req.flush(validacionBase({ responsablePago: 'NO_PAGAR', cumpleCotizacion: false }));
      }

      const dialogo = comp['dialogo'] as MatDialog;
      spyOn(dialogo, 'open').and.returnValue({
        afterClosed: () => of(false),
      } as unknown as ReturnType<MatDialog['open']>);

      guardarYFlushValidar(
        false,
        validacionBase({ responsablePago: 'NO_PAGAR', cumpleCotizacion: false }),
      );

      http.expectNone((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'));
      flush();
    }));
  });

  // ── INC-1 / INC-2 (2026-11-11): cambio de persona ───────────────────
  // Caso real: la incapacidad 66159 quedo con un `formato-salud-total-<otra cedula>.pdf`.
  // Al cambiar de trabajador la pantalla conservaba los soportes, el id recien creado y los
  // nombres de la persona anterior.

  describe('cambio de persona (INC-1)', () => {
    const PERSONA_A: EmpleadoBusqueda = {
      ...EMPLEADO,
      cedula: '1012345678',
      nombreCompleto: 'ANA MARIA LOPEZ DIAZ',
      tipoDocumento: 'CC',
      tipoDocumentoCanonico: 'CC',
      candidatoId: 501,
    };
    const PERSONA_B: EmpleadoBusqueda = {
      ...EMPLEADO,
      cedula: '52987654',
      nombreCompleto: 'BEATRIZ ROJAS MORA',
      tipoDocumento: 'C.C',
      tipoDocumentoCanonico: 'CC',
      candidatoId: 902,
      numeroContrato: 'K-77',
      fechaIngreso: '2024-06-01',
    };

    function datosDe(
      emp: EmpleadoBusqueda,
      apellido: string,
      nombre: string,
    ): DatosContratacionResponse {
      return {
        ...DATOS_CONTRATACION,
        datos_basicos: {
          ...DATOS_CONTRATACION.datos_basicos,
          numerodeceduladepersona: emp.cedula,
          primer_apellido: apellido,
          primer_nombre: nombre,
        },
        contratacion: {
          ...DATOS_CONTRATACION.contratacion,
          codigo_contrato: emp.numeroContrato,
          fechaIngreso: emp.fechaIngreso,
          fecha_contratacion: emp.fechaIngreso,
        },
      };
    }
    const DATOS_A = datosDe(PERSONA_A, 'LOPEZ', 'ANA');
    const DATOS_B = datosDe(PERSONA_B, 'ROJAS', 'BEATRIZ');
    const SOPORTES_EN_SERVIDOR: TipoSoporte[] = ['INCAPACIDAD_MEDICA', 'HISTORIAL_CLINICO'];

    const esContratacionDe =
      (cedula: string) =>
      (r: { url: string }): boolean =>
        r.url.includes(`/contratacion/datosIncapacidadContratacion/${cedula}`);
    const esValidar = (r: { url: string }): boolean => r.url.endsWith('/Incapacidades/v2/validar');
    const personal = () => comp.form.controls.personal.getRawValue();
    const pdfFormato = (cedula: string): File =>
      new File([new Uint8Array([37, 80, 68, 70])], `formato-salud-total-${cedula}.pdf`, {
        type: 'application/pdf',
      });

    /** Elige a la persona en el buscador y responde su consulta de contratacion. */
    function elegir(emp: EmpleadoBusqueda, datos: DatosContratacionResponse): void {
      comp.alSeleccionarEmpleado(emp);
      http.expectOne(esContratacionDe(emp.cedula)).flush(datos);
    }

    /** Simula el dialogo "Diligenciar en linea": al cerrarse entrega `archivo`. */
    function espiarDialogoSaludTotal(cierre: Subject<File | undefined>): jasmine.Spy {
      const dialogo = fixture.debugElement.injector.get(MatDialog);
      return spyOn(dialogo, 'open').and.returnValue({
        componentInstance: {
          form: { controls: { cargo: new FormControl('OPERARIO', { nonNullable: true }) } },
        },
        afterClosed: () => cierre.asObservable(),
      } as never);
    }

    /** Deja a la persona A registrada y GUARDADA (id 55) con su soporte arriba. Solo en fakeAsync. */
    function guardarA(): void {
      elegir(PERSONA_A, DATOS_A);
      completarIncapacidad();
      tick(400);
      for (const req of http.match(esValidar)) req.flush(validacionBase());
      elegirPdf('INCAPACIDAD_MEDICA', 'incapacidad-de-ana.pdf');
      tick(400);
      for (const req of http.match(esValidar)) req.flush(validacionBase());

      guardarYFlushValidar(false);
      const creacion = http.expectOne(
        (r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'),
      );
      expect((creacion.request.body as Record<string, unknown>)['cedula']).toBe('1012345678');
      creacion.flush({ id: 55, cedula: '1012345678', codigoUnico: '1012345678_20250110' });
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/55/soportes'))
        .flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({ id: 55, cedula: '1012345678', soportesCargados: ['INCAPACIDAD_MEDICA'] });
      expect(comp.idEfectivo()).toBe(55);
      expect(comp.archivos()['INCAPACIDAD_MEDICA']?.estado).toBe('cargado');
    }

    beforeEach(() => {
      resolverCargaInicial();
    });

    it('persona A con el formato de Salud Total generado: al elegir a B no queda ningun soporte ni el id', () => {
      elegir(PERSONA_A, DATOS_A);
      // "Diligenciar en linea" deja adjunto el PDF con los datos de A.
      const cierre = new Subject<File | undefined>();
      espiarDialogoSaludTotal(cierre);
      comp.abrirFormularioSaludTotal();
      cierre.next(pdfFormato('1012345678'));
      elegirPdf('INCAPACIDAD_MEDICA', 'incapacidad-de-ana.pdf');
      expect(Object.keys(comp.archivos()).sort()).toEqual([
        'FORMULARIO_SALUD_TOTAL',
        'INCAPACIDAD_MEDICA',
      ]);
      const urls = Object.values(comp.archivos()).map((a) => a?.urlPrevia ?? '');
      expect(urls.every((u) => u.startsWith('blob:'))).toBeTrue();
      const liberar = spyOn(URL, 'revokeObjectURL').and.callThrough();

      comp.alSeleccionarEmpleado(PERSONA_B);

      // Antes incluso de que conteste contratacion ya no queda nada de A.
      expect(comp.archivos()).toEqual({});
      expect(comp.tiposCargados()).toEqual([]);
      expect(comp.idEfectivo()).toBeNull();
      expect(comp.validacion()).toBeNull();
      expect(comp.prorrogaOrigen()).toBeNull();
      for (const url of urls) expect(liberar).toHaveBeenCalledWith(url);
      expect(personal().numeroDocumento).toBe('52987654');
      expect(personal().primerNombre).toBe('');

      http.expectOne(esContratacionDe('52987654')).flush(DATOS_B);
      expect(personal().primerApellido).toBe('ROJAS');
      expect(personal().primerNombre).toBe('BEATRIZ');
      expect(comp.archivos()).toEqual({});
    });

    it('limpiar el buscador tambien suelta los soportes y el formato de la persona anterior', () => {
      elegir(PERSONA_A, DATOS_A);
      elegirPdf('FORMULARIO_SALUD_TOTAL', 'formato-salud-total-1012345678.pdf');
      elegirPdf('INCAPACIDAD_MEDICA');
      const liberar = spyOn(URL, 'revokeObjectURL').and.callThrough();

      comp.alLimpiarEmpleado();

      expect(comp.archivos()).toEqual({});
      expect(comp.idEfectivo()).toBeNull();
      expect(liberar).toHaveBeenCalledTimes(2);
      expect(personal().numeroDocumento).toBe('');
    });

    it('si contratacion falla para B (500 o 404), el nombre y el contacto quedan VACIOS, nunca los de A', () => {
      for (const estado of [500, 404]) {
        elegir(PERSONA_A, DATOS_A);
        expect(personal().primerNombre).withContext(`A antes del ${estado}`).toBe('ANA');
        expect(personal().celular).toBe('3001234567');

        comp.alSeleccionarEmpleado(PERSONA_B);
        http
          .expectOne(esContratacionDe('52987654'))
          .flush({ error: 'fallo' }, { status: estado, statusText: 'Error' });

        const p = personal();
        const vacios = [
          'primerApellido',
          'segundoApellido',
          'primerNombre',
          'segundoNombre',
          'sexo',
          'celular',
          'whatsapp',
          'correo',
        ] as const;
        for (const campo of vacios) {
          expect(p[campo]).withContext(`${campo} tras el ${estado}`).toBe('');
        }
        expect(p.fechaNacimiento).withContext(`fechaNacimiento tras el ${estado}`).toBeNull();
        expect(comp.nombreUnificado()).toBe('');
        expect(comp.edad()).toBeNull();
        // Lo que SI trae la fila del buscador de B si queda.
        expect(p.numeroDocumento).toBe('52987654');
        expect(p.numeroContrato).toBe('K-77');
        expect(comp.errorPersona()).not.toBe('');
        expect(comp.cargandoPersona()).toBeFalse();
      }
    });

    it('"Diligenciar en linea" queda bloqueado mientras carga contratacion', () => {
      elegir(PERSONA_A, DATOS_A);
      // La tarjeta del formulario de Salud Total la dicta la validacion del backend: se pone
      // directamente (sin fakeAsync: pintar la tarjeta deja temporizadores periodicos).
      const conFormulario = validacionBase();
      conFormulario.soportes = [
        ...conFormulario.soportes,
        {
          tipo: 'FORMULARIO_SALUD_TOTAL',
          etiqueta: 'Formulario Salud Total',
          visible: true,
          obligatorio: true,
          cargado: false,
        },
      ];
      comp.validacion.set(conFormulario);
      fixture.detectChanges();
      const boton = (): HTMLButtonElement | null =>
        (fixture.nativeElement as HTMLElement).querySelector('button.reg-btn-diligenciar');
      expect(boton()).not.toBeNull();
      expect(boton()?.disabled).toBeFalse();

      const abrir = espiarDialogoSaludTotal(new Subject<File | undefined>());
      // Se vuelve a consultar a la MISMA persona: la tarjeta sigue ahi, pero esta cargando.
      comp.reintentarPersona();
      fixture.detectChanges();
      expect(comp.cargandoPersona()).toBeTrue();
      expect(boton()?.disabled).toBeTrue();
      // Y aunque se invoque por otra via, no abre el dialogo.
      comp.abrirFormularioSaludTotal();
      expect(abrir).not.toHaveBeenCalled();

      http.expectOne(esContratacionDe('1012345678')).flush(DATOS_A);
      fixture.detectChanges();
      expect(boton()?.disabled).toBeFalse();
      comp.abrirFormularioSaludTotal();
      expect(abrir).toHaveBeenCalledTimes(1);
    });

    it('si la persona cambia con el dialogo de Salud Total abierto, el PDF no se adjunta', () => {
      elegir(PERSONA_A, DATOS_A);
      const cierre = new Subject<File | undefined>();
      espiarDialogoSaludTotal(cierre);
      comp.abrirFormularioSaludTotal();

      elegir(PERSONA_B, DATOS_B);
      cierre.next(pdfFormato('1012345678'));

      expect(comp.archivos()['FORMULARIO_SALUD_TOTAL']).toBeUndefined();
      expect(comp.errorArchivo()).toContain('otro trabajador');
    });

    it('un formato de Salud Total diligenciado para OTRA cedula no se adjunta; el de la misma si; otros nombres no se juzgan', () => {
      elegir(PERSONA_A, DATOS_A);

      elegirPdf('FORMULARIO_SALUD_TOTAL', 'formato-salud-total-52987654.pdf');
      expect(comp.archivos()['FORMULARIO_SALUD_TOTAL']).toBeUndefined();
      expect(comp.errorArchivo()).toContain('52987654');
      expect(comp.errorArchivo()).toContain('1012345678');
      expect(comp.errorArchivo()).toContain('No se adjunto');

      // El mismo documento (el navegador le anade " (1)" al descargarlo otra vez).
      elegirPdf('FORMULARIO_SALUD_TOTAL', 'formato-salud-total-1012345678 (1).pdf');
      expect(comp.archivos()['FORMULARIO_SALUD_TOTAL']?.nombre).toBe(
        'formato-salud-total-1012345678 (1).pdf',
      );
      expect(comp.errorArchivo()).toBe('');

      // Un escaneo con digitos en el nombre NO es un formato generado: se acepta sin juzgarlo.
      elegirPdf('FORMULARIO_SALUD_TOTAL', 'escaneo 20261111 52987654.pdf');
      expect(comp.archivos()['FORMULARIO_SALUD_TOTAL']?.nombre).toBe('escaneo 20261111 52987654.pdf');
      expect(comp.errorArchivo()).toBe('');

      // Y la salvaguarda es solo del formulario de Salud Total.
      elegirPdf('HISTORIAL_CLINICO', 'formato-salud-total-52987654.pdf');
      expect(comp.archivos()['HISTORIAL_CLINICO']).toBeDefined();
    });

    it('documentoDeFormatoSaludTotal solo reconoce el nombre que genera la pantalla', () => {
      expect(documentoDeFormatoSaludTotal('formato-salud-total-1012345678.pdf')).toBe('1012345678');
      expect(documentoDeFormatoSaludTotal('Formato Salud Total X1234567 (2).PDF')).toBe('1234567');
      expect(documentoDeFormatoSaludTotal('formato_salud_total_1.012.345.678.pdf')).toBe('1012345678');
      // El formato en blanco, el generado sin cedula, una version, un ano y otros nombres: de nadie.
      expect(documentoDeFormatoSaludTotal('formato-salud-total-descarte.pdf')).toBeNull();
      expect(documentoDeFormatoSaludTotal('formato-salud-total-trabajador.pdf')).toBeNull();
      expect(documentoDeFormatoSaludTotal('formato-salud-total-2.pdf')).toBeNull();
      expect(documentoDeFormatoSaludTotal('formato-salud-total-2026.pdf')).toBeNull();
      expect(documentoDeFormatoSaludTotal('incapacidad 1012345678.pdf')).toBeNull();
      expect(documentoDeFormatoSaludTotal(null)).toBeNull();
      expect(normalizarDocumento(' x 1.012.345-678 ')).toBe('1012345678');
      expect(normalizarDocumento(null)).toBe('');
    });

    it('el mismo numero como CC y como PPT son dos personas; otra grafia del mismo tipo, la misma', () => {
      elegir(PERSONA_A, DATOS_A);
      elegirPdf('INCAPACIDAD_MEDICA');

      // "C.C" es CC: la misma persona, no se suelta nada.
      elegir({ ...PERSONA_A, tipoDocumento: 'C.C', tipoDocumentoCanonico: 'CC' }, DATOS_A);
      expect(comp.archivos()['INCAPACIDAD_MEDICA']).toBeDefined();

      // La ficha PPT con el mismo numero es OTRA persona para la EPS.
      comp.alSeleccionarEmpleado({
        ...PERSONA_A,
        nombreCompleto: 'OTRA PERSONA CON PPT',
        tipoDocumento: 'PPT',
        tipoDocumentoCanonico: 'PPT',
        candidatoId: 777,
      });
      expect(comp.archivos()).toEqual({});
      const req = http.expectOne(esContratacionDe('1012345678'));
      expect(req.request.params.get('candidato_id')).toBe('777');
      expect(req.request.params.get('tipo')).toBe('PPT');
      req.flush({
        ...DATOS_A,
        datos_basicos: { ...DATOS_A.datos_basicos, tipodedocumento: 'PPT' },
      });
      expect(personal().tipoDocumento).toBe('PPT');
    });

    it('pide contratacion por la FICHA elegida: candidato_id y tipo canonico (INC-2)', () => {
      comp.alSeleccionarEmpleado(PERSONA_A);
      const conFicha = http.expectOne(esContratacionDe('1012345678'));
      expect(conFicha.request.params.get('candidato_id')).toBe('501');
      expect(conFicha.request.params.get('tipo')).toBe('CC');
      conFicha.flush(DATOS_A);

      // Fila sin ficha ni canonico: el tipo sale del crudo y `candidato_id` no viaja.
      comp.alSeleccionarEmpleado({
        ...PERSONA_B,
        candidatoId: null,
        tipoDocumentoCanonico: null,
        tipoDocumento: 'P.P.T',
      });
      const sinFicha = http.expectOne(esContratacionDe('52987654'));
      expect(sinFicha.request.params.has('candidato_id')).toBeFalse();
      expect(sinFicha.request.params.get('tipo')).toBe('PPT');
      sinFicha.flush(DATOS_B);
    });

    it('cinturon al guardar: un formato de Salud Total de otra cedula bloquea el guardado', () => {
      elegir(PERSONA_A, DATOS_A);
      elegirPdf('FORMULARIO_SALUD_TOTAL', 'formato-salud-total-1012345678.pdf');
      // Modo manual: el numero se corrige a mano, sin pasar por el buscador.
      comp.form.controls.personal.controls.numeroDocumento.setValue('52987654');

      comp.guardar(false);

      expect(comp.errorGuardado()).toContain('diligenciado para el documento 1012345678');
      expect(comp.errorGuardado()).toContain('No se guardo nada');
      http.expectNone(esValidar);
      http.expectNone((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'));
    });

    it('tras guardar a A, elegir a B y guardar CREA otra incapacidad: nunca PUT sobre la de A', fakeAsync(() => {
      guardarA();

      elegir(PERSONA_B, DATOS_B);
      expect(comp.idEfectivo()).toBeNull();
      expect(comp.resultado()).toBeNull();
      expect(comp.archivos()).toEqual({});
      expect(comp.etiquetaGuardar()).toBe('Guardar como Recibida');
      // P1 (lote L-2): lo digitado de la incapacidad de A tampoco se queda; se llena lo de B.
      expect(comp.form.controls.incapacidad.getRawValue().codigoDiagnostico).toBe('');
      completarIncapacidad();
      tick(400);
      for (const req of http.match(esValidar)) req.flush(validacionBase());

      elegirPdf('INCAPACIDAD_MEDICA', 'incapacidad-de-beatriz.pdf');
      tick(400);
      for (const req of http.match(esValidar)) req.flush(validacionBase());

      guardarYFlushValidar(false);
      http.expectNone((r) => r.method === 'PUT');
      const creacion = http.expectOne(
        (r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'),
      );
      expect((creacion.request.body as Record<string, unknown>)['cedula']).toBe('52987654');
      expect((creacion.request.body as Record<string, unknown>)['primerApellido']).toBe('ROJAS');
      creacion.flush({ id: 56, cedula: '52987654' });
      const subida = http.expectOne(
        (r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/56/soportes'),
      );
      expect(((subida.request.body as FormData).get('file') as File).name).toBe(
        'incapacidad-de-beatriz.pdf',
      );
      subida.flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/56'))
        .flush({ id: 56, cedula: '52987654', soportesCargados: ['INCAPACIDAD_MEDICA'] });
      // Nada volvio a tocar la incapacidad de A.
      http.expectNone((r) => r.url.includes('/Incapacidades/v2/55'));
      expect(comp.idEfectivo()).toBe(56);
      flush();
    }));

    it('tras guardar a A, re-elegir a la MISMA persona no suelta nada y el siguiente Guardar actualiza (PUT)', fakeAsync(() => {
      guardarA();

      // La misma identidad aunque la fila traiga el tipo con otra grafia.
      elegir({ ...PERSONA_A, tipoDocumento: 'C.C.', tipoDocumentoCanonico: null }, DATOS_A);
      expect(comp.idEfectivo()).toBe(55);
      expect(comp.archivos()['INCAPACIDAD_MEDICA']?.estado).toBe('cargado');
      tick(400);
      for (const req of http.match(esValidar)) req.flush(validacionBase());

      guardarYFlushValidar(false);
      http.expectNone((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'));
      const segunda = http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/55'));
      expect(segunda.request.method).toBe('PUT');
      segunda.flush({ id: 55, cedula: '1012345678' });
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/55/soportes'))
        .flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({ id: 55, cedula: '1012345678', soportesCargados: ['INCAPACIDAD_MEDICA'] });
      flush();
    }));

    it('cinturon al guardar: si el documento ya no es el de la incapacidad creada no hay PUT y se avisa que sera NUEVA', fakeAsync(() => {
      guardarA();
      // Modo manual: el numero se cambia a mano despues de guardar, sin pasar por el buscador.
      comp.form.controls.personal.controls.numeroDocumento.setValue('52987654');

      comp.guardar(false);

      expect(comp.errorGuardado()).toContain('NUEVA');
      expect(comp.idEfectivo()).toBeNull();
      expect(comp.resultado()).toBeNull();
      expect(comp.archivos()).toEqual({});
      http.expectNone((r) => r.method === 'PUT');
      http.expectNone((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'));
      // P1 (lote L-2): los datos de la incapacidad guardada para A tampoco se quedan, asi que no
      // hay nada que validar hasta que se llenen los de la persona nueva.
      const bloque = comp.form.controls.incapacidad.getRawValue();
      expect(bloque.tipoIncapacidad).toBeFalsy();
      expect(bloque.fechaInicio).toBeNull();
      expect(bloque.eps).toBe('');
      tick(400);
      http.expectNone(esValidar);
      expect(comp.validacion()).toBeNull();

      // Al completarlos, la validacion en vivo se pide para la persona que quedo en pantalla.
      completarIncapacidad();
      tick(400);
      const revalidacion = http.match(esValidar);
      expect(revalidacion.length).toBe(1);
      expect((revalidacion[0].request.body as Record<string, unknown>)['cedula']).toBe('52987654');
      revalidacion[0].flush(validacionBase());
      flush();
    }));

    it('la validacion de la persona anterior que llega tarde se descarta', fakeAsync(() => {
      elegir(PERSONA_A, DATOS_A);
      completarIncapacidad();
      tick(400);
      const deA = http.expectOne(esValidar);

      // Cambia la persona con la validacion de A todavia en vuelo.
      elegir(PERSONA_B, DATOS_B);
      if (!deA.cancelled) deA.flush(validacionBase({ dias: 99 }));
      expect(comp.validacion()).toBeNull();

      completarIncapacidad();
      tick(400);
      const deB = http.expectOne(esValidar);
      expect((deB.request.body as Record<string, unknown>)['cedula']).toBe('52987654');
      deB.flush(validacionBase({ dias: 3 }));
      expect(comp.validacion()?.dias).toBe(3);
      flush();
    }));

    it('en edicion, re-elegir o limpiar a la persona de la incapacidad conserva sus soportes; OTRA persona no se acepta (P2)', () => {
      comp.idEdicion.set(9);
      comp['aplicarIncapacidadExistente']({
        id: 9,
        cedula: '1012345678',
        tipoDocumento: 'C.C',
        nombreCompleto: 'LOPEZ DIAZ ANA MARIA',
        soportesCargados: SOPORTES_EN_SERVIDOR,
      });
      const carga = http.expectOne(esContratacionDe('1012345678'));
      // En edicion no hay ficha: viaja solo el tipo guardado en la incapacidad.
      expect(carga.request.params.has('candidato_id')).toBeFalse();
      expect(carga.request.params.get('tipo')).toBe('CC');
      carga.flush(DATOS_A);
      expect(comp.tiposCargados()).toEqual(SOPORTES_EN_SERVIDOR);

      // La misma persona elegida a mano: nada se reinicia.
      elegir(PERSONA_A, DATOS_A);
      expect(comp.tiposCargados()).toEqual(SOPORTES_EN_SERVIDOR);

      // Otra persona: en edicion NO se cambia de trabajador. Ni se consulta contratacion de B ni
      // cambia nada de lo que hay en pantalla; queda el aviso.
      elegirPdf('FURAT', 'furat-pendiente.pdf');
      comp.alSeleccionarEmpleado(PERSONA_B);
      http.expectNone(esContratacionDe('52987654'));
      expect(comp.errorPersona()).toContain('no se puede cambiar de trabajador');
      expect(comp.errorPersona()).toContain('1012345678');
      expect(personal().numeroDocumento).toBe('1012345678');
      expect(personal().primerNombre).toBe('ANA');
      expect(comp.archivos()['FURAT']).toBeDefined();
      expect(comp.tiposCargados()).toContain('INCAPACIDAD_MEDICA');
      expect(comp.idEfectivo()).toBe(9);

      // Limpiar (via programatica: en edicion el buscador esta deshabilitado) suelta lo local, no
      // lo que el servidor tiene para ese id; y los datos de la incapacidad editada se conservan.
      completarIncapacidad();
      comp.alLimpiarEmpleado();
      expect(comp.archivos()).toEqual({});
      expect(comp.tiposCargados()).toEqual(SOPORTES_EN_SERVIDOR);
      expect(comp.idEfectivo()).toBe(9);
      expect(comp.form.controls.incapacidad.getRawValue().codigoDiagnostico).toBe('J00');

      // De vuelta a la persona de la incapacidad: sigue lo que el servidor tiene de ella.
      elegir(PERSONA_A, DATOS_A);
      expect(comp.tiposCargados()).toEqual(SOPORTES_EN_SERVIDOR);
    });

    it('en edicion el buscador y el tipo de documento estan deshabilitados; en alta, solo mientras se guarda (P2/P3)', fakeAsync(() => {
      const buscador = (): { deshabilitado: () => boolean } =>
        fixture.debugElement.query(By.css('app-buscador-remoto')).componentInstance;

      // Alta con el tipo escogido: se puede buscar.
      comp.alCambiarTipoBusqueda('CC');
      fixture.detectChanges();
      expect(buscador().deshabilitado()).toBeFalse();

      // Mientras el guardado esta en vuelo, no se cambia de persona.
      elegir(PERSONA_A, DATOS_A);
      completarIncapacidad();
      tick(400);
      for (const req of http.match(esValidar)) req.flush(validacionBase());
      elegirPdf('INCAPACIDAD_MEDICA', 'incapacidad-de-ana.pdf');
      tick(400);
      for (const req of http.match(esValidar)) req.flush(validacionBase());
      guardarYFlushValidar(false);
      const creacion = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'));
      fixture.detectChanges();
      expect(comp.guardando()).toBeTrue();
      expect(buscador().deshabilitado()).toBeTrue();

      creacion.flush({ id: 55, cedula: '1012345678' });
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/55/soportes'))
        .flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({ id: 55, cedula: '1012345678', soportesCargados: ['INCAPACIDAD_MEDICA'] });
      fixture.detectChanges();
      expect(comp.guardando()).toBeFalse();
      expect(buscador().deshabilitado()).toBeFalse();

      // En edicion queda deshabilitado siempre.
      comp.idEdicion.set(9);
      fixture.detectChanges();
      expect(buscador().deshabilitado()).toBeTrue();
      flush();
    }));

    it('en edicion, cambiar a mano el documento bloquea el guardado: no hay PUT con la cedula de otra persona (P2)', () => {
      comp.idEdicion.set(9);
      comp['aplicarIncapacidadExistente']({
        id: 9,
        cedula: '1012345678',
        tipoDocumento: 'CC',
        nombreCompleto: 'LOPEZ DIAZ ANA MARIA',
        soportesCargados: SOPORTES_EN_SERVIDOR,
      });
      http.expectOne(esContratacionDe('1012345678')).flush(DATOS_A);
      completarIncapacidad();
      comp.form.controls.personal.controls.numeroDocumento.setValue('52987654');

      comp.guardar(false);

      expect(comp.errorGuardado()).toContain('no se puede cambiar de trabajador');
      expect(comp.errorGuardado()).toContain('No se guardo nada');
      http.expectNone(esValidar);
      http.expectNone((r) => r.method === 'PUT');
      http.expectNone((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'));
      // Nada se solto: la incapacidad sigue siendo la 9 con sus soportes.
      expect(comp.idEfectivo()).toBe(9);
      expect(comp.tiposCargados()).toEqual(SOPORTES_EN_SERVIDOR);

      // Con el documento de vuelta al de la incapacidad, el guardado ya no se frena por esto.
      comp.form.controls.personal.controls.numeroDocumento.setValue('1012345678');
      comp.guardar(false);
      expect(comp.errorGuardado()).not.toContain('no se puede cambiar de trabajador');
      for (const req of http.match(esValidar)) req.flush(validacionBase());
      for (const req of http.match((r) => r.method === 'PUT' && r.url.endsWith('/Incapacidades/v2/9'))) {
        req.flush({ id: 9, cedula: '1012345678', soportesCargados: SOPORTES_EN_SERVIDOR });
      }
    });

    it('P1: tras guardar a A, elegir a B vacia tambien la incapacidad (tipo, fechas, diagnostico, IPS, observaciones) y la EPS se siembra con la de B', fakeAsync(() => {
      guardarA();
      comp.form.controls.incapacidad.patchValue({
        nitIps: '900123',
        nombreIps: 'CLINICA DE ANA',
        numeroIncapacidad: 'N-1',
        observaciones: 'Reposo de Ana',
      });
      expect(comp.form.controls.incapacidad.getRawValue().eps).toBe('NUEVA EPS');

      comp.alSeleccionarEmpleado({ ...PERSONA_B, eps: 'SANITAS' });

      const bloque = comp.form.controls.incapacidad.getRawValue();
      expect(bloque.tipoIncapacidad).toBeFalsy();
      expect(bloque.fechaInicio).toBeNull();
      expect(bloque.fechaFin).toBeNull();
      expect(bloque.codigoDiagnostico).toBe('');
      expect(bloque.eps).toBe('');
      expect(bloque.nitIps).toBe('');
      expect(bloque.nombreIps).toBe('');
      expect(bloque.numeroIncapacidad).toBe('');
      expect(bloque.observaciones).toBe('');
      // El estado del documento vuelve al inicial del catalogo, como en un formulario limpio.
      expect(bloque.estadoDocumento).toBeTruthy();

      http.expectOne(esContratacionDe('52987654')).flush({
        ...DATOS_B,
        contratacion: { ...DATOS_B.contratacion, nombre_eps_afiliada: 'SANITAS' },
      });
      // La EPS de la incapacidad arranca con la de afiliacion de B, no con la de A.
      expect(comp.form.controls.incapacidad.getRawValue().eps).not.toBe('NUEVA EPS');
      tick(400);
      http.expectNone(esValidar);
      flush();
    }));

    it('P1: limpiar el buscador con una persona cargada tambien vacia la incapacidad; lo digitado ANTES de buscar a alguien se conserva', () => {
      // Sin persona: se llena la incapacidad primero y despues se busca al trabajador.
      completarIncapacidad();
      comp.alSeleccionarEmpleado(PERSONA_A);
      http.expectOne(esContratacionDe('1012345678')).flush(DATOS_A);
      expect(comp.form.controls.incapacidad.getRawValue().codigoDiagnostico).toBe('J00');
      for (const req of http.match(esValidar)) req.flush(validacionBase());

      // Con A cargada, soltarla se lleva tambien su incapacidad.
      comp.alLimpiarEmpleado();
      const bloque = comp.form.controls.incapacidad.getRawValue();
      expect(bloque.codigoDiagnostico).toBe('');
      expect(bloque.fechaInicio).toBeNull();
      expect(bloque.eps).toBe('');
    });

    it('P3: limpiar el buscador cancela la consulta de contratacion en vuelo; su respuesta no llena el formulario', () => {
      comp.alSeleccionarEmpleado(PERSONA_A);
      const enVuelo = http.expectOne(esContratacionDe('1012345678'));
      expect(comp.cargandoPersona()).toBeTrue();

      comp.alLimpiarEmpleado();

      expect(enVuelo.cancelled).toBeTrue();
      expect(comp.cargandoPersona()).toBeFalse();
      expect(comp.empleado()).toBeNull();
      expect(personal().numeroDocumento).toBe('');
      expect(personal().primerNombre).toBe('');
    });

    it('P3: la respuesta tardia de "Reintentar soporte" de A no toca el archivo ni los soportes de B', fakeAsync(() => {
      // A queda guardada con su soporte en error (la subida fallo).
      elegir(PERSONA_A, DATOS_A);
      completarIncapacidad();
      tick(400);
      for (const req of http.match(esValidar)) req.flush(validacionBase());
      elegirPdf('INCAPACIDAD_MEDICA', 'incapacidad-de-ana.pdf');
      tick(400);
      for (const req of http.match(esValidar)) req.flush(validacionBase());
      guardarYFlushValidar(false);
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'))
        .flush({ id: 55, cedula: '1012345678' });
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/55/soportes'))
        .flush({ error: 'fallo' }, { status: 500, statusText: 'Error' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({ id: 55, cedula: '1012345678', soportesCargados: [] });
      expect(comp.archivos()['INCAPACIDAD_MEDICA']?.estado).toBe('error');

      // Reintenta y, con la subida en vuelo, pasa a la persona B y adjunta SU soporte.
      comp.reintentarSoporte('INCAPACIDAD_MEDICA');
      const reintento = http.expectOne(
        (r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/55/soportes'),
      );
      elegir(PERSONA_B, DATOS_B);
      elegirPdf('INCAPACIDAD_MEDICA', 'incapacidad-de-beatriz.pdf');
      expect(comp.archivos()['INCAPACIDAD_MEDICA']?.estado).toBe('pendiente');

      // Llega tarde la respuesta de A (subida + relectura de la incapacidad 55).
      reintento.flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });
      for (const req of http.match((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))) {
        req.flush({ id: 55, cedula: '1012345678', soportesCargados: ['INCAPACIDAD_MEDICA', 'HISTORIAL_CLINICO'] });
      }

      // El archivo de B sigue PENDIENTE (si quedara "cargado" no se subiria al guardar) y no se
      // le pintan los soportes de la incapacidad de A.
      expect(comp.archivos()['INCAPACIDAD_MEDICA']?.estado).toBe('pendiente');
      expect(comp.archivos()['INCAPACIDAD_MEDICA']?.nombre).toBe('incapacidad-de-beatriz.pdf');
      expect(comp.tiposCargados()).toEqual(['INCAPACIDAD_MEDICA']);
      expect(comp.idEfectivo()).toBeNull();
      expect(comp.resultado()).toBeNull();
      flush();
    }));

    it('P3: si el documento cambia a mano mientras se guarda, la incapacidad de A queda guardada pero la pantalla no se ata a ella', fakeAsync(() => {
      elegir(PERSONA_A, DATOS_A);
      completarIncapacidad();
      tick(400);
      for (const req of http.match(esValidar)) req.flush(validacionBase());
      elegirPdf('INCAPACIDAD_MEDICA', 'incapacidad-de-ana.pdf');
      tick(400);
      for (const req of http.match(esValidar)) req.flush(validacionBase());
      guardarYFlushValidar(false);
      const creacion = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2'));
      expect((creacion.request.body as Record<string, unknown>)['cedula']).toBe('1012345678');

      // Con el guardado en vuelo se cambia el numero a mano (el buscador esta bloqueado).
      comp.form.controls.personal.controls.numeroDocumento.setValue('52987654');

      creacion.flush({ id: 55, cedula: '1012345678' });
      http
        .expectOne((r) => r.method === 'POST' && r.url.endsWith('/Incapacidades/v2/55/soportes'))
        .flush(soporteSubido('INCAPACIDAD_MEDICA'), { status: 201, statusText: 'Created' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({ id: 55, cedula: '1012345678', soportesCargados: ['INCAPACIDAD_MEDICA'] });

      // Se aviso de que A quedo guardada, pero nada de A queda en la pantalla de la otra persona.
      expect(ventanaSwal).toHaveBeenCalled();
      expect(comp.errorGuardado()).toContain('quedo guardada');
      expect(comp.errorGuardado()).toContain('1012345678');
      expect(comp.idEfectivo()).toBeNull();
      expect(comp.resultado()).toBeNull();
      expect(comp.archivos()).toEqual({});
      expect(comp.tiposCargados()).toEqual([]);
      expect(comp.guardando()).toBeFalse();
      tick(400);
      for (const req of http.match(esValidar)) req.flush(validacionBase());
      flush();
    }));

    it('el nombre del formato de Salud Total: guion o sufijo tras el documento no rechazan en falso; una fecha con separadores no es un documento', () => {
      expect(documentoDeFormatoSaludTotal('formato-salud-total-1234567-8.pdf')).toBe('12345678');
      expect(documentoDeFormatoSaludTotal('formato-salud-total-1012345678-firmado.pdf')).toBe('1012345678');
      expect(documentoDeFormatoSaludTotal('formato-salud-total-1012345678 2026-11-11.pdf')).toBe('1012345678');
      expect(documentoDeFormatoSaludTotal('formato-salud-total-X 1234567.pdf')).toBe('1234567');
      expect(documentoDeFormatoSaludTotal('formato salud total 11-11-2026.pdf')).toBeNull();
      expect(documentoDeFormatoSaludTotal('formato-salud-total-2026-11-11.pdf')).toBeNull();
      // Limite conocido: ocho digitos seguidos se leen como documento (una cedula puede tener esa forma).
      expect(documentoDeFormatoSaludTotal('formato-salud-total-20261111.pdf')).toBe('20261111');

      elegir(PERSONA_A, DATOS_A);
      elegirPdf('FORMULARIO_SALUD_TOTAL', 'formato-salud-total-1012345678-firmado.pdf');
      expect(comp.archivos()['FORMULARIO_SALUD_TOTAL']).toBeDefined();
      expect(comp.errorArchivo()).toBe('');
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────

/** `true` si hoy es anterior al cumpleanos del ano en curso. */
function esAntesDelCumple(mesCero: number, dia: number): boolean {
  const hoy = new Date();
  if (hoy.getMonth() < mesCero) return true;
  return hoy.getMonth() === mesCero && hoy.getDate() < dia;
}

/** `SoporteResponse` que devuelve `POST /Incapacidades/v2/{id}/soportes`. */
function soporteSubido(tipo: TipoSoporte): SoporteIncapacidad {
  return {
    id: 1,
    incapacidadId: 55,
    tipo,
    tipoEtiqueta: 'Incapacidad',
    nombreArchivo: 'inc.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 12,
    sha256: 'a'.repeat(64),
    documentId: 900,
    fileUrl: '/media/incapacidades/inc.pdf',
    versionNumber: 1,
    subidoPor: 'admin@nova-col.com',
    subidoEn: '2026-08-04T10:00:00Z',
    estado: 'SINCRONIZADO',
  };
}

/** Simula el `(change)` de un `<input type="file">`. */
function eventoDeArchivo(archivo: File): Event {
  const input = document.createElement('input');
  input.type = 'file';
  Object.defineProperty(input, 'files', { value: [archivo], configurable: true });
  return { target: input } as unknown as Event;
}

describe('RegistroIncapacidadComponent · nivel 1 (reunion 2026-10-20)', () => {
  let fixture: ComponentFixture<RegistroIncapacidadComponent>;
  let comp: RegistroIncapacidadComponent;
  let http: HttpTestingController;

  beforeEach(async () => {
    localStorage.setItem(
      'user',
      JSON.stringify({
        id: 'u-9',
        email: 'gmonteverde.ts@gmail.com',
        datos_basicos: { nombres: 'CESAR', apellidos: 'CAMPOS' },
        sede: { id: 3, nombre: 'CHIA' },
        rol: { id: 9, nombre: 'COORDINADOR' },
        roles: [{ nombre: 'COORDINADOR' }, { nombre: 'SALUD-N1-SUBE' }, { nombre: 'SALUD-ALCANCE-ANDES-MONTEVERDE' }],
      }),
    );
    localStorage.setItem('token', 'Bearer token-de-prueba');
    await TestBed.configureTestingModule({
      imports: [RegistroIncapacidadComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(RegistroIncapacidadComponent);
    comp = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    await fixture.whenStable();
    http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/catalogos')).flush(CATALOGOS);
    http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/eps-matriz')).flush([]);
    fixture.detectChanges();
  });

  afterEach(() => {
    localStorage.removeItem('user');
    localStorage.removeItem('token');
  });

  function etiquetas(): string[] {
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('mat-label')).map(
      (l) => (l.textContent ?? '').trim(),
    );
  }

  it('usa el formulario simplificado: nombre en un solo campo, sin edad, sexo, fondo, documento ni panel', () => {
    expect(comp.simplificado).toBeTrue();
    const e = etiquetas();
    expect(e).toContain('Apellidos y nombres');
    for (const oculto of ['Primer apellido', 'Primer nombre', 'Numero de documento', 'Fondo de pensiones', 'Sexo']) {
      expect(e).not.toContain(oculto);
    }
    const html = fixture.nativeElement as HTMLElement;
    expect(html.querySelector('.reg-panel')).toBeNull();
    expect(html.querySelector('.reg-layout--sin-panel')).not.toBeNull();
    expect(html.querySelector('.reg-calculado--edad')).toBeNull();
    // Lo que si queda: contacto, EPS/ARL y los datos de la incapacidad.
    expect(e).toContain('Celular');
    expect(e).toContain('Tipo de incapacidad');
  });

  it('lo escrito en el campo unico se reparte en los cuatro campos, apellidos primero', () => {
    comp.alCambiarNombreUnificado('quintero ramirez luisa fernanda');
    const p = comp.form.controls.personal.getRawValue();
    expect([p.primerApellido, p.segundoApellido, p.primerNombre, p.segundoNombre]).toEqual([
      'QUINTERO',
      'RAMIREZ',
      'LUISA',
      'FERNANDA',
    ]);
    expect(comp.nombreUnificado()).toBe('QUINTERO RAMIREZ LUISA FERNANDA');
  });

  it('la simulación de la guía limpia, bloquea Guardar y al terminar muestra el radicado de ejemplo', async () => {
    const ventana = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true } as never));
    const limpiar = spyOn(comp, 'limpiar').and.callThrough();
    const orden = (detail: object): boolean => document.dispatchEvent(new CustomEvent('tuapo-guia', { detail }));

    // Una orden para otra pantalla no le toca.
    orden({ accion: 'inicio-simulacion', pantalla: 'consulta' });
    expect(comp.simulando()).toBeFalse();

    orden({ accion: 'inicio-simulacion', pantalla: 'registro' });
    expect(comp.simulando()).toBeTrue();
    expect(limpiar).toHaveBeenCalledTimes(1);
    comp.guardar(false);
    expect(comp.errorGuardado()).toContain('simulación');
    http.expectNone((r) => r.url.endsWith('/Incapacidades/v2/validar'));
    http.expectNone((r) => r.url.endsWith('/Incapacidades/v2'));

    orden({ accion: 'fin-simulacion', pantalla: 'registro', completado: true });
    expect(comp.simulando()).toBeFalse();
    expect(ventana).toHaveBeenCalledTimes(1);
    const config = ventana.calls.mostRecent().args[0] as { title?: string; html?: string };
    expect(config.title).toContain('Ejemplo');
    expect(config.html).toContain('APFPR001');
    expect(config.html).toContain('no se guardó nada');
    await fixture.whenStable();
    expect(limpiar).toHaveBeenCalledTimes(2);

    // Si la persona sale a mitad de camino, solo se limpia (sin ventana).
    orden({ accion: 'inicio-simulacion', pantalla: 'registro' });
    orden({ accion: 'fin-simulacion', pantalla: 'registro', completado: false });
    await fixture.whenStable();
    expect(ventana).toHaveBeenCalledTimes(1);
    expect(comp.simulando()).toBeFalse();
  });

  it('avisa que el usuario solo trabaja con su finca', () => {
    expect(comp.alcanceFinca).toBe('Andes y Monteverde');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Tu usuario trabaja solo con Andes y Monteverde');
  });
});

// ── INC-3 (2026-11-11): los niveles 1 y 2 NO eliminan un soporte ya cargado ──
// El boton se oculta, `quitarArchivo` no hace nada aunque se invoque y ms-hr responde 403.
// Nivel 3, "todos" y los usuarios sin rol de Salud siguen pudiendo, igual que antes.

describe('RegistroIncapacidadComponent · quitar soportes por nivel de Salud (INC-3)', () => {
  let fixture: ComponentFixture<RegistroIncapacidadComponent>;
  let comp: RegistroIncapacidadComponent;
  let http: HttpTestingController;

  async function montar(roles: string[]): Promise<void> {
    localStorage.setItem(
      'user',
      JSON.stringify({
        id: 'u-7',
        email: 'salud@nova-col.com',
        datos_basicos: { nombres: 'LAURA', apellidos: 'MEJIA' },
        sede: { id: 3, nombre: 'CHIA' },
        rol: { id: 9, nombre: roles[0] },
        roles: roles.map((nombre) => ({ nombre })),
      }),
    );
    localStorage.setItem('token', 'Bearer token-de-prueba');
    await TestBed.configureTestingModule({
      imports: [RegistroIncapacidadComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(RegistroIncapacidadComponent);
    comp = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    await fixture.whenStable();
    http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/catalogos')).flush(CATALOGOS);
    http.expectOne((r) => r.url.endsWith('/Incapacidades/v2/eps-matriz')).flush([]);
  }

  /**
   * Deja en pantalla la incapacidad 55 ya guardada con su soporte ARRIBA (estado `cargado`) y
   * otro todavia pendiente, sin pasar por todo el flujo HTTP del guardado.
   */
  function dejarSoportes(): void {
    comp.validacion.set(validacionBase());
    comp.alElegirArchivo(
      eventoDeArchivo(new File(['x'], 'inc.pdf', { type: 'application/pdf' })),
      'INCAPACIDAD_MEDICA',
    );
    comp.alElegirArchivo(
      eventoDeArchivo(new File(['x'], 'historia.pdf', { type: 'application/pdf' })),
      'HISTORIAL_CLINICO',
    );
    comp['actualizarArchivo']('INCAPACIDAD_MEDICA', { estado: 'cargado' });
    comp['idCreado'].set(55);
    fixture.detectChanges();
  }

  const botonQuitar = (etiqueta: string): HTMLButtonElement | null =>
    (fixture.nativeElement as HTMLElement).querySelector(
      `button[aria-label="Quitar el archivo de ${etiqueta}"]`,
    );
  const esBorradoDeSoporte = (r: { method: string; url: string }): boolean =>
    r.method === 'DELETE' && r.url.includes('/soportes/');

  afterEach(() => {
    localStorage.removeItem('user');
    localStorage.removeItem('token');
  });

  const SIN_PERMISO: { nombre: string; roles: string[] }[] = [
    { nombre: 'nivel 1', roles: ['SALUD-N1-SUBE'] },
    { nombre: 'nivel 2', roles: ['SALUD-N2-RADICA'] },
    { nombre: 'coordinador sin nivel (cuenta como nivel 1)', roles: ['COORDINADOR'] },
    { nombre: 'nivel 1 + nivel 2', roles: ['SALUD-N1-SUBE', 'SALUD-N2-RADICA'] },
  ];
  for (const caso of SIN_PERMISO) {
    it(`${caso.nombre}: no ve "Quitar" en un soporte ya cargado y quitarArchivo no borra nada`, async () => {
      await montar(caso.roles);
      expect(comp.puedeQuitarSoporte).toBeFalse();
      dejarSoportes();

      // El cargado muestra el candado en vez del boton; el pendiente si se puede quitar.
      expect(botonQuitar('Incapacidad')).toBeNull();
      expect(botonQuitar('Historia clinica')).not.toBeNull();

      comp.quitarArchivo('INCAPACIDAD_MEDICA');
      expect(comp.archivos()['INCAPACIDAD_MEDICA']?.estado).toBe('cargado');
      http.expectNone(esBorradoDeSoporte);

      // Quitar uno que aun no se ha subido no es eliminar: sigue permitido y no llama al servidor.
      comp.quitarArchivo('HISTORIAL_CLINICO');
      expect(comp.archivos()['HISTORIAL_CLINICO']).toBeUndefined();
      http.expectNone(esBorradoDeSoporte);
    });
  }

  const CON_PERMISO: { nombre: string; roles: string[] }[] = [
    { nombre: 'nivel 3', roles: ['SALUD-N3-LIQUIDA'] },
    { nombre: 'todos los niveles', roles: ['SALUD-N1-SUBE', 'SALUD-TODOS'] },
    { nombre: 'administrador', roles: ['ADMIN'] },
    { nombre: 'sin rol de Salud (rol historico)', roles: ['INCAPACIDADES'] },
  ];
  for (const caso of CON_PERMISO) {
    it(`${caso.nombre}: ve "Quitar" y el soporte cargado se borra tambien en el servidor`, async () => {
      await montar(caso.roles);
      expect(comp.puedeQuitarSoporte).toBeTrue();
      dejarSoportes();
      expect(botonQuitar('Incapacidad')).not.toBeNull();

      comp.quitarArchivo('INCAPACIDAD_MEDICA');

      expect(comp.archivos()['INCAPACIDAD_MEDICA']).toBeUndefined();
      const borrado = http.expectOne(
        (r) => r.url.endsWith('/Incapacidades/v2/55/soportes/INCAPACIDAD_MEDICA'),
      );
      expect(borrado.request.method).toBe('DELETE');
      borrado.flush(null, { status: 204, statusText: 'No Content' });
      http
        .expectOne((r) => r.method === 'GET' && r.url.endsWith('/Incapacidades/v2/55'))
        .flush({ id: 55, soportesCargados: [] });
    });
  }
});
