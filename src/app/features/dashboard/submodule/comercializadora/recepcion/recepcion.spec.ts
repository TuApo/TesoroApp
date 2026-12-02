import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';

import { environment } from '@/environments/environment';
import { SedeScopeService } from '@/app/shared/services/sede-scope/sede-scope.service';
import {
  actaDeEjemplo, correoDeEjemplo, detalleDeEjemplo, detalleRecibido, envioDeEjemplo, itemsDeEjemplo, microtareas,
  oficinasDeEjemplo, paginaDeEnvios, recepcionRegistrada,
} from '../pruebas/datos-de-prueba';
import { routes } from '../comercializadora.routes';
import { EnvioDetalle } from '../servicios/comercializadora-api';
import { DocumentosComercializadora } from '../servicios/documentos';
import { sinEnviosEnVuelo } from '../../tesoreria/autorizaciones/utiles/guardas';
import { RecepcionMercancia } from './recepcion';
import { sinMiniTablero } from '../pruebas/mini-tablero-doble';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/comercializadora`;
const URL_ENVIOS = `${BASE}/envios`;

describe('RecepcionMercancia (la oficina registra lo que llegó)', () => {
  let fixture: ComponentFixture<RecepcionMercancia>;
  let pantalla: RecepcionMercancia;
  let http: HttpTestingController;
  /** La sesión de quien recibe: por defecto, alguien de Soacha y Zipaquirá. */
  let sedes: { sinLimite: () => boolean; nombres: () => string[] };
  /** Los PDF van sustituidos: ninguna prueba descarga ni imprime. */
  let documentos: jasmine.SpyObj<DocumentosComercializadora>;

  const elemento = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => elemento().textContent ?? '';
  const lista = (): TestRequest => http.expectOne(r => r.url === URL_ENVIOS && r.method === 'GET');

  const crear = (items = [envioDeEjemplo()]) => {
    fixture = TestBed.createComponent(RecepcionMercancia);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    const req = lista();
    req.flush(paginaDeEnvios(items));
    fixture.detectChanges();
    return req;
  };

  /** Abre el formulario del envío de ejemplo: los renglones salen del DETALLE (`GET /envios/40`). */
  const abrir = async (detalle: EnvioDetalle = detalleDeEjemplo()) => {
    crear();
    const abriendo = pantalla.abrir(pantalla.filas()[0]);
    http.expectOne(r => r.url === `${URL_ENVIOS}/40` && r.method === 'GET').flush(detalle);
    await abriendo;
    fixture.detectChanges();
  };

  beforeEach(async () => {
    sinMiniTablero(RecepcionMercancia);
    sedes = { sinLimite: () => false, nombres: () => ['SOACHA', 'ZIPAQUIRÁ'] };
    documentos = jasmine.createSpyObj<DocumentosComercializadora>('DocumentosComercializadora', ['comprobante', 'acta']);
    await TestBed.configureTestingModule({
      imports: [RecepcionMercancia],
      providers: [
        provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(),
        provideNoopAnimations(), provideRouter([]),
        { provide: SedeScopeService, useFactory: () => sedes },
        { provide: DocumentosComercializadora, useValue: documentos },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('al abrir pide los envíos ENVIADO dirigidos a las oficinas de mi sesión', () => {
    const req = crear();
    expect(req.request.params.get('estado')).toBe('ENVIADO');
    expect(req.request.params.getAll('sede')).toEqual(['SOACHA', 'ZIPAQUIRÁ']);
    expect(req.request.params.get('pagina')).toBe('0');
    expect(req.request.params.has('oficina_id')).toBeFalse();
    const t = texto();
    expect(t).toContain('ENV-261112-0003');
    expect(t).toContain('Mercado ×50 · Kit aseo ×10');
    expect(t).toContain('Recibir');
    expect(t).toContain('Envíos para SOACHA, ZIPAQUIRÁ');
  });

  it('quien no se recorta por sede ve todos los envíos y puede filtrar por oficina', () => {
    sedes = { sinLimite: () => true, nombres: () => ['ADMINISTRATIVOS'] };
    fixture = TestBed.createComponent(RecepcionMercancia);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(`${BASE}/oficinas`).flush(oficinasDeEjemplo());
    const req = lista();
    expect(req.request.params.has('sede')).toBeFalse();
    req.flush(paginaDeEnvios());

    pantalla.filtrarOficina('7');
    const filtrada = lista();
    expect(filtrada.request.params.get('oficina_id')).toBe('7');
    expect(filtrada.request.params.get('pagina')).toBe('0');
    filtrada.flush(paginaDeEnvios([]));
  });

  it('si la sesión no trae ninguna sede no consulta y explica por qué', () => {
    sedes = { sinLimite: () => false, nombres: () => [] };
    fixture = TestBed.createComponent(RecepcionMercancia);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    http.expectNone(() => true);
    expect(pantalla.sinSede).toBeTrue();
    expect(texto()).toContain('No se pudo saber cuál es tu oficina');
  });

  it('el formulario viene con todo recibido y bien; los faltantes los calcula solo', async () => {
    await abrir();
    expect(pantalla.renglones().map(r => r.recibida)).toEqual(['50', '10']);
    expect(pantalla.totales()).toEqual({ enviadas: 60, recibidas: 60, averias: 0, faltantes: 0, buenas: 60 });
    expect(pantalla.hayNovedad()).toBeFalse();

    pantalla.escribir(0, 'recibida', '48');
    pantalla.escribir(0, 'averias', '1');
    expect(pantalla.cuentas()[0]).toEqual(jasmine.objectContaining({ recibida: 48, averias: 1, faltantes: 2, buenas: 47, novedad: true }));
    expect(pantalla.totales()).toEqual({ enviadas: 60, recibidas: 58, averias: 1, faltantes: 2, buenas: 57 });
    fixture.detectChanges();
    expect(texto()).toContain('Esta recepción queda «con novedad»');
  });

  it('DEFECTO: las cantidades no pierden caracteres («4,5» no es 45): decimales, letras y signos se dicen y bloquean', async () => {
    await abrir();
    pantalla.escribir(0, 'recibida', '4,5');
    expect(pantalla.renglones()[0].recibida).toBe('4,5');
    expect(pantalla.cuentas()[0].errorRecibida).toBe('Sin decimales: las unidades van enteras.');
    pantalla.escribir(0, 'recibida', '-4a8');
    expect(pantalla.renglones()[0].recibida).toBe('-4a8');
    expect(pantalla.cuentas()[0].errorRecibida).toBe('Solo números: sin letras ni signos.');
    pantalla.escribir(0, 'averias', '1.5');
    expect(pantalla.cuentas()[0].errorAverias).toBe('Sin decimales: las unidades van enteras.');
    expect(pantalla.puedeRecibir()).toBeFalse();
    await pantalla.recibir();
    http.expectNone(r => r.method === 'POST');
    pantalla.escribir(0, 'averias', '0');

    pantalla.escribir(0, 'recibida', '51');
    expect(pantalla.cuentas()[0].errorRecibida).toContain('Se enviaron 50');
    expect(pantalla.puedeRecibir()).toBeFalse();

    pantalla.escribir(0, 'recibida', '40');
    pantalla.escribir(0, 'averias', '41');
    expect(pantalla.cuentas()[0].errorAverias).toContain('No pueden ser más que las recibidas');

    pantalla.escribir(0, 'averias', '0');
    pantalla.escribir(0, 'recibida', '');
    expect(pantalla.cuentas()[0].errorRecibida).toContain('Escribe cuántas llegaron');
    expect(pantalla.cantidadesValidas()).toBeFalse();
  });

  it('con averías o faltantes exige contar qué pasó (en el producto o en la observación general)', async () => {
    await abrir();
    pantalla.escribir(1, 'recibida', '0');
    expect(pantalla.errorObservacion()).toContain('cuenta qué pasó');
    await pantalla.recibir();
    http.expectNone(r => r.method === 'POST');
    fixture.detectChanges();
    expect(texto()).toContain('Hay averías o faltantes');

    pantalla.escribir(1, 'observacion', 'No venía en el camión');
    expect(pantalla.errorObservacion()).toBeNull();
    pantalla.escribir(1, 'observacion', '');
    pantalla.observacion.set('El kit de aseo no llegó');
    expect(pantalla.errorObservacion()).toBeNull();
    expect(pantalla.puedeRecibir()).toBeTrue();
  });

  it('confirmar manda lo recibido por renglón con la clave del formulario, y muestra el acta y su correo', async () => {
    await abrir();
    pantalla.escribir(0, 'recibida', '48');
    pantalla.escribir(0, 'averias', '1');
    pantalla.escribir(0, 'observacion', ' Una caja rota ');
    pantalla.observacion.set(' Llegó una caja rota ');

    const recibiendo = pantalla.recibir();
    const req = http.expectOne(r => r.url === `${URL_ENVIOS}/40/recepcion` && r.method === 'POST');
    expect(req.request.body.observacion).toBe('Llegó una caja rota');
    expect(req.request.body.items).toEqual([
      { item_id: 401, cantidad_recibida: 48, averias: 1, faltantes: 2, observacion: 'Una caja rota' },
      { item_id: 402, cantidad_recibida: 10, averias: 0, faltantes: 0, observacion: null },
    ]);
    expect(req.request.body.clave_idempotencia).toMatch(/^[0-9a-f-]{36}$/);
    expect(Object.keys(req.request.body)).not.toContain('recibido_por');
    req.flush(recepcionRegistrada());
    await recibiendo;
    lista().flush(paginaDeEnvios([]));
    fixture.detectChanges();

    expect(pantalla.elegido()).toBeNull();
    const t = texto();
    expect(t).toContain('Recepción registrada con novedad');
    expect(t).toContain('ACT-261113-0001');
    expect(t).toContain('57');
    expect(t).toContain('El acta se envió por correo a comercializadora.cs96@gmail.com');
    // La lista se volvió a pedir: el envío ya no está pendiente.
    expect(pantalla.filas().length).toBe(0);
  });

  // ── ROJO de pruebas: renglones del detalle, items vacíos, resultados inciertos ──

  it('DEFECTO: los renglones salen del DETALLE del envío, no de la fila de la lista', async () => {
    // La fila de la lista trae un solo producto (vieja o recortada); el detalle, los dos.
    crear([envioDeEjemplo({ items: [itemsDeEjemplo()[0]] })]);
    const abriendo = pantalla.abrir(pantalla.filas()[0]);
    expect(pantalla.abriendo()).toBe(40);
    const req = http.expectOne(r => r.url === `${URL_ENVIOS}/40` && r.method === 'GET');
    req.flush(detalleDeEjemplo());
    await abriendo;
    fixture.detectChanges();
    expect(pantalla.renglones().map(r => r.item.id)).toEqual([401, 402]);
    expect(pantalla.totales().enviadas).toBe(60);
    expect(texto()).toContain('Kit aseo');

    const recibiendo = pantalla.recibir();
    const post = http.expectOne(r => r.url === `${URL_ENVIOS}/40/recepcion`);
    expect(post.request.body.items.map((i: { item_id: number }) => i.item_id)).toEqual([401, 402]);
    post.flush(recepcionRegistrada());
    await recibiendo;
    lista().flush(paginaDeEnvios([]));
  });

  it('DEFECTO: un envío sin productos no deja confirmar (no sale el POST con items:[])', async () => {
    await abrir(detalleDeEjemplo({ items: [] }));
    expect(pantalla.elegido()).not.toBeNull();
    expect(pantalla.sinProductos()).toBeTrue();
    expect(pantalla.puedeRecibir()).toBeFalse();
    expect(texto()).toContain('Este envío no trae productos');
    const confirmar = Array.from(elemento().querySelectorAll<HTMLButtonElement>('button[type="submit"]'))
      .find(b => (b.textContent ?? '').includes('Confirmar recepción'))!;
    expect(confirmar.disabled).toBeTrue();
    await pantalla.recibir();
    http.expectNone(r => r.method === 'POST');
  });

  it('si al abrirlo ya no está por recibir (lo recibieron o lo anularon), lo dice y vuelve a pedir la lista', async () => {
    crear();
    const abriendo = pantalla.abrir(pantalla.filas()[0]);
    http.expectOne(`${URL_ENVIOS}/40`).flush(detalleRecibido());
    await abriendo;
    lista().flush(paginaDeEnvios([]));
    fixture.detectChanges();
    expect(pantalla.elegido()).toBeNull();
    expect(texto()).toContain('El envío ENV-261112-0003 ya se recibió por soacha@tuapo.co (acta ACT-261113-0001)');

    pantalla.filas.set([envioDeEjemplo()]);
    const otra = pantalla.abrir(pantalla.filas()[0]);
    http.expectOne(`${URL_ENVIOS}/40`).flush(detalleDeEjemplo({ estado: 'ANULADO' }));
    await otra;
    lista().flush(paginaDeEnvios([]));
    fixture.detectChanges();
    expect(texto()).toContain('La comercializadora anuló el envío ENV-261112-0003');

    // Sin red al abrir: se dice y no se abre nada.
    pantalla.filas.set([envioDeEjemplo()]);
    const sinRed = pantalla.abrir(pantalla.filas()[0]);
    http.expectOne(`${URL_ENVIOS}/40`).error(new ProgressEvent('error'), { status: 0 });
    await sinRed;
    fixture.detectChanges();
    expect(pantalla.elegido()).toBeNull();
    expect(texto()).toContain('No se pudo abrir el envío');
  });

  /** Confirma la recepción del formulario abierto y responde el POST sin respuesta clara. */
  const recibirSinRespuesta = async (responder: (req: TestRequest) => void) => {
    await abrir();
    const recibiendo = pantalla.recibir();
    const req = http.expectOne(r => r.url === `${URL_ENVIOS}/40/recepcion`);
    responder(req);
    await recibiendo;
    fixture.detectChanges();
    return req;
  };

  /** Consulta el envío tras el incierto y responde con este detalle. */
  const consultar = async (detalle: EnvioDetalle) => {
    const consultando = pantalla.consultarIncierto();
    http.expectOne(r => r.url === `${URL_ENVIOS}/40` && r.method === 'GET').flush(detalle);
    await consultando;
    fixture.detectChanges();
  };

  it('DEFECTO: 500/502/503/504 dicen «No se sabe si quedó» (no «No se registró») y el reintento es la MISMA recepción', async () => {
    const primera = await recibirSinRespuesta(req => req.flush('', { status: 500, statusText: 'Internal Server Error' }));
    const cuerpo = primera.request.body;
    for (const estado of [502, 503, 504]) {
      const t = texto();
      expect(t).withContext(String(estado)).toContain('No se sabe si quedó registrada la recepción');
      expect(t).not.toContain('No se registró la recepción');
      expect(pantalla.elegido()).not.toBeNull();

      await consultar(detalleDeEjemplo());
      expect(texto()).toContain('sigue en camino: la recepción no quedó');
      const reintento = pantalla.reintentarPendiente();
      const req = http.expectOne(r => r.url === `${URL_ENVIOS}/40/recepcion`);
      expect(req.request.body).toEqual(cuerpo);
      req.flush('', { status: estado, statusText: 'Gateway' });
      await reintento;
      fixture.detectChanges();
    }
    expect(pantalla.incierto()).not.toBeNull();
  });

  it('DEFECTO: un 2xx sin cuerpo no da por hecha la recepción: es incierto; consultar muestra que ya figura recibido', async () => {
    await recibirSinRespuesta(req => req.flush(null, { status: 200, statusText: 'OK' }));
    expect(pantalla.recibido()).toBeNull();
    expect(pantalla.elegido()).not.toBeNull();
    expect(texto()).toContain('No se sabe si quedó registrada la recepción');
    // El botón de siempre no reenvía mientras no se sepa.
    await pantalla.recibir();
    http.expectNone(r => r.method === 'POST');

    const consultando = pantalla.consultarIncierto();
    http.expectOne(`${URL_ENVIOS}/40`).flush(detalleRecibido());
    await consultando;
    lista().flush(paginaDeEnvios([]));
    fixture.detectChanges();
    http.expectNone(r => r.method === 'POST');
    expect(pantalla.incierto()).toBeNull();
    expect(pantalla.elegido()).toBeNull();
    const t = texto();
    expect(t).toContain('El envío ya figura recibido');
    expect(t).toContain('ACT-261113-0001');
    expect(t).toContain('Recibió soacha@tuapo.co');
  });

  it('sin red: el formulario queda quieto (ni Cancelar ni Recibir otro) hasta consultar; reintentar manda LA MISMA clave', async () => {
    const primera = await recibirSinRespuesta(req => req.error(new ProgressEvent('error'), { status: 0 }));
    const clave = primera.request.body.clave_idempotencia;
    expect(elemento().querySelector<HTMLFieldSetElement>('fieldset.com-campos')!.disabled).toBeTrue();
    const cancelar = Array.from(elemento().querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.trim() === 'Cancelar')!;
    expect(cancelar.disabled).toBeTrue();
    pantalla.cerrar();
    expect(pantalla.elegido()).not.toBeNull();
    pantalla.escribir(0, 'recibida', '1');
    expect(pantalla.renglones()[0].recibida).toBe('50');
    await pantalla.abrir(envioDeEjemplo({ id: 41, numero: 'ENV-261112-0004' }));
    http.expectNone(`${URL_ENVIOS}/41`);
    // Sin consultar no se reintenta.
    await pantalla.reintentarPendiente();
    http.expectNone(r => r.method === 'POST');

    await consultar(detalleDeEjemplo());
    const reintento = pantalla.reintentarPendiente();
    const req2 = http.expectOne(r => r.url === `${URL_ENVIOS}/40/recepcion`);
    expect(req2.request.body.clave_idempotencia).toBe(clave);
    req2.flush(recepcionRegistrada({ repetido: true, estado: 'RECIBIDO', acta: actaDeEjemplo({ con_novedad: false }) }));
    await reintento;
    lista().flush(paginaDeEnvios([]));
    fixture.detectChanges();
    expect(texto()).toContain('Esta recepción ya había quedado registrada');
    expect(pantalla.pendiente()).toBeNull();
  });

  it('DEFECTO: la ruta no se abandona con la recepción en vuelo ni con el resultado incierto (guarda sinEnviosEnVuelo)', async () => {
    // 23-nov-2026: la ruta «recepcion» abre ahora la pantalla nueva (comercializadora rehecha); esta pantalla queda sin
    // ruta, pero su guarda se sigue probando aquí por si se vuelve a enrutar.
    expect(routes.find(r => r.path === 'recepcion')).toBeDefined();
    const puedeSalir = () => sinEnviosEnVuelo(pantalla, null!, null!, null!);

    await abrir();
    expect(puedeSalir()).toBeTrue();
    const recibiendo = pantalla.recibir();
    expect(puedeSalir()).toBeFalse();
    http.expectOne(r => r.url === `${URL_ENVIOS}/40/recepcion`).flush('', { status: 503, statusText: 'Service Unavailable' });
    await recibiendo;
    expect(puedeSalir()).toBeFalse();

    await consultar(detalleDeEjemplo());
    pantalla.volverAlFormulario();
    expect(puedeSalir()).toBeTrue();
  });

  it('un doble clic en confirmar manda una sola recepción', async () => {
    await abrir();
    const a = pantalla.recibir();
    const b = pantalla.recibir();
    const peticiones = http.match(r => r.url === `${URL_ENVIOS}/40/recepcion`);
    expect(peticiones.length).toBe(1);
    peticiones[0].flush(recepcionRegistrada());
    await Promise.all([a, b]);
    lista().flush(paginaDeEnvios([]));
  });

  it('si otra persona ya lo recibió (409) lo explica con el mensaje del servidor y refresca la lista', async () => {
    await abrir();
    const recibiendo = pantalla.recibir();
    http.expectOne(r => r.url === `${URL_ENVIOS}/40/recepcion`).flush(
      { ok: false, codigo: 'YA_RECIBIDO', error: 'El envío ENV-261112-0003 ya fue recibido (ACT-261113-0001).', acta_numero: 'ACT-261113-0001' },
      { status: 409, statusText: 'Conflict' });
    await recibiendo;
    lista().flush(paginaDeEnvios([]));
    fixture.detectChanges();
    expect(texto()).toContain('Ese envío ya estaba recibido');
    expect(texto()).toContain('ya fue recibido (ACT-261113-0001)');
  });

  it('si el correo del acta falló lo dice (la recepción quedó) y deja reintentarlo', async () => {
    await abrir();
    const recibiendo = pantalla.recibir();
    http.expectOne(r => r.url === `${URL_ENVIOS}/40/recepcion`).flush(recepcionRegistrada({
      correo: correoDeEjemplo({ enviado: false, estado: 'FALLIDO', destinatario: 'comercializadora.cs96@gmail.com', error: 'El servicio de correos no respondio.', enviado_en: null }),
    }));
    await recibiendo;
    lista().flush(paginaDeEnvios([]));
    fixture.detectChanges();
    expect(texto()).toContain('El acta NO se envió por correo');
    expect(texto()).toContain('El servicio de correos no respondio.');
    expect(texto()).toContain('La recepción sí quedó registrada');

    const reintento = pantalla.reenviarActa();
    const req = http.expectOne(`${URL_ENVIOS}/40/acta/reenviar-correo`);
    expect(req.request.method).toBe('POST');
    req.flush({ ok: true, id: 40, numero: 'ENV-261112-0003', tipo: 'ACTA', correo: correoDeEjemplo({ destinatario: 'comercializadora.cs96@gmail.com' }) });
    await reintento;
    fixture.detectChanges();
    expect(texto()).toContain('El acta se envió por correo a comercializadora.cs96@gmail.com');
  });

  it('con los correos apagados en el servidor el acta se anuncia en simulación, sin «reintentar»', async () => {
    await abrir();
    const recibiendo = pantalla.recibir();
    http.expectOne(r => r.url === `${URL_ENVIOS}/40/recepcion`).flush(recepcionRegistrada({
      correo: correoDeEjemplo({ enviado: false, estado: 'DESHABILITADO', destinatario: 'comercializadora.cs96@gmail.com',
        error: 'El envío de correos de comercializadora está apagado en este servidor.', enviado_en: null }),
    }));
    await recibiendo;
    lista().flush(paginaDeEnvios([]));
    fixture.detectChanges();

    const t = texto();
    expect(t).toContain('Correo en simulación');
    expect(t).toContain('iría a comercializadora.cs96@gmail.com');
    expect(t).toContain('la recepción sí quedó registrada');
    expect(t).not.toContain('El acta NO se envió por correo');
    expect(t).not.toContain('Reintentar el correo');
    expect(t).toContain('Imprimir acta');
  });

  it('el acta se puede imprimir o descargar al terminar y, en «Recibidos», pedirla de cualquier envío', async () => {
    await abrir();
    const recibiendo = pantalla.recibir();
    http.expectOne(r => r.url === `${URL_ENVIOS}/40/recepcion`).flush(recepcionRegistrada());
    await recibiendo;
    lista().flush(paginaDeEnvios([]));

    pantalla.actaReciente('imprimir');
    expect(documentos.acta).toHaveBeenCalledWith(jasmine.objectContaining({ numero: 'ACT-261113-0001' }), { salida: 'imprimir' });

    pantalla.cambiarPestana('recibidos');
    const recibidos = lista();
    expect(recibidos.request.params.get('estado')).toBe('RECIBIDO,RECIBIDO_CON_NOVEDAD');
    const recibido = envioDeEjemplo({ estado: 'RECIBIDO_CON_NOVEDAD', con_novedad: true, acta_numero: 'ACT-261113-0001', items: itemsDeEjemplo(true), recibido_por: 'soacha@tuapo.co', recibido_en: '2026-11-13T14:00:00Z' });
    recibidos.flush(paginaDeEnvios([recibido]));
    fixture.detectChanges();
    expect(pantalla.columnas().map(c => c.id)).toContain('acta');
    expect(texto()).toContain('Recibido con novedad');

    const pidiendo = pantalla.actaDe(pantalla.filas()[0]);
    http.expectOne(`${URL_ENVIOS}/40/acta`).flush(actaDeEjemplo());
    await pidiendo;
    expect(documentos.acta).toHaveBeenCalledTimes(2);
    expect(documentos.acta.calls.mostRecent().args[1]).toEqual({ salida: 'descargar' });

    // Si el PDF no se puede generar en ese equipo, se dice; la recepción no depende de él.
    documentos.acta.and.throwError('sin memoria');
    pantalla.actaReciente('descargar');
    fixture.detectChanges();
    expect(texto()).toContain('No se pudo generar el PDF del acta');
  });

  it('búsqueda y cambio de página van al servidor; 403 y falta de red se explican', async () => {
    crear();
    pantalla.buscar('  ENV-26 ');
    const busqueda = lista();
    expect(busqueda.request.params.get('q')).toBe('ENV-26');
    busqueda.flush(paginaDeEnvios([envioDeEjemplo()], 80));
    pantalla.paginar({ pagina: 1, porPagina: 25 });
    const pagina = lista();
    expect(pagina.request.params.get('pagina')).toBe('1');
    expect(pagina.request.params.get('por_pagina')).toBe('25');
    pagina.error(new ProgressEvent('error'), { status: 0 });
    fixture.detectChanges();
    expect(texto()).toContain('No se pudieron cargar los envíos');
    expect(texto()).toContain('No hay conexión con el servidor');

    pantalla.cargar();
    lista().flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(pantalla.sinPermiso()).toBeTrue();
    expect(texto()).toContain('Tu usuario no puede recibir mercancía');
    await microtareas();
  });
});
