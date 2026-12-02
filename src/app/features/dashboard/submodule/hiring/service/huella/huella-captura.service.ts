import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../../../../../environments/environment';
import { detectarPlataforma, Plataforma } from '../../../../../../core/security/plataforma.util';
import { ControlHuella, controlarHuellaDataUrl } from '../../../../../../core/documentos-offline/captura/calidad-huella';
import {
  CapturaHuella, EstadoEstrategia, EstrategiaHuella, HuellaError, MotivoNoDisponible, OrigenHuella,
} from './huella.model';
import {
  EstrategiaAgenteLocal, EstrategiaArchivo, EstrategiaElectron, EstrategiaNativaAndroid,
  PermisoRedLocal, permisoRedLocal,
} from './estrategias';
import { armarFalla, causaDeMotivo, CausaFalla } from './huella-fallas';
import { SonidoService } from '../../../../../../core/sonido/sonido.service';

/**
 * CAPTURA DE HUELLA, UNA PUERTA PARA TODAS LAS FORMAS
 *
 * Antes la pantalla de contratación preguntaba directamente por
 * `window.electron.fingerprint.get()`. Eso ataba la huella al escritorio: en un
 * navegador y en el APK la propiedad no existe y el flujo moría en un mensaje
 * que hablaba de Electron, algo que a quien contrata no le dice nada.
 *
 * Aquí cada forma de conseguir una huella es una estrategia intercambiable
 * (ver `estrategias.ts`) y este servicio elige. Añadir una quinta —otro lector,
 * otro puente— no toca la pantalla: se registra abajo y ya.
 *
 * ORDEN DE PREFERENCIA, y su porqué:
 *
 *   1. el puente nativo del envoltorio (Electron en escritorio, plugin en el APK)
 *      — es el camino más corto al lector y el único que hoy da calidad;
 *   2. el agente local — mismo lector, desde cualquier navegador del equipo;
 *   3. adjuntar la imagen — no necesita nada, pero no verifica nada:
 *      va de última y queda marcada como tal en la trazabilidad.
 *
 * Las dos primeras se sondean; la tercera no se ofrece sola porque necesita un
 * clic de la persona para abrir el selector de archivos.
 */
@Injectable({ providedIn: 'root' })
export class HuellaCapturaService {
  /**
   * Dónde escucha el agente del lector. Loopback a propósito: nunca una IP de
   * la red, que expondría el lector de un equipo a toda la oficina.
   */
  private static readonly AGENTE_POR_DEFECTO = 'http://127.0.0.1:52181';

  private readonly plataforma: Plataforma = detectarPlataforma();
  private readonly estrategias: EstrategiaHuella[];
  /** La instancia concreta del agente, para poder preguntarle por qué falló. */
  private readonly agenteLocal: EstrategiaAgenteLocal;

  /** Última foto del sondeo, para que la pantalla pueda pintar el selector. */
  readonly estado = signal<EstadoEstrategia[]>([]);

  /** Evita sondear en cada pintado; se rehace con `refrescar()`. */
  private sondeo: Promise<EstadoEstrategia[]> | null = null;

  /**
   * Hay una captura en curso. El agente atiende de uno en uno —mientras el
   * lector espera un dedo no puede contestar nada más—, así que sondearlo
   * justo entonces solo produce un timeout y un "sin lector" falso encima de
   * una captura que va perfectamente.
   */
  private capturando = false;

  private readonly http = inject(HttpClient);
  private readonly sonido = inject(SonidoService);

  constructor() {
    const agente = environment.huelleroAgenteUrl || HuellaCapturaService.AGENTE_POR_DEFECTO;

    // El orden de este arreglo ES el orden de preferencia.
    this.agenteLocal = new EstrategiaAgenteLocal(agente);

    this.estrategias = [
      new EstrategiaElectron(),
      new EstrategiaNativaAndroid(),
      this.agenteLocal,
      // EstrategiaCamara existe pero NO se registra: se retiró a petición del
      // usuario. Ver la nota en estrategias.ts antes de volver a añadirla.
      new EstrategiaArchivo(),
    ];
  }

  /** Estado de cada estrategia, sondeando las que se puedan sondear. */
  async disponibles(): Promise<EstadoEstrategia[]> {
    if (!this.sondeo) this.sondeo = this.sondear();
    return this.sondeo;
  }

