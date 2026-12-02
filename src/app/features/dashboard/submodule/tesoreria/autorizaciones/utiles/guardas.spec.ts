import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree, provideRouter } from '@angular/router';

import { PermissionsService } from '../../../../../../core/services/permissions.service';
import { routes } from '../autorizaciones.routes';
import { CLAVE_VOLVER_A, destinoTrasLogin } from '../../../../../../core/guards/acceso-contratacion.guard';
import { ACCESO_PANTALLAS, conPermisoDe, conSesionParaValidar } from './guardas';

/**
 * F5: por URL directa a una pantalla de autorizaciones solo entra quien puede leer su módulo del
 * menú (o el de la pantalla vieja que reemplaza). Cerrada: sin árbol o sin ese módulo, no entra.
 */
describe('utiles/guardas · conPermisoDe (acceso por permiso del menú)', () => {
  let legibles: string[];

  beforeEach(() => {
    jasmine.clock().install();
    legibles = [];
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: PermissionsService, useValue: { canReadExactRoute: (r: string) => legibles.includes(r) } },
      ],
    });
  });

  afterEach(() => jasmine.clock().uninstall());

  const correr = (rutas: readonly string[]) => TestBed.runInInjectionContext(
    () => conPermisoDe(rutas, 'Bono de mercado')({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot));

  it('entra quien puede leer la pantalla vieja que se reemplaza (antes del menú nuevo)', () => {
    legibles = ['/dashboard/authorizations/market-bonus'];
    expect(correr(ACCESO_PANTALLAS.bonoMercado)).toBeTrue();
  });

  it('entra quien tiene la entrada nueva del menú (después del menú nuevo)', () => {
    legibles = ['/dashboard/tesoreria/autorizaciones/prestamo-programado'];
    expect(correr(ACCESO_PANTALLAS.programado)).toBeTrue();
  });

  it('calamidad: vale cualquiera de sus dos pantallas viejas', () => {
    legibles = ['/dashboard/authorizations/money-loan'];
    expect(correr(ACCESO_PANTALLAS.calamidad)).toBeTrue();
    legibles = ['/dashboard/money-loan/emergency-loan'];
    expect(correr(ACCESO_PANTALLAS.calamidad)).toBeTrue();
  });

  it('sin permiso (aunque tenga OTRA pantalla de tesorería) no entra: va al inicio', () => {
    legibles = ['/dashboard/money-loan/emergency-loan', '/dashboard/history/authorizations-history'];
    const r = correr(ACCESO_PANTALLAS.bonoMercado);
    expect(r instanceof UrlTree).toBeTrue();
    expect(TestBed.inject(Router).serializeUrl(r as UrlTree)).toBe('/dashboard');
  });

  it('sin árbol de permisos no entra (cerrada)', () => {
    legibles = [];
    expect(correr(ACCESO_PANTALLAS.calamidad) instanceof UrlTree).toBeTrue();
  });

  it('Validar comprobante: entra quien opere cualquier pantalla que imprime libranza, también Bono feria', () => {
    for (const ruta of ['/dashboard/tesoreria/autorizaciones/bono-mercado', '/dashboard/tesoreria/feria',
      '/dashboard/tesoreria/autorizaciones/prestamo-calamidad', '/dashboard/tesoreria/autorizaciones/prestamo-programado',
      '/dashboard/money-loan/emergency-loan']) {
      legibles = [ruta];
      expect(correr(ACCESO_PANTALLAS.validar)).withContext(ruta).toBeTrue();
    }
    legibles = ['/dashboard/tesoreria/historial', '/dashboard/tesoreria/inicio'];
    expect(correr(ACCESO_PANTALLAS.validar) instanceof UrlTree).toBeTrue();
  });

  it('todas las pantallas llevan la guarda; las que mueven dinero, además, no se dejan con un envío en vuelo', () => {
    const conPantalla = routes.filter(r => !!r.loadComponent);
    expect(conPantalla.length).toBe(5);
    for (const r of conPantalla) {
      const nombre = String(r.path ?? 'matcher');
      // «Validar comprobante» lleva primero la de sesión (vuelve tras el login, L-T-D4c) y después la de permiso.
      expect(r.canActivate?.length).withContext(nombre).toBe(nombre.startsWith('validar') ? 2 : 1);
      if (nombre.startsWith('validar')) expect(r.canActivate?.[0]).withContext(nombre).toBe(conSesionParaValidar);
      // «Validar comprobante» solo lee: no tiene envíos que cuidar.
      expect(r.canDeactivate?.length ?? 0).withContext(nombre).toBe(nombre.startsWith('validar') ? 0 : 1);
    }
    expect(conPantalla.filter(r => String(r.path).startsWith('validar')).map(r => r.path)).toEqual(['validar', 'validar/:codigo']);
  });
});

