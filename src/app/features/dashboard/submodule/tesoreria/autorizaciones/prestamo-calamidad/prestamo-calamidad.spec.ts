import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpRequest, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import Swal from 'sweetalert2';

import { environment } from '@/environments/environment';
import { SedeScopeService } from '@/app/shared/services/sede-scope/sede-scope.service';
import { ResultadoBusqueda } from '../../../treasury/service/tesoreria-api.service';
import { AprobacionGiros } from '../giros/giros';
import { autorizacionCreada, microtareas, panelDeEjemplo, sedeDePrueba } from '../pruebas/datos-de-prueba';
import { AutorizacionCreada } from '../servicios/autorizaciones-api';
import { ImpresionLibranza } from '../servicios/impresion-libranza';
import { fechaCorta, hoyBogota, inicioDeMes } from '../utiles/formato';
import { paginaDeCalamidad, prestamoDeEjemplo, prestamoGirado } from './datos-calamidad';
import { ALMACEN_INTENTO_CALAMIDAD, PrestamoCalamidad } from './prestamo-calamidad';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2`;
const URL_PANEL = `${BASE}/personas/1099999001/panel`;
const URL_AUTORIZAR = `${BASE}/autorizaciones`;
const URL_CALAMIDAD = `${BASE}/calamidad`;
const URL_EXCEL = `${BASE}/calamidad/excel`;
const URL_GIROS = `${BASE}/giros`;
const URL_RAIZ = '/dashboard/tesoreria/autorizaciones/prestamo-calamidad';

/** Datos de la cuenta tal como los manda el servidor a quien no gira ni administra. */
const DATOS_OCULTOS = { banco: 'NEQUI', numero_cuenta: '••••4567', celular: '••••4567', resumen: 'NEQUI · ••••4567', completo: false };

const PERSONA = { numero_documento: '1099999001', nombre: 'ANA MARIA PEREZ GOMEZ', estado: 'HABILITADO' } as ResultadoBusqueda;

/** Condiciones de préstamo tal como hoy las daría el servidor (4 cuotas, 250.000, sin múltiplo). */
const CONDICIONES = {
  multiplo: 0, cuotas_por_defecto: 1, cuotas_maximas: 4, cuotas_sin_observacion: null, monto_maximo: 250000,
  formas_pago: ['EFECTIVO', 'TRANSFERENCIA'],
};

describe('PrestamoCalamidad (préstamo en efectivo / calamidad)', () => {
  let fixture: ComponentFixture<PrestamoCalamidad>;
  let pantalla: PrestamoCalamidad;
  let http: HttpTestingController;
  let sede: ReturnType<typeof sedeDePrueba>;
  let impresion: { imprimir: jasmine.Spy };

  const elemento = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => elemento().textContent ?? '';
  const campo = (id: string): HTMLInputElement => elemento().querySelector(`#${id}`) as HTMLInputElement;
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

  const crear = () => {
    fixture = TestBed.createComponent(PrestamoCalamidad);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
  };

  /**
   * Respuesta 2xx que cuadra con lo enviado. Desde el Ajuste 4 el 2xx se coteja con la solicitud
   * (documento, tipo, monto y cuotas): una respuesta de ejemplo con otro monto ya no es «autorizado».
   */
  const creadaPara = (req: TestRequest, cambios: Partial<AutorizacionCreada> = {}): AutorizacionCreada => autorizacionCreada({
    tipo_operacion: 'CALAMIDAD',
    numero_documento: req.request.body.numero_documento,
    monto: req.request.body.monto,
    cuotas: req.request.body.cuotas,
    forma_pago: req.request.body.forma_pago,
    ...cambios,
  });

  /** Lo que quedó en la sesión del navegador para sobrevivir a un F5 (o `null`). */
  const guardado = (): any => {
    const crudo = sessionStorage.getItem(ALMACEN_INTENTO_CALAMIDAD);
    return crudo ? JSON.parse(crudo) : null;
  };

  /**
   * Simula recargar o cerrar la pestaña: `true` si la pantalla le pidió al navegador que pregunte antes.
   * Se llama al `@HostListener('window:beforeunload')` directamente: despachar `beforeunload` en
   * `window` lo toma Karma como recarga de página y corta la corrida.
   */
  const salirDeLaPagina = (): boolean => {
    const evento = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    pantalla.alSalirDeLaPagina(evento);
    return evento.defaultPrevented;
  };

  const campos = (): HTMLFieldSetElement => elemento().querySelector('fieldset.autz-campos') as HTMLFieldSetElement;
  const buscadorApagado = (): boolean => !!elemento().querySelector('.buscador-tarjeta')?.hasAttribute('inert');
  const botonQueDice = (rotulo: string): HTMLButtonElement =>
    Array.from(elemento().querySelectorAll('button')).find(b => b.textContent?.trim() === rotulo) as HTMLButtonElement;

  beforeEach(async () => {
    // Un préstamo en duda que dejara otra prueba se retomaría al crear la pantalla.
    sessionStorage.removeItem(ALMACEN_INTENTO_CALAMIDAD);
    sede = sedeDePrueba('SOACHA');
    impresion = { imprimir: jasmine.createSpy('imprimir').and.resolveTo({ conDatosDePantalla: false }) };
    await TestBed.configureTestingModule({
      imports: [PrestamoCalamidad],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: SedeScopeService, useValue: sede },
        { provide: ImpresionLibranza, useValue: impresion },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    sessionStorage.removeItem(ALMACEN_INTENTO_CALAMIDAD);
    http.verify();
    fixture?.destroy();
  });

  it('abre en «Autorizar», sin llamar al servidor, con las cuatro pestañas', () => {
    crear();
    expect(pantalla.pestana()).toBe('autorizar');
    const pestanas = Array.from(elemento().querySelectorAll('[role="tab"]')).map(p => p.textContent?.trim());
    expect(pestanas.length).toBe(4);
    expect(pestanas.join(' ')).toContain('Aprobación de giros');
    expect(pestanas.join(' ')).toContain('Autorizar');
    expect(pestanas.join(' ')).toContain('Consulta');
    expect(pestanas.join(' ')).toContain('Informe');
    expect(texto()).toContain('Busca a una persona para empezar');
    // Sin mini tablero (D1) y con el botón «Validar comprobante» (D4) en la cabecera.
    expect(elemento().querySelector('app-tes-mini-tablero')).toBeNull();
    const validar = elemento().querySelector<HTMLAnchorElement>('header a.autz-validar');
    expect(validar?.textContent).toContain('Validar comprobante');
    expect(validar?.getAttribute('href')).toBe('/dashboard/tesoreria/autorizaciones/validar');
    http.expectNone(() => true);
  });

  // ══════════════════════════════════════ AUTORIZAR ══════════════════════════════════════

  describe('pestaña Autorizar', () => {
    const peticionPanel = (): TestRequest => http.expectOne(r => r.url === URL_PANEL);
    const boton = (): HTMLButtonElement => elemento().querySelector('button[type="submit"]') as HTMLButtonElement;

    const atender = (cambios: Parameters<typeof panelDeEjemplo>[0] = {}) => {
      pantalla.alElegirPersona(PERSONA);
      const req = peticionPanel();
      expect(req.request.params.get('tipo_operacion')).toBe('CALAMIDAD');
      req.flush(panelDeEjemplo({
        condiciones: CONDICIONES,
        ...cambios,
        cupo: { cupo_disponible: 250000, tope_aplicado: 250000, ...(cambios.cupo ?? {}) },
      }));
      fixture.detectChanges();
    };

    const responderRecalculo = (cambios: Parameters<typeof panelDeEjemplo>[0] = {}) => {
      jasmine.clock().tick(400);
      const req = peticionPanel();
      req.flush(panelDeEjemplo({
        condiciones: CONDICIONES,
        ...cambios,
        cupo: { cupo_disponible: 250000, tope_aplicado: 250000, ...(cambios.cupo ?? {}) },
      }));
      fixture.detectChanges();
      return req;
    };

    /** Deja el formulario listo para enviar: valor escrito y panel al día. */
    const llenar = (valor = '200000') => {
      escribir('pc-valor', valor);
      responderRecalculo();
    };

    /** Responde las consultas del panel que hayan quedado en espera (si hay). */
    const vaciarRecalculos = (cambios: Parameters<typeof panelDeEjemplo>[0] = {}) => {
      jasmine.clock().tick(400);
      for (const req of http.match(r => r.url === URL_PANEL)) {
        req.flush(panelDeEjemplo({
          condiciones: CONDICIONES,
          ...cambios,
          cupo: { cupo_disponible: 250000, tope_aplicado: 250000, ...(cambios.cupo ?? {}) },
        }));
      }
      fixture.detectChanges();
    };

    beforeEach(() => {
      jasmine.clock().install();
      crear();
    });

    afterEach(() => jasmine.clock().uninstall());

    it('muestra a la persona con su ingreso, tope y cupo de préstamo, y las condiciones del servidor', () => {
      atender();
      const t = texto();
      expect(t).toContain('ANA MARIA PEREZ GOMEZ');
      expect(t).toContain('1099999001');
      expect(t).toContain('02/03/2026');                       // fecha de ingreso
      expect(t).toContain('Cupo disponible para préstamo');
      expect(t).toContain('$ 250.000');
      expect(t).toContain('Hasta $ 250.000 por préstamo');
      expect(t).toContain('Hasta 4 cuotas quincenales');
      expect(pantalla.cuotas()).toBe(1);
      expect(pantalla.opcionesCuotas()).toEqual([1, 2, 3, 4]);
      expect(elemento().querySelectorAll('input[name="pc-cuotas"]').length).toBe(4);
    });

    it('las cuotas llegan hasta donde diga el servidor (6 mañana, sin números quemados)', () => {
      atender({ condiciones: { ...CONDICIONES, cuotas_maximas: 6, cuotas_por_defecto: 2 } });
      expect(pantalla.opcionesCuotas()).toEqual([1, 2, 3, 4, 5, 6]);
      expect(pantalla.cuotas()).toBe(2);
    });

    it('ofrece las formas de pago del servidor; si no las manda, efectivo y transferencia', () => {
      atender({ condiciones: { ...CONDICIONES, formas_pago: null } });
      expect(pantalla.formasPago()).toEqual(['EFECTIVO', 'TRANSFERENCIA']);
      expect(texto()).toContain('Efectivo / caja menor');
      expect(texto()).toContain('Transferencia');

      pantalla.siguiente();
      atender({ condiciones: { ...CONDICIONES, formas_pago: ['EFECTIVO'] } });
      expect(pantalla.formasPago()).toEqual(['EFECTIVO']);
      expect(elemento().querySelectorAll('input[name="pc-forma"]').length).toBe(1);
      expect(pantalla.formaPago()).toBe('EFECTIVO');           // con una sola opción queda puesta
    });

    it('no deja pasar del tope por préstamo que da el servidor y ofrece lo máximo', () => {
      atender({ cupo: { cupo_disponible: 400000 } });
      expect(pantalla.valorMaximo()).toBe(250000);            // el menor entre cupo y tope por préstamo
      escribir('pc-valor', '300000');
      expect(pantalla.errorValor()).toContain('Lo máximo por préstamo es $ 250.000');
      expect(boton().disabled).toBeTrue();
      responderRecalculo({ cupo: { cupo_disponible: 400000 } });

      pantalla.ponerValor(250000);
      fixture.detectChanges();
      expect(pantalla.errorValor()).toBeNull();
      responderRecalculo({ cupo: { cupo_disponible: 400000 } });
    });

    it('sin tope por préstamo (0) manda el cupo; con múltiplo del servidor lo exige', () => {
      atender({ condiciones: { ...CONDICIONES, monto_maximo: 0, multiplo: 50000 }, cupo: { cupo_disponible: 180000 } });
      expect(pantalla.montoMaximo()).toBe(0);
      expect(pantalla.valorMaximo()).toBe(150000);            // el cupo, bajado al múltiplo
      escribir('pc-valor', '120000');
      expect(pantalla.errorValor()).toContain('múltiplos de $ 50.000');
      responderRecalculo({ condiciones: { ...CONDICIONES, monto_maximo: 0, multiplo: 50000 }, cupo: { cupo_disponible: 180000 } });
    });

    it('refresca el panel al cambiar valor o cuotas: una consulta tras la espera, con valor y cuotas', () => {
      atender();
      escribir('pc-valor', '2');
      escribir('pc-valor', '200000');
      jasmine.clock().tick(399);
      http.expectNone(r => r.url === URL_PANEL);
      jasmine.clock().tick(1);
      const req = peticionPanel();
      expect(req.request.params.get('tipo_operacion')).toBe('CALAMIDAD');
      expect(req.request.params.get('monto')).toBe('200000');
      expect(req.request.params.get('cuotas')).toBe('1');
      req.flush(panelDeEjemplo({ condiciones: CONDICIONES, cupo: { cupo_disponible: 250000 } }));
      fixture.detectChanges();

      pantalla.elegirCuotas(3);
      expect(responderRecalculo().request.params.get('cuotas')).toBe('3');
    });

    it('la forma de pago es obligatoria; con transferencia pide banco y cuenta', () => {
      atender();
      llenar();
      expect(pantalla.errorFormaPago()).not.toBeNull();
      expect(pantalla.puedeAutorizar()).toBeFalse();

      pantalla.elegirFormaPago('TRANSFERENCIA');
      fixture.detectChanges();
      expect(texto()).toContain('Datos de la transferencia');
      expect(pantalla.puedeAutorizar()).toBeFalse();           // faltan banco y cuenta
      escribir('pc-banco', 'Nequi');
      expect(pantalla.puedeAutorizar()).toBeFalse();
      escribir('pc-cuenta', '3001234567');
      expect(pantalla.puedeAutorizar()).toBeTrue();
      escribir('pc-celular', '300');                           // celular opcional, pero si va, completo
      expect(pantalla.errorCelular()).toContain('10 dígitos');
      expect(pantalla.puedeAutorizar()).toBeFalse();
      escribir('pc-celular', '');
      expect(pantalla.puedeAutorizar()).toBeTrue();

      pantalla.elegirFormaPago('EFECTIVO');
      fixture.detectChanges();
      expect(campo('pc-banco')).toBeNull();                    // en efectivo no se piden datos de cuenta
      expect(pantalla.puedeAutorizar()).toBeTrue();
    });

    it('autoriza por transferencia: POST con tipo CALAMIDAD, forma de pago, datos del pago y sede', async () => {
      atender();
      llenar();
      pantalla.elegirCuotas(4);
      responderRecalculo();
      pantalla.elegirFormaPago('TRANSFERENCIA');
      fixture.detectChanges();
      escribir('pc-banco', ' Bancolombia ');
      escribir('pc-cuenta', ' 12345678901 ');
      escribir('pc-observacion', ' Hospitalización de la mamá ');

      const envio = pantalla.autorizar();
      await microtareas();
      const req = http.expectOne(URL_AUTORIZAR);
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({
        numero_documento: '1099999001', tipo_operacion: 'CALAMIDAD', monto: 200000, cuotas: 4,
        observacion: 'Hospitalización de la mamá', forma_pago: 'TRANSFERENCIA',
        datos_pago: { banco: 'Bancolombia', numero_cuenta: '12345678901', celular: null },
        sede: 'SOACHA', clave_idempotencia: jasmine.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
      });
      // Quién autoriza sale de la sesión, no del cuerpo.
      expect(Object.keys(req.request.body)).not.toContain('autorizado_por');
      req.flush(autorizacionCreada({
        codigo_autorizacion: 'CAL-261111-0001', tipo_operacion: 'CALAMIDAD', monto: 200000, cuotas: 4,
        forma_pago: 'TRANSFERENCIA', vence_en: null, cupo_restante: 50000,
      }));
      await envio;

      // Tras autorizar se vuelve a pedir el panel sin valor: el cupo ya cuenta el préstamo.
      const refresco = peticionPanel();
      expect(refresco.request.params.has('monto')).toBeFalse();
      refresco.flush(panelDeEjemplo({ condiciones: CONDICIONES, cupo: { cupo_disponible: 50000 } }));
      fixture.detectChanges();

      const t = texto();
      expect(t).toContain('Préstamo por calamidad: autorizado');
      expect(t).toContain('CAL-261111-0001');
      expect(t).toContain('Imprimir libranza');
      expect(t).toContain('Queda pendiente de giro');
      expect(t).toContain('Aprobación de giros');
      expect(boton()).toBeNull();                              // el formulario ya no está
      // Sin mini tablero (D1): autorizar no pide las cifras del tablero.
      expect(fixture.nativeElement.querySelector('app-tes-mini-tablero')).toBeNull();
      http.expectNone(r => r.url.includes('/informes/mini'));
    });

    it('en efectivo no manda datos de cuenta', async () => {
      atender();
      llenar('150000');
      pantalla.elegirFormaPago('EFECTIVO');
      const envio = pantalla.autorizar();
      await microtareas();
      const req = http.expectOne(URL_AUTORIZAR);
      expect(req.request.body.forma_pago).toBe('EFECTIVO');
      expect(req.request.body.datos_pago).toBeNull();
      expect(req.request.body.monto).toBe(150000);
      req.flush(creadaPara(req));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      expect(pantalla.creada()).not.toBeNull();
    });

    it('doble clic o Enter repetido autoriza UNA sola vez', async () => {
      atender();
      llenar();
      pantalla.elegirFormaPago('EFECTIVO');
      const a = pantalla.autorizar();
      const b = pantalla.autorizar();
      const c = pantalla.autorizar();
      await microtareas();
      const peticiones = http.match(URL_AUTORIZAR);
      expect(peticiones.length).toBe(1);
      peticiones[0].flush(creadaPara(peticiones[0]));
      await Promise.all([a, b, c]);
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));

      // Ya autorizado, otro Enter tampoco manda nada.
      await pantalla.autorizar();
      http.expectNone(URL_AUTORIZAR);
    });

    it('muestra el rechazo 409 con el mensaje del servidor y las reglas incumplidas', async () => {
      atender();
      llenar();
      pantalla.elegirFormaPago('EFECTIVO');
      const envio = pantalla.autorizar();
      await microtareas();
      http.expectOne(URL_AUTORIZAR).flush({
        ok: false, codigo: 'RECHAZADA_POR_REGLAS', error: 'La persona no cumple las condiciones del préstamo.',
        reglas_incumplidas: [
          { codigo: 'PRESTAMO_FONDO', nombre: 'Ahorra en el fondo de empleados', mensaje: 'Quien ahorra en el fondo no recibe préstamo en efectivo.' },
          { codigo: 'PRESTAMO_MES_CERRADO', nombre: 'Mes sin préstamos', mensaje: 'En diciembre no se hacen préstamos.' },
        ],
        cupo_disponible: 0, tope_aplicado: 250000, deuda_total: 0,
      }, { status: 409, statusText: 'Conflict' });
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES, cupo: { aprobado: false, cupo_disponible: 0, motivo: 'No cumple.' } }));
      fixture.detectChanges();

      expect(pantalla.rechazo()?.codigo).toBe('RECHAZADA_POR_REGLAS');
      const t = texto();
      expect(t).toContain('No se puede autorizar');
      expect(t).toContain('La persona no cumple las condiciones del préstamo.');
      expect(t).toContain('Ahorra en el fondo de empleados');
      expect(t).toContain('En diciembre no se hacen préstamos.');
      expect(pantalla.creada()).toBeNull();
    });

    it('muestra los rechazos 400 por su código con el texto del servidor', async () => {
      atender();
      llenar();
      pantalla.elegirFormaPago('EFECTIVO');
      const envio = pantalla.autorizar();
      await microtareas();
      http.expectOne(URL_AUTORIZAR).flush(
        { ok: false, codigo: 'FORMA_PAGO_REQUERIDA', error: 'Indica si el préstamo se entrega en efectivo o por transferencia.' },
        { status: 400, statusText: 'Bad Request' });
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      expect(pantalla.rechazo()?.codigo).toBe('FORMA_PAGO_REQUERIDA');
      expect(texto()).toContain('Indica si el préstamo se entrega en efectivo o por transferencia.');
    });

    it('sin conexión NO hay autorizado falso: se ve el error y se pide revisar antes de repetir', async () => {
      atender();
      llenar();
      pantalla.elegirFormaPago('EFECTIVO');
      const envio = pantalla.autorizar();
      await microtareas();
      http.expectOne(URL_AUTORIZAR).error(new ProgressEvent('error'), { status: 0 });
      await envio;
      peticionPanel().error(new ProgressEvent('error'), { status: 0 });
      fixture.detectChanges();

      expect(pantalla.creada()).toBeNull();
      expect(pantalla.rechazo()).toBeNull();                   // no es un rechazo: no se sabe si quedó hecho
      expect(pantalla.incierto()?.sinConexion).toBeTrue();
      expect(texto()).toContain('No se sabe si quedó autorizado el préstamo');
      expect(texto()).toContain('No llegó una respuesta clara del servidor');
      expect(texto()).not.toContain('Imprimir libranza');
      // Hasta reconsultar a la persona (a pedido) y revisar su historial no se puede reintentar.
      expect(pantalla.puedeAutorizar()).toBeFalse();
      pantalla.reintentarPanel();
      peticionPanel().flush(panelDeEjemplo());
      pantalla.confirmarQueNoQuedo();
      expect(pantalla.incierto()).not.toBeNull();              // una recarga que no pidió la cajera no cuenta
      pantalla.revisarTrasIncierto();
      peticionPanel().flush(panelDeEjemplo());
      pantalla.confirmarQueNoQuedo();
      expect(pantalla.incierto()).toBeNull();
    });

    // ── Montos: lo tecleado es lo que se envía (antes «185500,00» entraba ×100) ──

    it('teclear «185500,00» tecla a tecla NO lo multiplica por cien: se envía 185.500 y la pantalla lo dice', async () => {
      atender();
      const c = campo('pc-valor');
      for (const tecla of '185500,00') {
        c.value += tecla;
        c.dispatchEvent(new Event('input'));
      }
      fixture.detectChanges();
      expect(c.value).toBe('185500,00');                      // el campo no se reescribe mientras se teclea
      expect(pantalla.valor()).toBe(185500);
      expect(texto()).toContain('Sin centavos: se toma $ 185.500.');
      expect(boton().textContent).toContain('$ 185.500');      // el botón dice exactamente lo que se envía
      expect(responderRecalculo().request.params.get('monto')).toBe('185500');

      pantalla.elegirFormaPago('EFECTIVO');
      const envio = pantalla.autorizar();
      await microtareas();
      const req = http.expectOne(URL_AUTORIZAR);
      expect(req.request.body.monto).toBe(185500);
      req.flush(creadaPara(req));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      expect(pantalla.creada()?.monto).toBe(185500);
    });

    it('el atajo «Lo máximo» pone SU valor aunque el foco dispare `alEntrarAlValor` en el acto (motivo del ROJO 12-nov 13:11)', async () => {
      // Sin compras web por reflejar: así «Lo máximo» (= cupo) no pide la confirmación de sobregiro.
      const SIN_COMPRAS = { cupo_disponible: 150000, ejecutado_sin_reflejar: 0 };
      atender({ cupo: SIN_COMPRAS });
      expect(pantalla.valorMaximo()).toBe(150000);
      const c = campo('pc-valor');
      for (const tecla of '80.000') {
        c.value += tecla;
        c.dispatchEvent(new Event('input'));
      }
      fixture.detectChanges();
      expect(pantalla.valor()).toBe(80000);

      // En el navegador `focus()` dispara el evento `focus` EN EL ACTO, antes de que Angular repinte el
      // campo (en Karma sin foco de documento no lo hace): aquí se reproduce tal cual.
      spyOn(c, 'focus').and.callFake(() => { c.dispatchEvent(new Event('focus')); });
      const atajo = Array.from(elemento().querySelectorAll<HTMLButtonElement>('.autz-atajo'))
        .find(b => b.textContent?.includes('Lo máximo')) as HTMLButtonElement;
      atajo.click();
      expect(c.focus).toHaveBeenCalledTimes(1);
      expect(pantalla.valorTexto()).toBe('150000');           // al entrar quedan los dígitos… del atajo, no los 80.000
      expect(c.value).toBe('150000');
      c.dispatchEvent(new Event('focus'));                     // un foco más tampoco lo devuelve al valor viejo
      fixture.detectChanges();
      expect(pantalla.valor()).toBe(150000);
      expect(c.value).toBe('150000');
      c.dispatchEvent(new Event('blur'));
      expect(c.value).toBe('150.000');
      fixture.detectChanges();
      expect(boton().textContent).toContain('$ 150.000');
      expect(responderRecalculo({ cupo: SIN_COMPRAS }).request.params.get('monto')).toBe('150000');

      pantalla.elegirFormaPago('EFECTIVO');
      const envio = pantalla.autorizar();
      await microtareas();
      const req = http.expectOne(URL_AUTORIZAR);
      expect(req.request.body.monto).toBe(150000);
      req.flush(creadaPara(req));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
    });

    it('lo que no se entiende como monto (signo, letras, formato gringo, tres decimales) se dice y no se envía', async () => {
      atender();
      pantalla.elegirFormaPago('EFECTIVO');
      const casos: [string, string][] = [
        ['-5000', 'El valor va sin signo'],
        ['1e5', 'Escribe solo números, sin letras ni otros signos.'],
        ['1,500.00', 'No se entiende el valor'],
        ['4800.000', 'No se entiende el valor'],
      ];
      for (const [escrito, aviso] of casos) {
        escribir('pc-valor', escrito);
        expect(pantalla.valor()).withContext(escrito).toBeNull();
        expect(pantalla.errorValor()).withContext(escrito).toContain(aviso);
        expect(texto()).withContext(escrito).toContain(aviso);
        expect(boton().disabled).withContext(escrito).toBeTrue();
        await pantalla.autorizar();
        vaciarRecalculos();
        http.expectNone(URL_AUTORIZAR);
        expect(campo('pc-valor').value).withContext(escrito).toBe(escrito);   // no se reescribe a otro número
      }
    });

    it('sin máximo de cuotas del servidor el campo libre es texto: «2.5» o «1e1» no se envían; «3» va tal cual', async () => {
      const sinMaximo = { condiciones: { ...CONDICIONES, cuotas_maximas: null } };
      atender(sinMaximo);
      fixture.detectChanges();
      expect(pantalla.opcionesCuotas()).toEqual([]);
      const c = campo('pc-cuotas');
      expect(c.type).toBe('text');
      expect(c.getAttribute('inputmode')).toBe('numeric');
      expect(c.value).toBe('1');                               // las de por defecto del servidor
      escribir('pc-valor', '200000');
      responderRecalculo(sinMaximo);
      pantalla.elegirFormaPago('EFECTIVO');

      for (const escrito of ['2.5', '1e1']) {
        escribir('pc-cuotas', escrito);
        expect(pantalla.cuotas()).withContext(escrito).toBeNull();
        await pantalla.autorizar();
        fixture.detectChanges();
        expect(texto()).withContext(escrito).toContain('Escribe las cuotas como un número entero (1, 2, 3…).');
        expect(campo('pc-cuotas').value).withContext(escrito).toBe(escrito);
        http.expectNone(URL_AUTORIZAR);
      }
      vaciarRecalculos(sinMaximo);

      escribir('pc-cuotas', '3');
      expect(pantalla.cuotas()).toBe(3);
      vaciarRecalculos(sinMaximo);
      const envio = pantalla.autorizar();
      await microtareas();
      const req = http.expectOne(URL_AUTORIZAR);
      expect(req.request.body.cuotas).toBe(3);
      req.flush(creadaPara(req));
      await envio;
      peticionPanel().flush(panelDeEjemplo(sinMaximo));
      expect(pantalla.creada()?.cuotas).toBe(3);
    });

    it('pegar «4.800,00» son 4.800 y «100000.00» son 100.000; al salir quedan los miles y al entrar, los dígitos', () => {
      atender();
      escribir('pc-valor', '4.800,00');
      expect(pantalla.valor()).toBe(4800);
      expect(texto()).toContain('Sin centavos: se toma $ 4.800.');
      escribir('pc-valor', '100000.00');
      expect(pantalla.valor()).toBe(100000);
      expect(texto()).toContain('Sin centavos: se toma $ 100.000.');
      responderRecalculo();

      const c = campo('pc-valor');
      c.dispatchEvent(new Event('blur'));
      expect(c.value).toBe('100.000');
      fixture.detectChanges();
      expect(texto()).not.toContain('Sin centavos');
      c.dispatchEvent(new Event('focus'));
      expect(c.value).toBe('100000');
      expect(pantalla.valor()).toBe(100000);
      expect(c.getAttribute('inputmode')).toBe('decimal');
    });

    // ── Envío en vuelo y resultado incierto ──

    it('con la autorización en vuelo no deja cambiar de persona, de pestaña ni cancelar; los campos quedan apagados', async () => {
      atender();
      llenar();
      pantalla.elegirFormaPago('EFECTIVO');
      fixture.detectChanges();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(salirDeLaPagina()).toBeFalse();                   // sin nada en vuelo, F5 no pregunta
      const envio = pantalla.autorizar();
      await microtareas();
      fixture.detectChanges();
      const peticion = http.expectOne(URL_AUTORIZAR);

      expect(pantalla.enVuelo()).toBeTrue();
      expect(salirDeLaPagina()).toBeTrue();                    // con el POST en vuelo, el navegador pregunta antes de recargar
      expect(elemento().querySelector('.buscador-tarjeta')?.hasAttribute('inert')).toBeTrue();
      expect((elemento().querySelector('fieldset.autz-campos') as HTMLFieldSetElement).disabled).toBeTrue();
      const cancelar = Array.from(elemento().querySelectorAll('button')).find(b => b.textContent?.trim() === 'Cancelar') as HTMLButtonElement;
      expect(cancelar.disabled).toBeTrue();
      expect((elemento().querySelector('#pc-tab-consulta') as HTMLButtonElement).disabled).toBeTrue();
      // Aunque algo llamara a los métodos, no cambian de persona, ni limpian, ni cambian de pestaña.
      pantalla.alElegirPersona({ numero_documento: '2000000002', nombre: 'OTRA', estado: 'HABILITADO' } as ResultadoBusqueda);
      pantalla.siguiente();
      pantalla.irA('consulta');
      expect(pantalla.documento()).toBe('1099999001');
      expect(pantalla.pestana()).toBe('autorizar');
      http.expectNone(r => r.url.includes('/personas/2000000002/'));

      peticion.flush(creadaPara(peticion, { codigo_autorizacion: 'CAL-261111-0001' }));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(salirDeLaPagina()).toBeFalse();
      expect(pantalla.creada()?.codigo_autorizacion).toBe('CAL-261111-0001');
      expect(pantalla.panelDeLaCreada()?.numero_documento).toBe('1099999001');
      expect(elemento().querySelector('.buscador-tarjeta')?.hasAttribute('inert')).toBeFalse();
      expect((elemento().querySelector('#pc-tab-consulta') as HTMLButtonElement).disabled).toBeFalse();
    });

    it('un 504 es incierto: bloquea todo (ni volviendo a elegir a la misma persona) hasta reconsultar a pedido; el reintento lleva la misma clave', async () => {
      atender();
      llenar();
      pantalla.elegirFormaPago('EFECTIVO');
      let envio = pantalla.autorizar();
      await microtareas();
      const primero = http.expectOne(URL_AUTORIZAR);
      const clave = primero.request.body.clave_idempotencia;
      const original = { ...primero.request.body };
      primero.flush('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' });
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));   // la recarga automática
      fixture.detectChanges();

      expect(pantalla.incierto()?.estado).toBe(504);
      expect(pantalla.rechazo()).toBeNull();
      expect(texto()).toContain('No se sabe si quedó autorizado el préstamo');
      expect(texto()).not.toContain('No se autorizó');
      expect(pantalla.enVuelo()).toBeTrue();
      expect(pantalla.puedeAutorizar()).toBeFalse();
      expect(campos().disabled).toBeTrue();
      expect(buscadorApagado()).toBeTrue();
      // Queda en la sesión del navegador, tal cual y con su clave: un F5 no la pierde (y el navegador pregunta).
      expect(guardado()?.clave).toBe(clave);
      expect(guardado()?.enviado?.solicitud).toEqual(original);
      expect(guardado()?.enviado?.porClave).toBeFalse();
      expect(salirDeLaPagina()).toBeTrue();

      // Volver a elegir a la MISMA persona ya no borra la duda ni la clave (era el defecto).
      pantalla.alElegirPersona(PERSONA);
      http.expectNone(r => r.url === URL_PANEL);
      expect(pantalla.incierto()).not.toBeNull();
      pantalla.siguiente();
      pantalla.irA('informe');
      expect(pantalla.documento()).toBe('1099999001');
      expect(pantalla.pestana()).toBe('autorizar');
      http.expectNone(r => r.url === URL_CALAMIDAD);

      // La recarga automática no habilita «Ya revisé»; la que pide la cajera, sí.
      expect(pantalla.puedeDescartarIncierto()).toBeFalse();
      pantalla.revisarTrasIncierto();
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      expect(pantalla.puedeDescartarIncierto()).toBeTrue();
      pantalla.confirmarQueNoQuedo();
      fixture.detectChanges();
      expect(pantalla.incierto()).toBeNull();
      expect(pantalla.puedeAutorizar()).toBeTrue();
      // CAMBIO A PROPÓSITO (Ajuste 4): resuelta la duda, los datos SIGUEN bloqueados hasta reintentar o
      // descartar; antes se soltaban y el reintento leía el formulario vivo.
      expect(pantalla.enVuelo()).toBeTrue();
      expect(campos().disabled).toBeTrue();
      expect(buscadorApagado()).toBeTrue();
      expect(texto()).toContain('Listo para reintentar el mismo envío');
      expect(boton().disabled).toBeFalse();                    // el botón va fuera del fieldset
      expect(boton().textContent).toContain('Reintentar el mismo envío');

      // Mismo envío, misma clave: el servidor reconoce que ya estaba hecho y no crea otro.
      envio = pantalla.autorizar();
      await microtareas();
      const reintento = http.expectOne(URL_AUTORIZAR);
      expect(reintento.request.body).toEqual(original);
      expect(reintento.request.body.clave_idempotencia).toBe(clave);
      expect(sede.oficinaParaRegistrar).toHaveBeenCalledTimes(1);   // la oficina no se vuelve a preguntar
      reintento.flush(creadaPara(reintento, { codigo_autorizacion: 'CAL-261111-0009', repetida: true }));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      expect(pantalla.creada()?.codigo_autorizacion).toBe('CAL-261111-0009');
      expect(texto()).toContain('CAL-261111-0009');
      expect(texto()).toContain('Este mismo envío ya estaba registrado');
      expect(guardado()).toBeNull();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(salirDeLaPagina()).toBeFalse();
    });

    it('el reintento NO vuelve a preguntar la oficina ni la excepción y no lee el formulario: manda el envío original', async () => {
      sede.trabajaDesdeTransversal = () => true;
      sede.oficinaParaRegistrar.and.callFake(async () => 'BOSA');
      const confirmar = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: true } as any);
      const conExcepcion = {
        condiciones: { ...CONDICIONES, monto_maximo: 0 },
        cupo: { cupo_disponible: 100000, aprobado: true, con_excepcion_de_rol: true },
      };
      atender(conExcepcion);
      pantalla.elegirFormaPago('TRANSFERENCIA');
      fixture.detectChanges();
      escribir('pc-banco', 'Nequi');
      escribir('pc-cuenta', '3001234567');
      escribir('pc-observacion', 'Cirugía del hijo');
      escribir('pc-valor', '200000');
      responderRecalculo(conExcepcion);
      expect(pantalla.porExcepcion()).toBeTrue();

      let envio = pantalla.autorizar();
      await microtareas();
      const primero = http.expectOne(URL_AUTORIZAR);
      const original = { ...primero.request.body };
      expect(original.sede).toBe('BOSA');
      primero.error(new ProgressEvent('error'), { status: 0 });
      await envio;
      peticionPanel().flush(panelDeEjemplo(conExcepcion));
      expect(confirmar).toHaveBeenCalledTimes(1);
      expect(sede.oficinaParaRegistrar).toHaveBeenCalledTimes(1);

      pantalla.revisarTrasIncierto();
      peticionPanel().flush(panelDeEjemplo(conExcepcion));
      pantalla.confirmarQueNoQuedo();
      fixture.detectChanges();
      expect(texto()).toContain('Se mandará exactamente lo de la primera vez: $ 200.000 en 1 cuota · Transferencia · Nequi · 3001234567 · oficina BOSA');
      // Algo que se colara en el formulario (los campos están apagados) no viaja: el reintento no lo lee.
      pantalla.observacion.set('Otra cosa');
      pantalla.valorTexto.set('90.000');
      pantalla.alEscribir('banco', 'Daviplata');
      expect(pantalla.banco()).toBe('Nequi');                  // y con el envío pendiente los métodos no cambian nada
      sede.oficinaParaRegistrar.and.callFake(async () => 'SUBA');

      envio = pantalla.autorizar();
      await microtareas();
      const reintento = http.expectOne(URL_AUTORIZAR);
      expect(reintento.request.body).toEqual(original);
      expect(confirmar).toHaveBeenCalledTimes(1);
      expect(sede.oficinaParaRegistrar).toHaveBeenCalledTimes(1);
      reintento.flush(creadaPara(reintento, { con_excepcion_de_rol: true }));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      expect(pantalla.creada()?.monto).toBe(200000);
      expect(pantalla.sedeUsada()).toBe('BOSA');
      expect(guardado()).toBeNull();
    });

    it('tras revisar, «Descartar este envío» suelta el formulario y lo siguiente es un préstamo nuevo (otra clave, vuelve a preguntar la oficina)', async () => {
      atender();
      llenar();
      pantalla.elegirFormaPago('EFECTIVO');
      let envio = pantalla.autorizar();
      await microtareas();
      const primero = http.expectOne(URL_AUTORIZAR);
      const clave = primero.request.body.clave_idempotencia;
      primero.error(new ProgressEvent('error'), { status: 0 });
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();

      pantalla.descartarIntento();                              // con la duda abierta no se puede descartar
      expect(pantalla.intentoPendiente()).not.toBeNull();
      expect(guardado()).not.toBeNull();
      pantalla.revisarTrasIncierto();
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      pantalla.confirmarQueNoQuedo();
      fixture.detectChanges();

      botonQueDice('Descartar este envío').click();
      fixture.detectChanges();
      expect(pantalla.intentoPendiente()).toBeNull();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(campos().disabled).toBeFalse();
      expect(guardado()).toBeNull();
      expect(texto()).not.toContain('Listo para reintentar');

      escribir('pc-valor', '180000');
      responderRecalculo();
      envio = pantalla.autorizar();
      await microtareas();
      const nuevo = http.expectOne(URL_AUTORIZAR);
      expect(nuevo.request.body.monto).toBe(180000);
      expect(nuevo.request.body.clave_idempotencia).not.toBe(clave);
      expect(sede.oficinaParaRegistrar).toHaveBeenCalledTimes(2);
      nuevo.flush(creadaPara(nuevo));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
    });

    it('«Sí aparece: quedó hecho» cierra la duda sin reenviar nada y deja el formulario vacío', async () => {
      atender();
      llenar();
      pantalla.elegirFormaPago('TRANSFERENCIA');
      fixture.detectChanges();
      escribir('pc-banco', 'Nequi');
      escribir('pc-cuenta', '3001234567');
      const envio = pantalla.autorizar();
      await microtareas();
      http.expectOne(URL_AUTORIZAR).flush('Internal Server Error', { status: 500, statusText: 'Internal Server Error' });
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();

      expect(botonQueDice('Sí aparece: quedó hecho').disabled).toBeTrue();   // sin reconsultar a pedido no se decide
      pantalla.darPorHecha();
      expect(pantalla.incierto()).not.toBeNull();
      pantalla.revisarTrasIncierto();
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      botonQueDice('Sí aparece: quedó hecho').click();
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));   // el panel se pone al día
      fixture.detectChanges();

      expect(pantalla.incierto()).toBeNull();
      expect(pantalla.intentoPendiente()).toBeNull();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(guardado()).toBeNull();
      expect(pantalla.valorTexto()).toBe('');
      expect(pantalla.banco()).toBe('');
      expect(pantalla.numeroCuenta()).toBe('');
      expect(boton().disabled).toBeTrue();                      // sin valor no hay nada que reenviar por descuido
      http.expectNone(URL_AUTORIZAR);
    });

    it('un 2xx que no cuadra con lo enviado (otro monto, cuotas, persona o tipo, o sin id) no es «autorizado»: queda en duda con la misma clave', async () => {
      atender();
      llenar();
      pantalla.elegirFormaPago('EFECTIVO');
      const casos: [string, Partial<AutorizacionCreada>][] = [
        ['otro monto', { monto: 150000 }],
        ['otras cuotas', { cuotas: 3 }],
        ['otra persona', { numero_documento: '2000000002' }],
        ['otro tipo', { tipo_operacion: 'MERCADO' }],
        ['sin id', { id: null as unknown as number }],
      ];
      let clave: string | null = null;
      for (const [caso, cambios] of casos) {
        const envio = pantalla.autorizar();
        await microtareas();
        const req = http.expectOne(URL_AUTORIZAR);
        clave ??= req.request.body.clave_idempotencia;
        expect(req.request.body.clave_idempotencia).withContext(caso).toBe(clave);
        req.flush(creadaPara(req, cambios));
        await envio;
        peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
        fixture.detectChanges();
        expect(pantalla.creada()).withContext(caso).toBeNull();
        expect(pantalla.incierto()).withContext(caso).not.toBeNull();
        expect(texto()).withContext(caso).toContain('No se sabe si quedó autorizado el préstamo');
        expect(texto()).withContext(caso).not.toContain('Imprimir libranza');
        pantalla.revisarTrasIncierto();
        peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
        pantalla.confirmarQueNoQuedo();
      }
      const envio = pantalla.autorizar();
      await microtareas();
      const bueno = http.expectOne(URL_AUTORIZAR);
      expect(bueno.request.body.clave_idempotencia).toBe(clave);
      bueno.flush(creadaPara(bueno));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      expect(texto()).toContain('Préstamo por calamidad: autorizado');
    });

    it('un 2xx SIN cuerpo no es «autorizado»: resultado incierto y la clave se conserva', async () => {
      atender();
      llenar();
      pantalla.elegirFormaPago('EFECTIVO');
      let envio = pantalla.autorizar();
      await microtareas();
      const primero = http.expectOne(URL_AUTORIZAR);
      const clave = primero.request.body.clave_idempotencia;
      primero.flush(null);
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      expect(pantalla.creada()).toBeNull();
      expect(pantalla.incierto()).not.toBeNull();
      expect(pantalla.enVuelo()).toBeTrue();
      expect(texto()).toContain('No se sabe si quedó autorizado el préstamo');
      expect(texto()).not.toContain('Imprimir libranza');

      pantalla.revisarTrasIncierto();
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      pantalla.confirmarQueNoQuedo();
      envio = pantalla.autorizar();
      await microtareas();
      const reintento = http.expectOne(URL_AUTORIZAR);
      expect(reintento.request.body.clave_idempotencia).toBe(clave);
      reintento.flush(creadaPara(reintento));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      expect(pantalla.creada()).not.toBeNull();
    });

    it('si el servidor devuelve el mismo envío pero ya ANULADO, no lo muestra como autorizado y el siguiente es otro préstamo', async () => {
      atender();
      llenar();
      pantalla.elegirFormaPago('EFECTIVO');
      let envio = pantalla.autorizar();
      await microtareas();
      const primero = http.expectOne(URL_AUTORIZAR);
      const clave = primero.request.body.clave_idempotencia;
      primero.flush(creadaPara(primero, { repetida: true, estado: 'ANULADA', codigo_autorizacion: 'CAL-261111-0003' }));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      expect(pantalla.creada()).toBeNull();
      expect(pantalla.rechazo()?.codigo).toBe('REPETIDA_ANULADA');
      expect(texto()).toContain('Ese envío ya estaba registrado');
      expect(texto()).toContain('CAL-261111-0003');
      expect(texto()).toContain('ese préstamo está ANULADO');
      expect(texto()).not.toContain('Imprimir libranza');

      envio = pantalla.autorizar();
      await microtareas();
      const nuevo = http.expectOne(URL_AUTORIZAR);
      expect(nuevo.request.body.clave_idempotencia).not.toBe(clave);
      nuevo.flush(creadaPara(nuevo, { codigo_autorizacion: 'CAL-261111-0004' }));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
    });

    it('si el servidor devuelve el mismo envío pero ya VENCIDO o ya girado (EJECUTADA), tampoco lo pinta como autorizado', async () => {
      atender();
      llenar();
      pantalla.elegirFormaPago('EFECTIVO');
      const casos: [string, string][] = [
        ['VENCIDA', 'ese préstamo está VENCIDO'],
        ['EJECUTADA', 'ese préstamo ya se giró (está EJECUTADO): la persona ya recibió ese dinero'],
      ];
      for (const [estado, frase] of casos) {
        const envio = pantalla.autorizar();
        await microtareas();
        const req = http.expectOne(URL_AUTORIZAR);
        req.flush(creadaPara(req, { repetida: true, estado, codigo_autorizacion: 'CAL-261111-0005' }));
        await envio;
        peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
        fixture.detectChanges();
        expect(pantalla.creada()).withContext(estado).toBeNull();
        expect(pantalla.rechazo()?.codigo).withContext(estado).toBe(`REPETIDA_${estado}`);
        expect(texto()).withContext(estado).toContain('Ese envío ya estaba registrado');
        expect(texto()).withContext(estado).toContain(frase);
        expect(texto()).withContext(estado).not.toContain('Imprimir libranza');
        expect(texto()).withContext(estado).not.toContain('Préstamo por calamidad: autorizado');
        expect(pantalla.enVuelo()).withContext(estado).toBeFalse();
        expect(guardado()).withContext(estado).toBeNull();
      }
    });

    it('con 409 CLAVE_IDEMPOTENCIA_REUTILIZADA queda en duda: lo dice, manda a revisar y, si no quedó, lo siguiente es un préstamo nuevo', async () => {
      // CAMBIO A PROPÓSITO (Ajuste 4): antes se pintaba como «No se autorizó» y se soltaba la pantalla.
      atender();
      llenar();
      pantalla.elegirFormaPago('EFECTIVO');
      let envio = pantalla.autorizar();
      await microtareas();
      const primero = http.expectOne(URL_AUTORIZAR);
      const clave = primero.request.body.clave_idempotencia;
      primero.flush({ ok: false, codigo: 'CLAVE_IDEMPOTENCIA_REUTILIZADA', error: 'Esa clave ya se usó con otros datos.' },
        { status: 409, statusText: 'Conflict' });
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      expect(pantalla.rechazo()).toBeNull();
      expect(pantalla.incierto()?.codigo).toBe('CLAVE_IDEMPOTENCIA_REUTILIZADA');
      expect(texto()).toContain('Ya hay una operación registrada con esa clave');
      expect(texto()).toContain('Revisa el historial de la persona antes de seguir');
      expect(texto()).not.toContain('No se autorizó');
      expect(pantalla.enVuelo()).toBeTrue();
      expect(pantalla.puedeAutorizar()).toBeFalse();
      expect(campos().disabled).toBeTrue();
      expect(guardado()?.enviado?.porClave).toBeTrue();

      pantalla.revisarTrasIncierto();
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      pantalla.confirmarQueNoQuedo();                           // revisó y no está: el intento se descarta
      fixture.detectChanges();
      expect(pantalla.intentoPendiente()).toBeNull();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(guardado()).toBeNull();

      envio = pantalla.autorizar();
      await microtareas();
      const otro = http.expectOne(URL_AUTORIZAR);
      expect(otro.request.body.clave_idempotencia).not.toBe(clave);
      otro.flush(creadaPara(otro));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      expect(pantalla.creada()).not.toBeNull();
    });

    it('un rechazo firme termina el intento: nada queda guardado y el siguiente envío es otro (vuelve a preguntar la oficina, otra clave)', async () => {
      // CAMBIO A PROPÓSITO (Ajuste 4): sustituye a «la oficina entra en la huella de la clave». Como el
      // reintento tras una duda ya no lee el formulario, la clave solo se reusa en ese reintento.
      atender();
      llenar();
      pantalla.elegirFormaPago('EFECTIVO');
      let envio = pantalla.autorizar();
      await microtareas();
      const primero = http.expectOne(URL_AUTORIZAR);
      const clave = primero.request.body.clave_idempotencia;
      primero.flush({ ok: false, codigo: 'RECHAZADA_POR_REGLAS', error: 'No cumple.', reglas_incumplidas: [] }, { status: 409, statusText: 'Conflict' });
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      expect(pantalla.enVuelo()).toBeFalse();
      expect(guardado()).toBeNull();

      sede.oficinaParaRegistrar.and.callFake(async () => 'BOSA');
      envio = pantalla.autorizar();
      await microtareas();
      const otro = http.expectOne(URL_AUTORIZAR);
      expect(sede.oficinaParaRegistrar).toHaveBeenCalledTimes(2);
      expect(otro.request.body.sede).toBe('BOSA');
      expect(otro.request.body.clave_idempotencia).not.toBe(clave);
      otro.flush(creadaPara(otro));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
    });

    it('por encima del cupo solo pasa con excepción de rol, y pide confirmación', async () => {
      const confirmar = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: false } as any);
      atender({ condiciones: { ...CONDICIONES, monto_maximo: 0 }, cupo: { cupo_disponible: 100000 } });
      pantalla.elegirFormaPago('EFECTIVO');
      escribir('pc-valor', '200000');
      expect(pantalla.puedeAutorizar()).toBeFalse();           // aún no se sabe si el rol puede
      responderRecalculo({
        condiciones: { ...CONDICIONES, monto_maximo: 0 },
        cupo: { cupo_disponible: 100000, aprobado: true, con_excepcion_de_rol: true },
      });
      expect(pantalla.porExcepcion()).toBeTrue();
      expect(boton().textContent).toContain('Autorizar por excepción');

      await pantalla.autorizar();                              // dice que no en la confirmación
      expect(confirmar).toHaveBeenCalledTimes(1);
      http.expectNone(URL_AUTORIZAR);

      confirmar.and.resolveTo({ isConfirmed: true } as any);
      const envio = pantalla.autorizar();
      await microtareas();
      const req = http.expectOne(URL_AUTORIZAR);
      req.flush(creadaPara(req, { con_excepcion_de_rol: true }));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      expect(pantalla.creada()?.con_excepcion_de_rol).toBeTrue();
    });

    it('si el servidor dice que no se le puede prestar (fondo, antigüedad…), lo explica y apaga el botón', () => {
      atender({
        fondo: { pertenece: true, descuento: 40000 },
        cupo: {
          aprobado: false, motivo: 'Ahorra en el fondo de empleados.', cupo_disponible: 0,
          reglas: [{ codigo: 'PRESTAMO_FONDO', nombre: 'Fondo de empleados', estado: 'NO_CUMPLE', bloquea: true, mensaje: 'No aplica préstamo en efectivo.' }],
        },
      });
      pantalla.elegirFormaPago('EFECTIVO');
      escribir('pc-valor', '50000');
      const t = texto();
      expect(t).toContain('Ahorra en el fondo de empleados.');
      expect(t).toContain('No aplica préstamo en efectivo.');
      expect(boton().disabled).toBeTrue();
      responderRecalculo({ cupo: { aprobado: false, motivo: 'Ahorra en el fondo de empleados.', cupo_disponible: 0 } });
    });

    it('desde una sede transversal pregunta la oficina, y cancelar la pregunta cancela el préstamo', async () => {
      sede.trabajaDesdeTransversal = () => true;
      sede.oficinaParaRegistrar.and.resolveTo(null);
      atender();
      llenar();
      pantalla.elegirFormaPago('EFECTIVO');
      await pantalla.autorizar();
      expect(sede.oficinaParaRegistrar).toHaveBeenCalled();
      http.expectNone(URL_AUTORIZAR);
      expect(pantalla.autorizando()).toBeFalse();
    });

    it('«Atender a otra persona» deja la pestaña limpia', async () => {
      atender();
      llenar();
      pantalla.elegirFormaPago('TRANSFERENCIA');
      pantalla.alEscribir('banco', 'Nequi');
      pantalla.alEscribir('cuenta', '3001234567');
      const envio = pantalla.autorizar();
      await microtareas();
      const req = http.expectOne(URL_AUTORIZAR);
      req.flush(creadaPara(req));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      expect(pantalla.creada()).not.toBeNull();

      pantalla.siguiente();
      fixture.detectChanges();
      expect(pantalla.documento()).toBeNull();
      expect(pantalla.creada()).toBeNull();
      expect(pantalla.valorTexto()).toBe('');
      expect(pantalla.formaPago()).toBeNull();
      expect(pantalla.banco()).toBe('');
      expect(pantalla.numeroCuenta()).toBe('');
      expect(texto()).toContain('Busca a una persona para empezar');
    });
  });

  // ══════════════════════════════ F5 CON UN PRÉSTAMO EN DUDA ══════════════════════════════

  describe('recarga de la página (F5) con un préstamo en duda', () => {
    const CLAVE = '11111111-2222-4333-8444-555555555555';
    const SOLICITUD = {
      numero_documento: '1099999001', tipo_operacion: 'CALAMIDAD', monto: 180000, cuotas: 3,
      observacion: 'Hospitalización', forma_pago: 'TRANSFERENCIA',
      datos_pago: { banco: 'Nequi', numero_cuenta: '3001234567', celular: null },
      sede: 'SOACHA', clave_idempotencia: CLAVE,
    };
    /** Lo que habría dejado en la sesión del navegador un envío sin respuesta antes del F5. */
    const dejarGuardado = (solicitud: object = SOLICITUD, porClave = false) =>
      sessionStorage.setItem(ALMACEN_INTENTO_CALAMIDAD, JSON.stringify({
        clave: CLAVE, enviado: { solicitud, porClave }, en: '2026-11-12T15:00:00Z',
      }));
    const peticionPanel = (): TestRequest => http.expectOne(r => r.url === URL_PANEL);
    const boton = (): HTMLButtonElement => elemento().querySelector('button[type="submit"]') as HTMLButtonElement;

    it('retoma persona, formulario y bloqueo; tras revisar, el reintento manda lo guardado con su clave (sin preguntar la oficina)', async () => {
      dejarGuardado();
      crear();                                                  // el constructor lee la sesión del navegador
      const panel = peticionPanel();
      expect(panel.request.params.get('tipo_operacion')).toBe('CALAMIDAD');
      panel.flush(panelDeEjemplo({ condiciones: CONDICIONES, cupo: { cupo_disponible: 250000 } }));
      fixture.detectChanges();

      expect(pantalla.pestana()).toBe('autorizar');
      expect(pantalla.documento()).toBe('1099999001');
      expect(pantalla.valorTexto()).toBe('180.000');
      expect(pantalla.cuotas()).toBe(3);
      expect(pantalla.formaPago()).toBe('TRANSFERENCIA');
      expect(pantalla.banco()).toBe('Nequi');
      expect(pantalla.numeroCuenta()).toBe('3001234567');
      expect(pantalla.observacion()).toBe('Hospitalización');
      expect(campo('pc-valor').value).toBe('180.000');
      expect(texto()).toContain('No se sabe si quedó autorizado el préstamo');
      expect(texto()).toContain('La página se recargó con un préstamo sin confirmar: $ 180.000 en 3 cuotas (Transferencia) para 1099999001');
      expect(campos().disabled).toBeTrue();
      expect(buscadorApagado()).toBeTrue();
      expect(pantalla.enVuelo()).toBeTrue();
      expect(pantalla.puedeAutorizar()).toBeFalse();
      expect(salirDeLaPagina()).toBeTrue();

      pantalla.revisarTrasIncierto();
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES, cupo: { cupo_disponible: 250000 } }));
      fixture.detectChanges();
      pantalla.confirmarQueNoQuedo();
      fixture.detectChanges();
      expect(boton().disabled).toBeFalse();
      expect(boton().textContent).toContain('Reintentar el mismo envío');
      expect(boton().textContent).toContain('$ 180.000');

      const envio = pantalla.autorizar();
      await microtareas();
      const req = http.expectOne(URL_AUTORIZAR);
      expect(req.request.body).toEqual(SOLICITUD);
      expect(sede.oficinaParaRegistrar).not.toHaveBeenCalled();
      req.flush(creadaPara(req, { codigo_autorizacion: 'CAL-261112-0002', repetida: true }));
      await envio;
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      expect(pantalla.creada()?.codigo_autorizacion).toBe('CAL-261112-0002');
      expect(texto()).toContain('Este mismo envío ya estaba registrado');
      expect(sessionStorage.getItem(ALMACEN_INTENTO_CALAMIDAD)).toBeNull();
      expect(salirDeLaPagina()).toBeFalse();
    });

    it('si lo guardado fue un 409 de clave reutilizada, lo retoma con ese título', () => {
      dejarGuardado(SOLICITUD, true);
      crear();
      peticionPanel().flush(panelDeEjemplo({ condiciones: CONDICIONES }));
      fixture.detectChanges();
      expect(pantalla.intentoPendiente()?.porClave).toBeTrue();
      expect(texto()).toContain('Ya hay una operación registrada con esa clave');
      expect(pantalla.enVuelo()).toBeTrue();
    });

    it('lo guardado que no es un préstamo de esta pantalla (o viene incompleto) se descarta sin inventar nada', () => {
      for (const solicitud of [
        { ...SOLICITUD, tipo_operacion: 'MERCADO' },
        { ...SOLICITUD, monto: 'mucho' },
        { ...SOLICITUD, clave_idempotencia: 'otra-clave' },
      ]) {
        dejarGuardado(solicitud);
        crear();
        http.expectNone(r => r.url === URL_PANEL);
        expect(pantalla.documento()).toBeNull();
        expect(pantalla.enVuelo()).toBeFalse();
        expect(sessionStorage.getItem(ALMACEN_INTENTO_CALAMIDAD)).toBeNull();
        expect(texto()).toContain('Busca a una persona para empezar');
        fixture.destroy();
      }
    });
  });

  // ══════════════════════════════════════ CONSULTA ══════════════════════════════════════

  describe('pestaña Consulta', () => {
    const peticion = (): TestRequest => http.expectOne(r => r.url === URL_CALAMIDAD);

    const consultar = (documento = '1099999001') => {
      escribir('pc-consulta-doc', documento);
      pantalla.consultar();
    };

    beforeEach(() => {
      crear();
      pantalla.irA('consulta');
      fixture.detectChanges();
    });

    it('al abrirla no consulta nada y pide el documento', () => {
      http.expectNone(() => true);
      expect(texto()).toContain('Escribe el documento y pulsa Enter');
      pantalla.consultar();                                   // Enter con el campo vacío
      http.expectNone(() => true);
    });

    it('consulta por documento (página 0) y pinta los préstamos con su giro', () => {
      consultar(' 1099999001 ');
      const req = peticion();
      expect(req.request.params.get('documento')).toBe('1099999001');
      expect(req.request.params.get('pagina')).toBe('0');
      expect(req.request.params.get('por_pagina')).toBe('50');
      expect(req.request.params.has('desde')).toBeFalse();
      req.flush(paginaDeCalamidad([prestamoDeEjemplo(), prestamoGirado()], 2));
      fixture.detectChanges();

      expect(pantalla.consultaTotal()).toBe(2);
      const t = texto();
      expect(t).toContain('Préstamos por calamidad de 1099999001');
      expect(t).toContain('CAL-261111-0001');
      expect(t).toContain('CAL-261110-0004');
      expect(t).toContain('$ 200.000');
      expect(t).toContain('Pendiente de giro');
      expect(t).toContain('Girado');
    });

    it('el cambio de página va al servidor con el mismo documento', () => {
      consultar();
      peticion().flush(paginaDeCalamidad([prestamoDeEjemplo()], 120));
      pantalla.paginarConsulta({ pagina: 2, porPagina: 25 });
      const req = peticion();
      expect(req.request.params.get('documento')).toBe('1099999001');
      expect(req.request.params.get('pagina')).toBe('2');
      expect(req.request.params.get('por_pagina')).toBe('25');
      req.flush(paginaDeCalamidad([], 120, 2));
      expect(pantalla.consultaPagina()).toBe(2);
    });

    it('descarta la respuesta de una consulta anterior si ya se pidió otra persona', () => {
      consultar('111');
      const vieja = peticion();
      consultar('222');
      expect(vieja.cancelled).toBeTrue();
      const nueva = peticion();
      expect(nueva.request.params.get('documento')).toBe('222');
      nueva.flush(paginaDeCalamidad([prestamoDeEjemplo({ numero_documento: '222' })]));
      expect(pantalla.consultaDocumento()).toBe('222');
      expect(pantalla.consultaFilas().length).toBe(1);
    });

    it('si la consulta falla lo dice (sin conexión) y deja reintentar', () => {
      consultar();
      peticion().error(new ProgressEvent('error'), { status: 0 });
      fixture.detectChanges();
      expect(texto()).toContain('No hay conexión con el servidor');
      pantalla.cargarConsulta();
      peticion().flush(paginaDeCalamidad([prestamoDeEjemplo()]));
      fixture.detectChanges();
      expect(pantalla.consultaError()).toBeNull();
    });

    it('si el servidor manda la cuenta enmascarada (completo: false) lo dice; con datos completos, no', () => {
      consultar();
      peticion().flush(paginaDeCalamidad([prestamoDeEjemplo({ datos_pago: { ...DATOS_OCULTOS } })]));
      fixture.detectChanges();
      expect(pantalla.consultaConDatosOcultos()).toBeTrue();
      expect(texto()).toContain('NEQUI · ••••4567');
      expect(texto()).toContain('Solo quien gira o administra ve la cuenta completa');

      consultar('222');
      peticion().flush(paginaDeCalamidad([prestamoDeEjemplo({
        numero_documento: '222', datos_pago: { banco: 'NEQUI', numero_cuenta: '3001234567', resumen: 'NEQUI · 3001234567', completo: true },
      })]));
      fixture.detectChanges();
      expect(texto()).not.toContain('Solo quien gira o administra ve la cuenta completa');
    });

    it('reimprime la libranza de un préstamo con los datos del servidor', async () => {
      consultar();
      peticion().flush(paginaDeCalamidad([prestamoDeEjemplo()]));
      fixture.detectChanges();

      await pantalla.reimprimir(prestamoDeEjemplo());
      expect(impresion.imprimir).toHaveBeenCalledOnceWith(10000801, { salida: 'imprimir' });
      expect(pantalla.reimprimiendo()).toBeNull();
      expect(pantalla.errorLibranza()).toBeNull();
    });

    it('si la libranza no se puede generar, muestra el error', async () => {
      consultar();
      peticion().flush(paginaDeCalamidad([prestamoDeEjemplo()]));
      impresion.imprimir.and.rejectWith(new Error('Sin conexion. No DB.'));
      await pantalla.reimprimir(prestamoDeEjemplo());
      fixture.detectChanges();
      expect(texto()).toContain('No se pudo generar la libranza de CAL-261111-0001');
      expect(pantalla.reimprimiendo()).toBeNull();
    });
  });

  // ══════════════════════════════════════ INFORME ══════════════════════════════════════

  describe('pestaña Informe', () => {
    const peticion = (): TestRequest => http.expectOne(r => r.url === URL_CALAMIDAD);
    const hoy = hoyBogota();

    /** Abre la pestaña y responde la primera consulta (mes en curso). */
    const abrir = (totales?: Record<string, number | null>) => {
      crear();
      pantalla.irA('informe');
      fixture.detectChanges();
      const req = peticion();
      req.flush(paginaDeCalamidad([prestamoDeEjemplo(), prestamoGirado()], 2, 0, totales));
      fixture.detectChanges();
      return req;
    };

    it('al abrirla trae el mes en curso (del día 1 a hoy, en fecha de Bogotá)', () => {
      const req = abrir();
      expect(req.request.params.get('desde')).toBe(inicioDeMes(hoy));
      expect(req.request.params.get('hasta')).toBe(hoy);
      expect(req.request.params.get('pagina')).toBe('0');
      expect(req.request.params.has('estado')).toBeFalse();
      expect(req.request.params.has('giro')).toBeFalse();
      expect(req.request.params.has('documento')).toBeFalse();
      const t = texto();
      expect(t).toContain('ANA MARIA PEREZ GOMEZ');
      expect(t).toContain('CAL-261110-0004');
    });

    it('pinta los totales que mande el servidor, sean los que sean', () => {
      abrir({ cantidad: 2, monto: 400000, monto_girado: 200000, otra_cosa: 5000, nulo: null });
      expect(pantalla.totalesVisibles().map(t => t.clave)).toEqual(['cantidad', 'monto', 'monto_girado', 'otra_cosa']);
      const t = texto();
      expect(t).toContain('Préstamos');
      expect(t).toContain('$ 400.000');
      expect(t).toContain('Valor girado');
      expect(t).toContain('$ 200.000');
      expect(t).toContain('Otra cosa');
    });

    it('sin totales en la respuesta no pinta el bloque', () => {
      abrir();
      expect(elemento().querySelector('.totales')).toBeNull();
    });

    it('filtros de fechas, estado y giro, búsqueda y página van al servidor', () => {
      abrir();
      escribir('pc-desde', '2026-10-01', 'change');
      escribir('pc-hasta', '2026-10-31', 'change');
      pantalla.informeEstado.set('PENDIENTE');
      pantalla.informeGiro.set('GIRADO');
      pantalla.buscarInforme();
      const filtrado = peticion();
      expect(filtrado.request.params.get('desde')).toBe('2026-10-01');
      expect(filtrado.request.params.get('hasta')).toBe('2026-10-31');
      expect(filtrado.request.params.get('estado')).toBe('PENDIENTE');
      expect(filtrado.request.params.get('giro')).toBe('GIRADO');
      filtrado.flush(paginaDeCalamidad([prestamoDeEjemplo()], 80));

      pantalla.buscarEnInforme('  perez ');
      const busqueda = peticion();
      expect(busqueda.request.params.get('q')).toBe('perez');
      expect(busqueda.request.params.get('pagina')).toBe('0');
      busqueda.flush(paginaDeCalamidad([prestamoDeEjemplo()], 60));

      pantalla.paginarInforme({ pagina: 1, porPagina: 25 });
      const pagina = peticion();
      expect(pagina.request.params.get('pagina')).toBe('1');
      expect(pagina.request.params.get('por_pagina')).toBe('25');
      expect(pagina.request.params.get('q')).toBe('perez');
      expect(pagina.request.params.get('desde')).toBe('2026-10-01');
      pagina.flush(paginaDeCalamidad([], 60, 1));
    });

    it('con el rango al revés no consulta y lo explica', () => {
      abrir();
      escribir('pc-desde', '2026-11-20', 'change');
      escribir('pc-hasta', '2026-11-01', 'change');
      expect(pantalla.errorRango()).toContain('no puede ser posterior');
      pantalla.buscarInforme();
      http.expectNone(r => r.url === URL_CALAMIDAD);
      expect(texto()).toContain('La fecha inicial no puede ser posterior a la final.');
    });

    it('si el informe no carga lo dice y deja reintentar', () => {
      crear();
      pantalla.irA('informe');
      peticion().error(new ProgressEvent('error'), { status: 0 });
      fixture.detectChanges();
      expect(texto()).toContain('No se pudo cargar el informe');
      expect(texto()).toContain('No hay conexión con el servidor');
      pantalla.cargarInforme();
      peticion().flush(paginaDeCalamidad([]));
      fixture.detectChanges();
      expect(pantalla.informeError()).toBeNull();
    });

    it('descarga el Excel del rango que está en pantalla', async () => {
      abrir();
      // Fechas escritas sin buscar NO cambian el Excel: debe cuadrar con la tabla.
      escribir('pc-desde', '2020-01-01', 'change');
      const clic = spyOn(HTMLAnchorElement.prototype, 'click');
      const descarga = pantalla.descargarExcel();
      const req = http.expectOne(r => r.url === URL_EXCEL);
      expect(req.request.responseType).toBe('blob');
      expect(req.request.params.get('desde')).toBe(inicioDeMes(hoy));
      expect(req.request.params.get('hasta')).toBe(hoy);
      req.flush(new Blob(['xlsx'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      await descarga;
      expect(clic).toHaveBeenCalledTimes(1);
      expect(pantalla.errorDescarga()).toBeNull();
      expect(pantalla.descargando()).toBeFalse();
    });

    it('junto al botón del Excel dice que trae TODO el rango y no aplica los filtros de estado, giro ni búsqueda', () => {
      abrir();
      const nota = elemento().querySelector('#pc-nota-excel') as HTMLElement;
      expect(nota).not.toBeNull();
      expect(nota.textContent).toContain(`El Excel trae TODOS los préstamos del ${fechaCorta(inicioDeMes(hoy))} al ${fechaCorta(hoy)}`);
      expect(nota.textContent).toContain('no aplica los filtros de estado, giro ni búsqueda');
      expect(nota.textContent).not.toContain('Solo quien gira o administra');
      const botonExcel = Array.from(elemento().querySelectorAll('button')).find(b => b.textContent?.includes('Descargar Excel'));
      expect(botonExcel?.getAttribute('aria-describedby')).toBe('pc-nota-excel');
    });

    it('con la cuenta enmascarada en el informe lo dice sobre la tabla y junto al botón del Excel', () => {
      crear();
      pantalla.irA('informe');
      fixture.detectChanges();
      peticion().flush(paginaDeCalamidad([prestamoDeEjemplo({ datos_pago: { ...DATOS_OCULTOS } }), prestamoGirado()], 2));
      fixture.detectChanges();
      expect(pantalla.informeConDatosOcultos()).toBeTrue();
      expect(texto()).toContain('Solo quien gira o administra ve la cuenta completa: aquí la cuenta y el celular salen ocultos.');
      expect((elemento().querySelector('#pc-nota-excel') as HTMLElement).textContent)
        .toContain('Solo quien gira o administra ve la cuenta completa.');
    });

    it('si el Excel responde 403 explica que es solo para quien administra tesorería', async () => {
      abrir();
      const clic = spyOn(HTMLAnchorElement.prototype, 'click');
      const descarga = pantalla.descargarExcel();
      http.expectOne(r => r.url === URL_EXCEL).flush(new Blob(['{}'], { type: 'application/json' }), { status: 403, statusText: 'Forbidden' });
      await descarga;
      fixture.detectChanges();
      expect(clic).not.toHaveBeenCalled();
      expect(texto()).toContain('No se descargó el Excel');
      expect(texto()).toContain('solo para quien administra tesorería');
    });

    it('si el Excel falla con un mensaje del servidor, lo muestra', async () => {
      abrir();
      const descarga = pantalla.descargarExcel();
      const cuerpo = new Blob([JSON.stringify({ ok: false, codigo: 'RANGO_INVALIDO', error: 'El rango no puede pasar de un año.' })], { type: 'application/json' });
      http.expectOne(r => r.url === URL_EXCEL).flush(cuerpo, { status: 400, statusText: 'Bad Request' });
      await descarga;
      fixture.detectChanges();
      expect(texto()).toContain('El rango no puede pasar de un año.');
    });
  });

  it('las pestañas conservan lo que se estaba haciendo al ir y volver', () => {
    crear();
    pantalla.irA('consulta');
    fixture.detectChanges();
    escribir('pc-consulta-doc', '1099999001');
    pantalla.consultar();
    http.expectOne(r => r.url === URL_CALAMIDAD).flush(paginaDeCalamidad([prestamoDeEjemplo()]));
    pantalla.irA('autorizar');
    fixture.detectChanges();
    expect(campo('pc-consulta-doc')).toBeNull();
    pantalla.irA('consulta');
    fixture.detectChanges();
    expect(campo('pc-consulta-doc').value).toBe('1099999001');
    expect(texto()).toContain('CAL-261111-0001');
    http.expectNone(() => true);                               // volver no repite la consulta
  });

  it('no usa los topes del navegador: ni calcularCupoDisponible ni verificarCondiciones', () => {
    const fuente = PrestamoCalamidad.toString();
    expect(fuente).not.toContain('calcularCupoDisponible');
    expect(fuente).not.toContain('verificarCondiciones');
  });

  it('pinta los totales reales del informe (B2): total, pendientes de giro y girados, cada uno con cantidad y valor', () => {
    fixture = TestBed.createComponent(PrestamoCalamidad);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    pantalla.informeTotales.set({
      cantidad: 12, monto: 2450000,
      pendientes_de_giro: { cantidad: 2, monto: 400000 }, girados: { cantidad: 10, monto: 2050000 },
    } as any);
    expect(pantalla.totalesVisibles().map(t => `${t.rotulo}: ${t.texto}`)).toEqual([
      'Préstamos: 12', 'Valor autorizado: $ 2.450.000',
      'Pendientes de giro: 2', 'Valor pendiente de giro: $ 400.000',
      'Girados: 10', 'Valor girado: $ 2.050.000',
    ]);
  });

  it('«Aprobación de giros» es una pestaña más: abre la lista de giros y pone la pestaña en la URL', () => {
    const navegar = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(PrestamoCalamidad);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    const pestanas = Array.from(elemento().querySelectorAll<HTMLButtonElement>('[role="tab"]')).map(b => b.textContent?.trim());
    expect(pestanas).toEqual(['request_quote Autorizar', 'manage_search Consulta', 'summarize Informe', 'payments Aprobación de giros']);

    pantalla.irA('giros');
    fixture.detectChanges();
    expect(navegar).toHaveBeenCalledWith('/dashboard/tesoreria/autorizaciones/prestamo-calamidad/giros');
    // La pestaña monta la lista de giros (pendientes por defecto) dentro de la misma pantalla.
    const giros = http.expectOne(r => r.url.endsWith('/gestion_tesoreria/v2/giros'));
    expect(giros.request.params.get('estado')).toBe('PENDIENTE');
    giros.flush({ items: [], total: 0, pagina: 0, por_pagina: 50 });
    fixture.detectChanges();
    expect(elemento().querySelector('app-tes-giros')).not.toBeNull();
    // Sin mini tablero en ninguna pestaña (D1: son vistas de quien opera).
    expect(elemento().querySelectorAll('app-tes-mini-tablero').length).toBe(0);

    pantalla.irA('autorizar');
    expect(navegar).toHaveBeenCalledWith('/dashboard/tesoreria/autorizaciones/prestamo-calamidad');
  });

  it('con un giro en vuelo (o sin comprobar) en «Aprobación de giros» no se cambia de pestaña ni se sale', async () => {
    const navegar = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    crear();
    pantalla.irA('giros');
    fixture.detectChanges();
    http.expectOne(r => r.url === URL_GIROS).flush(paginaDeCalamidad([prestamoDeEjemplo()]));
    fixture.detectChanges();
    const giros = fixture.debugElement.query(By.directive(AprobacionGiros)).componentInstance as AprobacionGiros;
    giros.abrirFormulario(prestamoDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.enVuelo()).toBeFalse();

    const envio = giros.marcar();
    await microtareas();
    fixture.detectChanges();
    const peticion = http.expectOne(`${URL_GIROS}/${prestamoDeEjemplo().id}`);
    expect(pantalla.enVuelo()).toBeTrue();                     // lo que mira la guarda de la ruta
    expect(salirDeLaPagina()).toBeTrue();                      // y el aviso del navegador al recargar
    navegar.calls.reset();
    pantalla.irA('autorizar');
    expect(pantalla.pestana()).toBe('giros');
    expect(navegar).not.toHaveBeenCalled();
    expect((elemento().querySelector('#pc-tab-autorizar') as HTMLButtonElement).disabled).toBeTrue();

    // Sin respuesta clara: sigue bloqueada mientras se comprueba ese préstamo.
    peticion.flush('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' });
    await envio;
    fixture.detectChanges();
    expect(pantalla.enVuelo()).toBeTrue();
    expect(salirDeLaPagina()).toBeTrue();
    pantalla.irA('consulta');
    expect(pantalla.pestana()).toBe('giros');
    // CAMBIO A PROPÓSITO (Ajuste 4): que ya no esté en pendientes no basta; se pide ese giro entre los girados.
    const esComprobacion = (estado: string) => (r: HttpRequest<unknown>) =>
      r.url === URL_GIROS && r.params.get('por_pagina') === '200' && r.params.get('estado') === estado;
    http.expectOne(esComprobacion('PENDIENTE')).flush(paginaDeCalamidad([]));
    http.expectOne(esComprobacion('GIRADO')).flush(paginaDeCalamidad([prestamoGirado({ id: prestamoDeEjemplo().id })]));
    http.expectOne(r => r.url === URL_GIROS).flush(paginaDeCalamidad([]));
    fixture.detectChanges();
    expect(giros.comprobado()).toBe('GIRADO');
    expect(texto()).toContain('Comprobado: sí quedó girado');
    expect(pantalla.enVuelo()).toBeFalse();
    expect(salirDeLaPagina()).toBeFalse();
    // Sin mini tablero (D1): marcar el giro no pide las cifras del tablero.
    http.expectNone(r => r.url.includes('/informes/mini'));

    pantalla.irA('autorizar');
    expect(pantalla.pestana()).toBe('autorizar');
    expect(navegar).toHaveBeenCalledWith(URL_RAIZ);
  });

  it('a quien no puede girar, la pestaña le explica el 403 (no se esconde por rol)', () => {
    spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(PrestamoCalamidad);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    pantalla.irA('giros');
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/gestion_tesoreria/v2/giros')).flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(texto()).toContain('Tu usuario no puede aprobar giros');
  });
});