  /** Vuelve a sondear. Úsalo cuando alguien conecte el lector sin recargar. */
  async refrescar(): Promise<EstadoEstrategia[]> {
    this.sondeo = null;
    return this.disponibles();
  }

  /**
   * Olvida el sondeo sin rehacerlo todavía. Para cuando una captura falla
   * hablando con el agente: la foto de "disponible" ya no vale, y el próximo
   * `hayLectorTrasReintento()` debe sondear de nuevo, una sola vez.
   */
  olvidarSondeo(): void {
    this.sondeo = null;
  }

  private async sondear(): Promise<EstadoEstrategia[]> {
    // Con una captura en vuelo, la última foto conocida es mejor dato que un
    // sondeo que va a expirar seguro.
    if (this.capturando && this.estado().length) return this.estado();

    // En paralelo: el sondeo del agente tiene su propio timeout y no debe
    // sumarse al de los demás.
    const estados = await Promise.all(this.estrategias.map(async (e) => {
      const { disponible, motivo } = await e.comprobar().catch(() => ({
        disponible: false, motivo: 'sin-agente' as const,
      }));
      return {
        origen: e.origen, nombre: e.nombre, descripcion: e.descripcion, disponible, motivo,
      };
    }));
    this.estado.set(estados);
    return estados;
  }

  /**
   * La estrategia que se usaría ahora mismo sin preguntar nada: la primera
   * disponible que no necesite un clic. `null` si solo queda adjuntar imagen.
   */
  async preferida(): Promise<EstrategiaHuella | null> {
    const estados = await this.disponibles();
    for (const e of this.estrategias) {
      if (e.requiereGesto) continue;
      if (estados.find((s) => s.origen === e.origen)?.disponible) return e;
    }
    return null;
  }

  /** ¿Hay algún lector de verdad, o solo quedan la cámara y el adjunto? */
  async hayLector(): Promise<boolean> {
    return (await this.preferida()) !== null;
  }

  /**
   * Como `hayLector`, pero volviendo a sondear una vez si la respuesta es que
   * no. El sondeo se memoiza al abrir la pestaña, y lo normal es arrancar el
   * agente DESPUÉS de tener la página abierta: sin este reintento, el "no"
   * quedaba cacheado hasta recargar y el lector parecía roto.
   */
  async hayLectorTrasReintento(): Promise<boolean> {
    if (await this.hayLector()) return true;
    await this.refrescar();
    const hay = await this.hayLector();
    // Aquí la persona pulsó «Capturar Huella» y no hay lector: es una falla
    // que ve, y se informa (en el celular no hay lector por diseño: no cuenta).
    if (!hay && !this.esMovil()) {
      this.reportarFalla(causaDeMotivo(this.motivoAgente()), this.detalleAgente() ?? this.explicarAusencia());
    }
    return hay;
  }

  /**
   * Avisa a ms-hr de una falla de la pantalla de huella (sin biometría). Nunca
   * lanza ni bloquea: si el servidor no contesta, la captura sigue igual.
   */
  reportarFalla(causa: CausaFalla, detalle?: string): void {
    try {
      this.http.post(`${environment.apiUrl}/gestion_contratacion/huella/fallas`, armarFalla(causa, detalle))
        .subscribe({ error: () => { /* diagnóstico: no se reintenta */ } });
    } catch { /* nada */ }
  }

  /**
   * Qué falló exactamente al hablar con el agente, en texto. `undefined` si no
   * ha fallado. La pantalla lo enseña tal cual: preferimos un mensaje técnico
   * visible a un "no hay lector" cómodo que no permite arreglar nada.
   */
  detalleAgente(): string | undefined {
    return this.agenteLocal.detalleFallo;
  }

  /**
   * Por qué el agente local no está disponible, en clave, según el último
   * sondeo. `undefined` si está disponible o aún no se sondeó. La pantalla
   * decide con esto qué diálogo abrir: ajustes de Chrome, programa del
   * lector o cable USB.
   */
  motivoAgente(): MotivoNoDisponible | undefined {
    return this.estado().find((e) => e.origen === 'agente-local')?.motivo;
  }

  /** Estado del permiso de Chrome para hablar con 127.0.0.1 (ver estrategias.ts). */
  permisoRedLocal(): Promise<PermisoRedLocal> {
    return permisoRedLocal();
  }

