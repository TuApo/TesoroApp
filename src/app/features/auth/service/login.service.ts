import { Injectable, Inject, PLATFORM_ID } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '@/environments/environment';
import { isPlatformBrowser } from '@angular/common';
import { firstValueFrom, timeout } from 'rxjs';
import { NetworkStatusService } from '../../../core/services/network-status.service';
import { DiagnosticoConexionService, DiagnosticoRed, mensajeSinComunicacion } from './diagnostico-conexion.service';
import { puenteOffline } from '../../../core/offline/puente-offline';
import { esAppInstalada } from '../../../core/security/plataforma.util';
import {
  DIAS_MAX_SIN_VALIDAR, idUsuario, marcarValidacion, plazoVencido, ultimaValidacion,
} from '../../../core/security/plazo-offline';

/** Respuesta de login; `_sinRed` marca la restaurada del equipo, que no pasó por el servidor. */
export interface RespuestaLogin {
  token: string;
  user: any;
  _sinRed?: boolean;
  [k: string]: any;
}

/** No se pudo entrar sin red; el mensaje es para mostrárselo a la persona. */
export class ErrorLoginSinRed extends Error {
  constructor(message: string, readonly codigo: 'sin-credencial' | 'plazo-vencido' | 'clave-inicial') {
    super(message);
  }
}

/**
 * ¿La clave es el número de documento, escrito como sea? Misma regla que el backend
 * (ClaveInicialException.esDocumento): solo letras y dígitos, sin letras al principio (prefijo de
 * tipo), sin ceros a la izquierda y sin distinguir mayúsculas; un núcleo de menos de 4 no cuenta.
 */
export function esClaveDeDocumento(clave: unknown, documento: unknown): boolean {
  const nucleo = (v: unknown) => String(v ?? '').replace(/[^A-Za-z0-9]/g, '')
    .replace(/^[A-Za-z]+/, '').replace(/^0+/, '').toUpperCase();
  const doc = nucleo(documento);
  return doc.length >= 4 && doc === nucleo(clave);
}

/** Espera del POST de login. El login normal tarda < 1 s; pbkdf2 legacy ~0,2 s; ocupado = 503 rápido. */
const ESPERA_LOGIN_MS = 30_000;
/** Si el latido ya dice «sin red», no se hace esperar tanto a la persona. */
const ESPERA_LOGIN_SIN_RED_MS = 12_000;

/**
 * ¿El ingreso no llegó o no se supo la respuesta? status 0 = sin red/CORS; 504 = el service worker
 * no alcanzó la red (o un timeout del borde; el diagnóstico lo distingue); TimeoutError = rxjs timeout.
 */
export function esFallaDeRed(e: any): boolean {
  return e?.status === 0 || e?.status === 504 || e?.name === 'TimeoutError';
}

@Injectable({ providedIn: 'root' })
export class LoginService {
  private apiUrl = `${environment.apiUrl}/gestion_admin/auth`;

  constructor(
    private http: HttpClient,
    @Inject(PLATFORM_ID) private platformId: Object,
    private networkStatus: NetworkStatusService,
    private diagnostico: DiagnosticoConexionService,
  ) { }

  // Register
  async register(user: any): Promise<any> {
    return firstValueFrom(this.http.post(`${this.apiUrl}/register/`, user));
  }

