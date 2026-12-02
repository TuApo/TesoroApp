import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import Swal from 'sweetalert2';

import { environment } from '@/environments/environment';
import { SedeScopeService } from '@/app/shared/services/sede-scope/sede-scope.service';
import { detalleDeEjecucion, microtareas, pendienteDeEjemplo, sedeDePrueba } from '../pruebas/datos-de-prueba';
import { AVISO_BONO_DEL_ESCRITORIO, EjecucionBonos } from './ejecucion-bonos';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2`;
const URL_PENDIENTES = `${BASE}/ejecucion/pendientes`;
const URL_DETALLE = (codigo: string) => `${BASE}/ejecucion/autorizaciones/${codigo}`;
const URL_EJECUTAR = `${BASE}/ejecucion`;

describe('EjecucionBonos (valor real de los bonos de mercado)', () => {
  let fixture: ComponentFixture<EjecucionBonos>;
  let pantalla: EjecucionBonos;
  let http: HttpTestingController;
  let sede: ReturnType<typeof sedeDePrueba>;

  const peticionPendientes = (): TestRequest => http.expectOne(r => r.url === URL_PENDIENTES);
  const texto = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const campo = (id: string): HTMLInputElement =>
    (fixture.nativeElement as HTMLElement).querySelector(`#${id}`) as HTMLInputElement;

  const pagina = (items: unknown[], total = items.length, numero = 0) =>
    ({ items, total, pagina: numero, por_pagina: 50 });

  /** Crea la pantalla y responde la primera lista de pendientes. */
  const crear = (items: unknown[] = [pendienteDeEjemplo()], total?: number) => {
    fixture = TestBed.createComponent(EjecucionBonos);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    const req = peticionPendientes();
    req.flush(pagina(items, total));
    fixture.detectChanges();
    return req;
  };

  /** Digita el número y responde la consulta de la autorización. */
  const cargarAutorizacion = (cambios: Parameters<typeof detalleDeEjecucion>[0] = {}, codigo = 'MER-261111-0007') => {
    const c = campo('eb-codigo');
    c.value = codigo;
    c.dispatchEvent(new Event('input'));
    pantalla.buscarPorCodigo();
    http.expectOne(URL_DETALLE(codigo)).flush(detalleDeEjecucion(cambios));
    fixture.detectChanges();
  };

  const escribirValor = (valor: string) => {
    const c = campo('eb-valor');
    c.value = valor;
    c.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };

  beforeEach(async () => {
    sede = sedeDePrueba('SOACHA');
    await TestBed.configureTestingModule({
      imports: [EjecucionBonos],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: SedeScopeService, useValue: sede },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    // R4-T7 d / R4-T8 (modo prueba): el resultado registra y consulta quién recibió el bono; estas pruebas no lo miran.
    http.match(r => /\/entrega\/?$/.test(r.url) || r.url.includes('/libranza-firmas/'))
      .filter(r => !r.cancelled)
      .forEach(r => r.flush({}, { status: 404, statusText: 'Not Found' }));
    http.verify();
    fixture?.destroy();
  });

  it('al abrir pide la lista paginada de autorizados sin ejecutar (página 0)', () => {
    const req = crear([pendienteDeEjemplo(), pendienteDeEjemplo({ id: 2, codigo_autorizacion: 'MER-261111-0008', nombre: 'LUIS ROJAS' })], 120);
    expect(req.request.params.get('pagina')).toBe('0');
    expect(req.request.params.get('por_pagina')).toBe('50');
    expect(req.request.params.has('q')).toBeFalse();
    expect(pantalla.total()).toBe(120);
    expect(pantalla.pendientes().length).toBe(2);
    expect(texto()).toContain('MER-261111-0008');
  });

  it('la búsqueda y el cambio de página de la lista van al servidor', () => {
    crear();
    pantalla.buscarEnLista('  perez ');
    const busqueda = peticionPendientes();
    expect(busqueda.request.params.get('q')).toBe('perez');
    expect(busqueda.request.params.get('pagina')).toBe('0');
    busqueda.flush(pagina([pendienteDeEjemplo()], 80));

    pantalla.paginar({ pagina: 1, porPagina: 25 });
    const segunda = peticionPendientes();
    expect(segunda.request.params.get('pagina')).toBe('1');
    expect(segunda.request.params.get('por_pagina')).toBe('25');
    expect(segunda.request.params.get('q')).toBe('perez');
    segunda.flush(pagina([], 80, 1));
    expect(pantalla.pagina()).toBe(1);
  });

  it('si la lista no carga lo dice y deja reintentar', () => {
    fixture = TestBed.createComponent(EjecucionBonos);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    peticionPendientes().error(new ProgressEvent('error'), { status: 0 });
    fixture.detectChanges();
    expect(texto()).toContain('No hay conexión con el servidor');
    pantalla.cargarPendientes();
    peticionPendientes().flush(pagina([]));
    fixture.detectChanges();
    expect(pantalla.errorPendientes()).toBeNull();
  });

  it('con el número de autorización muestra lo autorizado y deja el valor real VACÍO para digitarlo', () => {
    crear();
    cargarAutorizacion();
    const t = texto();
    expect(t).toContain('Autorización MER-261111-0007');
    expect(t).toContain('ANA MARIA PEREZ GOMEZ');
    expect(t).toContain('$ 150.000');
    expect(campo('eb-valor').value).toBe('');
    expect(pantalla.diferencia()).toBeNull();
    expect(pantalla.puedeEjecutar()).toBeFalse();
  });

  it('Enter + Enter no ejecuta por el total: sin digitar el valor real no manda nada', async () => {
    crear();
    cargarAutorizacion();
    await pantalla.ejecutar();
    http.expectNone(URL_EJECUTAR);
    expect(pantalla.errorValor()).toBe('Escribe el valor real de la compra.');
    // Si de verdad compró todo, se dice con un botón, no por omisión.
    const todo = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'))
      .find(b => b.textContent?.includes('Compró todo lo autorizado')) as HTMLButtonElement;
    todo.click();
    fixture.detectChanges();
    expect(pantalla.valor()).toBe(150000);
    expect(pantalla.puedeEjecutar()).toBeTrue();
  });

  it('lee bien un valor pegado con decimales: «120.000,00» son 120.000, no doce millones', () => {
    crear();
    cargarAutorizacion();
    escribirValor('120.000,00');
    expect(pantalla.valor()).toBe(120000);
    expect(pantalla.diferencia()).toBe(30000);
    expect(texto()).toContain('Sin centavos: se toma $ 120.000');
  });

  it('teclear «4800,00» tecla a tecla ejecuta por 4.800, no por 480.000 (era el motivo del ROJO)', async () => {
    crear();
    cargarAutorizacion();
    const c = campo('eb-valor');
    for (const tecla of '4800,00') {
      c.value += tecla;
      c.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    expect(c.value).toBe('4800,00');                           // el campo no se reescribe mientras se teclea
    expect(pantalla.valor()).toBe(4800);
    expect(texto()).toContain('Ejecutar por $ 4.800');
    c.dispatchEvent(new Event('blur'));
    expect(c.value).toBe('4.800');                             // al salir queda exactamente lo que se envía

    const envio = pantalla.ejecutar();
    await microtareas();
    const req = http.expectOne(URL_EJECUTAR);
    expect(req.request.body.valor_real).toBe(4800);
    req.flush({
      ok: true, id: 1, codigo_ejecucion: 'EJE-1', estado: 'EJECUTADA', monto_autorizado: 150000, monto_ejecutado: 4800,
      diferencia: -145200, exceso: 0, ejecutado_por: 'laura@tuapo.co', ejecutado_en: '2026-11-11T16:00:00Z',
    });
    await envio;
    peticionPendientes().flush(pagina([]));
  });

  it('con «100000.00» (punto decimal) tecleado tampoco se multiplica', () => {
    crear();
    cargarAutorizacion();
    const c = campo('eb-valor');
    for (const tecla of '100000.00') {
      c.value += tecla;
      c.dispatchEvent(new Event('input'));
    }
    expect(pantalla.valor()).toBe(100000);
  });

  it('elegir una fila de la lista vuelve a preguntar al servidor por esa autorización', () => {
    crear();
    pantalla.elegirPendiente(pendienteDeEjemplo({ codigo_autorizacion: 'MER-261111-0009' }));
    http.expectOne(URL_DETALLE('MER-261111-0009')).flush(detalleDeEjecucion());
    fixture.detectChanges();
    expect(pantalla.detalle()).not.toBeNull();
    expect(pantalla.codigoTexto()).toBe('MER-261111-0009');
  });

  it('con un valor menor muestra lo que sobra y ejecuta por el valor real', async () => {
    crear();
    cargarAutorizacion();
    escribirValor('120000');
    expect(pantalla.diferencia()).toBe(30000);
    expect(texto()).toContain('Sobran $ 30.000');
    expect(pantalla.observacionObligatoria()).toBeFalse();

    campo('eb-factura').value = 'F-778';
    campo('eb-factura').dispatchEvent(new Event('input'));

    const envio = pantalla.ejecutar();
    await microtareas();
    const req = http.expectOne(URL_EJECUTAR);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      codigo_autorizacion: 'MER-261111-0007', valor_real: 120000, observacion: null, numero_factura: 'F-778', sede: 'SOACHA',
      clave_idempotencia: jasmine.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    });
    req.flush({
      ok: true, id: 10000700, codigo_ejecucion: 'EJE-261111-0003', estado: 'EJECUTADA', monto_autorizado: 150000,
      monto_ejecutado: 120000, diferencia: -30000, exceso: 0, ejecutado_por: 'Laura Gómez', ejecutado_en: '2026-11-11T16:00:00Z',
    });
    await envio;
    // La lista se vuelve a pedir: ese bono ya no está pendiente.
    peticionPendientes().flush(pagina([]));
    fixture.detectChanges();

    const t = texto();
    expect(t).toContain('Bono ejecutado');
    // R4-T6: el código de ejecución que se muestra es la autorización + «-EJ», nunca otro consecutivo.
    expect(t).toContain('MER-261111-0007-EJ');
    expect(t).not.toContain('EJE-261111-0003');
    expect(t).toContain('$ 120.000');
    expect(t).toContain('$ 30.000 sin usar');                 // sale de los dos montos, no del signo de `diferencia`
    expect(t).toContain('Ejecutar otro bono');
    expect(pantalla.detalle()).toBeNull();
    // La oficina que se sugiere es la de la autorización.
    expect(sede.oficinaParaRegistrar).toHaveBeenCalledWith(jasmine.objectContaining({ sugerida: 'SOACHA' }));
  });

  it('si el servidor no permite exceso, lo explica y no deja ejecutar por encima de lo autorizado', () => {
    crear();
    cargarAutorizacion({ permite_exceso: false });
    expect(texto()).toContain('Por ahora no se puede ejecutar por encima de lo autorizado');
    escribirValor('160000');
    expect(pantalla.exceso()).toBe(10000);
    expect(pantalla.errorValor()).toContain('No se puede ejecutar por encima de lo autorizado ($ 150.000)');
    expect(pantalla.puedeEjecutar()).toBeFalse();
  });

  it('con exceso permitido pide observación y muestra el máximo ejecutable', async () => {
    crear();
    cargarAutorizacion({ permite_exceso: true, maximo_ejecutable: 200000, cupo_disponible: 50000 });
    escribirValor('180000');
    expect(pantalla.exceso()).toBe(30000);
    expect(pantalla.errorValor()).toBeNull();
    expect(pantalla.observacionObligatoria()).toBeTrue();
    expect(pantalla.puedeEjecutar()).toBeFalse();
    const t = texto();
    expect(t).toContain('$ 30.000');
    expect(t).toContain('Máximo ejecutable');
    expect(t).toContain('$ 200.000');

    // Sin observación, Enter no manda nada.
    await pantalla.ejecutar();
    http.expectNone(URL_EJECUTAR);

    campo('eb-observacion').value = 'Llevó además un mercado para la mamá';
    campo('eb-observacion').dispatchEvent(new Event('input'));
    expect(pantalla.puedeEjecutar()).toBeTrue();

    const envio = pantalla.ejecutar();
    await microtareas();
    const req = http.expectOne(URL_EJECUTAR);
    expect(req.request.body.valor_real).toBe(180000);
    expect(req.request.body.observacion).toBe('Llevó además un mercado para la mamá');
    req.flush({
      ok: true, id: 1, codigo_ejecucion: 'EJE-1', estado: 'EJECUTADA', monto_autorizado: 150000, monto_ejecutado: 180000,
      diferencia: 30000, exceso: 30000, ejecutado_por: 'Laura Gómez', ejecutado_en: '2026-11-11T16:00:00Z',
    });
    await envio;
    peticionPendientes().flush(pagina([]));
    fixture.detectChanges();
    expect(texto()).toContain('por encima de lo autorizado');
  });

  it('por encima del máximo ejecutable no deja, salvo que el rol pueda pasar del cupo', () => {
    crear();
    cargarAutorizacion({ permite_exceso: true, maximo_ejecutable: 200000, puede_exceder_cupo: false });
    escribirValor('250000');
    expect(pantalla.errorValor()).toContain('Lo máximo que se puede ejecutar es $ 200.000');
    expect(pantalla.puedeEjecutar()).toBeFalse();

    cargarAutorizacion({ permite_exceso: true, maximo_ejecutable: 200000, puede_exceder_cupo: true });
    escribirValor('250000');
    expect(pantalla.errorValor()).toBeNull();
    expect(pantalla.pasaDelCupoPorRol()).toBeTrue();
    expect(texto()).toContain('Pasa del cupo de la persona');
  });

  it('explica con claridad cuando el bono ya fue ejecutado, anulado o está vencido', () => {
    crear();
    const casos: [string, string, string][] = [
      ['YA_EJECUTADA', 'Ese bono ya fue ejecutado', 'Se ejecutó el 10/11/2026 en FONTIBON.'],
      ['ANULADA', 'Esa autorización está anulada', 'La anuló tesorería el 09/11/2026.'],
      ['VENCIDA', 'Esa autorización está vencida', 'Venció el 01/11/2026.'],
    ];
    for (const [codigo, titulo, mensaje] of casos) {
      campo('eb-codigo').value = 'MER-1';
      campo('eb-codigo').dispatchEvent(new Event('input'));
      pantalla.buscarPorCodigo();
      http.expectOne(URL_DETALLE('MER-1')).flush({ ok: false, codigo, error: mensaje }, { status: 409, statusText: 'Conflict' });
      fixture.detectChanges();
      expect(texto()).withContext(codigo).toContain(titulo);
      expect(texto()).withContext(codigo).toContain(mensaje);
      expect(pantalla.detalle()).toBeNull();
    }
  });

  it('R4-T6: buscar un bono ya ejecutado (por su código -EJ o el viejo del escritorio) muestra el ÚNICO código de ejecución', () => {
    crear();
    campo('eb-codigo').value = 'CAHVHI6YCY';
    campo('eb-codigo').dispatchEvent(new Event('input'));
    pantalla.buscarPorCodigo();
    http.expectOne(URL_DETALLE('CAHVHI6YCY')).flush({
      ok: false, codigo: 'YA_EJECUTADA', error: 'Esta autorización ya fue ejecutada.',
      codigo_autorizacion: '1Q1RFTJNE6', codigo_ejecucion: '1Q1RFTJNE6-EJ', codigo_ejecucion_interno: 'CAHVHI6YCY',
      ejecutado_por: 'cajera.soacha@ejemplo.invalid',
    }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(texto()).toContain('Ejecución 1Q1RFTJNE6-EJ');
    expect(texto()).toContain('cajera.soacha@ejemplo.invalid');
    expect(texto()).not.toContain('Ejecución CAHVHI6YCY');
  });

  it('un número que no existe (404) se dice como tal', () => {
    crear();
    campo('eb-codigo').value = 'NO-EXISTE';
    campo('eb-codigo').dispatchEvent(new Event('input'));
    pantalla.buscarPorCodigo();
    http.expectOne(URL_DETALLE('NO-EXISTE')).flush(
      { ok: false, codigo: 'AUTORIZACION_NO_EXISTE', error: 'No hay ninguna autorización con el número NO-EXISTE.' },
      { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    expect(texto()).toContain('No existe una autorización con ese número');
    expect(texto()).toContain('No hay ninguna autorización con el número NO-EXISTE.');
  });

  it('429 al buscar un número (límite de consultas, L-T-AUD): lo dice con los minutos y no muestra datos', () => {
    crear();
    campo('eb-codigo').value = 'MER-261111-0001';
    campo('eb-codigo').dispatchEvent(new Event('input'));
    pantalla.buscarPorCodigo();
    http.expectOne(URL_DETALLE('MER-261111-0001')).flush(
      { ok: false, codigo: 'DEMASIADAS_CONSULTAS', error: 'Límite.', reintentar_en_minutos: 9 },
      { status: 429, statusText: 'Too Many Requests' });
    fixture.detectChanges();
    expect(texto()).toContain('Hiciste muchas consultas seguidas');
    expect(texto()).toContain('Intenta de nuevo en 9 minutos.');
    expect(pantalla.detalle()).toBeNull();
  });

  it('muestra el rechazo del servidor al ejecutar (exceso que supera el cupo) y ofrece el máximo', async () => {
    crear();
    cargarAutorizacion({ permite_exceso: true, maximo_ejecutable: 200000 });
    escribirValor('190000');
    campo('eb-observacion').value = 'Compra adicional';
    campo('eb-observacion').dispatchEvent(new Event('input'));

    const envio = pantalla.ejecutar();
    await microtareas();
    http.expectOne(URL_EJECUTAR).flush(
      { ok: false, codigo: 'EXCESO_SUPERA_CUPO', error: 'El exceso supera el cupo que le queda a la persona.', maximo_ejecutable: 170000 },
      { status: 409, statusText: 'Conflict' });
    await envio;
    fixture.detectChanges();

    expect(pantalla.rechazo()?.codigo).toBe('EXCESO_SUPERA_CUPO');
    expect(pantalla.maximoDelRechazo()).toBe(170000);
    const t = texto();
    expect(t).toContain('El valor supera el cupo de la persona');
    expect(t).toContain('El exceso supera el cupo que le queda a la persona.');
    expect(t).toContain('Usar el máximo: $ 170.000');
    expect(pantalla.hecha()).toBeNull();
  });

  it('doble clic o Enter repetido ejecuta UNA sola vez', async () => {
    crear();
    cargarAutorizacion();
    escribirValor('150000');
    const a = pantalla.ejecutar();
    const b = pantalla.ejecutar();
    await microtareas();
    const peticiones = http.match(URL_EJECUTAR);
    expect(peticiones.length).toBe(1);
    peticiones[0].flush({
      ok: true, id: 1, codigo_ejecucion: 'EJE-1', estado: 'EJECUTADA', monto_autorizado: 150000, monto_ejecutado: 150000,
      diferencia: 0, exceso: 0, ejecutado_por: 'Laura Gómez', ejecutado_en: '2026-11-11T16:00:00Z',
    });
    await Promise.all([a, b]);
    peticionPendientes().flush(pagina([]));
  });

  it('sin conexión NO hay ejecutado falso: se ve el error', async () => {
    crear();
    cargarAutorizacion();
    escribirValor('150000');
    const envio = pantalla.ejecutar();
    await microtareas();
    http.expectOne(URL_EJECUTAR).error(new ProgressEvent('error'), { status: 0 });
    await envio;
    // Resultado incierto: la pantalla pregunta sola al servidor cómo quedó ESE bono (y recarga la lista).
    expect(pantalla.comprobando()).toBeTrue();
    expect(pantalla.puedeEjecutar()).toBeFalse();
    http.expectOne(URL_DETALLE('MER-261111-0007')).flush(
      { ok: false, codigo: 'YA_EJECUTADA', error: 'Ese bono ya se ejecutó hoy por $150.000.' }, { status: 409, statusText: 'Conflict' });
    peticionPendientes().error(new ProgressEvent('error'), { status: 0 });
    fixture.detectChanges();
    expect(pantalla.hecha()).toBeNull();
    expect(pantalla.rechazo()?.sinConexion).toBeTrue();
    expect(texto()).toContain('Comprobado: Ese bono ya se ejecutó hoy por $150.000.');
    expect(texto()).toContain('No se sabe si quedó ejecutado');
    expect(texto()).toContain('No llegó una respuesta clara del servidor');
    expect(texto()).not.toContain('Bono ejecutado');
  });

  it('dice qué rango de días trae la lista (por defecto, los últimos 30)', () => {
    fixture = TestBed.createComponent(EjecucionBonos);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    peticionPendientes().flush({ ...pagina([pendienteDeEjemplo()]), desde: '2026-10-12', hasta: '2026-11-11' });
    fixture.detectChanges();
    expect(texto()).toContain('autorizados del 12/10/2026 al 11/11/2026');
  });

  it('marca en la lista los bonos autorizados en el escritorio', () => {
    crear([pendienteDeEjemplo({ creada_en_escritorio: true }), pendienteDeEjemplo({ id: 2, codigo_autorizacion: 'MER-2', creada_en_escritorio: false })]);
    const origen = pantalla.columnas.find(c => c.id === 'origen')!;
    expect(origen.badge!(pantalla.pendientes()[0])?.texto).toBe('Autorizada en el escritorio');
    expect(origen.badge!(pantalla.pendientes()[1])?.texto).toBe('Autorizada en la web');
  });

  it('al ejecutar un bono del escritorio avisa antes de confirmar, y «Volver» no ejecuta nada', async () => {
    const confirmar = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: false } as any);
    crear();
    cargarAutorizacion({ autorizacion: { ...pendienteDeEjemplo({ creada_en_escritorio: true }), estado: 'PENDIENTE' } });
    // El aviso está a la vista desde que se carga la autorización.
    expect(texto()).toContain('Autorizada en el escritorio');
    expect(texto()).toContain('no lo entregues también allá');
    escribirValor('150000');

    await pantalla.ejecutar();
    expect(confirmar).toHaveBeenCalledTimes(1);
    expect((confirmar.calls.mostRecent().args[0] as any).text).toBe(AVISO_BONO_DEL_ESCRITORIO);
    http.expectNone(URL_EJECUTAR);
    expect(pantalla.ejecutando()).toBeFalse();

    confirmar.and.resolveTo({ isConfirmed: true } as any);
    const envio = pantalla.ejecutar();
    await microtareas();
    http.expectOne(URL_EJECUTAR).flush({
      ok: true, id: 1, codigo_autorizacion: 'MER-261111-0007', codigo_ejecucion: 'EJE-261111-0001', estado: 'EJECUTADA',
      numero_documento: '1099999001', monto_autorizado: 150000, monto_ejecutado: 150000, diferencia: 0, exceso: 0,
      con_excepcion_de_rol: false, ejecutado_por: 'laura@tuapo.co', ejecutado_en: '2026-11-11T16:00:00Z', creada_en_escritorio: true,
    });
    await envio;
    peticionPendientes().flush(pagina([]));
    fixture.detectChanges();
    expect(texto()).toContain('MER-261111-0007-EJ');
    expect(texto()).not.toContain('EJE-261111-0001');
    expect(texto()).toContain('No lo entregues también en el escritorio');
  });

  it('un bono autorizado en la web se ejecuta sin esa confirmación', async () => {
    const confirmar = spyOn(Swal, 'fire');
    crear();
    cargarAutorizacion({ autorizacion: { ...pendienteDeEjemplo({ creada_en_escritorio: false }), estado: 'PENDIENTE' } });
    expect(texto()).not.toContain('Autorizada en el escritorio');
    escribirValor('150000');
    let avisos = 0;
    pantalla.operacionHecha.subscribe(() => avisos++);
    const envio = pantalla.ejecutar();
    await microtareas();
    http.expectOne(URL_EJECUTAR).flush({
      ok: true, id: 1, codigo_ejecucion: 'EJE-1', estado: 'EJECUTADA', monto_autorizado: 150000, monto_ejecutado: 150000,
      diferencia: 0, exceso: 0, ejecutado_por: 'laura@tuapo.co', ejecutado_en: '2026-11-11T16:00:00Z',
    });
    await envio;
    peticionPendientes().flush(pagina([]));
    expect(confirmar).not.toHaveBeenCalled();
    expect(avisos).toBe(1);                                    // la pantalla que la contiene refresca su mini tablero
  });

  it('el número de una calamidad o de un «Dinero» se explica: no es un bono de mercado', () => {
    crear();
    campo('eb-codigo').value = 'CAL-261111-0001';
    campo('eb-codigo').dispatchEvent(new Event('input'));
    pantalla.buscarPorCodigo();
    http.expectOne(URL_DETALLE('CAL-261111-0001')).flush(
      { ok: false, codigo: 'TIPO_NO_EJECUTABLE', error: 'Esa autorización es un préstamo por calamidad: no se ejecuta como bono.' },
      { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(texto()).toContain('Ese número no es de un bono de mercado');
    expect(texto()).toContain('Esa autorización es un préstamo por calamidad: no se ejecuta como bono.');
  });

  it('«Ejecutar otro bono» deja la pantalla lista para el siguiente número', () => {
    crear();
    cargarAutorizacion();
    pantalla.otro();
    fixture.detectChanges();
    expect(pantalla.detalle()).toBeNull();
    expect(pantalla.codigoTexto()).toBe('');
    expect(campo('eb-codigo').value).toBe('');
    expect(campo('eb-valor')).toBeNull();
  });

  it('con la ejecución en vuelo no deja cargar otro bono ni cancelar', async () => {
    crear();
    cargarAutorizacion();
    escribirValor('150000');
    const envio = pantalla.ejecutar();
    await microtareas();
    fixture.detectChanges();
    const peticion = http.expectOne(URL_EJECUTAR);

    pantalla.elegirPendiente(pendienteDeEjemplo({ codigo_autorizacion: 'MER-261111-0099' }));
    pantalla.otro();
    http.expectNone(URL_DETALLE('MER-261111-0099'));
    expect(pantalla.detalle()?.autorizacion.codigo_autorizacion).toBe('MER-261111-0007');
    const cancelar = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'))
      .find(b => b.textContent?.trim() === 'Cancelar') as HTMLButtonElement;
    expect(cancelar.disabled).toBeTrue();

    peticion.flush({
      ok: true, id: 1, codigo_ejecucion: 'EJE-261111-0001', estado: 'EJECUTADA', monto_autorizado: 150000, monto_ejecutado: 150000,
      diferencia: 0, exceso: 0, ejecutado_por: 'laura@tuapo.co', ejecutado_en: '2026-11-11T16:00:00Z',
    });
    await envio;
    peticionPendientes().flush(pagina([]));
    expect(pantalla.hechaDe()?.codigo).toBe('MER-261111-0007');
  });

  it('un 2xx sin cuerpo no es «ejecutado»: comprueba con el servidor y, si sigue pendiente, deja reintentar con la misma clave', async () => {
    crear();
    cargarAutorizacion();
    escribirValor('150000');
    let envio = pantalla.ejecutar();
    await microtareas();
    const primero = http.expectOne(URL_EJECUTAR);
    const clave = primero.request.body.clave_idempotencia;
    primero.flush(null);
    await envio;
    http.expectOne(URL_DETALLE('MER-261111-0007')).flush(detalleDeEjecucion());   // sigue pendiente
    peticionPendientes().flush(pagina([pendienteDeEjemplo()]));
    fixture.detectChanges();
    expect(pantalla.hecha()).toBeNull();
    expect(texto()).toContain('No se sabe si quedó ejecutado');
    expect(texto()).toContain('Comprobado: el bono sigue pendiente, no se ejecutó.');
    expect(texto()).not.toContain('Bono ejecutado');

    envio = pantalla.ejecutar();
    await microtareas();
    const reintento = http.expectOne(URL_EJECUTAR);
    expect(reintento.request.body.clave_idempotencia).toBe(clave);
    reintento.flush({
      ok: true, id: 1, codigo_ejecucion: 'EJE-1', estado: 'EJECUTADA', monto_autorizado: 150000, monto_ejecutado: 150000,
      diferencia: 0, exceso: 0, ejecutado_por: 'laura@tuapo.co', ejecutado_en: '2026-11-11T16:00:00Z',
    });
    await envio;
    peticionPendientes().flush(pagina([]));
  });

  it('con la ejecución en vuelo los campos quedan apagados (nadie cambia el valor a mitad de camino)', async () => {
    crear();
    cargarAutorizacion();
    escribirValor('150000');
    const envio = pantalla.ejecutar();
    await microtareas();
    fixture.detectChanges();
    const campos = (fixture.nativeElement as HTMLElement).querySelector('fieldset.autz-campos') as HTMLFieldSetElement;
    expect(campos.disabled).toBeTrue();
    expect(pantalla.enVuelo()).toBeTrue();
    http.expectOne(URL_EJECUTAR).flush({
      ok: true, id: 1, codigo_ejecucion: 'EJE-1', estado: 'EJECUTADA', monto_autorizado: 150000, monto_ejecutado: 150000,
      diferencia: 0, exceso: 0, ejecutado_por: 'laura@tuapo.co', ejecutado_en: '2026-11-11T16:00:00Z',
    });
    await envio;
    peticionPendientes().flush(pagina([]));
    expect(pantalla.enVuelo()).toBeFalse();
  });

  it('si tampoco se puede comprobar, el bono no se suelta ni se reintenta hasta comprobarlo', async () => {
    crear();
    cargarAutorizacion();
    escribirValor('150000');
    const envio = pantalla.ejecutar();
    await microtareas();
    http.expectOne(URL_EJECUTAR).flush('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' });
    await envio;
    // La comprobación automática tampoco tiene respuesta.
    http.expectOne(URL_DETALLE('MER-261111-0007')).error(new ProgressEvent('error'), { status: 0 });
    peticionPendientes().flush(pagina([]));
    fixture.detectChanges();
    expect(pantalla.sinResolver()).toBeTrue();
    expect(pantalla.enVuelo()).toBeTrue();                     // no deja salir de la pantalla ni cambiar de pestaña
    expect(pantalla.puedeEjecutar()).toBeFalse();
    expect(texto()).toContain('Tampoco se pudo comprobar con el servidor');
    pantalla.otro();
    pantalla.elegirPendiente(pendienteDeEjemplo({ codigo_autorizacion: 'MER-261111-0099' }));
    http.expectNone(URL_DETALLE('MER-261111-0099'));
    expect(pantalla.detalle()?.autorizacion.codigo_autorizacion).toBe('MER-261111-0007');

    // Se vuelve a comprobar y ahora sí responde: ya estaba ejecutado → se sabe, y no se puede repetir.
    pantalla.volverAComprobar();
    http.expectOne(URL_DETALLE('MER-261111-0007')).flush(
      { ok: false, codigo: 'YA_EJECUTADA', error: 'Ese bono ya se ejecutó.' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(pantalla.sinResolver()).toBeFalse();
    expect(pantalla.comprobadoCerrado()).toBeTrue();
    expect(pantalla.puedeEjecutar()).toBeFalse();
    expect(texto()).toContain('Comprobado: Ese bono ya se ejecutó.');
    expect(pantalla.enVuelo()).toBeFalse();
    pantalla.otro();
    expect(pantalla.detalle()).toBeNull();
  });

  it('con el exceso encendido, un 409 RECHAZADA_POR_REGLAS se explica con sus reglas y el valor digitado no se toca', async () => {
    crear();
    cargarAutorizacion({ permite_exceso: true, maximo_ejecutable: 200000, cupo_disponible: 50000 });
    escribirValor('190000');
    campo('eb-observacion').value = 'Llevó también útiles escolares';
    campo('eb-observacion').dispatchEvent(new Event('input'));
    const envio = pantalla.ejecutar();
    await microtareas();
    http.expectOne(URL_EJECUTAR).flush({
      ok: false, codigo: 'RECHAZADA_POR_REGLAS', error: 'La persona no cumple las condiciones para ese valor.',
      reglas_incumplidas: [{ codigo: 'MERCADO_ESTADO_PERSONA', nombre: 'Persona activa', mensaje: 'Está bloqueada desde ayer.' }],
    }, { status: 409, statusText: 'Conflict' });
    await envio;
    fixture.detectChanges();
    const t = texto();
    expect(t).toContain('Las reglas no permiten ejecutar este valor');
    expect(t).toContain('La persona no cumple las condiciones para ese valor.');
    expect(t).toContain('Persona activa');
    expect(t).toContain('Está bloqueada desde ayer.');
    expect(pantalla.valor()).toBe(190000);                      // el monto que digitó la cajera sigue igual
    expect(pantalla.hecha()).toBeNull();
  });

  it('con el exceso encendido, OBSERVACION_REQUERIDA del servidor se muestra con su título', async () => {
    crear();
    cargarAutorizacion({ permite_exceso: true, maximo_ejecutable: 200000 });
    escribirValor('180000');
    campo('eb-observacion').value = 'Compra mayor';
    campo('eb-observacion').dispatchEvent(new Event('input'));
    const envio = pantalla.ejecutar();
    await microtareas();
    http.expectOne(URL_EJECUTAR).flush(
      { ok: false, codigo: 'OBSERVACION_REQUERIDA', error: 'Explica por qué la compra fue mayor (mínimo 10 letras).' },
      { status: 400, statusText: 'Bad Request' });
    await envio;
    fixture.detectChanges();
    expect(texto()).toContain('Falta la observación');
    expect(texto()).toContain('Explica por qué la compra fue mayor (mínimo 10 letras).');
    expect(pantalla.valor()).toBe(180000);
  });

  describe('Ajuste 4 (ROJO de las 13:11)', () => {
    const exito = (monto: number, extra: Record<string, unknown> = {}) => ({
      ok: true, id: 1, codigo_autorizacion: 'MER-261111-0007', codigo_ejecucion: 'EJE-261111-0001', estado: 'EJECUTADA',
      monto_autorizado: 150000, monto_ejecutado: monto, diferencia: monto - 150000, exceso: Math.max(0, monto - 150000),
      ejecutado_por: 'laura@tuapo.co', ejecutado_en: '2026-11-12T16:00:00Z', ...extra,
    });

    it('«Compró todo lo autorizado» pone 150.000 aunque el foco dispare en el acto (escenario del ROJO: se ejecutaba por 80.000)', async () => {
      crear();
      cargarAutorizacion();
      escribirValor('80000');
      const todo = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'))
        .find(b => b.textContent?.includes('Compró todo lo autorizado')) as HTMLButtonElement;
      todo.click();
      campo('eb-valor').dispatchEvent(new Event('focus'));    // en el navegador `focus()` lo dispara antes de repintar
      fixture.detectChanges();
      expect(pantalla.valor()).toBe(150000);
      expect(campo('eb-valor').value).toBe('150000');
      const envio = pantalla.ejecutar();
      await microtareas();
      const req = http.expectOne(URL_EJECUTAR);
      expect(req.request.body.valor_real).toBe(150000);
      req.flush(exito(150000));
      await envio;
      peticionPendientes().flush(pagina([]));
    });

    it('un valor que no se entiende (signo, letras, formato) se marca y no se ejecuta', async () => {
      crear();
      cargarAutorizacion();
      for (const malo of ['-5000', '1e5', '1,500.00', '4800.000']) {
        escribirValor(malo);
        expect(pantalla.valor()).withContext(malo).toBeNull();
        expect(pantalla.errorValor()).withContext(malo).not.toBeNull();
        expect(pantalla.puedeEjecutar()).withContext(malo).toBeFalse();
      }
      await pantalla.ejecutar();
      http.expectNone(URL_EJECUTAR);
    });

    it('un 2xx que no cuadra con lo enviado (otro valor ejecutado) es incierto: se comprueba el bono antes de nada', async () => {
      crear();
      cargarAutorizacion();
      escribirValor('120000');
      const envio = pantalla.ejecutar();
      await microtareas();
      http.expectOne(URL_EJECUTAR).flush(exito(150000));       // el servidor dice otro valor
      await envio;
      expect(pantalla.hecha()).toBeNull();
      expect(pantalla.comprobando()).toBeTrue();
      http.expectOne(URL_DETALLE('MER-261111-0007')).flush(
        { ok: false, codigo: 'YA_EJECUTADA', error: 'Ese bono ya se ejecutó por $150.000.' }, { status: 409, statusText: 'Conflict' });
      peticionPendientes().flush(pagina([]));
      fixture.detectChanges();
      expect(texto()).toContain('Comprobado: Ese bono ya se ejecutó por $150.000.');
    });

    it('409 CLAVE_IDEMPOTENCIA_REUTILIZADA: dice que ya hay una operación con esa clave y comprueba el bono', async () => {
      crear();
      cargarAutorizacion();
      escribirValor('150000');
      let envio = pantalla.ejecutar();
      await microtareas();
      const primero = http.expectOne(URL_EJECUTAR);
      const clave = primero.request.body.clave_idempotencia;
      primero.flush({ ok: false, codigo: 'CLAVE_IDEMPOTENCIA_REUTILIZADA', error: 'Esa clave ya se usó.' }, { status: 409, statusText: 'Conflict' });
      await envio;
      http.expectOne(URL_DETALLE('MER-261111-0007')).flush(detalleDeEjecucion());   // sigue pendiente
      fixture.detectChanges();
      expect(texto()).toContain('Ya hay una operación registrada con esa clave');
      expect(texto()).toContain('Comprobado: el bono sigue pendiente');
      envio = pantalla.ejecutar();
      await microtareas();
      const otro = http.expectOne(URL_EJECUTAR);
      expect(otro.request.body.clave_idempotencia).not.toBe(clave);
      otro.flush(exito(150000, { repetida: true }));
      await envio;
      peticionPendientes().flush(pagina([]));
      fixture.detectChanges();
      expect(texto()).toContain('Este mismo envío ya estaba registrado: no se ejecutó dos veces.');
    });

    it('con la ejecución en vuelo, teclear no cambia lo que se va a enviar', async () => {
      crear();
      cargarAutorizacion();
      escribirValor('150000');
      const envio = pantalla.ejecutar();
      await microtareas();
      escribirValor('990000');
      expect(pantalla.valor()).toBe(150000);
      http.expectOne(URL_EJECUTAR).flush(exito(150000));
      await envio;
      peticionPendientes().flush(pagina([]));
    });
  });

  // ── Bonos vencidos (Nathalia, 12-nov: se vencen y las cajeras entregan sin marcar) ──
  describe('bonos vencidos y entrega tardía', () => {
    const VENCIDA_LEGALIZABLE = {
      ok: false, codigo: 'VENCIDA', error: 'Autorización vencida: es del 2026-11-01 y un bono vence a los 5 días sin reclamar. Pide una nueva.',
      vence_en: '2026-11-06T15:00:00Z', puede_legalizar: true,
      autorizacion: {
        id: 77, codigo_autorizacion: 'MER-261101-0003', numero_documento: '1099999001', nombre: 'ANA MARIA PEREZ GOMEZ',
        monto_autorizado: 150000, cuotas: 2, autorizado_en: '2026-11-01T15:00:00Z', autorizado_por: 'Laura Gómez', sede_autorizacion: 'SOACHA',
      },
    };
    const buscarVencida = (cuerpo: Record<string, unknown> = VENCIDA_LEGALIZABLE, codigo = 'MER-261101-0003') => {
      campo('eb-codigo').value = codigo;
      campo('eb-codigo').dispatchEvent(new Event('input'));
      pantalla.buscarPorCodigo();
      http.expectOne(URL_DETALLE(codigo)).flush(cuerpo, { status: 409, statusText: 'Conflict' });
      fixture.detectChanges();
    };
    const botonLegalizar = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'))
      .find(b => b.textContent?.includes('Registrar entrega tardía')) ?? null;

    it('una vencida muestra el 409 del servidor («pide una nueva») y, sin `puede_legalizar`, nada más', () => {
      crear();
      buscarVencida({ ...VENCIDA_LEGALIZABLE, puede_legalizar: false });
      expect(texto()).toContain('Esa autorización está vencida');
      expect(texto()).toContain('Pide una nueva.');
      expect(pantalla.puedeLegalizarBusqueda()).toBeFalse();
      expect(botonLegalizar()).toBeNull();
      // Tampoco si el servidor no dice nada.
      const sinMarca: Record<string, unknown> = { ...VENCIDA_LEGALIZABLE };
      delete sinMarca['puede_legalizar'];
      buscarVencida(sinMarca);
      expect(botonLegalizar()).toBeNull();
      expect(pantalla.detalle()).toBeNull();
    });

    it('con `puede_legalizar` registra la entrega tardía: observación obligatoria, valor ≤ autorizado y `legalizar_vencida`', async () => {
      crear();
      buscarVencida();
      expect(pantalla.puedeLegalizarBusqueda()).toBeTrue();
      botonLegalizar()!.click();
      fixture.detectChanges();
      expect(pantalla.legalizando()).toBeTrue();
      expect(texto()).toContain('Entrega tardía de un bono vencido');
      expect(texto()).toContain('ANA MARIA PEREZ GOMEZ');
      expect(pantalla.observacionObligatoria()).toBeTrue();

      escribirValor('200000');
      expect(pantalla.errorValor()).toContain('No se puede ejecutar por encima de lo autorizado');
      escribirValor('120000');
      expect(pantalla.errorValor()).toBeNull();
      expect(pantalla.puedeEjecutar()).toBeFalse();              // falta la observación
      pantalla.observacion.set('Se entregó el 3-nov en Soacha; la cajera no lo marcó');
      fixture.detectChanges();
      expect(pantalla.puedeEjecutar()).toBeTrue();
      expect(texto()).toContain('Registrar entrega tardía por $ 120.000');

      const envio = pantalla.ejecutar();
      await microtareas();
      const req = http.expectOne(URL_EJECUTAR);
      expect(req.request.body).toEqual(jasmine.objectContaining({
        codigo_autorizacion: 'MER-261101-0003', valor_real: 120000, legalizar_vencida: true,
        observacion: 'Se entregó el 3-nov en Soacha; la cajera no lo marcó',
      }));
      expect(req.request.body.clave_idempotencia).toBeTruthy();
      req.flush({
        ok: true, id: 77, codigo_autorizacion: 'MER-261101-0003', codigo_ejecucion: 'EJE-261112-0009', estado: 'EJECUTADA',
        monto_autorizado: 150000, monto_ejecutado: 120000, diferencia: -30000, exceso: 0,
        ejecutado_por: 'Nathalia Ovalle', ejecutado_en: '2026-11-12T23:00:00Z',
        legalizacion_tardia: true, estado_anterior: 'PENDIENTE', sobregiro_por_legalizacion: false, cupo_disponible_antes: 200000,
      });
      await envio;
      peticionPendientes().flush(pagina([]));
      fixture.detectChanges();
      expect(texto()).toContain('Entrega tardía registrada');
      expect(pantalla.legalizando()).toBeFalse();
      pantalla.otro();
      expect(pantalla.hechaLegalizada()).toBeFalse();
    });

    it('una ejecución normal NO lleva `legalizar_vencida`, y buscar otro número sale del modo entrega tardía', async () => {
      crear();
      buscarVencida();
      botonLegalizar()!.click();
      fixture.detectChanges();
      expect(pantalla.legalizando()).toBeTrue();
      cargarAutorizacion();
      expect(pantalla.legalizando()).toBeFalse();
      escribirValor('150000');
      const envio = pantalla.ejecutar();
      await microtareas();
      const req = http.expectOne(URL_EJECUTAR);
      expect(req.request.body.legalizar_vencida).toBeUndefined();
      req.flush({ ok: true, id: 1, codigo_ejecucion: 'EJE-1', estado: 'EJECUTADA', monto_autorizado: 150000, monto_ejecutado: 150000,
        diferencia: 0, exceso: 0, ejecutado_por: 'x', ejecutado_en: '2026-11-12T23:00:00Z' });
      await envio;
      peticionPendientes().flush(pagina([]));
    });

    it('entrega tardía incierta: si al comprobar sigue vencida (legalizable), no quedó y se reintenta con la MISMA clave', async () => {
      crear();
      buscarVencida();
      botonLegalizar()!.click();
      fixture.detectChanges();
      escribirValor('150000');
      pantalla.observacion.set('Entregado el 3-nov, sin marcar');
      const envio = pantalla.ejecutar();
      await microtareas();
      const primera = http.expectOne(URL_EJECUTAR);
      const clave = primera.request.body.clave_idempotencia;
      primera.flush('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' });
      await envio;
      http.expectOne(URL_DETALLE('MER-261101-0003')).flush(VENCIDA_LEGALIZABLE, { status: 409, statusText: 'Conflict' });
      peticionPendientes().flush(pagina([]));
      fixture.detectChanges();
      expect(pantalla.comprobado()).toBe('PENDIENTE');
      expect(pantalla.sinResolver()).toBeFalse();
      expect(pantalla.puedeEjecutar()).toBeTrue();

      const otra = pantalla.ejecutar();
      await microtareas();
      const segunda = http.expectOne(URL_EJECUTAR);
      expect(segunda.request.body.clave_idempotencia).toBe(clave);
      expect(segunda.request.body.legalizar_vencida).toBeTrue();
      segunda.flush({ ok: true, id: 77, codigo_autorizacion: 'MER-261101-0003', codigo_ejecucion: 'EJE-261112-0009', estado: 'EJECUTADA',
        monto_autorizado: 150000, monto_ejecutado: 150000, diferencia: 0, exceso: 0, ejecutado_por: 'x', ejecutado_en: '2026-11-12T23:00:00Z',
        legalizacion_tardia: true, estado_anterior: 'ANULADA', sobregiro_por_legalizacion: true, cupo_disponible_antes: 40000 });
      await otra;
      peticionPendientes().flush(pagina([]));
      fixture.detectChanges();
      // El servidor avisó que la persona quedó sobregirada: se dice en grande. Y que estaba anulada por vencer.
      expect(texto()).toContain('La persona quedó por encima de su cupo con esta entrega tardía');
      expect(texto()).toContain('Antes de registrarla le quedaban $ 40.000');
      expect(texto()).toContain('El bono estaba anulado por vencimiento');
    });

    it('un segundo envío que ya quedó (409 YA_EJECUTADA) se dice como «ya quedó registrada» con el código de la primera', async () => {
      crear();
      buscarVencida();
      botonLegalizar()!.click();
      fixture.detectChanges();
      escribirValor('150000');
      pantalla.observacion.set('Entregado el 3-nov, sin marcar');
      const envio = pantalla.ejecutar();
      await microtareas();
      http.expectOne(URL_EJECUTAR).flush({
        ok: false, codigo: 'YA_EJECUTADA', error: 'Esta autorización ya fue ejecutada.',
        codigo_ejecucion: 'EJE-261112-0009', ejecutado_por: 'Nathalia Ovalle', ejecutado_en: '2026-11-12T23:00:00Z',
      }, { status: 409, statusText: 'Conflict' });
      await envio;
      peticionPendientes().flush(pagina([]));
      fixture.detectChanges();
      expect(texto()).toContain('Ese bono ya fue ejecutado');
      expect(texto()).toContain('Ya quedó registrada');
      // R4-T6: la ejecución de la primera, con el código único (autorización + «-EJ»).
      expect(texto()).toContain('MER-261101-0003-EJ');
      expect(texto()).not.toContain('EJE-261112-0009');
      expect(pantalla.incierta()).toBeFalse();
    });

    it('errores propios de la entrega tardía con su título (fuera de plazo, sin permiso, máximo por bono)', async () => {
      const casos: [string, number, string][] = [
        ['LEGALIZACION_FUERA_DE_PLAZO', 409, 'Ya pasó el plazo para registrar la entrega tardía'],
        ['LEGALIZACION_NO_PERMITIDA', 403, 'Tu usuario no puede registrar entregas tardías'],
        ['SUPERA_MONTO_MAXIMO', 409, 'El valor supera el máximo por bono'],
      ];
      crear();
      for (const [codigo, estado, titulo] of casos) {
        buscarVencida();
        botonLegalizar()!.click();
        fixture.detectChanges();
        escribirValor('150000');
        pantalla.observacion.set('Entregado el 3-nov, sin marcar');
        const envio = pantalla.ejecutar();
        await microtareas();
        http.expectOne(URL_EJECUTAR).flush({ ok: false, codigo, error: 'Mensaje del servidor.' }, { status: estado, statusText: 'x' });
        await envio;
        fixture.detectChanges();
        expect(pantalla.tituloRechazo()).withContext(codigo).toBe(titulo);
        pantalla.otro();
      }
    });

    it('semáforo de la lista con los días que da el servidor (vencido, vence hoy/mañana, quedan N días)', () => {
      crear();
      const columna = pantalla.columnas.find(c => c.id === 'vence')!;
      expect(columna.badge!(pendienteDeEjemplo({ dias_para_vencer: -2 }))).toEqual(jasmine.objectContaining({ texto: 'Vencido', tono: 'danger' }));
      expect(columna.badge!(pendienteDeEjemplo({ dias_para_vencer: 0 }))).toEqual(jasmine.objectContaining({ texto: 'Vence hoy', tono: 'warn' }));
      expect(columna.badge!(pendienteDeEjemplo({ dias_para_vencer: 1 }))).toEqual(jasmine.objectContaining({ texto: 'Vence mañana', tono: 'warn' }));
      expect(columna.badge!(pendienteDeEjemplo({ dias_para_vencer: 4 }))).toEqual(jasmine.objectContaining({ texto: 'Quedan 4 días', tono: 'ok' }));
      expect(columna.badge!(pendienteDeEjemplo({ dias_para_vencer: null }))).toBeNull();
    });

    it('409 OPERACION_OCUPADA se dice como «no se hizo: otra caja…» con el mensaje del servidor', async () => {
      crear();
      cargarAutorizacion();
      escribirValor('150000');
      const envio = pantalla.ejecutar();
      await microtareas();
      http.expectOne(URL_EJECUTAR).flush(
        { ok: false, codigo: 'OPERACION_OCUPADA', error: 'La operación no se pudo completar porque otra caja estaba operando a la vez. Inténtalo de nuevo.' },
        { status: 409, statusText: 'Conflict' });
      await envio;
      fixture.detectChanges();
      expect(pantalla.tituloRechazo()).toBe('No se hizo: otra caja estaba operando a esta persona');
      expect(texto()).toContain('otra caja estaba operando a la vez');
      expect(pantalla.incierta()).toBeFalse();
    });

    describe('lista con un servidor que entiende «mías» y «vencidas»', () => {
      const esPendientes = (r: { url: string; params: { get(k: string): string | null } }) =>
        r.url === URL_PENDIENTES && r.params.get('vigencia') === null;
      const esVencidas = (r: { url: string; params: { get(k: string): string | null } }) =>
        r.url === URL_PENDIENTES && r.params.get('vigencia') === 'VENCIDAS';
      const raiz = { mias: false, vigencia: null, plazo_dias: 5, vencen_por_antiguedad: true, legalizacion_dias_maximos: 60 };
      const vencidaDeLista = pendienteDeEjemplo({
        id: 77, codigo_autorizacion: 'MER-261101-0003', dias_para_vencer: -6,
        estado: 'PENDIENTE', vencida_desde: '2026-11-06T15:00:00Z', puede_legalizar: true,
      });

      const crearNuevo = () => {
        fixture = TestBed.createComponent(EjecucionBonos);
        pantalla = fixture.componentInstance;
        fixture.detectChanges();
        http.expectOne(esPendientes).flush({ ...pagina([pendienteDeEjemplo({ dias_para_vencer: 2 })]), ...raiz });
        fixture.detectChanges();
        http.expectOne(esVencidas).flush({ ...pagina([vencidaDeLista]), ...raiz, vigencia: 'VENCIDAS' });
        fixture.detectChanges();
      };

      it('con un servidor anterior (sin eco de filtros) no ofrece «solo los míos» ni pide vencidas', () => {
        crear();
        expect(pantalla.filtrosDelServidor()).toBeFalse();
        expect(texto()).not.toContain('Solo los que autoricé yo');
        expect(texto()).not.toContain('Vencidos sin marcar');
        http.expectNone(esVencidas);
      });

      it('muestra el plazo del servidor, los vencidos aparte y «solo los míos» filtra las dos listas', () => {
        crearNuevo();
        expect(pantalla.filtrosDelServidor()).toBeTrue();
        expect(texto()).toContain('Un bono vence a los 5 días sin reclamar');
        expect(texto()).toContain('Vencidos sin marcar');
        expect(pantalla.vencidas().length).toBe(1);

        const boton = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'))
          .find(b => b.textContent?.includes('Solo los que autoricé yo')) as HTMLButtonElement;
        boton.click();
        fixture.detectChanges();
        const p = http.expectOne(esPendientes);
        expect(p.request.params.get('mias')).toBe('true');
        p.flush({ ...pagina([]), ...raiz, mias: true });
        fixture.detectChanges();
        const v = http.expectOne(esVencidas);
        expect(v.request.params.get('mias')).toBe('true');
        v.flush({ ...pagina([]), ...raiz, mias: true, vigencia: 'VENCIDAS' });
        fixture.detectChanges();
        expect(texto()).toContain('solo los que autorizaste tú');
      });

      it('elegir un vencido legalizable abre directo «Registrar entrega tardía» (tras volver a preguntar al servidor)', () => {
        crearNuevo();
        pantalla.elegirVencida(vencidaDeLista);
        http.expectOne(URL_DETALLE('MER-261101-0003')).flush(VENCIDA_LEGALIZABLE, { status: 409, statusText: 'Conflict' });
        fixture.detectChanges();
        expect(pantalla.legalizando()).toBeTrue();
        expect(texto()).toContain('Entrega tardía de un bono vencido');

        // Para una cajera (sin `puede_legalizar`) solo se ve el mensaje del servidor.
        pantalla.otro();
        pantalla.elegirVencida({ ...vencidaDeLista, puede_legalizar: false });
        http.expectOne(URL_DETALLE('MER-261101-0003')).flush({ ...VENCIDA_LEGALIZABLE, puede_legalizar: false },
          { status: 409, statusText: 'Conflict' });
        fixture.detectChanges();
        expect(pantalla.legalizando()).toBeFalse();
        expect(texto()).toContain('Pide una nueva.');
      });
    });
  });
});