/**
 * L-T-D4c: el QR de la libranza abierto sin sesión (cámara del celular) va al login y, tras entrar, vuelve a
 * «Validar comprobante» con ese número. Con sesión, manda el permiso de la pantalla (`conPermisoDe`).
 */
describe('utiles/guardas · conSesionParaValidar (volver tras el login)', () => {
  const RUTA = '/dashboard/tesoreria/autorizaciones/validar/MER-261111-0007';
  let token: string | null;
  let legibles: string[];

  beforeEach(() => {
    jasmine.clock().install();
    token = localStorage.getItem('token');
    localStorage.removeItem('token');
    localStorage.removeItem('Authorization');
    sessionStorage.removeItem(CLAVE_VOLVER_A);
    legibles = [];
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: PermissionsService, useValue: { canReadExactRoute: (r: string) => legibles.includes(r) } },
      ],
    });
  });

  afterEach(() => {
    jasmine.clock().uninstall();
    localStorage.removeItem('token');
    if (token !== null) localStorage.setItem('token', token);
    sessionStorage.removeItem(CLAVE_VOLVER_A);
  });

  const correr = (url: string) => TestBed.runInInjectionContext(
    () => conSesionParaValidar({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot));

  it('sin sesión: recuerda el destino, manda al login y el login vuelve a ESE número (una vez)', () => {
    const r = correr(RUTA);
    expect(r instanceof UrlTree).toBeTrue();
    expect(TestBed.inject(Router).serializeUrl(r as UrlTree)).toBe('/');
    expect(destinoTrasLogin()).toBe(RUTA);
    expect(destinoTrasLogin()).toBe('/dashboard');
  });

  it('el destino se valida al LEERLO tras el login: si alguien altera el almacenamiento, va al inicio', () => {
    expect(correr(RUTA) instanceof UrlTree).toBeTrue();
    expect(sessionStorage.getItem(CLAVE_VOLVER_A)).toBe(RUTA);
    for (const alterado of [
      'https://evil.example/', '//evil.example', '/dashboard/users', `${RUTA}?x=1`, `${RUTA}/../../users`, 'javascript:alert(1)',
    ]) {
      sessionStorage.setItem(CLAVE_VOLVER_A, alterado);           // lo que quedó guardado ya no es lo que guardó la guarda
      expect(destinoTrasLogin()).withContext(alterado).toBe('/dashboard');
    }
  });

  it('sin sesión y con un destino que no es el patrón exacto: tras el login va al inicio, como hoy', () => {
    for (const url of [`${RUTA}?x=1`, '/dashboard/tesoreria/autorizaciones/validar', '/dashboard/tesoreria/autorizaciones/validar/mer-1']) {
      expect(correr(url) instanceof UrlTree).withContext(url).toBeTrue();
      expect(destinoTrasLogin()).withContext(url).toBe('/dashboard');
    }
  });

  it('con sesión no hace nada (no toca el destino); el permiso lo decide conPermisoDe, que sigue mandando', () => {
    localStorage.setItem('token', 'x.y.z');
    expect(correr(RUTA)).toBeTrue();
    expect(sessionStorage.getItem(CLAVE_VOLVER_A)).toBeNull();
    // Sin ninguna de las pantallas que imprimen libranza: al inicio, aunque haya llegado por el QR.
    const sinPermiso = TestBed.runInInjectionContext(() => conPermisoDe(ACCESO_PANTALLAS.validar, 'Validar comprobante')(
      {} as ActivatedRouteSnapshot, { url: RUTA } as RouterStateSnapshot));
    expect(sinPermiso instanceof UrlTree).toBeTrue();
    expect(TestBed.inject(Router).serializeUrl(sinPermiso as UrlTree)).toBe('/dashboard');
    legibles = ['/dashboard/tesoreria/autorizaciones/bono-mercado'];
    expect(TestBed.runInInjectionContext(() => conPermisoDe(ACCESO_PANTALLAS.validar, 'Validar comprobante')(
      {} as ActivatedRouteSnapshot, { url: RUTA } as RouterStateSnapshot))).toBeTrue();
  });
});

