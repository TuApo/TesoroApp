import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnInit, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MatIconModule } from '@angular/material/icon';

import { Aviso, DisenoResuelto, EmparejamientoReproductor, LatidoReproductor, Media, TipoReproductor, Turno, TurnosService, VistaPantalla } from '../../dashboard/submodule/turnos/service/turnos.service';
import { AudioAtenuador } from '../../dashboard/submodule/turnos/service/audio-atenuador';
import { ReproductorGuion } from '../../dashboard/submodule/turnos/components/reproductor-guion/reproductor-guion';
import { DatosVista, EmisionPieza } from '../../dashboard/submodule/turnos/components/vista-render/vista-render';
import { conectarSse, ConexionSse } from '../../dashboard/submodule/turnos/service/sse.util';
import { leerPisos, resolverDestino } from '../../dashboard/submodule/turnos/components/croquis-svg/croquis-svg';
import { PlanoOficina } from '../../dashboard/submodule/turnos/components/plano-oficina/plano-oficina';
import { idYoutube, requiereInternet } from '../../dashboard/submodule/turnos/service/media.util';
import { GeneradorQr } from '../../dashboard/submodule/turnos/service/qr-local';
import { ModoNodo, puenteNodo, TurnosApiBase } from '@/app/core/turnos-api-base/turnos-api-base.service';
import { codigoAsignado, guardarCodigoAsignado, guardarFoto, leerFoto, precargarMedia, reproductorId } from '@/app/core/turnos-api-base/cache-reproductor';
import { environment } from '@/environments/environment';

const LATIDO_MS = 20_000;
const EMPAREJAR_MS = 3_000;
const IDENTIFICAR_MS = 10_000;
/** Sin canal este tiempo, la cola ya no es de fiar: se muestra vacía con aviso (§6.4). */
const SIN_RED_MS = 30_000;
const FALLOS_404_PARA_EMPAREJAR = 3;
const TOPE_VOZ_MS = 12_000;

interface ComandoRecibido { id?: string; tipo?: string; args?: { nombre?: string } | null; }