  // Login (correo o documento)
  async login(login: string, password: string): Promise<RespuestaLogin> {
    const pareceSinRed = !this.networkStatus.isOnline;
    if (pareceSinRed) {
      // App instalada con la credencial del equipo: entra sin esperar al servidor (como siempre).
      const local = await this.loginSinRed(login, password);
      if (local) return local;
      // 23-nov-2026 (reunión del 20-nov, Ana Paula/Yesenia/Brigit): antes aquí se cortaba sin enviar
      // nada. En el navegador nunca hay credencial local, así que bastaba con que el latido de
      // /health/ fallara tres veces para que la persona no pudiera ni intentar. Ahora se intenta
      // igual: el POST es la mejor prueba de red, y si llega, el servidor decide.
    }

    let result: RespuestaLogin;
    try {
      result = await firstValueFrom(
        this.http.post<RespuestaLogin>(`${this.apiUrl}/login/`, { login, password })
          .pipe(timeout(pareceSinRed ? ESPERA_LOGIN_SIN_RED_MS : ESPERA_LOGIN_MS))
      );
    } catch (e: any) {
      if (!esFallaDeRed(e)) throw e;
      // Red local pero sin internet: el heartbeat tarda cerca de un minuto en marcar offline y el
      // POST de login no pasa por el interceptor offline. Si la credencial guardada coincide, se entra.
      const local = await this.loginSinRed(login, password);
      if (local) {
        this.networkStatus.markOffline();
        return local;
      }
      // El ingreso no llegó (o no se supo la respuesta): decir qué alcanza el equipo, nunca
      // culpar a la contraseña.
      const d = await this.diagnostico.diagnosticar().catch(
        () => ({ equipoSinRed: false, apiResponde: false, paginaResponde: null } as DiagnosticoRed));
      if (!d.apiResponde) this.networkStatus.markOffline();
      throw new ErrorLoginSinRed(mensajeSinComunicacion(d, !!this.dbLocal), 'sin-credencial');
    }

    // El servidor contestó: si el latido decía «sin red», estaba equivocado.
    if (pareceSinRed) this.networkStatus.markOnline?.();

    if (result) {
      marcarValidacion(idUsuario(result.user));
      await this.guardarCredencialOffline(login, password, result);
    }
    return result;
  }

  // ── Credencial para entrar sin red (app instalada: escritorio y móvil) ───────
  // Se guarda un verificador PBKDF2 con sal, no la contraseña: antes la clave del registro era
  // `auth_<login>_<contraseña>`, con la contraseña en claro dentro del SQLite. Junto al verificador
  // va la respuesta del último login (usuario y access token), sin el refresh: el backend lo rota
  // en cada renovación, así que el guardado quedaría revocado y restaurarlo mataría la sesión.
  // Logout, 401 y «Limpiar caché» no la borran (electron-db y el puente la excluyen): se llega al
  // login justo después de ellos. En móvil el acceso rápido (PIN/biometría) es quien abre la
  // contraseña cifrada, y este verificador la comprueba sin servidor.
  // En el navegador no se guarda: suele ser un equipo compartido.

  private get dbLocal(): any {
    if (!isPlatformBrowser(this.platformId) || !esAppInstalada()) return null;
    return puenteOffline()?.db ?? null;
  }

  private claveOffline(login: string): string {
    return `auth_offline_${login.trim().toLowerCase()}`;
  }

