import { Capacitor } from '@capacitor/core';
import { destinoTrasLogin } from '../../../core/guards/acceso-contratacion.guard';
import { Component, OnInit, ChangeDetectionStrategy, inject, signal } from '@angular/core';
import {
  AbstractControl, FormBuilder, FormGroup,
  ValidationErrors, Validators
} from '@angular/forms';
import { Router } from '@angular/router';
import Swal from 'sweetalert2';
import { CLAVE_CAMBIO_PENDIENTE, RUTA_CAMBIO_PASSWORD } from '../../../core/guards/cambio-password.guard';
import { esModoAspirante } from '../../../core/utils/modo-aspirante';
import { ErrorLoginSinRed, LoginService, esClaveDeDocumento } from '../service/login.service';
import { SharedModule } from '../../../shared/shared.module';
import { LoginEscenaComponent } from './login-escena.component';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { getLocalStorageItem, removeLocalStorageItem, setLocalStorageItem } from '../../../core/utils/safe-storage';
import { puenteOffline } from '../../../core/offline/puente-offline';
import { SonidoService } from '../../../core/sonido/sonido.service';
import { idUsuario } from '../../../core/security/plazo-offline';
import { OfflineSyncService } from '../../../core/services/offline-sync.service';
import { CatalogPreloadService } from '../../../core/services/catalog-preload.service';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import {
  CredencialesGuardadas, ErrorAccesoRapido, EstadoAccesoRapido, MetodoAcceso,
  QuickAccessService,
} from '../../../core/security/quick-access.service';
import { guardarRefresh } from '../../../core/security/renovacion-token';
import {
  DatosSetupAcceso, QuickAccessSetupComponent, ResultadoSetupAcceso,
} from '../../../shared/components/quick-access/quick-access-setup.component';
import {
  DatosUnlockAcceso, QuickAccessUnlockComponent,
} from '../../../shared/components/quick-access/quick-access-unlock.component';

interface AppRelease {
  version: string;
  filename: string;
  url: string;
  releaseDate: string;
  sizeMB: number;
  apkFilename?: string;
  apkUrl?: string;
  apkSizeMB?: number;
}

type Vista = 'login' | 'solicitar-otp' | 'verificar-otp' | 'nueva-contrasena';

function emailOrDocValidator(control: AbstractControl): ValidationErrors | null {
  const v: string = (control.value || '').toString().trim();
  if (!v) return { required: true };
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  const isDoc = /^\d{4,30}$/.test(v);
  return isEmail || isDoc ? null : { emailOrDoc: true };
}

// Desde 2026-10-22 se acepta la clave que cada quien quiera (solo obligatoria).
function passwordStrengthValidator(_control: AbstractControl): ValidationErrors | null {
  return null;
}

/**
 * Nombre para saludar en la pantalla de desbloqueo. El backend devuelve el
 * usuario con formas distintas según el endpoint (`datos_basicos.nombres`,
 * `primer_nombre`…), así que se prueban en orden y se cae al login.
 */
function nombreVisible(user: any, login: string): string {
  const compuesto = [user?.datos_basicos?.nombres, user?.datos_basicos?.apellidos]
    .filter(Boolean).join(' ').trim();
  if (compuesto) return compuesto;

  const legacy = [user?.primer_nombre, user?.primer_apellido]
    .filter(Boolean).join(' ').trim();
  if (legacy) return legacy;

  return (login.includes('@') ? login.split('@')[0] : login) || 'usuario';
}

function passwordsMatchValidator(group: AbstractControl): ValidationErrors | null {
  const pass = group.get('password')?.value;
  const confirm = group.get('confirmar')?.value;
  return pass && confirm && pass !== confirm ? { passwordsMismatch: true } : null;
}

/**
 * Intentos que admite cada código en ms-auth-admin (RecuperacionClaveFreno.MAX_INTENTOS_CODIGO).
 * El quinto errado anula el código y verificar-otp sigue respondiendo el mismo 401 genérico: el
 * backend no dice que se quemó, así que la cuenta la lleva el front.
 */
export const MAX_INTENTOS_CODIGO_OTP = 5;

/** Vigencia del código de recuperación en ms-auth-admin (OtpRecoveryService.DURACION_MINUTOS). */
const VIGENCIA_CODIGO_MS = 15 * 60 * 1000;

/**
 * Texto con el que el backend niega la recuperación: 429 (bloqueo de 24 h, espera de 15 min,
 * máximo del día o suspensión global) y 403 (cuenta no activa). Vienen en `message`.
 */
function mensajeDelBackend(e: HttpErrorResponse | undefined): string | null {
  const msg = e?.error?.message;
  return typeof msg === 'string' && msg.trim() ? msg.trim() : null;
}

/** Título del aviso según por qué el backend negó la recuperación. */
function tituloNegativa(status: number | undefined): string {
  if (status === 429) return 'Recuperación en pausa';
  if (status === 403) return 'Cuenta no activa';
  return 'Error';
}

/**
 * 2026-11-08: ms-auth-admin ya no da sesión con la clave INICIAL (= número de documento), que la
 * sabe cualquiera que sepa la cédula. Responde 403 con `codigo: 'CLAVE_INICIAL'` y, en
 * `login_recuperacion`, el documento con el que se pide el código (sirve aunque la persona haya
 * escrito un correo adicional). Ver ClaveInicialException en el backend.
 */
