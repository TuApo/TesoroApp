import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';

import { environment } from '@/environments/environment';
import { TesoreriaService } from '../../../treasury/service/teroreria/tesoreria.service';
import { cargaDeEjemplo, opcionesDeFiltro } from '../../compartido/pruebas/datos-de-prueba';
import { CargasMasivas } from './cargas-masivas';

const RAIZ = `${environment.apiUrl}/gestion_tesoreria/v2`;
const URL_CARGAS = `${RAIZ}/saldos/cargas`;
const URL_FILTROS = `${RAIZ}/historial/filtros`;
const URL_RETIRADOS = `${RAIZ}/saldos/retirados`;
const URL_CARGAS_RETIROS = `${RAIZ}/activos/retiros/cargas`;

describe('CargasMasivas (saldos, retirados, base de saldos y cargas hechas)', () => {
  let fixture: ComponentFixture<CargasMasivas>;
  let pantalla: CargasMasivas;
  let http: HttpTestingController;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const pestana = (id: string): HTMLButtonElement => raiz().querySelector(`#cm-pestana-${id}`) as HTMLButtonElement;
  const panel = (id: string): HTMLElement | null => raiz().querySelector(`#cm-panel-${id}`);
  /** «Cargar retirados» pide sus cargas anteriores la primera vez que se abre (y con eso sabe si hay permiso). */
  const responderCargasRetiros = (estado = 200) => {
    const req = http.expectOne(r => r.url === URL_CARGAS_RETIROS);
    if (estado === 200) req.flush({ items: [], total: 0, pagina: 0, por_pagina: 25 });
    else req.flush({ codigo: null, mensaje: 'x' }, { status: estado, statusText: 'Error' });
    fixture.detectChanges();
  };

  /** Crea la pantalla y responde la consulta mínima con la que averigua si la persona administra tesorería. */
  const crear = (estado = 200, ultima: ReturnType<typeof cargaDeEjemplo> | null = null) => {
    fixture = TestBed.createComponent(CargasMasivas);
    pantalla = fixture.componentInstance;
    const sondeo = http.expectOne(r => r.url === URL_CARGAS);
    expect(sondeo.request.params.get('por_pagina')).toBe('1');
    if (estado === 200) {
      sondeo.flush({ items: ultima ? [ultima] : [], total: ultima ? 7 : 0, pagina: 0, por_pagina: 1 });
      // Sin mini tablero (D1): ya no pide los totales de retirados con saldo.
      http.expectNone(r => r.url === URL_RETIRADOS);
    }
    else sondeo.flush({ ok: false, codigo: estado === 409 ? 'MIGRACION_PENDIENTE' : undefined, error: 'x' }, { status: estado, statusText: 'Error' });
    fixture.detectChanges();
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CargasMasivas],
      providers: [
        provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([]),
        { provide: TesoreriaService, useValue: { actualizarParcial: jasmine.createSpy('actualizarParcial') } },
      ],
    })
      .compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('tiene las cuatro tareas y ya no ofrece «Insertar empleados (masivo)»', () => {
    crear();
    const rotulos = Array.from(raiz().querySelectorAll('[role=tab]')).map(t => (t.textContent ?? '').replace(/\s+/g, ' ').trim().split(' ').slice(1).join(' '));
    expect(rotulos).toEqual(['Actualizar saldos', 'Cargar retirados', 'Descargar base de saldos', 'Cargas hechas']);
    expect(texto()).not.toContain('Insertar empleados');
    // «Cargar retirados» reemplaza a «Actualizar estados» y no consulta nada hasta que se abre.
    expect(raiz().querySelector('app-tes-actualizar-estados')).toBeNull();
    expect(raiz().querySelector('app-tes-carga-retirados')).toBeNull();
    http.expectNone(r => r.url === URL_CARGAS_RETIROS);
    expect(pestana('saldos').getAttribute('aria-selected')).toBe('true');
    expect(panel('saldos')!.hidden).toBeFalse();
    expect(raiz().querySelector('app-tes-actualizacion-saldos')).not.toBeNull();
    expect(raiz().querySelector('app-tes-solo-administra')).toBeNull();
  });

  it('cambia de tarea sin perder la actualización de saldos ni la carga de retirados a medias', () => {
    crear();
    pestana('retirados').click();
    fixture.detectChanges();
    responderCargasRetiros();
    expect(pestana('retirados').getAttribute('aria-selected')).toBe('true');
    expect(panel('saldos')!.hidden).toBeTrue();
    expect(panel('retirados')!.hidden).toBeFalse();
    expect(raiz().querySelector('app-tes-carga-retirados')).not.toBeNull();
    // El componente de saldos sigue montado (oculto), con su estado.
    expect(raiz().querySelector('app-tes-actualizacion-saldos')).not.toBeNull();

    pestana('base').click();
    fixture.detectChanges();
    http.expectOne(URL_FILTROS).flush(opcionesDeFiltro());
    expect(raiz().querySelector('app-tes-base-saldos')).not.toBeNull();

    pestana('historial').click();
    fixture.detectChanges();
    http.expectOne(r => r.url === URL_CARGAS).flush({ items: [cargaDeEjemplo()], total: 1, pagina: 0, por_pagina: 25 });
    fixture.detectChanges();
    expect(raiz().querySelector('app-tes-historial-cargas')).not.toBeNull();
    expect(raiz().querySelector('app-tes-base-saldos')).toBeNull();
    // La carga de retirados se conserva oculta y no vuelve a consultar al volver.
    expect(raiz().querySelector('app-tes-carga-retirados')).not.toBeNull();
    pestana('retirados').click();
    fixture.detectChanges();
    http.expectNone(r => r.url === URL_CARGAS_RETIROS);
  });

  it('las flechas mueven entre pestañas', () => {
    crear();
    const lista = raiz().querySelector('[role=tablist]') as HTMLElement;
    lista.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    responderCargasRetiros();
    expect(pantalla.pestana()).toBe('retirados');
    lista.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    lista.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(pantalla.pestana()).toBe('historial');
  });

  it('D1 (16-nov): no lleva mini tablero, ni con cargas hechas ni sin ellas', () => {
    crear(200, cargaDeEjemplo());
    expect(raiz().querySelector('app-tes-mini-tablero')).toBeNull();
    expect(texto()).not.toContain('Última carga de saldos');
    expect(texto()).not.toContain('Retirados con saldo $');
  });

  it('si no hay tablas de cargas (409) la pantalla sigue igual, sin mini tablero', () => {
    crear(409);
    expect(raiz().querySelector('app-tes-mini-tablero')).toBeNull();
    expect(raiz().querySelector('[role=tablist]')).not.toBeNull();
  });

  it('si el servidor responde 403 explica, una vez y arriba, que es solo para quien administra tesorería', () => {
    crear(403);
    expect(pantalla.sinPermiso()).toBeTrue();
    expect(texto()).toContain('Esta pantalla es solo para quien administra tesorería');
    // «Cargar retirados» tiene su propio permiso (lo decide su servidor): la pestaña sigue ahí.
    expect(pestana('retirados')).not.toBeNull();
  });

  it('«Cargar retirados» con 403 muestra su propio aviso en lugar del contenido', () => {
    crear();
    pestana('retirados').click();
    fixture.detectChanges();
    responderCargasRetiros(403);
    const retirados = panel('retirados')!;
    expect(retirados.querySelector('app-tes-solo-administra')).not.toBeNull();
    expect((retirados.textContent ?? '').replace(/\s+/g, ' ')).toContain('no tiene permiso para cargar retirados');
    expect(retirados.querySelector('#cr-revisar')).toBeNull();
  });

  it('que falten las tablas de cargas (409) no es falta de permiso', () => {
    crear(409);
    expect(pantalla.sinPermiso()).toBeFalse();
    expect(raiz().querySelector('app-tes-solo-administra')).toBeNull();
  });
});
