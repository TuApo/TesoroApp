/**
 * «¿Olvidaste tu contraseña?» — qué le dice el login a la persona cuando ms-auth-admin niega
 * la recuperación (freno contra la fuerza bruta, 2026-11-08).
 *
 * El backend explica cada negativa en `message`: 429 (bloqueo de 24 h, espera de 15 min,
 * máximo del día, suspensión global) y 403 (cuenta no activa). verificar-otp responde un 401
 * genérico («Credenciales invalidas») tanto para un código errado como para uno ya anulado
 * tras 5 errados: esa cuenta la lleva el front.
 */
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import Swal from 'sweetalert2';

import { LoginComponent, MAX_INTENTOS_CODIGO_OTP } from './login.component';
import { ErrorLoginSinRed, LoginService } from '../service/login.service';
import { OfflineSyncService } from '../../../core/services/offline-sync.service';
import { CatalogPreloadService } from '../../../core/services/catalog-preload.service';
import { QuickAccessService } from '../../../core/security/quick-access.service';

// Textos de OtpRecoveryService (ms-auth-admin), tal como llegan en `message`.
const MSG_BLOQUEADA = 'Por seguridad bloqueamos la recuperación de esta cuenta durante 24 horas: '
  + 'hubo demasiados códigos errados. Si necesitas entrar antes, comunícate con tu oficina.';
const MSG_LIMITE_VENTANA = 'Ya te enviamos varios códigos hace poco. Revisa tu correo, '
  + 'también la carpeta de spam, o intenta de nuevo en 15 minutos.';
const MSG_LIMITE_DIA = 'Ya enviamos el máximo de códigos de hoy a esta cuenta. '
  + 'Intenta de nuevo mañana o comunícate con tu oficina.';
const MSG_LIMITE_GLOBAL = 'Hay demasiadas solicitudes de recuperación en este momento. '
  + 'Intenta de nuevo en una hora o comunícate con tu oficina.';
const MSG_CUENTA_INACTIVA = 'Esta cuenta no está activa. Comunícate con tu oficina para activarla.';

/** Error con el cuerpo del GlobalExceptionHandler de commons. */
function errorHttp(status: number, message?: string): HttpErrorResponse {
  return new HttpErrorResponse({
    status,
    error: message === undefined ? null : { ok: false, message, path: '/gestion_admin/auth/x/' },
  });
}

