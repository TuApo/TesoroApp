/**
 * Pruebas del detalle de una incapacidad, centradas en la seccion "Radicados y liquidacion"
 * (reunion 2026-10-05): TODOS los radicados (inicial + recobros) y la respuesta de la EPS
 * (pagos, negaciones y terminacion), con carga perezosa y tolerante a error.
 */
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { environment } from '@/environments/environment';
import {
  LiquidacionIncapacidad,
  RadicadoItem,
} from '../../../../models/incapacidad-salud.model';
import { RadicacionIncapacidad } from '../../../../models/incapacidad-v2.model';
import { IncapacidadResumenExtendido } from '../../consulta-incapacidades.model';
import {
  DatosDialogoDetalle,
  DialogoDetalleIncapacidadComponent,
  pesos,
  radicadoAVista,
} from './dialogo-detalle-incapacidad.component';

const BASE = `${environment.apiUrl}/Incapacidades/v2`;

const RESUMEN: IncapacidadResumenExtendido = {
  id: 7,
  cedula: '1001',
  nombreCompleto: 'PEREZ GOMEZ JUAN CARLOS',
  tipoIncapacidad: 'ENFERMEDAD_GENERAL',
  fechaInicio: '2026-09-01',
  fechaFin: '2026-09-05',
  dias: 5,
  estado: 'RECOBRO',
  estadoDocumento: 'OK',
  responsablePago: 'EPS',
  eps: 'SALUD TOTAL EPS',
};

/** Un radicado con overrides puntuales. */
function radicado(parcial: Partial<RadicadoItem> = {}): RadicadoItem {
  return {
    id: 1,
    incapacidadId: 7,
    codigoUnico: '100120260901',
    codigoOficina: 'TASB018',
    cedula: '1001',
    nombreCompleto: 'PEREZ GOMEZ JUAN CARLOS',
    eps: 'SALUD TOTAL EPS',
    tipo: 'RADICACION',
    tipoEtiqueta: 'Radicacion',
    numeroRadicado: 'RAD-001',
    fechaRadicado: '2026-09-08',
    dondeRadicado: 'PAGINA',
    dondeRadicadoEtiqueta: 'Portal web',
    entidad: 'SALUD TOTAL EPS',
    lote: null,
    numeroAnterior: null,
    negacionId: null,
    observaciones: null,
    radicadoPor: 'luis.carlos',
    creadoEn: '2026-09-08T10:00:00',
    anulado: false,
    ...parcial,
  };
}

const LIQUIDACION: LiquidacionIncapacidad = {
  pagos: [
    {
      id: 31,
      incapacidad: null as never,
      eps: 'SALUD TOTAL EPS',
      valorPagado: 350184,
      diasLiquidados: 3,
      diasAutorizados: 3,
      fechaPago: '2026-07-03',
      numeroIncapacidadEps: '0072',
      soporteContable: 'DOC 072',
      observaciones: null,
      cargaId: 4,
      creadoPor: 'ligia',
      creadoEn: '2026-10-01T10:00:00',
      anulado: false,
    },
  ],
  negaciones: [
    {
      id: 41,
      incapacidad: null as never,
      eps: 'SALUD TOTAL EPS',
      diasLiquidados: 2,
      fechaRespuesta: '2026-09-20',
      causalTexto: 'NO SE EVIDENCIA PAGO DE SEGURIDAD SOCIAL',
      causalId: 3,
      causalCodigo: 'SIN_PAGO_SS',
      causalNombre: 'Sin pago de seguridad social',
      accion: 'RECOBRO',
      accionEtiqueta: null,
      terminacion: null,
      sinHomologar: false,
      observaciones: null,
      cargaId: 4,
      creadoPor: 'ligia',
      creadoEn: '2026-10-01T10:00:00',
      anulado: false,
    },
  ],
  valorPagadoTotal: 350184,
  terminacion: 'RECOBRO EN CURSO',
};