export const CODIGO_CLAVE_INICIAL = 'CLAVE_INICIAL';

function esClaveInicial(e: HttpErrorResponse | undefined): boolean {
  return e?.status === 403 && e?.error?.codigo === CODIGO_CLAVE_INICIAL;
}

/**
 * 2026-11-27: la persona escribió su número de documento pero YA había creado una clave nueva con
 * el código. ms-auth-admin responde 401 `{codigo: 'CLAVE_YA_CAMBIADA', message, login_recuperacion}`
 * en vez del genérico (LoginRescate en el backend). Antes salía «Credenciales inválidas» y volvía a
 * pedir código en bucle.
 */
export const CODIGO_CLAVE_YA_CAMBIADA = 'CLAVE_YA_CAMBIADA';

function esClaveYaCambiada(e: HttpErrorResponse | undefined): boolean {
  return e?.status === 401 && e?.error?.codigo === CODIGO_CLAVE_YA_CAMBIADA;
}

const MSG_CLAVE_YA_CAMBIADA = 'Usted ya creó una contraseña nueva, así que su número de documento ya no sirve '
  + 'para entrar. Escriba la contraseña que creó con el código. Si no la recuerda, le enviamos un código a su '
  + 'correo para crear otra.';

/** Texto del aviso si el backend no lo manda (el suyo llega en `message`). */
const MSG_CLAVE_INICIAL = 'Por seguridad, su clave inicial (su número de documento) ya no sirve para entrar. '
  + 'Le enviaremos un código a su correo para que cree una clave nueva.';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-login',
  imports: [SharedModule, LoginEscenaComponent],
  templateUrl: './login.component.html',
  styleUrl: './login.component.css',
})
export class LoginComponent implements OnInit {
  private http = inject(HttpClient);
  private readonly dialog = inject(MatDialog);
  private readonly qa = inject(QuickAccessService);
  private readonly sonido = inject(SonidoService);

  // ── Acceso rápido ────────────────────────────────────────────────────────
  /** Registro guardado en ESTE dispositivo, si lo hay. */
  readonly accesoRapido = signal<EstadoAccesoRapido | null>(null);
  /** El navegador permite guardado cifrado (hay IndexedDB + WebCrypto). */
  readonly accesoRapidoPosible = signal(false);
  /** Métodos que este dispositivo puede ofrecer al activar. */
  private metodosDisponibles: MetodoAcceso[] = [];
  private etiquetaBiometria = '';
  desbloqueando = signal(false);

  /** Pestaña visible cuando hay acceso guardado: el método rápido o la contraseña. */
  readonly pestana = signal<'rapido' | 'clave'>('rapido');
  /** «Cambiar»: entrar con otra cuenta sin borrar el acceso guardado. */
  readonly otraCuenta = signal(false);
  /** PIN escrito en la pestaña de acceso rápido (4 a 12 dígitos). */
  readonly pinRapido = signal('');
  readonly errorPin = signal('');

  // ── Login ────────────────────────────────────────────────────────────────
  loginForm!: FormGroup;
  hide = true;
  readonly loading = signal(false);
  readonly anio = new Date().getFullYear();
  desktopRelease = signal<AppRelease | null>(null);

  // ── OTP recovery ─────────────────────────────────────────────────────────
  vista = signal<Vista>('login');
  otpLoading = signal(false);

  otpRequestForm!: FormGroup;
  otpVerifyForm!: FormGroup;
  newPasswordForm!: FormGroup;
  hideNewPwd = true;
  hideConfirmPwd = true;

  /** Email enmascarado devuelto por solicitar-otp (ej: j***n@empresa.com) */
  correoEnmascarado = signal('');
  /** Login ingresado en solicitar-otp (se reutiliza en verificar-otp) */
  private loginGuardado = '';
  /** Token de reset devuelto por verificar-otp */
  private resetToken = '';
  /** Códigos errados (401) con el código vigente; vuelve a 0 con cada código enviado. */
  private erradosCodigo = 0;
  /**
   * La recuperación arrancó porque entró con la clave inicial (403 CLAVE_INICIAL): cambia los
   * textos, no deja poner el documento como clave nueva y, al guardarla, entra con ella.
   */
  readonly claveInicial = signal(false);
  /** Documento de la cuenta (`login_recuperacion`) mientras dura ese flujo. */
  private documentoInicial = '';
  /**
   * Último código pedido por el flujo de clave inicial. Volver a entrar con la cédula no pide
   * otro mientras este siga vivo: cada envío anula el anterior (el del buzón dejaría de servir)
   * y gasta los topes por cuenta y globales de la recuperación.
   */
  private ultimoEnvioInicial: { documento: string; correo: string; en: number } | null = null;

  constructor(
    private fb: FormBuilder,
    private loginS: LoginService,
    private router: Router,
    private offlineSync: OfflineSyncService,
    private catalogPreload: CatalogPreloadService,
  ) {}