describe('LoginComponent · recuperación de clave', () => {
  let comp: LoginComponent;
  let loginS: jasmine.SpyObj<LoginService>;
  let fire: jasmine.Spy;

  /** Lo que mostró el último Swal.fire. */
  const ultimoAviso = () => fire.calls.mostRecent().args[0] as { icon: string; title: string; text: string };

  beforeEach(() => {
    loginS = jasmine.createSpyObj<LoginService>('LoginService', ['solicitarOtp', 'verificarOtp', 'resetContrasena']);
    const qa = jasmine.createSpyObj<QuickAccessService>('QuickAccessService', ['disponible']);
    qa.disponible.and.resolveTo(false);

    TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: LoginService, useValue: loginS },
        { provide: QuickAccessService, useValue: qa },
        { provide: MatDialog, useValue: jasmine.createSpyObj('MatDialog', ['open']) },
        { provide: OfflineSyncService, useValue: {} },
        { provide: CatalogPreloadService, useValue: {} },
      ],
    });
    // Solo interesa la lógica de los avisos: la plantilla (escena animada, Material) no se pinta.
    TestBed.overrideComponent(LoginComponent, { set: { template: '', imports: [] } });

    comp = TestBed.createComponent(LoginComponent).componentInstance;
    comp.ngOnInit();
    fire = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: true } as any);
  });

  /** Paso 1 hecho: código enviado a la cuenta 1234567 y en la pantalla de verificar. */
  async function conCodigoEnviado(): Promise<void> {
    loginS.solicitarOtp.and.resolveTo({ correo_enmascarado: 'j***n@empresa.com' });
    comp.otpRequestForm.setValue({ login: '1234567' });
    await comp.onSolicitarOtp();
    expect(comp.vista()).toBe('verificar-otp');
    fire.calls.reset();
  }

  async function verificar(codigo = '123456'): Promise<void> {
    comp.otpVerifyForm.setValue({ codigo });
    await comp.onVerificarOtp();
  }

  describe('verificar código', () => {
    beforeEach(conCodigoEnviado);

    for (const [caso, msg] of [
      ['bloqueo de 24 h', MSG_BLOQUEADA],
      ['suspensión global', MSG_LIMITE_GLOBAL],
    ] as const) {
      it(`429 (${caso}): muestra el texto del backend`, async () => {
        loginS.verificarOtp.and.rejectWith(errorHttp(429, msg));
        await verificar();
        expect(ultimoAviso().text).toBe(msg);
        expect(ultimoAviso().title).toBe('Recuperación en pausa');
      });
    }

    it('403: muestra el texto del backend', async () => {
      loginS.verificarOtp.and.rejectWith(errorHttp(403, MSG_CUENTA_INACTIVA));
      await verificar();
      expect(ultimoAviso().text).toBe(MSG_CUENTA_INACTIVA);
      expect(ultimoAviso().title).toBe('Cuenta no activa');
    });

    it('401: no enseña el «Credenciales invalidas» del backend e invita a reenviar', async () => {
      loginS.verificarOtp.and.rejectWith(errorHttp(401, 'Credenciales invalidas'));
      await verificar();
      expect(ultimoAviso().title).toBe('Código incorrecto');
      expect(ultimoAviso().text).not.toContain('Credenciales');
      expect(ultimoAviso().text).toContain('«Reenviar código»');
      expect(comp.vista()).toBe('verificar-otp');
    });

    it(`401 número ${MAX_INTENTOS_CODIGO_OTP}: el código quedó anulado, sin ofrecer otro intento`, async () => {
      loginS.verificarOtp.and.rejectWith(errorHttp(401, 'Credenciales invalidas'));
      for (let i = 1; i < MAX_INTENTOS_CODIGO_OTP; i++) {
        await verificar();
        expect(ultimoAviso().title).withContext(`errado ${i}`).toBe('Código incorrecto');
      }
      await verificar();
      expect(ultimoAviso().title).toBe('Código anulado');
      expect(ultimoAviso().text).toContain('ya no sirve');
      expect(ultimoAviso().text).toContain('«Reenviar código»');
      expect(ultimoAviso().text).not.toMatch(/revísalo|inténtalo de nuevo|intenta de nuevo/i);

      // Y sigue anulado: el backend responde el mismo 401 a un código quemado.
      await verificar();
      expect(ultimoAviso().title).toBe('Código anulado');
    });

    it('un código nuevo (reenviar) vuelve a dar los 5 intentos', async () => {
      loginS.verificarOtp.and.rejectWith(errorHttp(401, 'Credenciales invalidas'));
      for (let i = 0; i < MAX_INTENTOS_CODIGO_OTP; i++) await verificar();
      expect(ultimoAviso().title).toBe('Código anulado');

      await comp.reenviarOtp();
      expect(ultimoAviso().title).toBe('Código reenviado');

      await verificar();
      expect(ultimoAviso().title).toBe('Código incorrecto');
    });

    it('un reenvío NEGADO no repone los intentos (el código anulado sigue anulado)', async () => {
      loginS.verificarOtp.and.rejectWith(errorHttp(401, 'Credenciales invalidas'));
      for (let i = 0; i < MAX_INTENTOS_CODIGO_OTP; i++) await verificar();

      loginS.solicitarOtp.and.rejectWith(errorHttp(429, MSG_LIMITE_VENTANA));
      await comp.reenviarOtp();
      await verificar();
      expect(ultimoAviso().title).toBe('Código anulado');
    });

    it('otro error (red, 5xx): texto fijo, sin el cuerpo del gateway', async () => {
      loginS.verificarOtp.and.rejectWith(errorHttp(503, 'Service Unavailable'));
      await verificar();
      expect(ultimoAviso().text).toBe('No se pudo verificar el código. Intenta de nuevo.');
    });

    it('429 sin cuerpo: cae al texto fijo', async () => {
      loginS.verificarOtp.and.rejectWith(errorHttp(429));
      await verificar();
      expect(ultimoAviso().text).toBe('No se pudo verificar el código. Intenta de nuevo.');
    });

    it('acierto: pasa a la nueva contraseña', async () => {
      loginS.verificarOtp.and.resolveTo({ reset_token: 'tok' });
      await verificar();
      expect(comp.vista()).toBe('nueva-contrasena');
      expect(fire).not.toHaveBeenCalled();
    });
  });

  describe('reenviar código', () => {
    beforeEach(conCodigoEnviado);

    for (const [caso, status, msg, titulo] of [
      ['espera de 15 min', 429, MSG_LIMITE_VENTANA, 'Recuperación en pausa'],
      ['máximo del día', 429, MSG_LIMITE_DIA, 'Recuperación en pausa'],
      ['bloqueo de 24 h', 429, MSG_BLOQUEADA, 'Recuperación en pausa'],
      ['suspensión global', 429, MSG_LIMITE_GLOBAL, 'Recuperación en pausa'],
      ['cuenta no activa', 403, MSG_CUENTA_INACTIVA, 'Cuenta no activa'],
      ['correo que no salió', 400, 'No se pudo enviar el correo de verificación. Intenta de nuevo en unos minutos.', 'Error'],
    ] as const) {
      it(`${status} (${caso}): muestra el texto del backend`, async () => {
        loginS.solicitarOtp.and.rejectWith(errorHttp(status, msg));
        await comp.reenviarOtp();
        expect(ultimoAviso().text).toBe(msg);
        expect(ultimoAviso().title).toBe(titulo);
        expect(comp.vista()).toBe('verificar-otp');
        expect(comp.otpLoading()).toBeFalse();
      });
    }

    it('sin cuerpo: texto fijo', async () => {
      loginS.solicitarOtp.and.rejectWith(errorHttp(0));
      await comp.reenviarOtp();
      expect(ultimoAviso().text).toBe('No se pudo reenviar el código. Intenta de nuevo.');
    });
  });

  describe('solicitar código (paso 1)', () => {
    it('429: muestra el texto del backend con su título', async () => {
      loginS.solicitarOtp.and.rejectWith(errorHttp(429, MSG_LIMITE_DIA));
      comp.otpRequestForm.setValue({ login: '1234567' });
      await comp.onSolicitarOtp();
      expect(ultimoAviso().text).toBe(MSG_LIMITE_DIA);
      expect(ultimoAviso().title).toBe('Recuperación en pausa');
      expect(comp.vista()).toBe('login');
    });
  });

  describe('nueva contraseña (paso 3)', () => {
    it('403: cuenta desactivada después de pedir el código', async () => {
      loginS.resetContrasena.and.rejectWith(errorHttp(403, MSG_CUENTA_INACTIVA));
      comp.newPasswordForm.setValue({ password: 'nueva', confirmar: 'nueva' });
      await comp.onResetContrasena();
      expect(ultimoAviso().text).toBe(MSG_CUENTA_INACTIVA);
      expect(ultimoAviso().title).toBe('Cuenta no activa');
    });
  });
});

