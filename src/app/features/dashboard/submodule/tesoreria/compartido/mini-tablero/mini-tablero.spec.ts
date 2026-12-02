import { provideZonelessChangeDetection, reflectComponentType } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { tableroDeEjemplo } from '../pruebas/datos-de-prueba';
import { MiniTablero } from '../servicios/informes-api';
import { FiltrosMini, MiniTableroTesoreria } from './mini-tablero';
import { MiniTableroTesoreriaDoble } from './mini-tablero.doble';

const URL_MINI = `${environment.apiUrl}/gestion_tesoreria/v2/informes/mini`;
const URL_TABLERO = `${environment.apiUrl}/gestion_tesoreria/v2/informes/tablero`;

function resumen(cambios: Partial<MiniTablero> = {}): MiniTablero {
  return {
    hoy: { cantidad: 12, monto_autorizado: 1250000, monto_ejecutado: 900000 },
    pendientes: { cantidad: 34, monto: 3400000, dias: 30, antiguas: 4052 },
    mes: { cantidad: 420, monto_autorizado: 52345000, monto_ejecutado: 48100000 },
    ultimos_7_dias: [
      { fecha: '2026-11-05', monto_autorizado: 0, monto_ejecutado: 0 },
      { fecha: '2026-11-06', monto_autorizado: 800000, monto_ejecutado: 500000 },
      { fecha: '2026-11-07', monto_autorizado: 400000, monto_ejecutado: 400000 },
      { fecha: '2026-11-08', monto_autorizado: 0, monto_ejecutado: 0 },
      { fecha: '2026-11-09', monto_autorizado: 1600000, monto_ejecutado: 1000000 },
      { fecha: '2026-11-10', monto_autorizado: 10000, monto_ejecutado: 0 },
      { fecha: '2026-11-11', monto_autorizado: 1250000, monto_ejecutado: 900000 },
    ],
    ...cambios,
  };
}

