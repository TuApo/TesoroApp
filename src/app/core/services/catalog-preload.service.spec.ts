import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpErrorResponse, HttpHeaders, HttpResponse } from '@angular/common/http';
import { Observable, of, throwError } from 'rxjs';

import { CatalogPreloadService } from './catalog-preload.service';
import { NetworkStatusService } from './network-status.service';
import { PermissionsService } from './permissions.service';
import { CABECERA_DESDE_CACHE } from '../interceptors/offline.interceptor';

const CLAVE = 'catalogPreload:lastRun';
const bien = () => of(new HttpResponse({ status: 200, body: [] as any[] }));

describe('CatalogPreloadService: sello «al día»', () => {
  let responder: (url: string) => Observable<any>;
  let svc: CatalogPreloadService;
  let timeoutAntes: number;

  beforeEach(() => {
    timeoutAntes = jasmine.DEFAULT_TIMEOUT_INTERVAL;
    jasmine.DEFAULT_TIMEOUT_INTERVAL = 30_000;
    localStorage.clear();
    localStorage.setItem('token', 'no-jwt');
    localStorage.setItem('user', '{}');
    responder = bien;
    TestBed.configureTestingModule({
      providers: [
        { provide: NetworkStatusService, useValue: { isOnline: true, isOnline$: of(false) } },
        // Con todas las rutas sin permiso quedan solo las semillas y los catálogos transversales.
        { provide: PermissionsService, useValue: { canReadRoute: () => false } },
        { provide: HttpClient, useValue: { get: (url: string) => responder(url) } },
      ],
    });
    svc = TestBed.inject(CatalogPreloadService);
  });

  afterEach(() => {
    jasmine.DEFAULT_TIMEOUT_INTERVAL = timeoutAntes;
    localStorage.clear();
  });

  const fallo = (status: number) => throwError(() => new HttpErrorResponse({ status }));

  it('todo bien: sella', async () => {
    await svc.preload();
    expect(localStorage.getItem(CLAVE)).toBeTruthy();
  });

  for (const status of [429, 503, 0]) {
    it(`una semilla con ${status}: no sella`, async () => {
      responder = (url) => url.includes('meta') ? fallo(status) : bien();
      await svc.preload();
      expect(localStorage.getItem(CLAVE)).toBeNull();
    });
  }

  it('403 no impide sellar: repetir no lo arregla', async () => {
    responder = (url) => url.includes('meta') ? fallo(403) : bien();
    await svc.preload();
    expect(localStorage.getItem(CLAVE)).toBeTruthy();
  });

  it('lo servido desde la caché local tras un 503 no cuenta como descargado', async () => {
    responder = () => of(new HttpResponse({
      status: 200, body: [], headers: new HttpHeaders({ [CABECERA_DESDE_CACHE]: '1' }),
    }));
    await svc.preload();
    expect(localStorage.getItem(CLAVE)).toBeNull();
  });

  it('tras una descarga parcial espera antes de repetir; forzar no espera', async () => {
    responder = () => fallo(503);
    await svc.preload();
    expect((await svc.preload()).omitido).toBe('reintento pendiente');

    responder = bien;
    expect((await svc.preloadNow()).omitido).toBeNull();
    expect(localStorage.getItem(CLAVE)).toBeTruthy();
  });
});
