import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import Swal from 'sweetalert2';

import { environment } from '@/environments/environment';
import { ErrorLoginSinRed, LoginService, esClaveDeDocumento, esFallaDeRed } from './login.service';
import { DiagnosticoConexionService, DiagnosticoRed, mensajeSinComunicacion } from './diagnostico-conexion.service';
import { NetworkStatusService } from '../../../core/services/network-status.service';
import { puenteOffline } from '../../../core/offline/puente-offline';
import { marcarValidacion, plazoVencido, PREFIJO_VALIDADO } from '../../../core/security/plazo-offline';
import { plazoOfflineGuard } from '../../../core/guards/plazo-offline.guard';
import { clearLocalStorage } from '../../../core/utils/safe-storage';

const URL_LOGIN = `${environment.apiUrl}/gestion_admin/auth/login/`;
const LOGIN = 'prueba.offline@tuapo.co';
const CLAVE_CRED = `auth_offline_${LOGIN}`;
const DIA = 86_400_000;
const RESPUESTA = {
  token: 'access', refresh_token: 'refresh-que-rota', user: { numero_de_documento: '77' },
};

const SIN_API: DiagnosticoRed = { equipoSinRed: false, apiResponde: false, paginaResponde: true };

describe('login sin red en móvil (APK, IndexedDB)', () => {
  let svc: LoginService;
  let ctrl: HttpTestingController;
  let red: { isOnline: boolean; isOnline$: any; markOffline: jasmine.Spy; markOnline: jasmine.Spy };
  let diag: { diagnosticar: jasmine.Spy };
  const capacitorAntes = (window as any).Capacitor;
  const electronAntes = (window as any).electron;

  const db = () => puenteOffline().db;

  /** Con el latido en «sin red» el POST sale tras mirar la credencial local (asíncrono). */
  const esperarPost = async () => {
    for (let i = 0; i < 100; i++) {
      const r = ctrl.match(URL_LOGIN);
      if (r.length) return r[0];
      await new Promise(res => setTimeout(res, 10));
    }
    throw new Error('el POST de login no salió');
  };
  const sinRespuesta = async () =>
    (await esperarPost()).error(new ProgressEvent('error'), { status: 0, statusText: '' });

  const entrarConRed = async (password = 'secreta') => {
    red.isOnline = true;
    const p = svc.login(LOGIN, password);
    ctrl.expectOne(URL_LOGIN).flush(RESPUESTA);
    return p;
  };

  beforeEach(async () => {
    (window as any).electron = undefined;
    (window as any).Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
    localStorage.clear();
    red = {
      isOnline: true, isOnline$: of(true),
      markOffline: jasmine.createSpy('markOffline'), markOnline: jasmine.createSpy('markOnline'),
    };
    diag = { diagnosticar: jasmine.createSpy('diagnosticar').and.resolveTo(SIN_API) };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: NetworkStatusService, useValue: red },
        { provide: DiagnosticoConexionService, useValue: diag },
      ],
    });
    svc = TestBed.inject(LoginService);
    ctrl = TestBed.inject(HttpTestingController);
    await db().cacheInvalidatePrefix(CLAVE_CRED);
  });

  afterEach(async () => {
    await db().cacheInvalidatePrefix(CLAVE_CRED);
    (window as any).Capacitor = capacitorAntes;
    (window as any).electron = electronAntes;
    localStorage.clear();
  });

  it('entra sin red tras un login con red, sin contraseña en claro ni refresh', async () => {
    await entrarConRed();
    const guardada = await db().cacheGet(CLAVE_CRED);
    expect(JSON.stringify(guardada)).not.toContain('secreta');
    expect(JSON.stringify(guardada)).not.toContain('refresh-que-rota');

    red.isOnline = false;
    const r = await svc.login(LOGIN, 'secreta');
    expect(r._sinRed).toBeTrue();
    expect(r.token).toBe('access');
    expect(r['refresh_token']).toBeUndefined();
  });

  it('un registro antiguo con refresh guardado tampoco lo restaura', async () => {
    await entrarConRed();
    const g = await db().cacheGet(CLAVE_CRED);
    g.datos.refresh_token = 'revocado';
    await db().cacheSave({ url: CLAVE_CRED, data: JSON.stringify(g) });
    red.isOnline = false;
    expect((await svc.login(LOGIN, 'secreta'))['refresh_token']).toBeUndefined();
  });

  it('contraseña errada sin red: intenta el servidor y, sin respuesta, error propio; no entra', async () => {
    await entrarConRed();
    red.isOnline = false;
    const p = svc.login(LOGIN, 'otra');
    await sinRespuesta();
    await expectAsync(p).toBeRejectedWith(jasmine.any(ErrorLoginSinRed));
  });

  // 2026-11-08: la clave inicial (= documento) ya no abre sesión en el servidor (403 CLAVE_INICIAL).
  // Quien entró con ella antes dejó su verificador en el equipo: sin red no debe servir.
  it('con la clave inicial (= documento) no entra sin red y anula la credencial guardada', async () => {
    red.isOnline = true;
    const p = svc.login(LOGIN, '1005851505');
    ctrl.expectOne(URL_LOGIN).flush({ ...RESPUESTA, user: { numero_de_documento: '1005851505' } });
    await p;
    expect((await db().cacheGet(CLAVE_CRED))?.sal).toBeTruthy();

    red.isOnline = false;
    const err = await svc.login(LOGIN, '1005851505').then(() => null, e => e);
    expect(err).toEqual(jasmine.any(ErrorLoginSinRed));
    expect(err.codigo).toBe('clave-inicial');
    expect(err.message).toContain('Conéctese a internet');
    expect((await db().cacheGet(CLAVE_CRED))?.sal).toBeFalsy();
  });

  it('olvidarCredencialSinRed anula solo esa entrada (la caché borra por prefijo)', async () => {
    const otra = `${CLAVE_CRED}x`;
    await entrarConRed();
    await db().cacheSave({ url: otra, data: JSON.stringify({ v: 1, sal: 's', hash: 'h', datos: {} }) });
    try {
      await svc.olvidarCredencialSinRed(LOGIN, '');
      expect((await db().cacheGet(CLAVE_CRED))?.sal).toBeFalsy();
      expect((await db().cacheGet(otra))?.sal).toBe('s');
      red.isOnline = false;
      const p = svc.login(LOGIN, 'secreta');
      await sinRespuesta();
      await expectAsync(p).toBeRejectedWith(jasmine.any(ErrorLoginSinRed));
    } finally {
      await db().cacheInvalidatePrefix(otra);
    }
  });

  it('esClaveDeDocumento: misma regla que el backend', () => {
    for (const v of ['1005851505', ' 1005851505 ', '1.005.851.505', '01005851505', 'C1005851505', 'c-1005851505']) {
      expect(esClaveDeDocumento(v, '1005851505')).withContext(v).toBeTrue();
    }
    for (const v of ['1005851505x', '10058515051', 'Mi1005851505Clave', '']) {
      expect(esClaveDeDocumento(v, '1005851505')).withContext(v).toBeFalse();
    }
    expect(esClaveDeDocumento('77', '77')).withContext('núcleo corto').toBeFalse();
    expect(esClaveDeDocumento('x', null)).toBeFalse();
  });

  it('la credencial sobrevive a Limpiar caché y al logout', async () => {
    await entrarConRed();
    await db().cacheSave({ url: '/x', data: '{}' });
    await db().clearCache();
    clearLocalStorage();
    expect(await db().cacheGet('/x')).toBeNull();
    red.isOnline = false;
    expect((await svc.login(LOGIN, 'secreta'))._sinRed).toBeTrue();
  });

  it('pasados 14 días sin validar no entra y lo dice', async () => {
    await entrarConRed();
    const g = await db().cacheGet(CLAVE_CRED);
    g.validado_en = Date.now() - 15 * DIA;
    await db().cacheSave({ url: CLAVE_CRED, data: JSON.stringify(g) });
    localStorage.removeItem(PREFIJO_VALIDADO + '77');
    red.isOnline = false;
    let error: any;
    await svc.login(LOGIN, 'secreta').catch(e => (error = e));
    expect(error?.codigo).toBe('plazo-vencido');
  });

  it('una renovación reciente cuenta como validación', async () => {
    await entrarConRed();
    const g = await db().cacheGet(CLAVE_CRED);
    g.validado_en = Date.now() - 15 * DIA;
    await db().cacheSave({ url: CLAVE_CRED, data: JSON.stringify(g) });
    marcarValidacion('77');
    red.isOnline = false;
    expect((await svc.login(LOGIN, 'secreta'))._sinRed).toBeTrue();
  });

  it('en navegador no se guarda credencial', async () => {
    (window as any).Capacitor = undefined;
    await entrarConRed();
    expect(await db().cacheGet(CLAVE_CRED)).toBeNull();
  });

  it('status 0 en el POST entra con la credencial local y marca sin red', async () => {
    await entrarConRed();
    const p = svc.login(LOGIN, 'secreta');
    ctrl.expectOne(URL_LOGIN).error(new ProgressEvent('error'), { status: 0 });
    expect((await p)._sinRed).toBeTrue();
    expect(red.markOffline).toHaveBeenCalled();
  });

  it('504 del service worker también usa la credencial local', async () => {
    await entrarConRed();
    const p = svc.login(LOGIN, 'secreta');
    ctrl.expectOne(URL_LOGIN).flush(null, { status: 504, statusText: 'Gateway Timeout' });
    expect((await p)._sinRed).toBeTrue();
  });

  // Reunión del 20-nov-2026: a Daniel le entraba la cuenta de Ana Paula y a ella no; su intento nunca
  // llegó al servidor porque el latido marcaba «sin red» y el login se cortaba sin enviar nada.
  describe('navegador con el latido en «sin red» (caso 20-nov)', () => {
    beforeEach(() => { (window as any).Capacitor = undefined; red.isOnline = false; });

    it('igual envía el ingreso; si el servidor responde, entra y corrige el estado de red', async () => {
      const p = svc.login(LOGIN, 'secreta');
      (await esperarPost()).flush(RESPUESTA);
      const r = await p;
      expect(r.token).toBe('access');
      expect(r._sinRed).toBeUndefined();
      expect(red.markOnline).toHaveBeenCalled();
    });

    it('si no llega, dice qué alcanza el equipo y no culpa a la contraseña', async () => {
      const p = svc.login(LOGIN, 'secreta');
      await sinRespuesta();
      const err = await p.then(() => null, e => e);
      expect(err).toEqual(jasmine.any(ErrorLoginSinRed));
      expect(err.codigo).toBe('sin-credencial');
      expect(err.message).toContain('no logra llegar a api.tuapo.co');
      expect(err.message).toContain('No es un problema de su usuario ni de su contraseña');
      expect(err.message).not.toContain('Sin red solo se puede entrar');
      expect(red.markOffline).toHaveBeenCalled();
    });

    it('un 401 llega tal cual (credenciales), no como falta de red', async () => {
      const p = svc.login(LOGIN, 'mala');
      (await esperarPost()).flush({ message: 'Credenciales invalidas' }, { status: 401, statusText: 'Unauthorized' });
      const err = await p.then(() => null, e => e);
      expect(err).not.toEqual(jasmine.any(ErrorLoginSinRed));
      expect(err.status).toBe(401);
      expect(diag.diagnosticar).not.toHaveBeenCalled();
    });

    it('504 con el API respondiendo después: «ya está respondiendo», sin marcar sin red', async () => {
      diag.diagnosticar.and.resolveTo({ equipoSinRed: false, apiResponde: true, paginaResponde: true });
      const p = svc.login(LOGIN, 'secreta');
      (await esperarPost()).flush(null, { status: 504, statusText: 'Gateway Timeout' });
      const err = await p.then(() => null, e => e);
      expect(err.message).toContain('ya está respondiendo');
      expect(red.markOffline).not.toHaveBeenCalled();
    });
  });

  it('esFallaDeRed: 0, 504 y timeout sí; 401, 403, 423, 500 no', () => {
    for (const e of [{ status: 0 }, { status: 504 }, { name: 'TimeoutError' }]) {
      expect(esFallaDeRed(e)).withContext(JSON.stringify(e)).toBeTrue();
    }
    for (const s of [401, 403, 423, 429, 500, 503]) {
      expect(esFallaDeRed({ status: s })).withContext(String(s)).toBeFalse();
    }
  });

  it('mensajeSinComunicacion distingue equipo sin red, sin API, bache y app instalada', () => {
    const base = { equipoSinRed: false, apiResponde: false, paginaResponde: null };
    expect(mensajeSinComunicacion({ ...base, apiResponde: true }, false)).toContain('ya está respondiendo');
    expect(mensajeSinComunicacion({ ...base, equipoSinRed: true }, false)).toContain('está sin internet');
    expect(mensajeSinComunicacion({ ...base, paginaResponde: true }, false)).toContain('activador de red interna');
    expect(mensajeSinComunicacion(base, false)).toContain('no logra comunicarse con el servidor');
    expect(mensajeSinComunicacion(base, true)).toContain('Sin red solo se puede entrar');
    for (const d of [{ ...base, equipoSinRed: true }, { ...base, paginaResponde: true }, base]) {
      expect(mensajeSinComunicacion(d, false)).toContain('No es un problema de su usuario ni de su contraseña');
    }
  });

  describe('sesión abierta sin red (guard)', () => {
    const correr = () => TestBed.runInInjectionContext(() => plazoOfflineGuard({} as any, {} as any));

    beforeEach(() => {
      spyOn(Swal, 'fire').and.resolveTo({} as any);
      localStorage.setItem('user', JSON.stringify({ numero_de_documento: '77' }));
    });

    it('con el plazo vencido y sin red saca al login', () => {
      marcarValidacion('77', Date.now() - 15 * DIA);
      red.isOnline = false;
      expect(TestBed.inject(Router).serializeUrl(correr() as any)).toBe('/');
    });

    it('con red, o dentro del plazo, deja pasar', () => {
      marcarValidacion('77', Date.now() - 15 * DIA);
      red.isOnline = true;
      expect(correr()).toBeTrue();
      marcarValidacion('77', Date.now() - DIA);
      red.isOnline = false;
      expect(correr()).toBeTrue();
    });
  });

  it('plazoVencido: sin fecha no bloquea; reloj retrasado sí', () => {
    const ahora = Date.now();
    expect(plazoVencido(null, ahora)).toBeFalse();
    expect(plazoVencido(ahora - 13 * DIA, ahora)).toBeFalse();
    expect(plazoVencido(ahora - 15 * DIA, ahora)).toBeTrue();
    expect(plazoVencido(ahora + 2 * DIA, ahora)).toBeTrue();
  });

  it('el puente devuelve la cola por id', async () => {
    const a = await db().saveRequestQueue({ method: 'POST', url: '/orden-a' });
    const b = await db().saveRequestQueue({ method: 'POST', url: '/orden-b' });
    const ids = (await db().getPendingRequests({ userId: null })).map((f: any) => f.id);
    expect(ids.indexOf(a.id)).toBeLessThan(ids.indexOf(b.id));
    await db().deleteRequest(a.id);
    await db().deleteRequest(b.id);
  });
});
