import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { InfoNodo, TurnosApiBase, normalizarUrlNodo } from './turnos-api-base.service';
import { nodoInterceptor, SIN_COLA_OFFLINE } from './nodo.interceptor';

const NODO = 'http://192.168.1.20:8787';
const info = (modo: InfoNodo['modo']): InfoNodo => ({ nodo_id: 'n', oficina_id: 'o', oficina_nombre: 'Of', modo, version: '1', ip_lan: '192.168.1.20', puerto: 8787 });

describe('TurnosApiBase', () => {
  let base: TurnosApiBase;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withInterceptors([nodoInterceptor])), provideHttpClientTesting()] });
    base = TestBed.inject(TurnosApiBase);
  });

  function conNodo(modo: InfoNodo['modo']): void {
    base.nodoUrl.set(NODO);
    base.info.set(info(modo));
    base.alcanzable.set(true);
  }

  it('en la web, sin nodo, siempre usa la nube', () => {
    expect(base.base).toBe(`${environment.apiUrl}/api/v1/turnos`);
    expect(base.basePublica).toBe(`${environment.apiUrl}/api/v1/public/turnos`);
    expect(base.usandoNodo()).toBeFalse();
    expect(base.sinInternet()).toBeFalse();
  });

  it('el asesor sigue con la nube en NUBE y pasa al nodo en ISLA y RECONCILIANDO', () => {
    conNodo('NUBE');
    expect(base.urlActiva()).toBe(environment.apiUrl);
    conNodo('ISLA');
    expect(base.urlActiva()).toBe(NODO);
    expect(base.sinInternet()).toBeTrue();
    conNodo('RECONCILIANDO');
    expect(base.urlActiva()).toBe(NODO);
    expect(base.sinInternet()).toBeFalse();
  });

  it('un reproductor prefiere el nodo en cualquier modo y usa la nube si el nodo cae', () => {
    conNodo('NUBE');
    base.rolReproductor.set(true);
    expect(base.urlActiva()).toBe(NODO);
    base.alcanzable.set(false);
    expect(base.urlActiva()).toBe(environment.apiUrl);
  });

  it('con el nodo caído, el asesor no se queda apuntando a él', () => {
    conNodo('ISLA');
    base.alcanzable.set(false);
    expect(base.urlActiva()).toBe(environment.apiUrl);
    expect(base.sinInternet()).toBeFalse();
  });

  it('el SSE se reescribe hacia la base vigente, sin tocar otras API', () => {
    conNodo('ISLA');
    expect(base.reescribir(`${environment.apiUrl}/api/v1/turnos/eventos/mios`)).toBe(`${NODO}/api/v1/turnos/eventos/mios`);
    expect(base.reescribir(`${environment.apiUrl}/api/v1/public/turnos/pantalla/X/eventos`)).toBe(`${NODO}/api/v1/public/turnos/pantalla/X/eventos`);
    expect(base.reescribir(`${environment.apiUrl}/api/v1/hr/algo`)).toBe(`${environment.apiUrl}/api/v1/hr/algo`);
  });

  it('completa lo que escribe una persona', () => {
    expect(normalizarUrlNodo('192.168.1.20')).toBe(NODO);
    expect(normalizarUrlNodo('http://192.168.1.20:8787/')).toBe(NODO);
  });

  describe('interceptor', () => {
    let http: HttpClient;
    let ctrl: HttpTestingController;
    beforeEach(() => { http = TestBed.inject(HttpClient); ctrl = TestBed.inject(HttpTestingController); });

    it('sin nodo no toca nada', () => {
      http.get(`${environment.apiUrl}/api/v1/turnos/x`).subscribe();
      const r = ctrl.expectOne(`${environment.apiUrl}/api/v1/turnos/x`);
      expect(r.request.context.get(SIN_COLA_OFFLINE)).toBeFalse();
      expect(r.request.headers.has('X-Token-Equipo')).toBeFalse();
      r.flush({});
    });

    it('lo que va al nodo lleva el token del equipo y no pasa por la cola offline', () => {
      conNodo('ISLA');
      base.tokenEquipo.set('tk');
      http.post(`${NODO}/api/v1/turnos/llamar`, {}, { context: new HttpContext() }).subscribe();
      const r = ctrl.expectOne(`${NODO}/api/v1/turnos/llamar`);
      expect(r.request.headers.get('X-Token-Equipo')).toBe('tk');
      expect(r.request.context.get(SIN_COLA_OFFLINE)).toBeTrue();
      r.flush({});
    });

    it('oficina con nodo: lo de turnos a la nube tampoco se encola, y el token no sale a internet', () => {
      conNodo('NUBE');
      base.tokenEquipo.set('tk');
      http.post(`${environment.apiUrl}/api/v1/turnos/llamar`, {}).subscribe();
      const r = ctrl.expectOne(`${environment.apiUrl}/api/v1/turnos/llamar`);
      expect(r.request.context.get(SIN_COLA_OFFLINE)).toBeTrue();
      expect(r.request.headers.has('X-Token-Equipo')).toBeFalse();
      r.flush({});
    });

    it('otras API de una oficina con nodo siguen por la cola', () => {
      conNodo('ISLA');
      http.post(`${environment.apiUrl}/api/v1/hr/algo`, {}).subscribe();
      const r = ctrl.expectOne(`${environment.apiUrl}/api/v1/hr/algo`);
      expect(r.request.context.get(SIN_COLA_OFFLINE)).toBeFalse();
      r.flush({});
    });

    it('SOLO_CON_INTERNET llega con un mensaje que explica', () => {
      conNodo('ISLA');
      let msg = '';
      http.put(`${NODO}/api/v1/turnos/oficinas/1`, {}).subscribe({ error: e => { msg = e.error.message; } });
      ctrl.expectOne(`${NODO}/api/v1/turnos/oficinas/1`).flush({ codigo: 'SOLO_CON_INTERNET' }, { status: 503, statusText: 'x' });
      expect(msg).toContain('con internet');
    });
  });
});
