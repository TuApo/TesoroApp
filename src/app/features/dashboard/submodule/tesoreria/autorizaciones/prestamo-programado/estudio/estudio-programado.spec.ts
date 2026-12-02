import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';

import { environment } from '@/environments/environment';
import { ImpresionLibranza } from '../../servicios/impresion-libranza';
import { paginaDe, programadoDeEjemplo, quincenasDeEjemplo } from '../pruebas-programado';
import { EstudioProgramado, esDecisionGuardada } from './estudio-programado';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2`;
const URL_LISTA = `${BASE}/programados`;
const URL_QUINCENAS = `${BASE}/programados/quincenas`;

describe('EstudioProgramado (pestaña Estudio del préstamo programado)', () => {
  let fixture: ComponentFixture<EstudioProgramado>;
  let pantalla: EstudioProgramado;
  let http: HttpTestingController;
  let impresion: { imprimir: jasmine.Spy };

  const peticionLista = (): TestRequest => http.expectOne(r => r.url === URL_LISTA && r.method === 'GET');
  const texto = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const campo = <T extends HTMLElement = HTMLInputElement>(id: string): T =>
    (fixture.nativeElement as HTMLElement).querySelector(`#${id}`) as T;
  const escribir = (id: string, valor: string, evento = 'input') => {
    const c = campo(id);
    c.value = valor;
    // El campo de fecha común (`<app-tes-campo-fecha>`) lee lo escrito con `input` y lo confirma con `change`.
    if (c.closest('app-tes-campo-fecha')) {
      c.dispatchEvent(new Event('input'));
      c.dispatchEvent(new Event('change'));
    } else {
      c.dispatchEvent(new Event(evento));
    }
    fixture.detectChanges();
  };

  /** Crea la pestaña y responde la primera lista y las quincenas. */
  const crear = (items = [programadoDeEjemplo()], total?: number, quincenas = quincenasDeEjemplo()) => {
    fixture = TestBed.createComponent(EstudioProgramado);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    const lista = peticionLista();
    lista.flush(paginaDe(items, total));
    http.expectOne(URL_QUINCENAS).flush(quincenas);
    fixture.detectChanges();
    return lista;
  };

  /** Tras una decisión guardada se vuelven a pedir la lista y las quincenas. */
  const responderTrasDecidir = (items = [programadoDeEjemplo({ estado: 'APROBADO' })]) => {
    peticionLista().flush(paginaDe(items));
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    fixture.detectChanges();
  };

  beforeEach(async () => {
    impresion = { imprimir: jasmine.createSpy('imprimir').and.resolveTo({ conDatosDePantalla: false }) };
    await TestBed.configureTestingModule({
      imports: [EstudioProgramado],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: ImpresionLibranza, useValue: impresion },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('al entrar pide las solicitudes EN ESTUDIO, página 0, y las quincenas', () => {
    const lista = crear([programadoDeEjemplo(), programadoDeEjemplo({ id: 8, codigo: 'PRO-261111-0002', nombre: 'LUIS ROJAS' })], 37);
    expect(lista.request.params.get('estado')).toBe('EN_ESTUDIO');
    expect(lista.request.params.get('pagina')).toBe('0');
    expect(lista.request.params.get('por_pagina')).toBe('50');
    expect(lista.request.params.has('q')).toBeFalse();
    expect(pantalla.total()).toBe(37);
    expect(pantalla.filas().length).toBe(2);
    expect(texto()).toContain('PRO-261111-0002');
    expect(texto()).toContain('LUIS ROJAS');
  });

  it('el filtro de estado, la búsqueda y la página van al servidor', () => {
    crear();
    pantalla.filtrarEstado('APROBADO');
    const aprobados = peticionLista();
    expect(aprobados.request.params.get('estado')).toBe('APROBADO');
    expect(aprobados.request.params.get('pagina')).toBe('0');
    aprobados.flush(paginaDe([programadoDeEjemplo({ estado: 'APROBADO' })], 60));

    pantalla.buscar('  perez ');
    const busqueda = peticionLista();
    expect(busqueda.request.params.get('q')).toBe('perez');
    expect(busqueda.request.params.get('estado')).toBe('APROBADO');
    busqueda.flush(paginaDe([], 60));

    pantalla.paginar({ pagina: 1, porPagina: 25 });
    const segunda = peticionLista();
    expect(segunda.request.params.get('pagina')).toBe('1');
    expect(segunda.request.params.get('por_pagina')).toBe('25');
    segunda.flush(paginaDe([], 60, 1, 25));

    // «Todos» es no mandar el estado.
    pantalla.filtrarEstado('');
    const todos = peticionLista();
    expect(todos.request.params.has('estado')).toBeFalse();
    expect(todos.request.params.get('pagina')).toBe('0');
    todos.flush(paginaDe([]));
  });

  it('una respuesta vieja de la lista no pisa la del filtro nuevo', () => {
    crear();
    pantalla.filtrarEstado('APROBADO');
    const vieja = peticionLista();
    pantalla.filtrarEstado('NEGADO');
    expect(vieja.cancelled).toBeTrue();
    peticionLista().flush(paginaDe([programadoDeEjemplo({ id: 9, estado: 'NEGADO', codigo: 'PRO-NEG' })]));
    expect(pantalla.filas()[0].codigo).toBe('PRO-NEG');
  });

  it('si la lista no carga lo dice y deja reintentar', () => {
    fixture = TestBed.createComponent(EstudioProgramado);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    peticionLista().error(new ProgressEvent('error'), { status: 0 });
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('No hay conexión con el servidor');
    pantalla.cargar();
    peticionLista().flush(paginaDe([programadoDeEjemplo()]));
    fixture.detectChanges();
    expect(pantalla.error()).toBeNull();
  });

  it('qué se ofrece en cada fila depende de su estado', () => {
    crear();
    const enEstudio = programadoDeEjemplo();
    const aprobado = programadoDeEjemplo({ estado: 'APROBADO', transaccion_id: 10000800 });
    const aprobadoSinTransaccion = programadoDeEjemplo({ estado: 'APROBADO', transaccion_id: null });
    const pagado = programadoDeEjemplo({ estado: 'PAGADO', transaccion_id: 10000800 });
    const negado = programadoDeEjemplo({ estado: 'NEGADO' });

    expect(pantalla.puedeAprobarONegar(enEstudio)).toBeTrue();
    expect(pantalla.puedeAnular(enEstudio)).toBeTrue();
    expect(pantalla.tieneLibranza(enEstudio)).toBeFalse();

    expect(pantalla.puedeAprobarONegar(aprobado)).toBeFalse();
    expect(pantalla.puedeAnular(aprobado)).toBeTrue();
    expect(pantalla.tieneLibranza(aprobado)).toBeTrue();
    expect(pantalla.tieneLibranza(aprobadoSinTransaccion)).toBeFalse();

    for (const cerrado of [pagado, negado]) {
      expect(pantalla.puedeAprobarONegar(cerrado)).toBeFalse();
      expect(pantalla.puedeAnular(cerrado)).toBeFalse();
      expect(pantalla.tieneLibranza(cerrado)).toBeFalse();
    }
  });

  it('aprobar exige la quincena y manda solo lo que se llenó', async () => {
    crear();
    const fila = programadoDeEjemplo({ quincena_pago: '2026-11-30' });
    pantalla.abrir('aprobar', fila);
    fixture.detectChanges();
    expect(texto()).toContain('Aprobar la solicitud PRO-261111-0001');
    expect(texto()).toContain('ANA MARIA PEREZ GOMEZ');
    // Se propone la quincena que pidió la persona.
    expect(pantalla.quincenaPago()).toBe('2026-11-30');

    const envio = pantalla.confirmar();
    const req = http.expectOne(`${URL_LISTA}/7/aprobar`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ quincena_pago: '2026-11-30' });
    req.flush({ ok: true });
    await envio;
    responderTrasDecidir();

    expect(pantalla.accion()).toBeNull();
    expect(texto()).toContain('quedó aprobada');
    expect(texto()).toContain('30/11/2026');
  });

  it('aprobar con monto, cuotas y observación distintos los manda en el cuerpo', async () => {
    crear();
    pantalla.abrir('aprobar', programadoDeEjemplo());
    fixture.detectChanges();
    escribir('pp-ap-quincena', '2026-12-15', 'change');
    escribir('pp-ap-monto', '150000');
    escribir('pp-ap-cuotas', '3');
    escribir('pp-ap-observacion', ' Se aprueba menos por cupo ');
    expect(campo('pp-ap-monto').value).toBe('150000');          // mientras se teclea no se reescribe
    campo('pp-ap-monto').dispatchEvent(new Event('blur'));
    expect(campo('pp-ap-monto').value).toBe('150.000');         // al salir, el entero con puntos

    const envio = pantalla.confirmar();
    const req = http.expectOne(`${URL_LISTA}/7/aprobar`);
    expect(req.request.body).toEqual({
      quincena_pago: '2026-12-15', monto_aprobado: 150000, cuotas_aprobadas: 3, observacion: 'Se aprueba menos por cupo',
    });
    req.flush({ ok: true });
    await envio;
    responderTrasDecidir();
  });

  it('sin quincena no aprueba', async () => {
    crear([programadoDeEjemplo()], 1, []);
    pantalla.abrir('aprobar', programadoDeEjemplo({ quincena_pago: null }));
    fixture.detectChanges();
    // Sin lista de quincenas, la fecha se escribe a mano.
    expect(campo('pp-ap-quincena').closest('app-tes-campo-fecha')).not.toBeNull();   // DD/MM/AAAA, no el del navegador
    await pantalla.confirmar();
    fixture.detectChanges();
    http.expectNone(`${URL_LISTA}/7/aprobar`);
    expect(texto()).toContain('Elige la quincena en que se paga.');
  });

  it('negar y anular exigen motivo y lo mandan', async () => {
    crear();
    pantalla.abrir('negar', programadoDeEjemplo());
    fixture.detectChanges();
    await pantalla.confirmar();
    fixture.detectChanges();
    http.expectNone(`${URL_LISTA}/7/negar`);
    expect(texto()).toContain('Escribe el motivo');

    escribir('pp-motivo', '  No cumple la antigüedad ');
    let envio = pantalla.confirmar();
    const negar = http.expectOne(`${URL_LISTA}/7/negar`);
    expect(negar.request.body).toEqual({ motivo: 'No cumple la antigüedad' });
    negar.flush({ ok: true });
    await envio;
    responderTrasDecidir([programadoDeEjemplo({ estado: 'NEGADO' })]);
    expect(texto()).toContain('quedó negada');

    pantalla.abrir('anular', programadoDeEjemplo({ estado: 'APROBADO' }));
    fixture.detectChanges();
    expect(texto()).toContain('se anula también su autorización');
    escribir('pp-motivo', 'La persona desistió');
    envio = pantalla.confirmar();
    const anular = http.expectOne(`${URL_LISTA}/7/anular`);
    expect(anular.request.body).toEqual({ motivo: 'La persona desistió' });
    anular.flush({ ok: true });
    await envio;
    responderTrasDecidir([]);
    expect(texto()).toContain('quedó anulada');
  });

  it('un 409 por reglas al aprobar muestra las reglas incumplidas y deja la decisión abierta', async () => {
    crear();
    pantalla.abrir('aprobar', programadoDeEjemplo());
    fixture.detectChanges();
    const envio = pantalla.confirmar();
    http.expectOne(`${URL_LISTA}/7/aprobar`).flush({
      ok: false, codigo: 'RECHAZADA_POR_REGLAS', error: 'La persona no cumple las condiciones del préstamo.',
      reglas_incumplidas: [{ codigo: 'FONDO', nombre: 'Fondo de empleados', mensaje: 'Ahorra en el fondo: no aplica préstamo.' }],
    }, { status: 409, statusText: 'Conflict' });
    await envio;
    fixture.detectChanges();

    expect(pantalla.accion()).not.toBeNull();
    const t = texto();
    expect(t).toContain('Las reglas del préstamo no permiten aprobarla');
    expect(t).toContain('La persona no cumple las condiciones del préstamo.');
    expect(t).toContain('Fondo de empleados');
    expect(t).toContain('Ahorra en el fondo: no aplica préstamo.');
    expect(pantalla.sinPermiso()).toBeFalse();
  });

  it('un 403 explica que solo decide quien administra y deja de ofrecer las acciones; la lista sigue', async () => {
    crear();
    const fila = programadoDeEjemplo();
    pantalla.abrir('aprobar', fila);
    fixture.detectChanges();
    const envio = pantalla.confirmar();
    http.expectOne(`${URL_LISTA}/7/aprobar`).flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    await envio;
    fixture.detectChanges();

    expect(pantalla.sinPermiso()).toBeTrue();
    expect(pantalla.accion()).toBeNull();
    expect(texto()).toContain('Solo quien administra tesorería puede aprobar, negar o anular');
    expect(pantalla.puedeAprobarONegar(fila)).toBeFalse();
    expect(pantalla.puedeAnular(fila)).toBeFalse();
    // No se puede volver a abrir una decisión, pero la lista sigue a la vista.
    pantalla.abrir('negar', fila);
    expect(pantalla.accion()).toBeNull();
    expect(pantalla.filas().length).toBe(1);
    // La libranza de un aprobado sí se puede imprimir (es de quien opera).
    expect(pantalla.tieneLibranza(programadoDeEjemplo({ estado: 'APROBADO', transaccion_id: 5 }))).toBeTrue();
  });

  it('doble clic al confirmar guarda UNA sola vez', async () => {
    crear();
    pantalla.abrir('aprobar', programadoDeEjemplo());
    const a = pantalla.confirmar();
    const b = pantalla.confirmar();
    const peticiones = http.match(`${URL_LISTA}/7/aprobar`);
    expect(peticiones.length).toBe(1);
    peticiones[0].flush({ ok: true });
    await Promise.all([a, b]);
    responderTrasDecidir();
  });

  it('sin conexión no da la decisión por hecha ni por fallida: comprueba esa solicitud y vuelve a pedir la lista', async () => {
    crear();
    pantalla.abrir('aprobar', programadoDeEjemplo());
    fixture.detectChanges();
    const envio = pantalla.confirmar();
    http.expectOne(`${URL_LISTA}/7/aprobar`).error(new ProgressEvent('error'), { status: 0 });
    await envio;
    fixture.detectChanges();
    expect(pantalla.hecho()).toBeNull();
    expect(pantalla.rechazo()).toBeNull();
    expect(pantalla.incierto()?.error.sinConexion).toBeTrue();
    expect(texto()).toContain('No sabemos si quedó registrado: aprobar la solicitud PRO-261111-0001');
    expect(texto()).toContain('No llegó una respuesta clara del servidor');
    expect(texto()).not.toContain('No se guardó la decisión');

    // Se consulta ESA solicitud por su código (sin filtro de estado)…
    const comprobacion = peticionLista();
    expect(comprobacion.request.params.get('q')).toBe('PRO-261111-0001');
    expect(comprobacion.request.params.has('estado')).toBeFalse();
    comprobacion.flush(paginaDe([programadoDeEjemplo()]));
    // …y después se vuelve a pedir la lista que se estaba mirando.
    const lista = peticionLista();
    expect(lista.request.params.get('estado')).toBe('EN_ESTUDIO');
    lista.flush(paginaDe([programadoDeEjemplo()]));
    fixture.detectChanges();
    expect(texto()).toContain('Comprobado: no quedó hecho, puedes volver a intentarlo');
    expect(pantalla.accion()).not.toBeNull();
  });

  it('«Volver sin decidir» cierra la decisión sin llamar al servidor', () => {
    crear();
    pantalla.abrir('negar', programadoDeEjemplo());
    fixture.detectChanges();
    expect(campo('pp-motivo')).not.toBeNull();
    pantalla.cerrarAccion();
    fixture.detectChanges();
    expect(campo('pp-motivo')).toBeNull();
  });

  it('imprime la libranza de un aprobado por su transacción y muestra el error si falla', async () => {
    crear([programadoDeEjemplo({ estado: 'APROBADO', transaccion_id: 10000800 })]);
    const fila = pantalla.filas()[0];
    await pantalla.imprimirLibranza(fila);
    expect(impresion.imprimir).toHaveBeenCalledOnceWith(10000800, { salida: 'imprimir' });
    expect(pantalla.imprimiendo()).toBeNull();

    impresion.imprimir.and.rejectWith(new Error('fallo'));
    await pantalla.imprimirLibranza(fila);
    fixture.detectChanges();
    expect(texto()).toContain('No se pudo generar la libranza de PRO-261111-0001');

    // Sin transacción no hay libranza que pedir.
    impresion.imprimir.calls.reset();
    await pantalla.imprimirLibranza(programadoDeEjemplo({ estado: 'APROBADO', transaccion_id: null }));
    expect(impresion.imprimir).not.toHaveBeenCalled();
  });

  it('al decidir muestra el dictamen que dieron las reglas el día de la solicitud', () => {
    const fila = programadoDeEjemplo({
      dictamen: {
        aprobado: false, motivo: 'Pertenece al fondo de empleados.', cupo_disponible: 0,
        reglas: [
          { codigo: 'PRESTAMO_NO_FONDO', nombre: 'Sin fondo de empleados', estado: 'NO_CUMPLE', bloquea: true, mensaje: 'Ahorra en el fondo.' },
          { codigo: 'PRESTAMO_ANTIGUEDAD', nombre: 'Antigüedad mínima', estado: 'CUMPLE', bloquea: false, mensaje: 'Tiene 8 meses.' },
        ],
      },
    });
    crear([fila]);
    pantalla.abrir('aprobar', fila);
    fixture.detectChanges();
    const dictamen = (fixture.nativeElement as HTMLElement).querySelector('.dictamen')?.textContent ?? '';
    expect(dictamen).toContain('NO cumplía las reglas de préstamo');
    expect(dictamen).toContain('Pertenece al fondo de empleados.');
    expect(dictamen).toContain('Sin fondo de empleados');
    expect(dictamen).not.toContain('Antigüedad mínima');
    expect(dictamen).toContain('vuelve a revisar las reglas con los datos de hoy');
  });

  // ── Monto aprobado tecleado: lo que se ve es lo que se envía ──────────────────────────────────

  describe('monto aprobado tecleado', () => {
    const teclear = (texto: string) => {
      const c = campo('pp-ap-monto');
      for (const tecla of texto) {
        c.value += tecla;
        c.dispatchEvent(new Event('input'));
      }
      fixture.detectChanges();
    };

    /** Aprueba con lo que haya en pantalla y devuelve el cuerpo del POST. */
    const aprobar = async (): Promise<any> => {
      const envio = pantalla.confirmar();
      const req = http.expectOne(`${URL_LISTA}/7/aprobar`);
      const cuerpo = req.request.body;
      req.flush({ ok: true });
      await envio;
      responderTrasDecidir();
      return cuerpo;
    };

    beforeEach(() => {
      crear();
      pantalla.abrir('aprobar', programadoDeEjemplo());
      fixture.detectChanges();
    });

    it('«200000,00» carácter a carácter se aprueba por 200.000 y dice que no hay centavos', async () => {
      teclear('200000,00');
      expect(campo('pp-ap-monto').value).toBe('200000,00');
      expect(pantalla.montoAprobado()).toBe(200000);
      expect(texto()).toContain('Sin centavos: se toma $ 200.000');
      expect((await aprobar()).monto_aprobado).toBe(200000);
    });

    it('«100000.00» carácter a carácter se aprueba por 100.000', async () => {
      teclear('100000.00');
      expect(pantalla.montoAprobado()).toBe(100000);
      expect((await aprobar()).monto_aprobado).toBe(100000);
    });

    it('pegar «4.800,00» se aprueba por 4.800', async () => {
      escribir('pp-ap-monto', '4.800,00');
      expect(pantalla.montoAprobado()).toBe(4800);
      expect(texto()).toContain('Sin centavos: se toma $ 4.800');
      expect((await aprobar()).monto_aprobado).toBe(4800);
    });

    it('al entrar al campo quedan los dígitos y el campo pide teclado decimal', () => {
      escribir('pp-ap-monto', '150.000');
      campo('pp-ap-monto').dispatchEvent(new Event('focus'));
      expect(campo('pp-ap-monto').value).toBe('150000');
      expect(campo('pp-ap-monto').getAttribute('inputmode')).toBe('decimal');
    });
  });

  // ── Decisión en vuelo ─────────────────────────────────────────────────────────────────────────

  it('con la decisión en vuelo no se elige otra fila ni otro filtro, no se vuelve atrás y los campos se apagan', async () => {
    const otra = programadoDeEjemplo({ id: 8, codigo: 'PRO-261111-0002', nombre: 'LUIS ROJAS' });
    crear([programadoDeEjemplo(), otra]);
    pantalla.abrir('negar', programadoDeEjemplo());
    fixture.detectChanges();
    escribir('pp-motivo', 'No cumple la antigüedad');
    expect(pantalla.enVuelo()).toBeFalse();

    const envio = pantalla.confirmar();
    const negar = http.expectOne(`${URL_LISTA}/7/negar`);
    fixture.detectChanges();
    const raiz = fixture.nativeElement as HTMLElement;
    expect(pantalla.enVuelo()).toBeTrue();
    expect((raiz.querySelector('fieldset.autz-campos') as HTMLFieldSetElement).disabled).toBeTrue();
    const volver = Array.from(raiz.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Volver sin decidir') as HTMLButtonElement;
    expect(volver.disabled).toBeTrue();
    expect(raiz.querySelector('app-tabla-estandar')?.hasAttribute('inert')).toBeTrue();

    pantalla.abrir('aprobar', otra);
    pantalla.cerrarAccion();
    pantalla.filtrarEstado('APROBADO');
    expect(pantalla.accion()?.fila.id).toBe(7);
    expect(pantalla.estado()).toBe('EN_ESTUDIO');
    http.expectNone(r => r.url === URL_LISTA && r.method === 'GET');

    negar.flush({ ok: true });
    await envio;
    responderTrasDecidir([programadoDeEjemplo({ estado: 'NEGADO' })]);
    expect(pantalla.enVuelo()).toBeFalse();
    // El resultado es de la solicitud que se envió, no de la que se intentó abrir después.
    expect(texto()).toContain('La solicitud PRO-261111-0001 de ANA MARIA PEREZ GOMEZ quedó negada');
    expect(raiz.querySelector('app-tabla-estandar')?.hasAttribute('inert')).toBeFalse();
  });

  // ── Resultado incierto ────────────────────────────────────────────────────────────────────────

  describe('resultado incierto', () => {
    /** Envía la decisión abierta y responde con `responder`; devuelve la consulta de comprobación. */
    const decidirIncierto = async (url: string, responder: (req: TestRequest) => void) => {
      const envio = pantalla.confirmar();
      responder(http.expectOne(url));
      await envio;
      fixture.detectChanges();
      const comprobacion = peticionLista();
      expect(comprobacion.request.params.get('q')).toBe('PRO-261111-0001');
      return comprobacion;
    };

    it('504 al aprobar: mientras comprueba no se toca nada; si la solicitud ya está APROBADA, «sí quedó hecho»', async () => {
      crear();
      pantalla.abrir('aprobar', programadoDeEjemplo({ quincena_pago: '2026-11-30' }));
      fixture.detectChanges();
      const comprobacion = await decidirIncierto(`${URL_LISTA}/7/aprobar`,
        req => req.flush('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' }));
      expect(pantalla.incierto()?.error.estado).toBe(504);
      expect(texto()).toContain('Comprobando con el servidor cómo quedó esa solicitud');
      expect(texto()).not.toContain('No se guardó la decisión');
      expect(pantalla.enVuelo()).toBeTrue();
      expect(pantalla.bloqueada()).toBeTrue();
      // No se reintenta a ciegas mientras se comprueba.
      await pantalla.confirmar();
      http.expectNone(`${URL_LISTA}/7/aprobar`);

      comprobacion.flush(paginaDe([programadoDeEjemplo({ estado: 'APROBADO', quincena_pago: '2026-11-30', transaccion_id: 10000800 })]));
      responderTrasDecidir();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(pantalla.comprobado()?.resultado).toBe('SI_QUEDO');
      expect(pantalla.accion()).toBeNull();
      const t = texto();
      expect(t).toContain('Comprobado: sí quedó hecho');
      expect(t).toContain('quedó aprobada');
      expect(t).toContain('30/11/2026');
    });

    it('un 2xx SIN cuerpo al negar es incierto; si sigue EN ESTUDIO, «no quedó hecho» y el reintento sale', async () => {
      crear();
      pantalla.abrir('negar', programadoDeEjemplo());
      fixture.detectChanges();
      escribir('pp-motivo', 'No cumple la antigüedad');
      const comprobacion = await decidirIncierto(`${URL_LISTA}/7/negar`, req => req.flush(null));
      expect(pantalla.hecho()).toBeNull();
      expect(texto()).not.toContain('quedó negada');
      comprobacion.flush(paginaDe([programadoDeEjemplo()]));
      peticionLista().flush(paginaDe([programadoDeEjemplo()]));
      fixture.detectChanges();
      expect(pantalla.comprobado()?.resultado).toBe('NO_QUEDO');
      expect(texto()).toContain('Comprobado: no quedó hecho, puedes volver a intentarlo');
      expect(pantalla.accion()?.tipo).toBe('negar');

      const reintento = pantalla.confirmar();
      const negar = http.expectOne(`${URL_LISTA}/7/negar`);
      expect(negar.request.body).toEqual({ motivo: 'No cumple la antigüedad' });
      negar.flush({ ok: true });
      await reintento;
      responderTrasDecidir([programadoDeEjemplo({ estado: 'NEGADO' })]);
      expect(pantalla.incierto()).toBeNull();
      expect(texto()).toContain('quedó negada');
    });

    it('si al comprobar la solicitud está en otro estado, lo dice sin darla por hecha', async () => {
      crear();
      pantalla.abrir('anular', programadoDeEjemplo({ estado: 'APROBADO' }));
      fixture.detectChanges();
      escribir('pp-motivo', 'La persona desistió');
      const comprobacion = await decidirIncierto(`${URL_LISTA}/7/anular`,
        req => req.flush({}, { status: 503, statusText: 'Service Unavailable' }));
      comprobacion.flush(paginaDe([programadoDeEjemplo({ estado: 'PAGADO' })]));
      responderTrasDecidir();
      expect(pantalla.comprobado()?.resultado).toBe('OTRO_ESTADO');
      expect(texto()).toContain('tu decisión no quedó aplicada');
      expect(texto()).not.toContain('sí quedó hecho');
    });

    it('si la comprobación falla lo dice y la duda NO se suelta (ni fila, ni filtro, ni salir); «Volver a comprobar» la resuelve', async () => {
      const otra = programadoDeEjemplo({ id: 8, codigo: 'PRO-261111-0002', nombre: 'LUIS ROJAS' });
      crear([programadoDeEjemplo(), otra]);
      pantalla.abrir('aprobar', programadoDeEjemplo());
      fixture.detectChanges();
      const comprobacion = await decidirIncierto(`${URL_LISTA}/7/aprobar`, req => req.error(new ProgressEvent('error'), { status: 0 }));
      comprobacion.error(new ProgressEvent('error'), { status: 0 });
      fixture.detectChanges();
      expect(pantalla.comprobado()?.resultado).toBe('SIN_DATO');
      expect(texto()).toContain('No se pudo comprobar');
      // Ajuste 4: «sin dato» ya no suelta la pantalla (antes enVuelo() volvía a false aquí).
      expect(pantalla.enVuelo()).toBeTrue();
      const raiz = fixture.nativeElement as HTMLElement;
      expect(raiz.querySelector('app-tabla-estandar')?.hasAttribute('inert')).toBeTrue();
      expect(Array.from(raiz.querySelectorAll<HTMLButtonElement>('.pp-chips button')).every(b => b.disabled)).toBeTrue();
      pantalla.abrir('negar', otra);
      pantalla.cerrarAccion();
      pantalla.filtrarEstado('APROBADO');
      expect(pantalla.accion()?.fila.id).toBe(7);
      expect(pantalla.estado()).toBe('EN_ESTUDIO');
      http.expectNone(r => r.url === URL_LISTA && r.method === 'GET');
      // El formulario sí queda listo para repetir la decisión (el servidor protege por estado).
      expect((raiz.querySelector('fieldset.autz-campos') as HTMLFieldSetElement).disabled).toBeFalse();

      pantalla.comprobarTrasIncierto();
      peticionLista().flush(paginaDe([programadoDeEjemplo()]));
      peticionLista().flush(paginaDe([programadoDeEjemplo()]));
      fixture.detectChanges();
      expect(pantalla.comprobado()?.resultado).toBe('NO_QUEDO');
      expect(pantalla.enVuelo()).toBeFalse();                      // la comprobación respondió: se suelta
    });

    it('con la comprobación «sin dato» se puede repetir la decisión; si ya había quedado, el 409 lo dice y se suelta la duda', async () => {
      crear();
      pantalla.abrir('negar', programadoDeEjemplo());
      fixture.detectChanges();
      escribir('pp-motivo', 'No cumple la antigüedad');
      const comprobacion = await decidirIncierto(`${URL_LISTA}/7/negar`,
        req => req.flush('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' }));
      comprobacion.flush({ message: 'Bad Gateway' }, { status: 502, statusText: 'Bad Gateway' });
      fixture.detectChanges();
      expect(pantalla.comprobado()?.resultado).toBe('SIN_DATO');
      expect(pantalla.enVuelo()).toBeTrue();
      expect(texto()).toContain('Para repetir la decisión usa el botón del formulario');

      const reintento = pantalla.confirmar();
      const negar = http.expectOne(`${URL_LISTA}/7/negar`);
      expect(negar.request.body).toEqual({ motivo: 'No cumple la antigüedad' });
      expect(pantalla.enVuelo()).toBeTrue();
      negar.flush({ ok: false, codigo: 'ESTADO_INVALIDO', error: 'La solicitud está en estado NEGADO: ya no admite esa acción.' },
        { status: 409, statusText: 'Conflict' });
      await reintento;
      peticionLista().flush(paginaDe([programadoDeEjemplo({ estado: 'NEGADO' })]));
      fixture.detectChanges();
      expect(pantalla.incierto()).toBeNull();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(texto()).toContain('La solicitud ya cambió de estado');
      expect(texto()).toContain('ya no admite esa acción');
    });

    it('un 2xx de OTRA solicitud o con otro estado no es «hecho»: es una duda y se comprueba', async () => {
      crear();
      pantalla.abrir('aprobar', programadoDeEjemplo());
      fixture.detectChanges();
      const comprobacion = await decidirIncierto(`${URL_LISTA}/7/aprobar`, req => req.flush({ ok: true, id: 7, estado: 'EN_ESTUDIO' }));
      expect(pantalla.hecho()).toBeNull();
      expect(pantalla.incierto()).not.toBeNull();
      expect(texto()).not.toContain('quedó aprobada');
      comprobacion.flush(paginaDe([programadoDeEjemplo()]));
      peticionLista().flush(paginaDe([programadoDeEjemplo()]));
      fixture.detectChanges();
      expect(pantalla.comprobado()?.resultado).toBe('NO_QUEDO');
    });

    it('un 409 ESTADO_INVALIDO (ya la decidió alguien) no es incierto: se titula por su código y se recarga la lista', async () => {
      crear();
      pantalla.abrir('aprobar', programadoDeEjemplo());
      fixture.detectChanges();
      const envio = pantalla.confirmar();
      http.expectOne(`${URL_LISTA}/7/aprobar`).flush(
        { ok: false, codigo: 'ESTADO_INVALIDO', error: 'La solicitud está en estado APROBADO: ya no admite esa acción.', estado: 'APROBADO' },
        { status: 409, statusText: 'Conflict' });
      await envio;
      const lista = peticionLista();
      expect(lista.request.params.get('estado')).toBe('EN_ESTUDIO');
      lista.flush(paginaDe([]));
      fixture.detectChanges();
      expect(pantalla.incierto()).toBeNull();
      expect(texto()).toContain('La solicitud ya cambió de estado');
      expect(texto()).toContain('ya no admite esa acción');
    });
  });

  // ── Ajuste 4 (ROJO de las 13:11) ──────────────────────────────────────────────────────────────

  describe('Ajuste 4 (ROJO de las 13:11)', () => {
    it('esDecisionGuardada: ok, y si manda la fila, la MISMA solicitud en el estado de la acción', () => {
      const aprobar = { tipo: 'aprobar' as const, id: 7 };
      expect(esDecisionGuardada({ ok: true }, aprobar)).toBeTrue();
      expect(esDecisionGuardada({ ok: true, id: 7, estado: 'APROBADO' }, aprobar)).toBeTrue();
      expect(esDecisionGuardada({ ok: true, id: '7', estado: 'aprobado' }, aprobar)).toBeTrue();
      expect(esDecisionGuardada({ ok: true, id: 7, estado: 'NEGADO' }, { tipo: 'negar', id: 7 })).toBeTrue();
      expect(esDecisionGuardada({ ok: true, id: 7, estado: 'ANULADO' }, { tipo: 'anular', id: 7 })).toBeTrue();
      const malos: [string, unknown, { tipo: 'aprobar' | 'negar' | 'anular'; id: number }][] = [
        ['sin cuerpo', null, aprobar],
        ['ok como texto', { ok: 'true' }, aprobar],
        ['otra solicitud', { ok: true, id: 8 }, aprobar],
        ['id null (no vale 0 ni 7)', { ok: true, id: null }, aprobar],
        ['id vacío', { ok: true, id: '' }, aprobar],
        ['sigue en estudio', { ok: true, id: 7, estado: 'EN_ESTUDIO' }, aprobar],
        ['estado null', { ok: true, id: 7, estado: null }, aprobar],
        ['negar que quedó anulada', { ok: true, id: 7, estado: 'ANULADO' }, { tipo: 'negar', id: 7 }],
        ['anular que quedó negada', { ok: true, id: 7, estado: 'NEGADO' }, { tipo: 'anular', id: 7 }],
      ];
      for (const [caso, r, enviado] of malos) expect(esDecisionGuardada(r, enviado)).withContext(caso).toBeFalse();
    });

    describe('al aprobar', () => {
      beforeEach(() => {
        crear();
        pantalla.abrir('aprobar', programadoDeEjemplo());
        fixture.detectChanges();
      });

      it('un monto aprobado que no se entiende se marca bajo el campo y no se envía', async () => {
        const casos: [string, string][] = [
          ['-5000', 'sin signo'], ['1e5', 'solo números'], ['1,500.00', 'puntos para los miles'], ['4800.000', 'puntos para los miles'],
        ];
        for (const [malo, aviso] of casos) {
          escribir('pp-ap-monto', malo);
          expect(pantalla.montoAprobado()).withContext(malo).toBeNull();
          expect(pantalla.errorMontoAprobado()).withContext(malo).toContain(aviso);
          expect(pantalla.errorDeAccion()).withContext(malo).toContain(aviso);
          expect(texto()).withContext(malo).toContain(aviso);          // se ve ya, sin pulsar el botón
          expect(campo('pp-ap-monto').value).withContext(malo).toBe(malo);
          await pantalla.confirmar();
          http.expectNone(`${URL_LISTA}/7/aprobar`);
        }
      });

      it('cuotas aprobadas: campo de texto; «2.5», «1e1» se señalan y no se envían; vacío = las solicitadas', async () => {
        const c = campo('pp-ap-cuotas');
        expect(c.type).toBe('text');
        expect(c.getAttribute('inputmode')).toBe('numeric');
        for (const malo of ['2.5', '1e1', '-2', '0']) {
          escribir('pp-ap-cuotas', malo);
          expect(pantalla.cuotasAprobadas()).withContext(malo).toBeNull();
          expect(pantalla.errorCuotasAprobadas()).withContext(malo).toBe('Escribe las cuotas como un número entero (1, 2, 3…).');
          expect(texto()).withContext(malo).toContain('Escribe las cuotas como un número entero (1, 2, 3…).');
          expect(c.value).withContext(malo).toBe(malo);
          await pantalla.confirmar();
          http.expectNone(`${URL_LISTA}/7/aprobar`);
        }

        // Vacío: se aprueban las solicitadas (no viaja `cuotas_aprobadas`, ni el valor de antes).
        escribir('pp-ap-cuotas', '');
        expect(pantalla.errorDeAccion()).toBeNull();
        let envio = pantalla.confirmar();
        let req = http.expectOne(`${URL_LISTA}/7/aprobar`);
        expect(Object.keys(req.request.body)).not.toContain('cuotas_aprobadas');
        req.flush({ ok: false, codigo: 'QUINCENA_INVALIDA', error: 'Esa quincena ya cerró.' }, { status: 400, statusText: 'Bad Request' });
        await envio;
        fixture.detectChanges();

        escribir('pp-ap-cuotas', '3');
        envio = pantalla.confirmar();
        req = http.expectOne(`${URL_LISTA}/7/aprobar`);
        expect(req.request.body.cuotas_aprobadas).toBe(3);
        req.flush({ ok: true, id: 7, estado: 'APROBADO' });
        await envio;
        responderTrasDecidir();
        expect(texto()).toContain('quedó aprobada');
      });
    });
  });
});
