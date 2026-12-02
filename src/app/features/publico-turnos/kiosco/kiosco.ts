import { NgTemplateOutlet, isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, PLATFORM_ID, computed, inject, input, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription, firstValueFrom, timeout } from 'rxjs';

import { TurnosApiBase } from '@/app/core/turnos-api-base/turnos-api-base.service';
import { KioscoConfig, KioscoLatidoIn, KioscoServicio, KioscoTiquete, KioscosService } from './kioscos.service';
import {
  DOCUMENTO_MAX, EslabonImpresion, GrupoArea, PasoPregunta,
  agruparAreas, aplicaDocumento, cadenaImpresion, clasificarFallo, codigoParaVoz, documentoObligatorio, documentoValido,
  generarClave, grupoUnico, mensajeRechazo, pasosAplicables, repartoTarjetas, segundosInactividad, servicioUnico,
  textoArea, textoDelante, textoImpresion, totalPaginas, trozoPagina,
} from './kiosco.util';

/** Pasos con pregunta + pantallas de resultado. */
type Paso = PasoPregunta | 'bienvenida' | 'sin_tramites' | 'enviando' | 'tiquete' | 'fallo' | 'rechazo';
type EstadoCarga = 'cargando' | 'ok' | 'recepcion' | 'inactivo';
type Impresion = 'imprimiendo' | 'impresa' | 'sin_impresion' | 'previa';

const LATIDO_MS = 20_000;
const REFRESCO_CONFIG_MS = 60_000;
const REINTENTO_CONFIG_MS = 15_000;
const ESPERA_REINTENTO_MS = 1_500;
const LIMITE_HTTP_MS = 10_000;
const LIMITE_IMPRESION_MS = 6_000;
const RETORNO_IMPRESO_MS = 8_000;
const RETORNO_SIN_IMPRESION_MS = 20_000;
/** Un doble toque no debe caer en la tarjeta que aparece debajo del dedo en la pantalla siguiente. */
const REBOTE_MS = 300;
const AVISO_INACTIVIDAD_S = 8;
const TOQUES_SALIDA = 5;
const VENTANA_SALIDA_MS = 3_000;
const FALLOS_PIN = 5;
const BLOQUEO_PIN_MS = 60_000;
const PIN_MAX = 12;

type VentanaKiosco = {
  electron?: { ipcRenderer?: { invoke?: (canal: string, ...args: unknown[]) => Promise<unknown> } };
  Capacitor?: { isNativePlatform?: () => boolean };
};