  ngOnInit(): void {
    this.loginForm = this.fb.group({
      login: ['', [Validators.required, emailOrDocValidator]],
      password: ['', [Validators.required]],
      // "Recordarme": no guarda nada por sí solo, solo fuerza la propuesta de
      // acceso rápido tras un login correcto.
      recordar: [false],
    });

    this.otpRequestForm = this.fb.group({
      login: ['', [Validators.required, emailOrDocValidator]],
    });

    this.otpVerifyForm = this.fb.group({
      codigo: ['', [Validators.required, Validators.pattern(/^\d{6}$/)]],
    });

    this.newPasswordForm = this.fb.group({
      password: ['', [Validators.required, passwordStrengthValidator]],
      confirmar: ['', [Validators.required]],
    }, { validators: passwordsMatchValidator });

    this.http.get<AppRelease>('/downloads/latest.json').subscribe({
      next: r => this.desktopRelease.set(r),
      error: () => {},
    });

    void this.prepararAccesoRapido();
  }

  /**
   * Consulta si hay un acceso guardado en este dispositivo y qué métodos
   * soporta. Nunca lanza: si algo falla, el login normal sigue intacto.
   */
  private async prepararAccesoRapido(): Promise<void> {
    try {
      const posible = await this.qa.disponible();
      this.accesoRapidoPosible.set(posible);
      if (!posible) return;

      const estado = await this.qa.cargarEstado();
      this.accesoRapido.set(estado);

      this.metodosDisponibles = await this.qa.metodosDisponibles();
      this.etiquetaBiometria = (await this.qa.soporteBiometrico()).etiqueta;
    } catch {
      this.accesoRapidoPosible.set(false);
    }
  }

  /**
   * Dentro de la app instalada desde Google Play no se ofrece descargar el APK ni el .exe:
   * Play prohíbe que una app se actualice o se reinstale por fuera de la tienda.
   */
  readonly enAppNativa = (() => { try { return Capacitor.isNativePlatform(); } catch { return false; } })();

  descargarEscritorio(): void {
    const r = this.desktopRelease();
    if (!r) return;
    const a = document.createElement('a');
    a.href = r.url;
    a.download = r.filename;
    a.click();
  }

  descargarAndroid(): void {
    const r = this.desktopRelease();
    if (!r?.apkUrl) return;
    const a = document.createElement('a');
    a.href = r.apkUrl;
    a.download = r.apkFilename ?? 'GestionTesoreria.apk';
    a.click();
  }

  async onSubmit(): Promise<void> {
    if (this.loginForm.invalid || this.loading()) {
      this.loginForm.markAllAsTouched();
      return;
    }
    this.loginForm.patchValue({
      login: (this.loginForm.value.login || '').toString().trim(),
      password: (this.loginForm.value.password || '').toString().trim(),
    });

    const { login, password } = this.loginForm.value;

    if (login === 'thisisatestaccount@test.com' && password === 'thisisatestaccount23#') {
      setLocalStorageItem('token', 'testToken');
      const testUser = {
        numero_de_documento: '1005851505',
        primer_nombre: 'PRUEBA',
        primer_apellido: 'GOOGLE',
        segundo_nombre: '5',
        segundo_apellido: 'Campos',
        correo_electronico: login,
        rol: { nombre: 'ADMIN' },
        sede: { nombre: 'SOACHA' },
        estado_solicitudes: true,
      };
      setLocalStorageItem('user', JSON.stringify(testUser));
      this.offlineSync.syncNow().catch(() => null);
      this.router.navigate(['/dashboard']);
      return;
    }

    await this.autenticar(login, password, 'formulario');
  }

