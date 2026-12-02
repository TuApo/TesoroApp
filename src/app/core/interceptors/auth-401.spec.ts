import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpHeaders, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';

import { environment } from '../../../environments/environment';
import { interceptor } from './auth.interceptor';
import { CLAVE_REFRESH, guardarRefresh } from '../security/renovacion-token';

const API = environment.apiUrl;
const URL_X = `${API}/gestion_hr/personas`;

function jwt(expEnSeg: number): string {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${b64({ alg: 'HS512' })}.${b64({ exp: Math.floor(Date.now() / 1000) + expEnSeg })}.firma`;
}
const VIGENTE = jwt(3600);
const REFRESH = jwt(7 * 86400);

async function esperar(cond: () => boolean, ms = 3000): Promise<void> {
  const fin = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > fin) throw new Error('tiempo agotado');
    await new Promise(r => setTimeout(r, 5));
  }
}

describe('auth.interceptor: un 401 no vacía lo descargado sin un refresh rechazado', () => {
  let http: HttpClient;
  let ctrl: HttpTestingController;
  let router: jasmine.SpyObj<Router>;
  let clearCache: jasmine.Spy;
  let fetchSpy: jasmine.Spy;
  const electronAntes = (window as any).electron;

  const respuesta = (status: number) =>
    Promise.resolve(new Response('{}', { status, headers: { 'Content-Type': 'application/json' } }));

  const pedir401 = async (cabeceras?: HttpHeaders) => {
    let error: any;
    http.get(URL_X, { headers: cabeceras }).subscribe({ error: e => (error = e) });
    ctrl.expectOne(URL_X).flush(null, { status: 401, statusText: 'Unauthorized' });
    await esperar(() => error !== undefined);
    await new Promise(r => setTimeout(r, 10));
    return error;
  };

  beforeEach(() => {
    localStorage.clear();
    guardarRefresh(null);
    localStorage.setItem('token', VIGENTE);
    localStorage.setItem('catalogPreload:lastRun', 'x');
    fetchSpy = spyOn(window, 'fetch');
    clearCache = jasmine.createSpy('clearCache').and.resolveTo({ success: true });
    (window as any).electron = { db: { clearCache } };
    router = jasmine.createSpyObj<Router>('Router', ['navigate', 'navigateByUrl']);
    router.navigateByUrl.and.resolveTo(true);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([interceptor])),
        provideHttpClientTesting(),
        { provide: Router, useValue: router },
      ],
    });
    http = TestBed.inject(HttpClient);
    ctrl = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    (window as any).electron = electronAntes;
    localStorage.clear();
    guardarRefresh(null);
  });

  it('refresh rechazado por el servidor: cierra sesión y vacía la caché', async () => {
    localStorage.setItem(CLAVE_REFRESH, REFRESH);
    fetchSpy.and.callFake(() => respuesta(401));
    await pedir401();
    expect(clearCache).toHaveBeenCalled();
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('catalogPreload:lastRun')).toBeNull();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('servidor de auth caído (503): la sesión sigue y no se toca nada', async () => {
    localStorage.setItem(CLAVE_REFRESH, REFRESH);
    fetchSpy.and.callFake(() => respuesta(503));
    await pedir401();
    expect(clearCache).not.toHaveBeenCalled();
    expect(localStorage.getItem('token')).toBe(VIGENTE);
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('renovación sin red: la sesión sigue y no se toca nada', async () => {
    localStorage.setItem(CLAVE_REFRESH, REFRESH);
    fetchSpy.and.callFake(() => Promise.reject(new TypeError('Failed to fetch')));
    await pedir401();
    expect(clearCache).not.toHaveBeenCalled();
    expect(localStorage.getItem('token')).toBe(VIGENTE);
  });

  it('sin refresh: va al login, pero conserva la caché', async () => {
    await pedir401();
    expect(clearCache).not.toHaveBeenCalled();
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('catalogPreload:lastRun')).toBe('x');
    expect(router.navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('401 de la cola en segundo plano: ni saca al usuario ni borra nada', async () => {
    await pedir401(new HttpHeaders({ 'X-Offline-Sync': 'true' }));
    expect(clearCache).not.toHaveBeenCalled();
    expect(localStorage.getItem('token')).toBe(VIGENTE);
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });
});
