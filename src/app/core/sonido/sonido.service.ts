import { Injectable, NgZone, OnDestroy, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

import { TemporadaService } from '../services/temporada.service';
import { detectarPlataforma } from '../security/plataforma.util';
import { getLocalStorageItem, setLocalStorageItem } from '../utils/safe-storage';
import {
  CATALOGO_SONIDO, CategoriaSonido, DefinicionSonido, EVENTOS_DE_GESTO, EVENTOS_SONIDO, EventoSonido, PerfilSonido,
} from './sonido-catalogo';
import {
  AJUSTE_MOVIL_DB, ATENUACION_ENTRADA_MS, ATENUACION_MUSICA_DB, ATENUACION_SALIDA_MS, CLAVES_SONIDO,
  ESPERA_MAXIMA_REANUDAR_MS, MAX_NOTIFICACIONES_EN_VENTANA, MAX_VOCES, NIVEL_EN_CAPTURA_DB, NIVEL_MUSICA_DB,
  SONIDO_HABILITADO, VENTANA_MISMO_HECHO_MS, VENTANA_NOTIFICACIONES_MS, VERSION_AUDIO, VOLUMEN_INICIAL, rutaSinSonido,
} from './sonido.config';

export interface HorarioSilencio {
  activo: boolean;
  /** `HH:mm`. Si `hasta` es menor que `desde`, cruza la medianoche. */
  desde: string;
  hasta: string;
}

interface Voz {
  fuente: AudioBufferSourceNode;
  ganancia: GainNode;
}

type Categorias = Record<CategoriaSonido, boolean>;

const CATEGORIAS_INICIALES: Categorias = {
  sesion: true, interfaz: true, resultados: true, alertas: true, notificaciones: true, captura: true,
};
const HORARIO_INICIAL: HorarioSilencio = { activo: false, desde: '22:00', hasta: '07:00' };
const FORMATOS = ['webm', 'm4a'] as const;
const GESTOS = ['pointerdown', 'pointerup', 'keydown'] as const;

const aLineal = (db: number): number => Math.pow(10, db / 20);
const enRango = (a: number, b: number): number => a + Math.random() * (b - a);
const minutosDe = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/**
 * Motor único de sonido de la plataforma (docs/experiencia/ESTANDAR-SONIDO.md, §4 y §6).
 *
 * Regla de la casa: si no puede sonar, se omite en silencio. `tocar()` nunca lanza y nunca muestra
 * un error, sin importar si falta el archivo, el navegador bloquea el audio o el contexto se cae.
 */
@Injectable({ providedIn: 'root' })
export class SonidoService implements OnDestroy {
  readonly habilitado = inject(SONIDO_HABILITADO);

  private readonly navegador = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly temporada = inject(TemporadaService);
  private readonly zona = inject(NgZone);

  readonly perfil = signal<PerfilSonido>('esencial');
  readonly volumen = signal(VOLUMEN_INICIAL);
  readonly categorias = signal<Categorias>({ ...CATEGORIAS_INICIALES });
  readonly horario = signal<HorarioSilencio>({ ...HORARIO_INICIAL });
  readonly volumenMusica = signal(1);
  readonly silenciado = computed(() => this.perfil() === 'silencio');

  private iniciado = false;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buses: { ui: GainNode; alerta: GainNode; musica: GainNode } | null = null;

  /** `null` = se intentó y no hay sonido utilizable: no se vuelve a pedir. */
  private readonly buffers = new Map<string, AudioBuffer | null>();
  private readonly enCarga = new Map<string, Promise<void>>();
  private formatoPreferido: (typeof FORMATOS)[number] | null = null;
  private cargaProgramada = false;

  private voces: Voz[] = [];
  private readonly ultimoPorEvento = new Map<EventoSonido, number>();
  private ultimoSonido: { evento: EventoSonido; en: number } | null = null;
  private llegadasNotificacion: number[] = [];
  private perfilAntesDeSilenciar: PerfilSonido = 'esencial';

  private pistasMicrofono: MediaStreamTrack[] = [];
  private readonly capturasMarcadas = new Set<string>();
  private musicaConectada = 0;
  private relojMusica: ReturnType<typeof setInterval> | null = null;
  private atenuada = false;
  private readonly deshacer: (() => void)[] = [];

  /** Arranque, una sola vez. Con `SONIDO_ACTIVO = false` no hace nada. */
  iniciar(): void {
    if (!this.habilitado || !this.navegador || this.iniciado) return;
    this.iniciado = true;
    this.leerPreferencias();
    this.zona.runOutsideAngular(() => {
      for (const tipo of GESTOS) this.escuchar(tipo, this.alGesto);
      this.escuchar('visibilitychange', this.alCambiarVisibilidad);
    });
    this.vigilarMicrofono();
  }

  ngOnDestroy(): void {
    this.deshacer.splice(0).forEach((f) => f());
    if (this.relojMusica) clearInterval(this.relojMusica);
    this.iniciado = false;
  }

  /** Toca un evento del catálogo. Sin cola: lo que no puede sonar ahora, no suena. */
  tocar(evento: EventoSonido): void {
    try {
      this.intentar(evento);
    } catch {
      /* Si no puede sonar, se omite en silencio (§1.5). */
    }
  }

  // ── Preferencias ─────────────────────────────────────────────────────────

  ponerPerfil(perfil: PerfilSonido): void {
    if (perfil !== 'silencio') this.perfilAntesDeSilenciar = perfil;
    this.perfil.set(perfil);
    setLocalStorageItem(CLAVES_SONIDO.perfil, perfil);
    this.programarCarga();
  }

  /** El atajo de la barra: silencia, y al volver deja el perfil que había. */
  alternarSilencio(): void {
    this.ponerPerfil(this.silenciado() ? this.perfilAntesDeSilenciar : 'silencio');
  }

  ponerVolumen(valor: number): void {
    const v = Math.min(1, Math.max(0, Number.isFinite(valor) ? valor : VOLUMEN_INICIAL));
    this.volumen.set(v);
    setLocalStorageItem(CLAVES_SONIDO.volumen, String(v));
    this.aplicarVolumen();
  }

  ponerCategoria(categoria: CategoriaSonido, activa: boolean): void {
    this.categorias.update((c) => ({ ...c, [categoria]: activa }));
    setLocalStorageItem(CLAVES_SONIDO.categorias, JSON.stringify(this.categorias()));
  }

  ponerHorario(horario: HorarioSilencio): void {
    this.horario.set({ ...horario });
    setLocalStorageItem(CLAVES_SONIDO.horario, JSON.stringify(this.horario()));
  }

  private leerPreferencias(): void {
    const perfil = getLocalStorageItem(CLAVES_SONIDO.perfil);
    if (perfil === 'silencio' || perfil === 'esencial' || perfil === 'completo') this.perfil.set(perfil);
    if (this.perfil() !== 'silencio') this.perfilAntesDeSilenciar = this.perfil();

    const volumen = Number(getLocalStorageItem(CLAVES_SONIDO.volumen) ?? NaN);
    if (Number.isFinite(volumen) && volumen >= 0 && volumen <= 1) this.volumen.set(volumen);

    const categorias = this.leerJson(CLAVES_SONIDO.categorias);
    if (categorias) {
      const leidas = { ...CATEGORIAS_INICIALES };
      for (const c of Object.keys(leidas) as CategoriaSonido[]) {
        if (typeof categorias[c] === 'boolean') leidas[c] = categorias[c] as boolean;
      }
      this.categorias.set(leidas);
    }

    const h = this.leerJson(CLAVES_SONIDO.horario);
    const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (h && typeof h['activo'] === 'boolean' && hhmm.test(String(h['desde'])) && hhmm.test(String(h['hasta']))) {
      this.horario.set({ activo: h['activo'], desde: String(h['desde']), hasta: String(h['hasta']) });
    }
  }

  private leerJson(clave: string): Record<string, unknown> | null {
    try {
      const v: unknown = JSON.parse(getLocalStorageItem(clave) ?? 'null');
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  private enHorarioDeSilencio(): boolean {
    const { activo, desde, hasta } = this.horario();
    if (!activo || desde === hasta) return false;
    const ahora = new Date();
    const m = ahora.getHours() * 60 + ahora.getMinutes();
    const d = minutosDe(desde);
    const h = minutosDe(hasta);
    return d < h ? m >= d && m < h : m >= d || m < h;
  }

  // ── Decidir si suena ─────────────────────────────────────────────────────

  private intentar(evento: EventoSonido): void {
    if (!this.habilitado || !this.navegador) return;
    // La app usa hash routing: la ruta real está en el hash, y sin él, en el pathname.
    if (rutaSinSonido(location.hash.slice(1) || location.pathname)) return;
    const def = CATALOGO_SONIDO[evento];
    if (!def || !this.permitePerfil(def) || this.enHorarioDeSilencio()) return;

    const enCaptura = this.capturaActiva();
    if (enCaptura && evento !== 'error-urgente') return;

    const ctx = this.ctx;
    if (!ctx) return; // Aún no hay gesto: el navegador no dejaría sonar.

    const ahora = performance.now();
    // Las notificaciones cuentan al llegar, suenen o no: una ráfaga no debe ir abriendo huecos.
    if (evento === 'notificacion' && this.esRafaga(ahora)) return;
    if (this.repetido(evento, def, ahora) || this.mismoHecho(evento, def, ahora)) return;

    const buffer = this.bufferDe(evento, def);
    if (!buffer) return;

    this.ultimoPorEvento.set(evento, ahora);
    this.ultimoSonido = { evento, en: ahora };
    const db = enCaptura ? Math.min(def.db, NIVEL_EN_CAPTURA_DB) : def.db;

    if (ctx.state === 'running') {
      this.reproducir(ctx, buffer, def, db);
      return;
    }
    // iOS puede dejarlo en `interrupted`: se reanuda antes de cada reproducción.
    const pedido = performance.now();
    ctx.resume()
      .then(() => {
        if (performance.now() - pedido <= ESPERA_MAXIMA_REANUDAR_MS) this.reproducir(ctx, buffer, def, db);
      })
      .catch(() => { /* sin audio */ });
  }

  private permitePerfil(def: DefinicionSonido): boolean {
    const perfil = this.perfil();
    if (perfil === 'silencio') return false;
    if (perfil === 'esencial' && !def.esencial) return false;
    return this.categorias()[def.categoria];
  }

  private repetido(evento: EventoSonido, def: DefinicionSonido, ahora: number): boolean {
    const ultimo = this.ultimoPorEvento.get(evento);
    return ultimo !== undefined && ahora - ultimo < def.antirrepeticionMs;
  }

  /**
   * Dos sonidos por el mismo hecho: gana el primero. Un gesto no cuenta contra lo esencial, porque
   * el resultado de un clic no es el mismo hecho que el clic. El mismo evento repetido ya lo regula
   * su antirrepetición.
   */
  private mismoHecho(evento: EventoSonido, def: DefinicionSonido, ahora: number): boolean {
    const u = this.ultimoSonido;
    if (!u || u.evento === evento || ahora - u.en >= VENTANA_MISMO_HECHO_MS) return false;
    return !(EVENTOS_DE_GESTO.has(u.evento) && def.esencial);
  }

  /**
   * «Más de 3 notificaciones en 10 s suenan una sola vez». Como no hay cola, al llegar la primera
   * no se sabe si vendrán más: a partir de la cuarta ya no suena ninguna hasta que baje la ráfaga.
   */
  private esRafaga(ahora: number): boolean {
    this.llegadasNotificacion = this.llegadasNotificacion.filter((t) => ahora - t < VENTANA_NOTIFICACIONES_MS);
    this.llegadasNotificacion.push(ahora);
    return this.llegadasNotificacion.length > MAX_NOTIFICACIONES_EN_VENTANA;
  }

  // ── Reproducción ─────────────────────────────────────────────────────────

  private reproducir(ctx: AudioContext, buffer: AudioBuffer, def: DefinicionSonido, db: number): void {
    try {
      const buses = this.buses;
      if (!buses) return;
      if (this.voces.length >= MAX_VOCES) {
        if (def.bus !== 'alerta') return;
        this.detener(ctx, this.voces.shift()!);
      }

      const fuente = ctx.createBufferSource();
      const ganancia = ctx.createGain();
      const ahora = ctx.currentTime;
      fuente.buffer = buffer;
      const variacionDb = def.variar ? enRango(-1.5, 1.5) : 0;
      if (def.variar) fuente.playbackRate.setValueAtTime(1 + enRango(-0.03, 0.03), ahora);
      ganancia.gain.setValueAtTime(aLineal(db + variacionDb), ahora);
      fuente.connect(ganancia);
      ganancia.connect(buses[def.bus]);

      const voz: Voz = { fuente, ganancia };
      fuente.onended = () => {
        this.voces = this.voces.filter((v) => v !== voz);
        try { ganancia.disconnect(); } catch { /* ya estaba suelta */ }
      };
      fuente.start();
      this.voces.push(voz);
    } catch {
      /* sin audio */
    }
  }

  /** Corta una voz con un fundido corto: cortarla en seco suena a clic. */
  private detener(ctx: AudioContext, voz: Voz): void {
    try {
      voz.ganancia.gain.setTargetAtTime(0, ctx.currentTime, 0.005);
      voz.fuente.stop(ctx.currentTime + 0.03);
    } catch {
      /* ya había terminado */
    }
  }

  // ── Contexto y desbloqueo ────────────────────────────────────────────────

  private escuchar(tipo: string, fn: EventListener): void {
    document.addEventListener(tipo, fn, { capture: true, passive: true });
    this.deshacer.push(() => document.removeEventListener(tipo, fn, { capture: true }));
  }

  private readonly alGesto: EventListener = () => {
    try {
      if (!this.ctx) this.crearContexto();
      this.reanudar();
    } catch {
      /* sin audio */
    }
  };

  private readonly alCambiarVisibilidad: EventListener = () => {
    if (!document.hidden) this.reanudar();
  };

  private crearContexto(): void {
    const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    const Contexto = w.AudioContext ?? w.webkitAudioContext;
    if (!Contexto) return;

    const ctx = new Contexto({ latencyHint: 'interactive' });
    const master = ctx.createGain();
    const buses = { ui: ctx.createGain(), alerta: ctx.createGain(), musica: ctx.createGain() };
    buses.ui.connect(master);
    buses.alerta.connect(master);
    buses.musica.connect(master);
    master.connect(ctx.destination);
    ctx.onstatechange = () => this.reanudar();

    this.ctx = ctx;
    this.master = master;
    this.buses = buses;
    this.aplicarVolumen();
    this.aplicarMusica();
    this.programarCarga();
    this.deshacer.push(() => {
      ctx.onstatechange = null;
      void ctx.close().catch(() => undefined);
      this.ctx = null;
    });
  }

  private reanudar(): void {
    const ctx = this.ctx;
    if (!ctx || (ctx.state as string) === 'running' || ctx.state === 'closed' || document.hidden) return;
    ctx.resume().catch(() => { /* espera al próximo gesto */ });
  }

  private aplicarVolumen(): void {
    if (!this.ctx || !this.master) return;
    const v = this.volumen() * (this.esMovil() ? aLineal(AJUSTE_MOVIL_DB) : 1);
    this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.015);
  }

  private esMovil(): boolean {
    const p = detectarPlataforma();
    if (p === 'android' || p === 'ios') return true;
    try { return matchMedia('(pointer: coarse)').matches; } catch { return false; }
  }

  // ── Carga de archivos ────────────────────────────────────────────────────

  private paquete(): string {
    // `paqueteSonido` lo agrega el frente de temporadas: se lee sin depender de que ya exista.
    const t = this.temporada.activa() as unknown as { paqueteSonido?: unknown } | null;
    const p = t?.paqueteSonido;
    return typeof p === 'string' && /^[a-z0-9-]+$/.test(p) ? p : 'base';
  }

  private claveDe(evento: EventoSonido, def: DefinicionSonido): string {
    return `${def.temporada ? this.paquete() : 'base'}/${evento}`;
  }

  private bufferDe(evento: EventoSonido, def: DefinicionSonido): AudioBuffer | null {
    const buffer = this.buffers.get(this.claveDe(evento, def));
    if (buffer === undefined) void this.cargar(evento);
    return buffer ?? null;
  }

  /** Descarga en tiempo ocioso, y solo lo que el perfil actual puede llegar a tocar. */
  private programarCarga(): void {
    if (this.cargaProgramada || !this.ctx || this.silenciado()) return;
    this.cargaProgramada = true;
    this.enOcio(() => { void this.precargar(); });
  }

  private enOcio(fn: () => void): void {
    const w = window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(fn, { timeout: 2000 });
    else setTimeout(fn, 200);
  }

  async precargar(): Promise<void> {
    try {
      for (const evento of EVENTOS_SONIDO) {
        if (this.permitePerfil(CATALOGO_SONIDO[evento])) await this.cargar(evento);
      }
    } finally {
      this.cargaProgramada = false;
    }
  }

  private cargar(evento: EventoSonido): Promise<void> {
    const def = CATALOGO_SONIDO[evento];
    const clave = this.claveDe(evento, def);
    if (this.buffers.has(clave)) return Promise.resolve();
    const encurso = this.enCarga.get(clave);
    if (encurso) return encurso;

    const [paquete] = clave.split('/');
    const tarea = this.resolverBuffer(paquete, evento)
      .then((buffer) => { this.buffers.set(clave, buffer); })
      // Sin red no se marca como ausente: al volver la conexión se puede reintentar.
      .catch(() => undefined)
      .finally(() => { this.enCarga.delete(clave); });
    this.enCarga.set(clave, tarea);
    return tarea;
  }

  /** Un evento sin archivo en el paquete usa `base`. */
  private async resolverBuffer(paquete: string, evento: EventoSonido): Promise<AudioBuffer | null> {
    for (const p of paquete === 'base' ? ['base'] : [paquete, 'base']) {
      const buffer = await this.decodificar(p, evento);
      if (buffer) return buffer;
    }
    return null;
  }

  /**
   * El formato se decide decodificando, no con `canPlayType`. nginx responde HTML con 200 para lo
   * que no existe: ese fallo de decodificación se trata igual que no tener el archivo.
   */
  private async decodificar(paquete: string, evento: EventoSonido): Promise<AudioBuffer | null> {
    const ctx = this.ctx;
    if (!ctx) return null;
    const orden = this.formatoPreferido
      ? [this.formatoPreferido, ...FORMATOS.filter((f) => f !== this.formatoPreferido)]
      : FORMATOS;
    for (const formato of orden) {
      const bytes = await this.leer(new URL(`sonidos/${paquete}/${evento}.${formato}?v=${VERSION_AUDIO}`, document.baseURI).href);
      if (!bytes) continue;
      try {
        const buffer = await ctx.decodeAudioData(bytes);
        this.formatoPreferido = formato;
        return buffer;
      } catch {
        /* prueba el siguiente formato */
      }
    }
    return null;
  }

  private async leer(url: string): Promise<ArrayBuffer | null> {
    // Electron carga con `file://`, donde `fetch` no está disponible.
    if (url.startsWith('file:')) return this.leerConXhr(url);
    const r = await fetch(url);
    return r.ok ? r.arrayBuffer() : null;
  }

  private leerConXhr(url: string): Promise<ArrayBuffer | null> {
    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', url);
      xhr.responseType = 'arraybuffer';
      xhr.onload = () => resolve(xhr.response instanceof ArrayBuffer ? xhr.response : null);
      xhr.onerror = () => resolve(null);
      xhr.send();
    });
  }

  // ── Micrófono, llamadas y música ─────────────────────────────────────────

  /**
   * Llamadas, reuniones y voz están repartidas en muchas pantallas: en vez de tocarlas se observa
   * quién abre el micrófono. Solo cuentan las pistas de audio: el escáner y el QR usan la cámara
   * sin micrófono y deben seguir sonando. El estado se consulta al sonar porque `track.stop()` no
   * dispara `ended`.
   */
  private vigilarMicrofono(): void {
    const medios = navigator.mediaDevices;
    if (medios?.getUserMedia) {
      const original = medios.getUserMedia;
      medios.getUserMedia = (restricciones?: MediaStreamConstraints) =>
        original.call(medios, restricciones).then((stream) => {
          this.pistasMicrofono.push(...stream.getAudioTracks());
          this.actualizarAtenuacion();
          return stream;
        });
      this.deshacer.push(() => { medios.getUserMedia = original; });
    }

    const w = window as unknown as { SpeechRecognition?: typeof EventTarget; webkitSpeechRecognition?: typeof EventTarget };
    const prototipo = (w.SpeechRecognition ?? w.webkitSpeechRecognition)?.prototype as
      (EventTarget & { start?: () => void }) | undefined;
    const iniciarVoz = prototipo?.start;
    if (prototipo && iniciarVoz) {
      const servicio = this;
      prototipo.start = function (this: EventTarget) {
        const marca = `voz-${Math.random()}`;
        servicio.marcarCaptura(marca, true);
        this.addEventListener('end', () => servicio.marcarCaptura(marca, false), { once: true });
        return iniciarVoz.call(this);
      };
      this.deshacer.push(() => { prototipo.start = iniciarVoz; });
    }
  }

  /** Para lo que no pasa por el micrófono del navegador: `origen` identifica quién lo marca. */
  marcarCaptura(origen: string, activa: boolean): void {
    if (activa) this.capturasMarcadas.add(origen);
    else this.capturasMarcadas.delete(origen);
    this.actualizarAtenuacion();
  }

  private capturaActiva(): boolean {
    this.pistasMicrofono = this.pistasMicrofono.filter((t) => t.readyState === 'live');
    return this.pistasMicrofono.length > 0 || this.capturasMarcadas.size > 0;
  }

  /**
   * Pasa un reproductor por el bus de música (−12 dB, y −12 más con micrófono activo). La música
   * siempre arranca a mano y quien la pinta pone pausa y volumen. Devuelve con qué soltarlo.
   */
  conectarMusica(elemento: HTMLMediaElement): () => void {
    try {
      const ctx = this.ctx;
      if (!ctx || !this.buses) return () => undefined;
      const fuente = ctx.createMediaElementSource(elemento);
      fuente.connect(this.buses.musica);
      this.musicaConectada++;
      this.vigilarAtenuacion();
      return () => {
        try { fuente.disconnect(); } catch { /* ya estaba suelta */ }
        this.musicaConectada = Math.max(0, this.musicaConectada - 1);
        this.vigilarAtenuacion();
      };
    } catch {
      return () => undefined;
    }
  }

  ponerVolumenMusica(valor: number): void {
    this.volumenMusica.set(Math.min(1, Math.max(0, Number.isFinite(valor) ? valor : 1)));
    this.aplicarMusica();
  }

  /** Mientras suena música se revisa cada segundo si alguien soltó el micrófono. */
  private vigilarAtenuacion(): void {
    if (this.musicaConectada > 0 && !this.relojMusica) {
      this.zona.runOutsideAngular(() => {
        this.relojMusica = setInterval(() => this.actualizarAtenuacion(), 1000);
      });
    } else if (this.musicaConectada === 0 && this.relojMusica) {
      clearInterval(this.relojMusica);
      this.relojMusica = null;
    }
  }

  private actualizarAtenuacion(): void {
    const atenuada = this.capturaActiva();
    if (atenuada === this.atenuada) return;
    this.atenuada = atenuada;
    this.aplicarMusica(atenuada ? ATENUACION_ENTRADA_MS : ATENUACION_SALIDA_MS);
  }

  private aplicarMusica(duracionMs = ATENUACION_ENTRADA_MS): void {
    if (!this.ctx || !this.buses) return;
    const db = NIVEL_MUSICA_DB + (this.atenuada ? ATENUACION_MUSICA_DB : 0);
    // Con `setTargetAtTime` se llega al ~95 % en tres constantes de tiempo.
    this.buses.musica.gain.setTargetAtTime(aLineal(db) * this.volumenMusica(), this.ctx.currentTime, duracionMs / 3000);
  }
}