/** Estado de radicacion (V44) de una incapacidad aun sin radicado ni paquete. */
function radicacionDe(parcial: Partial<RadicacionIncapacidad> = {}): RadicacionIncapacidad {
  return {
    id: 7,
    codigoUnico: '100120260901',
    estado: 'RECIBIDA',
    estadoEtiqueta: 'Recibida',
    epsDestino: 'SALUD TOTAL EPS',
    formaCargue: 'UN_SOLO_PDF',
    formaCargueEtiqueta: 'Un solo PDF',
    entidadGrupo: null,
    entidadGrupoEtiqueta: null,
    semanaRadicacion: null,
    numeroRadicado: null,
    fechaRadicado: null,
    dondeRadicado: null,
    dondeRadicadoEtiqueta: null,
    radicadoPor: null,
    archivos: [],
    ...parcial,
  };
}

describe('DialogoDetalleIncapacidadComponent', () => {
  let fixture: ComponentFixture<DialogoDetalleIncapacidadComponent>;
  let comp: DialogoDetalleIncapacidadComponent;
  let http: HttpTestingController;

  function crear(resumen: IncapacidadResumenExtendido = RESUMEN): void {
    const datos: DatosDialogoDetalle = { id: 7, resumen };
    TestBed.overrideProvider(MAT_DIALOG_DATA, { useValue: datos });
    fixture = TestBed.createComponent(DialogoDetalleIncapacidadComponent);
    comp = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  }

  /**
   * Responde el detalle y la radicacion (V44), que son las peticiones del arranque, y la consulta
   * de contratacion que el detalle dispara al llegar (casos de Salud, 20-nov-2026; por defecto
   * vacia: sin aviso de vinculacion).
   */
  function responderArranque(
    detalle: Record<string, unknown> = {},
    contratacion: Record<string, unknown> = {},
  ): void {
    http.expectOne(`${BASE}/7/radicacion`).flush(
      { error: 'sin radicacion' },
      { status: 404, statusText: 'Not Found' },
    );
    http.expectOne(`${BASE}/7`).flush({
      id: 7,
      cedula: '1001',
      nombreCompleto: 'PEREZ GOMEZ JUAN CARLOS',
      estado: 'RECOBRO',
      cargo: 'OPERARIO DE CAMPO',
      ...detalle,
    });
    responderContratacion(contratacion);
  }

  /** La consulta de contratacion que dispara el detalle al llegar (vacia por defecto: sin aviso). */
  function responderContratacion(contratacion: Record<string, unknown> = {}): void {
    for (const req of http.match((r) => r.url.includes('/contratacion/datosIncapacidadContratacion/'))) {
      req.flush(contratacion);
    }
  }

  function texto(): string {
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent ?? '';
  }

  beforeEach(async () => {
    localStorage.removeItem('token');
    await TestBed.configureTestingModule({
      imports: [DialogoDetalleIncapacidadComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        { provide: MAT_DIALOG_DATA, useValue: { id: 7, resumen: RESUMEN } },
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close') } },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    fixture.destroy();
    http.verify();
  });

  it('no pide radicados ni liquidacion hasta tener el detalle (carga perezosa)', () => {
    crear();
    http.expectNone(`${BASE}/7/radicados`);
    http.expectNone(`${BASE}/7/liquidacion`);

    responderArranque();

    // En RECOBRO la seccion se consulta sola, una vez llegado el detalle.
    http.expectOne(`${BASE}/7/radicados`).flush([]);
    http.expectOne(`${BASE}/7/liquidacion`).flush({
      pagos: [],
      negaciones: [],
      valorPagadoTotal: 0,
      terminacion: null,
    });
    expect(comp.saludConsultada()).toBeTrue();
    expect(texto()).toContain('Sin radicados registrados');
  });

  it('lista TODOS los radicados (inicial y recobros) y la liquidacion con su terminacion', () => {
    crear();
    responderArranque();

    http.expectOne(`${BASE}/7/radicados`).flush([
      // Radicado inicial historico (solo vive en la fila de la incapacidad): id null.
      radicado({ id: null }),
      radicado({
        id: 5,
        tipo: 'RECOBRO',
        tipoEtiqueta: 'Recobro',
        numeroRadicado: 'PQR-77',
        fechaRadicado: '2026-09-25',
        dondeRadicado: 'PUNTO_FISICO',
        dondeRadicadoEtiqueta: 'Punto fisico',
        radicadoPor: 'ligia',
      }),
    ]);
    http.expectOne(`${BASE}/7/liquidacion`).flush(LIQUIDACION);

    const t = texto();
    expect(t).toContain('Radicados y liquidación');
    // Radicados: tipo, numero, fecha, donde (con los nombres de la funcional) y quien.
    expect(t).toContain('RAD-001');
    expect(t).toContain('08/09/2026');
    expect(t).toContain('Página web');
    expect(t).toContain('luis.carlos');
    expect(t).toContain('Recobro');
    expect(t).toContain('PQR-77');
    expect(t).toContain('Presencial');
    // Pagos: fecha, valor y dias.
    expect(t).toContain('350.184');
    expect(t).toContain('Pagado el 03/07/2026');
    expect(t).toContain('3 días liquidados');
    // Negaciones: fecha de respuesta, causal (homologada) y accion.
    expect(t).toContain('Sin pago de seguridad social');
    expect(t).toContain('Respuesta del 20/09/2026');
    expect(t).toContain('Pasa a recobro');
    // Terminacion.
    expect(t).toContain('RECOBRO EN CURSO');
    // El cargo (nuevo) se muestra en la ficha.
    expect(t).toContain('OPERARIO DE CAMPO');
  });

  it('si un endpoint falla, la seccion avisa y el resto del dialogo sigue funcionando', () => {
    crear();
    responderArranque();

    http
      .expectOne(`${BASE}/7/radicados`)
      .flush({ error: 'boom' }, { status: 500, statusText: 'Server Error' });
    http.expectOne(`${BASE}/7/liquidacion`).flush(LIQUIDACION);

    const t = texto();
    expect(comp.errorRadicadosSalud()).toBe('boom');
    expect(t).toContain('boom');
    // La liquidacion, que si respondio, se pinta igual.
    expect(t).toContain('350.184');
    // Y el resto del detalle sigue ahi.
    expect(t).toContain('PEREZ GOMEZ JUAN CARLOS');
    expect(comp.grupos().length).toBeGreaterThan(0);
    expect(comp.error()).toBe('');
  });

  it('con ambos endpoints caidos (backend anterior) solo avisa, sin romper el dialogo', () => {
    crear();
    responderArranque();

    http.expectOne(`${BASE}/7/radicados`).flush(null, { status: 404, statusText: 'Not Found' });
    http.expectOne(`${BASE}/7/liquidacion`).flush(null, { status: 404, statusText: 'Not Found' });

    const t = texto();
    expect(t).toContain('No se pudieron consultar los radicados');
    expect(t).toContain('No se pudo consultar la liquidación');
    expect(comp.cargandoSalud()).toBeFalse();
  });

  it('en RECIBIDA no la consulta sola: queda el boton "Consultar"', () => {
    crear({ ...RESUMEN, estado: 'RECIBIDA' });
    responderArranque({ estado: 'RECIBIDA' });

    http.expectNone(`${BASE}/7/radicados`);
    http.expectNone(`${BASE}/7/liquidacion`);
    expect(texto()).toContain('Consultar');

    const boton = (fixture.nativeElement as HTMLElement).querySelector(
      '.det-salud-consultar',
    ) as HTMLButtonElement;
    boton.click();

    http.expectOne(`${BASE}/7/radicados`).flush([]);
    http.expectOne(`${BASE}/7/liquidacion`).flush({
      pagos: [],
      negaciones: [],
      valorPagadoTotal: 0,
      terminacion: '',
    });
    expect(texto()).toContain('La EPS todavía no ha respondido');
  });

  // Respuesta 1 de la funcional (2026-10-07): se puede radicar en estado RECIBIDA.
  describe('radicar en RECIBIDA', () => {
    /** Arranque de una RECIBIDA cuya radicacion SI responde (sin radicado ni paquete). */
    function arrancarRecibida(): void {
      crear({ ...RESUMEN, estado: 'RECIBIDA' });
      http.expectOne(`${BASE}/7/radicacion`).flush(radicacionDe());
      http.expectOne(`${BASE}/7`).flush({ id: 7, cedula: '1001', nombreCompleto: 'PEREZ GOMEZ JUAN CARLOS', estado: 'RECIBIDA' });
      responderContratacion();
    }

    function botones(): string[] {
      fixture.detectChanges();
      return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.rad-acciones button')).map((b) =>
        (b.textContent ?? '').trim(),
      );
    }

    it('muestra la seccion y el boton Radicar, sin "Pasar a pendiente" ni "debe validarse"', () => {
      arrancarRecibida();

      expect(comp.muestraRadicacion()).toBeTrue();
      expect(comp.puedeRadicar()).toBeTrue();
      expect(comp.puedePasarAPendiente()).toBeFalse();
      expect(botones().some((b) => b.includes('Radicar'))).toBeTrue();
      expect(botones().some((b) => b.includes('pendiente'))).toBeFalse();
      const t = texto();
      // Sin paquete: el aviso explica que sale al registrar el radicado (no al pasar a pendiente),
      // y que sin todos los soportes el radicado se registra igual, sin paquete.
      expect(t).toContain('Al registrar el radicado se generan');
      expect(t).toContain('si falta alguno, el radicado se registra igual');
      expect(t).not.toContain('Al pasar a "Pendiente');
      expect(t).not.toContain('quedó radicada sin el paquete');
      expect(t.toLowerCase()).not.toContain('debe validarse');
    });

    it('el formulario registra el radicado y relee el detalle', () => {
      arrancarRecibida();

      comp.abrirRadicar();
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).querySelector('.rad-form')).not.toBeNull();
      comp.radicarNumero.set('  RAD-900 ');
      comp.radicarFecha.set('2026-10-07');
      comp.radicarDonde.set('CORREO');
      comp.confirmarRadicar();

      const req = http.expectOne(`${BASE}/7/radicar`);
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual(
        jasmine.objectContaining({ numeroRadicado: 'RAD-900', fechaRadicado: '2026-10-07', dondeRadicado: 'CORREO' }),
      );
      req.flush(radicacionDe({ estado: 'RADICADA', estadoEtiqueta: 'Radicada', numeroRadicado: 'RAD-900', fechaRadicado: '2026-10-07' }));
      http.expectOne(`${BASE}/7`).flush({ id: 7, cedula: '1001', nombreCompleto: 'PEREZ GOMEZ JUAN CARLOS', estado: 'RADICADA' });

      expect(comp.radicarAbierto()).toBeFalse();
      expect(comp.yaRadicada()).toBeTrue();
      const t = texto();
      expect(t).toContain('RAD-900');
      // Faltaban soportes y ms-hr la radico sin paquete: el aviso no puede seguir diciendo que el
      // paquete sale "al registrar el radicado" (ya se registro).
      expect(t).toContain('quedó radicada sin el paquete de PDF');
      expect(t).not.toContain('Al registrar el radicado se generan');
      // Al cerrar, la pagina recarga el listado.
      comp.cerrar();
      expect(comp.ref.close).toHaveBeenCalledWith({ accion: 'recargar' });
    });

    it('en VALIDADA el paquete sigue saliendo al pasar a pendiente (aviso y boton de siempre)', () => {
      crear({ ...RESUMEN, estado: 'VALIDADA' });
      http.expectOne(`${BASE}/7/radicacion`).flush(radicacionDe({ estado: 'VALIDADA', estadoEtiqueta: 'Validada' }));
      http.expectOne(`${BASE}/7`).flush({ id: 7, cedula: '1001', nombreCompleto: 'PEREZ GOMEZ JUAN CARLOS', estado: 'VALIDADA' });
      responderContratacion();

      expect(botones().some((b) => b.includes('Pasar a pendiente'))).toBeTrue();
      const t = texto().replace(/\s+/g, ' ');
      expect(t).toContain('Aún no se ha generado el paquete de radicación. Al pasar a "Pendiente de radicación"');
      expect(t).not.toContain('Al registrar el radicado se generan');
      expect(t).not.toContain('quedó radicada sin el paquete');
    });

    it('en CANCELADA sigue sin poder radicar', () => {
      crear({ ...RESUMEN, estado: 'CANCELADA' });
      responderArranque({ estado: 'CANCELADA' });
      expect(comp.puedeRadicar()).toBeFalse();
      expect(comp.muestraRadicacion()).toBeFalse();
    });
  });

  // Respuesta 2 de la funcional (2026-10-07): la causal de lo no reconocido siempre debe verse.
  it('cada pago muestra la causal EPS de los dias no reconocidos (y no pinta la linea si no la trae)', () => {
    crear();
    responderArranque();

    http.expectOne(`${BASE}/7/radicados`).flush([]);
    http.expectOne(`${BASE}/7/liquidacion`).flush({
      ...LIQUIDACION,
      pagos: [
        { ...LIQUIDACION.pagos[0], causalTexto: '  NO SE RECONOCEN LOS DIAS 1 Y 2 ' },
        { ...LIQUIDACION.pagos[0], id: 32, causalTexto: null },
        // Un ms-hr anterior a la V64_2 no manda la clave.
        { ...LIQUIDACION.pagos[0], id: 33 },
      ],
    });

    fixture.detectChanges();
    const lineas = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.det-salud-causal')).map((l) =>
      (l.textContent ?? '').replace(/\s+/g, ' ').trim(),
    );
    expect(lineas).toEqual(['Causal EPS (días no reconocidos): NO SE RECONOCEN LOS DIAS 1 Y 2']);
    expect(comp.causalPago(LIQUIDACION.pagos[0])).toBe('');
  });

  it('sin cargo (incapacidades anteriores) la ficha no pinta la fila de cargo', () => {
    crear({ ...RESUMEN, estado: 'RECIBIDA' });
    responderArranque({ estado: 'RECIBIDA', cargo: null });

    const vinculacion = comp.grupos().find((g) => g.titulo === 'Vinculacion');
    expect(vinculacion?.campos.some((c) => c.etiqueta === 'Cargo')).toBeFalse();
  });
});

