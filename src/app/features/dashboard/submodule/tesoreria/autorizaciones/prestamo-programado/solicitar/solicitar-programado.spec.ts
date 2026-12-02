import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';

import { environment } from '@/environments/environment';
import { ResultadoBusqueda } from '../../../../treasury/service/tesoreria-api.service';
import { panelDeEjemplo } from '../../pruebas/datos-de-prueba';
import { paginaDe, programadoCreado, programadoDeEjemplo, quincenasDeEjemplo } from '../pruebas-programado';
import { ALMACEN_SOLICITUD_EN_DUDA, SolicitarProgramado, esProgramadoCreado } from './solicitar-programado';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2`;
const URL_PANEL = `${BASE}/personas/1099999001/panel`;
const URL_PROGRAMADOS = `${BASE}/programados`;
const URL_QUINCENAS = `${BASE}/programados/quincenas`;

const PERSONA = { numero_documento: '1099999001', nombre: 'ANA MARIA PEREZ GOMEZ', estado: 'HABILITADO' } as ResultadoBusqueda;

/** Condiciones de préstamo programado tal como hoy las da el servidor (4 cuotas, tope 250.000). */
const CONDICIONES = { multiplo: 0, cuotas_por_defecto: 4, cuotas_maximas: 4, cuotas_sin_observacion: null, monto_maximo: 250000, formas_pago: null };

describe('SolicitarProgramado (pestaña Solicitar del préstamo programado)', () => {
  let fixture: ComponentFixture<SolicitarProgramado>;
  let pantalla: SolicitarProgramado;
  let http: HttpTestingController;

  const peticionPanel = (): TestRequest => http.expectOne(r => r.url === URL_PANEL);
  const texto = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const boton = (): HTMLButtonElement =>
    (fixture.nativeElement as HTMLElement).querySelector('button[type="submit"]') as HTMLButtonElement;

  /** Elige a la persona y responde el primer panel (tipo PROGRAMADO). */
  const atender = (cambios: Parameters<typeof panelDeEjemplo>[0] = {}) => {
    pantalla.alElegirPersona(PERSONA);
    const req = peticionPanel();
    expect(req.request.params.get('tipo_operacion')).toBe('PROGRAMADO');
    req.flush(panelDeEjemplo({ condiciones: CONDICIONES, ...cambios }));
    fixture.detectChanges();
  };

  const campoValor = (): HTMLInputElement => (fixture.nativeElement as HTMLElement).querySelector('#pp-valor') as HTMLInputElement;

  /** Escribe (o pega) el texto entero de una vez. */
  const escribirValor = (valor: string) => {
    const campo = campoValor();
    campo.value = valor;
    campo.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };

  /** Teclea el texto carácter a carácter, como la cajera (un evento `input` por tecla). */
  const teclearValor = (texto: string) => {
    const campo = campoValor();
    for (const tecla of texto) {
      campo.value += tecla;
      campo.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
  };

  const esPost = (r: { url: string; method: string }) => r.url === URL_PROGRAMADOS && r.method === 'POST';
  const esConsulta = (r: { url: string; method: string }) => r.url === URL_PROGRAMADOS && r.method === 'GET';
  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const botonPorTexto = (t: string): HTMLButtonElement =>
    Array.from(raiz().querySelectorAll('button')).find(b => (b.textContent ?? '').replace(/\s+/g, ' ').trim().startsWith(t)) as HTMLButtonElement;
  const campos = (): HTMLFieldSetElement => raiz().querySelector('fieldset.autz-campos') as HTMLFieldSetElement;

  /** Deja pasar la espera del recálculo y responde el panel. */
  const responderRecalculo = (cambios: Parameters<typeof panelDeEjemplo>[0] = {}) => {
    jasmine.clock().tick(400);
    const req = peticionPanel();
    req.flush(panelDeEjemplo({ condiciones: CONDICIONES, ...cambios }));
    fixture.detectChanges();
    return req;
  };

  /** Tras radicar se vuelven a pedir el panel (sin monto) y las quincenas. */
  const responderTrasRadicar = () => {
    const refresco = peticionPanel();
    expect(refresco.request.params.has('monto')).toBeFalse();
    refresco.flush(panelDeEjemplo({ condiciones: CONDICIONES }));
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    fixture.detectChanges();
  };

  beforeEach(async () => {
    // Una duda guardada por otra prueba se retomaría al crear la pestaña.
    sessionStorage.removeItem(ALMACEN_SOLICITUD_EN_DUDA);
    jasmine.clock().install();
    await TestBed.configureTestingModule({
      imports: [SolicitarProgramado],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SolicitarProgramado);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    fixture.detectChanges();
  });

  afterEach(() => {
    http.verify();
    fixture.destroy();
    jasmine.clock().uninstall();
    sessionStorage.removeItem(ALMACEN_SOLICITUD_EN_DUDA);
  });

  it('arranca invitando a buscar y con las quincenas del servidor', () => {
    expect(texto()).toContain('Busca a la persona que solicita el préstamo');
    expect(pantalla.quincenas().length).toBe(3);
  });

  it('consulta el panel como PROGRAMADO y toma del servidor el máximo y las cuotas (sin números quemados)', () => {
    atender();
    expect(pantalla.montoMaximo()).toBe(250000);
    expect(pantalla.cuotas()).toBe(4);
    expect(pantalla.opcionesCuotas()).toEqual([1, 2, 3, 4]);
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('input[name="pp-cuotas"]').length).toBe(4);
    const t = texto();
    expect(t).toContain('Hasta $ 250.000');
    expect(t).toContain('Hasta 4 cuotas quincenales');
    expect(t).toContain('Cupo disponible para préstamo');
  });

  it('si el servidor sube los máximos, la pantalla los sigue', () => {
    atender({ condiciones: { ...CONDICIONES, monto_maximo: 500000, cuotas_maximas: 6, cuotas_por_defecto: 2 } });
    expect(pantalla.montoMaximo()).toBe(500000);
    expect(pantalla.opcionesCuotas()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(pantalla.cuotas()).toBe(2);
    escribirValor('400000');
    expect(pantalla.errorValor()).toBeNull();
    responderRecalculo();
  });

  it('por encima del máximo del servidor avisa y ofrece usar el máximo', () => {
    atender();
    escribirValor('300000');
    expect(pantalla.errorValor()).toContain('El máximo para un préstamo programado es $ 250.000');
    expect(boton().disabled).toBeTrue();
    expect(texto()).toContain('Usar el máximo: $ 250.000');
    responderRecalculo();

    pantalla.ponerValor(250000);
    fixture.detectChanges();
    expect(pantalla.errorValor()).toBeNull();
    expect(boton().disabled).toBeFalse();
    responderRecalculo();
  });

  it('sin tope en el servidor (0) no inventa uno; el múltiplo solo aplica si el servidor lo da', () => {
    atender({ condiciones: { ...CONDICIONES, monto_maximo: 0, multiplo: 0 } });
    expect(pantalla.montoMaximo()).toBeNull();
    escribirValor('1234567');
    expect(pantalla.errorValor()).toBeNull();
    responderRecalculo();
  });

  it('con múltiplo del servidor solo acepta múltiplos', () => {
    atender({ condiciones: { ...CONDICIONES, multiplo: 10000 } });
    escribirValor('155000');
    expect(pantalla.errorValor()).toContain('múltiplos de $ 10.000');
    responderRecalculo();
  });

  it('las reglas que no cumple NO apagan el botón: van como dictamen', () => {
    atender({
      cupo: {
        aprobado: false, motivo: 'Pertenece al fondo de empleados.', cupo_disponible: 0,
        reglas: [{ codigo: 'FONDO', nombre: 'Fondo de empleados', estado: 'NO_CUMPLE', bloquea: true, mensaje: 'Ahorra en el fondo.' }],
      },
    });
    escribirValor('200000');
    expect(pantalla.dictamenPrevioNegativo()).toBeTrue();
    expect(pantalla.puedeSolicitar()).toBeTrue();
    expect(boton().disabled).toBeFalse();
    expect(texto()).toContain('queda anotado como dictamen');
    responderRecalculo();
  });

  it('refresca el panel con monto y cuotas tras la espera (una sola consulta)', () => {
    atender();
    escribirValor('2');
    escribirValor('200000');
    jasmine.clock().tick(399);
    http.expectNone(r => r.url === URL_PANEL);
    jasmine.clock().tick(1);
    const req = peticionPanel();
    expect(req.request.params.get('monto')).toBe('200000');
    expect(req.request.params.get('cuotas')).toBe('4');
    req.flush(panelDeEjemplo({ condiciones: CONDICIONES }));
    fixture.detectChanges();
  });

  it('radica con POST /v2/programados; «la próxima quincena» es no mandar quincena_pago', async () => {
    atender();
    escribirValor('200000');
    responderRecalculo();
    pantalla.elegirCuotas(2);
    responderRecalculo();

    const envio = pantalla.solicitar();
    const req = http.expectOne(r => r.url === URL_PROGRAMADOS && r.method === 'POST');
    expect(req.request.body).toEqual({ numero_documento: '1099999001', monto: 200000, cuotas: 2, observacion: null });
    expect(Object.keys(req.request.body)).not.toContain('quincena_pago');
    expect(Object.keys(req.request.body)).not.toContain('solicitado_por');
    req.flush(programadoCreado({ cuotas: 2 }));
    await envio;
    responderTrasRadicar();

    const t = texto();
    expect(t).toContain('Solicitud registrada');
    expect(t).toContain('PRO-261111-0001');
    expect(t).toContain('En estudio');
    expect(t).toContain('$ 200.000');
    expect(t).toContain('2 cuotas');
    expect(t).toContain('15/11/2026');
    expect(t).toContain('no está aprobada');
    expect(t).toContain('Otra solicitud');
    expect(boton()).toBeNull();
  });

  it('con quincena elegida y observación, viajan en el cuerpo', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();
    const selector = (fixture.nativeElement as HTMLElement).querySelector('#pp-quincena') as HTMLSelectElement;
    selector.value = '2026-11-30';
    selector.dispatchEvent(new Event('change'));
    const observacion = (fixture.nativeElement as HTMLElement).querySelector('#pp-observacion') as HTMLInputElement;
    observacion.value = '  Arreglo del techo ';
    observacion.dispatchEvent(new Event('input'));

    const envio = pantalla.solicitar();
    const req = http.expectOne(r => r.url === URL_PROGRAMADOS && r.method === 'POST');
    expect(req.request.body).toEqual({
      numero_documento: '1099999001', monto: 150000, cuotas: 4, observacion: 'Arreglo del techo', quincena_pago: '2026-11-30',
    });
    req.flush(programadoCreado({ monto: 150000, quincena_pago: '2026-11-30' }));
    await envio;
    responderTrasRadicar();
    expect(texto()).toContain('30/11/2026');
  });

  it('muestra el dictamen (no cumple, motivo, cupo y reglas) dejando claro que no bloquea', async () => {
    atender();
    escribirValor('200000');
    responderRecalculo();
    const envio = pantalla.solicitar();
    http.expectOne(r => r.url === URL_PROGRAMADOS && r.method === 'POST').flush(programadoCreado({
      evaluacion: {
        aprobado: false, motivo: 'No cumple la antigüedad mínima.', cupo_disponible: 0,
        reglas: [
          { codigo: 'ANT', nombre: 'Antigüedad mínima', estado: 'NO_CUMPLE', bloquea: true, mensaje: 'Lleva menos de 2 meses.' },
          { codigo: 'TOPE', nombre: 'Tope fijo', estado: 'CUMPLE', bloquea: false, mensaje: 'Dentro del tope.' },
        ],
      },
    }));
    await envio;
    responderTrasRadicar();

    const t = texto();
    expect(t).toContain('Dictamen: hoy no cumple todas las condiciones');
    expect(t).toContain('No cumple la antigüedad mínima.');
    expect(t).toContain('Antigüedad mínima');
    expect(t).toContain('Lleva menos de 2 meses.');
    expect(t).not.toContain('Dentro del tope.');
    expect(t).toContain('No la bloquea');
    expect(t).toContain('En estudio');
  });

  it('con dictamen favorable lo dice', async () => {
    atender();
    escribirValor('200000');
    responderRecalculo();
    const envio = pantalla.solicitar();
    http.expectOne(r => r.url === URL_PROGRAMADOS && r.method === 'POST').flush(programadoCreado());
    await envio;
    responderTrasRadicar();
    expect(texto()).toContain('Dictamen: cumple las condiciones del préstamo');
    expect(texto()).toContain('$ 250.000');
  });

  it('muestra los rechazos del servidor por su código, con su mensaje', async () => {
    const casos: [number, string, string, string][] = [
      [409, 'PERSONA_INACTIVA_O_BLOQUEADA', 'Esta persona no puede solicitar el préstamo', 'La persona está retirada desde el 01/11/2026.'],
      [400, 'MONTO_SUPERA_MAXIMO', 'El monto supera el máximo permitido', 'El máximo del préstamo programado es $250.000.'],
      [400, 'CUOTAS_INVALIDAS', 'El número de cuotas no es válido', 'Las cuotas deben estar entre 1 y 4.'],
    ];
    atender();
    escribirValor('200000');
    responderRecalculo();
    for (const [estado, codigo, titulo, mensaje] of casos) {
      const envio = pantalla.solicitar();
      http.expectOne(r => r.url === URL_PROGRAMADOS && r.method === 'POST')
        .flush({ ok: false, codigo, error: mensaje }, { status: estado, statusText: 'Error' });
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      expect(pantalla.rechazo()?.codigo).withContext(codigo).toBe(codigo);
      expect(texto()).withContext(codigo).toContain(titulo);
      expect(texto()).withContext(codigo).toContain(mensaje);
      expect(pantalla.creada()).withContext(codigo).toBeNull();
    }
  });

  it('sin conexión NO hay solicitud registrada falsa ni «no se pudo»: no se sabe, y se consultan sus solicitudes en estudio', async () => {
    atender();
    escribirValor('200000');
    responderRecalculo();
    const envio = pantalla.solicitar();
    http.expectOne(esPost).error(new ProgressEvent('error'), { status: 0 });
    await envio;
    fixture.detectChanges();
    expect(pantalla.creada()).toBeNull();
    expect(pantalla.rechazo()).toBeNull();
    expect(pantalla.incierto()?.sinConexion).toBeTrue();
    expect(texto()).toContain('No sabemos si la solicitud quedó registrada');
    expect(texto()).toContain('No llegó una respuesta clara del servidor');
    expect(texto()).not.toContain('Solicitud registrada');
    expect(texto()).not.toContain('No se registró');

    // La consulta sale sola, con la cédula ENVIADA y solo lo que está en estudio.
    const consulta = http.expectOne(esConsulta);
    expect(consulta.request.params.get('q')).toBe('1099999001');
    expect(consulta.request.params.get('estado')).toBe('EN_ESTUDIO');
    consulta.flush(paginaDe([]));
    fixture.detectChanges();
    expect(texto()).toContain('Esta persona no tiene solicitudes en estudio');
  });

  it('doble clic o Enter repetido radica UNA sola vez', async () => {
    atender();
    escribirValor('200000');
    responderRecalculo();
    const a = pantalla.solicitar();
    const b = pantalla.solicitar();
    const c = pantalla.solicitar();
    const peticiones = http.match(r => r.url === URL_PROGRAMADOS && r.method === 'POST');
    expect(peticiones.length).toBe(1);
    peticiones[0].flush(programadoCreado());
    await Promise.all([a, b, c]);
    responderTrasRadicar();

    // Ya radicada, otro Enter tampoco manda nada.
    await pantalla.solicitar();
    http.expectNone(r => r.url === URL_PROGRAMADOS && r.method === 'POST');
  });

  it('sin monto no envía y señala el campo', async () => {
    atender();
    await pantalla.solicitar();
    fixture.detectChanges();
    http.expectNone(r => r.url === URL_PROGRAMADOS && r.method === 'POST');
    expect(texto()).toContain('Escribe el monto que solicita.');
  });

  it('si la persona no está en tesorería lo dice y no muestra formulario', () => {
    pantalla.alElegirPersona(PERSONA);
    peticionPanel().flush({ existe: false, numero_documento: '1099999001', mensaje: 'No está registrada en tesorería.' });
    fixture.detectChanges();
    expect(texto()).toContain('No está registrada en tesorería.');
    expect(boton()).toBeNull();
  });

  it('si el panel no carga muestra el error y deja reintentar', () => {
    pantalla.alElegirPersona(PERSONA);
    peticionPanel().error(new ProgressEvent('error'), { status: 0 });
    fixture.detectChanges();
    expect(texto()).toContain('No se pudo consultar a la persona');
    pantalla.reintentarPanel();
    peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
    fixture.detectChanges();
    expect(texto()).toContain('Solicitar préstamo programado');
  });

  it('«Otra solicitud» deja la pestaña limpia para la siguiente persona', async () => {
    atender();
    escribirValor('200000');
    responderRecalculo();
    const envio = pantalla.solicitar();
    http.expectOne(r => r.url === URL_PROGRAMADOS && r.method === 'POST').flush(programadoCreado());
    await envio;
    responderTrasRadicar();

    pantalla.otra();
    fixture.detectChanges();
    expect(pantalla.documento()).toBeNull();
    expect(pantalla.creada()).toBeNull();
    expect(pantalla.valorTexto()).toBe('');
    expect(pantalla.cuotas()).toBeNull();
    expect(texto()).toContain('Busca a la persona que solicita el préstamo');
  });

  it('si las quincenas no cargan, igual se puede radicar con «la próxima»', () => {
    // Se rehace la pantalla con el servicio de quincenas caído.
    fixture.destroy();
    fixture = TestBed.createComponent(SolicitarProgramado);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(URL_QUINCENAS).error(new ProgressEvent('error'), { status: 0 });
    atender();
    escribirValor('200000');
    expect(pantalla.quincenas()).toEqual([]);
    expect(pantalla.puedeSolicitar()).toBeTrue();
    expect(texto()).toContain('La próxima quincena');
    responderRecalculo();
  });

  // ── Montos: lo tecleado es lo que se envía (nada de ×100) ─────────────────────────────────────

  describe('monto tecleado', () => {
    /** Radica lo que haya en pantalla y devuelve el cuerpo del POST. */
    const radicar = async (): Promise<any> => {
      const envio = pantalla.solicitar();
      const req = http.expectOne(esPost);
      const cuerpo = req.request.body;
      req.flush(programadoCreado({ monto: cuerpo.monto }));
      await envio;
      responderTrasRadicar();
      return cuerpo;
    };

    it('«200000,00» carácter a carácter se envía como 200.000 y la pantalla dice que no hay centavos', async () => {
      atender();
      teclearValor('200000,00');
      expect(campoValor().value).toBe('200000,00');              // mientras se teclea no se reescribe
      expect(pantalla.valor()).toBe(200000);
      expect(texto()).toContain('Sin centavos: se toma $ 200.000');
      expect(pantalla.errorValor()).toBeNull();
      responderRecalculo();
      expect((await radicar()).monto).toBe(200000);
    });

    it('«100000.00» carácter a carácter se envía como 100.000', async () => {
      atender();
      teclearValor('100000.00');
      expect(pantalla.valor()).toBe(100000);
      expect(texto()).toContain('Sin centavos: se toma $ 100.000');
      responderRecalculo();
      expect((await radicar()).monto).toBe(100000);
    });

    it('pegar «4.800,00» se envía como 4.800', async () => {
      atender();
      escribirValor('4.800,00');
      expect(pantalla.valor()).toBe(4800);
      expect(texto()).toContain('Sin centavos: se toma $ 4.800');
      responderRecalculo();
      expect((await radicar()).monto).toBe(4800);
    });

    it('al salir del campo deja el entero con puntos y al entrar, solo los dígitos', () => {
      atender();
      teclearValor('200000,00');
      campoValor().dispatchEvent(new Event('blur'));
      expect(campoValor().value).toBe('200.000');
      campoValor().dispatchEvent(new Event('focus'));
      expect(campoValor().value).toBe('200000');
      expect(pantalla.valor()).toBe(200000);
      responderRecalculo();
    });

    it('el campo pide teclado decimal (deja escribir la coma)', () => {
      atender();
      expect(campoValor().getAttribute('inputmode')).toBe('decimal');
    });
  });

  // ── Envío en vuelo ────────────────────────────────────────────────────────────────────────────

  it('con la solicitud en vuelo no se cambia de persona ni se cancela, los campos se apagan y el resultado es de quien se envió', async () => {
    atender();
    escribirValor('200000');
    responderRecalculo();
    expect(pantalla.enVuelo()).toBeFalse();

    const envio = pantalla.solicitar();
    const post = http.expectOne(esPost);
    fixture.detectChanges();
    expect(pantalla.enVuelo()).toBeTrue();
    expect(campos().disabled).toBeTrue();
    expect(raiz().querySelector('.buscador-tarjeta')?.hasAttribute('inert')).toBeTrue();
    expect(botonPorTexto('Cancelar').disabled).toBeTrue();

    // Aunque algo llamara a los métodos, no cambian de persona ni limpian la pestaña.
    pantalla.alElegirPersona({ numero_documento: '2000000002', nombre: 'OTRA PERSONA', estado: 'HABILITADO' } as ResultadoBusqueda);
    pantalla.otra();
    expect(pantalla.documento()).toBe('1099999001');
    // (Al apagarse el fieldset el navegador saca el foco del monto y queda con miles: es el mismo valor.)
    expect(pantalla.valor()).toBe(200000);
    http.expectNone(r => r.url.includes('/personas/2000000002/'));

    post.flush(programadoCreado());
    await envio;
    responderTrasRadicar();
    expect(pantalla.enVuelo()).toBeFalse();
    expect(pantalla.enviadaPara()).toEqual({ documento: '1099999001', nombre: 'ANA MARIA PEREZ GOMEZ' });
    expect(texto()).toContain('para ANA MARIA PEREZ GOMEZ');
    expect(raiz().querySelector('.buscador-tarjeta')?.hasAttribute('inert')).toBeFalse();
  });

  // ── Resultado incierto ────────────────────────────────────────────────────────────────────────

  describe('resultado incierto (el servidor no tiene clave de idempotencia)', () => {
    const YA_EN_ESTUDIO = programadoDeEjemplo({
      id: 7, codigo: 'PRO-261112-0004', monto: 200000, cuotas: 4, solicitado_en: '2026-11-12T14:05:00Z',
    });

    /** Deja la pestaña con un envío incierto (504 del gateway por defecto) y devuelve la consulta pendiente. */
    const enviarIncierto = async (responder: (req: TestRequest) => void) => {
      atender();
      escribirValor('200000');
      responderRecalculo();
      const envio = pantalla.solicitar();
      responder(http.expectOne(esPost));
      await envio;
      fixture.detectChanges();
      return http.expectOne(esConsulta);
    };

    it('504: bloquea todo hasta MOSTRAR las solicitudes en estudio; después deja reintentar con los mismos datos', async () => {
      const consulta = await enviarIncierto(req => req.flush('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' }));
      expect(pantalla.incierto()?.estado).toBe(504);
      expect(texto()).toContain('No sabemos si la solicitud quedó registrada');
      expect(texto()).not.toContain('No se registró la solicitud');
      expect(texto()).toContain('Consultando las solicitudes en estudio');

      // Mientras no se ve la lista: no se reenvía, no se cambia de persona, no se cancela, campos apagados.
      expect(pantalla.enVuelo()).toBeTrue();
      expect(pantalla.puedeSolicitar()).toBeFalse();
      expect(campos().disabled).toBeTrue();
      expect(raiz().querySelector('.buscador-tarjeta')?.hasAttribute('inert')).toBeTrue();
      expect(botonPorTexto('Cancelar').disabled).toBeTrue();
      expect(botonPorTexto('No aparece: volver a intentar').disabled).toBeTrue();
      await pantalla.solicitar();
      http.expectNone(esPost);
      await pantalla.reintentarTrasIncierto();
      http.expectNone(esPost);
      pantalla.alElegirPersona({ numero_documento: '2000000002', nombre: 'OTRA', estado: 'HABILITADO' } as ResultadoBusqueda);
      pantalla.otra();
      expect(pantalla.documento()).toBe('1099999001');

      // Llega la lista (con filas de otra cédula que `q` también encontró: no cuentan).
      consulta.flush(paginaDe([YA_EN_ESTUDIO, programadoDeEjemplo({ id: 99, codigo: 'PRO-OTRA', numero_documento: '10999990012' })]));
      fixture.detectChanges();
      expect(pantalla.enEstudio()?.map(f => f.codigo)).toEqual(['PRO-261112-0004']);
      const t = texto();
      expect(t).toContain('Solicitudes en estudio de esta persona (1)');
      expect(t).toContain('PRO-261112-0004');
      expect(t).toContain('$ 200.000');
      expect(t).toContain('4 cuotas');
      expect(t).toContain('12/11/2026');
      expect(t).not.toContain('PRO-OTRA');
      // Ajuste 4: ver la lista NO suelta la duda (antes aquí ya se podía salir): hay que elegir.
      expect(pantalla.enVuelo()).toBeTrue();
      expect(campos().disabled).toBeTrue();                      // y los datos siguen quietos
      expect(pantalla.puedeSolicitar()).toBeFalse();
      expect(botonPorTexto('No aparece: volver a intentar').disabled).toBeFalse();

      // «No aparece: volver a intentar» reenvía lo mismo.
      const reintento = pantalla.reintentarTrasIncierto();
      const post = http.expectOne(esPost);
      expect(post.request.body).toEqual({ numero_documento: '1099999001', monto: 200000, cuotas: 4, observacion: null });
      post.flush(programadoCreado());
      await reintento;
      responderTrasRadicar();
      expect(pantalla.incierto()).toBeNull();
      expect(pantalla.enVuelo()).toBeFalse();                    // el reintento tuvo respuesta clara: se suelta
      expect(sessionStorage.getItem(ALMACEN_SOLICITUD_EN_DUDA)).toBeNull();
      expect(texto()).toContain('Solicitud registrada');
    });

    it('un 2xx SIN cuerpo no es «registrada»: es incierto; si ya aparece, se pasa a otra persona sin reenviar', async () => {
      const consulta = await enviarIncierto(req => req.flush(null));
      expect(pantalla.creada()).toBeNull();
      expect(pantalla.incierto()).not.toBeNull();
      expect(texto()).not.toContain('Solicitud registrada');
      consulta.flush(paginaDe([YA_EN_ESTUDIO]));
      fixture.detectChanges();
      expect(botonPorTexto('Ya aparece: atender a otra persona').disabled).toBeFalse();

      pantalla.dejarTrasIncierto();
      fixture.detectChanges();
      http.expectNone(esPost);
      expect(pantalla.incierto()).toBeNull();
      expect(pantalla.documento()).toBeNull();
      expect(texto()).toContain('Busca a la persona que solicita el préstamo');
    });

    it('un 2xx sin código ni id (cuerpo inesperado) tampoco es «registrada»', async () => {
      const consulta = await enviarIncierto(req => req.flush({ ok: true }, { status: 201, statusText: 'Created' }));
      expect(pantalla.creada()).toBeNull();
      expect(pantalla.incierto()).not.toBeNull();
      consulta.flush(paginaDe([]));
    });

    it('un 500 sin código también es incierto', async () => {
      const consulta = await enviarIncierto(req => req.flush({ message: 'Internal Server Error' }, { status: 500, statusText: 'Error' }));
      expect(pantalla.incierto()?.estado).toBe(500);
      expect(pantalla.rechazo()).toBeNull();
      consulta.flush(paginaDe([]));
    });

    it('si la consulta de comprobación falla, sigue bloqueado y deja volver a consultar', async () => {
      const consulta = await enviarIncierto(req => req.error(new ProgressEvent('error'), { status: 0 }));
      consulta.error(new ProgressEvent('error'), { status: 0 });
      fixture.detectChanges();
      expect(texto()).toContain('No se pudieron consultar');
      expect(pantalla.enVuelo()).toBeTrue();
      expect(pantalla.puedeReintentarTrasIncierto()).toBeFalse();
      expect(botonPorTexto('No aparece: volver a intentar').disabled).toBeTrue();

      botonPorTexto('Volver a consultar').click();
      const otra = http.expectOne(esConsulta);
      expect(otra.request.params.get('q')).toBe('1099999001');
      otra.flush(paginaDe([]));
      fixture.detectChanges();
      // Ajuste 4: con la lista a la vista la duda sigue abierta hasta que la cajera elija.
      expect(pantalla.enVuelo()).toBeTrue();
      expect(pantalla.puedeReintentarTrasIncierto()).toBeTrue();
    });

    it('un rechazo con código del servidor NO es incierto: se muestra y deja corregir', async () => {
      atender();
      escribirValor('200000');
      responderRecalculo();
      const envio = pantalla.solicitar();
      http.expectOne(esPost).flush({ ok: false, codigo: 'QUINCENA_INVALIDA', error: 'La quincena ya pasó.' }, { status: 400, statusText: 'Bad Request' });
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      http.expectNone(esConsulta);
      expect(pantalla.incierto()).toBeNull();
      expect(texto()).toContain('La quincena de pago no es válida');
      expect(campos().disabled).toBeFalse();
    });
  });

  // ── Ajuste 4 (ROJO de las 13:11) ──────────────────────────────────────────────────────────────

  describe('Ajuste 4 (ROJO de las 13:11)', () => {
    const YA_EN_ESTUDIO = programadoDeEjemplo({ id: 7, codigo: 'PRO-261112-0004', monto: 200000, cuotas: 4 });
    /** Texto de la pestaña con los espacios y saltos de línea reducidos a uno. */
    const textoPlano = (): string => texto().replace(/\s+/g, ' ');

    it('«Usar el máximo» pone SU valor aunque el foco dispare en el acto, antes de repintar (era el motivo del ROJO)', async () => {
      atender();
      teclearValor('300000');
      expect(pantalla.errorValor()).toContain('El máximo para un préstamo programado es $ 250.000');
      responderRecalculo();
      const campo = campoValor();
      expect(campo.value).toBe('300000');
      // En el navegador `focus()` dispara el evento `focus` EN EL ACTO, con el campo aún sin repintar.
      // Karma no tiene foco de documento: se reproduce igual, disparando el evento real dentro de `focus()`.
      const foco = spyOn(campo, 'focus').and.callFake(() => { campo.dispatchEvent(new Event('focus')); });
      botonPorTexto('Usar el máximo').click();
      expect(foco).toHaveBeenCalledTimes(1);
      expect(pantalla.valor()).toBe(250000);
      expect(campo.value).toBe('250000');                          // al entrar quedan los dígitos… del atajo
      fixture.detectChanges();
      expect(campo.value).toBe('250000');
      expect(pantalla.errorValor()).toBeNull();
      campo.dispatchEvent(new Event('blur'));
      expect(campo.value).toBe('250.000');
      const recalculo = responderRecalculo();
      expect(recalculo.request.params.get('monto')).toBe('250000');

      const envio = pantalla.solicitar();
      const req = http.expectOne(esPost);
      expect(req.request.body.monto).toBe(250000);
      req.flush(programadoCreado({ monto: 250000 }));
      await envio;
      responderTrasRadicar();
      expect(texto()).toContain('$ 250.000');
    });

    it('lo que no se entiende como monto se marca y no se envía: signo, letras, formato gringo, miles mal formados', async () => {
      atender();
      const casos: [string, string][] = [
        ['-5000', 'sin signo'], ['1e5', 'solo números'], ['1,500.00', 'puntos para los miles'], ['4800.000', 'puntos para los miles'],
      ];
      for (const [malo, aviso] of casos) {
        escribirValor(malo);
        expect(pantalla.valor()).withContext(malo).toBeNull();
        expect(pantalla.errorValor()).withContext(malo).toContain(aviso);
        expect(texto()).withContext(malo).toContain(aviso);
        expect(campoValor().value).withContext(malo).toBe(malo);     // no se reescribe ni se adivina
        expect(boton().disabled).withContext(malo).toBeTrue();
        await pantalla.solicitar();
        http.expectNone(esPost);
      }
      jasmine.clock().tick(400);
      http.match(r => r.url === URL_PANEL).forEach(r => r.flush(panelDeEjemplo({ condiciones: CONDICIONES })));
    });

    it('cuotas en campo libre (sin máximo del servidor): «2.5», «1e1» o vacío no se envían ni se rellenan solas', async () => {
      const LIBRES = { ...CONDICIONES, cuotas_maximas: null };
      atender({ condiciones: LIBRES });
      const campo = raiz().querySelector('#pp-cuotas') as HTMLInputElement;
      expect(campo.type).toBe('text');
      expect(campo.getAttribute('inputmode')).toBe('numeric');
      expect(campo.value).toBe('4');                                // las por defecto del servidor
      escribirValor('200000');
      const escribirCuotas = (t: string) => {
        campo.value = t;
        campo.dispatchEvent(new Event('input'));
        fixture.detectChanges();
      };
      for (const malo of ['', '1e1', '2.5']) {
        escribirCuotas(malo);
        expect(pantalla.cuotas()).withContext(malo).toBeNull();
        expect(pantalla.errorCuotas()).withContext(malo).toBe('Escribe las cuotas como un número entero (1, 2, 3…).');
        expect(pantalla.puedeSolicitar()).withContext(malo).toBeFalse();
        expect(campo.value).withContext(malo).toBe(malo);
      }
      // Se ve sin tener que pulsar el botón (que está apagado).
      expect(texto()).toContain('Escribe las cuotas como un número entero (1, 2, 3…).');
      // Un recálculo del panel no vuelve a poner las cuotas por defecto encima de lo escrito.
      responderRecalculo({ condiciones: LIBRES });
      expect(campo.value).toBe('2.5');
      expect(pantalla.cuotas()).toBeNull();
      await pantalla.solicitar();
      http.expectNone(esPost);

      escribirCuotas('3');
      expect(pantalla.cuotas()).toBe(3);
      expect(pantalla.errorCuotas()).toBeNull();
      responderRecalculo({ condiciones: LIBRES });
      const envio = pantalla.solicitar();
      const req = http.expectOne(esPost);
      expect(req.request.body.cuotas).toBe(3);
      req.flush(programadoCreado({ cuotas: 3 }));
      await envio;
      responderTrasRadicar();
      expect(texto()).toContain('3 cuotas');
    });

    it('esProgramadoCreado: solo es «registrada» si trae ok, id real y código, y cuadra con lo enviado', () => {
      const enviado = { numero_documento: '1099999001', monto: 200000, cuotas: 4, observacion: null };
      expect(esProgramadoCreado(programadoCreado(), enviado)).toBeTrue();
      expect(esProgramadoCreado({ ...programadoCreado(), numero_documento: ' 1099999001 ' }, enviado)).toBeTrue();
      expect(esProgramadoCreado({ ...programadoCreado(), monto: '200000', id: '7' }, enviado)).toBeTrue();
      // Si no manda monto ni cuotas no hay con qué cotejar: vale lo demás.
      const sinMontoNiCuotas: Record<string, unknown> = { ...programadoCreado() };
      delete sinMontoNiCuotas['monto'];
      delete sinMontoNiCuotas['cuotas'];
      expect(esProgramadoCreado(sinMontoNiCuotas, enviado)).toBeTrue();

      const malos: [string, unknown][] = [
        ['id null', { ...programadoCreado(), id: null }],
        ['id vacío', { ...programadoCreado(), id: '' }],
        ['id 0', { ...programadoCreado(), id: 0 }],
        ['sin código', { ...programadoCreado(), codigo: ' ' }],
        ['sin ok', { ...programadoCreado(), ok: undefined }],
        ['otro monto', programadoCreado({ monto: 150000 })],
        ['monto null (no vale 0)', { ...programadoCreado(), monto: null }],
        ['monto vacío', { ...programadoCreado(), monto: '' }],
        ['otras cuotas', programadoCreado({ cuotas: 2 })],
        ['cuotas null', { ...programadoCreado(), cuotas: null }],
        ['otra cédula', programadoCreado({ numero_documento: '2000000002' })],
        ['cédula null', { ...programadoCreado(), numero_documento: null }],
        ['sin cuerpo', null],
      ];
      for (const [caso, r] of malos) expect(esProgramadoCreado(r, enviado)).withContext(caso).toBeFalse();
    });

    it('un 2xx con OTRO monto del que se envió no es «registrada»: es una duda y se consultan sus solicitudes', async () => {
      atender();
      escribirValor('200000');
      responderRecalculo();
      const envio = pantalla.solicitar();
      http.expectOne(esPost).flush(programadoCreado({ monto: 150000 }), { status: 201, statusText: 'Created' });
      await envio;
      fixture.detectChanges();
      expect(pantalla.creada()).toBeNull();
      expect(pantalla.incierto()).not.toBeNull();
      expect(texto()).toContain('No sabemos si la solicitud quedó registrada');
      expect(texto()).not.toContain('Solicitud registrada');
      http.expectOne(esConsulta).flush(paginaDe([]));
    });

    it('al quedar en duda guarda lo enviado en la sesión; ver la lista no la suelta; «Ya aparece» sí, y borra lo guardado', async () => {
      atender();
      escribirValor('200000');
      responderRecalculo();
      const envio = pantalla.solicitar();
      http.expectOne(esPost).error(new ProgressEvent('error'), { status: 0 });
      await envio;
      fixture.detectChanges();
      const guardado = JSON.parse(sessionStorage.getItem(ALMACEN_SOLICITUD_EN_DUDA) ?? 'null');
      expect(guardado?.enviado?.solicitud).toEqual({ numero_documento: '1099999001', monto: 200000, cuotas: 4, observacion: null });
      expect(guardado?.enviado?.nombre).toBe('ANA MARIA PEREZ GOMEZ');

      http.expectOne(esConsulta).flush(paginaDe([YA_EN_ESTUDIO]));
      fixture.detectChanges();
      expect(pantalla.enVuelo()).toBeTrue();                        // ver la lista ya no basta para salir
      expect(sessionStorage.getItem(ALMACEN_SOLICITUD_EN_DUDA)).not.toBeNull();

      botonPorTexto('Ya aparece: atender a otra persona').click();
      fixture.detectChanges();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(pantalla.incierto()).toBeNull();
      expect(pantalla.documento()).toBeNull();
      expect(sessionStorage.getItem(ALMACEN_SOLICITUD_EN_DUDA)).toBeNull();
      http.expectNone(esPost);
    });

    it('si el reintento tampoco tiene respuesta clara la duda sigue (y lo guardado también); un rechazo claro la suelta', async () => {
      atender();
      escribirValor('200000');
      responderRecalculo();
      let envio = pantalla.solicitar();
      http.expectOne(esPost).flush('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' });
      await envio;
      http.expectOne(esConsulta).flush(paginaDe([]));
      fixture.detectChanges();

      envio = pantalla.reintentarTrasIncierto();
      http.expectOne(esPost).error(new ProgressEvent('error'), { status: 0 });
      await envio;
      fixture.detectChanges();
      expect(pantalla.incierto()).not.toBeNull();
      expect(pantalla.enVuelo()).toBeTrue();
      expect(sessionStorage.getItem(ALMACEN_SOLICITUD_EN_DUDA)).not.toBeNull();
      expect(pantalla.puedeReintentarTrasIncierto()).toBeFalse();   // hasta volver a ver la lista
      http.expectOne(esConsulta).flush(paginaDe([]));
      fixture.detectChanges();
      expect(pantalla.puedeReintentarTrasIncierto()).toBeTrue();

      envio = pantalla.reintentarTrasIncierto();
      http.expectOne(esPost).flush(
        { ok: false, codigo: 'PERSONA_INACTIVA_O_BLOQUEADA', error: 'La persona está retirada.' }, { status: 409, statusText: 'Conflict' });
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      expect(pantalla.incierto()).toBeNull();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(sessionStorage.getItem(ALMACEN_SOLICITUD_EN_DUDA)).toBeNull();
      expect(texto()).toContain('Esta persona no puede solicitar el préstamo');
    });

    it('F5 con una solicitud en duda: se retoma bloqueada, con la persona abierta y la consulta de sus solicitudes en estudio', async () => {
      const solicitud = {
        numero_documento: '1099999001', monto: 150000, cuotas: 3, observacion: 'Arreglo del techo', quincena_pago: '2026-11-30',
      };
      fixture.destroy();
      sessionStorage.setItem(ALMACEN_SOLICITUD_EN_DUDA, JSON.stringify({
        clave: '11111111-2222-4333-8444-555555555555', enviado: { solicitud, nombre: 'ANA MARIA PEREZ GOMEZ' },
        en: '2026-11-12T16:00:00Z',
      }));
      fixture = TestBed.createComponent(SolicitarProgramado);
      pantalla = fixture.componentInstance;
      fixture.detectChanges();
      http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      const consulta = http.expectOne(esConsulta);
      expect(consulta.request.params.get('q')).toBe('1099999001');
      expect(consulta.request.params.get('estado')).toBe('EN_ESTUDIO');
      fixture.detectChanges();

      expect(pantalla.documento()).toBe('1099999001');
      expect(pantalla.valor()).toBe(150000);
      expect(pantalla.cuotas()).toBe(3);
      expect(pantalla.incierto()).not.toBeNull();
      expect(pantalla.enVuelo()).toBeTrue();
      const t = textoPlano();
      expect(t).toContain('La página se recargó con una solicitud sin confirmar: $ 150.000 en 3 cuotas para ANA MARIA PEREZ GOMEZ');
      expect(t).toContain('Lo que se envió: $ 150.000 en 3 cuotas, para la quincena del 30/11/2026 · «Arreglo del techo»');
      expect(t).toContain('Consultando las solicitudes en estudio');
      expect(campos().disabled).toBeTrue();
      expect(raiz().querySelector('.buscador-tarjeta')?.hasAttribute('inert')).toBeTrue();
      expect(botonPorTexto('No aparece: volver a intentar').disabled).toBeTrue();
      await pantalla.solicitar();
      http.expectNone(esPost);
      pantalla.otra();
      expect(pantalla.documento()).toBe('1099999001');

      consulta.flush(paginaDe([]));
      fixture.detectChanges();
      expect(texto()).toContain('Esta persona no tiene solicitudes en estudio');
      expect(pantalla.enVuelo()).toBeTrue();                         // ver la lista no basta para salir

      const reintento = pantalla.reintentarTrasIncierto();
      const post = http.expectOne(esPost);
      expect(post.request.body).toEqual(solicitud);                  // lo MISMO que se envió antes del F5
      expect(pantalla.enVuelo()).toBeTrue();
      expect(sessionStorage.getItem(ALMACEN_SOLICITUD_EN_DUDA)).not.toBeNull();   // guardado hasta tener respuesta
      post.flush(programadoCreado({ monto: 150000, cuotas: 3, quincena_pago: '2026-11-30' }));
      await reintento;
      responderTrasRadicar();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(sessionStorage.getItem(ALMACEN_SOLICITUD_EN_DUDA)).toBeNull();
      expect(texto()).toContain('Solicitud registrada');
    });

    it('lo guardado ilegible no bloquea la pestaña: se descarta', () => {
      fixture.destroy();
      sessionStorage.setItem(ALMACEN_SOLICITUD_EN_DUDA, JSON.stringify({ clave: 'x', enviado: { solicitud: { monto: 'mucho' } }, en: '' }));
      fixture = TestBed.createComponent(SolicitarProgramado);
      pantalla = fixture.componentInstance;
      fixture.detectChanges();
      http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
      expect(pantalla.incierto()).toBeNull();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(sessionStorage.getItem(ALMACEN_SOLICITUD_EN_DUDA)).toBeNull();
    });
  });
});