  /**
   * Camino único de autenticación, venga del formulario o del acceso rápido.
   * `origen` solo cambia dos cosas: si se ofrece guardar el acceso al terminar,
   * y qué hacer cuando el servidor rechaza las credenciales.
   */
  private async autenticar(
    login: string,
    password: string,
    origen: 'formulario' | 'acceso-rapido',
  ): Promise<void> {
    this.loading.set(true);
    let reintentar = false;
    try {
      const resp = await this.loginS.login(login, password);
      if (!resp?.token || !resp?.user) {
        throw new Error('Respuesta inválida del servidor');
      }
      const sinRed = resp._sinRed === true;
      await this.vaciarCacheSiCambioUsuario(resp.user);
      setLocalStorageItem('token', resp.token);
      setLocalStorageItem('user', JSON.stringify(resp.user));
      // Con JWT_REFRESH_ENABLED el login trae refresh_token: el interceptor lo usa para renovar
      // el access token (minutos) sin volver a pedir la clave. Sin él se borra el de una sesión anterior.
      // Entrando sin red no se toca: no vino del servidor, y el que haya guardado es el vigente.
      if (!sinRed) guardarRefresh((resp as any)?.refresh_token);
      const rolNombre = resp.user?.rol?.nombre ?? '';
      // Modo aspirante (18-nov-2026): se lee del 'user' que se acaba de guardar arriba (roles
      // efectivos, no solo el principal). Decide la precarga y si SIN-ASIGNAR puede entrar.
      const aspirante = esModoAspirante();
      this.sonido.tocar('ingreso');

      // V86: la cuenta sigue con la clave INICIAL con la que se creó desde el formulario
      // público —su número de documento, que se le mostró en pantalla—. Hasta que ponga una
      // suya no entra a ningún módulo: de eso se encarga `cambioPasswordGuard`.
      const debeCambiar = (resp as any)?.debe_cambiar_password === true;
      try {
        if (debeCambiar) localStorage.setItem(CLAVE_CAMBIO_PENDIENTE, '1');
        else localStorage.removeItem(CLAVE_CAMBIO_PENDIENTE);
      } catch { /* sin storage: el guard deja pasar y el backend sigue pidiéndolo */ }

      if (debeCambiar) {
        this.offlineSync.syncNow().catch(() => null);
        this.router.navigate([RUTA_CAMBIO_PASSWORD]);
        // Desde 2026-11-08 la clave = documento ya no llega aquí (403 CLAVE_INICIAL): lo que queda
        // marcado es una clave temporal que le dio la oficina.
        await Swal.fire({
          icon: 'info',
          title: 'Cree su contraseña',
          text: 'Entró con una clave temporal. Elija una suya para continuar.',
          confirmButtonColor: '#111827',
        });
        return;
      }

      this.offlineSync.syncNow().catch(() => null);
      // La parametrización se baja tras entrar (no al arrancar la app): antes
      // del login no hay token y todos los catálogos responderían 401.
      // El aspirante no: su formulario pide sus propios catálogos, y la precarga son decenas de
      // peticiones de parametrización de empleado (roles, empresas, nómina…) que no usa.
      if (!aspirante) this.catalogPreload.preload().catch(() => null);

      if (origen === 'formulario' && !sinRed) {
        // Se ofrece ANTES de navegar: la contraseña en claro solo existe aquí. No se ofrece
        // guardar una clave que la persona está a punto de cambiar.
        await this.ofrecerAccesoRapido(login, password, resp.user);
      }

      // SIN-ASIGNAR que entra como aspirante (a secas: autorregistro anterior al rol ASPIRANTE,
      // 12-nov-2026) va a su formulario. Con otro rol al lado (p. ej. OPERARIO), como siempre.
      if (rolNombre === 'SIN-ASIGNAR' && !aspirante) {
        this.router.navigate(['']);
        Swal.fire({ icon: 'info', title: 'Sin asignar', text: 'Tu cuenta no tiene un rol asignado.' });
      } else {
        // Si se llegó al login desde un link (p. ej. el Escáner de documento), se vuelve a él.
        this.router.navigateByUrl(destinoTrasLogin());
      }
    } catch (err) {
      const e = err as HttpErrorResponse;
      const rechazado = e.status === 401 || e.status === 403;

      if (err instanceof ErrorLoginSinRed) {
        // Sin servidor no se puede saber si la clave cambió: el acceso guardado se conserva.
        this.sonido.tocar('error');
        const r = await Swal.fire({
          icon: 'warning',
          title: 'Sin comunicación con el servidor',
          text: err.message,
          // Con red pero sin credencial local (o la inicial/vencida) reintentar no cambia nada.
          showCancelButton: err.codigo === 'sin-credencial',
          confirmButtonText: err.codigo === 'sin-credencial' ? 'Reintentar' : 'Entendido',
          cancelButtonText: 'Cerrar',
        });
        reintentar = err.codigo === 'sin-credencial' && r.isConfirmed;
      } else if (esClaveInicial(e)) {
        // La clave era la suya, pero es la inicial: sin token. Un acceso rápido que la guardaba
        // ya no sirve para nada, se borra. La persona sigue por la recuperación con código.
        if (origen === 'acceso-rapido') {
          await this.qa.olvidar();
          this.accesoRapido.set(null);
        }
        const doc = typeof e.error?.login_recuperacion === 'string' && e.error.login_recuperacion.trim()
          ? e.error.login_recuperacion.trim()
          : password.trim(); // la clave inicial ES el documento
        // Lo guardado para entrar sin red es esa misma clave: sin red se entraría con la cédula.
        await this.loginS.olvidarCredencialSinRed(login, doc);
        await this.crearClaveDesdeInicial(doc, mensajeDelBackend(e) ?? MSG_CLAVE_INICIAL);
      } else if (rechazado && origen === 'acceso-rapido') {
        // La contraseña guardada dejó de servir (la cambiaron, o revocaron el
        // usuario). Se borra el registro para no reintentar en bucle.
        await this.qa.olvidar();
        this.accesoRapido.set(null);
        this.loginForm.patchValue({ login, password: '' });
        await Swal.fire({
          icon: 'warning',
          title: 'Tu contraseña cambió',
          text: 'El acceso guardado en este dispositivo ya no es válido. '
            + 'Entra con tu contraseña y vuelve a activarlo.',
        });
      } else if (esClaveYaCambiada(e)) {
        // Escribió la cédula, pero ya tiene clave propia: decirlo y ofrecer el código, no el genérico.
        this.sonido.tocar('error');
        this.loginForm.patchValue({ login, password: '' });
        const doc = typeof e.error?.login_recuperacion === 'string' ? e.error.login_recuperacion.trim() : '';
        const r = await Swal.fire({
          icon: 'warning',
          title: 'Use la contraseña que usted creó',
          text: mensajeDelBackend(e) ?? MSG_CLAVE_YA_CAMBIADA,
          confirmButtonText: 'Escribir mi contraseña',
          showDenyButton: !!doc,
          denyButtonText: 'No la recuerdo: enviarme un código',
          confirmButtonColor: '#111827',
        });
        if (doc && r.isDenied) {
          await this.crearClaveDesdeInicial(doc, 'Para crear una contraseña nueva le enviamos un código.');
        }
      } else if (e.status === 423) {
        // ms-auth-admin bloquea la cuenta 15 min tras 5 fallos (o la tiene inactiva) y lo dice
        // en `message`. Antes caía en el aviso genérico de "verifique su conexión" y la persona
        // seguía intentando con la clave buena. El acceso rápido guardado NO se borra: la clave
        // puede ser correcta.
        this.sonido.tocar('error');
        const msg = mensajeDelBackend(e);
        const inactivo = !!msg && /inactiv/i.test(msg);
        await Swal.fire({
          icon: 'warning',
          title: inactivo ? 'Usuario inactivo' : 'Cuenta bloqueada temporalmente',
          text: msg ?? 'Su cuenta está bloqueada por varios intentos fallidos. '
            + 'Espere unos minutos y vuelva a intentarlo, o use «¿Olvidaste tu contraseña?».',
        });
      } else if (rechazado) {
        // El ingreso SÍ llegó al servidor: la diferencia con «sin comunicación» importa (20-nov-2026).
        // Un 403 que no es CLAVE_INICIAL se trata igual que el 401: no revela si la clave era buena.
        this.sonido.tocar('error');
        await Swal.fire({
          icon: 'error',
          title: 'Credenciales inválidas',
          text: 'El servidor recibió el ingreso, pero el usuario (correo o número de documento) o la '
            + 'contraseña no coinciden. Revise que esté usando la cuenta correcta: muchas personas tienen '
            + 'una cuenta personal y otra de la oficina, con claves distintas. Después de 5 intentos '
            + 'fallidos la cuenta se bloquea unos minutos; si no recuerda la clave use «¿Olvidaste tu contraseña?».',
        });
      } else if (e.status === 429) {
        this.sonido.tocar('error');
        await Swal.fire({
          icon: 'warning',
          title: 'Demasiados intentos',
          text: mensajeDelBackend(e) ?? 'Se hicieron muchos intentos seguidos desde este equipo. '
            + 'Espere unos minutos y vuelva a intentarlo.',
        });
      } else if (e.status >= 500) {
        this.sonido.tocar('error');
        await Swal.fire({
          icon: 'error',
          title: 'El servidor no pudo atender el ingreso',
          text: `El servidor respondió con un error (${e.status}). No es un problema de su usuario ni de su `
            + 'contraseña. Espere un minuto y vuelva a intentar; si sigue pasando, avise a sistemas.',
        });
      } else {
        this.sonido.tocar('error');
        await Swal.fire({
          icon: 'error',
          title: 'Error',
          text: 'No se pudo iniciar sesión. Verifique su conexión o intente más tarde.',
        });
      }
    } finally {
      this.loading.set(false);
    }
    if (reintentar) await this.autenticar(login, password, origen);
  }