/**
 * El televisor de la sala de espera.
 *
 * <p>Se abre sin sesión con el código de la pantalla. Recibe la cola por SSE y, al llamar
 * un turno, lo canta (campanilla + voz del navegador), lo muestra grande unos segundos y
 * resalta el área en el mini-mapa. Mientras tanto circula la publicidad: imágenes,
 * videos propios, YouTube, avisos y fichas de cursos con QR.
 *
 * <p>Reporta cada pieza emitida y un latido cada 20 s con lo que está reproduciendo: es lo que
 * permite ver en el Monitor qué pantalla funciona. Sin código en la ruta, pide emparejamiento. Sin
 * red, sigue con su última copia de diseño, avisos y media (ver cache-reproductor).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-pantalla-sala',
  imports: [CommonModule, MatIconModule, ReproductorGuion, PlanoOficina],
  templateUrl: './pantalla-sala.html',
  styleUrl: './pantalla-sala.css',
})
export class PantallaSala implements OnInit {
  /** El código de la ruta. Sin él vale el asignado al emparejar este equipo. */
  readonly codigoRuta = input<string | undefined>(undefined, { alias: 'codigo' });
  readonly codigoEmparejado = signal(codigoAsignado());
  readonly codigo = computed(() => this.codigoRuta() || this.codigoEmparejado() || '');

  private api = inject(TurnosService);
  private apiBase = inject(TurnosApiBase);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private reproductor = viewChild(ReproductorGuion);

  readonly emparejamiento = signal<EmparejamientoReproductor | null>(null);
  /** Nombre que se muestra en grande con el comando «Identificar». */
  readonly identificando = signal<string | null>(null);
  readonly silenciado = signal(false);
  readonly sinRed = signal(false);
  private piezaDiseno = signal<Media | null>(null);
  private mediaFaltante = signal(0);
  private ultimoError = signal<string | null>(null);
  private comandosPorAcusar: string[] = [];
  private fallos404 = 0;
  private temporizadorSinRed: ReturnType<typeof setTimeout> | null = null;
  private temporizadorIdentificar: ReturnType<typeof setTimeout> | null = null;
  private qrs = new GeneradorQr({ width: 360, margin: 2 });
  private arrancado = false;
  /** Las URL externas no se pueden ver sin internet: se saltan y quedan reportadas (§6.6). */
  readonly conInternet = computed(() => {
    this.ahora();
    return this.apiBase.internetDisponible() && !(this.sinRed() && !this.apiBase.usandoNodo());
  });
  private readonly reproducible = (p: Media): boolean => this.conInternet() || !requiereInternet(p);
  readonly piezasVisibles = computed(() => this.piezas().filter(this.reproducible));
  private readonly playlistsVisibles = computed(() => {
    const salida: Record<string, Media[]> = {};
    for (const [id, l] of Object.entries(this.diseno()?.playlists ?? {})) salida[id] = l.filter(this.reproducible);
    return salida;
  });
  private sanitizer = inject(DomSanitizer);
  private destroyRef = inject(DestroyRef);

  readonly vista = signal<VistaPantalla | null>(null);
  readonly error = signal<string | null>(null);
  readonly canal = signal('cerrado');
  readonly ahora = signal(new Date());
  readonly enCurso = signal<Turno[]>([]);
  readonly enEspera = signal<Turno[]>([]);
  readonly piezas = signal<Media[]>([]);
  readonly indice = signal(0);
  readonly llamado = signal<Turno | null>(null);
  readonly audioDesbloqueado = signal(false);
  /** El diseño (guion + vistas) que le toca a esta pantalla; sin él se usa la plantilla fija. */
  readonly diseno = signal<DisenoResuelto | null>(null);
  /** Aviso de perifoneo sonando ahora (para el rótulo en pantalla). */
  readonly perifoneo = signal<Media | null>(null);
  /** Avisos vigentes (bloque y pantalla completa) y el que está tomando la pantalla ahora. */
  readonly avisos = signal<Aviso[]>([]);
  readonly avisoPantalla = signal<Aviso | null>(null);
  private ultimoAviso = new Map<string, number>();
  private audioAviso: HTMLAudioElement | null = null;
  private temporizadorAviso: ReturnType<typeof setTimeout> | null = null;
  /** Baja la publicidad y la música mientras habla la voz; vuelve al terminar. */
  private atenuador = new AudioAtenuador();
  private musicaFondo: HTMLAudioElement | null = null;
  private ultimoPerifoneo = new Map<string, number>();
  private audioPerifoneo: HTMLAudioElement | null = null;
  private camaPerifoneo: HTMLAudioElement | null = null;
  readonly conDiseno = computed(() => (this.diseno()?.guion?.pasos?.length ?? 0) > 0 && (this.diseno()?.vistas?.length ?? 0) > 0);
  readonly datosVista = computed<DatosVista>(() => ({
    oficina_nombre: this.vista()?.oficina_nombre ?? '',
    ahora: this.ahora(),
    llamado: this.llamado(),
    en_curso: this.enCurso(),
    en_espera: this.enEspera(),
    piezas: this.piezasVisibles(),
    playlists: this.playlistsVisibles(),
    croquis: this.vista()?.croquis ?? null,
    url_turno: this.diseno()?.url_turno ?? null,
    avisos: this.avisos(),
  }));
  readonly avisoBloqueLegado = computed(() => this.avisos().find(a => a.modo === 'BLOQUE') ?? null);

  readonly pieza = computed<Media | null>(() => {
    const l = this.piezasVisibles();
    return l.length ? l[this.indice() % l.length] : null;
  });
  readonly urlPieza = computed<string | null>(() => { const p = this.pieza(); return p ? this.api.urlMedia(p) : null; });
  readonly urlEmbebida = computed<SafeResourceUrl | null>(() => {
    const p = this.pieza();
    if (!p) return null;
    if (p.tipo === 'YOUTUBE') {
      const id = idYoutube(p.url);
      return id ? this.sanitizer.bypassSecurityTrustResourceUrl(`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=${p.silenciado ? 1 : 0}&controls=0&loop=1&playlist=${id}&rel=0`) : null;
    }
    if (p.tipo === 'VIMEO') {
      const m = /vimeo\.com\/(\d+)/.exec(p.url ?? '');
      return m ? this.sanitizer.bypassSecurityTrustResourceUrl(`https://player.vimeo.com/video/${m[1]}?autoplay=1&muted=${p.silenciado ? 1 : 0}&controls=0&loop=1`) : null;
    }
    if (p.tipo === 'HTML' && p.url) return this.sanitizer.bypassSecurityTrustResourceUrl(p.url);
    return null;
  });
  readonly qrCurso = computed<string | null>(() => {
    const p = this.pieza();
    if (!p || p.tipo !== 'CURSO' || !p.curso_url) return null;
    return this.qrs.de(p.curso_url);
  });
  readonly areaResaltada = computed(() => this.llamado()?.area_id ?? this.enCurso()[0]?.area_id ?? null);
  /** El mini-mapa muestra el piso del área que se está cantando (o el primero). */
  readonly pisoResaltado = computed<string | null>(() => {
    const c = this.vista()?.croquis;
    if (!c) return null;
    const area = c.areas?.find(a => a.id === this.areaResaltada());
    const pisos = leerPisos(c);
    return area?.piso && pisos.some(p => p.id === area.piso) ? area.piso : pisos[0]?.id ?? null;
  });
  /**
   * Llamado con plano: si la pantalla muestra el plano y se sabe a dónde va la persona, el
   * llamado ocupa la pantalla con el plano iluminado en ese puesto (los 12 s que dura).
   */
  readonly llamadoConPlano = computed(() => {
    const v = this.vista(), t = this.llamado();
    return !!(v?.mostrar_croquis && v.croquis && t && !t.remoto && resolverDestino(v.croquis, t));
  });
  /** Renglón bajo el puesto: área y referencia, sin repetir el área si el puesto ya la nombra ("Caja · 2"). */
  lineaArea(t: Turno): string | null {
    const area = t.punto_tipo !== 'MOVIL' && t.area_nombre && !(t.punto_nombre ?? '').includes(t.area_nombre) ? t.area_nombre : null;
    return [area, t.area_referencia].filter(Boolean).join(' · ') || null;
  }
  readonly mostrarMedia = computed(() => { const v = this.vista(); return !!v && v.layout !== 'SOLO_TURNOS' && this.piezasVisibles().length > 0; });
  readonly mostrarTurnos = computed(() => { const v = this.vista(); return !!v && v.layout !== 'SOLO_MEDIA'; });

  private conexion: ConexionSse | null = null;
  private temporizadorCarga: ReturnType<typeof setTimeout> | null = null;
  private temporizadorPieza: ReturnType<typeof setTimeout> | null = null;
  private inicioPieza = Date.now();
  private temporizadorLlamado: ReturnType<typeof setTimeout> | null = null;
  private colaVoz: Turno[] = [];
  private hablando = false;

  constructor() {
    effect(() => {
      const p = this.pieza();
      untracked(() => this.programarSiguiente(p));
    });
  }

  ngOnInit(): void {
    this.apiBase.rolReproductor.set(true);
    this.destroyRef.onDestroy(() => this.apiBase.rolReproductor.set(false));
    const reloj = setInterval(() => { this.ahora.set(new Date()); if (this.silenciado()) this.aplicarSilencio(); }, 1000);
    this.destroyRef.onDestroy(() => {
      clearInterval(reloj);
      if (this.temporizadorSinRed) clearTimeout(this.temporizadorSinRed);
      if (this.temporizadorIdentificar) clearTimeout(this.temporizadorIdentificar);
    });
    if (this.codigo()) this.arrancar();
    else this.pedirEmparejamiento();
  }

  /** El televisor sin identidad muestra su código hasta que un admin lo asigna a una pantalla. */
  private pedirEmparejamiento(): void {
    const preguntar = () => {
      this.api.publicoEmparejar({ reproductor_id: reproductorId(), tipo: this.tipoReproductor(), version: environment.appVersion, resolucion: this.resolucion() }).subscribe({
        next: r => {
          this.emparejamiento.set(r);
          if (r.estado !== 'ASIGNADO' || !r.codigo_pantalla) return;
          clearInterval(sondeo);
          guardarCodigoAsignado(r.codigo_pantalla);
          this.codigoEmparejado.set(r.codigo_pantalla);
          this.arrancar();
        },
        error: () => {},
      });
    };
    const sondeo = setInterval(preguntar, EMPAREJAR_MS);
    this.destroyRef.onDestroy(() => clearInterval(sondeo));
    preguntar();
  }

  private arrancar(): void {
    if (this.arrancado) return;
    this.arrancado = true;
    this.probarAudio();
    this.cargar();
    const latido = setInterval(() => this.latir(), LATIDO_MS);
    const refresco = setInterval(() => this.api.publicoPiezas(this.codigo()).subscribe({ next: p => this.piezas.set(p), error: () => {} }), 5 * 60_000);
    // Por si se perdió el aviso SSE de un diseño nuevo: se comprueba la firma cada dos minutos.
    const refrescoDiseno = setInterval(() => this.refrescarDiseno(), 2 * 60_000);
    const perifoneo = setInterval(() => { this.revisarPerifoneo(); this.revisarAvisos(); }, 20_000);
    this.destroyRef.onDestroy(() => { clearInterval(perifoneo); this.audioPerifoneo?.pause(); this.camaPerifoneo?.pause(); this.audioAviso?.pause(); this.pararMusicaFondo(); });
    this.destroyRef.onDestroy(() => { clearInterval(latido); clearInterval(refresco); clearInterval(refrescoDiseno); this.conexion?.cerrar(); if (this.temporizadorPieza) clearTimeout(this.temporizadorPieza); });
  }

  private cargar(): void {
    this.api.publicoVistaPantalla(this.codigo()).subscribe({
      next: v => {
        this.aplicarVista(v);
        this.latir();
      },
      error: e => {
        if (e?.status === 404) { this.pantallaNoEncontrada(); return; }
        // Red caída al arrancar: se pinta la última copia y el canal se queda intentando.
        const foto = this.vista() ? null : leerFoto(this.codigo());
        if (foto) {
          this.mostrarSinRed();
          this.aplicarDesdeFoto(foto);
          return;
        }
        this.error.set('No se pudo conectar. Reintentando…');
      },
    });
    // Sin vista aún (red caída al arrancar y sin copia): se reintenta hasta que responda.
    this.temporizadorCarga = setTimeout(() => { if (!this.vista() && this.codigo()) this.cargar(); }, 15_000);
  }

  private aplicarVista(v: VistaPantalla): void {
    this.fallos404 = 0;
    this.vista.set(v);
    this.enCurso.set(v.en_curso);
    this.enEspera.set(v.en_espera);
    this.piezas.set(v.piezas);
    this.aplicarDiseno(v.diseno ?? null);
    this.avisos.set(v.avisos ?? []);
    this.error.set(null);
    this.conectar(v);
    this.arrancarMusicaFondo();
    guardarFoto(this.codigo(), v);
    this.precargar(v);
  }

  private aplicarDesdeFoto(foto: VistaPantalla): void {
    this.vista.set(foto);
    this.enCurso.set([]);
    this.enEspera.set([]);
    this.piezas.set(foto.piezas ?? []);
    this.aplicarDiseno(foto.diseno ?? null);
    this.avisos.set(foto.avisos ?? []);
    this.error.set(null);
    this.conectar(foto);
    this.arrancarMusicaFondo();
    this.precargar(foto);
  }

  /** 404 tres veces: la pantalla se borró o se desasignó. Si era por emparejamiento, se empareja de nuevo. */
  private pantallaNoEncontrada(): void {
    this.fallos404++;
    if (this.codigoRuta() || this.fallos404 < FALLOS_404_PARA_EMPAREJAR) {
      this.error.set('Pantalla no encontrada o desactivada. Revise el enlace.');
      return;
    }
    // Recargar deja todos los temporizadores limpios y entra por la vista de emparejamiento.
    guardarCodigoAsignado(null);
    this.recargar();
  }

  private precargar(v: VistaPantalla): void {
    const piezas = [...(v.piezas ?? []), ...Object.values(v.diseno?.playlists ?? {}).flat()];
    const rutas: string[] = [];
    for (const p of piezas) {
      if (p.url && !requiereInternet(p)) rutas.push(p.url);
      if (p.cama_media_id) rutas.push(`/api/v1/public/turnos/media/${p.cama_media_id}/archivo`);
    }
    void precargarMedia(rutas, r => `${this.apiBase.urlActiva()}${r}`, (r, blob) => this.apiBase.registrarMediaLocal(r, blob))
      .then(res => this.mediaFaltante.set(res.faltan));
  }

  // ── Latido: qué está haciendo este televisor ──────────────────────────

  private latir(): void {
    const codigo = this.codigo();
    if (!codigo) return;
    const acuses = [...this.comandosPorAcusar];
    this.api.publicoLatido(codigo, this.estadoActual(acuses)).subscribe({
      next: () => { this.comandosPorAcusar = this.comandosPorAcusar.filter(id => !acuses.includes(id)); },
      error: () => {},
    });
  }

  private estadoActual(comandosOk: string[]): LatidoReproductor {
    const d = this.diseno();
    const r = this.conDiseno() ? this.reproductor() : null;
    const pieza = r ? this.piezaDiseno() : this.pieza();
    const noDisponibles = this.conInternet() ? 0 : this.piezas().filter(p => requiereInternet(p)).length;
    return {
      reproductor_id: reproductorId(), tipo: this.tipoReproductor(), version: environment.appVersion, resolucion: this.resolucion(),
      vista_id: r?.vistaActualId() ?? null, guion_id: d?.guion?.id ?? null, paso: r ? r.paso() : null,
      pieza_id: pieza?.id ?? null, pieza_nombre: pieza?.titulo ?? null,
      volumen: this.silenciado() ? 0 : 100, audio_desbloqueado: this.audioDesbloqueado(),
      modo: this.apiBase.usandoNodo() ? 'NODO' : 'NUBE', firma_diseno: d?.firma ?? null,
      media_faltante: this.mediaFaltante(),
      ultimo_error: this.ultimoError() ?? (noDisponibles ? `${noDisponibles} pieza(s) no disponibles sin internet` : null),
      comandos_ok: comandosOk,
    };
  }

  private tipoReproductor(): TipoReproductor { return puenteNodo() ? 'PC_HDMI' : 'NAVEGADOR'; }
  private resolucion(): string { return `${window.screen?.width ?? 0}x${window.screen?.height ?? 0}`; }

  /** El bloque de publicidad del diseño avisa qué pieza está en pantalla. */
  piezaDesdeDiseno(p: Media | null): void { this.piezaDiseno.set(p); }

  // ── Comandos desde el Monitor ─────────────────────────────────────────

  private ejecutarComando(c: ComandoRecibido): void {
    switch (c?.tipo) {
      case 'identificar': this.identificar(c.args?.nombre ?? this.vista()?.nombre ?? ''); break;
      case 'recargar': this.acusar(c); this.latir(); setTimeout(() => this.recargar(), 500); return;
      case 'silenciar': this.silenciado.set(true); this.aplicarSilencio(); break;
      case 'activar_audio': this.silenciado.set(false); this.quitarSilencio(); this.desbloquearAudio(); break;
      case 'aplicar_diseno': this.refrescarDiseno(); break;
      default: return;
    }
    this.acusar(c);
    this.latir();
  }

  private recargar(): void {
    const puente = puenteNodo();
    if (puente) void puente.recargar();
    else window.location.reload();
  }

  private acusar(c: ComandoRecibido): void { if (c.id) this.comandosPorAcusar.push(c.id); }

  private identificar(nombre: string): void {
    if (this.temporizadorIdentificar) clearTimeout(this.temporizadorIdentificar);
    this.identificando.set(nombre);
    this.temporizadorIdentificar = setTimeout(() => this.identificando.set(null), IDENTIFICAR_MS);
  }

  /** Los videos de los bloques no pasan por aquí: se silencian en el DOM, y cada segundo los que aparezcan. */
  private aplicarSilencio(): void {
    this.host.nativeElement.querySelectorAll('video, audio').forEach(e => { (e as HTMLMediaElement).muted = true; });
    if (this.musicaFondo) this.musicaFondo.muted = true;
    if (this.audioPerifoneo) this.audioPerifoneo.muted = true;
    if (this.camaPerifoneo) this.camaPerifoneo.muted = true;
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  }

  private quitarSilencio(): void {
    this.host.nativeElement.querySelectorAll('video, audio').forEach(e => { (e as HTMLMediaElement).muted = false; });
    if (this.musicaFondo) this.musicaFondo.muted = false;
    if (this.audioPerifoneo) this.audioPerifoneo.muted = false;
    if (this.camaPerifoneo) this.camaPerifoneo.muted = false;
  }

  /** Un equipo sin bloqueo de autoplay (Modo pantalla) no necesita el toque: se comprueba al arrancar. */
  private probarAudio(): void {
    try {
      const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      if (ctx.state === 'running') this.audioDesbloqueado.set(true);
      void ctx.close();
    } catch { /* sin audio */ }
  }

  private mostrarSinRed(): void {
    this.sinRed.set(true);
    this.enCurso.set([]);
    this.enEspera.set([]);
  }

  private conectar(v: VistaPantalla): void {
    if (this.conexion) return;
    this.conexion = conectarSse(this.api.urlEventosPantalla(this.codigo()), {
      token: null,
      onEstado: e => {
        this.canal.set(e);
        if (e === 'reconectando' && !this.temporizadorSinRed && !this.sinRed()) {
          this.temporizadorSinRed = setTimeout(() => { this.temporizadorSinRed = null; this.mostrarSinRed(); }, SIN_RED_MS);
        }
        // Al reconectar se pide todo: algo pudo pasar mientras no había canal.
        if (e === 'conectado') {
          if (this.temporizadorSinRed) { clearTimeout(this.temporizadorSinRed); this.temporizadorSinRed = null; }
          this.api.publicoVistaPantalla(this.codigo()).subscribe({
            next: nv => { this.sinRed.set(false); this.aplicarVista(nv); },
            error: () => {},
          });
        }
      },
      onEvento: (nombre, datos) => this.evento(nombre, datos as Turno, v),
    });
  }

  /** Solo se rearma el televisor si la firma cambió: un guardado sin cambios no parpadea. */
  private aplicarDiseno(d: DisenoResuelto | null): void {
    if (!d || !d.guion || !d.guion.pasos?.length) { this.diseno.set(null); return; }
    if (this.diseno()?.firma === d.firma) return;
    this.diseno.set(d);
  }

  private refrescarDiseno(): void {
    this.api.publicoDiseno(this.codigo()).subscribe({ next: d => this.aplicarDiseno(d), error: () => {} });
  }

  /** Emisiones de las piezas que reproducen los bloques de publicidad del diseño. */
  emisionDesdeDiseno(e: EmisionPieza): void {
    this.api.publicoEmision(this.codigo(), e.media_id, e.segundos).subscribe({ error: () => {} });
  }

  private evento(nombre: string, t: Turno, v: VistaPantalla): void {
    if (nombre === 'comando') { this.ejecutarComando(t as unknown as ComandoRecibido); return; }
    if (nombre === 'modo-cambiado') { const m = (t as unknown as { modo?: ModoNodo }).modo; if (m) this.apiBase.aplicarModo(m); return; }
    if (nombre === 'diseno-cambiado') { this.refrescarDiseno(); return; }
    if (nombre === 'avisos-cambiados') { this.refrescarAvisos(); return; }
    if (nombre === 'aviso') { this.recibirAviso(t as unknown as Aviso); return; }
    if (!nombre.startsWith('turno-')) return;
    switch (nombre) {
      case 'turno-creado':
      case 'turno-aplazado':
        this.enEspera.update(l => [...l.filter(x => x.id !== t.id), t].slice(0, v.turnos_visibles));
        this.enCurso.update(l => l.filter(x => x.id !== t.id));
        break;
      case 'turno-llamado':
        this.enEspera.update(l => l.filter(x => x.id !== t.id));
        this.enCurso.update(l => [t, ...l.filter(x => x.id !== t.id)]);
        this.cantar(t);
        break;
      case 'turno-iniciado':
        this.enCurso.update(l => l.map(x => (x.id === t.id ? t : x)));
        break;
      case 'turno-cerrado':
        this.enCurso.update(l => l.filter(x => x.id !== t.id));
        this.enEspera.update(l => l.filter(x => x.id !== t.id));
        break;
    }
    // La lista de espera visible puede haberse quedado corta: se completa desde el servidor.
    if (nombre === 'turno-llamado' || nombre === 'turno-cerrado') {
      this.api.publicoVistaPantalla(this.codigo()).subscribe({ next: nv => this.enEspera.set(nv.en_espera), error: () => {} });
    }
  }

  // ── Cantar el turno ────────────────────────────────────────────────────

  private cantar(t: Turno): void {
    this.llamado.set(t);
    if (this.temporizadorLlamado) clearTimeout(this.temporizadorLlamado);
    this.temporizadorLlamado = setTimeout(() => this.llamado.set(null), 12_000);
    const v = this.vista();
    if (this.silenciado()) return;
    if (v?.sonido) this.campanilla();
    if (v?.voz) { this.colaVoz.push(t); this.hablar(); }
  }

  private campanilla(): void {
    try {
      const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      [880, 1175].forEach((f, i) => {
        const o = ctx.createOscillator(); const g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = f; g.gain.value = 0.001;
        o.connect(g).connect(ctx.destination);
        const t0 = ctx.currentTime + i * 0.22;
        g.gain.setValueAtTime(0.001, t0); g.gain.exponentialRampToValueAtTime(0.2, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.5);
        o.start(t0); o.stop(t0 + 0.55);
      });
      // Antes se daba por desbloqueado solo con sonar: el Monitor nunca podría avisar SIN_AUDIO.
      const activado = (navigator as unknown as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;
      if (ctx.state === 'running' || activado) this.audioDesbloqueado.set(true);
    } catch { /* sin audio */ }
  }

  /**
   * Canta el siguiente turno de la cola de voz. Primero con la voz de marca del
   * servidor (mp3 ya sintetizado o generado al momento); si no hay voz del
   * servidor, falla la red o el navegador bloquea el audio, con la voz del
   * navegador, como siempre. Cantar el turno nunca depende de un tercero.
   */
  private hablar(): void {
    if (this.hablando || !this.colaVoz.length) return;
    const t = this.colaVoz.shift()!;
    this.hablando = true;
    this.atenuador.bajar(this.vista()?.voz_marca?.atenuar_volumen ?? 20);
    const fin = () => { this.atenuador.subir(); this.hablando = false; setTimeout(() => this.hablar(), 300); };
    let cayo = false;
    const caer = () => { if (cayo) return; cayo = true; this.hablarNavegador(t, fin); };
    if (this.vista()?.voz_marca && !this.vista()!.voz_marca!.cantar_con_voz) { caer(); return; }
    try {
      const a = new Audio(this.api.urlAudioLlamado(this.codigo(), t.id));
      a.preload = 'auto';
      a.onended = fin;
      a.onerror = caer;
      a.play().catch(caer);
    } catch { caer(); }
  }

  // ── Música de fondo ────────────────────────────────────────────────────

  /** Suena en bucle a bajo volumen cuando la sala ya desbloqueó el audio; la voz la atenúa. */
  private arrancarMusicaFondo(): void {
    const vm = this.vista()?.voz_marca;
    const url = vm?.musica_fondo_url ? this.api.urlMedia({ url: vm.musica_fondo_url }) : null;
    if (!url) { this.pararMusicaFondo(); return; }
    if (this.musicaFondo && this.musicaFondo.src === url) return;
    this.pararMusicaFondo();
    const a = new Audio(url);
    a.loop = true;
    a.volume = Math.max(0, Math.min(1, (vm?.musica_fondo_volumen ?? 15) / 100));
    this.musicaFondo = a;
    this.atenuador.registrar(a);
    if (this.audioDesbloqueado()) a.play().catch(() => {});
  }

  private pararMusicaFondo(): void {
    if (!this.musicaFondo) return;
    this.musicaFondo.pause();
    this.atenuador.olvidar(this.musicaFondo);
    this.musicaFondo = null;
  }

  // ── Avisos ─────────────────────────────────────────────────────────────

  private refrescarAvisos(): void {
    this.api.publicoAvisos(this.codigo()).subscribe({ next: a => this.avisos.set(a), error: () => {} });
  }

  /** Un aviso emitido desde administración: el de pantalla completa toma el televisor ya. */
  private recibirAviso(a: Aviso): void {
    if (!a || !a.id) return;
    this.avisos.update(l => [a, ...l.filter(x => x.id !== a.id)].sort((x, y) => x.orden - y.orden));
    if (a.modo === 'PANTALLA_COMPLETA') { this.ultimoAviso.set(a.id, Date.now()); this.mostrarAviso(a); }
  }

  /** Cada 20 s: un aviso de pantalla completa con intervalo al que le toque. */
  private revisarAvisos(): void {
    if (this.avisoPantalla()) return;
    const ahora = Date.now();
    for (const a of this.avisos().filter(x => x.modo === 'PANTALLA_COMPLETA' && x.intervalo_min)) {
      if (!this.ultimoAviso.has(a.id)) { this.ultimoAviso.set(a.id, ahora); continue; }
      if (ahora - (this.ultimoAviso.get(a.id) ?? 0) < (a.intervalo_min ?? 0) * 60_000) continue;
      this.ultimoAviso.set(a.id, ahora);
      this.mostrarAviso(a);
      return;
    }
  }

  private mostrarAviso(a: Aviso): void {
    if (this.temporizadorAviso) clearTimeout(this.temporizadorAviso);
    this.audioAviso?.pause();
    this.avisoPantalla.set(a);
    const cerrar = () => { this.avisoPantalla.set(null); this.audioAviso = null; };
    this.temporizadorAviso = setTimeout(cerrar, Math.max(3, a.duracion_seg) * 1000);
    const url = a.audio_url ? this.api.urlAudio(a.audio_url) : null;
    if (url && this.audioDesbloqueado()) {
      this.atenuador.bajar(this.vista()?.voz_marca?.atenuar_volumen ?? 20);
      const audio = new Audio(url);
      this.audioAviso = audio;
      const fin = () => this.atenuador.subir();
      audio.onended = fin;
      audio.onerror = fin;
      audio.play().catch(fin);
    }
  }

  private hablarNavegador(t: Turno, fin: () => void): void {
    if (typeof speechSynthesis === 'undefined') { fin(); return; }
    const v = this.vista()!;
    // Un puesto móvil (apoyo en pasillo o sala) no tiene a dónde "dirigirse": el asesor va.
    const plantilla = t.punto_tipo === 'MOVIL'
      ? 'Turno {codigo}, un asesor lo atenderá en {area}'
      : (v.voz_plantilla || 'Turno {codigo}, diríjase a {punto}');
    const frase = plantilla
      .replace('{codigo}', deletrear(t.codigo)).replace('{punto}', t.punto_nombre ?? '')
      .replace('{servicio}', t.servicio_nombre ?? '').replace('{area}', t.area_nombre ?? t.punto_nombre?.replace(/^Apoyo /, '') ?? 'la sala').replace('{nombre}', t.nombre ?? '');
    const u = new SpeechSynthesisUtterance(frase);
    u.lang = 'es-CO'; u.rate = 0.92;
    const voz = speechSynthesis.getVoices().find(x => x.lang.startsWith('es-CO')) ?? speechSynthesis.getVoices().find(x => x.lang.startsWith('es'));
    if (voz) u.voice = voz;
    // Sin voces instaladas el navegador puede no avisar nunca: la cola de voz no se queda colgada.
    let terminada = false;
    const cerrar = () => { if (terminada) return; terminada = true; clearTimeout(tope); fin(); };
    const tope = setTimeout(cerrar, TOPE_VOZ_MS);
    u.onend = u.onerror = cerrar;
    speechSynthesis.speak(u);
  }

  // ── Perifoneo ──────────────────────────────────────────────────────────

  /** Cada 20 s: si a alguna pieza con intervalo le toca y está en su horario, suena por encima de todo. */
  private revisarPerifoneo(): void {
    if (this.perifoneo() || !this.audioDesbloqueado()) return;
    const ahora = Date.now();
    const candidatas = [...this.piezas(), ...Object.values(this.diseno()?.playlists ?? {}).flat()]
      .filter(p => p.tipo === 'AUDIO' && p.intervalo_min && p.activo && this.api.urlMedia(p));
    for (const p of candidatas) {
      if (!this.ultimoPerifoneo.has(p.id)) { this.ultimoPerifoneo.set(p.id, ahora); continue; }
      if (!this.enHorario(p)) continue;
      if (ahora - (this.ultimoPerifoneo.get(p.id) ?? 0) < (p.intervalo_min ?? 0) * 60_000) continue;
      this.ultimoPerifoneo.set(p.id, ahora);
      this.perifonear(p);
      return;
    }
  }

  private enHorario(p: Media): boolean {
    if (!p.horario_json) return true;
    try {
      const h = JSON.parse(p.horario_json) as { dias?: number[]; desde?: string; hasta?: string };
      const d = new Date();
      const dia = d.getDay() === 0 ? 7 : d.getDay();
      if (h.dias?.length && !h.dias.includes(dia)) return false;
      const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      if (h.desde && hhmm < h.desde) return false;
      if (h.hasta && hhmm > h.hasta) return false;
      return true;
    } catch { return true; }
  }

  private perifonear(p: Media): void {
    const url = this.api.urlMedia(p);
    if (!url) return;
    this.perifoneo.set(p);
    const inicio = Date.now();
    this.atenuador.bajar(this.vista()?.voz_marca?.atenuar_volumen ?? 20);
    const terminar = () => {
      this.atenuador.subir();
      this.camaPerifoneo?.pause(); this.camaPerifoneo = null; this.audioPerifoneo = null;
      this.perifoneo.set(null);
      this.api.publicoEmision(this.codigo(), p.id, Math.round((Date.now() - inicio) / 1000)).subscribe({ error: () => {} });
    };
    if (p.cama_media_id) {
      this.camaPerifoneo = new Audio(this.api.urlMedia({ url: `/api/v1/public/turnos/media/${p.cama_media_id}/archivo` }) ?? '');
      this.camaPerifoneo.loop = true;
      this.camaPerifoneo.volume = Math.max(0, Math.min(1, (p.cama_volumen ?? 25) / 100));
      this.camaPerifoneo.play().catch(() => {});
    }
    this.audioPerifoneo = new Audio(url);
    this.audioPerifoneo.onended = terminar;
    this.audioPerifoneo.onerror = terminar;
    this.audioPerifoneo.play().catch(terminar);
  }

  /** Un clic en cualquier parte desbloquea el audio (los navegadores lo exigen). */
  desbloquearAudio(): void {
    this.campanilla();
    if (this.musicaFondo && this.musicaFondo.paused) this.musicaFondo.play().catch(() => {});
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.getVoices();
    document.documentElement.requestFullscreen?.().catch(() => {});
  }

  // ── Rotación de piezas ─────────────────────────────────────────────────

  private programarSiguiente(p: Media | null): void {
    if (this.temporizadorPieza) clearTimeout(this.temporizadorPieza);
    if (!p) return;
    this.inicioPieza = Date.now();
    // Un video propio avisa al terminar (videoTermino); lo demás va por duración.
    if (p.tipo === 'VIDEO' && this.urlPieza()) {
      this.temporizadorPieza = setTimeout(() => this.siguientePieza(), Math.max(5, p.duracion_seg) * 1000 + 15_000);
      return;
    }
    this.temporizadorPieza = setTimeout(() => this.siguientePieza(), Math.max(3, p.duracion_seg) * 1000);
  }

  videoTermino(): void { this.siguientePieza(); }
  videoFallo(): void { this.ultimoError.set(`No se pudo reproducir: ${this.pieza()?.titulo ?? 'pieza'}`); this.siguientePieza(); }

  private siguientePieza(): void {
    const p = this.pieza();
    if (p) {
      const seg = Math.round((Date.now() - this.inicioPieza) / 1000);
      this.api.publicoEmision(this.codigo(), p.id, seg).subscribe({ error: () => {} });
    }
    const n = this.piezasVisibles().length;
    if (!n) return;
    this.indice.update(i => (i + 1) % n);
    if (this.indice() === 0 && n === 1) this.programarSiguiente(this.pieza());
  }

  nombreCorto(t: Turno): string { return t.nombre ?? ''; }

  /** Cama musical de una pieza de audio (otra pieza AUDIO marcada como cama). */
  urlCama(p: Media): string | null {
    return p.cama_media_id ? this.api.urlMedia({ url: `/api/v1/public/turnos/media/${p.cama_media_id}/archivo` }) : null;
  }
}

/** "A-014" → "A, cero catorce": la voz lee mejor los dígitos separados de la letra. */
export function deletrear(codigo: string): string {
  const m = /^([A-Z]+)-?(\d+)$/i.exec(codigo);
  if (!m) return codigo;
  const letras = m[1].toUpperCase().split('').join(' ');
  const n = parseInt(m[2], 10);
  return `${letras}, ${n}`;
}
