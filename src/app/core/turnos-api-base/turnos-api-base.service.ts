import { Injectable, computed, effect, signal, untracked } from '@angular/core';
import { environment } from '@/environments/environment';
import { reiniciarConexionesSse, registrarRuteoSse } from '@/app/features/dashboard/submodule/turnos/service/sse.util';

export type ModoNodo = 'NUBE' | 'ISLA' | 'RECONCILIANDO';

export interface InfoNodo {
  nodo_id: string; oficina_id: string; oficina_nombre: string;
  modo: ModoNodo; version: string; ip_lan: string; puerto: number;
}

/** Lo que el proceso principal de Electron sabe del nodo (preload: `window.electron.nodo`). */
export interface EstadoNodoElectron {
  url: string | null;
  token_equipo: string | null;
  es_servidor: boolean;
  servidor_activo: boolean;
  modo_ventana: 'normal' | 'pantalla' | 'kiosco';
  nombre_equipo: string;
}

export interface PuenteNodo {
  estado(): Promise<EstadoNodoElectron>;
  guardarConexion(datos: { url: string; token_equipo: string | null; secreto_baliza?: string | null }): Promise<unknown>;
  activarServidor(activo: boolean): Promise<{ ok: boolean; url?: string; error?: string }>;
  abrirModoPantalla(): Promise<unknown>;
  abrirModoKiosco(codigo?: string): Promise<unknown>;
  recargar(): Promise<unknown>;
  onCambio(cb: (e: EstadoNodoElectron) => void): () => void;
}

const PUERTO_NODO = '8787';
const SONDEO_MS = 15_000;
const TOPE_SONDA_MS = 4_000;
const FALLOS_PARA_CAER = 3;
const RUTA_API = /^https?:\/\/[^/]+(\/api\/v1\/.*)$/;
const API_TURNOS = /\/api\/v1\/(public\/)?turnos(\/|$)/;

/**
 * Decide contra quién habla el módulo de turnos: la nube o el Nodo de Oficina.
 *
 * <p>En la web no hace nada: la base es `environment.apiUrl` y no hay temporizadores ni sondas.
 * Cambia de URL en dos casos:
 * <ul>
 *   <li>La página la sirvió el nodo (puerto 8787): usa su propio origen, en cualquier modo. Así el
 *       televisor nunca cambia de URL cuando se va internet.</li>
 *   <li>Electron con nodo: el asesor sigue con la nube en `NUBE` y pasa al nodo en `ISLA` y
 *       `RECONCILIANDO`, que es cuando el nodo tiene la autoridad. Un reproductor (Modo pantalla)
 *       siempre prefiere el nodo y, si este cae, usa la nube como respaldo.</li>
 * </ul>
 */
@Injectable({ providedIn: 'root' })
export class TurnosApiBase {
  readonly nube = environment.apiUrl;
  /** La página viene del propio nodo: no hay a dónde conmutar. */
  readonly servidaPorNodo = signal(false);
  readonly nodoUrl = signal<string | null>(null);
  readonly tokenEquipo = signal<string | null>(null);
  readonly info = signal<InfoNodo | null>(null);
  readonly alcanzable = signal(false);
  readonly modo = computed<ModoNodo | null>(() => (this.alcanzable() ? this.info()?.modo ?? null : null));
  /** Esta ventana reproduce (televisor): usa el nodo aunque el modo sea NUBE. */
  readonly rolReproductor = signal(false);
  readonly electron = signal<EstadoNodoElectron | null>(null);

  readonly urlActiva = computed(() => {
    const nodo = this.nodoUrl();
    if (this.servidaPorNodo() && nodo) return nodo;
    if (!nodo || !this.alcanzable()) return this.nube;
    if (this.rolReproductor()) return nodo;
    const m = this.modo();
    return m === 'ISLA' || m === 'RECONCILIANDO' ? nodo : this.nube;
  });
  readonly usandoNodo = computed(() => this.urlActiva() !== this.nube);
  /** Para la banda del asesor: trabaja contra el servidor local porque no hay nube. */
  readonly sinInternet = computed(() => this.modo() === 'ISLA');
  readonly reconciliando = computed(() => this.modo() === 'RECONCILIANDO');

