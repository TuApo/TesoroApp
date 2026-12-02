import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';

import { environment } from '@/environments/environment';
import { leerToken } from '@/app/core/security/renovacion-token';
import { PermissionsService } from '@/app/core/services/permissions.service';
import { AlertaVr, EstadoConexion, EventoStream, SalaVr, VisorVr } from '../models/vr.models';
import { registrarActividades } from '../models/vr.catalogo';
import { VrFuente } from './vr-fuente';
import { VrHttpFuente } from './vr-http.fuente';
import { VrMockFuente } from './vr-mock.fuente';

const CLAVE_MOCK = 'vr_mock';
/** §4.1: visor "desconectado" = sin latido > 15 s. */
export const SIN_LATIDO_MS = 15_000;
export const BATERIA_BAJA = 0.2;

/**
 * Parámetro de la URL: en `location.search` o, con el enrutado por hash de la app
 * (`/#/dashboard/…?vr_mock=1`), en la query que va dentro del hash.
 */
export function parametroUrl(nombre: string): string | null {
  if (typeof window === 'undefined') return null;
  const directo = new URLSearchParams(window.location.search).get(nombre);
  if (directo !== null) return directo;
  const hash = window.location.hash || '';
  const i = hash.indexOf('?');
  return i < 0 ? null : new URLSearchParams(hash.slice(i + 1)).get(nombre);
}

/**
 * ¿Modo simulado? `?vr_mock=1` lo prende para la pestaña (sobrevive a la navegación),
 * `?vr_mock=0` lo apaga; `environment.vrMock` lo deja fijo (solo en desarrollo).
 */
export function vrModoSimulado(): boolean {
  if ((environment as { vrMock?: boolean }).vrMock) return true;
  if (typeof window === 'undefined') return false;
  try {
    const q = parametroUrl(CLAVE_MOCK);
    if (q === '1') sessionStorage.setItem(CLAVE_MOCK, '1');
    if (q === '0') sessionStorage.removeItem(CLAVE_MOCK);
    return sessionStorage.getItem(CLAVE_MOCK) === '1';
  } catch {
    return false;
  }
}

/** Mensaje humano de un error de ms-vr (`{error, mensaje}`, §2). */
export function mensajeError(e: unknown, porDefecto = 'No se pudo completar. Intente otra vez.'): string {
  if (e instanceof HttpErrorResponse) {
    if (e.error?.mensaje) return e.error.mensaje;
    if (e.status === 0) return 'Sin conexión con el servidor de realidad virtual.';
    if (e.status === 403) return 'Su usuario no tiene permiso para esto.';
    if (e.status === 503) return 'El servicio de realidad virtual no responde ahora.';
  }
  return porDefecto;
}

/**
 * Estado compartido del submódulo: la fuente de datos (real o simulada), las tarjetas de
 * visores en vivo por SSE, el reloj de "ahora" (para desconexión y cuentas regresivas) y
 * los permisos `VR_VER` / `VR_OPERAR` / `VR_ADMIN`.
 */
@Injectable({ providedIn: 'root' })
export class VrService {
  private permisosSrv = inject(PermissionsService);
  readonly simulado = vrModoSimulado();
  readonly api: VrFuente = this.simulado ? inject(VrMockFuente) : inject(VrHttpFuente);

  readonly visores = signal<VisorVr[]>([]);
  readonly salas = signal<SalaVr[]>([]);
  readonly conexion = signal<EstadoConexion>('cerrado');
  readonly cargandoVisores = signal(false);
  readonly errorVisores = signal<string | null>(null);
  /** Se actualiza cada segundo mientras haya alguien escuchando la sala. */
  readonly ahora = signal(Date.now());

  /** Todo lo que llega por el SSE, para las pantallas que siguen una sesión. */
  readonly eventos$ = new Subject<EventoStream>();

  private canal: { cerrar(): void } | null = null;
  private relojId: ReturnType<typeof setInterval> | null = null;
  private usuarios = 0;

  // ── Permisos (claim `perms` del JWT; ADMIN de plataforma ve todo) ──
  private readonly perms = computed(() => {
    if (this.simulado) {
      const rol = parametroUrl('vr_rol');
      if (rol) return new Set(rol.split(',').map(r => `VR_${r.toUpperCase()}`));
      return new Set(['VR_VER', 'VR_OPERAR', 'VR_ADMIN']);
    }
    return new Set(permisosDelToken());
  });
  readonly esAdmin = computed(() => this.perms().has('VR_ADMIN') || (!this.simulado && this.permisosSrv.isAdmin()));
  readonly puedeOperar = computed(() => this.esAdmin() || this.perms().has('VR_OPERAR'));
  readonly puedeVer = computed(() => this.puedeOperar() || this.perms().has('VR_VER'));

  /**
   * Abre el canal en vivo (una vez para todas las pantallas). Cada pantalla que lo usa
   * llama `soltar()` al destruirse; con la última se cierra el SSE y el reloj.
   */
  usar(): void {
    this.usuarios++;
    if (this.usuarios > 1) return;
    this.cargarVisores();
    this.api.salas().subscribe({ next: s => this.salas.set(s), error: () => {} });
    this.cargarActividades();
    this.canal = this.api.stream(e => this.alEvento(e), estado => {
      const antes = this.conexion();
      this.conexion.set(estado);
      // Tras reconectar se recarga la foto completa: lo que pasó durante el corte no llegó.
      if (estado === 'conectado' && antes === 'reconectando') this.cargarVisores(true);
    });
    this.relojId = setInterval(() => this.ahora.set(Date.now()), 1000);
  }

