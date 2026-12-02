import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpRequest, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';

import { environment } from '@/environments/environment';
import { comoDmy, microtareas } from '../pruebas/datos-de-prueba';
import { paginaDeCalamidad, prestamoDeEjemplo, prestamoGirado } from '../prestamo-calamidad/datos-calamidad';
import { hoyBogota, sumarDias } from '../utiles/formato';
import { AprobacionGiros } from './giros';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2`;
const URL_GIROS = `${BASE}/giros`;
const URL_MARCAR = (id: number) => `${BASE}/giros/${id}`;

describe('AprobacionGiros (contabilidad marca los préstamos como girados)', () => {
  let fixture: ComponentFixture<AprobacionGiros>;
  let pantalla: AprobacionGiros;
  let http: HttpTestingController;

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
  /**
   * La comprobación de un giro incierto pregunta por ESE préstamo (por su código, 200 por página):
   * primero en los pendientes y, si ya no está, en los girados.
   */
  const esComprobacion = (r: HttpRequest<unknown>) => r.url === URL_GIROS && r.params.get('por_pagina') === '200';
  const peticionLista = (): TestRequest => http.expectOne(r => r.url === URL_GIROS && !esComprobacion(r));
  const peticionComprobacion = (estado: 'PENDIENTE' | 'GIRADO' = 'PENDIENTE'): TestRequest =>
    http.expectOne(r => esComprobacion(r) && r.params.get('estado') === estado);
  const botones = (): HTMLButtonElement[] => Array.from(elemento().querySelectorAll('button'));
  const campos = (): HTMLFieldSetElement => elemento().querySelector('fieldset.autz-campos') as HTMLFieldSetElement;
  const lista = (): HTMLElement => elemento().querySelector('.lista-giros') as HTMLElement;

  /** Crea la pantalla y responde la primera lista (pendientes). */
  let avisosDeOperacion = 0;

  const crear = (items = [prestamoDeEjemplo()], total?: number) => {
    fixture = TestBed.createComponent(AprobacionGiros);
    pantalla = fixture.componentInstance;
    avisosDeOperacion = 0;
    pantalla.operacionHecha.subscribe(() => avisosDeOperacion++);
    fixture.detectChanges();
    const req = peticionLista();
    req.flush(paginaDeCalamidad(items, total));
    fixture.detectChanges();
    return req;
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AprobacionGiros],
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

  it('al abrir pide los PENDIENTES de giro, página 0, sin más filtros', () => {
    const req = crear([prestamoDeEjemplo(), prestamoDeEjemplo({ id: 2, codigo_autorizacion: 'CAL-261111-0002', nombre: 'LUIS ROJAS' })], 37);
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('estado')).toBe('PENDIENTE');
    expect(req.request.params.get('pagina')).toBe('0');
    expect(req.request.params.get('por_pagina')).toBe('50');
    expect(req.request.params.has('q')).toBeFalse();
    expect(req.request.params.has('desde')).toBeFalse();
    expect(req.request.params.has('hasta')).toBeFalse();
    expect(pantalla.total()).toBe(37);
    const t = texto();
    expect(t).toContain('CAL-261111-0002');
    expect(t).toContain('LUIS ROJAS');
    expect(t).toContain('$ 200.000');
    expect(t).toContain('Marcar girado');
  });

  it('en «Girados» pide ese estado y muestra quién giró, cuándo y la referencia', () => {
    crear();
    pantalla.cambiarEstado('GIRADO');
    const req = peticionLista();
    expect(req.request.params.get('estado')).toBe('GIRADO');
    expect(req.request.params.get('pagina')).toBe('0');
    req.flush(paginaDeCalamidad([prestamoGirado()]));
    fixture.detectChanges();

    expect(pantalla.columnas().map(c => c.id)).toContain('girado_por');
    expect(pantalla.columnas().map(c => c.id)).toContain('referencia');
    const t = texto();
    expect(t).toContain('10/11/2026');                       // fecha de giro
    expect(t).toContain('Marta Contadora');
    expect(t).toContain('TRF-55021');
    // En girados ya no hay nada que marcar.
    expect(elemento().querySelector('.boton-fila')).toBeNull();
  });

  it('en «Pendientes» no carga las columnas del giro', () => {
    crear();
    expect(pantalla.columnas().map(c => c.id)).not.toContain('girado_por');
  });

  it('búsqueda, fechas y cambio de página van al servidor', () => {
    crear();
    pantalla.buscar('  ana ');
    const busqueda = peticionLista();
    expect(busqueda.request.params.get('q')).toBe('ana');
    expect(busqueda.request.params.get('pagina')).toBe('0');
    busqueda.flush(paginaDeCalamidad([prestamoDeEjemplo()], 90));

    escribir('gi-desde', '2026-11-01', 'change');
    escribir('gi-hasta', '2026-11-11', 'change');
    pantalla.aplicarFechas();
    const fechas = peticionLista();
    expect(fechas.request.params.get('desde')).toBe('2026-11-01');
    expect(fechas.request.params.get('hasta')).toBe('2026-11-11');
    expect(fechas.request.params.get('q')).toBe('ana');
    fechas.flush(paginaDeCalamidad([prestamoDeEjemplo()], 90));

    pantalla.paginar({ pagina: 1, porPagina: 25 });
    const pagina = peticionLista();
    expect(pagina.request.params.get('pagina')).toBe('1');
    expect(pagina.request.params.get('por_pagina')).toBe('25');
    expect(pagina.request.params.get('estado')).toBe('PENDIENTE');
    pagina.flush(paginaDeCalamidad([], 90, 1));

    pantalla.limpiarFechas();
    const sinFechas = peticionLista();
    expect(sinFechas.request.params.has('desde')).toBeFalse();
    expect(sinFechas.request.params.get('pagina')).toBe('0');
    sinFechas.flush(paginaDeCalamidad([]));
  });

  it('con las fechas al revés no consulta y lo explica', () => {
    crear();
    escribir('gi-desde', '2026-11-20', 'change');
    escribir('gi-hasta', '2026-11-01', 'change');
    pantalla.aplicarFechas();
    http.expectNone(r => r.url === URL_GIROS);
    expect(texto()).toContain('La fecha inicial no puede ser posterior a la final.');
  });

  it('descarta la respuesta vieja de la lista si ya se pidió otra', () => {
    crear();
    pantalla.buscar('ana');
    const vieja = peticionLista();
    pantalla.cambiarEstado('GIRADO');
    expect(vieja.cancelled).toBeTrue();
    const nueva = peticionLista();
    expect(nueva.request.params.get('estado')).toBe('GIRADO');
    nueva.flush(paginaDeCalamidad([prestamoGirado()]));
    expect(pantalla.filas()[0].giro?.estado).toBe('GIRADO');
  });

  it('si el servidor responde 403 lo explica en vez de mostrar una tabla vacía', () => {
    fixture = TestBed.createComponent(AprobacionGiros);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    peticionLista().flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();

    expect(pantalla.sinPermiso()).toBeTrue();
    expect(texto()).toContain('Tu usuario no puede aprobar giros');
    expect(texto()).toContain('contabilidad y tesorería');
    expect(elemento().querySelector('app-tabla-estandar')).toBeNull();
  });

  it('si la lista falla por la red lo dice y deja reintentar (no es falta de permiso)', () => {
    fixture = TestBed.createComponent(AprobacionGiros);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    peticionLista().error(new ProgressEvent('error'), { status: 0 });
    fixture.detectChanges();
    expect(pantalla.sinPermiso()).toBeFalse();
    expect(texto()).toContain('No se pudo cargar la lista');
    expect(texto()).toContain('No hay conexión con el servidor');
    pantalla.cargar();
    peticionLista().flush(paginaDeCalamidad([prestamoDeEjemplo()]));
    fixture.detectChanges();
    expect(pantalla.error()).toBeNull();
  });

  describe('marcar girado', () => {
    const prestamo = prestamoDeEjemplo();
    const hoy = hoyBogota();

    const abrirFormulario = () => {
      crear([prestamo]);
      pantalla.abrirFormulario(prestamo);
      fixture.detectChanges();
    };

    it('el botón de la fila abre el formulario en la misma página, con la fecha de hoy', () => {
      crear([prestamo]);
      (elemento().querySelector('.boton-fila') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(pantalla.elegido()?.id).toBe(prestamo.id);
      const t = texto();
      expect(t).toContain('Marcar como girado');
      expect(t).toContain('ANA MARIA PEREZ GOMEZ');
      expect(t).toContain('Transferencia');
      expect(campo('gi-fecha').value).toBe(comoDmy(hoy));       // el campo común muestra DD/MM/AAAA
      expect(campo('gi-fecha').max).toBe(hoy);
    });

    it('marca con POST /v2/giros/{id} (fecha, referencia, observación) y confirma quién y cuándo', async () => {
      abrirFormulario();
      escribir('gi-referencia', ' TRF-9001 ');

      const envio = pantalla.marcar();
      await microtareas();
      const req = http.expectOne(URL_MARCAR(prestamo.id));
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ fecha_giro: hoy, referencia: 'TRF-9001', observacion: null });
      // Quién gira sale de la sesión, no del cuerpo.
      expect(Object.keys(req.request.body)).not.toContain('girado_por');
      req.flush({
        ok: true, id: prestamo.id, estado: 'EJECUTADA',
        giro: { estado: 'GIRADO', fecha_giro: hoy, girado_por: 'Marta Contadora', girado_en: '2026-11-11T20:15:00Z', referencia: 'TRF-9001' },
      });
      await envio;
      // La lista se vuelve a pedir: ese préstamo ya no está pendiente.
      peticionLista().flush(paginaDeCalamidad([]));
      fixture.detectChanges();

      expect(pantalla.elegido()).toBeNull();
      const t = texto();
      expect(t).toContain('Giro registrado');
      expect(t).toContain('$ 200.000');
      expect(t).toContain('Marta Contadora');
      expect(t).toContain('CAL-261111-0001');
      expect(t).toContain('No hay préstamos pendientes de giro');
      expect(t).not.toContain('Ese giro ya estaba registrado');
      // Es una pestaña de calamidad: no lleva mini tablero (D1) y avisa a la pantalla que la contiene.
      expect(elemento().querySelector('app-tes-mini-tablero')).toBeNull();
      http.expectNone(r => r.url.includes('/informes/mini'));
      expect(avisosDeOperacion).toBe(1);
    });

    it('si la respuesta no trae quién y cuándo, confirma igual con la fecha digitada', async () => {
      abrirFormulario();
      const ayer = sumarDias(hoy, -1);
      escribir('gi-fecha', ayer, 'change');
      escribir('gi-observacion', 'Entregado en caja menor');
      const envio = pantalla.marcar();
      await microtareas();
      const req = http.expectOne(URL_MARCAR(prestamo.id));
      expect(req.request.body).toEqual({ fecha_giro: ayer, referencia: null, observacion: 'Entregado en caja menor' });
      req.flush({ ok: true });
      await envio;
      peticionLista().flush(paginaDeCalamidad([]));
      fixture.detectChanges();
      expect(pantalla.confirmado()?.fecha).toBe(ayer);
      expect(pantalla.confirmado()?.por).toBeNull();
      expect(texto()).toContain('Giro registrado');
    });

    it('no acepta una fecha futura ni vacía', async () => {
      abrirFormulario();
      escribir('gi-fecha', sumarDias(hoy, 1), 'change');
      expect(pantalla.errorFecha()).toContain('no puede ser futura');
      expect(pantalla.puedeMarcar()).toBeFalse();
      await pantalla.marcar();
      http.expectNone(URL_MARCAR(prestamo.id));

      escribir('gi-fecha', '', 'change');
      expect(pantalla.errorFecha()).toContain('Elige la fecha');
      await pantalla.marcar();
      http.expectNone(URL_MARCAR(prestamo.id));
    });

    it('doble clic o Enter repetido marca UNA sola vez', async () => {
      abrirFormulario();
      const a = pantalla.marcar();
      const b = pantalla.marcar();
      const c = pantalla.marcar();
      await microtareas();
      const peticiones = http.match(URL_MARCAR(prestamo.id));
      expect(peticiones.length).toBe(1);
      peticiones[0].flush({ ok: true });
      await Promise.all([a, b, c]);
      peticionLista().flush(paginaDeCalamidad([]));
    });

    it('explica cuando ya estaba girado, anulado o vencido, y refresca la lista', async () => {
      const casos: [string, string, string][] = [
        ['YA_GIRADO', 'Ese préstamo ya estaba girado', 'Lo giró Marta Contadora el 10/11/2026.'],
        ['ANULADA', 'El préstamo está anulado', 'Tesorería anuló este préstamo.'],
        ['VENCIDA', 'La autorización está vencida', 'Venció el 01/11/2026.'],
      ];
      abrirFormulario();
      for (const [codigo, titulo, mensaje] of casos) {
        const envio = pantalla.marcar();
        await microtareas();
        http.expectOne(URL_MARCAR(prestamo.id)).flush({ ok: false, codigo, error: mensaje }, { status: 409, statusText: 'Conflict' });
        await envio;
        peticionLista().flush(paginaDeCalamidad([prestamo]));
        fixture.detectChanges();
        expect(pantalla.rechazo()?.codigo).withContext(codigo).toBe(codigo);
        expect(texto()).withContext(codigo).toContain(titulo);
        expect(texto()).withContext(codigo).toContain(mensaje);
        expect(pantalla.confirmado()).withContext(codigo).toBeNull();
      }
    });

    it('sin conexión NO hay girado falso; si tampoco se puede comprobar, no suelta el préstamo hasta comprobarlo', async () => {
      const otro = prestamoDeEjemplo({ id: 2, codigo_autorizacion: 'CAL-261111-0002', nombre: 'LUIS ROJAS' });
      abrirFormulario();
      const envio = pantalla.marcar();
      await microtareas();
      http.expectOne(URL_MARCAR(prestamo.id)).error(new ProgressEvent('error'), { status: 0 });
      await envio;
      // La lista se recarga sola y se pregunta por ESE préstamo; ninguna de las dos tiene respuesta.
      peticionComprobacion().error(new ProgressEvent('error'), { status: 0 });
      peticionLista().error(new ProgressEvent('error'), { status: 0 });
      fixture.detectChanges();

      expect(pantalla.confirmado()).toBeNull();
      expect(pantalla.rechazo()?.sinConexion).toBeTrue();
      expect(texto()).toContain('No sabemos si el giro quedó registrado');
      expect(texto()).toContain('No llegó una respuesta clara del servidor');
      expect(texto()).toContain('Tampoco se pudo comprobar con el servidor');
      expect(texto()).not.toContain('Giro registrado');
      expect(texto()).not.toContain('No se marcó el giro');
      expect(pantalla.sinResolver()).toBeTrue();
      expect(pantalla.enVuelo()).toBeTrue();
      expect(pantalla.puedeMarcar()).toBeFalse();
      expect(campos().disabled).toBeTrue();
      // Sin comprobar no se pasa a otra fila ni se cierra: el resultado que falta es de este préstamo.
      pantalla.abrirFormulario(otro);
      pantalla.cerrarFormulario();
      expect(pantalla.elegido()?.id).toBe(prestamo.id);
      await pantalla.marcar();
      http.expectNone(URL_MARCAR(prestamo.id));

      // Se vuelve a comprobar y ahora responde: ya no está en pendientes y SÍ aparece en girados → sí quedó.
      pantalla.volverAComprobar();
      const comprobacion = peticionComprobacion();
      expect(comprobacion.request.params.get('q')).toBe('CAL-261111-0001');
      comprobacion.flush(paginaDeCalamidad([]));
      peticionComprobacion('GIRADO').flush(paginaDeCalamidad([prestamoGirado({ id: prestamo.id })]));
      peticionLista().flush(paginaDeCalamidad([]));
      fixture.detectChanges();
      expect(pantalla.sinResolver()).toBeFalse();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(texto()).toContain('Comprobado: sí quedó girado');
      expect(avisosDeOperacion).toBe(1);
    });

    it('con un 504 dice «No sabemos si el giro quedó registrado», recarga la lista y comprueba ESA fila: si ya no está pendiente, la pide en girados y, si aparece, sí quedó', async () => {
      abrirFormulario();
      const envio = pantalla.marcar();
      await microtareas();
      http.expectOne(URL_MARCAR(prestamo.id)).flush('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' });
      await envio;
      fixture.detectChanges();

      // Mientras se comprueba, todo sigue apagado.
      expect(pantalla.comprobando()).toBeTrue();
      expect(pantalla.enVuelo()).toBeTrue();
      expect(pantalla.puedeMarcar()).toBeFalse();
      expect(campos().disabled).toBeTrue();
      expect(texto()).toContain('No sabemos si el giro quedó registrado');
      expect(texto()).toContain('Comprobando con el servidor');
      expect(texto()).not.toContain('No se marcó el giro');
      expect(texto()).not.toContain('No se pudo');

      // La comprobación busca los pendientes de ese préstamo por su código, sin fechas (lo pendiente sale entero).
      const comprobacion = peticionComprobacion();
      expect(comprobacion.request.params.get('estado')).toBe('PENDIENTE');
      expect(comprobacion.request.params.get('q')).toBe('CAL-261111-0001');
      expect(comprobacion.request.params.has('desde')).toBeFalse();
      expect(comprobacion.request.params.has('hasta')).toBeFalse();
      peticionLista().flush(paginaDeCalamidad([]));
      comprobacion.flush(paginaDeCalamidad([]));
      fixture.detectChanges();

      // CAMBIO A PROPÓSITO (Ajuste 4): no estar en pendientes NO basta para decir «sí quedó»: se pide
      // ese giro entre los girados, desde el día antes de la autorización (sin fechas, el servidor solo
      // mira los últimos 30 días).
      expect(pantalla.comprobando()).toBeTrue();
      expect(pantalla.enVuelo()).toBeTrue();
      const girados = peticionComprobacion('GIRADO');
      expect(girados.request.params.get('q')).toBe('CAL-261111-0001');
      expect(girados.request.params.get('desde')).toBe('2026-11-10');
      expect(girados.request.params.get('pagina')).toBe('0');
      girados.flush(paginaDeCalamidad([prestamoGirado({ id: prestamo.id, codigo_autorizacion: 'CAL-261111-0001' })]));
      fixture.detectChanges();

      expect(pantalla.comprobado()).toBe('GIRADO');
      expect(texto()).toContain('Comprobado: sí quedó girado');
      expect(texto()).toContain('CAL-261111-0001');            // el resultado es del préstamo que se envió
      expect(texto()).not.toContain('Giro registrado');
      expect(pantalla.enVuelo()).toBeFalse();
      expect(pantalla.puedeMarcar()).toBeFalse();              // no se vuelve a marcar
      expect(avisosDeOperacion).toBe(1);                        // la pantalla refresca su mini tablero
      const cerrar = botones().find(b => b.textContent?.trim() === 'Cerrar') as HTMLButtonElement;
      expect(cerrar.disabled).toBeFalse();
      cerrar.click();
      fixture.detectChanges();
      expect(pantalla.elegido()).toBeNull();
      http.expectNone(() => true);
    });

    it('un 2xx sin cuerpo (o sin `ok`) no es «girado»: comprueba y, si sigue pendiente, deja volver a intentar', async () => {
      abrirFormulario();
      let envio = pantalla.marcar();
      await microtareas();
      http.expectOne(URL_MARCAR(prestamo.id)).flush(null);
      await envio;
      peticionLista().flush(paginaDeCalamidad([prestamo]));
      peticionComprobacion().flush(paginaDeCalamidad([prestamo]));
      fixture.detectChanges();

      expect(pantalla.confirmado()).toBeNull();
      expect(texto()).toContain('No sabemos si el giro quedó registrado');
      expect(texto()).toContain('Comprobado: no quedó girado, puedes volver a intentarlo');
      expect(texto()).not.toContain('Giro registrado');
      expect(avisosDeOperacion).toBe(0);
      expect(pantalla.enVuelo()).toBeFalse();
      expect(pantalla.puedeMarcar()).toBeTrue();
      expect(campos().disabled).toBeFalse();

      // Un cuerpo sin `ok` tampoco cuenta como hecho.
      envio = pantalla.marcar();
      await microtareas();
      http.expectOne(URL_MARCAR(prestamo.id)).flush({ id: prestamo.id });
      await envio;
      peticionLista().flush(paginaDeCalamidad([prestamo]));
      peticionComprobacion().flush(paginaDeCalamidad([prestamo]));
      fixture.detectChanges();
      expect(pantalla.confirmado()).toBeNull();
      expect(texto()).toContain('Comprobado: no quedó girado');

      envio = pantalla.marcar();
      await microtareas();
      http.expectOne(URL_MARCAR(prestamo.id)).flush({ ok: true, id: prestamo.id });
      await envio;
      peticionLista().flush(paginaDeCalamidad([]));
      fixture.detectChanges();
      expect(texto()).toContain('Giro registrado');
      expect(avisosDeOperacion).toBe(1);
    });

    it('con el giro en vuelo no deja elegir otra fila, cambiar Pendientes/Girados, filtrar ni cancelar', async () => {
      const otro = prestamoDeEjemplo({ id: 2, codigo_autorizacion: 'CAL-261111-0002', nombre: 'LUIS ROJAS' });
      crear([prestamo, otro]);
      pantalla.abrirFormulario(prestamo);
      fixture.detectChanges();
      expect(pantalla.enVuelo()).toBeFalse();
      escribir('gi-referencia', 'TRF-1');

      const envio = pantalla.marcar();
      await microtareas();
      fixture.detectChanges();
      const peticion = http.expectOne(URL_MARCAR(prestamo.id));

      expect(pantalla.enVuelo()).toBeTrue();
      expect(campos().disabled).toBeTrue();
      const cancelar = botones().find(b => b.textContent?.trim() === 'Cancelar') as HTMLButtonElement;
      expect(cancelar.disabled).toBeTrue();
      expect(lista().hasAttribute('inert')).toBeTrue();
      expect(Array.from(elemento().querySelectorAll<HTMLButtonElement>('.boton-fila')).every(b => b.disabled)).toBeTrue();
      // Aunque algo llamara a los métodos, nada cambia ni se pide al servidor.
      pantalla.abrirFormulario(otro);
      pantalla.cerrarFormulario();
      pantalla.cambiarEstado('GIRADO');
      pantalla.buscar('luis');
      pantalla.paginar({ pagina: 1, porPagina: 25 });
      pantalla.desde.set('2026-11-01');
      pantalla.aplicarFechas();
      pantalla.limpiarFechas();
      http.expectNone(r => r.url === URL_GIROS);
      expect(pantalla.elegido()?.id).toBe(prestamo.id);
      expect(pantalla.estado()).toBe('PENDIENTE');
      expect(pantalla.referencia()).toBe('TRF-1');

      peticion.flush({ ok: true, id: prestamo.id, giro: { estado: 'GIRADO', fecha_giro: hoy, girado_por: 'Marta Contadora' } });
      await envio;
      peticionLista().flush(paginaDeCalamidad([otro]));
      fixture.detectChanges();
      expect(pantalla.enVuelo()).toBeFalse();
      expect(pantalla.confirmado()?.codigo).toBe('CAL-261111-0001');   // atado a la fila que se envió
      expect(lista().hasAttribute('inert')).toBeFalse();
    });

    it('el 400 FECHA_INVALIDA del servidor se muestra con su texto, sin recargar la lista, para corregir la fecha', async () => {
      abrirFormulario();
      const envio = pantalla.marcar();
      await microtareas();
      http.expectOne(URL_MARCAR(prestamo.id)).flush(
        { ok: false, codigo: 'FECHA_INVALIDA', error: 'La fecha del giro no puede ser anterior a la autorización.' },
        { status: 400, statusText: 'Bad Request' });
      await envio;
      fixture.detectChanges();
      http.expectNone(r => r.url === URL_GIROS);
      expect(texto()).toContain('Revisa la fecha del giro');
      expect(texto()).toContain('La fecha del giro no puede ser anterior a la autorización.');
      expect(texto()).not.toContain('No sabemos si');
      expect(pantalla.elegido()).not.toBeNull();              // el formulario sigue abierto para corregir
      expect(pantalla.enVuelo()).toBeFalse();
      expect(campos().disabled).toBeFalse();
    });

    it('un 400 sin título propio se muestra como «No se marcó el giro» con el texto del servidor', async () => {
      abrirFormulario();
      const envio = pantalla.marcar();
      await microtareas();
      http.expectOne(URL_MARCAR(prestamo.id)).flush(
        { ok: false, codigo: 'TEXTO_MUY_LARGO', error: 'La referencia no puede pasar de 80 caracteres.' },
        { status: 400, statusText: 'Bad Request' });
      await envio;
      fixture.detectChanges();
      http.expectNone(r => r.url === URL_GIROS);
      expect(texto()).toContain('No se marcó el giro');
      expect(texto()).toContain('La referencia no puede pasar de 80 caracteres.');
    });

    it('si tras la duda no aparece ni pendiente ni girado (anulado o vencido), lo dice y no deja reintentar', async () => {
      abrirFormulario();
      const envio = pantalla.marcar();
      await microtareas();
      http.expectOne(URL_MARCAR(prestamo.id)).flush('Gateway Timeout', { status: 504, statusText: 'Gateway Timeout' });
      await envio;
      peticionLista().flush(paginaDeCalamidad([]));
      peticionComprobacion().flush(paginaDeCalamidad([]));
      peticionComprobacion('GIRADO').flush(paginaDeCalamidad([prestamoGirado()]));   // hay girados, pero no ESE
      fixture.detectChanges();

      expect(pantalla.comprobado()).toBe('NINGUNO');
      expect(texto()).toContain('No aparece ni pendiente ni girado (puede haberse anulado o vencido): revísalo antes de seguir.');
      expect(texto()).not.toContain('Comprobado: sí quedó girado');
      expect(texto()).not.toContain('puedes volver a intentarlo');
      expect(avisosDeOperacion).toBe(0);
      expect(pantalla.puedeMarcar()).toBeFalse();
      await pantalla.marcar();
      http.expectNone(URL_MARCAR(prestamo.id));
      expect(botones().some(b => b.textContent?.trim() === 'Cerrar')).toBeTrue();

      // Se puede volver a preguntar: ahora sí aparece entre los girados.
      pantalla.volverAComprobar();
      peticionComprobacion().flush(paginaDeCalamidad([]));
      peticionComprobacion('GIRADO').flush(paginaDeCalamidad([prestamoGirado({ id: prestamo.id })]));
      peticionLista().flush(paginaDeCalamidad([]));
      fixture.detectChanges();
      expect(pantalla.comprobado()).toBe('GIRADO');
      expect(avisosDeOperacion).toBe(1);
    });

    it('si la consulta de girados falla (o no trae lista), sigue sin comprobar: «Volver a comprobar» y todo bloqueado', async () => {
      abrirFormulario();
      const envio = pantalla.marcar();
      await microtareas();
      http.expectOne(URL_MARCAR(prestamo.id)).error(new ProgressEvent('error'), { status: 0 });
      await envio;
      peticionLista().flush(paginaDeCalamidad([]));
      peticionComprobacion().flush(paginaDeCalamidad([]));
      peticionComprobacion('GIRADO').flush('Bad Gateway', { status: 502, statusText: 'Bad Gateway' });
      fixture.detectChanges();

      expect(pantalla.sinResolver()).toBeTrue();
      expect(pantalla.enVuelo()).toBeTrue();
      expect(pantalla.puedeMarcar()).toBeFalse();
      expect(campos().disabled).toBeTrue();
      expect(lista().hasAttribute('inert')).toBeTrue();
      expect(texto()).toContain('Tampoco se pudo comprobar con el servidor');
      expect(texto()).not.toContain('Comprobado: sí quedó girado');
      expect(botones().some(b => b.textContent?.trim() === 'Volver a comprobar')).toBeTrue();
      expect(avisosDeOperacion).toBe(0);

      // Una respuesta sin lista tampoco dice nada.
      pantalla.volverAComprobar();
      peticionComprobacion().flush(paginaDeCalamidad([]));
      peticionComprobacion('GIRADO').flush({ nada: true });
      peticionLista().flush(paginaDeCalamidad([]));
      fixture.detectChanges();
      expect(pantalla.sinResolver()).toBeTrue();
      expect(pantalla.enVuelo()).toBeTrue();
      expect(avisosDeOperacion).toBe(0);
    });

    it('un 2xx de otro préstamo, con otro código o con el giro sin «GIRADO» no es «girado»: queda en duda y se comprueba', async () => {
      abrirFormulario();
      const casos: [string, object][] = [
        ['otro id', { ok: true, id: 999, giro: { estado: 'GIRADO' } }],
        ['otro código', { ok: true, id: prestamo.id, codigo_autorizacion: 'CAL-261111-0099' }],
        ['giro sin girar', { ok: true, id: prestamo.id, giro: { estado: 'PENDIENTE' } }],
      ];
      for (const [caso, cuerpo] of casos) {
        const envio = pantalla.marcar();
        await microtareas();
        http.expectOne(URL_MARCAR(prestamo.id)).flush(cuerpo);
        await envio;
        peticionLista().flush(paginaDeCalamidad([prestamo]));
        peticionComprobacion().flush(paginaDeCalamidad([prestamo]));
        fixture.detectChanges();
        expect(pantalla.confirmado()).withContext(caso).toBeNull();
        expect(texto()).withContext(caso).toContain('No sabemos si el giro quedó registrado');
        expect(texto()).withContext(caso).toContain('Comprobado: no quedó girado');
        expect(texto()).withContext(caso).not.toContain('Giro registrado');
        expect(avisosDeOperacion).withContext(caso).toBe(0);
      }
    });

    it('si el servidor reconoce el mismo giro (repetida), dice que ya estaba registrado y que no se giró dos veces', async () => {
      abrirFormulario();
      const envio = pantalla.marcar();
      await microtareas();
      http.expectOne(URL_MARCAR(prestamo.id)).flush({
        ok: true, id: prestamo.id, repetida: true,
        giro: { estado: 'GIRADO', fecha_giro: hoy, girado_por: 'Marta Contadora' },
      });
      await envio;
      peticionLista().flush(paginaDeCalamidad([]));
      fixture.detectChanges();
      expect(pantalla.confirmado()?.repetida).toBeTrue();
      const t = texto();
      expect(t).toContain('Giro registrado');
      expect(t).toContain('Ese giro ya estaba registrado');
      expect(t).toContain('no lo giró dos veces');
      expect(avisosDeOperacion).toBe(1);
    });

    it('«Cancelar» cierra el formulario sin llamar al servidor', () => {
      abrirFormulario();
      pantalla.cerrarFormulario();
      fixture.detectChanges();
      expect(pantalla.elegido()).toBeNull();
      expect(campo('gi-fecha')).toBeNull();
      http.expectNone(() => true);
    });
  });

  it('muestra los datos para el giro (banco, cuenta, celular) y el rango de días que aplicó el servidor', () => {
    fixture = TestBed.createComponent(AprobacionGiros);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    peticionLista().flush({
      ...paginaDeCalamidad([prestamoDeEjemplo({
        datos_pago: { banco: 'BANCOLOMBIA', numero_cuenta: '123', celular: '300', resumen: 'BANCOLOMBIA · 123 · 300' },
      })]),
      desde: '2026-10-12', hasta: '2026-11-11',
    });
    fixture.detectChanges();
    expect(texto()).toContain('BANCOLOMBIA · 123 · 300');
    expect(texto()).toContain('Del 12/10/2026 al 11/11/2026');
    // Con los datos completos no hay aviso de cuenta oculta.
    expect(texto()).not.toContain('Solo quien gira o administra ve la cuenta completa');
  });

  it('si el servidor manda la cuenta enmascarada (completo: false) lo dice en la lista y en el formulario', () => {
    const oculto = prestamoDeEjemplo({
      datos_pago: { banco: 'NEQUI', numero_cuenta: '••••4567', celular: '••••4567', resumen: 'NEQUI · ••••4567', completo: false },
    });
    crear([oculto]);
    expect(pantalla.hayDatosOcultos()).toBeTrue();
    expect(texto()).toContain('NEQUI · ••••4567');
    expect(texto()).toContain('Solo quien gira o administra ve la cuenta completa');
    pantalla.abrirFormulario(oculto);
    fixture.detectChanges();
    const formulario = elemento().querySelector('section.marcar') as HTMLElement;
    expect(formulario.textContent).toContain('Solo quien gira o administra ve la cuenta completa');
  });
});