  private fallos = 0;
  /** Copias locales de la media de un reproductor: ruta de la API → blob: (ver cache-reproductor). */
  private readonly mediaLocal = new Map<string, string>();
  private temporizador: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.iniciar();
    let previa = untracked(() => this.urlActiva());
    effect(() => {
      const url = this.urlActiva();
      if (url === previa) return;
      previa = url;
      // Los canales abiertos siguen en la base anterior: se reabren contra la nueva.
      untracked(() => reiniciarConexionesSse());
    });
  }

  get base(): string { return `${this.urlActiva()}/api/v1/turnos`; }
  get basePublica(): string { return `${this.urlActiva()}/api/v1/public/turnos`; }

  /** ¿Se puede contar con internet para YouTube, Vimeo o una imagen externa? */
  internetDisponible(): boolean {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    return this.modo() !== 'ISLA';
  }

  urlMediaLocal(ruta: string): string | null { return this.mediaLocal.get(ruta) ?? null; }

  registrarMediaLocal(ruta: string, blob: Blob): void {
    const previa = this.mediaLocal.get(ruta);
    if (previa) URL.revokeObjectURL(previa);
    this.mediaLocal.set(ruta, URL.createObjectURL(blob));
  }

  esUrlDelNodo(url: string): boolean {
    const nodo = this.nodoUrl();
    return !!nodo && url.startsWith(nodo);
  }

  /** Hay nodo en esta oficina y la petición es de turnos: la cola offline no debe tocarla. */
  esTurnosConNodo(url: string): boolean {
    return !!this.nodoUrl() && API_TURNOS.test(url);
  }

  /** Reescribe una URL de la API de turnos hacia la base vigente (lo usa cada reconexión SSE). */
  reescribir(url: string): string {
    if (!API_TURNOS.test(url)) return url;
    const m = RUTA_API.exec(url);
    return m ? `${this.urlActiva()}${m[1]}` : url;
  }

  cabecerasNodo(): Record<string, string> {
    const c: Record<string, string> = {};
    const token = this.tokenEquipo();
    if (token) c['X-Token-Equipo'] = token;
    const usuario = usuarioActual();
    if (usuario?.id) c['X-Usuario-Id'] = usuario.id;
    // Para quien no está en el roster del nodo. Va codificado: las cabeceras no admiten tildes.
    if (usuario?.nombre) c['X-Usuario-Nombre'] = encodeURIComponent(usuario.nombre);
    return c;
  }

  /** Empareja este equipo con el nodo usando el PIN que muestra el panel. */
  async emparejar(url: string, pin: string, nombre: string): Promise<void> {
    const limpia = normalizarUrlNodo(url);
    const r = await fetch(`${limpia}/api/v1/nodo/equipos/emparejar`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin, nombre }),
    });
    if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'PIN incorrecto o vencido.' : 'El servidor de la oficina no respondió.');
    const d = await r.json() as { token_equipo: string; secreto_baliza?: string };
    this.tokenEquipo.set(d.token_equipo);
    this.nodoUrl.set(limpia);
    await puenteNodo()?.guardarConexion({ url: limpia, token_equipo: d.token_equipo, secreto_baliza: d.secreto_baliza ?? null });
    await this.sondear();
  }

  /** Sonda del nodo. Tres fallos seguidos lo dan por caído; una respuesta lo recupera. */
  async sondear(): Promise<void> {
    const url = this.nodoUrl();
    if (!url) return;
    try {
      const controlador = new AbortController();
      const tope = setTimeout(() => controlador.abort(), TOPE_SONDA_MS);
      const r = await fetch(`${url}/api/v1/nodo/info`, { cache: 'no-store', signal: controlador.signal }).finally(() => clearTimeout(tope));
      if (!r.ok) throw new Error(`nodo ${r.status}`);
      this.info.set(await r.json() as InfoNodo);
      this.fallos = 0;
      this.alcanzable.set(true);
    } catch {
      this.fallos++;
      if (this.fallos >= FALLOS_PARA_CAER) this.alcanzable.set(false);
    }
  }

  /** El SSE avisó del cambio de modo: no se espera a la siguiente sonda. */
  aplicarModo(modo: ModoNodo): void {
    const i = this.info();
    if (i) this.info.set({ ...i, modo });
  }

  private iniciar(): void {
    if (typeof window === 'undefined' || !window.location) return;
    const { protocol, port, origin } = window.location;
    if (protocol === 'http:' && port === PUERTO_NODO) {
      this.servidaPorNodo.set(true);
      this.nodoUrl.set(origin);
      this.alcanzable.set(true);
    }
    const puente = puenteNodo();
    if (puente) {
      puente.estado().then(e => this.aplicarElectron(e)).catch(() => { /* app sin nodo */ });
      puente.onCambio(e => this.aplicarElectron(e));
    }
    if (!this.servidaPorNodo() && !puente) return;
    registrarRuteoSse({
      url: u => this.reescribir(u),
      cabeceras: u => (this.esUrlDelNodo(u) ? this.cabecerasNodo() : null),
    });
    void this.sondear();
    this.temporizador = setInterval(() => void this.sondear(), SONDEO_MS);
  }

  private aplicarElectron(e: EstadoNodoElectron): void {
    this.electron.set(e);
    this.tokenEquipo.set(e.token_equipo);
    if (e.modo_ventana === 'pantalla') this.rolReproductor.set(true);
    if (e.url && e.url !== this.nodoUrl()) {
      this.nodoUrl.set(e.url);
      this.fallos = 0;
      void this.sondear();
    }
  }
}

export function puenteNodo(): PuenteNodo | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { electron?: { nodo?: PuenteNodo } }).electron?.nodo ?? null;
}

/** Acepta lo que escribe una persona: `192.168.1.20`, con o sin esquema y puerto. */
export function normalizarUrlNodo(texto: string): string {
  let u = texto.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  if (!/:\d+$/.test(u)) u = `${u}:${PUERTO_NODO}`;
  return u;
}

function usuarioActual(): { id: string | null; nombre: string | null } | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const u = JSON.parse(localStorage.getItem('user') ?? 'null');
    if (!u) return null;
    const nombre = [u.primer_nombre, u.primer_apellido].filter(Boolean).join(' ') || u.nombre || u.username || null;
    return { id: String(u.id ?? u.numero_de_documento ?? '') || null, nombre };
  } catch { return null; }
}