/**
 * Sacar turno en la pantalla táctil de la oficina. Sin sesión; corre en la nube o servido por el
 * Nodo de Oficina (PLAN-TURNOS-NODO-OFICINA.md §7).
 *
 * <p>Reglas que no se negocian: nunca un tiquete con un código inventado, y el documento no sale
 * de esta memoria más que en el POST: ni tiquete, ni consola, ni storage. Sin iconos de Material
 * ni letras externas, porque en la LAN de la oficina puede no haber internet.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-kiosco-publico',
  imports: [NgTemplateOutlet],
  templateUrl: './kiosco.html',
  styleUrl: './kiosco.css',
  host: {
    '[attr.data-tema]': 'tema()',
    '(pointerdown)': 'tocar()',
    '(contextmenu)': '$event.preventDefault()',
    '(window:resize)': 'medir()',
  },
})
export class KioscoPublico implements OnInit, OnDestroy {
  readonly codigo = input<string>('');

  private api = inject(KioscosService);
  private apiBase = inject(TurnosApiBase);
  private router = inject(Router);
  private ruta = inject(ActivatedRoute);
  private esNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  readonly previa = this.ruta.snapshot?.queryParamMap?.get('previa') === '1';

  // ── Estado ──
  readonly estadoCarga = signal<EstadoCarga>('cargando');
  readonly config = signal<KioscoConfig | null>(null);
  readonly paso = signal<Paso>('bienvenida');
  readonly grupo = signal<GrupoArea | null>(null);
  readonly servicio = signal<KioscoServicio | null>(null);
  readonly documento = signal('');
  readonly tiquete = signal<KioscoTiquete | null>(null);
  readonly impresion = signal<Impresion>('imprimiendo');
  readonly rechazo = signal<string | null>(null);
  readonly enviando = signal(false);
  readonly pagina = signal(0);
  readonly restante = signal<number | null>(null);
  readonly logoRoto = signal(false);
  private vista = signal({ ancho: 1080, alto: 1920 });

  // ── PIN de salida ──
  readonly pinAbierto = signal(false);
  readonly pin = signal('');
  readonly pinMensaje = signal<string | null>(null);
  readonly validandoPin = signal(false);
  readonly bloqueadoHasta = signal(0);
  readonly bloqueoRestante = signal(0);
  private fallosPin = 0;
  private toquesLogo: number[] = [];

  // ── Internos ──
  private clave: string | null = null;
  private prioridad: 'NORMAL' | 'PREFERENCIAL' = 'NORMAL';
  /** Se sube al reiniciar: una respuesta o una impresión de antes ya no tiene a quién mostrarse. */
  private generacion = 0;
  private ultimoToque = 0;
  private cambioPasoEn = 0;
  private impresoraOk: boolean | null = null;
  private ultimoError: string | null = null;
  private detalleEslabon: string | null = null;
  private cargandoConfig = false;
  private intervalos: ReturnType<typeof setInterval>[] = [];
  private tRetorno: ReturnType<typeof setTimeout> | null = null;
  private tReintento: ReturnType<typeof setTimeout> | null = null;
  private subTurno: Subscription | null = null;
  private subs = new Subscription();

  // ── Derivados ──
  readonly tema = computed(() => this.config()?.tema ?? 'CLARO');
  readonly grupos = computed(() => {
    const c = this.config();
    return c ? agruparAreas(c) : [];
  });
  readonly pasos = computed<PasoPregunta[]>(() => {
    const c = this.config();
    return c ? pasosAplicables(c, this.grupo(), this.servicio()) : [];
  });
  private primerPaso = computed<Paso>(() => {
    const c = this.config();
    if (!c || !this.grupos().length) return 'sin_tramites';
    const g = grupoUnico(this.grupos());
    return pasosAplicables(c, g, servicioUnico(g))[0] ?? 'bienvenida';
  });
  /** Con cédula a medias no cuenta como inicio, aunque sea la primera pantalla: hay que borrarla. */
  readonly enInicio = computed(() =>
    this.paso() === this.primerPaso() && !this.documento() && !this.pinAbierto());

  readonly indicePaso = computed(() => this.pasos().indexOf(this.paso() as PasoPregunta));
  readonly textoPaso = computed(() => {
    const i = this.indicePaso();
    const total = this.pasos().length;
    return i >= 0 && total > 1 ? `Paso ${i + 1} de ${total}` : null;
  });
  readonly puedeAtras = computed(() => this.indicePaso() > 0);
  readonly esPregunta = computed(() => this.indicePaso() >= 0);

  readonly reparto = computed(() => repartoTarjetas(this.vista().ancho, this.vista().alto));
  private listaActual = computed<unknown[]>(() => {
    const p = this.paso();
    if (p === 'area') return this.grupos();
    if (p === 'servicio') return this.grupo()?.servicios ?? [];
    return [];
  });
  readonly paginas = computed(() => totalPaginas(this.listaActual().length, this.reparto().porPagina));
  readonly gruposVisibles = computed(() => trozoPagina(this.grupos(), this.pagina(), this.reparto().porPagina));
  readonly serviciosVisibles = computed(() => trozoPagina(this.grupo()?.servicios ?? [], this.pagina(), this.reparto().porPagina));
  readonly ultimaPagina = computed(() => this.pagina() % this.paginas() === this.paginas() - 1);

  readonly docObligatorio = computed(() => {
    const c = this.config();
    return !!c && documentoObligatorio(c, this.servicio());
  });
  readonly docCompleto = computed(() => documentoValido(this.documento()));
  readonly avisoInactividad = computed(() => {
    const r = this.restante();
    return r !== null && r <= AVISO_INACTIVIDAD_S;
  });
  readonly pinBloqueado = computed(() => this.bloqueoRestante() > 0);

  readonly delanteTexto = computed(() => {
    const t = this.tiquete();
    return t ? textoDelante(t.delante) : '';
  });
  readonly areaTexto = computed(() => {
    const t = this.tiquete();
    return t ? textoArea(t) : '';
  });
  readonly horaImpresion = computed(() => {
    const t = this.tiquete();
    if (!t) return '';
    // La hora de este equipo, no emitido_en: los contenedores en UTC la devuelven corrida.
    return new Intl.DateTimeFormat('es-CO', { dateStyle: 'short', timeStyle: 'short' }).format(new Date());
  });

  readonly teclas = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  // ── Ciclo de vida ──

  ngOnInit(): void {
    if (!this.esNavegador) return;
    // Como la pantalla de sala: prefiere el nodo y, si cae, usa la nube. La vista previa la abre un
    // administrador desde su sesión normal: no debe cambiarle a quién habla el resto de su app.
    if (!this.previa) this.apiBase.rolReproductor.set(true);
    this.medir();
    this.ultimoToque = Date.now();
    this.cargarConfig();

    this.cadaCierto(1_000, () => this.revisarTiempo());
    this.cadaCierto(REINTENTO_CONFIG_MS, () => { if (!this.config()) this.cargarConfig(); });
    this.cadaCierto(REFRESCO_CONFIG_MS, () => { if (this.config() && this.enInicio()) this.cargarConfig(); });
    if (!this.previa) {
      this.enviarLatido();
      this.cadaCierto(LATIDO_MS, () => this.enviarLatido());
    }
  }

  ngOnDestroy(): void {
    this.intervalos.forEach(i => clearInterval(i));
    this.intervalos = [];
    this.limpiarTemporizadores();
    this.subTurno?.unsubscribe();
    this.subs.unsubscribe();
    this.generacion++;
    if (this.esNavegador && !this.previa) this.apiBase.rolReproductor.set(false);
  }

  private cadaCierto(ms: number, f: () => void): void {
    this.intervalos.push(setInterval(f, ms));
  }

  medir(): void {
    if (this.esNavegador) this.vista.set({ ancho: window.innerWidth, alto: window.innerHeight });
  }

  // ── Configuración ──

  private cargarConfig(): void {
    if (this.cargandoConfig) return;
    this.cargandoConfig = true;
    const sub = this.api.config(this.codigo()).pipe(timeout(LIMITE_HTTP_MS)).subscribe({
      next: c => {
        this.cargandoConfig = false;
        // Pudo empezar a usarlo mientras llegaba: se aplica en el próximo refresco.
        if (this.config() && !this.enInicio()) return;
        this.aplicarConfig(c);
      },
      error: e => {
        this.cargandoConfig = false;
        const sinConfig = !this.config();
        const esperandoEnInicio = !sinConfig && this.enInicio();
        if (e?.status === 404 && (sinConfig || esperandoEnInicio)) {
          this.config.set(null);
          this.estadoCarga.set('inactivo');
        } else if (sinConfig) {
          this.estadoCarga.set('recepcion');
        }
        // Con configuración buena y otro fallo, se sigue con la que hay: no se borra nada.
      },
    });
    this.subs.add(sub);
  }

  private aplicarConfig(c: KioscoConfig): void {
    this.config.set(c);
    this.estadoCarga.set('ok');
    this.colocarEnInicio();
  }

  private colocarEnInicio(): void {
    const g = grupoUnico(this.grupos());
    this.grupo.set(g);
    this.servicio.set(servicioUnico(g));
    this.irA(this.primerPaso());
  }

  private irA(p: Paso): void {
    this.paso.set(p);
    this.pagina.set(0);
    this.cambioPasoEn = Date.now();
    this.ultimoToque = this.cambioPasoEn;
    this.restante.set(null);
  }

  private fueraDeRebote(): boolean {
    return Date.now() - this.cambioPasoEn >= REBOTE_MS;
  }

  // ── Flujo ──

  elegirArea(g: GrupoArea): void {
    if (!this.fueraDeRebote()) return;
    this.grupo.set(g);
    this.servicio.set(servicioUnico(g));
    this.limpiarDocumentoSiNoAplica();
    this.siguiente('area');
  }

  elegirServicio(s: KioscoServicio): void {
    if (!this.fueraDeRebote()) return;
    this.servicio.set(s);
    this.limpiarDocumentoSiNoAplica();
    this.siguiente('servicio');
  }

  /** Volvió atrás y cambió a un trámite que no pide documento: no se manda lo que digitó antes. */
  private limpiarDocumentoSiNoAplica(): void {
    const c = this.config();
    if (c && this.servicio() && !aplicaDocumento(c, this.servicio())) this.documento.set('');
  }

  continuarDocumento(): void {
    if (!this.fueraDeRebote() || !this.docCompleto()) return;
    this.siguiente('documento');
  }

  continuarSinDocumento(): void {
    if (!this.fueraDeRebote() || this.docObligatorio()) return;
    this.documento.set('');
    this.siguiente('documento');
  }

  responderPreferencial(si: boolean): void {
    if (!this.fueraDeRebote()) return;
    this.prioridad = si ? 'PREFERENCIAL' : 'NORMAL';
    this.siguiente('preferencial');
  }

  empezarBienvenida(): void {
    if (!this.fueraDeRebote()) return;
    this.pedirTurno();
  }

  private siguiente(desde: PasoPregunta): void {
    const pasos = this.pasos();
    const i = pasos.indexOf(desde);
    const prox = pasos[i + 1];
    if (prox) this.irA(prox);
    else this.pedirTurno();
  }

  atras(): void {
    if (!this.fueraDeRebote()) return;
    const i = this.indicePaso();
    if (i > 0) this.irA(this.pasos()[i - 1]);
  }

  verMas(): void {
    this.pagina.set((this.pagina() + 1) % this.paginas());
  }

  /** Vuelve al inicio y olvida todo lo de esta persona: documento, clave, tiquete y PIN. */
  reiniciar(): void {
    this.generacion++;
    this.limpiarTemporizadores();
    this.subTurno?.unsubscribe();
    this.subTurno = null;
    this.enviando.set(false);
    this.documento.set('');
    this.clave = null;
    this.prioridad = 'NORMAL';
    this.tiquete.set(null);
    this.rechazo.set(null);
    this.cerrarPin();
    this.callarVoz();
    if (this.config()) this.colocarEnInicio();
    else { this.ultimoToque = Date.now(); this.restante.set(null); }
  }

  private limpiarTemporizadores(): void {
    if (this.tRetorno) clearTimeout(this.tRetorno);
    if (this.tReintento) clearTimeout(this.tReintento);
    this.tRetorno = null;
    this.tReintento = null;
  }

  // ── Teclado numérico (documento y PIN comparten las teclas) ──

  tecla(d: string): void {
    if (this.pinAbierto()) {
      if (!this.pinBloqueado() && this.pin().length < PIN_MAX) this.pin.update(p => p + d);
      return;
    }
    if (this.documento().length < DOCUMENTO_MAX) this.documento.update(x => x + d);
  }

  borrar(): void {
    if (this.pinAbierto()) this.pin.update(p => p.slice(0, -1));
    else this.documento.update(x => x.slice(0, -1));
  }

  limpiar(): void {
    if (this.pinAbierto()) this.pin.set('');
    else this.documento.set('');
  }

  // ── Pedir el turno ──

  /** La clave nace aquí y se conserva en cada reintento, hasta el éxito o el reinicio. */
  private pedirTurno(): void {
    if (this.enviando()) return;
    const s = this.servicio();
    if (!s) return;

    if (this.previa) {
      this.mostrarEjemplo(s);
      return;
    }

    this.clave ??= generarClave();
    this.enviando.set(true);
    this.irA('enviando');
    this.intentarPost(s, this.clave, true);
  }

  private intentarPost(s: KioscoServicio, clave: string, conReintento: boolean): void {
    const gen = this.generacion;
    this.subTurno?.unsubscribe();
    this.subTurno = this.api.tomarTurno(
      this.codigo(),
      { servicio_id: s.id, documento: this.documento() || null, prioridad: this.prioridad },
      clave,
    ).pipe(timeout(LIMITE_HTTP_MS)).subscribe({
      next: t => { if (gen === this.generacion) this.turnoEmitido(t); },
      error: e => {
        if (gen !== this.generacion) return;
        if (clasificarFallo(e) === 'rechazo') {
          // El servidor dijo que no: no se creó nada, y el siguiente intento es otro tiquete.
          this.enviando.set(false);
          this.clave = null;
          this.rechazo.set(mensajeRechazo(e));
          this.irA('rechazo');
        } else if (conReintento) {
          this.tReintento = setTimeout(() => this.intentarPost(s, clave, false), ESPERA_REINTENTO_MS);
        } else {
          // Sin tiquete falso: la clave se queda por si el servidor sí alcanzó a crearlo.
          this.enviando.set(false);
          this.irA('fallo');
        }
      },
    });
  }

  reintentar(): void {
    const s = this.servicio();
    if (this.enviando() || !s || !this.clave) return;
    this.enviando.set(true);
    this.irA('enviando');
    this.intentarPost(s, this.clave, true);
  }

  /** Tras un 4xx: de vuelta a donde pueda elegir otro trámite. */
  elegirOtro(): void {
    if (!this.fueraDeRebote()) return;
    this.rechazo.set(null);
    this.prioridad = 'NORMAL';
    const c = this.config();
    if (!c) { this.reiniciar(); return; }
    if (this.hayOtroTramite()) {
      const g = this.grupo();
      const tieneVarios = !!g && g.servicios.length > 1;
      this.servicio.set(null);
      if (tieneVarios) { this.irA('servicio'); return; }
      this.grupo.set(null);
      this.irA('area');
      return;
    }
    this.reiniciar();
  }

  hayOtroTramite(): boolean {
    return (this.config()?.servicios.length ?? 0) > 1;
  }

  private turnoEmitido(t: KioscoTiquete): void {
    this.enviando.set(false);
    this.clave = null;
    this.documento.set('');
    this.tiquete.set(t);
    this.impresion.set('imprimiendo');
    this.irA('tiquete');
    void this.imprimir(t);
  }

  private mostrarEjemplo(s: KioscoServicio): void {
    const c = this.config();
    const g = this.grupo();
    this.documento.set('');
    this.tiquete.set({
      turno_id: 'vista-previa',
      codigo: `${s.prefijo || 'A'}-000`,
      servicio_nombre: s.nombre,
      area_nombre: g?.area.nombre ?? null,
      area_referencia: g?.area.referencia ?? null,
      delante: s.en_espera,
      espera_estimada_min: s.espera_estimada_min,
      prioridad: this.prioridad,
      oficina_nombre: c?.oficina_nombre ?? '',
      emitido_en: new Date().toISOString(),
    });
    this.impresion.set('previa');
    this.irA('tiquete');
    this.programarRetorno(RETORNO_IMPRESO_MS);
  }

  private programarRetorno(ms: number): void {
    if (this.tRetorno) clearTimeout(this.tRetorno);
    this.tRetorno = setTimeout(() => this.reiniciar(), ms);
  }

  // ── Impresión ──

  private async imprimir(t: KioscoTiquete): Promise<void> {
    const gen = this.generacion;
    const v = window as unknown as VentanaKiosco;
    const hayElectron = !!v.electron;
    const nativo = (() => {
      try { return !!v.Capacitor?.isNativePlatform?.(); } catch { return false; }
    })();
    const c = this.config();
    const cadena = c ? cadenaImpresion(c.impresora_tipo, hayElectron, !nativo) : [];

    for (const eslabon of cadena) {
      let ok = false;
      this.detalleEslabon = null;
      try {
        ok = await this.intentarEslabon(eslabon, t);
      } catch {
        ok = false;
      }
      if (gen !== this.generacion) return;
      if (ok) {
        this.impresoraOk = true;
        // Si no, el kiosco seguiría saliendo «Con error» en Administración aunque ya imprima.
        this.ultimoError = null;
        this.impresion.set('impresa');
        this.programarRetorno(RETORNO_IMPRESO_MS);
        return;
      }
      // Viaja en el latido: el tiquete que se manda no lleva documento, así que tampoco este error.
      this.ultimoError = `No se pudo imprimir por ${eslabon}${this.detalleEslabon ? `: ${this.detalleEslabon}` : ''}`;
    }

    if (cadena.length) this.impresoraOk = false;
    this.impresion.set('sin_impresion');
    this.anunciar(t);
    this.programarRetorno(RETORNO_SIN_IMPRESION_MS);
  }

  private async intentarEslabon(eslabon: EslabonImpresion, t: KioscoTiquete): Promise<boolean> {
    const v = window as unknown as VentanaKiosco;
    switch (eslabon) {
      case 'ELECTRON': {
        const r = await this.conLimite(v.electron!.ipcRenderer!.invoke!('kiosco:imprimir', { texto: textoImpresion(t, this.horaImpresion()) })) as { ok?: unknown; error?: unknown } | null;
        if (typeof r?.error === 'string') this.detalleEslabon = r.error.slice(0, 200);
        return !!r?.ok;
      }
      case 'RED': {
        const r = await firstValueFrom(this.api.imprimirEnRed(this.codigo(), t.turno_id).pipe(timeout(LIMITE_IMPRESION_MS)));
        return !!r?.ok;
      }
      case 'NAVEGADOR': {
        // Deja pintar la hoja de impresión. El navegador no informa si salió papel: que no lance es lo más que se sabe.
        const gen = this.generacion;
        await new Promise<void>(res => setTimeout(res, 50));
        if (gen !== this.generacion || typeof window.print !== 'function') return false;
        window.print();
        return true;
      }
    }
  }

  /** Un IPC sin respuesta no puede dejar el tiquete sin volver al inicio. */
  private conLimite<T>(p: Promise<T>): Promise<T> {
    let t: ReturnType<typeof setTimeout>;
    const limite = new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error('limite')), LIMITE_IMPRESION_MS); });
    return Promise.race([p, limite]).finally(() => clearTimeout(t));
  }

  private anunciar(t: KioscoTiquete): void {
    try {
      const u = new SpeechSynthesisUtterance(`Su turno es ${codigoParaVoz(t.codigo)}. Anote su turno.`);
      u.lang = 'es-CO';
      window.speechSynthesis.speak(u);
    } catch { /* equipo sin voz: el código sigue en grande */ }
  }

  private callarVoz(): void {
    if (!this.esNavegador) return;
    try { window.speechSynthesis?.cancel(); } catch { /* equipo sin voz */ }
  }

  // ── Inactividad y latido ──

  tocar(): void {
    this.ultimoToque = Date.now();
    this.restante.set(null);
  }

  private revisarTiempo(): void {
    this.revisarBloqueoPin();

    const c = this.config();
    const p = this.paso();
    if (!c || this.enInicio() || p === 'enviando' || p === 'tiquete') {
      this.ultimoToque = Date.now();
      this.restante.set(null);
      return;
    }
    const limite = segundosInactividad(c.inactividad_s);
    const pasados = (Date.now() - this.ultimoToque) / 1000;
    if (pasados >= limite) {
      this.reiniciar();
      return;
    }
    this.restante.set(Math.ceil(limite - pasados));
  }

  private enviarLatido(): void {
    const v = window as unknown as VentanaKiosco;
    const datos: KioscoLatidoIn = {
      version: null,
      resolucion: `${window.innerWidth}x${window.innerHeight}`,
      tipo: v.electron ? 'ELECTRON' : 'NAVEGADOR',
      impresora_ok: this.impresoraOk,
      ultimo_error: this.ultimoError,
    };
    this.subs.add(this.api.latido(this.codigo(), datos).subscribe({ error: () => {} }));
  }

  // ── Salida con PIN ──

  /** Gesto oculto. En vista previa no hay nada de qué salir y no debe salir ningún POST. */
  toqueLogo(): void {
    if (this.previa || this.pinAbierto()) return;
    const ahora = Date.now();
    this.toquesLogo = [...this.toquesLogo.filter(x => ahora - x < VENTANA_SALIDA_MS), ahora];
    if (this.toquesLogo.length >= TOQUES_SALIDA) {
      this.toquesLogo = [];
      this.pin.set('');
      this.pinMensaje.set(null);
      this.pinAbierto.set(true);
      this.revisarBloqueoPin();
    }
  }

  cerrarPin(): void {
    this.pinAbierto.set(false);
    this.pin.set('');
    this.pinMensaje.set(null);
    this.ultimoToque = Date.now();
  }

  private revisarBloqueoPin(): void {
    const faltan = Math.ceil((this.bloqueadoHasta() - Date.now()) / 1000);
    if (faltan > 0) {
      this.bloqueoRestante.set(faltan);
      return;
    }
    if (this.bloqueoRestante() > 0) {
      this.bloqueoRestante.set(0);
      this.pinMensaje.set(null);
    }
  }

  validarPin(): void {
    const pin = this.pin();
    this.revisarBloqueoPin();
    if (!pin || this.validandoPin() || this.pinBloqueado()) return;
    this.validandoPin.set(true);
    this.pinMensaje.set(null);
    const sub = this.api.validarPin(this.codigo(), pin).pipe(timeout(LIMITE_HTTP_MS)).subscribe({
      next: r => {
        this.validandoPin.set(false);
        this.pin.set('');
        if (r?.ok) this.salir();
        else this.pinIncorrecto();
      },
      error: e => {
        this.validandoPin.set(false);
        this.pin.set('');
        const status = typeof e?.status === 'number' ? e.status : 0;
        if (status === 401 || status === 403) this.pinIncorrecto();
        else if (status === 429) this.pinMensaje.set('Demasiados intentos. Espere un momento.');
        else if (status >= 400 && status < 500) this.pinMensaje.set('No se pudo validar el PIN.');
        else this.pinMensaje.set('No se puede validar el PIN sin conexión');
      },
    });
    this.subs.add(sub);
  }

  private pinIncorrecto(): void {
    this.fallosPin++;
    if (this.fallosPin >= FALLOS_PIN) {
      this.fallosPin = 0;
      this.bloqueadoHasta.set(Date.now() + BLOQUEO_PIN_MS);
      this.revisarBloqueoPin();
      this.pinMensaje.set('Demasiados intentos. Espere un minuto.');
    } else {
      this.pinMensaje.set('PIN incorrecto');
    }
  }

  private salir(): void {
    this.cerrarPin();
    const v = window as unknown as VentanaKiosco;
    if (v.electron) {
      void v.electron.ipcRenderer?.invoke?.('kiosco:salir');
      return;
    }
    void this.router.navigateByUrl('/');
  }
}