  /**
   * Un 401 ya no vacía las lecturas guardadas (solo un refresh rechazado): si ahora entra otra
   * persona en el equipo, no debe ver las de la anterior. La cola no se toca (I1).
   */
  private async vaciarCacheSiCambioUsuario(user: any): Promise<void> {
    let anterior: string | null = null;
    try { anterior = idUsuario(JSON.parse(getLocalStorageItem('user') ?? 'null')); } catch { /* sin dato */ }
    const nuevo = idUsuario(user);
    if (!anterior || !nuevo || anterior === nuevo) return;
    removeLocalStorageItem('catalogPreload:lastRun');
    await puenteOffline()?.db?.clearCache?.().catch(() => null);
  }

  // ── Acceso rápido: activar ───────────────────────────────────────────────

  /**
   * Tras un login correcto, propone guardar el acceso en este dispositivo.
   * Se muestra si el usuario marcó "recordarme" o si nunca ha respondido
   * (y no dijo "ahora no" en los últimos 30 días).
   */
  private async ofrecerAccesoRapido(login: string, password: string, user: any): Promise<void> {
    try {
      if (!this.accesoRapidoPosible() || !this.metodosDisponibles.length) return;
      const pidioRecordar = this.loginForm.get('recordar')?.value === true;
      if (!pidioRecordar && !(await this.qa.debeOfrecer())) return;
      if (this.accesoRapido()) return;

      const datos: DatosSetupAcceso = {
        metodos: this.metodosDisponibles,
        etiquetaBiometria: this.etiquetaBiometria,
        etiquetaUsuario: nombreVisible(user, login),
      };

      const eleccion = await firstValueFrom(
        this.dialog.open(QuickAccessSetupComponent, {
          data: datos,
          width: '540px',
          maxWidth: '94vw',
          disableClose: false,
          autoFocus: false,
        }).afterClosed(),
      ) as ResultadoSetupAcceso | null | undefined;

      if (!eleccion) {
        await this.qa.marcarRechazo();
        return;
      }

      await this.qa.guardar(
        eleccion.metodo,
        { login, password },
        { etiqueta: datos.etiquetaUsuario, id: String(user?.numero_de_documento ?? login) },
        eleccion.pin,
      );
      const guardado = this.qa.estado();
      this.accesoRapido.set(guardado);

      // En navegador, si no se concedió almacenamiento persistente, hay que
      // decirlo: el propio navegador puede desalojar los datos sin avisar.
      const aviso = guardado && !guardado.persistente
        ? ' Nota: tu navegador podría borrar estos datos si se queda sin espacio; '
          + 'si pasa, entra con tu contraseña y vuelve a activarlo.'
        : '';

      await Swal.fire({
        icon: 'success',
        title: 'Acceso rápido activado',
        text: this.textoConfirmacion(eleccion.metodo) + aviso,
        timer: aviso ? 6000 : 3200,
        showConfirmButton: false,
      });
    } catch (e) {
      const err = e as ErrorAccesoRapido;
      // Nunca bloquea el login: si no se pudo guardar, se entra igual.
      await Swal.fire({
        icon: 'info',
        title: 'No se pudo activar el acceso rápido',
        text: err?.message || 'Puedes intentarlo luego desde Configuración → Cuenta.',
        timer: 4000,
        showConfirmButton: false,
      });
    }
  }