  /**
   * ¿La huella entra por el agente local? Solo en un navegador de escritorio:
   * en Electron manda el puente nativo y en el celular no hay agente, y los
   * diálogos que mandan a los ajustes de Chrome o a abrir el programa del
   * lector no tienen sentido ahí.
   */
  esNavegador(): boolean {
    return this.plataforma === 'web';
  }

  /** ¿Es un celular? Ahí la cámara se ofrece primero, no como consuelo. */
  esMovil(): boolean {
    return this.plataforma === 'android' || this.plataforma === 'ios';
  }

  /**
   * Por qué no hay lector, en palabras para la pantalla. Se sondea primero,
   * porque el mensaje depende de qué contestó el agente local.
   */
  async motivoSinLector(): Promise<string> {
    await this.disponibles();
    return this.explicarAusencia();
  }

  /**
   * Captura una huella. Sin `origen`, usa la preferida; si no hay ninguna,
   * lanza en vez de caer sola a `archivo`: adjuntar una imagen es una decisión
   * de quien contrata, no un respaldo silencioso.
   */
  async capturar(origen?: OrigenHuella): Promise<CapturaHuella> {
    this.capturando = true;
    try {
      if (origen) {
        const elegida = this.estrategias.find((e) => e.origen === origen);
        if (!elegida) throw new HuellaError('Forma de captura desconocida.', origen);
        const captura = await elegida.capturar();
        if (origen !== 'archivo') this.sonido.tocar('escaneo-ok');
        return captura;
      }

      const preferida = await this.preferida();
      if (!preferida) throw new HuellaError(this.explicarAusencia(), 'electron', false, this.motivoAgente());
      const captura = await preferida.capturar();
      this.sonido.tocar('escaneo-ok');
      return captura;
    } catch (e) {
      const err = e as HuellaError;
      // Adjuntar imagen y cancelar no son fallas del lector.
      if (!err?.cancelado && err?.origen !== 'archivo') this.sonido.tocar('escaneo-falla');
      if (!err?.cancelado && err?.origen !== 'archivo' && !this.esMovil()) {
        this.reportarFalla(causaDeMotivo(err?.motivo), err?.message);
      }
      throw e;
    } finally {
      this.capturando = false;
    }
  }

  /**
   * Captura y estima si el servidor la aceptará (10 minucias, sin color): sin red el rechazo
   * llegaría horas después, con la persona ya lejos. Es una estimación: no descarta la captura,
   * decide la pantalla. Si la imagen ni se lee, `control` es null.
   */
  async capturarConControl(origen?: OrigenHuella): Promise<{ captura: CapturaHuella; control: ControlHuella | null }> {
    const captura = await this.capturar(origen);
    const control = await controlarHuellaDataUrl(captura.dataUrl).catch(() => null);
    return { captura, control };
  }

  /**
   * Qué decirle a la persona cuando no hay lector. Un mensaje por envoltorio:
   * el paso siguiente no es el mismo en un navegador que en el celular.
   */
  private explicarAusencia(): string {
    const estados = this.estado();
    const agente = estados.find((e) => e.origen === 'agente-local');

    // El agente contesta pero no ve el lector: eso NO es "falta el agente", y
    // decirlo mal manda a instalar algo que ya está instalado.
    if (agente?.motivo === 'sin-lector') {
      return 'El agente del lector está funcionando, pero no ve ningún lector conectado. '
        + 'Revisa el cable USB y vuelve a intentar.';
    }
    if (agente?.motivo === 'sin-permiso') return EstrategiaAgenteLocal.TEXTO_BLOQUEADO;
    switch (this.plataforma) {
      case 'electron':
        return 'No se encontró el lector. Revisa que esté conectado y que el equipo '
          + 'tenga instalado el software del lector.';
      case 'android':
      case 'ios':
        return 'En el celular no hay lector: adjunta la imagen de la huella.';
      default:
        // El permiso está bien y nadie contesta: no es "instálalo", es "ábrelo".
        if (agente?.motivo === 'sin-agente' && this.agenteLocal.permiso === 'granted') {
          return 'El agente del lector no responde en este equipo. Ábrelo o reinícialo, '
            + 'revisa el cable USB y vuelve a intentar.';
        }
        return 'Desde el navegador hace falta el agente del lector instalado en este equipo. '
          + 'Si no lo tienes, puedes adjuntar la imagen de la huella.';
    }
  }
}
