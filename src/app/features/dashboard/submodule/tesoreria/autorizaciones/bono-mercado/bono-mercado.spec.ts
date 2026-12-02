import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import Swal from 'sweetalert2';

import { environment } from '@/environments/environment';
import { SedeScopeService } from '@/app/shared/services/sede-scope/sede-scope.service';
import { ResultadoBusqueda } from '../../../treasury/service/tesoreria-api.service';
import { autorizacionCreada, microtareas, panelDeEjemplo, sedeDePrueba } from '../pruebas/datos-de-prueba';
import { ImpresionLibranza } from '../servicios/impresion-libranza';
import { BonoMercado } from './bono-mercado';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2`;
const URL_PANEL = `${BASE}/personas/1099999001/panel`;
const URL_AUTORIZAR = `${BASE}/autorizaciones`;

const PERSONA = { numero_documento: '1099999001', nombre: 'ANA MARIA PEREZ GOMEZ', estado: 'HABILITADO' } as ResultadoBusqueda;

describe('BonoMercado (autorización nueva de bono de mercado)', () => {
  let fixture: ComponentFixture<BonoMercado>;
  let pantalla: BonoMercado;
  let http: HttpTestingController;
  let sede: ReturnType<typeof sedeDePrueba>;
  let impresion: { imprimir: jasmine.Spy };

  const peticionPanel = (): TestRequest => http.expectOne(r => r.url === URL_PANEL);
  const texto = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const boton = (): HTMLButtonElement =>
    (fixture.nativeElement as HTMLElement).querySelector('button[type="submit"]') as HTMLButtonElement;

  /** Elige a la persona y responde el primer panel. */
  const atender = (cambios: Parameters<typeof panelDeEjemplo>[0] = {}) => {
    pantalla.alElegirPersona(PERSONA);
    const req = peticionPanel();
    expect(req.request.params.get('tipo_operacion')).toBe('MERCADO');
    req.flush(panelDeEjemplo(cambios));
    fixture.detectChanges();
  };

  /** Escribe el valor como lo haría la cajera (pasa por el campo de verdad). */
  const escribirValor = (valor: string) => {
    const campo = (fixture.nativeElement as HTMLElement).querySelector('#bm-valor') as HTMLInputElement;
    campo.value = valor;
    campo.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };

  /** Deja pasar la espera del recálculo y responde el panel con el veredicto para ese valor. */
  const responderRecalculo = (cambios: Parameters<typeof panelDeEjemplo>[0] = {}) => {
    jasmine.clock().tick(400);
    const req = peticionPanel();
    req.flush(panelDeEjemplo(cambios));
    fixture.detectChanges();
    return req;
  };

  beforeEach(async () => {
    sessionStorage.removeItem('tuapo.autz.intento.mercado');
    jasmine.clock().install();
    sede = sedeDePrueba('SOACHA');
    impresion = { imprimir: jasmine.createSpy('imprimir').and.resolveTo({ conDatosDePantalla: false }) };
    await TestBed.configureTestingModule({
      imports: [BonoMercado],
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
    fixture = TestBed.createComponent(BonoMercado);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    sessionStorage.removeItem('tuapo.autz.intento.mercado');
    try {
      // T-A7 (24-nov): la tarjeta «Deuda según el último desprendible» pide su dato aparte; estas pruebas no la miran.
      http.match(r => /\/saldos\/desprendibles\/[^/]+\/deuda$/.test(r.url))
        .filter(r => !r.cancelled)
        .forEach(r => r.flush({}, { status: 404, statusText: 'Not Found' }));
      http.verify();
    } finally {
      // Siempre: un reloj que queda instalado tumba todas las specs que vienen después.
      fixture.destroy();
      jasmine.clock().uninstall();
    }
  });

  it('arranca vacía, sin llamar al servidor, invitando a buscar', () => {
    expect(texto()).toContain('Busca a una persona para empezar');
    http.expectNone(() => true);
  });

  it('al elegir a la persona muestra el cupo del servidor, lo de hoy y el historial reciente', () => {
    atender({
      hoy: { cantidad: 1, monto: 100000, sedes: ['FONTIBON'] },
      historial_reciente: [{
        id: 1, codigo_autorizacion: 'MER-261111-0001', tipo_operacion: 'MERCADO', concepto: 'Mercado',
        monto_autorizado: 100000, monto_ejecutado: 95000, cuotas: 2, estado: 'EJECUTADA',
        autorizado_en: new Date().toISOString(), autorizado_por: 'Carlos Ruiz', sede_autorizacion: 'FONTIBON',
        ejecutado_en: new Date().toISOString(), sede_ejecucion: 'FONTIBON', origen: 'MOSTRADOR',
      }],
    });
    const t = texto();
    expect(t).toContain('ANA MARIA PEREZ GOMEZ');
    expect(t).toContain('$ 600.000');                     // cupo disponible, bien visible
    expect(t).toContain('$ 800.000');                     // tope
    expect(t).toContain('$ 120.000');                     // deuda
    expect(t).toContain('$ 50.000');                      // autorizado sin recoger
    expect(t).toContain('$ 30.000');                      // comprado sin reflejar
    expect(t).toContain('Hoy ya tiene 1 movimiento');     // aviso de doble punto de venta
    expect(t).toContain('FONTIBON');
    expect(t).toContain('MER-261111-0001');               // historial reciente
    expect(t).toContain('Carlos Ruiz');
  });

  it('las cuotas arrancan en las que dice el servidor y llegan hasta su máximo (sin números quemados)', () => {
    atender({ condiciones: { cuotas_por_defecto: 2, cuotas_maximas: 6 } });
    expect(pantalla.cuotas()).toBe(2);
    expect(pantalla.opcionesCuotas()).toEqual([1, 2, 3, 4, 5, 6]);
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('input[name="bm-cuotas"]').length).toBe(6);
  });

  it('reunión 20-nov: con cuotas_minimas 2 el mercado nunca va a 1 cuota', () => {
    atender({ condiciones: { cuotas_por_defecto: 2, cuotas_maximas: 6, cuotas_minimas: 2 } });
    expect(pantalla.opcionesCuotas()).toEqual([2, 3, 4, 5, 6]);
    expect(pantalla.cuotas()).toBe(2);
    pantalla.cuotas.set(1);
    expect(pantalla.errorCuotas()).toContain('mínimo a 2 cuotas');
  });

  it('reunión 20-nov: producto especial — pide el listado solo al elegirlo, recalcula con el producto y exige observación', async () => {
    atender({ condiciones: { cuotas_minimas: 2 } });
    http.expectNone(r => r.url.includes('/productos-especiales'));

    const modo = pantalla.elegirModo(true);
    http.expectOne(r => r.url === `${environment.apiUrl}/gestion_tesoreria/v2/productos-especiales`).flush({
      disponible: true, parametros: { cuotas_maximas: 12, tope: 1500000, dias_minimos: 61 },
      productos: [{ id: 7, nombre: 'Bicicleta todoterreno', categoria: 'Bicicletas', valor_referencia: 850000,
        descripcion: null, activo: true, tiene_imagen: false, imagen_version: 0 }],
    });
    await modo;
    fixture.detectChanges();
    expect(texto()).toContain('Bicicleta todoterreno');
    expect(pantalla.errorEspecial()).toContain('Elige el producto especial');

    pantalla.elegirProductoEspecial((pantalla.especiales() as any[])[0]);
    const req = peticionPanel();
    expect(req.request.params.get('producto_especial_id')).toBe('7');
    req.flush(panelDeEjemplo({
      condiciones: { cuotas_maximas: 12, cuotas_sin_observacion: 0, cuotas_minimas: 2 },
      producto_especial: { id: 7, nombre: 'Bicicleta todoterreno', cuotas_maximas: 12, tope: 1500000, dias_minimos: 61, sube_tope: true },
    }));
    fixture.detectChanges();
    expect(pantalla.opcionesCuotas()).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(pantalla.errorEspecial()).toBeNull();
    expect(pantalla.errorObservacion()).toContain('quién lo autorizó');
    expect(texto()).toContain('el tope sube hasta');

    // Volver a «Mercado» suelta el producto y recalcula sin él.
    await pantalla.elegirModo(false);
    const sinProducto = peticionPanel();
    expect(sinProducto.request.params.has('producto_especial_id')).toBeFalse();
    sinProducto.flush(panelDeEjemplo());
    expect(pantalla.productoEspecial()).toBeNull();
  });

  it('reunión 24-nov (T-A5/T-A4): al elegir el producto, el valor es su precio redondeado y se avisa si no coincide', async () => {
    atender({ condiciones: { cuotas_minimas: 2 } });
    const modo = pantalla.elegirModo(true);
    http.expectOne(r => r.url === `${environment.apiUrl}/gestion_tesoreria/v2/productos-especiales`).flush({
      disponible: true, parametros: { cuotas_maximas: 12, tope: 1500000, dias_minimos: 61, multiplo_cupo: 10000 },
      productos: [
        { id: 69, nombre: 'Set de 5 brochas de maquillaje', categoria: 'Belleza', valor_referencia: 12000,
          descripcion: null, activo: true, tiene_imagen: false, imagen_version: 0 },
        { id: 79, nombre: 'Bicicleta rin 26, 21 cambios', categoria: 'Bicicletas', valor_referencia: 899990,
          descripcion: null, activo: true, tiene_imagen: false, imagen_version: 0 }],
    });
    await modo;
    fixture.detectChanges();

    const [brochas, bici] = pantalla.especiales() as any[];
    pantalla.elegirProductoEspecial(bici);
    const conBici = peticionPanel();
    expect(conBici.request.params.get('producto_especial_id')).toBe('79');
    expect(conBici.request.params.get('monto')).toBe('900000');
    conBici.flush(panelDeEjemplo({
      condiciones: { cuotas_maximas: 12, cuotas_sin_observacion: 0, cuotas_minimas: 2 },
      producto_especial: { id: 79, nombre: 'Bicicleta rin 26, 21 cambios', cuotas_maximas: 12, tope: 1500000, dias_minimos: 61,
        sube_tope: true, precio: 899990, precio_redondeado: 900000, cupo_del_producto: 900000 },
    }));
    fixture.detectChanges();
    expect(pantalla.valor()).toBe(900000);
    expect(pantalla.valorDelProducto()).toBe(900000);
    expect(pantalla.valorDistintoDelProducto()).toBeFalse();
    expect(texto()).toContain('el cupo de este bono es');
    expect(texto()).toContain('Se lleva');
    expect(texto()).toContain('Bicicleta rin 26, 21 cambios');

    // Cambiar a las brochas con el valor de la bici escrito a mano: se ve que no coincide.
    pantalla.elegirProductoEspecial(brochas);
    peticionPanel().flush(panelDeEjemplo({ condiciones: { cuotas_maximas: 12, cuotas_sin_observacion: 0, cuotas_minimas: 2 } }));
    expect(pantalla.valor()).toBe(20000);
    pantalla.ponerValor(900000);
    fixture.detectChanges();
    expect(pantalla.valorDistintoDelProducto()).toBeTrue();
    expect(texto()).toContain('¿Es el producto correcto?');
    await pantalla.elegirModo(false);
    peticionPanel().flush(panelDeEjemplo());
  });

  it('con el máximo de hoy (2 cuotas) solo ofrece 1 y 2', () => {
    atender({ condiciones: { cuotas_por_defecto: 2, cuotas_maximas: 2 } });
    expect(pantalla.opcionesCuotas()).toEqual([1, 2]);
  });

  it('solo acepta múltiplos del valor que diga el servidor y ofrece los más cercanos', () => {
    atender();
    escribirValor('155000');
    expect(pantalla.errorValor()).toContain('múltiplos de $ 10.000');
    expect(pantalla.multiplosCercanos()).toEqual([150000, 160000]);
    expect(boton().disabled).toBeTrue();
    responderRecalculo();

    pantalla.ponerValor(150000);
    fixture.detectChanges();
    expect(pantalla.errorValor()).toBeNull();
    expect(boton().disabled).toBeFalse();
    responderRecalculo();
  });

  it('respeta el tope duro por bono que mande el servidor (no es el cupo)', () => {
    atender({ cupo: { cupo_disponible: 9000000 }, condiciones: { monto_maximo: 5000000 } });
    escribirValor('6000000');
    expect(pantalla.errorValor()).toBe('El máximo por bono es $ 5.000.000.');
    expect(pantalla.puedeAutorizar()).toBeFalse();
    responderRecalculo({ cupo: { cupo_disponible: 9000000 }, condiciones: { monto_maximo: 5000000 } });
    escribirValor('5000000');
    expect(pantalla.errorValor()).toBeNull();
    responderRecalculo({ cupo: { cupo_disponible: 9000000 }, condiciones: { monto_maximo: 5000000 } });
  });

  it('sin mínimo: un múltiplo pequeño vale', () => {
    atender();
    escribirValor('10000');
    expect(pantalla.errorValor()).toBeNull();
    expect(pantalla.puedeAutorizar()).toBeTrue();
    responderRecalculo();
  });

  it('mientras se teclea NO reescribe el campo; al salir deja el entero con puntos y al entrar, los dígitos', () => {
    atender();
    escribirValor('150000');
    const campo = (fixture.nativeElement as HTMLElement).querySelector('#bm-valor') as HTMLInputElement;
    expect(campo.value).toBe('150000');                       // lo que se ve es lo escrito
    expect(pantalla.valor()).toBe(150000);
    campo.dispatchEvent(new Event('blur'));
    expect(campo.value).toBe('150.000');
    campo.dispatchEvent(new Event('focus'));
    expect(campo.value).toBe('150000');
    expect(pantalla.valor()).toBe(150000);
    responderRecalculo();
  });

  it('teclear el valor con centavos, tecla a tecla, NO lo multiplica por cien: se envía el entero y la pantalla lo dice', async () => {
    atender();
    const campo = (fixture.nativeElement as HTMLElement).querySelector('#bm-valor') as HTMLInputElement;
    for (const tecla of '150000,00') {
      campo.value += tecla;
      campo.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    expect(pantalla.valor()).toBe(150000);
    expect(texto()).toContain('Sin centavos: se toma $ 150.000');
    expect(boton().textContent).toContain('$ 150.000');        // el botón dice exactamente lo que se envía
    responderRecalculo();

    const envio = pantalla.autorizar();
    await microtareas();
    const req = http.expectOne(URL_AUTORIZAR);
    expect(req.request.body.monto).toBe(150000);
    req.flush(autorizacionCreada());
    await envio;
    peticionPanel().flush(panelDeEjemplo());
  });

  it('refresca el panel al cambiar valor o cuotas: una sola consulta tras la espera, con valor y cuotas', () => {
    atender();
    escribirValor('1');
    escribirValor('15');
    escribirValor('150000');
    jasmine.clock().tick(399);
    http.expectNone(r => r.url === URL_PANEL);
    jasmine.clock().tick(1);
    const req = peticionPanel();
    expect(req.request.params.get('monto')).toBe('150000');
    expect(req.request.params.get('cuotas')).toBe('2');
    req.flush(panelDeEjemplo());
    fixture.detectChanges();

    pantalla.elegirCuotas(4);
    const porCuotas = responderRecalculo();
    expect(porCuotas.request.params.get('cuotas')).toBe('4');
  });

  it('con más cuotas de las que el servidor deja sin observación, la observación es obligatoria', () => {
    atender();
    escribirValor('150000');
    responderRecalculo();
    expect(pantalla.observacionObligatoria()).toBeFalse();
    expect(pantalla.puedeAutorizar()).toBeTrue();

    pantalla.elegirCuotas(3);
    fixture.detectChanges();
    expect(pantalla.observacionObligatoria()).toBeTrue();
    expect(pantalla.puedeAutorizar()).toBeFalse();
    expect(texto()).toContain('obligatoria');
    responderRecalculo();

    pantalla.alEscribirObservacion('TV');
    expect(pantalla.puedeAutorizar()).toBeFalse();            // menos de 5 letras
    pantalla.alEscribirObservacion('Televisor');
    expect(pantalla.puedeAutorizar()).toBeTrue();
  });

  it('no deja pasar del cupo y lo explica', () => {
    atender();
    escribirValor('700000');
    responderRecalculo({ cupo: { aprobado: false, motivo: 'El valor supera el cupo disponible.' } });
    expect(pantalla.superaCupo()).toBeTrue();
    expect(pantalla.puedeAutorizar()).toBeFalse();
    expect(boton().disabled).toBeTrue();
    expect(texto()).toContain('El valor supera el cupo disponible.');
  });

  it('por encima del cupo solo pasa con excepción de rol, y pide confirmación', async () => {
    const confirmar = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: false } as any);
    atender();
    escribirValor('700000');
    // Mientras el servidor no responda para ESTE valor no se sabe si el rol puede: botón apagado.
    expect(pantalla.puedeAutorizar()).toBeFalse();
    responderRecalculo({ cupo: { aprobado: true, con_excepcion_de_rol: true } });
    expect(pantalla.porExcepcion()).toBeTrue();
    expect(pantalla.puedeAutorizar()).toBeTrue();
    expect(boton().textContent).toContain('Autorizar por excepción');

    // Si dice que no en la confirmación, no se autoriza nada.
    await pantalla.autorizar();
    expect(confirmar).toHaveBeenCalledTimes(1);
    http.expectNone(URL_AUTORIZAR);

    confirmar.and.resolveTo({ isConfirmed: true } as any);
    const envio = pantalla.autorizar();
    await microtareas();
    const req = http.expectOne(URL_AUTORIZAR);
    expect(req.request.body.monto).toBe(700000);
    req.flush(autorizacionCreada({ monto: 700000, con_excepcion_de_rol: true }));
    await envio;
    peticionPanel().flush(panelDeEjemplo());
  });

  it('autoriza con POST /v2/autorizaciones (snake_case, sede de la cajera) y deja la libranza a un clic', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();
    pantalla.elegirCuotas(3);
    pantalla.alEscribirObservacion('  Bicicleta  ');
    responderRecalculo();

    const envio = pantalla.autorizar();
    await microtareas();
    const req = http.expectOne(URL_AUTORIZAR);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      numero_documento: '1099999001', tipo_operacion: 'MERCADO', monto: 150000, cuotas: 3,
      observacion: 'Bicicleta', sede: 'SOACHA', clave_idempotencia: jasmine.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    });
    req.flush(autorizacionCreada({ cuotas: 3, observacion: 'Bicicleta' }));
    await envio;

    // Tras autorizar se vuelve a pedir el panel (sin valor): el cupo ya cuenta la autorización.
    const refresco = peticionPanel();
    expect(refresco.request.params.has('monto')).toBeFalse();
    refresco.flush(panelDeEjemplo({ cupo: { cupo_disponible: 450000 } }));
    fixture.detectChanges();

    const t = texto();
    expect(t).toContain('MER-261111-0007');
    expect(t).toContain('Imprimir libranza');
    expect(t).toContain('Atender a otra persona');
    expect(t).toContain('$ 450.000');
    expect(boton()).toBeNull();                               // el formulario ya no está: no se puede repetir
  });

  it('doble clic o Enter repetido autoriza UNA sola vez', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();

    const primero = pantalla.autorizar();
    const segundo = pantalla.autorizar();
    const tercero = pantalla.autorizar();
    await microtareas();
    const peticiones = http.match(URL_AUTORIZAR);
    expect(peticiones.length).toBe(1);
    peticiones[0].flush(autorizacionCreada());
    await Promise.all([primero, segundo, tercero]);
    peticionPanel().flush(panelDeEjemplo());

    // Ya autorizado, otro Enter tampoco manda nada.
    await pantalla.autorizar();
    http.expectNone(URL_AUTORIZAR);
  });

  it('muestra el rechazo 409 con el mensaje del servidor y las reglas incumplidas', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();

    const envio = pantalla.autorizar();
    await microtareas();
    http.expectOne(URL_AUTORIZAR).flush({
      ok: false, codigo: 'RECHAZADA_POR_REGLAS', error: 'La persona no cumple las condiciones para este bono.',
      reglas_incumplidas: [{ codigo: 'MERCADO_VENTANA_INGRESO', nombre: 'Ventana de ingreso', mensaje: 'Ingresó hace menos de 7 días.' }],
      cupo_disponible: 100000, tope_aplicado: 100000, deuda_total: 0,
    }, { status: 409, statusText: 'Conflict' });
    await envio;
    // El veredicto del rechazo es más fresco: el panel se vuelve a pedir.
    peticionPanel().flush(panelDeEjemplo({ cupo: { aprobado: false, cupo_disponible: 100000, motivo: 'No cumple.' } }));
    fixture.detectChanges();

    expect(pantalla.rechazo()?.codigo).toBe('RECHAZADA_POR_REGLAS');
    const t = texto();
    expect(t).toContain('No se puede autorizar');
    expect(t).toContain('La persona no cumple las condiciones para este bono.');
    expect(t).toContain('Ventana de ingreso');
    expect(t).toContain('Ingresó hace menos de 7 días.');
    expect(pantalla.creada()).toBeNull();
  });

  it('muestra los rechazos 400 por su código con el texto del servidor', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();
    const envio = pantalla.autorizar();
    await microtareas();
    http.expectOne(URL_AUTORIZAR).flush(
      { ok: false, codigo: 'MONTO_NO_MULTIPLO', error: 'El valor debe ser múltiplo de $20.000.' },
      { status: 400, statusText: 'Bad Request' });
    await envio;
    peticionPanel().flush(panelDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.rechazo()?.codigo).toBe('MONTO_NO_MULTIPLO');
    expect(texto()).toContain('El valor debe ser múltiplo de $20.000.');
  });

  it('sin conexión NO hay autorizado falso: se ve el error y se pide revisar antes de repetir', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();
    const envio = pantalla.autorizar();
    await microtareas();
    http.expectOne(URL_AUTORIZAR).error(new ProgressEvent('error'), { status: 0 });
    await envio;
    peticionPanel().error(new ProgressEvent('error'), { status: 0 });
    fixture.detectChanges();

    expect(pantalla.creada()).toBeNull();
    expect(pantalla.rechazo()).toBeNull();                     // no es un rechazo: no se sabe si quedó hecha
    expect(pantalla.incierto()?.sinConexion).toBeTrue();
    expect(texto()).toContain('No se sabe si quedó autorizada');
    expect(texto()).toContain('No llegó una respuesta clara del servidor');
    expect(texto()).not.toContain('Imprimir libranza');

    // Mientras no se vuelva a consultar a la persona no se puede reintentar (podría duplicarse).
    expect(pantalla.puedeAutorizar()).toBeFalse();
    expect(pantalla.puedeDescartarIncierto()).toBeFalse();      // el panel tampoco respondió
    await pantalla.autorizar();
    http.expectNone(URL_AUTORIZAR);
    pantalla.confirmarQueNoQuedo();
    expect(pantalla.incierto()).not.toBeNull();

    // Mientras no se resuelva, tampoco se puede cancelar, cambiar de persona ni salir de la pantalla.
    expect(pantalla.enVuelo()).toBeTrue();
    pantalla.siguiente();
    pantalla.alElegirPersona({ numero_documento: '2000000002', nombre: 'OTRA', estado: 'HABILITADO' } as ResultadoBusqueda);
    expect(pantalla.documento()).toBe('1099999001');
    expect(pantalla.incierto()).not.toBeNull();
    // Una recarga que no pidió la cajera (aunque salga bien) no habilita «Ya revisé».
    pantalla.reintentarPanel();
    peticionPanel().flush(panelDeEjemplo());
    expect(pantalla.puedeDescartarIncierto()).toBeFalse();

    // La cajera pide volver a consultar, mira el historial y confirma que no quedó hecha.
    pantalla.revisarTrasIncierto();
    peticionPanel().flush(panelDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.puedeDescartarIncierto()).toBeTrue();
    pantalla.confirmarQueNoQuedo();
    expect(pantalla.incierto()).toBeNull();
    expect(pantalla.puedeAutorizar()).toBeTrue();
  });

  it('un 503/504 del gateway también es resultado incierto, no «no se autorizó»', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();
    const envio = pantalla.autorizar();
    await microtareas();
    http.expectOne(URL_AUTORIZAR).flush('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' });
    await envio;
    peticionPanel().flush(panelDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.incierto()?.estado).toBe(504);
    expect(pantalla.puedeAutorizar()).toBeFalse();
    expect(texto()).toContain('No se sabe si quedó autorizada');
  });

  it('si el servidor no manda el cupo o las condiciones, no deja autorizar y lo dice', () => {
    atender({ condiciones: null });
    escribirValor('150000');
    expect(pantalla.faltanDatosDelServidor()).toBeTrue();
    expect(pantalla.puedeAutorizar()).toBeFalse();
    expect(texto()).toContain('El servidor no envió el cupo o las condiciones');
    responderRecalculo({ cupo: { cupo_disponible: null } });
    expect(pantalla.faltanDatosDelServidor()).toBeTrue();
    expect(pantalla.puedeAutorizar()).toBeFalse();
    pantalla.vivo.recargar();
    peticionPanel().flush(panelDeEjemplo({ cupo: null }));
    expect(pantalla.puedeAutorizar()).toBeFalse();
  });

  it('avisa a la pantalla que la contiene cuando autoriza (para refrescar el mini tablero)', async () => {
    let avisos = 0;
    pantalla.operacionHecha.subscribe(() => avisos++);
    atender();
    escribirValor('150000');
    responderRecalculo();
    const envio = pantalla.autorizar();
    await microtareas();
    expect(pantalla.enVuelo()).toBeTrue();
    http.expectOne(URL_AUTORIZAR).flush(autorizacionCreada());
    await envio;
    peticionPanel().flush(panelDeEjemplo());
    expect(avisos).toBe(1);
    expect(pantalla.enVuelo()).toBeFalse();
  });

  it('desde una sede transversal pregunta la oficina, y cancelar la pregunta cancela la autorización', async () => {
    sede.trabajaDesdeTransversal = () => true;
    sede.oficinaParaRegistrar.and.resolveTo(null);
    atender();
    escribirValor('150000');
    responderRecalculo();
    await pantalla.autorizar();
    expect(sede.oficinaParaRegistrar).toHaveBeenCalled();
    http.expectNone(URL_AUTORIZAR);
    expect(pantalla.autorizando()).toBeFalse();
  });

  it('si el servidor dice que no se le puede autorizar (bloqueada, retirada…), lo explica y apaga el botón', () => {
    atender({
      persona: { bloqueado: true, observacion_bloqueo: 'Embargo judicial' },
      cupo: {
        aprobado: false, motivo: 'La persona está bloqueada.', cupo_disponible: 0,
        reglas: [{ codigo: 'BLOQUEO', nombre: 'Persona bloqueada', estado: 'NO_CUMPLE', bloquea: true, mensaje: 'Embargo judicial' }],
      },
    });
    escribirValor('50000');
    const t = texto();
    expect(t).toContain('La persona está bloqueada');
    expect(t).toContain('Embargo judicial');
    expect(t).toContain('Persona bloqueada');
    expect(boton().disabled).toBeTrue();
    responderRecalculo({ cupo: { aprobado: false, motivo: 'La persona está bloqueada.', cupo_disponible: 0 } });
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
    peticionPanel().flush(panelDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('$ 600.000');
  });

  it('«Atender a otra persona» deja la pantalla limpia para la siguiente', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();
    const envio = pantalla.autorizar();
    await microtareas();
    http.expectOne(URL_AUTORIZAR).flush(autorizacionCreada());
    await envio;
    peticionPanel().flush(panelDeEjemplo());
    fixture.detectChanges();

    pantalla.siguiente();
    fixture.detectChanges();
    expect(pantalla.documento()).toBeNull();
    expect(pantalla.creada()).toBeNull();
    expect(pantalla.valorTexto()).toBe('');
    expect(pantalla.cuotas()).toBeNull();
    expect(texto()).toContain('Busca a una persona para empezar');
  });

  it('desde el historial reciente se reimprime la libranza de un movimiento, y si falla lo dice', async () => {
    const movimiento = {
      id: 10000650, codigo_autorizacion: 'MER-261110-0002', tipo_operacion: 'MERCADO', concepto: 'Mercado',
      monto_autorizado: 100000, monto_ejecutado: null, cuotas: 2, estado: 'PENDIENTE',
      autorizado_en: '2026-11-10T15:00:00Z', autorizado_por: 'Carlos Ruiz', sede_autorizacion: 'SOACHA',
      ejecutado_en: null, sede_ejecucion: null, origen: 'MOSTRADOR',
    };
    atender({ historial_reciente: [movimiento] });
    const reimprimir = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'))
      .find(b => b.textContent?.includes('Reimprimir')) as HTMLButtonElement;
    expect(reimprimir).toBeTruthy();
    reimprimir.click();
    await microtareas();
    expect(impresion.imprimir).toHaveBeenCalledOnceWith(10000650, { salida: 'imprimir' });
    expect(pantalla.reimprimiendo()).toBeNull();

    impresion.imprimir.and.rejectWith(new Error('fallo'));
    await pantalla.reimprimirLibranza(movimiento);
    fixture.detectChanges();
    expect(texto()).toContain('No se reimprimió la libranza');
  });

  it('no usa los topes del navegador: ni calcularCupoDisponible ni verificarCondiciones', () => {
    const fuente = BonoMercado.toString();
    expect(fuente).not.toContain('calcularCupoDisponible');
    expect(fuente).not.toContain('verificarCondiciones');
  });

  it('si el valor cabe en el cupo pero no en lo que queda tras las compras sin reflejar, pide confirmación y no bloquea', async () => {
    const confirmar = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: false } as any);
    // Cupo 600.000 y 30.000 comprados en la web sin reflejar: descontándolos le quedarían 570.000.
    atender();
    expect(texto()).toContain('Ya se llevó $ 30.000 en compras hechas en la web que todavía no están en su saldo.');
    expect(texto()).toContain('Descontándolas le quedarían $ 570.000');
    escribirValor('580000');
    responderRecalculo();
    expect(pantalla.puedeAutorizar()).toBeTrue();              // no bloquea: el servidor hoy lo permite

    await pantalla.autorizar();
    expect(confirmar).toHaveBeenCalledTimes(1);
    expect((confirmar.calls.mostRecent().args[0] as any).text)
      .toBe('Con lo que ya se llevó, esta autorización lo dejaría sobregirado en $ 10.000. ¿Autorizar de todos modos?');
    http.expectNone(URL_AUTORIZAR);                            // «Volver» no autoriza

    confirmar.and.resolveTo({ isConfirmed: true } as any);
    const envio = pantalla.autorizar();
    await microtareas();
    http.expectOne(URL_AUTORIZAR).flush(autorizacionCreada({ monto: 580000 }));
    await envio;
    peticionPanel().flush(panelDeEjemplo());
  });

  it('usa el cupo descontado que mande el servidor; dentro de él no pregunta nada', async () => {
    const confirmar = spyOn(Swal, 'fire');
    atender({ cupo: { ejecutado_sin_reflejar: 30000, cupo_descontando_ejecutado: 500000 } });
    expect(texto()).toContain('Descontándolas le quedarían $ 500.000');
    escribirValor('500000');
    responderRecalculo({ cupo: { ejecutado_sin_reflejar: 30000, cupo_descontando_ejecutado: 500000 } });
    const envio = pantalla.autorizar();
    await microtareas();
    http.expectOne(URL_AUTORIZAR).flush(autorizacionCreada({ monto: 500000 }));
    await envio;
    peticionPanel().flush(panelDeEjemplo());
    expect(confirmar).not.toHaveBeenCalled();
  });

  it('cuando lo comprado ya resta del cupo no hay franja ni confirmación, y el 409 del servidor se muestra', async () => {
    const confirmar = spyOn(Swal, 'fire');
    const conResta = { cupo: { ejecutado_sin_reflejar: 30000, ejecutado_sin_reflejar_resta_cupo: true, cupo_disponible: 570000 } };
    atender(conResta);
    expect(texto()).not.toContain('Ya se llevó');
    expect(texto()).toContain('Ya está restado del cupo.');
    escribirValor('570000');
    responderRecalculo(conResta);
    const envio = pantalla.autorizar();
    await microtareas();
    http.expectOne(URL_AUTORIZAR).flush(
      { ok: false, codigo: 'EJECUTADO_SIN_REFLEJAR', error: 'Ya tiene compras por $30.000 que aún no están en su saldo.' },
      { status: 409, statusText: 'Conflict' });
    await envio;
    peticionPanel().flush(panelDeEjemplo(conResta));
    fixture.detectChanges();
    expect(confirmar).not.toHaveBeenCalled();
    expect(pantalla.rechazo()?.codigo).toBe('EJECUTADO_SIN_REFLEJAR');
    expect(texto()).toContain('Ya tiene compras por $30.000 que aún no están en su saldo.');
  });

  it('con la autorización en vuelo no deja cambiar de persona ni cancelar, y el resultado queda atado a quien se autorizó', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();
    const envio = pantalla.autorizar();
    await microtareas();
    fixture.detectChanges();
    const peticion = http.expectOne(URL_AUTORIZAR);

    // Mientras llega la respuesta: el buscador está apagado y Cancelar deshabilitado…
    const raiz = fixture.nativeElement as HTMLElement;
    expect(raiz.querySelector('.buscador-tarjeta')?.hasAttribute('inert')).toBeTrue();
    const cancelar = Array.from(raiz.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Cancelar') as HTMLButtonElement;
    expect(cancelar.disabled).toBeTrue();
    // …y aunque algo llamara a los métodos, no cambian de persona ni limpian la pantalla.
    pantalla.alElegirPersona({ numero_documento: '2000000002', nombre: 'OTRA PERSONA', estado: 'HABILITADO' } as ResultadoBusqueda);
    pantalla.siguiente();
    expect(pantalla.documento()).toBe('1099999001');
    http.expectNone(r => r.url.includes('/personas/2000000002/'));

    peticion.flush(autorizacionCreada());
    await envio;
    peticionPanel().flush(panelDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.creada()?.codigo_autorizacion).toBe('MER-261111-0007');
    expect(pantalla.panelDeLaCreada()?.numero_documento).toBe('1099999001');
    expect(texto()).toContain('para ANA MARIA PEREZ GOMEZ');
    expect(raiz.querySelector('.buscador-tarjeta')?.hasAttribute('inert')).toBeFalse();
  });

  it('manda una clave de idempotencia: la misma al reintentar el mismo envío y otra al cambiar los datos', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();

    // Primer intento: no llega respuesta.
    let envio = pantalla.autorizar();
    await microtareas();
    const primero = http.expectOne(URL_AUTORIZAR);
    const clave = primero.request.body.clave_idempotencia;
    expect(clave).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    primero.error(new ProgressEvent('error'), { status: 0 });
    await envio;
    peticionPanel().flush(panelDeEjemplo());
    pantalla.revisarTrasIncierto();                            // pide reconsultar, mira el historial: no aparece
    peticionPanel().flush(panelDeEjemplo());
    pantalla.confirmarQueNoQuedo();

    // Reintento idéntico: misma clave, para que el servidor reconozca la misma operación.
    envio = pantalla.autorizar();
    await microtareas();
    const reintento = http.expectOne(URL_AUTORIZAR);
    expect(reintento.request.body.clave_idempotencia).toBe(clave);
    reintento.error(new ProgressEvent('error'), { status: 0 });
    await envio;
    peticionPanel().flush(panelDeEjemplo());
    pantalla.revisarTrasIncierto();
    peticionPanel().flush(panelDeEjemplo());
    pantalla.confirmarQueNoQuedo();

    // El reintento pendiente bloquea los datos (se mandaría lo mismo); para cambiar algo, se descarta primero.
    escribirValor('170000');
    expect(pantalla.valor()).toBe(150000);
    pantalla.descartarIntento();
    // Descartado: cambia el valor y es otra operación, otra clave.
    escribirValor('160000');
    responderRecalculo();
    envio = pantalla.autorizar();
    await microtareas();
    const otro = http.expectOne(URL_AUTORIZAR);
    expect(otro.request.body.clave_idempotencia).not.toBe(clave);
    otro.flush(autorizacionCreada({ monto: 160000 }));
    await envio;
    peticionPanel().flush(panelDeEjemplo());
  });

  it('un 2xx SIN cuerpo no es un éxito: resultado incierto, clave conservada y nada de «autorizado»', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();
    let envio = pantalla.autorizar();
    await microtareas();
    const primero = http.expectOne(URL_AUTORIZAR);
    const clave = primero.request.body.clave_idempotencia;
    primero.flush(null);                                      // 200 con cuerpo vacío
    await envio;
    peticionPanel().flush(panelDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.creada()).toBeNull();
    expect(pantalla.incierto()).not.toBeNull();
    expect(texto()).toContain('No se sabe si quedó autorizada');
    expect(texto()).not.toContain('Imprimir libranza');

    // Tras comprobar, el reintento viaja con la MISMA clave (el servidor puede reconocerlo).
    pantalla.revisarTrasIncierto();
    peticionPanel().flush(panelDeEjemplo());
    pantalla.confirmarQueNoQuedo();
    envio = pantalla.autorizar();
    await microtareas();
    const reintento = http.expectOne(URL_AUTORIZAR);
    expect(reintento.request.body.clave_idempotencia).toBe(clave);
    reintento.flush(autorizacionCreada({ repetida: true }));
    await envio;
    peticionPanel().flush(panelDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('MER-261111-0007');
    expect(texto()).toContain('ya estaba registrado: no se creó otra autorización');
  });

  it('un 500 sin código también es incierto (no «No se autorizó… inténtalo de nuevo»)', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();
    const envio = pantalla.autorizar();
    await microtareas();
    http.expectOne(URL_AUTORIZAR).flush('Internal Server Error', { status: 500, statusText: 'Internal Server Error' });
    await envio;
    peticionPanel().flush(panelDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.incierto()?.estado).toBe(500);
    expect(pantalla.rechazo()).toBeNull();
    expect(pantalla.puedeAutorizar()).toBeFalse();
  });

  it('si el servidor devuelve el mismo envío pero ya ANULADO, no lo muestra como autorizado', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();
    let envio = pantalla.autorizar();
    await microtareas();
    const primero = http.expectOne(URL_AUTORIZAR);
    const clave = primero.request.body.clave_idempotencia;
    primero.flush(autorizacionCreada({ repetida: true, estado: 'ANULADA' }));
    await envio;
    peticionPanel().flush(panelDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.creada()).toBeNull();
    expect(pantalla.rechazo()?.codigo).toBe('REPETIDA_ANULADA');
    expect(texto()).toContain('esa autorización está ANULADA');
    expect(texto()).not.toContain('Imprimir libranza');

    // Volver a pulsar Autorizar es, a conciencia, una autorización nueva: clave nueva.
    envio = pantalla.autorizar();
    await microtareas();
    const nuevo = http.expectOne(URL_AUTORIZAR);
    expect(nuevo.request.body.clave_idempotencia).not.toBe(clave);
    nuevo.flush(autorizacionCreada({ codigo_autorizacion: 'MER-261111-0008' }));
    await envio;
    peticionPanel().flush(panelDeEjemplo());
  });

  it('con 409 CLAVE_IDEMPOTENCIA_REUTILIZADA dice que ya hay una operación con esa clave, bloquea y manda a revisar', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();
    let envio = pantalla.autorizar();
    await microtareas();
    const primero = http.expectOne(URL_AUTORIZAR);
    const clave = primero.request.body.clave_idempotencia;
    primero.flush({ ok: false, codigo: 'CLAVE_IDEMPOTENCIA_REUTILIZADA', error: 'Esa clave ya se usó con otros datos.' },
      { status: 409, statusText: 'Conflict' });
    await envio;
    peticionPanel().flush(panelDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('Ya hay una operación registrada con esa clave');
    expect(texto()).toContain('Revisa el historial de la persona antes de seguir');
    expect(texto()).not.toContain('No se autorizó');
    expect(pantalla.puedeAutorizar()).toBeFalse();
    expect(pantalla.enVuelo()).toBeTrue();
    // Revisó el historial y no aparece: lo que sigue es una autorización nueva, con clave nueva.
    pantalla.revisarTrasIncierto();
    peticionPanel().flush(panelDeEjemplo());
    pantalla.confirmarQueNoQuedo();
    expect(pantalla.intentoPendiente()).toBeNull();
    envio = pantalla.autorizar();
    await microtareas();
    const otro = http.expectOne(URL_AUTORIZAR);
    expect(otro.request.body.clave_idempotencia).not.toBe(clave);
    otro.flush(autorizacionCreada());
    await envio;
    peticionPanel().flush(panelDeEjemplo());
  });

  it('con el envío en vuelo los campos quedan apagados, y un rechazo que llega se pinta sobre la persona del envío', async () => {
    atender();
    escribirValor('150000');
    responderRecalculo();
    const envio = pantalla.autorizar();
    await microtareas();
    fixture.detectChanges();
    const peticion = http.expectOne(URL_AUTORIZAR);
    const raiz = fixture.nativeElement as HTMLElement;
    expect((raiz.querySelector('fieldset.autz-campos') as HTMLFieldSetElement).disabled).toBeTrue();
    pantalla.alElegirPersona({ numero_documento: '2000000002', nombre: 'OTRA', estado: 'HABILITADO' } as ResultadoBusqueda);

    peticion.flush({ ok: false, codigo: 'RECHAZADA_POR_REGLAS', error: 'No cumple.', reglas_incumplidas: [] }, { status: 409, statusText: 'Conflict' });
    await envio;
    peticionPanel().flush(panelDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.documento()).toBe('1099999001');           // el rechazo es de la persona con la que salió
    expect(pantalla.rechazo()?.codigo).toBe('RECHAZADA_POR_REGLAS');
    expect((raiz.querySelector('fieldset.autz-campos') as HTMLFieldSetElement).disabled).toBeFalse();
  });

  describe('Ajuste 4 (ROJO de las 13:11)', () => {
    const campoValor = () => (fixture.nativeElement as HTMLElement).querySelector('#bm-valor') as HTMLInputElement;

    it('un atajo de monto pone SU valor aunque el foco dispare en el acto (era el motivo del ROJO)', async () => {
      atender();
      escribirValor('80000');
      responderRecalculo();
      pantalla.ponerValor(150000);
      // En el navegador `focus()` dispara `focus` antes de repintar; aquí se dispara a mano.
      campoValor().dispatchEvent(new Event('focus'));
      expect(pantalla.valor()).toBe(150000);
      expect(campoValor().value).toBe('150000');
      campoValor().dispatchEvent(new Event('blur'));
      expect(campoValor().value).toBe('150.000');
      responderRecalculo();
      const envio = pantalla.autorizar();
      await microtareas();
      const req = http.expectOne(URL_AUTORIZAR);
      expect(req.request.body.monto).toBe(150000);
      req.flush(autorizacionCreada());
      await envio;
      peticionPanel().flush(panelDeEjemplo());
    });

    it('lo que no se entiende como monto se marca y no se envía: signo, letras, formato gringo, miles mal formados', () => {
      atender();
      for (const [malo, texto_] of [['-5000', 'sin signo'], ['1e5', 'solo números'], ['1,500.00', 'puntos para los miles'], ['4800.000', 'puntos para los miles']]) {
        escribirValor(malo);
        expect(pantalla.valor()).withContext(malo).toBeNull();
        expect(pantalla.errorValor()).withContext(malo).toContain(texto_);
        expect(pantalla.puedeAutorizar()).withContext(malo).toBeFalse();
      }
      jasmine.clock().tick(400);
      http.match(r => r.url === URL_PANEL).forEach(r => r.flush(panelDeEjemplo()));
    });

    it('cuotas en campo libre (sin máximo del servidor): «2.5» o «1e1» no se envían; se pide un entero', () => {
      atender({ condiciones: { cuotas_maximas: null } });
      const campo = (fixture.nativeElement as HTMLElement).querySelector('#bm-cuotas') as HTMLInputElement;
      for (const malo of ['2.5', '1e1', '']) {
        campo.value = malo;
        campo.dispatchEvent(new Event('input'));
        expect(pantalla.cuotas()).withContext(malo).toBeNull();
      }
      campo.value = '2.5';
      campo.dispatchEvent(new Event('input'));
      expect(pantalla.errorCuotas()).toContain('número entero');
      campo.value = '3';
      campo.dispatchEvent(new Event('input'));
      expect(pantalla.cuotas()).toBe(3);
      jasmine.clock().tick(400);
      http.match(r => r.url === URL_PANEL).forEach(r => r.flush(panelDeEjemplo({ condiciones: { cuotas_maximas: null } })));
    });

    it('el reintento tras un incierto manda lo ORIGINAL: no vuelve a preguntar la oficina ni lee el formulario', async () => {
      sede.trabajaDesdeTransversal = () => true;
      sede.oficinaParaRegistrar.and.returnValues(Promise.resolve('SOACHA'), Promise.resolve('FONTIBON'));
      atender();
      escribirValor('150000');
      responderRecalculo();
      let envio = pantalla.autorizar();
      await microtareas();
      const primero = http.expectOne(URL_AUTORIZAR);
      expect(primero.request.body.sede).toBe('SOACHA');
      primero.flush('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' });
      await envio;
      peticionPanel().flush(panelDeEjemplo());
      pantalla.revisarTrasIncierto();
      peticionPanel().flush(panelDeEjemplo());
      pantalla.confirmarQueNoQuedo();
      fixture.detectChanges();
      expect(texto()).toContain('Listo para reintentar el mismo envío');
      expect(boton().textContent).toContain('Reintentar el mismo envío');

      envio = pantalla.autorizar();
      await microtareas();
      const reintento = http.expectOne(URL_AUTORIZAR);
      expect(sede.oficinaParaRegistrar).toHaveBeenCalledTimes(1);      // no se volvió a preguntar
      expect(reintento.request.body).toEqual(primero.request.body);     // mismo cuerpo, misma clave
      reintento.flush(autorizacionCreada());
      await envio;
      peticionPanel().flush(panelDeEjemplo());
      expect(pantalla.creada()?.codigo_autorizacion).toBe('MER-261111-0007');
      expect(pantalla.intentoPendiente()).toBeNull();
    });

    it('F5 tras un incierto: se retoma la duda con su clave y el mismo envío (nada de clave nueva)', async () => {
      const solicitud = {
        numero_documento: '1099999001', tipo_operacion: 'MERCADO', monto: 150000, cuotas: 3, observacion: 'Bicicleta',
        sede: 'SOACHA', clave_idempotencia: '11111111-2222-4333-8444-555555555555',
      };
      fixture.destroy();
      sessionStorage.setItem('tuapo.autz.intento.mercado', JSON.stringify({
        clave: solicitud.clave_idempotencia, enviado: { solicitud, porClave: false }, en: '2026-11-12T16:00:00Z',
      }));
      fixture = TestBed.createComponent(BonoMercado);
      pantalla = fixture.componentInstance;
      fixture.detectChanges();
      peticionPanel().flush(panelDeEjemplo());
      fixture.detectChanges();

      expect(pantalla.documento()).toBe('1099999001');
      expect(pantalla.valor()).toBe(150000);
      expect(pantalla.cuotas()).toBe(3);
      expect(pantalla.incierto()).not.toBeNull();
      expect(texto()).toContain('La página se recargó con una autorización sin confirmar');
      expect(pantalla.puedeAutorizar()).toBeFalse();
      expect(pantalla.enVuelo()).toBeTrue();

      pantalla.revisarTrasIncierto();
      peticionPanel().flush(panelDeEjemplo());
      pantalla.confirmarQueNoQuedo();
      const envio = pantalla.autorizar();
      await microtareas();
      const req = http.expectOne(URL_AUTORIZAR);
      expect(req.request.body).toEqual(solicitud);
      req.flush(autorizacionCreada({ cuotas: 3, observacion: 'Bicicleta' }));
      await envio;
      peticionPanel().flush(panelDeEjemplo());
      expect(sessionStorage.getItem('tuapo.autz.intento.mercado')).toBeNull();   // resuelto: ya no queda nada guardado
    });

    it('al quedar en duda, el envío se guarda en la sesión del navegador; al resolverse, se borra', async () => {
      atender();
      escribirValor('150000');
      responderRecalculo();
      const envio = pantalla.autorizar();
      await microtareas();
      const req = http.expectOne(URL_AUTORIZAR);
      req.error(new ProgressEvent('error'), { status: 0 });
      await envio;
      peticionPanel().flush(panelDeEjemplo());
      const guardado = JSON.parse(sessionStorage.getItem('tuapo.autz.intento.mercado') ?? 'null');
      expect(guardado?.clave).toBe(req.request.body.clave_idempotencia);
      expect(guardado?.enviado?.solicitud?.monto).toBe(150000);
      pantalla.revisarTrasIncierto();
      peticionPanel().flush(panelDeEjemplo());
      pantalla.darPorHecha();                                            // la cajera la vio en el historial
      peticionPanel().flush(panelDeEjemplo());
      expect(sessionStorage.getItem('tuapo.autz.intento.mercado')).toBeNull();
      expect(pantalla.bloqueada()).toBeFalse();
      expect(pantalla.documento()).toBe('1099999001');                  // sigue con la persona (puede reimprimir)
    });

    it('«repetida» con estado EJECUTADA o VENCIDA no se pinta como autorizada', async () => {
      for (const [estado, texto_] of [['EJECUTADA', 'ya fue EJECUTADO'], ['VENCIDA', 'está VENCIDA']]) {
        atender();
        escribirValor('150000');
        responderRecalculo();
        const envio = pantalla.autorizar();
        await microtareas();
        http.expectOne(URL_AUTORIZAR).flush(autorizacionCreada({ repetida: true, estado }));
        await envio;
        peticionPanel().flush(panelDeEjemplo());
        fixture.detectChanges();
        expect(pantalla.creada()).withContext(estado).toBeNull();
        expect(pantalla.rechazo()?.codigo).withContext(estado).toBe(`REPETIDA_${estado}`);
        expect(texto()).withContext(estado).toContain(texto_);
        expect(texto()).withContext(estado).not.toContain('Imprimir libranza');
        pantalla.siguiente();
      }
    });

    it('un 2xx que no cuadra con lo enviado (otro monto, id nulo) es un resultado incierto, no un éxito', async () => {
      for (const respuesta of [autorizacionCreada({ monto: 999 }), autorizacionCreada({ id: null as unknown as number })]) {
        atender();
        escribirValor('150000');
        responderRecalculo();
        const envio = pantalla.autorizar();
        await microtareas();
        http.expectOne(URL_AUTORIZAR).flush(respuesta);
        await envio;
        peticionPanel().flush(panelDeEjemplo());
        expect(pantalla.creada()).toBeNull();
        expect(pantalla.incierto()).not.toBeNull();
        pantalla.revisarTrasIncierto();
        peticionPanel().flush(panelDeEjemplo());
        pantalla.darPorHecha();
        peticionPanel().flush(panelDeEjemplo());
        pantalla.siguiente();
      }
    });

    it('con el formulario bloqueado, teclear no cambia lo que se va a enviar', async () => {
      atender();
      escribirValor('150000');
      responderRecalculo();
      const envio = pantalla.autorizar();
      await microtareas();
      http.expectOne(URL_AUTORIZAR).error(new ProgressEvent('error'), { status: 0 });
      await envio;
      peticionPanel().flush(panelDeEjemplo());
      escribirValor('990000');
      expect(pantalla.valor()).toBe(150000);
      // Al bloquearse, el campo pierde el foco y queda con puntos de miles: sigue diciendo lo enviado.
      expect(campoValor().value.replace(/\./g, '')).toBe('150000');
    });
  });

  // ── R4-T5 (reunión 27-nov): carrito de productos especiales con las reglas de R4-T4 ───────────────────────────
  describe('R4-T5 · carrito de productos especiales', () => {
    const URL_ESPECIALES = `${BASE}/productos-especiales`;
    /** Condiciones con las claves nuevas de R4-T4 (contrato §3). */
    const PARAMETROS_R4 = {
      cuotas_maximas: 12, tope: 1500000, dias_minimos: 61, multiplo_cupo: 10000, deuda_cero: true,
      tope_general: 800000, comparar_con: 'PERSONA', meses_minimos: 3, observacion_supera: true, solo_uno_supera: true,
      carrito: true, dentro_cuotas_sin_observacion: 2, dentro_cuotas_maximas: 6,
    };
    const producto = (id: number, nombre: string, categoria: string, valor: number) => ({
      id, nombre, categoria, valor_referencia: valor, descripcion: null, activo: true, tiene_imagen: false, imagen_version: 0,
    });
    const KIT = producto(12, 'Kit spa belleza 20 piezas', 'Belleza', 78900);       // → 80.000, dentro del tope (800.000)
    const BROCHAS = producto(15, 'Set de 5 brochas', 'Belleza', 12000);            // → 20.000, dentro del tope
    const BICI = producto(79, 'Bicicleta rin 26, 21 cambios', 'Bicicletas', 899990); // → 900.000, SUPERA el tope

    const linea = (p: ReturnType<typeof producto>, cantidad: number, redondeado: number, supera = false) => ({
      id: p.id, nombre: p.nombre, categoria: p.categoria, tiene_imagen: false, imagen_version: 0, precio: p.valor_referencia,
      precio_redondeado: redondeado, cantidad, valor: redondeado * cantidad, supera_tope: supera,
    });
    const carritoDentro = (lineas: ReturnType<typeof linea>[], errores: string[] = []) => ({
      lineas, total: lineas.reduce((t, l) => t + l.valor, 0), supera_tope: false, tope_referencia: 800000,
      comparar_con: 'PERSONA', cuotas_maximas: 6, cuotas_sin_observacion: 2, observacion_obligatoria: false,
      cupo_del_producto: null, errores,
    });
    const carritoBici = () => ({
      lineas: [linea(BICI, 1, 900000, true)], total: 900000, supera_tope: true, tope_referencia: 800000,
      comparar_con: 'PERSONA', cuotas_maximas: 12, cuotas_sin_observacion: 0, observacion_obligatoria: true,
      cupo_del_producto: 900000, errores: [],
    });

    /** La consulta del panel que sigue abierta (las canceladas por un clic más rápido se descartan). */
    const ultimoPanel = (): TestRequest => {
      const abiertas = http.match(r => r.url === URL_PANEL).filter(r => !r.cancelled);
      expect(abiertas.length).withContext('consultas del panel abiertas').toBe(1);
      return abiertas[0];
    };

    const abrirEspeciales = async (parametros: object = PARAMETROS_R4) => {
      const modo = pantalla.elegirModo(true);
      http.expectOne(r => r.url === URL_ESPECIALES).flush({ disponible: true, parametros, productos: [KIT, BROCHAS, BICI] });
      await modo;
      fixture.detectChanges();
    };

    it('dos productos pequeños: total fijo, 2 cuotas sin observación, 3 cuotas la exigen; se autoriza con todos', async () => {
      atender({ condiciones: { cuotas_minimas: 2 } });
      await abrirEspeciales();
      expect(pantalla.errorEspecial()).toContain('Agrega al menos un producto');

      pantalla.agregarProducto(KIT);
      const conKit = ultimoPanel();
      expect(conKit.request.params.get('productos')).toBe('12:1');
      expect(conKit.request.params.get('producto_especial_id')).toBe('12');   // una línea: también lo entiende un servidor viejo
      expect(conKit.request.params.get('monto')).toBe('80000');
      conKit.flush(panelDeEjemplo({ condiciones: { cuotas_minimas: 2 }, carrito: carritoDentro([linea(KIT, 1, 80000)]) }));

      pantalla.agregarProducto(BROCHAS);
      pantalla.cambiarCantidad(15, 1);
      expect(pantalla.valor()).toBe(120000);                                     // 80.000 + 2 × 20.000, antes de que responda
      const conDos = ultimoPanel();
      expect(conDos.request.params.get('productos')).toBe('12:1,15:2');
      expect(conDos.request.params.has('producto_especial_id')).toBeFalse();
      expect(conDos.request.params.get('monto')).toBe('120000');
      conDos.flush(panelDeEjemplo({
        condiciones: { cuotas_minimas: 2 }, carrito: carritoDentro([linea(KIT, 1, 80000), linea(BROCHAS, 2, 20000)]),
      }));
      fixture.detectChanges();

      expect(pantalla.valorFijo()).toBe(120000);
      expect(pantalla.cuotas()).toBe(2);
      expect(pantalla.opcionesCuotas()).toEqual([2, 3, 4, 5, 6]);
      expect(pantalla.observacionObligatoria()).toBeFalse();                    // R4-T4: sin observación los pequeños con 2 cuotas
      expect(pantalla.puedeAutorizar()).toBeTrue();
      const t = texto();
      expect(t).toContain('Total del bono');
      expect(t).toContain('$ 120.000');
      expect(t).toContain('Se lleva');
      expect(t).toContain('Kit spa belleza 20 piezas ×1');
      expect(t).toContain('Set de 5 brochas ×2');

      // El valor es el total: el campo no se edita.
      const campo = (fixture.nativeElement as HTMLElement).querySelector('#bm-valor') as HTMLInputElement;
      expect(campo.readOnly).toBeTrue();
      escribirValor('500000');
      expect(pantalla.valor()).toBe(120000);

      pantalla.elegirCuotas(3);
      fixture.detectChanges();
      expect(pantalla.observacionObligatoria()).toBeTrue();
      expect(pantalla.puedeAutorizar()).toBeFalse();
      jasmine.clock().tick(400);
      ultimoPanel().flush(panelDeEjemplo({
        condiciones: { cuotas_minimas: 2 }, carrito: carritoDentro([linea(KIT, 1, 80000), linea(BROCHAS, 2, 20000)]),
      }));
      expect(pantalla.notaDelBoton()).toContain('Con más de 2 cuotas');          // el botón dice por qué
      pantalla.alEscribirObservacion('Autorizó Natalia');
      expect(pantalla.puedeAutorizar()).toBeTrue();

      const envio = pantalla.autorizar();
      await microtareas();
      const req = http.expectOne(URL_AUTORIZAR);
      expect(req.request.body.monto).toBe(120000);
      expect(req.request.body.cuotas).toBe(3);
      expect(req.request.body.productos_especiales).toEqual([{ id: 12, cantidad: 1 }, { id: 15, cantidad: 2 }]);
      expect(req.request.body.producto_especial_id).toBe(12);                   // compatibilidad: el primero
      req.flush(autorizacionCreada({
        monto: 120000, cuotas: 3, observacion: 'Autorizó Natalia',
        productos: [linea(KIT, 1, 80000), linea(BROCHAS, 2, 20000)],
      }));
      await envio;
      // Tras autorizar el panel se pide sin productos (el cupo ya cuenta este bono).
      const refresco = ultimoPanel();
      expect(refresco.request.params.has('productos')).toBeFalse();
      expect(refresco.request.params.has('producto_especial_id')).toBeFalse();
      refresco.flush(panelDeEjemplo());
      fixture.detectChanges();
      expect(texto()).toContain('Productos especiales');
      expect(texto()).toContain('Set de 5 brochas ×2');
    });

    it('uno que supera el tope: queda solo, hasta 12 cuotas, observación obligatoria y no deja agregar nada más', async () => {
      atender({ condiciones: { cuotas_minimas: 2 } });
      await abrirEspeciales();
      pantalla.agregarProducto(KIT);
      ultimoPanel().flush(panelDeEjemplo({ condiciones: { cuotas_minimas: 2 }, carrito: carritoDentro([linea(KIT, 1, 80000)]) }));

      // La bicicleta (900.000) pasa el tope de la persona (800.000): el carrito queda solo con ella.
      pantalla.agregarProducto(BICI);
      expect(pantalla.lineas().map(l => l.producto.id)).toEqual([79]);
      expect(pantalla.avisoCarrito()).toContain('supera el tope');
      const conBici = ultimoPanel();
      expect(conBici.request.params.get('productos')).toBe('79:1');
      expect(conBici.request.params.get('producto_especial_id')).toBe('79');
      expect(conBici.request.params.get('monto')).toBe('900000');
      conBici.flush(panelDeEjemplo({
        cupo: { cupo_disponible: 900000, cupo_del_producto: 900000 },
        condiciones: { cuotas_maximas: 12, cuotas_sin_observacion: 0, cuotas_minimas: 2 },
        carrito: carritoBici(),
      }));
      fixture.detectChanges();
      expect(pantalla.valor()).toBe(900000);
      expect(pantalla.opcionesCuotas()).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
      expect(pantalla.observacionObligatoria()).toBeTrue();                     // aun con 2 cuotas
      expect(pantalla.errorObservacion()).toContain('supera el tope');
      expect(pantalla.puedeAutorizar()).toBeFalse();
      expect(texto()).toContain('Supera el tope · va solo');

      // No deja agregar otro ni subir la cantidad, y lo explica.
      pantalla.agregarProducto(BROCHAS);
      expect(pantalla.lineas().length).toBe(1);
      expect(pantalla.avisoCarrito()).toContain('no se le puede agregar nada más');
      pantalla.cambiarCantidad(79, 1);
      expect(pantalla.lineas()[0].cantidad).toBe(1);
      http.expectNone(r => r.url === URL_PANEL);

      pantalla.elegirCuotas(12);
      jasmine.clock().tick(400);
      ultimoPanel().flush(panelDeEjemplo({
        cupo: { cupo_disponible: 900000, cupo_del_producto: 900000 },
        condiciones: { cuotas_maximas: 12, cuotas_sin_observacion: 0, cuotas_minimas: 2 }, carrito: carritoBici(),
      }));
      pantalla.alEscribirObservacion('Autorizó gerencia, ref 4521');
      expect(pantalla.puedeAutorizar()).toBeTrue();

      // Si se quita y se arma un carrito pequeño, las cuotas bajan al máximo de los pequeños (6).
      pantalla.quitarProducto(79);
      ultimoPanel().flush(panelDeEjemplo({ condiciones: { cuotas_minimas: 2 } }));
      pantalla.agregarProducto(KIT);
      expect(pantalla.cuotas()).toBe(6);
      ultimoPanel().flush(panelDeEjemplo({ condiciones: { cuotas_minimas: 2 }, carrito: carritoDentro([linea(KIT, 1, 80000)]) }));
    });

    it('los errores del servidor en el carrito apagan Autorizar y se dicen junto al botón', async () => {
      atender({ condiciones: { cuotas_minimas: 2 } });
      await abrirEspeciales();
      pantalla.agregarProducto(KIT);
      ultimoPanel().flush(panelDeEjemplo({
        condiciones: { cuotas_minimas: 2 },
        carrito: carritoDentro([linea(KIT, 1, 80000)], ['El total del carrito pasa el cupo de la persona.']),
      }));
      fixture.detectChanges();
      expect(pantalla.puedeAutorizar()).toBeFalse();
      expect(pantalla.notaDelBoton()).toBe('El total del carrito pasa el cupo de la persona.');
      expect(texto()).toContain('El total del carrito pasa el cupo de la persona.');
    });

    it('servidor anterior (sin las claves de R4-T4): un solo producto, observación siempre y valor editable, como en la ronda 3', async () => {
      atender({ condiciones: { cuotas_minimas: 2 } });
      await abrirEspeciales({ cuotas_maximas: 12, tope: 1500000, dias_minimos: 61, multiplo_cupo: 10000 });
      expect(pantalla.reglasNuevas()).toBeFalse();
      expect(pantalla.errorEspecial()).toContain('Elige el producto especial');

      pantalla.agregarProducto(KIT);
      ultimoPanel().flush(panelDeEjemplo({ condiciones: { cuotas_minimas: 2 } }));
      pantalla.agregarProducto(BROCHAS);                                         // lo cambia, no lo suma
      expect(pantalla.lineas().map(l => l.producto.id)).toEqual([15]);
      const req = ultimoPanel();
      expect(req.request.params.get('producto_especial_id')).toBe('15');
      req.flush(panelDeEjemplo({ condiciones: { cuotas_maximas: 12, cuotas_sin_observacion: 0, cuotas_minimas: 2 } }));
      fixture.detectChanges();

      expect(pantalla.valorFijo()).toBeNull();
      expect(pantalla.valor()).toBe(20000);
      expect(((fixture.nativeElement as HTMLElement).querySelector('#bm-valor') as HTMLInputElement).readOnly).toBeFalse();
      expect(pantalla.observacionObligatoria()).toBeTrue();                     // con 2 cuotas también (regla de la ronda 3)
      expect(pantalla.errorObservacion()).toContain('Para un producto especial');
      expect(texto()).not.toContain('Total del bono');

      pantalla.alEscribirObservacion('Autorizó gerencia');
      const envio = pantalla.autorizar();
      await microtareas();
      const post = http.expectOne(URL_AUTORIZAR);
      expect(post.request.body.producto_especial_id).toBe(15);
      expect(post.request.body.monto).toBe(20000);
      post.flush(autorizacionCreada({ monto: 20000, observacion: 'Autorizó gerencia' }));
      await envio;
      ultimoPanel().flush(panelDeEjemplo());
      fixture.detectChanges();
      // Sin `productos` en la respuesta, el resultado muestra el del carrito.
      expect(texto()).toContain('Set de 5 brochas');
    });

    it('con varios productos y un panel que responde sin `carrito`, no deja autorizar (ese servidor aún no los suma)', async () => {
      atender({ condiciones: { cuotas_minimas: 2 } });
      await abrirEspeciales();
      pantalla.agregarProducto(KIT);
      ultimoPanel().flush(panelDeEjemplo({ condiciones: { cuotas_minimas: 2 } }));
      pantalla.agregarProducto(BROCHAS);
      ultimoPanel().flush(panelDeEjemplo({ condiciones: { cuotas_minimas: 2 } }));
      expect(pantalla.erroresCarrito()).toContain('El servidor todavía no acepta varios productos en un bono: deja uno solo.');
      expect(pantalla.puedeAutorizar()).toBeFalse();
    });
  });
});