  private async derivar(password: string, salB64: string): Promise<string> {
    const sal = Uint8Array.from(atob(salB64), c => c.charCodeAt(0));
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: 150_000 }, base, 256);
    return btoa(String.fromCharCode(...new Uint8Array(bits)));
  }

  private async loginSinRed(login: string, password: string): Promise<RespuestaLogin | null> {
    const db = this.dbLocal;
    if (!db || !globalThis.crypto?.subtle) return null;
    let resultado: RespuestaLogin | null = null;
    let validadoEn: number | null = null;
    try {
      const guardada = await db.cacheGet(this.claveOffline(login));
      if (guardada?.sal && guardada?.hash && guardada?.datos) {
        if ((await this.derivar(password, guardada.sal)) !== guardada.hash) return null;
        resultado = guardada.datos;
        validadoEn = guardada.validado_en ?? null;
      } else {
        // Equipo que viene de una versión anterior: la entrada vieja se migra al verificador.
        // No trae fecha: el plazo empieza a contar desde esta migración.
        const vieja = await db.cacheGet(`auth_${login}_${password}`);
        if (vieja) {
          await this.guardarCredencialOffline(login, password, vieja);
          resultado = vieja;
          validadoEn = Date.now();
        }
      }
    } catch { /* sin credencial local */ }
    if (!resultado) return null;

    // 2026-11-08: la clave inicial (= documento) ya no abre sesión en el servidor; tampoco aquí,
    // o en un equipo compartido bastaría cortar la red para entrar con la cédula de otro.
    if (esClaveDeDocumento(password, resultado.user?.numero_de_documento)) {
      await this.olvidarCredencialSinRed(login);
      throw new ErrorLoginSinRed(
        'Su clave inicial (su número de documento) ya no sirve para entrar. '
        + 'Conéctese a internet para crear una clave nueva con el código que le llega al correo.',
        'clave-inicial',
      );
    }

    // La renovación del token también valida: manda la fecha más reciente de las dos.
    const marca = ultimaValidacion(idUsuario(resultado.user));
    if (plazoVencido(Math.max(validadoEn ?? 0, marca ?? 0) || null)) {
      throw new ErrorLoginSinRed(
        `Llevas más de ${DIAS_MAX_SIN_VALIDAR} días sin validar tu cuenta. Conéctate a internet para entrar. `
        + 'Lo que tienes pendiente sigue guardado en este equipo y se subirá entonces.',
        'plazo-vencido',
      );
    }
    // Los registros guardados antes de este cambio traen el refresh viejo: tampoco se restaura.
    const { refresh_token: _refreshViejo, ...datos } = resultado;
    return { ...datos, _sinRed: true };
  }

  /**
   * Borra la credencial para entrar sin red de estos logins (correo o documento). La usa el login
   * cuando el servidor responde CLAVE_INICIAL: lo guardado en el equipo es justo esa clave.
   */
  async olvidarCredencialSinRed(...logins: string[]): Promise<void> {
    const db = this.dbLocal;
    if (!db) return;
    for (const l of new Set(logins.filter(x => !!x && !!x.trim()))) {
      const clave = this.claveOffline(l);
      try {
        // Se sobrescribe SOLO esa entrada: la caché borra por prefijo y «auth_offline_1234» se
        // llevaría también la de «12345». Sin `sal` ni `hash`, loginSinRed ya no la acepta.
        if (await db.cacheGet(clave)) {
          await db.cacheSave({ url: clave, data: JSON.stringify({ v: 1, anulada: true }) });
        }
      } catch { /* sin caché local: nada que borrar */ }
    }
  }

  private async guardarCredencialOffline(login: string, password: string, respuesta: any): Promise<void> {
    const db = this.dbLocal;
    if (!db || !globalThis.crypto?.subtle) return;
    try {
      const sal = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
      const hash = await this.derivar(password, sal);
      const { refresh_token: _refresh, ...datos } = respuesta ?? {};
      await db.cacheSave({
        url: this.claveOffline(login),
        data: JSON.stringify({ v: 1, sal, hash, datos, validado_en: Date.now() }),
      });
      // Borrar las entradas viejas con la contraseña en claro en la clave.
      const urls: string[] = (await db.cacheGetAllUrls?.()) || [];
      for (const u of urls) {
        if (typeof u === 'string' && u.startsWith('auth_') && !u.startsWith('auth_offline_')) {
          await db.cacheInvalidatePrefix(u).catch(() => null);
        }
      }
    } catch { /* el login online ya funcionó; solo se pierde el acceso sin red */ }
  }

  // OTP Recovery — Paso 1: solicitar código
  async solicitarOtp(login: string): Promise<{ correo_enmascarado: string }> {
    return firstValueFrom(
      this.http.post<{ correo_enmascarado: string }>(`${this.apiUrl}/solicitar-otp/`, { login })
    );
  }

  // OTP Recovery — Paso 2: verificar código
  async verificarOtp(login: string, codigo: string): Promise<{ reset_token: string }> {
    return firstValueFrom(
      this.http.post<{ reset_token: string }>(`${this.apiUrl}/verificar-otp/`, { login, codigo })
    );
  }

  // OTP Recovery — Paso 3: nueva contraseña
  async resetContrasena(resetToken: string, nuevaContrasena: string): Promise<void> {
    await firstValueFrom(
      this.http.post(`${this.apiUrl}/reset-contrasena/`, {
        reset_token: resetToken,
        nueva_contrasena: nuevaContrasena,
      })
    );
  }
}
