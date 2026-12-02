import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';

import { environment } from '@/environments/environment';
import {
  correoDeEjemplo, detalleDeEjemplo, detalleRecibido, envioDeEjemplo, envioRegistrado, itemsDeEjemplo, microtareas, oficinasDeEjemplo,
  paginaDeEnvios,
} from '../pruebas/datos-de-prueba';
import { routes } from '../comercializadora.routes';
import { Envio } from '../servicios/comercializadora-api';
import { DocumentosComercializadora } from '../servicios/documentos';
import { sinEnviosEnVuelo } from '../../tesoreria/autorizaciones/utiles/guardas';
import { hoyBogota, sumarDias } from '../utiles/formato';
import { EnviosComercializadora, combosFrecuentes } from './envios';
import { sinMiniTablero } from '../pruebas/mini-tablero-doble';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/comercializadora`;
const URL_ENVIOS = `${BASE}/envios`;

describe('EnviosComercializadora (registrar envíos, seguirlos, comprobante y correo)', () => {
  let fixture: ComponentFixture<EnviosComercializadora>;
  let pantalla: EnviosComercializadora;
  let http: HttpTestingController;
  /** Los PDF van sustituidos: ninguna prueba descarga ni imprime. */
  let documentos: jasmine.SpyObj<DocumentosComercializadora>;

  const elemento = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => elemento().textContent ?? '';
  const lista = (): TestRequest => http.expectOne(r => r.url === URL_ENVIOS && r.method === 'GET');
  const oficinas = (): TestRequest => http.expectOne(r => r.url === `${BASE}/oficinas`);

  /** Crea la pantalla y responde las dos cargas iniciales (oficinas y lista). */
  const crear = async (items = [envioDeEjemplo()]) => {
    fixture = TestBed.createComponent(EnviosComercializadora);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    oficinas().flush(oficinasDeEjemplo());
    const req = lista();
    req.flush(paginaDeEnvios(items));
    await microtareas();
    fixture.detectChanges();
    return req;
  };

  /** Abre el formulario y deja un envío válido escrito: 50 mercados a 230.000 para Soacha. */
  const llenar = async () => {
    await crear();
    pantalla.abrirFormulario();
    pantalla.elegirOficina('1');
    const uid = pantalla.renglones()[0].uid;
    pantalla.escribir(uid, 'nombre', ' Mercado ');
    pantalla.escribir(uid, 'cantidad', '50');
    pantalla.escribir(uid, 'valor', '230000');
    fixture.detectChanges();
  };

  beforeEach(async () => {
    sinMiniTablero(EnviosComercializadora);
    documentos = jasmine.createSpyObj<DocumentosComercializadora>('DocumentosComercializadora', ['comprobante', 'acta']);
    await TestBed.configureTestingModule({
      imports: [EnviosComercializadora],
      providers: [
        provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(),
        provideNoopAnimations(), provideRouter([]),
        { provide: DocumentosComercializadora, useValue: documentos },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  // ── Lista ──

  it('al abrir pide todos los envíos (sin estado), página 0, y pinta estado, aviso y totales', async () => {
    const req = await crear();
    expect(req.request.params.has('estado')).toBeFalse();
    expect(req.request.params.get('pagina')).toBe('0');
    expect(req.request.params.get('por_pagina')).toBe('50');
    const t = texto();
    expect(t).toContain('ENV-261112-0003');
    expect(t).toContain('Soacha');
    expect(t).toContain('En camino');
    expect(t).toContain('$ 11.980.000');
    expect(pantalla.cuentaDe()).toEqual({ todos: 18, camino: 3, recibidos: 14, novedad: 2, anulados: 1 });
  });

  it('pestañas, oficina, fechas, búsqueda y página van al servidor', async () => {
    await crear();
    pantalla.cambiarPestana('recibidos');
    const recibidos = lista();
    expect(recibidos.request.params.get('estado')).toBe('RECIBIDO,RECIBIDO_CON_NOVEDAD');
    recibidos.flush(paginaDeEnvios([]));

    pantalla.filtrarOficina('7');
    const deOficina = lista();
    expect(deOficina.request.params.get('oficina_id')).toBe('7');
    deOficina.flush(paginaDeEnvios([]));

    pantalla.desde.set('2026-11-01');
    pantalla.hasta.set('2026-11-12');
    pantalla.aplicarFechas();
    const fechas = lista();
    expect(fechas.request.params.get('desde')).toBe('2026-11-01');
    expect(fechas.request.params.get('hasta')).toBe('2026-11-12');
    fechas.flush(paginaDeEnvios([]));

    pantalla.buscar('  mercado ');
    const busqueda = lista();
    expect(busqueda.request.params.get('q')).toBe('mercado');
    expect(busqueda.request.params.get('pagina')).toBe('0');
    busqueda.flush(paginaDeEnvios([envioDeEjemplo()], 120));

    pantalla.paginar({ pagina: 2, porPagina: 25 });
    const pagina = lista();
    expect(pagina.request.params.get('pagina')).toBe('2');
    expect(pagina.request.params.get('por_pagina')).toBe('25');
    expect(pagina.request.params.get('estado')).toBe('RECIBIDO,RECIBIDO_CON_NOVEDAD');
    pagina.flush(paginaDeEnvios([]));
  });

  it('con las fechas al revés no consulta y lo explica', async () => {
    await crear();
    pantalla.desde.set('2026-11-20');
    pantalla.hasta.set('2026-11-01');
    pantalla.aplicarFechas();
    fixture.detectChanges();
    http.expectNone(r => r.url === URL_ENVIOS);
    expect(texto()).toContain('La fecha inicial no puede ser posterior a la final.');
  });

  it('descarta la respuesta vieja de la lista si ya se pidió otra', async () => {
    await crear();
    pantalla.buscar('ana');
    const vieja = lista();
    pantalla.cambiarPestana('anulados');
    expect(vieja.cancelled).toBeTrue();
    const nueva = lista();
    expect(nueva.request.params.get('estado')).toBe('ANULADO');
    nueva.flush(paginaDeEnvios([envioDeEjemplo({ estado: 'ANULADO' })]));
    expect(pantalla.filas()[0].estado).toBe('ANULADO');
  });

  it('403 al listar: explica que no tiene permiso; sin red: lo dice y deja reintentar', async () => {
    fixture = TestBed.createComponent(EnviosComercializadora);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    oficinas().flush(oficinasDeEjemplo());
    lista().error(new ProgressEvent('error'), { status: 0 });
    await microtareas();
    fixture.detectChanges();
    expect(texto()).toContain('No se pudo cargar la lista de envíos');
    expect(texto()).toContain('No hay conexión con el servidor');

    pantalla.cargar();
    lista().flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(pantalla.sinPermiso()).toBeTrue();
    expect(texto()).toContain('Tu usuario no puede ver los envíos');
    expect(elemento().querySelector('app-tabla-estandar')).toBeNull();
  });

  // ── Formulario ──

  it('el formulario ofrece solo oficinas activas y avisa si la elegida no tiene correo', async () => {
    await crear();
    pantalla.oficinas.update(l => [...l, { ...l[0], id: 99, nombre: 'Cerrada', destino: 'CERRADA', activa: false }]);
    pantalla.abrirFormulario();
    fixture.detectChanges();
    const opciones = Array.from(elemento().querySelectorAll('#env-oficina option')).map(o => o.textContent?.trim());
    expect(opciones).toEqual(['Elige la oficina…', 'Soacha', 'Suba', 'Zipaquirá']);

    pantalla.elegirOficina('1');
    fixture.detectChanges();
    expect(texto()).toContain('Se avisará a Karen Vargas (soacha.encargada@tuapo.co).');
    pantalla.elegirOficina('3');
    fixture.detectChanges();
    expect(texto()).toContain('Esta oficina no tiene correo de encargado');
  });

  it('suma unidades y valor mientras se escribe, con la regla única de montos (lo escrito no se reescribe)', async () => {
    await llenar();
    const uid = pantalla.renglones()[0].uid;
    expect(pantalla.renglones()[0].valor).toBe('230000');
    pantalla.agregarRenglon();
    const otro = pantalla.renglones()[1].uid;
    pantalla.escribir(otro, 'nombre', 'Kit aseo');
    pantalla.escribir(otro, 'cantidad', '10');
    pantalla.escribir(otro, 'valor', '$ 48.000');
    expect(pantalla.renglones()[1].valor).toBe('$ 48.000');
    expect(pantalla.totalUnidades()).toBe(60);
    expect(pantalla.totalValor()).toBe(11980000);
    fixture.detectChanges();
    expect(texto()).toContain('Registrar envío por $ 11.980.000');

    pantalla.quitarRenglon(uid);
    expect(pantalla.renglones().map(r => r.nombre)).toEqual(['Kit aseo']);
    expect(pantalla.totalValor()).toBe(480000);
  });

  // ── ROJO de pruebas (12-nov 12:45): valor unitario ×100 ──

  it('DEFECTO ×100: teclear «4.800,00» deja 4.800 (no 480.000), avisa de los centavos y al salir queda «4.800»', async () => {
    await llenar();
    const campo = elemento().querySelector<HTMLInputElement>('input[aria-label="Valor unitario del renglón 1"]')!;
    campo.dispatchEvent(new Event('focus'));
    campo.value = '4.800,00';
    campo.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    // Mientras se teclea el campo NO se reescribe (antes quedaba «480.000»).
    expect(campo.value).toBe('4.800,00');
    expect(pantalla.valorUnitario(pantalla.renglones()[0])).toBe(4800);
    expect(texto()).toContain('Sin centavos: se toma $ 4.800.');

    campo.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(campo.value).toBe('4.800');
    // El aviso sigue a la vista: los centavos no viajan.
    expect(texto()).toContain('Sin centavos: se toma $ 4.800.');
    expect(pantalla.totalValor()).toBe(50 * 4800);

    const registrando = pantalla.registrar();
    const req = http.expectOne(r => r.url === URL_ENVIOS && r.method === 'POST');
    expect(req.request.body.items[0].valor_unitario).toBe(4800);
    req.flush(envioRegistrado());
    await registrando;
    lista().flush(paginaDeEnvios());
  });

  it('DEFECTO ×100: pegados o tecleados, los montos se leen con la regla única (miles, coma y punto decimal)', async () => {
    await llenar();
    const uid = pantalla.renglones()[0].uid;
    const casos: [string, number, boolean][] = [
      ['1.250.000', 1250000, false], ['$ 1.250.000', 1250000, false], ['4800,00', 4800, true], ['100000.5', 100000, true],
      ['4800.00', 4800, true], ['150.000', 150000, false], ['48 000', 48000, false],
    ];
    for (const [escrito, esperado, centavos] of casos) {
      pantalla.escribir(uid, 'valor', escrito);
      const r = pantalla.renglones()[0];
      expect(r.valor).withContext(escrito).toBe(escrito);
      expect(pantalla.valorUnitario(r)).withContext(escrito).toBe(esperado);
      expect(r.centavos).withContext(escrito).toBe(centavos);
    }
    // Al entrar al campo quedan solo las cifras; al salir, puntos de miles.
    const campo = elemento().querySelector<HTMLInputElement>('input[aria-label="Valor unitario del renglón 1"]')!;
    pantalla.alSalir(uid, 'valor', Object.assign(campo, { value: '1250000' }));
    expect(campo.value).toBe('1.250.000');
    pantalla.alEntrar(uid, 'valor', campo);
    expect(campo.value).toBe('1250000');
    expect(pantalla.valorUnitario(pantalla.renglones()[0])).toBe(1250000);

    pantalla.escribir(uid, 'valor', '1.000.000.000');
    expect(pantalla.erroresDeRenglones()[0].valor).toBe('Máximo $ 999.999.999.');
  });

  it('las cantidades no pierden caracteres: «4,5», «1a0» o «-3» son un error que se dice y no se envían', async () => {
    await llenar();
    const uid = pantalla.renglones()[0].uid;
    pantalla.escribir(uid, 'cantidad', '4,5');
    expect(pantalla.renglones()[0].cantidad).toBe('4,5');
    expect(pantalla.erroresDeRenglones()[0].cantidad).toBe('Sin decimales: las unidades van enteras.');
    pantalla.escribir(uid, 'cantidad', '1a0');
    expect(pantalla.erroresDeRenglones()[0].cantidad).toBe('Solo números: sin letras ni signos.');
    pantalla.escribir(uid, 'cantidad', '-3');
    expect(pantalla.erroresDeRenglones()[0].cantidad).toBe('Solo números: sin letras ni signos.');
    await pantalla.registrar();
    http.expectNone(r => r.method === 'POST');

    pantalla.escribir(uid, 'cantidad', '1.500');
    expect(pantalla.erroresDeRenglones()[0].cantidad).toBeNull();
    expect(pantalla.totalUnidades()).toBe(1500);
  });

  it('no registra sin oficina, sin productos o con un renglón incompleto, y dice qué falta', async () => {
    await crear();
    pantalla.abrirFormulario();
    await pantalla.registrar();
    fixture.detectChanges();
    expect(texto()).toContain('Elige la oficina.');
    expect(pantalla.erroresDeRenglones()[0]).toEqual({ nombre: 'Escribe el producto.', cantidad: 'Mayor que cero.', valor: 'Mayor que cero.' });

    pantalla.elegirOficina('1');
    pantalla.quitarRenglon(pantalla.renglones()[0].uid);
    await pantalla.registrar();
    fixture.detectChanges();
    expect(texto()).toContain('Agrega al menos un producto.');

    http.expectNone(r => r.method === 'POST');
  });

  it('el catálogo busca al dejar de teclear y agrega el producto con su código y su último valor', async () => {
    jasmine.clock().install();
    try {
      await crear();
      pantalla.abrirFormulario();
      pantalla.buscarEnCatalogo('m');
      jasmine.clock().tick(400);
      http.expectNone(r => r.url === `${BASE}/productos`);

      pantalla.buscarEnCatalogo('me');
      pantalla.buscarEnCatalogo('merca');
      jasmine.clock().tick(299);
      http.expectNone(r => r.url === `${BASE}/productos`);
      jasmine.clock().tick(2);
      const req = http.expectOne(r => r.url === `${BASE}/productos`);
      expect(req.request.params.get('q')).toBe('merca');
      req.flush([{ sku: 'PRD-261101-0004', nombre: 'Mercado', unidad: 'und', ultimo_valor_unitario: 230000 }]);
    } finally {
      jasmine.clock().uninstall();
    }
    await microtareas();
    fixture.detectChanges();
    expect(texto()).toContain('PRD-261101-0004');

    pantalla.agregarDelCatalogo(pantalla.catalogo()[0]);
    // El renglón vacío del principio se reemplaza por el del catálogo.
    expect(pantalla.renglones().length).toBe(1);
    expect(pantalla.renglones()[0]).toEqual(jasmine.objectContaining({ sku: 'PRD-261101-0004', nombre: 'Mercado', valor: '230.000', cantidad: '' }));
  });

  it('registrar manda oficina, renglones y la clave del formulario; muestra el número, el aviso y el comprobante', async () => {
    await llenar();
    pantalla.observacion.set(' Va en el camión de las 2 ');

    const registrando = pantalla.registrar();
    const req = http.expectOne(r => r.url === URL_ENVIOS && r.method === 'POST');
    expect(req.request.body.oficina_id).toBe(1);
    expect(req.request.body.observacion).toBe('Va en el camión de las 2');
    expect(req.request.body.items).toEqual([{ sku: null, nombre: 'Mercado', cantidad: 50, valor_unitario: 230000 }]);
    expect(req.request.body.clave_idempotencia).toMatch(/^[0-9a-f-]{36}$/);
    expect(Object.keys(req.request.body)).not.toContain('enviado_por');
    req.flush(envioRegistrado(), { status: 201, statusText: 'Created' });
    await registrando;
    lista().flush(paginaDeEnvios());
    fixture.detectChanges();

    expect(pantalla.formularioAbierto()).toBeFalse();
    const t = texto();
    expect(t).toContain('Envío registrado');
    expect(t).toContain('ENV-261112-0003');
    expect(t).toContain('Se avisó por correo a soacha.encargada@tuapo.co');

    pantalla.comprobante(pantalla.registrado()!, 'imprimir');
    expect(documentos.comprobante).toHaveBeenCalledWith(jasmine.objectContaining({ numero: 'ENV-261112-0003' }), { salida: 'imprimir' });
  });

  it('si el aviso por correo no salió, el envío queda registrado, se dice por qué y se puede reenviar', async () => {
    await llenar();
    const registrando = pantalla.registrar();
    http.expectOne(r => r.url === URL_ENVIOS && r.method === 'POST').flush(envioRegistrado({
      correo: correoDeEjemplo({ enviado: false, estado: 'FALLIDO', error: 'El servicio de correos no respondio.', enviado_en: null }),
    }));
    await registrando;
    lista().flush(paginaDeEnvios());
    fixture.detectChanges();
    expect(texto()).toContain('El aviso por correo NO salió');
    expect(texto()).toContain('El servicio de correos no respondio.');
    expect(texto()).toContain('El envío sí quedó registrado');

    const reenviando = pantalla.reenviar(pantalla.registrado()!, 'ENVIO');
    const req = http.expectOne(`${URL_ENVIOS}/40/reenviar-correo`);
    expect(req.request.body).toEqual({ tipo: 'ENVIO' });
    req.flush({ ok: true, id: 40, numero: 'ENV-261112-0003', tipo: 'ENVIO', correo: correoDeEjemplo() });
    await reenviando;
    lista().flush(paginaDeEnvios());
    fixture.detectChanges();
    expect(pantalla.registrado()?.correo.enviado).toBeTrue();
    expect(texto()).toContain('Se avisó por correo a soacha.encargada@tuapo.co');
  });

  it('con los correos apagados en el servidor lo dice como simulación (no como fallo) y no ofrece reenviar', async () => {
    await llenar();
    const registrando = pantalla.registrar();
    http.expectOne(r => r.url === URL_ENVIOS && r.method === 'POST').flush(envioRegistrado({
      correo: correoDeEjemplo({ enviado: false, estado: 'DESHABILITADO', enviado_en: null, intentos: 1,
        error: 'El envío de correos de comercializadora está apagado en este servidor.' }),
    }));
    await registrando;
    lista().flush(paginaDeEnvios());
    fixture.detectChanges();

    const t = texto();
    expect(t).toContain('Correo en simulación');
    expect(t).toContain('iría a soacha.encargada@tuapo.co');
    expect(t).toContain('El envío sí quedó registrado');
    expect(t).not.toContain('El aviso por correo NO salió');
    expect(t).not.toContain('Reenviar el aviso');
  });

  // ── ROJO de pruebas: resultados inciertos y clave de idempotencia ──

  /** Registra el envío de `llenar()` y responde el POST con un error sin respuesta clara. */
  const registrarSinRespuesta = async (responder: (req: TestRequest) => void) => {
    await llenar();
    const registrando = pantalla.registrar();
    const req = http.expectOne(r => r.url === URL_ENVIOS && r.method === 'POST');
    responder(req);
    await registrando;
    fixture.detectChanges();
    return req;
  };

  /** Consulta los envíos recientes a la oficina y responde con estas filas. */
  const consultar = async (filas: Envio[] = []) => {
    const consultando = pantalla.consultarIncierto();
    const req = lista();
    req.flush(paginaDeEnvios(filas));
    await consultando;
    fixture.detectChanges();
    return req;
  };

  it('DEFECTO: 500, 502, 503 y 504 no dicen «No se registró»: dicen «No se sabe si quedó» y el reintento es la MISMA petición', async () => {
    const primera = await registrarSinRespuesta(req => req.flush('', { status: 500, statusText: 'Internal Server Error' }));
    const cuerpo = primera.request.body;
    for (const estado of [502, 503, 504, 500]) {
      expect(pantalla.incierto()).withContext(String(estado)).not.toBeNull();
      expect(pantalla.rechazo()).toBeNull();
      const t = texto();
      expect(t).toContain('No se sabe si quedó registrado el envío');
      expect(t).not.toContain('No se registró el envío');
      expect(t).toContain('no sabemos si quedó registrado');
      expect(pantalla.formularioAbierto()).toBeTrue();

      await consultar([]);
      expect(texto()).toContain('No hay envíos de ayer ni de hoy para Soacha');
      const reintento = pantalla.reintentarPendiente();
      const req = http.expectOne(r => r.url === URL_ENVIOS && r.method === 'POST');
      // EXACTAMENTE la petición original: mismos renglones, misma oficina, misma clave.
      expect(req.request.body).toEqual(cuerpo);
      req.flush('', { status: estado, statusText: 'Gateway' });
      await reintento;
      fixture.detectChanges();
    }
  });

  it('sin red: «No se sabe si quedó», el botón de siempre no reenvía y hay que consultar antes de reintentar', async () => {
    await registrarSinRespuesta(req => req.error(new ProgressEvent('error'), { status: 0 }));
    expect(texto()).toContain('No se sabe si quedó registrado el envío');
    await pantalla.registrar();
    http.expectNone(r => r.method === 'POST');
    // Sin consultar no se puede reintentar ni descartar.
    await pantalla.reintentarPendiente();
    pantalla.volverAlFormulario();
    http.expectNone(r => r.method === 'POST');
    expect(pantalla.incierto()).not.toBeNull();
    expect(pantalla.consultado()).toBeFalse();
  });

  it('DEFECTO: un 2xx sin cuerpo (o sin ok:true) NO cierra el formulario: es incierto y se conserva la clave', async () => {
    const primera = await registrarSinRespuesta(req => req.flush(null, { status: 201, statusText: 'Created' }));
    expect(pantalla.formularioAbierto()).toBeTrue();
    expect(pantalla.registrado()).toBeNull();
    expect(texto()).not.toContain('Envío registrado');
    expect(texto()).toContain('No se sabe si quedó registrado el envío');

    await consultar([]);
    const reintento = pantalla.reintentarPendiente();
    const req = http.expectOne(r => r.url === URL_ENVIOS && r.method === 'POST');
    expect(req.request.body.clave_idempotencia).toBe(primera.request.body.clave_idempotencia);
    req.flush({ id: 40, numero: 'ENV-261112-0003' });
    await reintento;
    fixture.detectChanges();
    // Sin `ok: true` tampoco cuenta como hecho.
    expect(pantalla.incierto()).not.toBeNull();
    expect(pantalla.registrado()).toBeNull();
  });

  it('DEFECTO: con el resultado incierto, «Cancelar» y «Nuevo envío» no olvidan la clave: repetir no duplica', async () => {
    const primera = await registrarSinRespuesta(req => req.flush('', { status: 504, statusText: 'Gateway Timeout' }));
    const clave = primera.request.body.clave_idempotencia;
    const boton = (txt: string) => Array.from(elemento().querySelectorAll<HTMLButtonElement>('button'))
      .find(b => (b.textContent ?? '').trim().startsWith(txt))!;
    expect(boton('Cancelar').disabled).toBeTrue();
    expect(boton('add Nuevo envío').disabled).toBeTrue();
    expect(elemento().querySelector<HTMLFieldSetElement>('fieldset.com-campos')!.disabled).toBeTrue();

    pantalla.cerrarFormulario();
    pantalla.abrirFormulario();
    pantalla.escribir(pantalla.renglones()[0].uid, 'cantidad', '99');
    expect(pantalla.formularioAbierto()).toBeTrue();
    expect(pantalla.renglones()[0].cantidad).toBe('50');
    expect(pantalla.oficinaId()).toBe(1);

    await consultar([]);
    const reintento = pantalla.reintentarPendiente();
    const req = http.expectOne(r => r.url === URL_ENVIOS && r.method === 'POST');
    expect(req.request.body.clave_idempotencia).toBe(clave);
    expect(req.request.body.items).toEqual([{ sku: null, nombre: 'Mercado', cantidad: 50, valor_unitario: 230000 }]);
    req.flush(envioRegistrado({ repetido: true }));
    await reintento;
    lista().flush(paginaDeEnvios());
    fixture.detectChanges();
    expect(texto()).toContain('Ese envío ya había quedado registrado');
    expect(pantalla.incierto()).toBeNull();
    expect(pantalla.pendiente()).toBeNull();
  });

  it('consultar pide (solo lectura) los envíos de ayer y hoy a la oficina; «Es este» no repite nada y abre el envío', async () => {
    await registrarSinRespuesta(req => req.error(new ProgressEvent('error'), { status: 0 }));
    const req = await consultar([envioDeEjemplo(), envioDeEjemplo({ id: 41, numero: 'ENV-261112-0004', total: 5000, total_unidades: 1 })]);
    const hoy = hoyBogota();
    expect(req.request.params.get('oficina_id')).toBe('1');
    expect(req.request.params.get('hasta')).toBe(hoy);
    expect(req.request.params.get('desde')).toBe(sumarDias(hoy, -1));
    expect(req.request.params.has('estado')).toBeFalse();
    // El de 50 mercados a 230.000 no es el de ejemplo (60 unidades): ninguno coincide del todo.
    expect(pantalla.coincide(pantalla.consulta()!.envios![0])).toBeFalse();
    expect(texto()).toContain('ENV-261112-0004');

    const esEste = pantalla.esEste(pantalla.consulta()!.envios![0]);
    lista().flush(paginaDeEnvios());
    http.expectOne(`${URL_ENVIOS}/40`).flush(detalleDeEjemplo());
    await esEste;
    fixture.detectChanges();
    http.expectNone(r => r.method === 'POST');
    expect(pantalla.incierto()).toBeNull();
    expect(pantalla.pendiente()).toBeNull();
    expect(pantalla.formularioAbierto()).toBeFalse();
    expect(texto()).toContain('El envío sí había quedado registrado: es el ENV-261112-0003');
  });

  it('marca «Coincide» el envío con la misma oficina, unidades y valor del intento', async () => {
    await registrarSinRespuesta(req => req.error(new ProgressEvent('error'), { status: 0 }));
    await consultar([envioDeEjemplo({ total_unidades: 50, total: 11500000 })]);
    expect(pantalla.coincide(pantalla.consulta()!.envios![0])).toBeTrue();
    expect(texto()).toContain('Coincide');
    // Anulado no cuenta.
    expect(pantalla.coincide(envioDeEjemplo({ total_unidades: 50, total: 11500000, estado: 'ANULADO' }))).toBeFalse();
  });

  it('tras consultar, «corregir el formulario» lo libera; registrar sin cambiar nada viaja con la MISMA clave, y con otro dato, otra', async () => {
    const primera = await registrarSinRespuesta(req => req.error(new ProgressEvent('error'), { status: 0 }));
    const clave = primera.request.body.clave_idempotencia;
    await consultar([]);
    pantalla.volverAlFormulario();
    fixture.detectChanges();
    expect(pantalla.bloqueado()).toBeFalse();

    const segunda = pantalla.registrar();
    const req2 = http.expectOne(r => r.url === URL_ENVIOS && r.method === 'POST');
    expect(req2.request.body.clave_idempotencia).toBe(clave);
    req2.flush({ ok: false, codigo: 'OFICINA_INACTIVA', error: 'La oficina «Soacha» está desactivada: no recibe envíos nuevos.' },
      { status: 409, statusText: 'Conflict' });
    await segunda;
    fixture.detectChanges();
    // Un rechazo claro sí dice que no se registró, y libera el formulario.
    expect(texto()).toContain('Esa oficina está desactivada');
    expect(pantalla.incierto()).toBeNull();
    expect(pantalla.bloqueado()).toBeFalse();

    pantalla.escribir(pantalla.renglones()[0].uid, 'cantidad', '51');
    const tercera = pantalla.registrar();
    const req3 = http.expectOne(r => r.url === URL_ENVIOS && r.method === 'POST');
    expect(req3.request.body.clave_idempotencia).not.toBe(clave);
    req3.flush(envioRegistrado());
    await tercera;
    lista().flush(paginaDeEnvios());
  });

  it('DEFECTO: la ruta no se abandona con el envío en vuelo ni con el resultado incierto (guarda sinEnviosEnVuelo)', async () => {
    // 23-nov-2026: la ruta «envios» abre ahora la pantalla nueva (comercializadora rehecha); esta pantalla queda sin
    // ruta, pero su guarda se sigue probando aquí por si se vuelve a enrutar.
    expect(routes.find(r => r.path === 'envios')).toBeDefined();
    const puedeSalir = () => sinEnviosEnVuelo(pantalla, null!, null!, null!);

    await llenar();
    expect(puedeSalir()).toBeTrue();
    const registrando = pantalla.registrar();
    expect(puedeSalir()).toBeFalse();
    http.expectOne(r => r.url === URL_ENVIOS && r.method === 'POST').flush('', { status: 502, statusText: 'Bad Gateway' });
    await registrando;
    expect(puedeSalir()).toBeFalse();

    await consultar([]);
    const reintento = pantalla.reintentarPendiente();
    http.expectOne(r => r.url === URL_ENVIOS && r.method === 'POST').flush(envioRegistrado());
    await reintento;
    lista().flush(paginaDeEnvios());
    expect(puedeSalir()).toBeTrue();
  });

  it('un doble clic en registrar manda un solo envío', async () => {
    await llenar();
    const a = pantalla.registrar();
    const b = pantalla.registrar();
    const peticiones = http.match(r => r.url === URL_ENVIOS && r.method === 'POST');
    expect(peticiones.length).toBe(1);
    peticiones[0].flush(envioRegistrado());
    await Promise.all([a, b]);
    lista().flush(paginaDeEnvios());
  });

  // ── Detalle ──

  it('«Ver» pide el detalle y muestra renglones, encargado y el estado del aviso', async () => {
    await crear();
    const viendo = pantalla.ver(pantalla.filas()[0]);
    http.expectOne(`${URL_ENVIOS}/40`).flush(detalleDeEjemplo());
    await viendo;
    fixture.detectChanges();
    const t = texto();
    expect(t).toContain('Karen Vargas');
    expect(t).toContain('PRD-261112-0001');
    expect(t).toContain('$ 11.500.000');
    expect(t).toContain('Correo enviado');
    expect(t).toContain('Anular envío');
    expect(t).not.toContain('Acta PDF');
  });

  it('un envío recibido muestra el acta, lo recibido por renglón y deja descargar los dos PDF', async () => {
    await crear();
    const viendo = pantalla.ver(pantalla.filas()[0]);
    http.expectOne(`${URL_ENVIOS}/40`).flush(detalleRecibido());
    await viendo;
    fixture.detectChanges();
    const t = texto();
    expect(t).toContain('ACT-261113-0001');
    expect(t).toContain('Recibido con novedad');
    expect(t).toContain('Una caja rota');
    expect(t).toContain('Llegó una caja rota');
    expect(t).toContain('Acta PDF');
    expect(t).not.toContain('Anular envío');

    pantalla.acta(pantalla.detalle()!, 'descargar');
    expect(documentos.acta).toHaveBeenCalledWith(jasmine.objectContaining({ numero: 'ACT-261113-0001' }), { salida: 'descargar' });
    pantalla.comprobante(pantalla.detalle()!, 'descargar');
    expect(documentos.comprobante).toHaveBeenCalledTimes(1);
  });

  it('anular exige el motivo y, hecho, muestra el envío anulado y refresca la lista', async () => {
    await crear();
    const viendo = pantalla.ver(pantalla.filas()[0]);
    http.expectOne(`${URL_ENVIOS}/40`).flush(detalleDeEjemplo());
    await viendo;
    pantalla.pedirMotivo();
    fixture.detectChanges();

    await pantalla.anular(pantalla.detalle()!);
    fixture.detectChanges();
    expect(texto()).toContain('Escribe por qué se anula');
    http.expectNone(r => r.url.endsWith('/anular'));

    pantalla.motivo.set(' Se digitó mal la oficina ');
    const anulando = pantalla.anular(pantalla.detalle()!);
    const req = http.expectOne(`${URL_ENVIOS}/40/anular`);
    expect(req.request.body).toEqual({ motivo: 'Se digitó mal la oficina' });
    req.flush(envioRegistrado({ estado: 'ANULADO', anulado_por: 'comercializadora@tuapo.co', anulado_en: '2026-11-12T16:00:00Z', motivo_anulacion: 'Se digitó mal la oficina' }));
    await anulando;
    lista().flush(paginaDeEnvios([envioDeEjemplo({ estado: 'ANULADO' })]));
    fixture.detectChanges();

    expect(pantalla.detalle()?.estado).toBe('ANULADO');
    expect(texto()).toContain('El envío ENV-261112-0003 quedó anulado.');
    expect(texto()).toContain('Se digitó mal la oficina');
    expect(texto()).not.toContain('Anular envío');
  });

  it('si al anular la oficina ya lo había recibido (409), lo explica y muestra el envío como quedó', async () => {
    await crear();
    const viendo = pantalla.ver(pantalla.filas()[0]);
    http.expectOne(`${URL_ENVIOS}/40`).flush(detalleDeEjemplo());
    await viendo;
    pantalla.pedirMotivo();
    pantalla.motivo.set('Se digitó mal la oficina');

    const anulando = pantalla.anular(pantalla.detalle()!);
    http.expectOne(`${URL_ENVIOS}/40/anular`).flush(
      { ok: false, codigo: 'YA_RECIBIDO', error: 'El envío ENV-261112-0003 ya fue recibido por la oficina (ACT-261113-0001): no se puede anular.' },
      { status: 409, statusText: 'Conflict' });
    await anulando;
    http.expectOne(`${URL_ENVIOS}/40`).flush(detalleRecibido());
    lista().flush(paginaDeEnvios([envioDeEjemplo({ estado: 'RECIBIDO_CON_NOVEDAD' })]));
    await microtareas();
    fixture.detectChanges();

    expect(texto()).toContain('La oficina ya recibió ese envío');
    expect(texto()).toContain('no se puede anular');
    expect(pantalla.detalle()?.estado).toBe('RECIBIDO_CON_NOVEDAD');
  });

  it('reenviar el acta desde el detalle; si el servidor dice que ya se intentó demasiado, lo explica', async () => {
    await crear();
    const viendo = pantalla.ver(pantalla.filas()[0]);
    http.expectOne(`${URL_ENVIOS}/40`).flush(detalleRecibido({
      acta_correo: correoDeEjemplo({ enviado: false, estado: 'FALLIDO', destinatario: 'comercializadora.cs96@gmail.com', error: 'sin cupo' }),
    }));
    await viendo;
    fixture.detectChanges();
    expect(texto()).toContain('Reenviar el acta');

    const reenviando = pantalla.reenviar(pantalla.detalle()!, 'ACTA');
    const req = http.expectOne(`${URL_ENVIOS}/40/reenviar-correo`);
    expect(req.request.body).toEqual({ tipo: 'ACTA' });
    req.flush({ ok: false, codigo: 'DEMASIADOS_REINTENTOS', error: 'Ese correo ya se intentó 5 veces. Revisa la dirección del destinatario antes de insistir.' },
      { status: 409, statusText: 'Conflict' });
    await reenviando;
    fixture.detectChanges();
    expect(texto()).toContain('Ese correo ya se intentó varias veces');
    expect(texto()).toContain('Revisa la dirección del destinatario');
  });

  it('si el detalle no abre (sin red) lo dice; cerrar el detalle descarta una respuesta que llegue tarde', async () => {
    await crear();
    const viendo = pantalla.ver(pantalla.filas()[0]);
    http.expectOne(`${URL_ENVIOS}/40`).error(new ProgressEvent('error'), { status: 0 });
    await viendo;
    fixture.detectChanges();
    expect(texto()).toContain('No se pudo abrir el envío');

    const otra = pantalla.ver(pantalla.filas()[0]);
    const tardia = http.expectOne(`${URL_ENVIOS}/40`);
    pantalla.cerrarDetalle();
    tardia.flush(detalleDeEjemplo());
    await otra;
    expect(pantalla.detalle()).toBeNull();
  });

  // ── Lote 2: botones de combos ─────────────────────────────────────────────────────────────────

  it('combos frecuentes: los productos más enviados de la lista como botones; un toque los agrega con su último valor y otro lleva a su renglón', async () => {
    await crear([
      envioDeEjemplo(),
      envioDeEjemplo({ id: 39, numero: 'ENV-261111-0001', items: [{ ...itemsDeEjemplo()[1], valor_unitario: 45000 }] }),
      envioDeEjemplo({ id: 38, numero: 'ENV-261110-0001', estado: 'ANULADO',
        items: [{ ...itemsDeEjemplo()[0], sku: 'ANULADO-1', nombre: 'Solo en un anulado' }] }),
    ]);
    pantalla.abrirFormulario();
    fixture.detectChanges();
    const botones = Array.from(elemento().querySelectorAll<HTMLButtonElement>('.com-combo'));
    expect(botones.map(b => b.querySelector('.com-combo__nombre')?.textContent?.trim())).toEqual(['Kit aseo', 'Mercado']);
    expect(texto()).not.toContain('Solo en un anulado');
    expect(botones[0].textContent).toContain('$ 48.000');              // el valor del envío más reciente

    botones[0].click();
    fixture.detectChanges();
    expect(pantalla.renglones().length).toBe(1);                        // reemplaza el renglón vacío inicial
    expect(pantalla.renglones()[0]).toEqual(jasmine.objectContaining({ sku: '741064', nombre: 'Kit aseo', valor: '48.000', cantidad: '' }));
    await microtareas();
    expect(document.activeElement?.id).toBe(`env-cantidad-${pantalla.renglones()[0].uid}`);

    pantalla.agregarCombo(pantalla.frecuentes()[0]);                    // ya está: no se duplica
    expect(pantalla.renglones().length).toBe(1);
    pantalla.agregarCombo(pantalla.frecuentes()[1]);
    expect(pantalla.renglones().map(r => r.sku)).toEqual(['741064', 'PRD-261112-0001']);
    fixture.detectChanges();
    expect(elemento().querySelectorAll('.com-combo.elegido').length).toBe(2);
  });

  it('combosFrecuentes: cuenta por código, sin anulados, máximo 8 y con el valor del envío más reciente', () => {
    const muchos = Array.from({ length: 12 }, (_, i) => envioDeEjemplo({
      id: 100 + i, items: [{ ...itemsDeEjemplo()[0], sku: `SKU-${i}`, nombre: `Producto ${i}`, valor_unitario: 1000 + i }],
    }));
    expect(combosFrecuentes(muchos).length).toBe(8);
    expect(combosFrecuentes([]).length).toBe(0);
    const c = combosFrecuentes([envioDeEjemplo(), envioDeEjemplo({ items: [{ ...itemsDeEjemplo()[0], valor_unitario: 1 }] })]);
    expect(c[0]).toEqual({ sku: 'PRD-261112-0001', nombre: 'Mercado', unidad: null, ultimo_valor_unitario: 230000 });
  });

  it('los filtros de fecha usan el campo común DD/MM/AAAA (no el nativo) y lo tecleado a la colombiana va al servidor como YYYY-MM-DD', async () => {
    await crear();
    expect(elemento().querySelector('input[type="date"]')).toBeNull();
    const desde = elemento().querySelector('app-tes-campo-fecha #env-desde') as HTMLInputElement;
    const hasta = elemento().querySelector('app-tes-campo-fecha #env-hasta') as HTMLInputElement;
    expect(desde).not.toBeNull();
    expect(hasta).not.toBeNull();
    desde.value = '5/11/26';
    desde.dispatchEvent(new Event('input'));
    desde.dispatchEvent(new Event('change'));
    hasta.value = '12/11/2026';
    hasta.dispatchEvent(new Event('input'));
    hasta.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(pantalla.desde()).toBe('2026-11-05');
    expect(pantalla.hasta()).toBe('2026-11-12');
  });
});
