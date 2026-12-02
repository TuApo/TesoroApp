import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, ParamMap, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';

import { environment } from '@/environments/environment';
import { SedeScopeService } from '@/app/shared/services/sede-scope/sede-scope.service';
import { EjecucionBonos } from '../ejecucion-bonos/ejecucion-bonos';
import { sedeDePrueba } from '../pruebas/datos-de-prueba';
import { BonoMercado } from './bono-mercado';
import { BonoMercadoPestanas } from './bono-mercado-pestanas';

const URL_PENDIENTES = `${environment.apiUrl}/gestion_tesoreria/v2/ejecucion/pendientes`;
const BASE = '/dashboard/tesoreria/autorizaciones/bono-mercado';

describe('BonoMercadoPestanas (Bono de mercado con pestañas Autorizar · Ejecución de bonos)', () => {
  let fixture: ComponentFixture<BonoMercadoPestanas>;
  let pantalla: BonoMercadoPestanas;
  let http: HttpTestingController;
  let parametros: BehaviorSubject<ParamMap>;
  let navegar: jasmine.Spy;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const paneles = (): HTMLElement[] => Array.from(raiz().querySelectorAll<HTMLElement>('[role="tabpanel"]'));
  const responderPendientes = () => {
    http.expectOne(r => r.url === URL_PENDIENTES).flush({ items: [], total: 0, pagina: 0, por_pagina: 50 });
    fixture.detectChanges();
  };

  const crear = (pestanaEnUrl?: string) => {
    parametros.next(convertToParamMap(pestanaEnUrl ? { pestana: pestanaEnUrl } : {}));
    fixture = TestBed.createComponent(BonoMercadoPestanas);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
  };

  beforeEach(async () => {
    parametros = new BehaviorSubject<ParamMap>(convertToParamMap({}));
    await TestBed.configureTestingModule({
      imports: [BonoMercadoPestanas],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: SedeScopeService, useValue: sedeDePrueba() },
        { provide: ActivatedRoute, useValue: { paramMap: parametros.asObservable() } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    navegar = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('abre en «Autorizar», con las dos pestañas y SIN mini tablero (D1: vista de cajeras)', () => {
    crear();
    expect(pantalla.pestana()).toBe('autorizar');
    const pestanas = Array.from(raiz().querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(pestanas.map(p => p.textContent?.trim())).toEqual(['shopping_cart Autorizar', 'point_of_sale Ejecución de bonos']);
    expect(pestanas[0].getAttribute('aria-selected')).toBe('true');
    expect(raiz().querySelector('app-tes-mini-tablero')).toBeNull();
    // «Validar comprobante» (D4) en la fila de las pestañas: se ve en las dos.
    const validar = raiz().querySelector<HTMLAnchorElement>('.marco-fila a.autz-validar');
    expect(validar?.textContent).toContain('Validar comprobante');
    expect(validar?.getAttribute('href')).toBe('/dashboard/tesoreria/autorizaciones/validar');
    expect(raiz().querySelector('app-tes-bono-mercado')).not.toBeNull();
    // La ejecución no se monta (ni pide su lista) hasta que se abre.
    expect(raiz().querySelector('app-tes-ejecucion-bonos')).toBeNull();
    http.expectNone(() => true);
  });

  it('al pasar a «Ejecución de bonos» pone la pestaña en la URL, la monta y oculta la otra sin destruirla', () => {
    crear();
    pantalla.irA('ejecucion');
    fixture.detectChanges();
    expect(navegar).toHaveBeenCalledOnceWith(`${BASE}/ejecucion`);
    responderPendientes();
    expect(pantalla.pestana()).toBe('ejecucion');
    expect(raiz().querySelector('app-tes-ejecucion-bonos')).not.toBeNull();
    expect(paneles().map(p => p.hidden)).toEqual([true, false]);
    // «Autorizar» sigue montada: lo que estuviera a medias no se pierde.
    expect(raiz().querySelector('app-tes-bono-mercado')).not.toBeNull();

    pantalla.irA('autorizar');
    fixture.detectChanges();
    expect(navegar).toHaveBeenCalledWith(BASE);
    expect(paneles().map(p => p.hidden)).toEqual([false, true]);
  });

  it('el enlace directo …/bono-mercado/ejecucion abre esa pestaña, y el botón atrás vuelve a «Autorizar»', () => {
    crear('ejecucion');
    responderPendientes();
    expect(pantalla.pestana()).toBe('ejecucion');
    expect(navegar).not.toHaveBeenCalled();                    // la URL ya estaba: no se navega de nuevo

    parametros.next(convertToParamMap({}));                    // «atrás» del navegador
    fixture.detectChanges();
    expect(pantalla.pestana()).toBe('autorizar');
  });

  it('una pestaña desconocida en la URL cae en «Autorizar»', () => {
    crear('otra');
    expect(pantalla.pestana()).toBe('autorizar');
    http.expectNone(() => true);
  });

  it('al volver a «Ejecución de bonos» se vuelve a pedir la lista (puede haber bonos recién autorizados)', () => {
    crear();
    pantalla.irA('ejecucion');
    fixture.detectChanges();
    responderPendientes();
    pantalla.irA('autorizar');
    fixture.detectChanges();
    pantalla.irA('ejecucion');
    fixture.detectChanges();
    responderPendientes();
  });

  it('ni al abrir ni al operar pide las cifras del tablero (`/informes/mini`): no le competen a la cajera', () => {
    crear();
    pantalla.irA('ejecucion');
    fixture.detectChanges();
    responderPendientes();
    (fixture.debugElement.query(By.directive(BonoMercado)).componentInstance as BonoMercado).operacionHecha.emit();
    (fixture.debugElement.query(By.directive(EjecucionBonos)).componentInstance as EjecucionBonos).operacionHecha.emit();
    fixture.detectChanges();
    expect(raiz().querySelector('app-tes-mini-tablero')).toBeNull();
    http.expectNone(r => r.url.includes('/informes/mini'));
  });

  it('con un envío en vuelo en una pestaña no deja cambiar de pestaña ni salir de la pantalla', () => {
    crear();
    const autorizar = fixture.debugElement.query(By.directive(BonoMercado)).componentInstance as BonoMercado;
    expect(pantalla.enVuelo()).toBeFalse();
    autorizar.autorizando.set(true);
    expect(pantalla.enVuelo()).toBeTrue();                     // lo consulta la guarda `sinEnviosEnVuelo` de la ruta
    pantalla.irA('ejecucion');
    expect(pantalla.pestana()).toBe('autorizar');
    expect(navegar).not.toHaveBeenCalled();
    autorizar.autorizando.set(false);
    expect(pantalla.enVuelo()).toBeFalse();
  });

  it('recargar o cerrar con un envío en vuelo hace que el navegador pregunte (beforeunload); sin envío, no', () => {
    crear();
    const autorizar = fixture.debugElement.query(By.directive(BonoMercado)).componentInstance as BonoMercado;
    // Se llama al manejador directamente: despachar `beforeunload` en `window` hace que Karma crea que la página se recargó.
    const salir = () => {
      const evento = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
      pantalla.alSalirDeLaPagina(evento);
      return evento.defaultPrevented;
    };
    expect(salir()).toBeFalse();
    autorizar.autorizando.set(true);
    expect(salir()).toBeTrue();
    autorizar.autorizando.set(false);
    expect(salir()).toBeFalse();
  });
});
