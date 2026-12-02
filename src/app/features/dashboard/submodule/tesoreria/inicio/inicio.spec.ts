import { DestroyRef, provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { provideEchartsCore } from 'ngx-echarts';

import { AccionesPaginaService } from '@/app/core/services/acciones-pagina.service';
import { NavegacionService } from '@/app/core/services/navegacion.service';
import { PermissionsService } from '@/app/core/services/permissions.service';
import { environment } from '@/environments/environment';
import { opcionesDeFiltro, tableroDeEjemplo } from '../compartido/pruebas/datos-de-prueba';
import { rangoRapido } from '../compartido/utiles/rangos';
import { TarjetaGrafica } from '../informes/componentes/tarjeta-grafica/tarjeta-grafica';
import { InicioTesoreria, textoDeHoy } from './inicio';

const V2 = `${environment.apiUrl}/gestion_tesoreria/v2`;

const RESUMEN = {
  pendientes: {
    cantidad: 34, monto: 3400000, vencen_hoy: 2,
    por_antiguedad: [
      { tramo: 'HOY', etiqueta: 'Hoy', cantidad: 5, monto: 500000 },
      { tramo: 'MAS_30', etiqueta: 'Más de 30 días', cantidad: 29, monto: 2900000 },
    ],
  },
  programados: { en_estudio: { cantidad: 3, monto: 650000 } },
  giros: { por_aprobar: { cantidad: 2, monto: 500000 } },
  alertas: [
    { codigo: 'PENDIENTES_VIEJAS', nivel: 'MEDIA', titulo: '29 autorizaciones sin ejecutar de hace más de 30 días',
      destino: { ruta: '/dashboard/tesoreria/historial', filtros: { estado: 'PENDIENTE', hasta: '2026-10-13' } } },
    { codigo: 'CUPO_EN_CERO', nivel: 'ALTA', titulo: '131 activos con cupo en cero' },
  ],
};

const SIN_EJECUTAR = {
  plazo_dias: 5, vencimiento_activo: true,
  resumen: { cantidad: 40, monto: 5200000, vigentes: { cantidad: 28, monto: 3400000 }, vencidas: { cantidad: 12, monto: 1800000 },
    autorizadores: 3, sedes: 2, personas: 38, mas_antigua_dias: 41 },
  por_autorizador: [
    { autorizado_por: 'CAJERA SOACHA', cantidad: 20, monto: 2600000, vigentes: 12, monto_vigentes: 1500000, vencidas: 8, monto_vencidas: 1100000, mas_antigua_dias: 41 },
    { autorizado_por: 'CAJERA SUBA', cantidad: 20, monto: 2600000, vigentes: 16, monto_vigentes: 1900000, vencidas: 4, monto_vencidas: 700000, mas_antigua_dias: 9 },
  ],
  por_sede: [], por_antiguedad: [], items: [], total: 40, pagina: 0, por_pagina: 1,
};

describe('InicioTesoreria (§F2: tablero general de Tesorería)', () => {
  let fixture: ComponentFixture<InicioTesoreria>;
  let pantalla: InicioTesoreria;
  let http: HttpTestingController;
  let bloqueadas: string[];

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const tablero = (): TestRequest => http.expectOne(r => r.url === `${V2}/informes/tablero`);
  const resumen = (): TestRequest => http.expectOne(r => r.url === `${V2}/inicio/resumen`);
  const sinEjecutar = (): TestRequest => http.expectOne(r => r.url === `${V2}/informes/sin-ejecutar`);

  const acceso = (): TestRequest => http.expectOne(`${V2}/inicio/acceso`);

  /** Crea la pantalla sin responder nada todavía (para probar qué pasa con el acceso). */
  const crear = () => {
    fixture = TestBed.createComponent(InicioTesoreria);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
  };

  /** Abre como quien SÍ ve las cifras: el servidor lo dice y la pantalla pide filtros, tablero y resumen. */
  const abrir = () => {
    crear();
    acceso().flush({ ver_cifras: true });
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/historial/filtros')).flush(opcionesDeFiltro());
  };

  /** Nada de cifras en pantalla (ni filtros, ni indicadores, ni atención, ni gráficas, ni botón a Informes). */
  const sinCifras = () => {
    for (const sel of ['.ini-filtros', '.ini-kpis', '.ini-atencion', '.ini-graficas', '.ini-hero-acciones', '.ini-hero a[href*="informes"]']) {
      expect(raiz().querySelector(sel)).withContext(sel).toBeNull();
    }
    expect(texto()).not.toContain('$');
    // Tampoco la tarjeta de Informes: sin cifras, todo `/v2/informes/**` responde 403.
    expect(raiz().querySelector('[data-acceso="informes"]')).toBeNull();
  };

  beforeEach(async () => {
    bloqueadas = [];
    const lienzo = {
      setOption: () => undefined, resize: () => undefined, dispose: () => undefined, isDisposed: () => false,
      on: () => undefined, off: () => undefined,
    };
    TestBed.configureTestingModule({
      imports: [InicioTesoreria],
      providers: [
        provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        // La barra superior dice «Inicio» (lo que lee el servicio de acciones de la plataforma).
        { provide: NavegacionService, useValue: { titulo: signal('Inicio') } },
        {
          provide: PermissionsService,
          useValue: {
            canReadRoute: (url: string) => !bloqueadas.includes(url),
            listReadableModules: () => [
              { id: '1', nombre: 'Consulta de Persona', ruta: '/dashboard/treasury/consulta', icono: 'person_search', padres: ['Tesoreria'] },
              // Menú v5: solo lo que cuelga de «Por revisar» va a esa tarjeta (Consulta de Persona, directo en Tesorería, no).
              { id: '2', nombre: 'Padron de Activos', ruta: '/dashboard/treasury/padron', icono: 'fact_check', padres: ['Tesoreria', 'Por revisar'] },
            ],
          },
        },
      ],
    });
    TestBed.overrideComponent(TarjetaGrafica, {
      set: { providers: [provideEchartsCore({ echarts: { init: () => lienzo } as any })] },
    });
    await TestBed.compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    // El informe «sin ejecutar» se pide en cada carga; las pruebas que no lo miran lo dejan responder aquí.
    http.match(r => r.url === `${V2}/informes/sin-ejecutar`).forEach(r => { if (!r.cancelled) r.flush(SIN_EJECUTAR); });
    http.verify();
    fixture?.destroy();
  });

  it('al abrir pide el tablero del mes en curso y el resumen, y pinta indicadores, atención, alertas y accesos', () => {
    abrir();
    const mes = rangoRapido('mes');
    const t = tablero();
    expect(t.request.params.get('desde')).toBe(mes.desde);
    expect(t.request.params.get('hasta')).toBe(mes.hasta);
    const r = resumen();
    expect(r.request.params.get('desde')).toBe(mes.desde);
    t.flush(tableroDeEjemplo());
    r.flush(RESUMEN);
    fixture.detectChanges();

    const x = texto();
    expect(x).toContain('Inicio');
    expect(x).toContain('$ 52.345.000');            // autorizado
    expect(x).toContain('$ 48.100.000');            // ejecutado (valor real)
    expect(x).toContain('92 % de lo autorizado');
    expect(x).toContain('Sin marcar como ejecutados');
    expect(x).toContain('2 vencen hoy');
    expect(x).toContain('Préstamos programados en estudio');
    expect(x).toContain('Giros por aprobar');
    // Las alertas ALTA van primero.
    const alertas = [...raiz().querySelectorAll('.ini-alerta')].map(a => a.getAttribute('data-nivel'));
    expect(alertas).toEqual(['ALTA', 'MEDIA']);
    // Accesos del menú nuevo y «Por revisar» del árbol de permisos.
    expect(raiz().querySelectorAll('.ini-acceso').length).toBe(10);
    expect(x).toContain('Bono calamidad');
    expect(x).toContain('Por revisar');
    expect(x).toContain('Padron de Activos');
    expect(x).not.toContain('Consulta de Persona');
    expect(raiz().querySelector('[data-acceso="retirados-con-saldo"]')).not.toBeNull();
  });

  // ── D1 (16-nov): cifras solo para quien el servidor deja ─────────────────────────────────────

  it('sin permiso de cifras (cajera, tienda): solo los accesos, y no pide tablero, resumen, gráficas ni filtros', () => {
    crear();
    // Mientras se comprueba, ya están los accesos (sin Informes) y ninguna cifra.
    expect(pantalla.modo()).toBe('comprobando');
    expect(raiz().querySelectorAll('.ini-acceso').length).toBe(9);
    sinCifras();

    acceso().flush({ ver_cifras: false });
    fixture.detectChanges();
    expect(pantalla.modo()).toBe('accesos');
    sinCifras();
    expect(raiz().querySelectorAll('.ini-acceso').length).toBe(9);
    expect(raiz().querySelector('[data-acceso="historial"]')).not.toBeNull();
    expect(texto()).toContain('Acceso directo a cada submódulo.');
    expect(texto()).toContain('Por revisar');
    // http.verify() (afterEach) comprueba que no salió ninguna otra petición.
    http.expectNone(r => r.url !== `${V2}/inicio/acceso`);
    pantalla.cargar();
    http.expectNone(r => r.url.includes('/informes/') || r.url.includes('/inicio/resumen'));
  });

  it('si la respuesta no dice «ver_cifras: true» (o el servidor responde 403), tampoco hay cifras', () => {
    crear();
    acceso().flush({});
    fixture.detectChanges();
    expect(pantalla.modo()).toBe('accesos');
    sinCifras();
    fixture.destroy();

    crear();
    acceso().flush({ ok: false, codigo: 'SIN_PERMISO' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(pantalla.modo()).toBe('accesos');
    expect(raiz().querySelector('#ini-error-acceso')).toBeNull();
    sinCifras();
  });

  it('con el servidor anterior (sin /inicio/acceso, 404) Inicio se ve como antes', () => {
    crear();
    acceso().flush('', { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/historial/filtros')).flush(opcionesDeFiltro());
    tablero().flush(tableroDeEjemplo());
    resumen().flush(RESUMEN);
    fixture.detectChanges();
    expect(pantalla.modo()).toBe('cifras');
    expect(texto()).toContain('$ 52.345.000');
    expect(raiz().querySelector('[data-acceso="informes"]')).not.toBeNull();
  });

  it('si no se puede comprobar (sin red) no enseña cifras y deja reintentar', () => {
    crear();
    acceso().error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    fixture.detectChanges();
    expect(pantalla.modo()).toBe('sin-comprobar');
    sinCifras();
    expect(texto()).toContain('No se pudo comprobar qué puedes ver');
    expect(raiz().querySelectorAll('.ini-acceso').length).toBe(9);

    (raiz().querySelector('#ini-error-acceso .tsr-boton') as HTMLButtonElement).click();
    acceso().flush({ ver_cifras: true });
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/historial/filtros')).flush(opcionesDeFiltro());
    tablero().flush(tableroDeEjemplo());
    resumen().flush(RESUMEN);
    fixture.detectChanges();
    expect(raiz().querySelector('#ini-error-acceso')).toBeNull();
    expect(texto()).toContain('$ 52.345.000');
  });

  it('si el acceso dice que sí pero el tablero responde 403, pasa a solo accesos sin mensaje de error', () => {
    abrir();
    const r = resumen();
    tablero().flush({ ok: false, codigo: 'SIN_PERMISO' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(r.cancelled).toBeTrue();
    expect(pantalla.modo()).toBe('accesos');
    expect(texto()).not.toContain('No se pudo cargar el tablero');
    sinCifras();
  });

  it('lo mismo si el 403 llega del resumen', () => {
    abrir();
    const t = tablero();
    resumen().flush({ ok: false }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(t.cancelled).toBeTrue();
    expect(pantalla.modo()).toBe('accesos');
    sinCifras();
  });

  // ── Con el servicio de acciones de la plataforma (ROJO de L-T-D1ini rev. 1, tes-pruebas-2) ───
  // El shell oculta la cabecera cuyo título repite el del menú y, si le quedan botones, la vuelve franja
  // «Acciones · N acciones». Lo hace UNA vez por pantalla: si la cabecera aparece sin botones («comprobando»)
  // y después se le añaden, quedaban dentro de algo oculto. Por eso cada modo tiene su propio <header>.

  const cuadros = (n = 3) => new Promise<void>(ok => {
    const paso = (quedan: number) => (quedan <= 0 ? ok() : requestAnimationFrame(() => paso(quedan - 1)));
    paso(n);
  });
  /** Botones del encabezado que la persona VE (los que no quedaron dentro de algo que el servicio ocultó). */
  const botonesALaVista = () => [...raiz().querySelectorAll<HTMLElement>('.ini-hero .ini-hero-boton')]
    .filter(b => !b.closest('[data-acciones="oculto"]'))
    .map(b => (b.textContent ?? '').replace(/\s+/g, ' ').trim());
  const conServicioDeAcciones = () =>
    TestBed.inject(AccionesPaginaService).iniciar(raiz(), fixture.componentRef.injector.get(DestroyRef));
  const llenar = () => {
    http.expectOne(r => r.url.endsWith('/historial/filtros')).flush(opcionesDeFiltro());
    tablero().flush(tableroDeEjemplo());
    resumen().flush(RESUMEN);
    fixture.detectChanges();
  };

  it('con el servicio de acciones: al llegar las cifras, «Actualizar» e «Informes» quedan a la vista; con un 403 después, ninguno', async () => {
    crear();
    conServicioDeAcciones();
    await cuadros();
    // Comprobando: sin botones, la cabecera (título repetido) se oculta entera.
    expect(raiz().querySelector('.ini-hero')!.getAttribute('data-acciones')).toBe('oculto');
    expect(botonesALaVista()).toEqual([]);

    acceso().flush({ ver_cifras: true });
    fixture.detectChanges();
    llenar();
    await cuadros();
    const cabecera = raiz().querySelector<HTMLElement>('.ini-hero')!;
    expect(cabecera.getAttribute('data-modo')).toBe('cifras');
    expect(cabecera.classList).toContain('barra-acciones');
    expect(botonesALaVista()).toEqual(['refresh Actualizar', 'insights Informes']);

    // El servidor deja de dar cifras (403): solo accesos y ningún botón a la vista.
    pantalla.cargar();
    resumen();
    tablero().flush({ ok: false }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    await cuadros();
    expect(raiz().querySelector('.ini-hero')!.getAttribute('data-modo')).toBe('accesos');
    expect(botonesALaVista()).toEqual([]);
  });

  it('con el servicio de acciones: tras «Reintentar» (red caída) y llegar las cifras, los botones también quedan a la vista', async () => {
    crear();
    conServicioDeAcciones();
    acceso().error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    fixture.detectChanges();
    await cuadros();
    expect(botonesALaVista()).toEqual([]);

    (raiz().querySelector('#ini-error-acceso .tsr-boton') as HTMLButtonElement).click();
    acceso().flush({ ver_cifras: true });
    fixture.detectChanges();
    llenar();
    await cuadros();
    expect(botonesALaVista()).toEqual(['refresh Actualizar', 'insights Informes']);
  });

  it('las tarjetas respetan los permisos de quien entra', () => {
    bloqueadas = ['/dashboard/tesoreria/condiciones', '/dashboard/tesoreria/consulta/cargas-masivas'];
    abrir();
    tablero().flush(tableroDeEjemplo());
    resumen().flush(RESUMEN);
    fixture.detectChanges();
    const ids = [...raiz().querySelectorAll('.ini-acceso')].map(a => a.getAttribute('data-acceso'));
    expect(ids).not.toContain('condiciones');
    expect(ids).not.toContain('cargas-masivas');
    expect(ids.length).toBe(8);
  });

  it('tocar una barra filtra todo el tablero y el resumen; el chip lo quita', () => {
    abrir();
    tablero().flush(tableroDeEjemplo());
    resumen().flush(RESUMEN);

    pantalla.filtrarPor('sede', { clave: 'ZIPAQUIRA_CENTRO', nombre: 'ZIPAQUIRA CENTRO' });
    const t = tablero();
    expect(t.request.params.get('sede')).toBe('ZIPAQUIRA_CENTRO');
    t.flush(tableroDeEjemplo());
    resumen().flush(RESUMEN);
    fixture.detectChanges();
    expect(texto()).toContain('Sede: ZIPAQUIRA CENTRO');

    pantalla.filtrarPor('tipo_operacion', { clave: 'MERCADO', nombre: 'Mercado' });
    const t2 = tablero();
    expect(t2.request.params.get('tipo_operacion')).toBe('MERCADO');
    expect(t2.request.params.get('sede')).toBe('ZIPAQUIRA_CENTRO');
    t2.flush(tableroDeEjemplo());
    resumen().flush(RESUMEN);
    fixture.detectChanges();

    (raiz().querySelector('.ini-puesto') as HTMLButtonElement).click();
    const t3 = tablero();
    expect(t3.request.params.has('sede')).toBeFalse();
    expect(t3.request.params.get('tipo_operacion')).toBe('MERCADO');
    t3.flush(tableroDeEjemplo());
    resumen().flush(RESUMEN);
  });

  it('el usuario que autoriza viaja como autorizado_por al tablero y al resumen; la persona como documento', () => {
    abrir();
    tablero().flush(tableroDeEjemplo());
    resumen().flush(RESUMEN);

    pantalla.ponerAutorizador('NATHALIA OVALLE');
    const t = tablero();
    expect(t.request.params.get('autorizado_por')).toBe('NATHALIA OVALLE');
    const r = resumen();
    expect(r.request.params.get('autorizado_por')).toBe('NATHALIA OVALLE');
    t.flush(tableroDeEjemplo());
    r.flush(RESUMEN);

    pantalla.elegirPersona({ numero_documento: '1099999001', nombre: 'ANA PEREZ' } as any);
    const t2 = tablero();
    expect(t2.request.params.get('documento')).toBe('1099999001');
    t2.flush(tableroDeEjemplo());
    resumen().flush(RESUMEN);
    fixture.detectChanges();
    expect(texto()).toContain('ANA PEREZ (1099999001)');
  });

  it('una alerta lleva a donde se resuelve, con su filtro', () => {
    abrir();
    tablero().flush(tableroDeEjemplo());
    resumen().flush(RESUMEN);
    fixture.detectChanges();
    const navegar = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    (raiz().querySelector('.ini-alerta[data-nivel="MEDIA"] .tsr-boton') as HTMLButtonElement).click();
    expect(navegar).toHaveBeenCalledWith(['/dashboard/tesoreria/historial'], { queryParams: { estado: 'PENDIENTE', hasta: '2026-10-13' } });
  });

  it('si el tablero falla avisa con «Reintentar»; si el resumen falla, el tablero se sigue viendo', () => {
    abrir();
    tablero().flush({}, { status: 500, statusText: 'Error' });
    resumen().flush(RESUMEN);
    fixture.detectChanges();
    expect(texto()).toContain('No se pudo cargar el tablero');
    expect(texto()).toContain('Giros por aprobar');

    (raiz().querySelector('.tes-reintento .tsr-boton') as HTMLButtonElement).click();
    tablero().flush(tableroDeEjemplo());
    resumen().error(new ProgressEvent('error'));
    fixture.detectChanges();
    expect(texto()).toContain('$ 52.345.000');
    expect(raiz().querySelector('.ini-atencion .tes-nota')).not.toBeNull();
  });

  it('una alerta con la ruta anterior de Condiciones (`condiciones-topes`) lleva a la ruta real', () => {
    abrir();
    tablero().flush(tableroDeEjemplo());
    resumen().flush({ ...RESUMEN, alertas: [{ codigo: 'ESCRITORIO_VERSION_PENDIENTE', nivel: 'MEDIA', titulo: 'Versión nueva del escritorio',
      destino: { ruta: '/dashboard/tesoreria/condiciones-topes', filtros: {} } }] });
    fixture.detectChanges();
    const navegar = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    (raiz().querySelector('.ini-alerta .tsr-boton') as HTMLButtonElement).click();
    expect(navegar).toHaveBeenCalledWith(['/dashboard/tesoreria/condiciones'], { queryParams: {} });
  });

  it('«Hoy es …» en palabras', () => {
    expect(textoDeHoy('2026-11-12')).toBe('jueves 12 de noviembre de 2026');
  });

  it('bonos sin marcar como ejecutados, por cajera: pide todos (sin fechas) y pinta la gráfica; tocar filtra por esa cajera', () => {
    abrir();
    tablero().flush(tableroDeEjemplo());
    resumen().flush(RESUMEN);
    const s = sinEjecutar();
    expect(s.request.params.has('desde')).toBeFalse();
    expect(s.request.params.get('por_pagina')).toBe('1');
    s.flush(SIN_EJECUTAR);
    fixture.detectChanges();
    expect(texto()).toContain('Bonos sin marcar como ejecutados, por cajera');
    expect(texto()).toContain('más de 5 días');
    expect(pantalla.sinEjecutarPorCajera().claves).toEqual(['CAJERA SOACHA', 'CAJERA SUBA']);

    pantalla.filtrarPor('autorizado_por', { clave: 'CAJERA SOACHA', nombre: 'CAJERA SOACHA' });
    tablero().flush(tableroDeEjemplo());
    resumen().flush(RESUMEN);
    expect(sinEjecutar().request.params.get('autorizado_por')).toBe('CAJERA SOACHA');
  });

  it('si el informe «sin ejecutar» no se puede ver (403), la gráfica no se pinta y lo demás sigue', () => {
    abrir();
    tablero().flush(tableroDeEjemplo());
    resumen().flush({ ...RESUMEN, pendientes: { ...RESUMEN.pendientes, vencidas: { cantidad: 12, monto: 1800000 }, plazo_dias: 5 } });
    sinEjecutar().flush({ ok: false, codigo: 'SIN_PERMISO' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(texto()).not.toContain('Bonos sin marcar como ejecutados, por cajera');
    expect(texto()).toContain('12 autorizaciones de más de 5 días');   // servidor anterior: no se llaman «vencidas»
    expect((raiz().querySelector('[data-atencion="pendientes"]') as HTMLElement).textContent).not.toContain('vencidas');
    expect(texto()).toContain('$ 52.345.000');
  });

  it('L-T-F11corte: en «Sin marcar» van aparte las de más de N días y las vencidas de verdad', () => {
    abrir();
    tablero().flush(tableroDeEjemplo());
    resumen().flush({ ...RESUMEN, pendientes: { ...RESUMEN.pendientes, plazo_dias: 5,
      fuera_de_plazo: { cantidad: 3521, monto: 619700000 }, vencidas: { cantidad: 21, monto: 4200000 } } });
    sinEjecutar().flush({ ok: false }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    const tarjeta = (raiz().querySelector('[data-atencion="pendientes"]') as HTMLElement).textContent!.replace(/\s+/g, ' ');
    expect(tarjeta).toContain('3.521 autorizaciones de más de 5 días · $ 619.700.000');
    expect(tarjeta).toContain('21 ya vencidas · $ 4.200.000');
  });

  it('L-T-F11corte con F11 apagado: las de más de N días sí, ninguna «vencida»', () => {
    abrir();
    tablero().flush(tableroDeEjemplo());
    resumen().flush({ ...RESUMEN, pendientes: { ...RESUMEN.pendientes, plazo_dias: 5,
      fuera_de_plazo: { cantidad: 3521, monto: 619700000 }, vencidas: { cantidad: 0, monto: 0 } } });
    sinEjecutar().flush({ ok: false }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    const tarjeta = (raiz().querySelector('[data-atencion="pendientes"]') as HTMLElement).textContent!;
    expect(tarjeta).toContain('de más de 5 días');
    expect(tarjeta).not.toContain('vencidas');
  });
});
