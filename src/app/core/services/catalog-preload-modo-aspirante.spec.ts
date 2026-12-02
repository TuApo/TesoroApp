/**
 * Precarga de catálogos en modo aspirante (18-nov-2026): defensa además del login, porque la
 * disparan también la reconexión y el ciclo de offline-sync.
 */
import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpResponse } from '@angular/common/http';
import { of } from 'rxjs';

import { CatalogPreloadService } from './catalog-preload.service';
import { NetworkStatusService } from './network-status.service';
import { PermissionsService } from './permissions.service';

describe('CatalogPreloadService: modo aspirante', () => {
  let get: jasmine.Spy;
  let svc: CatalogPreloadService;
  let timeoutAntes: number;

  const conRol = (rol: string, roles: string[] = [rol]) =>
    localStorage.setItem('user', JSON.stringify({ id: 'u', rol: { nombre: rol }, roles: roles.map((nombre) => ({ nombre })) }));

  beforeEach(() => {
    timeoutAntes = jasmine.DEFAULT_TIMEOUT_INTERVAL;
    jasmine.DEFAULT_TIMEOUT_INTERVAL = 30_000;
    localStorage.clear();
    localStorage.setItem('token', 'no-jwt');
    get = jasmine.createSpy('get').and.callFake(() => of(new HttpResponse({ status: 200, body: [] as any[] })));
    TestBed.configureTestingModule({
      providers: [
        { provide: NetworkStatusService, useValue: { isOnline: true, isOnline$: of(false) } },
        { provide: PermissionsService, useValue: { canReadRoute: () => false } },
        { provide: HttpClient, useValue: { get } },
      ],
    });
    svc = TestBed.inject(CatalogPreloadService);
  });

  afterEach(() => {
    jasmine.DEFAULT_TIMEOUT_INTERVAL = timeoutAntes;
    localStorage.clear();
  });

  for (const [rol, roles] of [['ASPIRANTE', ['ASPIRANTE']], ['SIN-ASIGNAR', ['SIN-ASIGNAR']]] as const) {
    it(`${rol}: no pide nada, ni forzada («Actualizar parametrización»)`, async () => {
      conRol(rol, [...roles]);
      expect((await svc.preload()).omitido).toBe('modo aspirante');
      expect((await svc.preloadNow()).omitido).toBe('modo aspirante');
      expect(get).not.toHaveBeenCalled();
      expect(localStorage.getItem('catalogPreload:lastRun')).toBeNull();
    });
  }

  it('OPERARIO y personal: precargan como siempre', async () => {
    for (const rol of ['OPERARIO', 'CONTRATACION']) {
      get.calls.reset();
      localStorage.removeItem('catalogPreload:lastRun');
      conRol(rol);
      expect((await svc.preload()).omitido).withContext(rol).toBeNull();
      expect(get).withContext(rol).toHaveBeenCalled();
    }
  });

  it('se decide en cada llamada: si después entra alguien del personal en el mismo equipo, precarga', async () => {
    conRol('ASPIRANTE');
    expect((await svc.preload()).omitido).toBe('modo aspirante');
    conRol('NOMINA');
    expect((await svc.preload()).omitido).toBeNull();
    expect(get).toHaveBeenCalled();
  });
});