  soltar(): void {
    this.usuarios = Math.max(0, this.usuarios - 1);
    if (this.usuarios > 0) return;
    this.canal?.cerrar();
    this.canal = null;
    if (this.relojId) clearInterval(this.relojId);
    this.relojId = null;
  }

  cargarVisores(silencioso = false): void {
    if (!silencioso) this.cargandoVisores.set(true);
    this.api.visores().subscribe({
      next: v => { this.visores.set(v); this.errorVisores.set(null); this.cargandoVisores.set(false); },
      error: e => { this.errorVisores.set(mensajeError(e, 'No se pudo cargar la sala.')); this.cargandoVisores.set(false); },
    });
  }

  /** Nombres de actividades desde ms-vr; si falla, quedan los provisionales locales. */
  private actividadesCargadas = false;
  cargarActividades(): void {
    if (this.actividadesCargadas) return;
    this.api.actividades().subscribe({
      next: l => { registrarActividades(l); this.actividadesCargadas = true; this.visores.update(v => [...v]); },
      error: () => {},
    });
  }

  recargarSalas(): void {
    this.api.salas().subscribe({ next: s => this.salas.set(s), error: () => {} });
  }

  visor(id: number): VisorVr | undefined { return this.visores().find(v => v.id === id); }

  conectado(v: VisorVr | null | undefined, ahora = this.ahora()): boolean {
    return !!v?.ultimo_latido && ahora - new Date(v.ultimo_latido).getTime() <= SIN_LATIDO_MS;
  }

  /** Segundos desde el último latido (null si nunca latió). */
  segundosSinLatido(v: VisorVr, ahora = this.ahora()): number | null {
    return v.ultimo_latido ? Math.max(0, Math.round((ahora - new Date(v.ultimo_latido).getTime()) / 1000)) : null;
  }

  /** Reloj restante de la actividad descontando lo corrido desde el último latido. */
  tiempoRestante(v: VisorVr, ahora = this.ahora()): number | null {
    if (v.time_left_s == null) return null;
    if (v.state !== 'activity' || !v.ultimo_latido || !this.conectado(v, ahora)) return v.time_left_s;
    return Math.max(0, v.time_left_s - Math.floor((ahora - new Date(v.ultimo_latido).getTime()) / 1000));
  }

  /**
   * Alertas del §10: las que manda el servidor más las que dependen del tiempo o del
   * último latido (sin señal, batería, visor quitado), que la tablet calcula sola para no
   * esperar un evento que, justamente sin señal, no llega.
   */
  alertas(v: VisorVr, ahora = this.ahora()): AlertaVr[] {
    const lista: AlertaVr[] = [];
    if (!this.conectado(v, ahora) && v.estado_registro === 'ACTIVO') {
      const s = this.segundosSinLatido(v, ahora);
      lista.push({ tipo: 'sin_latido', mensaje: s == null ? 'Nunca se ha conectado' : `Sin señal hace ${tiempoCorto(s)}` });
    }
    if (v.battery != null && v.battery < BATERIA_BAJA && !v.charging) {
      lista.push({ tipo: 'bateria_baja', mensaje: `Batería ${Math.round(v.battery * 100)} %` });
    }
    if (v.headset_on === false && v.state === 'activity') lista.push({ tipo: 'visor_quitado' });
    for (const a of v.alertas || []) if (!lista.some(x => x.tipo === a.tipo)) lista.push(a);
    return lista;
  }

  private alEvento(e: EventoStream): void {
    if (e.nombre === 'visor') {
      const v = e.datos;
      this.visores.update(lista => {
        const i = lista.findIndex(x => x.id === v.id);
        if (i < 0) return [...lista, v];
        const copia = [...lista];
        copia[i] = v;
        return copia;
      });
    } else if (e.nombre === 'alerta' && e.datos.visor_id != null) {
      const { visor_id, alerta } = e.datos;
      this.visores.update(lista => lista.map(v => v.id !== visor_id || v.alertas?.some(a => a.tipo === alerta.tipo)
        ? v : { ...v, alertas: [...(v.alertas || []), alerta] }));
    }
    this.eventos$.next(e);
  }
}

/**
 * Cómo viajan los permisos VR en el claim `perms` (ms-auth-admin V172, contrato «Cambios» 11):
 * como `modulo:ACCION` del árbol de menú, no como `VR_*`. Se comparan sin mayúsculas ni tildes;
 * las cadenas literales `VR_*` también valen (ms-vr las acepta).
 */
const PERMISOS_VR: Record<string, string> = {
  'realidad virtual:ver': 'VR_VER',
  'realidad virtual:crear': 'VR_OPERAR',
  'visores vr:ver': 'VR_ADMIN',
  'vr_ver': 'VR_VER',
  'vr_operar': 'VR_OPERAR',
  'vr_admin': 'VR_ADMIN',
};

export function permisosVr(perms: readonly string[]): string[] {
  const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  return [...new Set(perms.map(p => PERMISOS_VR[norm(p)]).filter((p): p is string => !!p))];
}

function permisosDelToken(): string[] {
  const jwt = leerToken();
  if (!jwt) return [];
  try {
    const parte = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(decodeURIComponent(escape(atob(parte))));
    const perms: unknown = payload?.perms;
    return Array.isArray(perms) ? permisosVr(perms.filter((p): p is string => typeof p === 'string')) : [];
  } catch {
    return [];
  }
}

export function tiempoCorto(seg: number): string {
  if (seg < 60) return `${seg} s`;
  if (seg < 3600) return `${Math.floor(seg / 60)} min`;
  if (seg < 86400) return `${Math.floor(seg / 3600)} h`;
  return `${Math.floor(seg / 86400)} d`;
}

/** Guarda un Blob como archivo (informe o certificado). */
export function guardarArchivo(blob: Blob, nombre: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