describe('DialogoDetalleIncapacidadComponent · vinculacion frente a contratacion (20-nov-2026)', () => {
  let fixture: ComponentFixture<DialogoDetalleIncapacidadComponent>;
  let comp: DialogoDetalleIncapacidadComponent;
  let http: HttpTestingController;

  /** La 66183 tal como quedo guardada: contrato 157894 del 04/12/2025. */
  const GUARDADA = {
    id: 7,
    cedula: '1007702087',
    tipoDocumento: 'CC',
    primerApellido: 'Velez',
    primerNombre: 'Keli',
    nombreCompleto: 'VELEZ KELI',
    empresa: 'THE ELITE FLOWER',
    centroCosto: 'PLMRO',
    temporal: 'Apoyo Laboral',
    numeroContrato: '157894',
    cargo: 'OPERARIO DE POSCOSECHA',
    fechaIngreso: '2025-12-04',
    eps: 'FAMISANAR EPS',
    afp: 'PORVENIR',
    arl: 'ARL SURA',
    oficina: 'FACA_PRIMERA',
    recibidoPor: 'QUIEN RECIBIO',
    recibidoPorId: 'u-1',
    tipoIncapacidad: 'ENFERMEDAD_GENERAL',
    fechaInicio: '2026-11-19',
    fechaFin: '2026-11-20',
    codigoDiagnostico: 'A09X',
    estado: 'RECIBIDA',
    estadoDocumento: 'OK',
    soportesCargados: [],
  };
  const CONTRATO_NUEVO = {
    datos_basicos: {},
    contratacion: {
      codigo_contrato: '200001',
      fechaIngreso: '14/10/2026',
      empresaUsuaraYCCentrodeCosto: 'THE ELITE FLOWER',
      centro_de_costos: 'POS MORADO',
      temporal: 'AL',
    },
    afp: { afp: 'PORVENIR' },
  };
  const AVISO_NOMINA = {
    datos_basicos: {},
    contratacion: {
      codigo_contrato: '157894',
      fechaIngreso: '04/12/2025',
      centro_de_costos: 'PLMRO',
      temporal: 'AL',
    },
    afp: {},
    aviso_contrato: {
      texto: 'En nómina aparece un ingreso del 14/10/2026 (POS MORADO) que contratación no tiene registrado.',
      motivos: ['INGRESO_EN_NOMINA_POSTERIOR'],
    },
  };
  const esContratacion = (r: { url: string }): boolean =>
    r.url.includes('/contratacion/datosIncapacidadContratacion/1007702087');

  function crear(datos: Partial<DatosDialogoDetalle> = {}): void {
    TestBed.overrideProvider(MAT_DIALOG_DATA, { useValue: { id: 7, ...datos } });
    fixture = TestBed.createComponent(DialogoDetalleIncapacidadComponent);
    comp = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  }

  function arrancar(detalle: Record<string, unknown>, contratacion: Record<string, unknown>): void {
    http.expectOne(`${BASE}/7/radicacion`).flush({}, { status: 404, statusText: 'Not Found' });
    http.expectOne(`${BASE}/7`).flush(detalle);
    const consulta = http.expectOne(esContratacion);
    // Se pide por cedula y TIPO guardados (sin ficha: la incapacidad no la guarda).
    expect(consulta.request.params.get('tipo')).toBe('CC');
    consulta.flush(contratacion);
    // RADICADA consulta sola radicados y liquidacion: se responden vacios.
    for (const r of http.match((x) => x.url.endsWith('/7/radicados'))) r.flush([]);
    for (const r of http.match((x) => x.url.endsWith('/7/liquidacion'))) {
      r.flush({ pagos: [], negaciones: [], valorPagadoTotal: 0, terminacion: null });
    }
  }

  function texto(): string {
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent ?? '';
  }

  beforeEach(async () => {
    localStorage.removeItem('token');
    await TestBed.configureTestingModule({
      imports: [DialogoDetalleIncapacidadComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        { provide: MAT_DIALOG_DATA, useValue: { id: 7 } },
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close') } },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    fixture.destroy();
    http.verify();
  });

  it('contrato mas reciente en contratacion: aviso con la lista de cambios y boton en RECIBIDA', () => {
    crear();
    arrancar(GUARDADA, CONTRATO_NUEVO);

    expect(comp.contratoCambio()).toBeTrue();
    expect(comp.contratoMasReciente()).toBeTrue();
    expect(comp.puedeActualizarVinculacion()).toBeTrue();
    const t = texto();
    expect(t).toContain('Contratación tiene un contrato más reciente');
    expect(t).toContain('157894');
    expect(t).toContain('200001');
    expect(t).toContain('14/10/2026');
    expect(t).toContain('Actualizar vinculación');
  });

  it('Actualizar vinculacion relee la incapacidad y manda un PUT que solo cambia la vinculacion', () => {
    crear();
    arrancar(GUARDADA, CONTRATO_NUEVO);

    comp.pedirActualizarVinculacion();
    expect(comp.confirmandoVinculacion()).toBeTrue();
    comp.confirmarActualizarVinculacion();

    // Relee antes de escribir (para no pisar cambios de otra persona).
    http.expectOne((r) => r.method === 'GET' && r.url === `${BASE}/7`).flush({
      ...GUARDADA,
      observaciones: 'editada por otra persona',
    });
    const put = http.expectOne((r) => r.method === 'PUT' && r.url === `${BASE}/7`);
    const body = put.request.body as Record<string, unknown>;
    expect(body['numeroContrato']).toBe('200001');
    expect(body['fechaIngreso']).toBe('2026-10-14');
    expect(body['centroCosto']).toBe('POS MORADO');
    // Lo demas, tal cual la relectura.
    expect(body['observaciones']).toBe('editada por otra persona');
    expect(body['oficina']).toBe('FACA_PRIMERA');
    expect(body['recibidoPor']).toBe('QUIEN RECIBIO');
    expect(body['recibidoPorId']).toBe('u-1');
    expect(body['eps']).toBe('FAMISANAR EPS');
    expect(body['arl']).toBe('ARL SURA');
    expect(body['cedula']).toBe('1007702087');
    put.flush({ ...GUARDADA, numeroContrato: '200001', fechaIngreso: '2026-10-14', centroCosto: 'POS MORADO' });

    expect(comp.vinculacionActualizada()).toBeTrue();
    expect(comp.diferenciasConContratacion()).toEqual([]);
    expect(texto()).toContain('Vinculación actualizada');
    comp.cerrar();
    expect(comp.ref.close).toHaveBeenCalledWith({ accion: 'recargar' });
  });

  it('si al releer ya no esta en RECIBIDA no escribe nada', () => {
    crear();
    arrancar(GUARDADA, CONTRATO_NUEVO);
    comp.pedirActualizarVinculacion();
    comp.confirmarActualizarVinculacion();
    http.expectOne((r) => r.method === 'GET' && r.url === `${BASE}/7`).flush({ ...GUARDADA, estado: 'VALIDADA' });
    http.expectNone((r) => r.method === 'PUT');
    expect(comp.errorVinculacion()).toContain('ya no está en RECIBIDA');
  });

  it('en RADICADA solo el aviso, sin boton', () => {
    crear();
    arrancar({ ...GUARDADA, estado: 'RADICADA' }, CONTRATO_NUEVO);
    expect(comp.hayAvisoVinculacion()).toBeTrue();
    expect(comp.puedeActualizarVinculacion()).toBeFalse();
    expect(texto()).not.toContain('Actualizar vinculación');
  });

  it('usuario de solo consulta: solo el aviso', () => {
    crear({ soloLectura: true });
    arrancar(GUARDADA, CONTRATO_NUEVO);
    expect(comp.puedeActualizarVinculacion()).toBeFalse();
    expect(texto()).toContain('solo consulta');
  });

  it('mismo contrato pero aviso de contratacion (reingreso en nomina): se muestra el aviso, sin boton', () => {
    crear();
    arrancar(GUARDADA, AVISO_NOMINA);
    expect(comp.contratoCambio()).toBeFalse();
    expect(comp.hayAvisoVinculacion()).toBeTrue();
    expect(comp.puedeActualizarVinculacion()).toBeFalse();
    expect(texto()).toContain('En nómina aparece un ingreso del 14/10/2026 (POS MORADO)');
  });

  it('si la consulta a contratacion falla, no hay aviso ni error visible', () => {
    crear();
    http.expectOne(`${BASE}/7/radicacion`).flush({}, { status: 404, statusText: 'Not Found' });
    http.expectOne(`${BASE}/7`).flush(GUARDADA);
    http.expectOne(esContratacion).flush({}, { status: 500, statusText: 'Error' });
    expect(comp.hayAvisoVinculacion()).toBeFalse();
    expect(comp.errorVinculacion()).toBe('');
  });
});

describe('detalle: utilidades de radicados y liquidacion', () => {
  it('radicadoAVista usa Pagina web / Correo / Presencial y marca el inicial historico', () => {
    const inicial = radicadoAVista(radicado({ id: null }), 0);
    expect(inicial.clave).toBe('inicial-0');
    expect(inicial.tipo).toBe('Radicación');
    expect(inicial.donde).toBe('Página web');
    expect(inicial.fecha).toBe('08/09/2026');

    const recobro = radicadoAVista(radicado({ id: 9, tipo: 'RECOBRO', dondeRadicado: 'CORREO' }), 1);
    expect(recobro.tipo).toBe('Recobro');
    expect(recobro.esRecobro).toBeTrue();
    expect(recobro.donde).toBe('Correo');

    const sinCanal = radicadoAVista(radicado({ dondeRadicado: null, dondeRadicadoEtiqueta: null }), 2);
    expect(sinCanal.donde).toBe('—');
  });

  it('pesos formatea en COP sin decimales y tolera vacios', () => {
    expect(pesos(350184)).toContain('350.184');
    expect(pesos(null)).toBe('—');
  });
});