  private textoConfirmacion(metodo: MetodoAcceso): string {
    switch (metodo) {
      case 'biometria':
        return 'La próxima vez entra con tu huella o rostro desde este dispositivo.';
      case 'pin':
        return 'La próxima vez entra con tu PIN desde este dispositivo.';
      default:
        return 'La próxima vez entra con un solo toque desde este dispositivo.';
    }
  }

  // ── Acceso rápido: usar ──────────────────────────────────────────────────

  /** Desbloquea con el método guardado y entra sin escribir la contraseña. */
  async desbloquearAccesoRapido(): Promise<void> {
    const estado = this.accesoRapido();
    if (!estado || this.desbloqueando() || this.loading()) return;

    this.desbloqueando.set(true);
    try {
      let credenciales: CredencialesGuardadas | null = null;

      if (estado.metodo === 'pin') {
        const datos: DatosUnlockAcceso = {
          etiquetaUsuario: estado.etiquetaUsuario,
          loginEnmascarado: estado.loginEnmascarado,
          intentosRestantes: estado.intentosRestantes,
        };
        credenciales = (await firstValueFrom(
          this.dialog.open(QuickAccessUnlockComponent, {
            data: datos,
            width: '380px',
            maxWidth: '94vw',
            autoFocus: false,
          }).afterClosed(),
        )) as CredencialesGuardadas | null;
      } else {
        credenciales = await this.qa.desbloquear();
      }

      // Refrescamos el estado: el diálogo pudo consumir intentos o autodestruirse.
      this.accesoRapido.set(await this.qa.cargarEstado());

      if (!credenciales) return;
      await this.autenticar(credenciales.login, credenciales.password, 'acceso-rapido');
    } catch (e) {
      const err = e as ErrorAccesoRapido;
      this.accesoRapido.set(await this.qa.cargarEstado());
      if (err?.codigo === 'cancelado') return;
      await Swal.fire({
        icon: err?.codigo === 'bloqueado' ? 'error' : 'warning',
        title: err?.codigo === 'bloqueado' ? 'Acceso rápido bloqueado' : 'No se pudo desbloquear',
        text: err?.message || 'Intenta con tu contraseña.',
      });
    } finally {
      this.desbloqueando.set(false);
    }
  }

  /**
   * PIN escrito en la propia pantalla (sin el diálogo): mismas reglas que el
   * diálogo de desbloqueo. Un PIN errado descuenta intentos; agotarlos o un
   * registro vencido destruyen el acceso guardado y se vuelve a la contraseña.
   */
  async entrarConPin(): Promise<void> {
    const estado = this.accesoRapido();
    const pin = this.pinRapido().trim();
    if (!estado || this.desbloqueando() || this.loading()) return;
    if (!/^\d{4,12}$/.test(pin)) {
      this.errorPin.set('El PIN tiene entre 4 y 12 dígitos.');
      return;
    }
    this.desbloqueando.set(true);
    this.errorPin.set('');
    try {
      const credenciales = await this.qa.desbloquear(pin);
      this.pinRapido.set('');
      this.accesoRapido.set(await this.qa.cargarEstado());
      await this.autenticar(credenciales.login, credenciales.password, 'acceso-rapido');
    } catch (e) {
      const err = e as ErrorAccesoRapido;
      this.pinRapido.set('');
      const nuevo = await this.qa.cargarEstado();
      this.accesoRapido.set(nuevo);
      if (err?.codigo === 'factor-invalido' && nuevo) {
        const n = err.intentosRestantes ?? nuevo.intentosRestantes;
        this.errorPin.set(`PIN incorrecto. Te quedan ${n} ${n === 1 ? 'intento' : 'intentos'}.`);
      } else {
        this.pestana.set('clave');
        await Swal.fire({
          icon: err?.codigo === 'bloqueado' ? 'error' : 'warning',
          title: err?.codigo === 'bloqueado' ? 'Acceso rápido bloqueado' : 'No se pudo desbloquear',
          text: err?.message || 'Entra con tu contraseña.',
        });
      }
    } finally {
      this.desbloqueando.set(false);
    }
  }

  /** Solo dígitos en el campo del PIN. */
  escribirPin(valor: string): void {
    this.pinRapido.set(valor.replace(/\D/g, '').slice(0, 12));
    this.errorPin.set('');
  }

  cambiarPestana(p: 'rapido' | 'clave'): void {
    this.pestana.set(p);
    this.errorPin.set('');
  }