describe('MiniTableroTesoreria (resumen que encabeza cada submódulo)', () => {
  let fixture: ComponentFixture<MiniTableroTesoreria>;
  let mini: MiniTableroTesoreria;
  let http: HttpTestingController;

  const anfitrion = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (anfitrion().textContent ?? '').replace(/\s+/g, ' ').trim();
  const peticion = (): TestRequest => http.expectOne(r => r.url === URL_MINI);

  const crear = (tipo: 'MERCADO' | 'CALAMIDAD' | null = 'MERCADO'): TestRequest => {
    fixture = TestBed.createComponent(MiniTableroTesoreria);
    mini = fixture.componentInstance;
    fixture.componentRef.setInput('tipoOperacion', tipo);
    fixture.detectChanges();
    return peticion();
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [MiniTableroTesoreria],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('pide el resumen del tipo de operación y pinta hoy, pendientes y mes', () => {
    const req = crear('MERCADO');
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('tipo_operacion')).toBe('MERCADO');
    // Mientras llega reserva su sitio con un esqueleto, sin texto.
    expect(anfitrion().querySelector('.mini-esqueleto')).not.toBeNull();
    expect(anfitrion().classList.contains('oculto')).toBeFalse();

    req.flush(resumen());
    fixture.detectChanges();

    expect(anfitrion().querySelector('.mini-esqueleto')).toBeNull();
    const t = texto();
    expect(t).toContain('Mercado');
    expect(t).toContain('$ 1.250.000');
    expect(t).toContain('12 autorizaciones · ejecutado $ 900.000');
    expect(t).toContain('$ 3.400.000');
    expect(t).toContain('34 autorizaciones');
    expect(t).toContain('últimos 30 días');
    expect(t).toContain('4.052 más antiguas');
    expect(t).toContain('$ 52.345.000');
    expect(t).toContain('420 autorizaciones · ejecutado $ 48.100.000');
  });

  it('sin tipo de operación resume todo y no manda el parámetro', () => {
    const req = crear(null);
    expect(req.request.params.has('tipo_operacion')).toBeFalse();
    req.flush(resumen({ hoy: { cantidad: 1, monto_autorizado: 50000, monto_ejecutado: 0 } }));
    fixture.detectChanges();
    expect(texto()).toContain('Todos los conceptos');
    expect(texto()).toContain('1 autorización · ejecutado $ 0');
  });

  it('las barras de los 7 días se escalan contra el día más alto y un día con poco movimiento sigue viéndose', () => {
    crear().flush(resumen());
    fixture.detectChanges();
    const barras = mini.barras();
    expect(barras.length).toBe(7);
    expect(barras.map(b => b.letra).join('')).toBe('JVSDLMX');
    expect(barras[4].alto).toBe(100);          // 1.600.000, el máximo
    expect(barras[1].alto).toBe(50);           // 800.000
    expect(barras[0].alto).toBe(0);            // sin movimiento
    expect(barras[5].alto).toBe(8);            // 10.000: mínimo visible
    expect(barras[1].titulo).toContain('06/11/2026: autorizado $ 800.000 · ejecutado $ 500.000');
    expect(anfitrion().querySelectorAll('.barra').length).toBe(7);
    expect(mini.resumenSemana()).toBe('Autorizado en los últimos 7 días: $ 4.060.000');
  });

  it('si el servidor aún no tiene el endpoint (404) no pinta nada ni ocupa sitio', () => {
    crear().flush({ status: 404, error: 'Not Found' }, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    expect(texto()).toBe('');
    expect(anfitrion().classList.contains('oculto')).toBeTrue();
    expect(mini.fallo()).toBe('silencioso');
  });

  it('sin permiso (403) también se oculta en silencio', () => {
    crear().flush({ ok: false, codigo: 'SIN_PERMISO', error: 'No' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(texto()).toBe('');
    expect(anfitrion().classList.contains('oculto')).toBeTrue();
  });

  it('una respuesta que no es el resumen se trata como «no hay» y no rompe', () => {
    crear().flush({});
    fixture.detectChanges();
    expect(texto()).toBe('');
    expect(anfitrion().classList.contains('oculto')).toBeTrue();
  });

  it('si el servicio falla deja una sola línea discreta con «Reintentar», y al reintentar se recupera', () => {
    crear().flush('caído', { status: 503, statusText: 'Service Unavailable' });
    fixture.detectChanges();
    expect(anfitrion().classList.contains('oculto')).toBeFalse();
    expect(texto()).toContain('El resumen del día no está disponible.');
    expect(anfitrion().querySelector('.mini')).toBeNull();

    (anfitrion().querySelector('.mini-reintentar') as HTMLButtonElement).click();
    fixture.detectChanges();
    peticion().flush(resumen());
    fixture.detectChanges();
    expect(texto()).toContain('$ 1.250.000');
    expect(anfitrion().querySelector('.mini-aviso')).toBeNull();
  });

  it('sin conexión (estado 0) avisa en vez de callar', () => {
    crear().error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    fixture.detectChanges();
    expect(mini.fallo()).toBe('visible');
    expect(texto()).toContain('Reintentar');
  });

  it('al cambiar el tipo de operación descarta la consulta anterior y pide la nueva', () => {
    const primera = crear('MERCADO');
    fixture.componentRef.setInput('tipoOperacion', 'CALAMIDAD');
    fixture.detectChanges();
    expect(primera.cancelled).toBeTrue();

    const segunda = peticion();
    expect(segunda.request.params.get('tipo_operacion')).toBe('CALAMIDAD');
    segunda.flush(resumen({ hoy: { cantidad: 2, monto_autorizado: 300000, monto_ejecutado: 0 } }));
    fixture.detectChanges();
    expect(texto()).toContain('Calamidad');
    expect(texto()).toContain('$ 300.000');
  });

  it('el doble de pruebas conserva el selector, las entradas y la salida del real, y no pide nada', () => {
    const real = reflectComponentType(MiniTableroTesoreria)!;
    const doble = reflectComponentType(MiniTableroTesoreriaDoble)!;
    expect(doble.selector).toBe(real.selector);
    expect(doble.inputs.map(e => e.templateName).sort()).toEqual(real.inputs.map(e => e.templateName).sort());
    expect(doble.outputs.map(e => e.templateName).sort()).toEqual(real.outputs.map(e => e.templateName).sort());

    const montado = TestBed.createComponent(MiniTableroTesoreriaDoble);
    montado.componentRef.setInput('tipoOperacion', 'MERCADO');
    montado.detectChanges();
    http.expectNone(r => r.url === URL_MINI);
    expect((montado.nativeElement as HTMLElement).textContent).toBe('');
    montado.destroy();
  });

  it('recargar() vuelve a pedir el resumen sin quitar las cifras que ya se ven', () => {
    crear().flush(resumen());
    fixture.detectChanges();

    mini.recargar();
    fixture.detectChanges();
    expect(texto()).toContain('$ 1.250.000');
    expect(anfitrion().querySelector('.mini.refrescando')).not.toBeNull();

    peticion().flush(resumen({ hoy: { cantidad: 13, monto_autorizado: 1400000, monto_ejecutado: 900000 } }));
    fixture.detectChanges();
    expect(texto()).toContain('$ 1.400.000');
    expect(anfitrion().querySelector('.mini.refrescando')).toBeNull();
  });
  // ── §F6: filtros y modo propio ────────────────────────────────────────────────────────────────

  it('«Filtrar» abre fechas, persona y usuario; un atajo pide el tablero del rango y emite el filtro', () => {
    crear().flush(resumen());
    fixture.detectChanges();
    const emitidos: FiltrosMini[] = [];
    mini.filtrosCambio.subscribe(f => emitidos.push(f));

    (anfitrion().querySelector('.mini-refrescar[aria-expanded]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(anfitrion().querySelector('.mini-filtros')).not.toBeNull();
    expect(texto()).toContain('Persona (cédula)');
    expect(texto()).toContain('Usuario que autoriza');

    mini.usarAtajo('semana');
    fixture.detectChanges();
    const req = http.expectOne(r => r.url === URL_TABLERO);
    expect(req.request.params.get('tipo_operacion')).toBe('MERCADO');
    expect(req.request.params.get('desde')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(req.request.params.get('hasta')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(emitidos.length).toBe(1);
    expect(emitidos[0].atajo).toBe('semana');

    req.flush(tableroDeEjemplo());
    fixture.detectChanges();
    expect(texto()).toContain('Filtrado');
    expect(texto()).toContain('Autorizado');
    expect(texto()).toContain('Sin ejecutar');
    expect(texto()).toContain('Personas');
  });

  it('persona y usuario viajan como documento y autorizado_por; «Quitar filtros» vuelve al resumen del día', () => {
    crear().flush(resumen());
    fixture.detectChanges();
    const emitidos: FiltrosMini[] = [];
    mini.filtrosCambio.subscribe(f => emitidos.push(f));

    mini.ponerDocumento(' 1.099.999.001 ');
    const r1 = http.expectOne(r => r.url === URL_TABLERO);
    expect(r1.request.params.get('documento')).toBe('1099999001');
    expect(r1.request.params.has('desde')).toBeFalse();
    r1.flush(tableroDeEjemplo());

    mini.ponerUsuario('NATHALIA OVALLE');
    const r2 = http.expectOne(r => r.url === URL_TABLERO);
    expect(r2.request.params.get('autorizado_por')).toBe('NATHALIA OVALLE');
    r2.flush(tableroDeEjemplo());

    mini.quitarFiltros();
    peticion().flush(resumen());
    fixture.detectChanges();
    expect(emitidos.at(-1)).toEqual({ atajo: 'resumen', desde: null, hasta: null, documento: null, usuario: null });
    expect(texto()).toContain('Hoy');
    expect(texto()).toContain('Sin marcar como ejecutados');
    expect(texto()).not.toContain('Vencidos sin marcar');   // el servidor de la prueba no manda vencidas
  });

  it('una cédula con letras no se aplica y lo dice', () => {
    crear().flush(resumen());
    fixture.detectChanges();
    mini.alternarFiltros();
    mini.ponerDocumento('ABC');
    fixture.detectChanges();
    http.expectNone(r => r.url === URL_TABLERO);
    expect(texto()).toContain('La cédula lleva solo números.');
  });

  it('modo propio: pinta los indicadores de la pantalla, no pide nada y sin filtros no muestra «Filtrar»', () => {
    fixture = TestBed.createComponent(MiniTableroTesoreria);
    mini = fixture.componentInstance;
    fixture.componentRef.setInput('titulo', 'Cargas masivas');
    fixture.componentRef.setInput('filtros', []);
    fixture.componentRef.setInput('indicadores', [
      { etiqueta: 'Cargas este mes', valor: '12', nota: 'Excel y página' },
      { etiqueta: 'Filas con error', valor: '3', tono: 'aviso' },
    ]);
    fixture.detectChanges();
    http.expectNone(r => r.url === URL_MINI || r.url === URL_TABLERO);
    expect(texto()).toContain('Cargas masivas');
    expect(texto()).toContain('Cargas este mes');
    expect(texto()).toContain('12');
    expect(anfitrion().querySelector('.mini-cifra[data-tono="aviso"]')).not.toBeNull();
    expect(anfitrion().querySelector('.mini-refrescar')).toBeNull();
    expect(anfitrion().classList.contains('oculto')).toBeFalse();
  });

  it('modo propio con filtros: solo emite el filtro (la pantalla pide sus cifras)', () => {
    fixture = TestBed.createComponent(MiniTableroTesoreria);
    mini = fixture.componentInstance;
    fixture.componentRef.setInput('indicadores', [{ etiqueta: 'Envíos', valor: '4' }]);
    fixture.componentRef.setInput('filtros', ['fechas']);
    fixture.detectChanges();
    const emitidos: FiltrosMini[] = [];
    mini.filtrosCambio.subscribe(f => emitidos.push(f));
    mini.usarAtajo('hoy');
    http.expectNone(r => r.url === URL_MINI || r.url === URL_TABLERO);
    expect(emitidos.length).toBe(1);
    expect(emitidos[0].desde).toBe(emitidos[0].hasta);
  });

  it('modo propio sin indicadores todavía y ocupado: esqueleto de carga', () => {
    fixture = TestBed.createComponent(MiniTableroTesoreria);
    fixture.componentRef.setInput('indicadores', []);
    fixture.componentRef.setInput('ocupado', true);
    fixture.detectChanges();
    expect(anfitrion().querySelector('.mini-esqueleto')).not.toBeNull();
  });
  it('si el servidor manda vencidas, «Vencidos sin marcar» va aparte, en rojo, con el plazo del servidor', () => {
    crear().flush(resumen({ pendientes: { cantidad: 34, monto: 3400000, dias: 30, antiguas: 0,
      vencidas: { cantidad: 12, monto: 1200000 }, plazo_dias: 5, vencimiento_activo: true } }));
    fixture.detectChanges();
    expect(texto()).toContain('Vencidos sin marcar');
    expect(texto()).toContain('$ 1.200.000');
    expect(texto()).toContain('12 bonos de más de 5 días');
    expect(anfitrion().querySelector('.mini-cifra[data-tono="malo"]')).not.toBeNull();
    expect(mini.columnas()).toBe(4);
  });

  it('con el vencimiento apagado no pinta «Vencidos sin marcar» (el servidor anterior contaba ahí bonos que no vencen)', () => {
    crear().flush(resumen({ pendientes: { cantidad: 34, monto: 3400000, vencidas: { cantidad: 3521, monto: 619700000 }, plazo_dias: 5, vencimiento_activo: false } }));
    fixture.detectChanges();
    expect(texto()).not.toContain('Vencidos sin marcar');
    expect(texto()).not.toContain('619.700.000');
    expect(anfitrion().querySelector('.mini-cifra[data-tono="malo"]')).toBeNull();
    expect(mini.columnas()).toBe(3);
  });

  it('encendido y sin vencidas, la cifra sale en cero y sin rojo', () => {
    crear().flush(resumen({ pendientes: { cantidad: 34, monto: 3400000, vencidas: { cantidad: 0, monto: 0 }, plazo_dias: 5, vencimiento_activo: true } }));
    fixture.detectChanges();
    expect(texto()).toContain('Vencidos sin marcar');
    expect(anfitrion().querySelector('.mini-cifra[data-tono="malo"]')).toBeNull();
  });
});
