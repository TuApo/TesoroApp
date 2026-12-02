import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';

import { environment } from '@/environments/environment';
import { fechaCorta, hoyBogota, sumarDias } from '../../utiles/formato';
import { escribirFecha, microtareas } from '../../pruebas/datos-de-prueba';
import { paginaDe, programadoDeEjemplo, quincenasDeEjemplo } from '../pruebas-programado';
import { BaseQuincenaProgramados, esPagoHecho } from './base-quincena';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2`;
const URL_QUINCENAS = `${BASE}/programados/quincenas`;
const URL_BASE = `${BASE}/programados/base-quincena`;
const URL_EXCEL = `${BASE}/programados/base-quincena/excel`;
const URL_PAGAR = `${BASE}/programados/pagar`;
const URL_LISTA = `${BASE}/programados`;

const APROBADO_1 = programadoDeEjemplo({ id: 11, codigo: 'PRO-261101-0001', estado: 'APROBADO', monto: 200000, estudiado_por: 'Nathalia Ovalle' });
const APROBADO_2 = programadoDeEjemplo({
  id: 12, codigo: 'PRO-261101-0002', estado: 'APROBADO', monto: 250000, numero_documento: '1099999002', nombre: 'LUIS ROJAS',
});
const YA_PAGADO = programadoDeEjemplo({ id: 13, codigo: 'PRO-261101-0003', estado: 'PAGADO', monto: 100000, numero_documento: '1099999003' });

describe('BaseQuincenaProgramados (pestaña Base de quincena)', () => {
  let fixture: ComponentFixture<BaseQuincenaProgramados>;
  let pantalla: BaseQuincenaProgramados;
  let http: HttpTestingController;
  let clicDeDescarga: jasmine.Spy;

  const peticionBase = (): TestRequest => http.expectOne(r => r.url === URL_BASE);
  const texto = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';

  /** Crea la pestaña: quincenas → elige la primera → su base. */
  const crear = (base: object = { items: [APROBADO_1, APROBADO_2], totales: { cantidad: 2, monto: 450000 } }) => {
    fixture = TestBed.createComponent(BaseQuincenaProgramados);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    const req = peticionBase();
    req.flush(base);
    fixture.detectChanges();
    return req;
  };

  beforeEach(async () => {
    // Que la descarga no abra nada en el navegador de pruebas.
    clicDeDescarga = spyOn(HTMLAnchorElement.prototype, 'click').and.stub();
    await TestBed.configureTestingModule({
      imports: [BaseQuincenaProgramados],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('pide las quincenas, elige la primera que devuelve el servidor y carga su base', () => {
    const req = crear();
    expect(req.request.params.get('quincena')).toBe('2026-11-15');
    expect(pantalla.quincena()).toBe('2026-11-15');
    expect(pantalla.filas().length).toBe(2);
    const t = texto();
    expect(t).toContain('15/11/2026');
    expect(t).toContain('2 aprobados');
    expect(t).toContain('3 en estudio');
    expect(t).toContain('Aprobados para la quincena del 15/11/2026');
    expect(t).toContain('LUIS ROJAS');
  });

  it('muestra los totales del servidor, leyendo las claves que vengan', () => {
    crear({ items: [APROBADO_1, APROBADO_2], totales: { cantidad: 2, monto: 450000, personas: 2 } });
    const totales = pantalla.totales();
    expect(totales.delServidor).toBeTrue();
    expect(totales.cifras).toEqual([
      { clave: 'cantidad', rotulo: 'Préstamos', texto: '2' },
      { clave: 'monto', rotulo: 'Total a pagar', texto: '$ 450.000' },
      { clave: 'personas', rotulo: 'Personas', texto: '2' },
    ]);
    expect(texto()).toContain('$ 450.000');
  });

  it('si el servidor no manda totales, cuenta lo listado y lo dice como «de esta lista»', () => {
    crear({ items: [APROBADO_1, APROBADO_2] });
    const totales = pantalla.totales();
    expect(totales.delServidor).toBeFalse();
    expect(totales.cifras.map(c => c.rotulo)).toEqual(['Préstamos de esta lista', 'Suma de esta lista']);
    expect(totales.cifras[1].texto).toBe('$ 450.000');
    expect(texto()).toContain('de esta lista');
  });

  it('al elegir otra quincena pide su base y descarta la respuesta de la anterior', () => {
    crear();
    pantalla.elegirQuincena('2026-11-30');
    const vieja = peticionBase();
    pantalla.elegirQuincena('2026-12-15');
    expect(vieja.cancelled).toBeTrue();
    const nueva = peticionBase();
    expect(nueva.request.params.get('quincena')).toBe('2026-12-15');
    nueva.flush({ items: [] });
    fixture.detectChanges();
    expect(pantalla.filas()).toEqual([]);
    expect(pantalla.quincena()).toBe('2026-12-15');
  });

  it('si las quincenas o la base no cargan, lo dice y deja reintentar', () => {
    fixture = TestBed.createComponent(BaseQuincenaProgramados);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(URL_QUINCENAS).error(new ProgressEvent('error'), { status: 0 });
    fixture.detectChanges();
    expect(texto()).toContain('No hay conexión con el servidor');

    pantalla.cargarQuincenas(true);
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    peticionBase().flush({ ok: false, codigo: 'ERROR', error: 'No se pudo armar la base.' }, { status: 500, statusText: 'Error' });
    fixture.detectChanges();
    expect(texto()).toContain('No se pudo armar la base.');

    pantalla.cargarBase();
    peticionBase().flush({ items: [APROBADO_1] });
    fixture.detectChanges();
    expect(pantalla.error()).toBeNull();
    expect(pantalla.filas().length).toBe(1);
  });

  it('descarga el Excel para nómina como blob, con la quincena en el nombre', async () => {
    crear();
    const descarga = pantalla.descargarExcel();
    const req = http.expectOne(r => r.url === URL_EXCEL);
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.get('quincena')).toBe('2026-11-15');
    req.flush(new Blob(['xlsx'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    await descarga;
    expect(clicDeDescarga).toHaveBeenCalledTimes(1);
    const enlace = clicDeDescarga.calls.mostRecent().object as HTMLAnchorElement;
    expect(enlace.download).toBe('prestamos-programados-quincena-2026-11-15.xlsx');
    expect(pantalla.descargando()).toBeFalse();
    expect(pantalla.errorExcel()).toBeNull();
  });

  it('un 403 al descargar explica que es de quien administra (el error llega como blob)', async () => {
    crear();
    const descarga = pantalla.descargarExcel();
    http.expectOne(r => r.url === URL_EXCEL).flush(
      new Blob([JSON.stringify({ message: 'Forbidden' })], { type: 'application/json' }),
      { status: 403, statusText: 'Forbidden' });
    await descarga;
    fixture.detectChanges();
    expect(clicDeDescarga).not.toHaveBeenCalled();
    expect(pantalla.sinPermiso()).toBeTrue();
    expect(texto()).toContain('Solo quien administra tesorería puede descargar la base para nómina');
  });

  it('otro error del Excel se muestra con el mensaje del servidor', async () => {
    crear();
    const descarga = pantalla.descargarExcel();
    http.expectOne(r => r.url === URL_EXCEL).flush(
      new Blob([JSON.stringify({ ok: false, codigo: 'SIN_APROBADOS', error: 'No hay aprobados en esa quincena.' })], { type: 'application/json' }),
      { status: 400, statusText: 'Bad Request' });
    await descarga;
    fixture.detectChanges();
    expect(pantalla.sinPermiso()).toBeFalse();
    expect(texto()).toContain('No hay aprobados en esa quincena.');
  });

  it('sin nada marcado no se puede pagar: nunca «todos» de un golpe', async () => {
    crear();
    expect(pantalla.pagables().length).toBe(0);
    pantalla.abrirPago();
    expect(pantalla.pagoAbierto()).toBeFalse();
    await pantalla.pagar();
    // Sin un pago en duda tampoco hay «mismo pago» que reintentar.
    await pantalla.reintentarPago();
    http.expectNone(URL_PAGAR);
  });

  it('marca pagados solo lo marcado y aprobado, con ids explícitos, fecha y observación', async () => {
    crear({ items: [APROBADO_1, APROBADO_2, YA_PAGADO] });
    const [uno, dos, pagado] = pantalla.filas();
    pantalla.seleccion.select(uno, pagado);
    fixture.detectChanges();
    expect(pantalla.marcados().length).toBe(2);
    expect(pantalla.pagables().map(f => f.id)).toEqual([11]);
    expect(pantalla.noPagables()).toBe(1);
    expect(texto()).toContain('1 de los marcados ya no está aprobado');

    pantalla.seleccion.select(dos);
    pantalla.abrirPago();
    fixture.detectChanges();
    expect(pantalla.pagoAbierto()).toBeTrue();
    expect(pantalla.fechaPago()).toBe(hoyBogota());
    expect(texto()).toContain('$ 450.000');

    const anteayer = sumarDias(hoyBogota(), -2);
    const fecha = (fixture.nativeElement as HTMLElement).querySelector('#pp-fecha-pago') as HTMLInputElement;
    escribirFecha(fecha, anteayer);
    const obs = (fixture.nativeElement as HTMLElement).querySelector('#pp-obs-pago') as HTMLInputElement;
    obs.value = ' Pagado con la nómina del 15 ';
    obs.dispatchEvent(new Event('input'));

    const envio = pantalla.pagar();
    const req = http.expectOne(URL_PAGAR);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      quincena: '2026-11-15', ids: [11, 12], fecha_pago: anteayer, observacion: 'Pagado con la nómina del 15',
    });
    req.flush({ ok: true, pagados: 2 });
    await envio;

    // Se vuelve a pedir la base y las quincenas; lo marcado se suelta.
    peticionBase().flush({ items: [YA_PAGADO] });
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.seleccion.selected.length).toBe(0);
    expect(pantalla.pagoAbierto()).toBeFalse();
    expect(texto()).toContain('Quincena del 15/11/2026: 2 préstamos quedaron marcados como pagados ($ 450.000)');
    expect(texto()).toContain(fechaCorta(anteayer));
  });

  it('doble clic al confirmar el pago manda UNA sola vez', async () => {
    crear();
    pantalla.seleccion.select(...pantalla.filas());
    pantalla.abrirPago();
    const a = pantalla.pagar();
    const b = pantalla.pagar();
    const peticiones = http.match(URL_PAGAR);
    expect(peticiones.length).toBe(1);
    expect(Object.keys(peticiones[0].request.body)).not.toContain('observacion');
    peticiones[0].flush({ ok: true });
    await Promise.all([a, b]);
    peticionBase().flush({ items: [] });
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
  });

  it('un 403 al pagar lo explica y no da nada por pagado', async () => {
    crear();
    pantalla.seleccion.select(pantalla.filas()[0]);
    pantalla.abrirPago();
    const envio = pantalla.pagar();
    http.expectOne(URL_PAGAR).flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    await envio;
    fixture.detectChanges();
    expect(pantalla.sinPermiso()).toBeTrue();
    expect(pantalla.hecho()).toBeNull();
    expect(pantalla.pagoAbierto()).toBeFalse();
    expect(texto()).toContain('Esto lo hace quien administra tesorería');
  });

  it('un rechazo con código al pagar se ve, sin marcar nada', async () => {
    crear();
    pantalla.seleccion.select(pantalla.filas()[0]);
    pantalla.abrirPago();
    fixture.detectChanges();
    const envio = pantalla.pagar();
    http.expectOne(URL_PAGAR).flush(
      { ok: false, codigo: 'YA_PAGADO', error: 'Uno de los préstamos ya estaba pagado.' }, { status: 409, statusText: 'Conflict' });
    await envio;
    fixture.detectChanges();
    expect(texto()).toContain('Uno de los préstamos ya estaba pagado.');
    expect(pantalla.hecho()).toBeNull();
    expect(pantalla.incierto()).toBeNull();
    http.expectNone(r => r.url === URL_LISTA);
  });

  it('un 409 NO_PAGABLES se titula por su código: no se pagó ninguno, y dice cuáles y por qué', async () => {
    crear();
    pantalla.seleccion.select(...pantalla.filas());
    pantalla.abrirPago();
    fixture.detectChanges();
    const envio = pantalla.pagar();
    http.expectOne(URL_PAGAR).flush({
      ok: false, codigo: 'NO_PAGABLES', error: '1 de las solicitudes indicadas no se pueden pagar. No se pagó ninguna.',
      no_pagables: [{ id: 12, codigo: 'PRO-261101-0002', motivo: 'Está en estado PAGADO, no APROBADO.' }],
    }, { status: 409, statusText: 'Conflict' });
    await envio;
    fixture.detectChanges();
    expect(texto()).toContain('Hay préstamos marcados que no se pueden pagar: no se pagó ninguno');
    expect(texto()).toContain('PRO-261101-0002');
    expect(texto()).toContain('Está en estado PAGADO, no APROBADO.');
  });

  it('con 409 NO_PAGABLES sabe cuáles no se pudieron pagar y por qué (no se pagó ninguno)', () => {
    crear();
    pantalla.rechazoPago.set({
      estado: 409, codigo: 'NO_PAGABLES', mensaje: '1 de las solicitudes indicadas no se pueden pagar. No se pagó ninguna.',
      datos: { no_pagables: [{ id: 7, codigo: 'PRO-261111-0001', motivo: 'Ya no está aprobada para esa quincena.' }] },
      sinConexion: false, sinPermiso: false,
    });
    expect(pantalla.rechazadosAlPagar()).toEqual([{ id: 7, codigo: 'PRO-261111-0001', motivo: 'Ya no está aprobada para esa quincena.' }]);
    pantalla.rechazoPago.set(null);
    expect(pantalla.rechazadosAlPagar()).toEqual([]);
  });

  // ── Fecha de pago ─────────────────────────────────────────────────────────────────────────────

  it('no admite una fecha de pago futura (lo dice y no envía) y muestra el 400 FECHA_INVALIDA del servidor', async () => {
    crear();
    pantalla.seleccion.select(pantalla.filas()[0]);
    pantalla.abrirPago();
    fixture.detectChanges();
    const fecha = (fixture.nativeElement as HTMLElement).querySelector('#pp-fecha-pago') as HTMLInputElement;
    expect(fecha.getAttribute('max')).toBe(hoyBogota());
    escribirFecha(fecha, sumarDias(hoyBogota(), 1));
    fixture.detectChanges();
    expect(pantalla.errorFechaPago()).toContain('no puede ser futura');
    expect(texto()).toContain('La fecha de pago no puede ser futura');
    expect(((fixture.nativeElement as HTMLElement).querySelector('.pp-accion button[type="submit"]') as HTMLButtonElement).disabled).toBeTrue();
    await pantalla.pagar();
    http.expectNone(URL_PAGAR);

    // Hoy sí vale; si el servidor igual la rechaza, se ve su motivo con su título.
    escribirFecha(fecha, hoyBogota());
    fixture.detectChanges();
    expect(pantalla.errorFechaPago()).toBeNull();
    const envio = pantalla.pagar();
    http.expectOne(URL_PAGAR).flush(
      { ok: false, codigo: 'FECHA_INVALIDA', error: 'La fecha de pago no puede ser futura.' }, { status: 400, statusText: 'Bad Request' });
    await envio;
    fixture.detectChanges();
    expect(texto()).toContain('La fecha de pago no es válida');
    expect(texto()).toContain('La fecha de pago no puede ser futura.');
    expect(pantalla.hecho()).toBeNull();
  });

  // ── Selección y cambio de quincena ────────────────────────────────────────────────────────────

  it('mientras carga otra quincena no se ve ni se marca nada de la anterior, y al llegar la selección está limpia', () => {
    crear();
    pantalla.seleccion.select(pantalla.filas()[0]);
    expect(pantalla.marcados().length).toBe(1);

    pantalla.elegirQuincena('2026-11-30');
    fixture.detectChanges();
    const pedida = peticionBase();
    expect(pantalla.filas()).toEqual([]);                        // las filas de la 15 no quedan bajo el título de la 30
    expect(pantalla.marcados()).toEqual([]);
    expect((fixture.nativeElement as HTMLElement).querySelector('app-tabla-estandar')?.hasAttribute('inert')).toBeTrue();
    // Aunque algo marque mientras carga, no queda marcado.
    pantalla.seleccion.select(APROBADO_1);
    expect(pantalla.seleccion.selected.length).toBe(0);
    expect(pantalla.pagables()).toEqual([]);

    pedida.flush({ items: [programadoDeEjemplo({ id: 21, codigo: 'PRO-261130-0001', estado: 'APROBADO' })] });
    fixture.detectChanges();
    expect(pantalla.seleccion.selected.length).toBe(0);
    expect(pantalla.pagables()).toEqual([]);
    expect((fixture.nativeElement as HTMLElement).querySelector('app-tabla-estandar')?.hasAttribute('inert')).toBeFalse();
  });

  it('una fila que no es de la lista de la quincena que se ve nunca viaja en el pago', async () => {
    crear();
    pantalla.seleccion.select(pantalla.filas()[0], programadoDeEjemplo({ id: 99, estado: 'APROBADO' }));
    expect(pantalla.pagables().map(f => f.id)).toEqual([11]);
    pantalla.abrirPago();
    const envio = pantalla.pagar();
    const req = http.expectOne(URL_PAGAR);
    expect(req.request.body.ids).toEqual([11]);
    expect(req.request.body.quincena).toBe('2026-11-15');
    req.flush({ ok: true, cantidad: 1, total_pagado: 200000 });
    await envio;
    peticionBase().flush({ items: [APROBADO_2] });
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
  });

  // ── Pago en vuelo ─────────────────────────────────────────────────────────────────────────────

  it('con el pago en vuelo no se cambia de quincena ni de filas ni se vuelve atrás; el resultado es de la quincena enviada', async () => {
    crear();
    pantalla.seleccion.select(...pantalla.filas());
    pantalla.abrirPago();
    fixture.detectChanges();
    expect(pantalla.enVuelo()).toBeFalse();

    const envio = pantalla.pagar();
    const req = http.expectOne(URL_PAGAR);
    fixture.detectChanges();
    const raiz = fixture.nativeElement as HTMLElement;
    expect(pantalla.enVuelo()).toBeTrue();
    expect((raiz.querySelector('.pp-accion fieldset.autz-campos') as HTMLFieldSetElement).disabled).toBeTrue();
    expect(raiz.querySelector('app-tabla-estandar')?.hasAttribute('inert')).toBeTrue();
    expect(Array.from(raiz.querySelectorAll<HTMLButtonElement>('.pp-quincena')).every(b => b.disabled)).toBeTrue();

    pantalla.elegirQuincena('2026-11-30');
    pantalla.cerrarPago();
    pantalla.abrirPago();
    expect(pantalla.quincena()).toBe('2026-11-15');
    expect(pantalla.pagoAbierto()).toBeTrue();
    http.expectNone(r => r.url === URL_BASE);

    req.flush({ ok: true, quincena: '2026-11-15', cantidad: 2, total_pagado: 450000 });
    await envio;
    peticionBase().flush({ items: [] });
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.enVuelo()).toBeFalse();
    expect(texto()).toContain('Quincena del 15/11/2026: 2 préstamos quedaron marcados como pagados ($ 450.000)');
  });

  // ── Resultado incierto ────────────────────────────────────────────────────────────────────────

  describe('resultado incierto', () => {
    /** Marca las dos filas, paga, responde con `responder` y devuelve la consulta de comprobación. */
    const pagarIncierto = async (responder: (req: TestRequest) => void) => {
      crear();
      pantalla.seleccion.select(...pantalla.filas());
      pantalla.abrirPago();
      fixture.detectChanges();
      const envio = pantalla.pagar();
      responder(http.expectOne(URL_PAGAR));
      await envio;
      fixture.detectChanges();
      const comprobacion = http.expectOne(r => r.url === URL_LISTA && r.method === 'GET');
      expect(comprobacion.request.params.get('quincena')).toBe('2026-11-15');
      expect(comprobacion.request.params.get('estado')).toBe('APROBADO,PAGADO');
      expect(comprobacion.request.params.get('por_pagina')).toBe('200');
      return comprobacion;
    };

    it('504: no dice «no se marcaron»; mientras comprueba no se toca nada; si quedaron PAGADOS, «sí quedó hecho» y recarga la base', async () => {
      const comprobacion = await pagarIncierto(req => req.flush('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' }));
      expect(pantalla.incierto()?.error.estado).toBe(504);
      expect(pantalla.rechazoPago()).toBeNull();
      expect(texto()).toContain('No sabemos si quedó registrado: marcar 2 préstamos ($ 450.000) como pagados en la quincena del 15/11/2026');
      expect(texto()).not.toContain('No se marcaron como pagados');
      expect(pantalla.enVuelo()).toBeTrue();
      pantalla.elegirQuincena('2026-11-30');
      expect(pantalla.quincena()).toBe('2026-11-15');
      http.expectNone(r => r.url === URL_BASE);

      comprobacion.flush(paginaDe([
        { ...APROBADO_1, estado: 'PAGADO' }, { ...APROBADO_2, estado: 'PAGADO' }, programadoDeEjemplo({ id: 30, estado: 'APROBADO' }),
      ]));
      const base = peticionBase();
      expect(base.request.params.get('quincena')).toBe('2026-11-15');
      base.flush({ items: [] });
      http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
      fixture.detectChanges();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(pantalla.comprobado()?.resultado).toBe('SI_QUEDO');
      expect(texto()).toContain('Comprobado: sí quedó hecho');
      expect(texto()).toContain('2 préstamos quedaron marcados como pagados');
    });

    it('un 2xx SIN cuerpo es incierto; si siguen APROBADOS, «no quedó hecho» y se puede volver a pagar', async () => {
      const comprobacion = await pagarIncierto(req => req.flush(null));
      expect(pantalla.hecho()).toBeNull();
      comprobacion.flush(paginaDe([APROBADO_1, APROBADO_2]));
      peticionBase().flush({ items: [APROBADO_1, APROBADO_2] });
      fixture.detectChanges();
      expect(pantalla.comprobado()?.resultado).toBe('NO_QUEDO');
      expect(texto()).toContain('Comprobado: no quedó hecho, puedes volver a intentarlo');
      http.expectNone(URL_QUINCENAS);

      pantalla.seleccion.select(...pantalla.filas());
      pantalla.abrirPago();
      const reintento = pantalla.pagar();
      const req = http.expectOne(URL_PAGAR);
      expect(req.request.body.ids).toEqual([11, 12]);
      req.flush({ ok: true, cantidad: 2, total_pagado: 450000 });
      await reintento;
      peticionBase().flush({ items: [] });
      http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
      expect(pantalla.incierto()).toBeNull();
    });

    it('si la comprobación falla lo dice y la duda NO se suelta (ni quincena, ni filas, ni otro pago); «Volver a comprobar» la resuelve', async () => {
      const comprobacion = await pagarIncierto(req => req.error(new ProgressEvent('error'), { status: 0 }));
      comprobacion.error(new ProgressEvent('error'), { status: 0 });
      fixture.detectChanges();
      expect(pantalla.comprobado()?.resultado).toBe('SIN_DATO');
      expect(texto()).toContain('No se pudo comprobar');
      // Ajuste 4: «sin dato» ya no suelta la pantalla (antes enVuelo() volvía a false aquí).
      expect(pantalla.enVuelo()).toBeTrue();
      const raiz = fixture.nativeElement as HTMLElement;
      expect(raiz.querySelector('app-tabla-estandar')?.hasAttribute('inert')).toBeTrue();
      expect(Array.from(raiz.querySelectorAll<HTMLButtonElement>('.pp-quincena')).every(b => b.disabled)).toBeTrue();
      pantalla.elegirQuincena('2026-11-30');
      pantalla.abrirPago();
      await pantalla.pagar();
      expect(pantalla.quincena()).toBe('2026-11-15');
      expect(pantalla.pagoAbierto()).toBeFalse();
      http.expectNone(URL_PAGAR);
      http.expectNone(r => r.url === URL_BASE);
      expect(raiz.textContent).toContain('Reintentar el mismo pago');

      pantalla.comprobarTrasIncierto();
      http.expectOne(r => r.url === URL_LISTA && r.method === 'GET').flush(paginaDe([{ ...APROBADO_1, estado: 'PAGADO' }, APROBADO_2]));
      peticionBase().flush({ items: [APROBADO_2] });
      http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
      fixture.detectChanges();
      expect(pantalla.comprobado()?.resultado).toBe('OTRO_ESTADO');
      expect(texto()).toContain('1 aparecen pagados y 1 siguen aprobados');
      expect(pantalla.enVuelo()).toBeFalse();                      // la comprobación respondió: se suelta
    });

    it('con la comprobación «sin dato», «Reintentar el mismo pago» manda EXACTAMENTE lo mismo; si ya había quedado, el 409 lo dice y se suelta', async () => {
      crear();
      pantalla.seleccion.select(...pantalla.filas());
      pantalla.abrirPago();
      fixture.detectChanges();
      const anteayer = sumarDias(hoyBogota(), -2);
      pantalla.fechaPago.set(anteayer);
      pantalla.observacionPago.set(' Nómina del 15 ');
      const envio = pantalla.pagar();
      const primero = http.expectOne(URL_PAGAR);
      expect(primero.request.body).toEqual({ quincena: '2026-11-15', ids: [11, 12], fecha_pago: anteayer, observacion: 'Nómina del 15' });
      primero.flush('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' });
      await envio;
      http.expectOne(r => r.url === URL_LISTA && r.method === 'GET').error(new ProgressEvent('error'), { status: 0 });
      fixture.detectChanges();
      expect(pantalla.enVuelo()).toBeTrue();
      expect(pantalla.puedeReintentarPago()).toBeTrue();

      // Aunque después cambien la fecha o la observación, el reintento manda lo de la primera vez.
      pantalla.fechaPago.set(hoyBogota());
      pantalla.observacionPago.set('otra cosa');
      const boton = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'))
        .find(b => (b.textContent ?? '').trim() === 'Reintentar el mismo pago') as HTMLButtonElement;
      boton.click();
      const reintento = http.expectOne(URL_PAGAR);
      expect(reintento.request.body).toEqual(primero.request.body);
      expect(pantalla.enVuelo()).toBeTrue();
      fixture.detectChanges();
      expect(texto()).toContain('Reintentando el pago');
      reintento.flush({
        ok: false, codigo: 'NO_PAGABLES', error: '2 de las solicitudes indicadas no se pueden pagar. No se pagó ninguna.',
        no_pagables: [
          { id: 11, codigo: 'PRO-261101-0001', motivo: 'Está en estado PAGADO, no APROBADO.' },
          { id: 12, codigo: 'PRO-261101-0002', motivo: 'Está en estado PAGADO, no APROBADO.' },
        ],
      }, { status: 409, statusText: 'Conflict' });
      await microtareas();
      fixture.detectChanges();
      expect(pantalla.incierto()).toBeNull();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(pantalla.pagoAbierto()).toBeFalse();
      // El rechazo se ve aunque el formulario de pago no esté abierto.
      expect(texto()).toContain('Hay préstamos marcados que no se pueden pagar: no se pagó ninguno');
      expect(texto()).toContain('PRO-261101-0002');
    });

    it('si el reintento sí paga, lo dice y se suelta la duda', async () => {
      const comprobacion = await pagarIncierto(req => req.error(new ProgressEvent('error'), { status: 0 }));
      comprobacion.error(new ProgressEvent('error'), { status: 0 });
      fixture.detectChanges();
      const reintento = pantalla.reintentarPago();
      const req = http.expectOne(URL_PAGAR);
      expect(req.request.body.ids).toEqual([11, 12]);
      req.flush({ ok: true, quincena: '2026-11-15', cantidad: 2, total_pagado: 450000 });
      await reintento;
      peticionBase().flush({ items: [] });
      http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
      fixture.detectChanges();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(pantalla.incierto()).toBeNull();
      expect(texto()).toContain('Quincena del 15/11/2026: 2 préstamos quedaron marcados como pagados ($ 450.000)');
    });

    it('con la duda ya resuelta no hay reintento del mismo pago', async () => {
      const comprobacion = await pagarIncierto(req => req.flush(null));
      comprobacion.flush(paginaDe([APROBADO_1, APROBADO_2]));
      peticionBase().flush({ items: [APROBADO_1, APROBADO_2] });
      fixture.detectChanges();
      expect(pantalla.comprobado()?.resultado).toBe('NO_QUEDO');
      expect(pantalla.puedeReintentarPago()).toBeFalse();
      await pantalla.reintentarPago();
      http.expectNone(URL_PAGAR);
    });
  });

  // ── Ajuste 4: el 2xx se coteja con lo enviado ─────────────────────────────────────────────────

  it('esPagoHecho: ok, y si los manda, la quincena enviada y la cantidad de ids enviados', () => {
    const enviado = { quincena: '2026-11-15', ids: [11, 12] };
    expect(esPagoHecho({ ok: true }, enviado)).toBeTrue();
    expect(esPagoHecho({ ok: true, pagados: 2 }, enviado)).toBeTrue();
    expect(esPagoHecho({ ok: true, quincena: '2026-11-15', cantidad: 2, total_pagado: 450000 }, enviado)).toBeTrue();
    expect(esPagoHecho({ ok: true, cantidad: '2' }, enviado)).toBeTrue();
    const malos: [string, unknown][] = [
      ['sin cuerpo', null],
      ['sin ok', { cantidad: 2 }],
      ['otra quincena', { ok: true, quincena: '2026-11-30', cantidad: 2 }],
      ['quincena null', { ok: true, quincena: null }],
      ['menos de los enviados', { ok: true, cantidad: 1 }],
      ['cantidad null (no vale 0 ni 2)', { ok: true, cantidad: null }],
      ['cantidad vacía', { ok: true, cantidad: '' }],
    ];
    for (const [caso, r] of malos) expect(esPagoHecho(r, enviado)).withContext(caso).toBeFalse();
  });

  it('un 2xx que dice haber pagado MENOS de los enviados no es «hecho»: es una duda y se comprueba', async () => {
    crear();
    pantalla.seleccion.select(...pantalla.filas());
    pantalla.abrirPago();
    fixture.detectChanges();
    const envio = pantalla.pagar();
    http.expectOne(URL_PAGAR).flush({ ok: true, quincena: '2026-11-15', cantidad: 1, total_pagado: 200000 });
    await envio;
    fixture.detectChanges();
    expect(pantalla.hecho()).toBeNull();
    expect(pantalla.incierto()).not.toBeNull();
    expect(texto()).not.toContain('quedaron marcados como pagados');
    http.expectOne(r => r.url === URL_LISTA && r.method === 'GET').flush(paginaDe([{ ...APROBADO_1, estado: 'PAGADO' }, APROBADO_2]));
    peticionBase().flush({ items: [APROBADO_2] });
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.comprobado()?.resultado).toBe('OTRO_ESTADO');
  });
});