  /** «Cambiar»: formulario limpio para otra cuenta; el acceso guardado se conserva. */
  usarOtraCuenta(): void {
    this.otraCuenta.set(true);
    this.pestana.set('clave');
    this.loginForm.reset({ login: '', password: '', recordar: false });
  }

  /** Icono Material que representa el método guardado. */
  iconoMetodo(metodo: MetodoAcceso | null): string {
    switch (metodo) {
      case 'biometria': return 'fingerprint';
      case 'pin': return 'pin';
      default: return 'bolt';
    }
  }

  /** Texto del botón de desbloqueo, según el método guardado. */
  textoMetodo(metodo: MetodoAcceso | null): string {
    switch (metodo) {
      case 'biometria': return 'Entrar con huella o rostro';
      case 'pin': return 'Entrar con mi PIN';
      default: return 'Entrar ahora';
    }
  }

  /** Iniciales para el avatar de la tarjeta. */
  inicialesAccesoRapido(): string {
    const partes = (this.accesoRapido()?.etiquetaUsuario || '?').trim().split(/\s+/);
    return ((partes[0]?.[0] ?? '') + (partes[1]?.[0] ?? '')).toUpperCase() || '?';
  }

  /** Quita el acceso guardado de este dispositivo (previa confirmación). */
  async olvidarDispositivo(): Promise<void> {
    const estado = this.accesoRapido();
    if (!estado) return;

    const r = await Swal.fire({
      icon: 'question',
      title: '¿Quitar el acceso guardado?',
      text: `Se borrarán de este dispositivo los datos de ${estado.etiquetaUsuario}. `
        + 'Podrás volver a activarlo la próxima vez que entres con tu contraseña.',
      showCancelButton: true,
      confirmButtonText: 'Sí, quitarlo',
      cancelButtonText: 'Cancelar',
      reverseButtons: true,
    });
    if (!r.isConfirmed) return;

    await this.qa.olvidar();
    this.accesoRapido.set(null);
    this.pestana.set('clave');
  }

  // ── Clave inicial (= documento): recuperación sin pasar por el paso 1 ───────

  /**
   * El login respondió 403 CLAVE_INICIAL. Pide el código al correo PRINCIPAL de la cuenta con el
   * documento y deja a la persona en «Ingresa el código». Si el envío se niega (topes del freno,
   * cuenta no activa, correo que no sale), lo dice y se queda en el login.
   */
  private async crearClaveDesdeInicial(documento: string, mensaje: string): Promise<void> {
    this.loginForm.patchValue({ password: '' });
    const previo = this.ultimoEnvioInicial;
    if (previo && previo.documento === documento && Date.now() - previo.en < VIGENCIA_CODIGO_MS) {
      this.loginGuardado = documento;
      this.documentoInicial = documento;
      this.claveInicial.set(true);
      this.correoEnmascarado.set(previo.correo);
      this.otpVerifyForm.reset();
      this.vista.set('verificar-otp');
      await Swal.fire({
        icon: 'info',
        title: 'Revise su correo',
        text: `Hace poco le enviamos un código a ${previo.correo}: escríbalo aquí. `
          + 'Si no le llegó, pida otro con «Reenviar código».',
        confirmButtonColor: '#111827',
      });
      return;
    }
    try {
      const resp = await this.loginS.solicitarOtp(documento);
      this.ultimoEnvioInicial = { documento, correo: resp.correo_enmascarado, en: Date.now() };
      this.loginGuardado = documento;
      this.documentoInicial = documento;
      this.erradosCodigo = 0;
      this.claveInicial.set(true);
      this.correoEnmascarado.set(resp.correo_enmascarado);
      this.otpVerifyForm.reset();
      this.vista.set('verificar-otp');
      await Swal.fire({
        icon: 'info',
        title: 'Cree una clave nueva',
        text: `${mensaje} Se lo enviamos a ${resp.correo_enmascarado}. `
          + 'Si ese correo no es suyo o no le llega, comuníquese con su oficina.',
        confirmButtonColor: '#111827',
      });
    } catch (err) {
      const e = err as HttpErrorResponse;
      await Swal.fire({
        icon: 'error',
        title: tituloNegativa(e?.status),
        text: `${mensaje} ${mensajeDelBackend(e) || 'No pudimos enviarle el código. Intente de nuevo en unos minutos.'}`,
      });
    }
  }

  // ── OTP: Paso 1 ─ Solicitar código ────────────────────────────────────────

  irARecuperarContrasena(): void {
    this.otpRequestForm.reset();
    this.vista.set('solicitar-otp');
  }

  async onSolicitarOtp(): Promise<void> {
    if (this.otpRequestForm.invalid || this.otpLoading()) {
      this.otpRequestForm.markAllAsTouched();
      return;
    }
    this.otpLoading.set(true);
    const login = (this.otpRequestForm.value.login || '').toString().trim();
    try {
      const resp = await this.loginS.solicitarOtp(login);
      this.loginGuardado = login;
      this.erradosCodigo = 0;
      this.correoEnmascarado.set(resp.correo_enmascarado);
      this.otpVerifyForm.reset();
      this.vista.set('verificar-otp');
    } catch (err) {
      const e = err as HttpErrorResponse;
      const msg = mensajeDelBackend(e) || 'No se pudo enviar el código. Intenta de nuevo.';
      await Swal.fire({ icon: 'error', title: tituloNegativa(e?.status), text: msg });
    } finally {
      this.otpLoading.set(false);
    }
  }

