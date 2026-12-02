import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';

import { environment } from '@/environments/environment';
import { ResultadoBusqueda } from '../../../treasury/service/tesoreria-api.service';
import { panelDeEjemplo } from '../pruebas/datos-de-prueba';
import { BaseQuincenaProgramados } from './base-quincena/base-quincena';
import { EstudioProgramado } from './estudio/estudio-programado';
import { paginaDe, programadoCreado, programadoDeEjemplo, quincenasDeEjemplo } from './pruebas-programado';
import { PrestamoProgramado } from './prestamo-programado';
import { ALMACEN_SOLICITUD_EN_DUDA, SolicitarProgramado } from './solicitar/solicitar-programado';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2`;
const URL_QUINCENAS = `${BASE}/programados/quincenas`;
const URL_LISTA = `${BASE}/programados`;
const URL_BASE = `${BASE}/programados/base-quincena`;
const URL_PANEL = `${BASE}/personas/1099999001/panel`;

const PERSONA = { numero_documento: '1099999001', nombre: 'ANA MARIA PEREZ GOMEZ', estado: 'HABILITADO' } as ResultadoBusqueda;
const CONDICIONES = { multiplo: 0, cuotas_por_defecto: 4, cuotas_maximas: 4, cuotas_sin_observacion: null, monto_maximo: 250000, formas_pago: null };

describe('PrestamoProgramado (pantalla con pestañas)', () => {
  let fixture: ComponentFixture<PrestamoProgramado>;
  let pantalla: PrestamoProgramado;
  let http: HttpTestingController;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const pestanas = (): HTMLButtonElement[] => Array.from(raiz().querySelectorAll<HTMLButtonElement>('[role="tab"]'));

  /** Lo que haría el navegador al recargar o cerrar la pestaña: `true` = pregunta antes de salir. */
  const recargar = (): boolean => {
    // Se llama al manejador directamente: un `beforeunload` despachado en `window` corta la corrida de Karma.
    const evento = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    pantalla.alSalirDeLaPagina(evento);
    return evento.defaultPrevented;
  };

  beforeEach(async () => {
    // Una solicitud en duda guardada por otra prueba se retomaría al montar «Solicitar».
    sessionStorage.removeItem(ALMACEN_SOLICITUD_EN_DUDA);
    await TestBed.configureTestingModule({
      imports: [PrestamoProgramado],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PrestamoProgramado);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    // «Solicitar» está montada desde el principio y pide las quincenas.
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    fixture.detectChanges();
  });

  afterEach(() => {
    http.verify();
    fixture.destroy();
    sessionStorage.removeItem(ALMACEN_SOLICITUD_EN_DUDA);
  });

  it('abre en «Solicitar» y SIN mini tablero (D1: esas cifras no le competen a quien la usa)', () => {
    expect(raiz().querySelector('app-tes-mini-tablero')).toBeNull();
    http.expectNone(r => r.url.includes('/informes/mini'));
    const validar = raiz().querySelector<HTMLAnchorElement>('header a.autz-validar');
    expect(validar?.textContent).toContain('Validar comprobante');
    expect(validar?.getAttribute('href')).toBe('/dashboard/tesoreria/autorizaciones/validar');
    expect(pestanas().map(p => p.textContent?.replace(/\s+/g, ' ').trim())).toEqual(
      ['edit_note Solicitar', 'fact_check Estudio', 'event_available Base de quincena']);
    expect(pantalla.pestana()).toBe('solicitar');
    expect(pestanas()[0].getAttribute('aria-selected')).toBe('true');
    expect(raiz().querySelector('app-tes-programado-solicitar')).not.toBeNull();
    expect(raiz().querySelector('app-tes-programado-estudio')).toBeNull();
    expect(raiz().textContent).toContain('Busca a la persona que solicita el préstamo');
  });

  it('«Estudio» se monta al entrar y pide las solicitudes; «Solicitar» sigue montada, oculta', () => {
    pestanas()[1].click();
    fixture.detectChanges();
    expect(pantalla.pestana()).toBe('estudio');
    const lista = http.expectOne(r => r.url === URL_LISTA && r.method === 'GET');
    expect(lista.request.params.get('estado')).toBe('EN_ESTUDIO');
    lista.flush(paginaDe([programadoDeEjemplo()]));
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    fixture.detectChanges();

    expect(raiz().querySelector('app-tes-programado-estudio')).not.toBeNull();
    expect(raiz().querySelector('app-tes-programado-solicitar')).not.toBeNull();
    expect((raiz().querySelector('#pp-panel-solicitar') as HTMLElement).hidden).toBeTrue();
    expect(pestanas()[1].getAttribute('aria-selected')).toBe('true');
    expect(pestanas()[0].getAttribute('tabindex')).toBe('-1');

    // Al volver a «Solicitar» no se repite ninguna consulta: nunca se desmontó.
    pestanas()[0].click();
    fixture.detectChanges();
    expect((raiz().querySelector('#pp-panel-solicitar') as HTMLElement).hidden).toBeFalse();
    expect(raiz().querySelector('app-tes-programado-estudio')).toBeNull();
    http.expectNone(URL_QUINCENAS);
  });

  it('«Base de quincena» se monta al entrar y carga la primera quincena', () => {
    pantalla.elegir('base');
    fixture.detectChanges();
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    const base = http.expectOne(r => r.url === URL_BASE);
    expect(base.request.params.get('quincena')).toBe('2026-11-15');
    base.flush({ items: [] });
    fixture.detectChanges();
    expect(raiz().querySelector('app-tes-programado-base-quincena')).not.toBeNull();
    expect(raiz().textContent).toContain('Aprobados para la quincena del 15/11/2026');
  });

  it('las flechas, Inicio y Fin mueven entre pestañas', () => {
    const barra = raiz().querySelector('[role="tablist"]') as HTMLElement;
    const tecla = (key: string) => {
      barra.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      fixture.detectChanges();
    };

    tecla('End');
    expect(pantalla.pestana()).toBe('base');
    http.expectOne(URL_QUINCENAS).flush([]);

    tecla('ArrowRight');                       // da la vuelta
    expect(pantalla.pestana()).toBe('solicitar');

    tecla('ArrowLeft');
    expect(pantalla.pestana()).toBe('base');
    http.expectOne(URL_QUINCENAS).flush([]);

    tecla('Home');
    expect(pantalla.pestana()).toBe('solicitar');

    tecla('a');                                // cualquier otra tecla no cambia nada
    expect(pantalla.pestana()).toBe('solicitar');
  });

  // ── Envíos en vuelo ───────────────────────────────────────────────────────────────────────────

  it('con una solicitud en vuelo, enVuelo() es true y no se cambia de pestaña (ni con clic, ni con teclado)', async () => {
    const solicitar = fixture.debugElement.query(By.directive(SolicitarProgramado)).componentInstance as SolicitarProgramado;
    solicitar.alElegirPersona(PERSONA);
    http.expectOne(r => r.url === URL_PANEL).flush(panelDeEjemplo({ condiciones: CONDICIONES }));
    fixture.detectChanges();
    solicitar.valorTexto.set('200000');
    fixture.detectChanges();
    expect(pantalla.enVuelo()).toBeFalse();

    const envio = solicitar.solicitar();
    const post = http.expectOne(r => r.url === URL_LISTA && r.method === 'POST');
    fixture.detectChanges();
    expect(pantalla.enVuelo()).toBeTrue();
    expect(pestanas()[0].disabled).toBeFalse();
    expect(pestanas()[1].disabled).toBeTrue();
    expect(pestanas()[2].disabled).toBeTrue();
    expect(raiz().textContent).toContain('espera su resultado (o resuelve la duda) para cambiar de pestaña');

    pestanas()[1].click();
    pantalla.elegir('estudio');
    const barra = raiz().querySelector('[role="tablist"]') as HTMLElement;
    barra.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    fixture.detectChanges();
    expect(pantalla.pestana()).toBe('solicitar');
    http.expectNone(r => r.url === URL_LISTA && r.method === 'GET');
    http.expectNone(URL_QUINCENAS);

    post.flush(programadoCreado());
    await envio;
    http.expectOne(r => r.url === URL_PANEL).flush(panelDeEjemplo({ condiciones: CONDICIONES }));
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    fixture.detectChanges();
    expect(pantalla.enVuelo()).toBeFalse();
    expect(pestanas()[1].disabled).toBeFalse();

    pantalla.elegir('estudio');
    fixture.detectChanges();
    expect(pantalla.pestana()).toBe('estudio');
    http.expectOne(r => r.url === URL_LISTA && r.method === 'GET').flush(paginaDe([]));
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
  });

  it('enVuelo() también delega en «Estudio» y en «Base de quincena» cuando están montadas', () => {
    pantalla.elegir('estudio');
    fixture.detectChanges();
    http.expectOne(r => r.url === URL_LISTA && r.method === 'GET').flush(paginaDe([]));
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    fixture.detectChanges();
    const estudio = fixture.debugElement.query(By.directive(EstudioProgramado)).componentInstance as EstudioProgramado;
    const enVueloEstudio = spyOn(estudio, 'enVuelo').and.returnValue(true);
    expect(pantalla.enVuelo()).toBeTrue();
    pantalla.elegir('base');
    expect(pantalla.pestana()).toBe('estudio');

    enVueloEstudio.and.returnValue(false);
    expect(pantalla.enVuelo()).toBeFalse();
    pantalla.elegir('base');
    fixture.detectChanges();
    expect(pantalla.pestana()).toBe('base');
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    http.expectOne(r => r.url === URL_BASE).flush({ items: [] });
    fixture.detectChanges();

    const base = fixture.debugElement.query(By.directive(BaseQuincenaProgramados)).componentInstance as BaseQuincenaProgramados;
    spyOn(base, 'enVuelo').and.returnValue(true);
    expect(pantalla.enVuelo()).toBeTrue();
    pantalla.elegir('solicitar');
    expect(pantalla.pestana()).toBe('base');
    expect(recargar()).toBeTrue();
  });

  // ── Ajuste 4: recargar o cerrar la pestaña del navegador ──────────────────────────────────────

  it('recargar o cerrar con un envío en vuelo o en duda hace que el navegador pregunte (beforeunload); sin nada, no', () => {
    const solicitar = fixture.debugElement.query(By.directive(SolicitarProgramado)).componentInstance as SolicitarProgramado;
    expect(recargar()).toBeFalse();
    solicitar.enviando.set(true);
    expect(recargar()).toBeTrue();
    solicitar.enviando.set(false);
    expect(recargar()).toBeFalse();
    solicitar.incierto.set({ estado: 0, codigo: null, mensaje: 'Sin respuesta', datos: {}, sinConexion: true, sinPermiso: false });
    expect(recargar()).toBeTrue();
    solicitar.incierto.set(null);
    expect(recargar()).toBeFalse();
  });

  it('tras un F5 con una solicitud en duda, la pantalla abre bloqueada en «Solicitar» y vuelve a avisar al salir', () => {
    fixture.destroy();
    sessionStorage.setItem(ALMACEN_SOLICITUD_EN_DUDA, JSON.stringify({
      clave: '11111111-2222-4333-8444-555555555555',
      enviado: { solicitud: { numero_documento: '1099999001', monto: 200000, cuotas: 4, observacion: null }, nombre: null },
      en: '2026-11-12T16:00:00Z',
    }));
    fixture = TestBed.createComponent(PrestamoProgramado);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(URL_QUINCENAS).flush(quincenasDeEjemplo());
    http.expectOne(r => r.url === URL_PANEL).flush(panelDeEjemplo({ condiciones: CONDICIONES }));
    const consulta = http.expectOne(r => r.url === URL_LISTA && r.method === 'GET');
    expect(consulta.request.params.get('q')).toBe('1099999001');
    consulta.flush(paginaDe([]));
    fixture.detectChanges();

    expect(pantalla.enVuelo()).toBeTrue();
    expect(pestanas()[1].disabled).toBeTrue();
    expect(pestanas()[2].disabled).toBeTrue();
    expect(raiz().textContent).toContain('No sabemos si la solicitud quedó registrada');
    pantalla.elegir('estudio');
    expect(pantalla.pestana()).toBe('solicitar');
    expect(recargar()).toBeTrue();
  });
});