/**
 * 2026-11-08: el login con la clave INICIAL (= número de documento) ya no da sesión. ms-auth-admin
 * responde 403 `{codigo: 'CLAVE_INICIAL', message, login_recuperacion}` sin token; el login pide
 * el código al correo principal con ese documento, deja crear una clave (que no sea el documento)
 * y entra con ella.
 */
describe('LoginComponent · clave inicial (= documento)', () => {
  const DOC = '1005851505';
  const MSG = 'Por seguridad, su clave inicial (su número de documento) ya no sirve para entrar. '
    + 'Le enviaremos un código a su correo para que cree una clave nueva.';

  let comp: LoginComponent;
  let loginS: jasmine.SpyObj<LoginService>;
  let qa: jasmine.SpyObj<QuickAccessService>;
  let fire: jasmine.Spy;
  const ultimoAviso = () => fire.calls.mostRecent().args[0] as { icon: string; title: string; text: string };

  function claveInicial(conDocumento = true): HttpErrorResponse {
    return new HttpErrorResponse({
      status: 403,
      error: { ok: false, codigo: 'CLAVE_INICIAL', message: MSG, mensaje: MSG,
        ...(conDocumento ? { login_recuperacion: DOC } : {}) },
    });
  }

  beforeEach(() => {
    loginS = jasmine.createSpyObj<LoginService>('LoginService',
      ['login', 'solicitarOtp', 'verificarOtp', 'resetContrasena', 'olvidarCredencialSinRed']);
    loginS.olvidarCredencialSinRed.and.resolveTo();
    qa = jasmine.createSpyObj<QuickAccessService>('QuickAccessService', ['disponible', 'olvidar']);
    qa.disponible.and.resolveTo(false);
    qa.olvidar.and.resolveTo();

    TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: LoginService, useValue: loginS },
        { provide: QuickAccessService, useValue: qa },
        { provide: MatDialog, useValue: jasmine.createSpyObj('MatDialog', ['open']) },
        { provide: OfflineSyncService, useValue: { syncNow: () => Promise.resolve() } },
        { provide: CatalogPreloadService, useValue: { preload: () => Promise.resolve() } },
      ],
    });
    TestBed.overrideComponent(LoginComponent, { set: { template: '', imports: [] } });

    comp = TestBed.createComponent(LoginComponent).componentInstance;
    comp.ngOnInit();
    fire = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: true } as any);
    loginS.solicitarOtp.and.resolveTo({ correo_enmascarado: 'd***o@gmail.com' });
    // Sin rutas registradas: la navegación tras entrar no debe fallar la prueba.
    const router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    spyOn(router, 'navigate').and.resolveTo(true);
  });

  afterEach(() => {
    for (const k of ['token', 'user', 'debe_cambiar_password']) localStorage.removeItem(k);
  });

  async function entrar(login = DOC, password = DOC): Promise<void> {
    comp.loginForm.patchValue({ login, password });
    await comp.onSubmit();
  }

  it('pide el código con el documento y pasa a «Ingresa el código», sin guardar token', async () => {
    loginS.login.and.rejectWith(claveInicial());
    await entrar('dueno@gmail.com', DOC);

    expect(loginS.solicitarOtp).toHaveBeenCalledOnceWith(DOC);
    expect(comp.vista()).toBe('verificar-otp');
    expect(comp.claveInicial()).toBeTrue();
    expect(comp.correoEnmascarado()).toBe('d***o@gmail.com');
    expect(comp.loginForm.value.password).toBe('');
    expect(localStorage.getItem('token')).toBeNull();
    expect(ultimoAviso().title).toBe('Cree una clave nueva');
    expect(ultimoAviso().text).toContain(MSG);
    expect(ultimoAviso().text).toContain('d***o@gmail.com');
    expect(ultimoAviso().text).not.toMatch(/credenciales|incorrect/i);
  });

  it('borra la credencial para entrar sin red (guardaba la cédula), por el login y por el documento', async () => {
    loginS.login.and.rejectWith(claveInicial());
    await entrar('dueno@gmail.com', DOC);
    expect(loginS.olvidarCredencialSinRed).toHaveBeenCalledWith('dueno@gmail.com', DOC);
  });

  it('volver a entrar con la cédula antes de 15 min no pide otro código (anularía el del buzón)', async () => {
    loginS.login.and.rejectWith(claveInicial());
    await entrar();
    comp.volverAlLogin();
    await entrar();
    expect(loginS.solicitarOtp).toHaveBeenCalledTimes(1);
    expect(comp.vista()).toBe('verificar-otp');
    expect(comp.correoEnmascarado()).toBe('d***o@gmail.com');
    expect(ultimoAviso().title).toBe('Revise su correo');

    // «Reenviar código» sí pide otro.
    await comp.reenviarOtp();
    expect(loginS.solicitarOtp).toHaveBeenCalledTimes(2);
  });

  it('sin login_recuperacion usa la clave tecleada (la inicial ES el documento)', async () => {
    loginS.login.and.rejectWith(claveInicial(false));
    await entrar('alterno@yahoo.com', ` ${DOC} `);
    expect(loginS.solicitarOtp).toHaveBeenCalledOnceWith(DOC);
  });

  it('si el envío se niega (tope del freno), lo dice y se queda en el login', async () => {
    loginS.login.and.rejectWith(claveInicial());
    loginS.solicitarOtp.and.rejectWith(new HttpErrorResponse({
      status: 429, error: { message: MSG_LIMITE_DIA },
    }));
    await entrar();
    expect(comp.vista()).toBe('login');
    expect(comp.claveInicial()).toBeFalse();
    expect(ultimoAviso().title).toBe('Recuperación en pausa');
    expect(ultimoAviso().text).toContain(MSG_LIMITE_DIA);
  });

  it('un 403 que no es CLAVE_INICIAL sigue siendo «Credenciales inválidas»', async () => {
    loginS.login.and.rejectWith(new HttpErrorResponse({ status: 403, error: { message: 'Prohibido' } }));
    await entrar();
    expect(loginS.solicitarOtp).not.toHaveBeenCalled();
    expect(ultimoAviso().title).toBe('Credenciales inválidas');
  });

  describe('clave ya cambiada (escribe la cédula pero ya creó otra)', () => {
    const MSG_YA = 'Usted ya creó una contraseña nueva, así que su número de documento ya no sirve para entrar.';
    function yaCambiada(conDocumento = true): HttpErrorResponse {
      return new HttpErrorResponse({
        status: 401,
        error: { ok: false, codigo: 'CLAVE_YA_CAMBIADA', message: MSG_YA, mensaje: MSG_YA,
          ...(conDocumento ? { login_recuperacion: DOC } : {}) },
      });
    }

    it('dice que use la contraseña que creó, no «Credenciales inválidas», y no manda código solo', async () => {
      loginS.login.and.rejectWith(yaCambiada());
      await entrar('dueno@gmail.com', DOC);
      const aviso = fire.calls.mostRecent().args[0] as any;
      expect(aviso.title).toBe('Use la contraseña que usted creó');
      expect(aviso.text).toBe(MSG_YA);
      expect(aviso.showDenyButton).toBeTrue();
      expect(loginS.solicitarOtp).not.toHaveBeenCalled();
      expect(comp.loginForm.value.password).toBe('');
      expect(comp.loginForm.value.login).toBe('dueno@gmail.com');
      expect(comp.vista()).not.toBe('verificar-otp');
    });

    it('«No la recuerdo» pide el código con el documento y pasa a «Ingresa el código»', async () => {
      loginS.login.and.rejectWith(yaCambiada());
      fire.and.returnValues(Promise.resolve({ isDenied: true } as any), Promise.resolve({ isConfirmed: true } as any));
      await entrar('dueno@gmail.com', DOC);
      expect(loginS.solicitarOtp).toHaveBeenCalledOnceWith(DOC);
      expect(comp.vista()).toBe('verificar-otp');
    });

    it('sin login_recuperacion no ofrece el código', async () => {
      loginS.login.and.rejectWith(yaCambiada(false));
      await entrar('dueno@gmail.com', DOC);
      expect((fire.calls.mostRecent().args[0] as any).showDenyButton).toBeFalse();
      expect(loginS.solicitarOtp).not.toHaveBeenCalled();
    });
  });

  // Reunión del 20-nov-2026: la oficina debe poder distinguir clave mala, cuenta bloqueada y falta de red.
  it('401: dice que el servidor SÍ recibió el ingreso', async () => {
    loginS.login.and.rejectWith(new HttpErrorResponse({ status: 401, error: { message: 'Credenciales invalidas' } }));
    await entrar('cuenta@gmail.com', 'Clave123');
    expect(ultimoAviso().title).toBe('Credenciales inválidas');
    expect(ultimoAviso().text).toContain('El servidor recibió el ingreso');
  });

  it('sin comunicación: no culpa a la clave, ofrece «Reintentar» y reintenta una vez', async () => {
    loginS.login.and.returnValues(
      Promise.reject(new ErrorLoginSinRed('Este equipo no logra comunicarse con el servidor…', 'sin-credencial')),
      Promise.reject(new HttpErrorResponse({ status: 401 })),
    );
    await entrar('cuenta@gmail.com', 'Clave123');
    expect(loginS.login).toHaveBeenCalledTimes(2);
    const primero = fire.calls.argsFor(0)[0] as any;
    expect(primero.title).toBe('Sin comunicación con el servidor');
    expect(primero.confirmButtonText).toBe('Reintentar');
    expect(ultimoAviso().title).toBe('Credenciales inválidas');
  });

  it('sin red con la clave inicial guardada: solo «Entendido», sin reintento', async () => {
    loginS.login.and.rejectWith(new ErrorLoginSinRed('Su clave inicial…', 'clave-inicial'));
    await entrar('cuenta@gmail.com', 'Clave123');
    expect(loginS.login).toHaveBeenCalledTimes(1);
    expect((ultimoAviso() as any).confirmButtonText).toBe('Entendido');
  });

  it('5xx: error del servidor, no de la clave', async () => {
    loginS.login.and.rejectWith(new HttpErrorResponse({ status: 503 }));
    await entrar('cuenta@gmail.com', 'Clave123');
    expect(ultimoAviso().title).toBe('El servidor no pudo atender el ingreso');
    expect(ultimoAviso().text).toContain('(503)');
    expect(ultimoAviso().text).toContain('No es un problema de su usuario ni de su contraseña');
  });

  it('429: demasiados intentos, con el texto del servidor si viene', async () => {
    loginS.login.and.rejectWith(new HttpErrorResponse({ status: 429, error: { message: 'Espere 5 minutos.' } }));
    await entrar('cuenta@gmail.com', 'Clave123');
    expect(ultimoAviso().title).toBe('Demasiados intentos');
    expect(ultimoAviso().text).toContain('Espere 5 minutos.');
  });

  it('desde el acceso rápido: borra el acceso guardado (guardaba la cédula) y sigue igual', async () => {
    loginS.login.and.rejectWith(claveInicial());
    await (comp as any).autenticar(DOC, DOC, 'acceso-rapido');
    expect(qa.olvidar).toHaveBeenCalled();
    expect(comp.accesoRapido()).toBeNull();
    expect(comp.vista()).toBe('verificar-otp');
  });

  describe('clave nueva', () => {
    beforeEach(async () => {
      loginS.login.and.rejectWith(claveInicial());
      await entrar();
      loginS.verificarOtp.and.resolveTo({ reset_token: 'tok' });
      comp.otpVerifyForm.setValue({ codigo: '123456' });
      await comp.onVerificarOtp();
      expect(comp.vista()).toBe('nueva-contrasena');
      fire.calls.reset();
      loginS.login.calls.reset();
    });

    it('no deja poner el documento como clave nueva (tampoco con puntos)', async () => {
      comp.newPasswordForm.setValue({ password: '1.005.851.505', confirmar: '1.005.851.505' });
      await comp.onResetContrasena();
      expect(loginS.resetContrasena).not.toHaveBeenCalled();
      comp.newPasswordForm.setValue({ password: DOC, confirmar: DOC });
      await comp.onResetContrasena();
      expect(loginS.resetContrasena).not.toHaveBeenCalled();
      expect(ultimoAviso().title).toBe('Elija otra clave');
      expect(comp.vista()).toBe('nueva-contrasena');
    });

    it('al guardarla entra con ella (documento + clave nueva) y sale del modo clave inicial', async () => {
      loginS.resetContrasena.and.resolveTo(undefined as any);
      loginS.login.and.resolveTo({ token: 't', user: { id: 'u1', rol: { nombre: 'ASPIRANTE' } } } as any);
      comp.newPasswordForm.setValue({ password: 'Mi.Clave-2026', confirmar: 'Mi.Clave-2026' });

      await comp.onResetContrasena();

      expect(loginS.resetContrasena).toHaveBeenCalledOnceWith('tok', 'Mi.Clave-2026');
      expect(loginS.login).toHaveBeenCalledOnceWith(DOC, 'Mi.Clave-2026');
      expect(comp.claveInicial()).toBeFalse();
      expect(localStorage.getItem('token')).toBe('t');
    });
  });

  it('la recuperación normal («¿Olvidaste tu contraseña?») no cambia: sin modo clave inicial', async () => {
    comp.otpRequestForm.setValue({ login: '1234567' });
    await comp.onSolicitarOtp();
    expect(comp.claveInicial()).toBeFalse();
    loginS.verificarOtp.and.resolveTo({ reset_token: 'tok' });
    comp.otpVerifyForm.setValue({ codigo: '123456' });
    await comp.onVerificarOtp();
    loginS.resetContrasena.and.resolveTo(undefined as any);
    comp.newPasswordForm.setValue({ password: '1234567', confirmar: '1234567' });
    await comp.onResetContrasena();
    expect(loginS.resetContrasena).toHaveBeenCalled();
    expect(loginS.login).not.toHaveBeenCalled();
    expect(comp.vista()).toBe('login');
  });
});