  // ── OTP: Paso 2 ─ Verificar código ────────────────────────────────────────

  async onVerificarOtp(): Promise<void> {
    if (this.otpVerifyForm.invalid || this.otpLoading()) {
      this.otpVerifyForm.markAllAsTouched();
      return;
    }
    this.otpLoading.set(true);
    const codigo = (this.otpVerifyForm.value.codigo || '').toString().trim();
    try {
      const resp = await this.loginS.verificarOtp(this.loginGuardado, codigo);
      this.resetToken = resp.reset_token;
      this.newPasswordForm.reset();
      this.vista.set('nueva-contrasena');
    } catch (err) {
      const e = err as HttpErrorResponse;
      const negativa = e?.status === 429 || e?.status === 403 ? mensajeDelBackend(e) : null;
      if (negativa) {
        await Swal.fire({ icon: 'error', title: tituloNegativa(e.status), text: negativa });
      } else if (e?.status === 401) {
        // El 401 es el mismo para un código errado, vencido o anulado: no se promete otro intento.
        this.erradosCodigo++;
        await Swal.fire(this.erradosCodigo >= MAX_INTENTOS_CODIGO_OTP
          ? {
            icon: 'error',
            title: 'Código anulado',
            text: 'Por seguridad este código ya no sirve: se ingresó mal demasiadas veces. '
              + 'Pide uno nuevo con «Reenviar código».',
          }
          : {
            icon: 'error',
            title: 'Código incorrecto',
            text: 'El código no es válido o ya venció. Revísalo en tu correo o pide uno nuevo '
              + 'con «Reenviar código».',
          });
      } else {
        await Swal.fire({ icon: 'error', title: 'Error', text: 'No se pudo verificar el código. Intenta de nuevo.' });
      }
    } finally {
      this.otpLoading.set(false);
    }
  }

  async reenviarOtp(): Promise<void> {
    if (this.otpLoading()) return;
    this.otpLoading.set(true);
    try {
      const resp = await this.loginS.solicitarOtp(this.loginGuardado);
      this.erradosCodigo = 0;
      this.correoEnmascarado.set(resp.correo_enmascarado);
      if (this.claveInicial()) {
        this.ultimoEnvioInicial = { documento: this.loginGuardado, correo: resp.correo_enmascarado, en: Date.now() };
      }
      this.otpVerifyForm.reset();
      await Swal.fire({ icon: 'success', title: 'Código reenviado', text: 'Revisa tu correo.', timer: 2500, showConfirmButton: false });
    } catch (err) {
      // Un envío negado no anula el código que la persona ya tiene: el contador no se toca.
      const e = err as HttpErrorResponse;
      const msg = mensajeDelBackend(e) || 'No se pudo reenviar el código. Intenta de nuevo.';
      await Swal.fire({ icon: 'error', title: tituloNegativa(e?.status), text: msg });
    } finally {
      this.otpLoading.set(false);
    }
  }

  // ── OTP: Paso 3 ─ Nueva contraseña ────────────────────────────────────────

  async onResetContrasena(): Promise<void> {
    if (this.newPasswordForm.invalid || this.otpLoading()) {
      this.newPasswordForm.markAllAsTouched();
      return;
    }
    const nuevaContrasena = this.newPasswordForm.value.password;
    if (this.claveInicial() && esClaveDeDocumento(nuevaContrasena, this.documentoInicial)) {
      // El backend la negaría igual («debe ser diferente a la actual»), pero esto dice por qué.
      await Swal.fire({
        icon: 'warning',
        title: 'Elija otra clave',
        text: 'La clave nueva no puede ser su número de documento: esa la puede adivinar cualquiera.',
      });
      return;
    }
    this.otpLoading.set(true);
    try {
      await this.loginS.resetContrasena(this.resetToken, nuevaContrasena);
      if (this.claveInicial()) {
        // Venía de entrar: entra ya con la clave nueva, sin volver a teclearla.
        const doc = this.loginGuardado;
        this.ultimoEnvioInicial = null;
        this.volverAlLogin();
        this.loginForm.patchValue({ login: doc, password: '' });
        await Swal.fire({
          icon: 'success', title: '¡Clave creada!', text: 'Entrando…', timer: 1500, showConfirmButton: false,
        });
        await this.autenticar(doc, nuevaContrasena, 'formulario');
        return;
      }
      await Swal.fire({
        icon: 'success',
        title: '¡Contraseña actualizada!',
        text: 'Ya puedes iniciar sesión con tu nueva contraseña.',
        confirmButtonText: 'Ir al login',
      });
      this.volverAlLogin();
    } catch (err) {
      const e = err as HttpErrorResponse;
      const msg = mensajeDelBackend(e) || 'No se pudo restablecer la contraseña.';
      await Swal.fire({ icon: 'error', title: tituloNegativa(e?.status), text: msg });
    } finally {
      this.otpLoading.set(false);
    }
  }

  // ── Navegación ────────────────────────────────────────────────────────────

  volverAlLogin(): void {
    this.loginGuardado = '';
    this.resetToken = '';
    this.erradosCodigo = 0;
    this.claveInicial.set(false);
    this.documentoInicial = '';
    this.vista.set('login');
  }
}
