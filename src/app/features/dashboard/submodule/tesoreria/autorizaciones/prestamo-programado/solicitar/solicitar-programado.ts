import {
  ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, firstValueFrom } from 'rxjs';

import { BuscadorPersona } from '../../../../treasury/components/buscador-persona/buscador-persona';
import { ResultadoBusqueda } from '../../../../treasury/service/tesoreria-api.service';
import { HistorialRecienteAutz } from '../../componentes/historial-reciente/historial-reciente';
import { PanelPersonaAutz } from '../../componentes/panel-persona/panel-persona';
import {
  AutorizacionesApi, PrestamoProgramado, ProgramadoCreado, QuincenaProgramados, SolicitudProgramado, esIdValido,
} from '../../servicios/autorizaciones-api';
import { PanelEnVivo } from '../../servicios/panel-en-vivo';
import {
  ErrorApi, RespuestaInesperada, TITULO_OPERACION_OCUPADA, esResultadoIncierto, leerErrorApi, leerErrorDeEscritura,
} from '../../utiles/errores';
import { claseEstado, etiquetaEstado } from '../../utiles/etiquetas';
import {
  aNumero, conMiles, errorDeMonto, fechaCorta, fechaHora, leerCuotas, montoAlEntrar, montoAlSalir, pesos, tieneCentavos,
} from '../../utiles/formato';
import { ClaveDeEnvio } from '../../utiles/idempotencia';

/** Títulos de los rechazos conocidos; el detalle lo escribe el servidor. */
const TITULOS: Record<string, string> = {
  MONTO_SUPERA_MAXIMO: 'El monto supera el máximo permitido',
  CUOTAS_INVALIDAS: 'El número de cuotas no es válido',
  QUINCENA_INVALIDA: 'La quincena de pago no es válida',
  PERSONA_INACTIVA_O_BLOQUEADA: 'Esta persona no puede solicitar el préstamo',
  PERSONA_NO_EXISTE: 'Esta persona no está en tesorería',
  MONTO_INVALIDO: 'El monto no es válido',
  OPERACION_OCUPADA: TITULO_OPERACION_OCUPADA,
};

/** Nombre bajo el que se guarda en la sesión del navegador la solicitud que quedó en duda. */
export const ALMACEN_SOLICITUD_EN_DUDA = 'tuapo.autz.intento.programado';

export const MENSAJE_CUOTAS_ENTERAS = 'Escribe las cuotas como un número entero (1, 2, 3…).';

/**
 * `undefined` = el servidor no mandó ese dato. Cualquier otra cosa tiene que ser ESE número: un
 * `null`, un `''` o un `false` no valen 0 (`Number(null)` sí lo valdría).
 */
function cuadraNumero(valor: unknown, esperado: number): boolean {
  if (valor === undefined) return true;
  const esNumero = (typeof valor === 'number' && Number.isFinite(valor))
    || (typeof valor === 'string' && valor.trim() !== '' && Number.isFinite(Number(valor)));
  return esNumero && Number(valor) === esperado;
}

/**
 * Una respuesta de `POST /v2/programados` solo vale como «registrada» si trae `ok`, un id real y el
 * código, y si lo que dice coincide con lo ENVIADO (cédula, monto y cuotas, cuando los manda). Un
 * 2xx vacío, con otro cuerpo o con otros datos no dice si ESTA solicitud quedó: es un resultado incierto.
 */
export function esProgramadoCreado(r: unknown, enviado?: SolicitudProgramado): r is ProgramadoCreado {
  const c = r as Partial<ProgramadoCreado> | null;
  if (!c || typeof c !== 'object' || c.ok !== true || !esIdValido(c.id)
      || typeof c.codigo !== 'string' || !c.codigo.trim()) {
    return false;
  }
  if (!enviado) return true;
  if (c.numero_documento !== undefined
      && String(c.numero_documento ?? '').trim() !== String(enviado.numero_documento).trim()) {
    return false;
  }
  return cuadraNumero(c.monto, enviado.monto) && cuadraNumero(c.cuotas, enviado.cuotas);
}

/** Persona a la que se le envió la solicitud (se captura ANTES del POST). */
export interface EnviadaPara {
  documento: string;
  nombre: string | null;
}

/** Lo que se guarda en la sesión del navegador mientras la solicitud está en duda. */
export interface SolicitudEnDudaGuardada {
  solicitud: SolicitudProgramado;
  nombre: string | null;
}

/**
 * Pestaña «Solicitar» del préstamo programado.
 *
 * A diferencia del bono de mercado, aquí nada se autoriza en el mostrador: la solicitud queda
 * EN ESTUDIO y la decide quien administra tesorería. Por eso las reglas que la persona no cumpla
 * NO apagan el botón: el servidor las guarda como dictamen para quien estudia. Lo único que sí
 * impide radicar lo decide el servidor (monto por encima del máximo, cuotas no válidas, persona
 * inactiva o bloqueada) y se muestra con su mensaje.
 *
 * El monto máximo, el múltiplo y las cuotas (por defecto y máximas) vienen en `condiciones` del
 * panel de la persona. Ningún número está escrito aquí.
 *
 * `POST /v2/programados` NO tiene clave de idempotencia: si el envío termina sin una respuesta
 * clara (sin red, 5xx sin código, 2xx con cuerpo raro o con otros datos) no se sabe si la
 * solicitud quedó, y repetirla podría dejar dos. En ese caso la pestaña se bloquea, consulta sola
 * las solicitudes EN ESTUDIO de esa persona y las muestra; solo después ofrece «No aparece: volver
 * a intentar» (reenvía lo MISMO) o «Ya aparece / No reenviar». Hasta que la cajera elija una de
 * las dos (y, si reintenta, hasta que ese envío tenga respuesta clara) la duda no se suelta: ni
 * la pestaña ni la pantalla se abandonan, y lo enviado queda guardado en la sesión del navegador
 * para que un F5 la retome tal cual.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-programado-solicitar',
  standalone: true,
  imports: [MatIconModule, BuscadorPersona, PanelPersonaAutz, HistorialRecienteAutz],
  providers: [PanelEnVivo],
  templateUrl: './solicitar-programado.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../estilos/autorizaciones.css',
    '../prestamo-programado.css',
  ],
})
export class SolicitarProgramado {

  private readonly api = inject(AutorizacionesApi);
  readonly vivo = inject(PanelEnVivo);

  private readonly buscador = viewChild(BuscadorPersona);
  private readonly campoValor = viewChild<ElementRef<HTMLInputElement>>('campoValor');
  private readonly botonOtra = viewChild<ElementRef<HTMLButtonElement>>('botonOtra');

  readonly pesos = pesos;
  readonly fechaCorta = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly etiquetaEstado = etiquetaEstado;
  readonly claseEstado = claseEstado;

  readonly documento = signal<string | null>(null);
  /** Lo que hay escrito en el campo del monto, tal cual (ver la regla de montos en `utiles/formato.ts`). */
  readonly valorTexto = signal('');
  readonly cuotas = signal<number | null>(null);
  /** Lo escrito en el campo libre de cuotas (solo cuando el servidor no da un máximo). */
  readonly cuotasTexto = signal('');
  readonly observacion = signal('');
  /** Quincena elegida (`YYYY-MM-DD`); vacío = la próxima, que la pone el servidor. */
  readonly quincena = signal('');
  readonly intentado = signal(false);
  readonly enviando = signal(false);
  readonly rechazo = signal<ErrorApi | null>(null);
  readonly creada = signal<ProgramadoCreado | null>(null);
  /** A quién se le envió la última solicitud: el resultado (o la duda) queda atado a esa persona. */
  readonly enviadaPara = signal<EnviadaPara | null>(null);

  // ── Resultado incierto ────────────────────────────────────────────────────────────────────────

  /** El último envío terminó SIN respuesta clara: no se sabe si la solicitud quedó registrada. */
  readonly incierto = signal<ErrorApi | null>(null);
  /**
   * La solicitud que quedó en duda, tal como se envió. El reintento manda ESTO (nunca lo que diga
   * el formulario) y se guarda también en la sesión del navegador hasta resolverse.
   */
  readonly solicitudEnDuda = signal<SolicitudProgramado | null>(null);
  /** Se están consultando las solicitudes en estudio de la persona tras el envío incierto. */
  readonly comprobando = signal(false);
  /** Las solicitudes EN ESTUDIO que la persona ya tiene (`null` = todavía no se han mostrado). */
  readonly enEstudio = signal<PrestamoProgramado[] | null>(null);
  /** La consulta de comprobación falló: hay que repetirla antes de decidir. */
  readonly errorComprobacion = signal<string | null>(null);
  private consultaEnEstudio: Subscription | null = null;
  /**
   * Almacén en `sessionStorage` de la solicitud en duda (sobrevive a un F5). Su clave NO viaja al
   * servidor: `POST /v2/programados` no tiene idempotencia; aquí solo sirve para guardar y retomar.
   */
  private readonly almacen = new ClaveDeEnvio(ALMACEN_SOLICITUD_EN_DUDA);

  /** Quincenas que ofrece el servidor. Si no cargan, solo queda «la próxima». */
  readonly quincenas = signal<QuincenaProgramados[]>([]);

  /** Cerrojo síncrono contra el doble clic y el Enter repetido. */
  private ocupado = false;
  private enfocarValorPendiente = false;
  private enfocarOtraPendiente = false;
  /** Las cuotas por defecto ya se pusieron para esta persona: un recálculo no las vuelve a poner. */
  private cuotasIniciales = false;

  readonly panel = this.vivo.panel;
  readonly condiciones = computed(() => this.panel()?.condiciones ?? null);
  readonly cupo = computed(() => this.panel()?.cupo ?? null);
  readonly valor = computed(() => aNumero(this.valorTexto()));
  /** Se escribieron centavos: no se envían (pesos enteros) y la pantalla lo dice. */
  readonly conCentavos = computed(() => tieneCentavos(this.valorTexto()));

  /** Con un envío en vuelo o en duda no se toca nada: ni datos, ni persona, ni Cancelar. */
  readonly bloqueada = computed(() => this.enviando() || !!this.incierto());

  /** «No aparece: volver a intentar» y «Ya aparece / No reenviar» solo después de MOSTRAR las solicitudes en estudio. */
  readonly puedeReintentarTrasIncierto = computed(() =>
    !!this.incierto() && !!this.solicitudEnDuda() && !this.enviando() && !this.comprobando() && this.enEstudio() !== null);

  /** Tope por solicitud que da el servidor (`null` = no hay tope propio). */
  readonly montoMaximo = computed(() => {
    const m = Number(this.condiciones()?.monto_maximo ?? 0);
    return Number.isFinite(m) && m > 0 ? m : null;
  });

  /** Múltiplo que exige el servidor (0 = libre). */
  readonly multiplo = computed(() => {
    const m = Number(this.condiciones()?.multiplo ?? 0);
    return Number.isFinite(m) && m > 0 ? m : 0;
  });

  readonly cuotasMaximas = computed(() => {
    const m = Number(this.condiciones()?.cuotas_maximas ?? 0);
    return Number.isFinite(m) && m >= 1 ? Math.floor(m) : null;
  });

  readonly opcionesCuotas = computed(() => {
    const max = this.cuotasMaximas();
    return max ? Array.from({ length: max }, (_, i) => i + 1) : [];
  });

  /** El campo de cuotas es libre (el servidor no dio un máximo): se escribe a mano. */
  readonly cuotasLibres = computed(() => this.opcionesCuotas().length === 0);

  /** Valor de cada cuota, solo como ayuda visual (la cuenta firme es del servidor). */
  readonly valorCuota = computed(() => {
    const v = this.valor();
    const c = this.cuotas();
    return v !== null && v > 0 && c !== null && c >= 1 ? Math.round(v / c) : null;
  });

  // ── Avisos tempranos (lo que de verdad impide radicar lo dice el servidor) ───────────────────

  readonly errorValor = computed<string | null>(() => {
    // Lo que no se entiende como monto (signo, letras, formato) se dice tal cual: no se adivina.
    const malo = errorDeMonto(this.valorTexto());
    if (malo) return malo;
    const v = this.valor();
    if (v === null) return this.intentado() ? 'Escribe el monto que solicita.' : null;
    if (v <= 0) return 'El monto debe ser mayor que cero.';
    const max = this.montoMaximo();
    if (max !== null && v > max) return `El máximo para un préstamo programado es ${pesos(max)}.`;
    const m = this.multiplo();
    if (m > 0 && v % m !== 0) return `Solo se aceptan múltiplos de ${pesos(m)}.`;
    return null;
  });

  readonly errorCuotas = computed<string | null>(() => {
    const c = this.cuotas();
    const max = this.cuotasMaximas();
    // Campo libre: solo un entero escrito con cifras (lo que se ve es lo que se envía).
    if (c === null && this.cuotasLibres()) return MENSAJE_CUOTAS_ENTERAS;
    if (c === null || !Number.isInteger(c) || c < 1) return 'Elige el número de cuotas.';
    if (max !== null && c > max) return `Máximo ${max} cuotas.`;
    return null;
  });

  /** El error de cuotas se ve ya si hay algo mal escrito en el campo libre (no hace falta pulsar el botón). */
  readonly verErrorCuotas = computed(() =>
    !!this.errorCuotas() && (this.intentado() || (this.cuotasLibres() && this.cuotasTexto().trim() !== '')));

  readonly puedeSolicitar = computed(() =>
    !this.enviando() && !this.incierto() && !this.creada() && !!this.panel()?.existe
    && this.valor() !== null && !this.errorValor() && !this.errorCuotas());

  /** El panel dice que hoy no cumpliría: no bloquea, pero se avisa que irá como dictamen. */
  readonly dictamenPrevioNegativo = computed(() => {
    const c = this.cupo();
    return !!c && !c.aprobado;
  });

  readonly tituloRechazo = computed(() => {
    const r = this.rechazo();
    if (!r) return '';
    if (r.sinConexion) return 'Sin conexión';
    return (r.codigo && TITULOS[r.codigo]) || 'No se registró la solicitud';
  });

  /** Por qué el botón está apagado (o qué está pasando), dicho junto al botón. */
  readonly notaDelBoton = computed(() => {
    if (this.enviando()) return 'Registrando la solicitud…';
    if (this.incierto()) return 'Revisa las solicitudes en estudio de la persona antes de volver a intentar.';
    return '';
  });

  /** Reglas del dictamen que la persona no cumple (primero las que bloquearían al aprobar). */
  readonly reglasDelDictamen = computed(() => {
    const reglas = (this.creada()?.evaluacion?.reglas ?? []).filter(r => r.bloquea || r.estado === 'NO_CUMPLE');
    return [...reglas].sort((a, b) => Number(b.bloquea) - Number(a.bloquea));
  });

  constructor() {
    this.cargarQuincenas();
    // Un F5 (o cerrar y volver a abrir la pestaña) con una solicitud en duda no la pierde: se retoma bloqueada.
    this.retomarSolicitudGuardada();

    // Cuotas por defecto: las que diga el servidor, la PRIMERA vez que llega el panel de la persona.
    // Si después la cajera borra o corrige las cuotas, un recálculo no se las vuelve a poner.
    effect(() => {
      const condiciones = this.condiciones();
      if (!condiciones) return;
      untracked(() => {
        if (this.cuotasIniciales) return;
        this.cuotasIniciales = true;
        if (this.cuotas() !== null) return;
        const porDefecto = Math.max(1, Math.floor(Number(condiciones.cuotas_por_defecto ?? 1) || 1));
        const max = this.cuotasMaximas();
        const elegidas = max ? Math.min(porDefecto, max) : porDefecto;
        this.cuotas.set(elegidas);
        this.cuotasTexto.set(String(elegidas));
      });
    });

    effect(() => {
      const campo = this.campoValor();
      if (campo && this.enfocarValorPendiente) {
        this.enfocarValorPendiente = false;
        campo.nativeElement.focus();
      }
    });

    effect(() => {
      const boton = this.botonOtra();
      if (boton && this.enfocarOtraPendiente) {
        this.enfocarOtraPendiente = false;
        boton.nativeElement.focus();
      }
    });
  }

  private cargarQuincenas(): void {
    this.api.quincenasProgramados().subscribe({
      next: q => this.quincenas.set(Array.isArray(q) ? q : []),
      // Sin la lista la solicitud se puede radicar igual: el servidor pone la próxima quincena.
      error: () => this.quincenas.set([]),
    });
  }

  /**
   * Hay un envío sin terminar, o uno en duda que la cajera todavía no ha resuelto («No aparece:
   * volver a intentar» con respuesta clara, o «Ya aparece / No reenviar»). Ver la lista de
   * solicitudes en estudio NO basta: ni la pestaña ni la pantalla se abandonan (guarda de la ruta).
   */
  enVuelo(): boolean {
    return this.bloqueada();
  }

  // ── Persona ───────────────────────────────────────────────────────────────────────────────────

  alElegirPersona(p: ResultadoBusqueda): void {
    // Con una solicitud en vuelo (o sin saber si quedó) no se cambia de persona.
    if (this.bloqueada()) return;
    this.limpiarFormulario();
    this.documento.set(p.numero_documento);
    this.enfocarValorPendiente = true;
    this.vivo.abrir(p.numero_documento, 'PROGRAMADO');
  }

  reintentarPanel(): void {
    this.vivo.recargar();
  }

  /** Deja la pestaña lista para otra solicitud, con el cursor en el buscador. */
  otra(): void {
    if (this.bloqueada()) return;
    this.limpiarFormulario();
    this.documento.set(null);
    this.vivo.cerrar();
    this.buscador()?.limpiar();
  }

  /** Solo se llama sin envío en vuelo ni duda abierta (lo impiden `alElegirPersona` y `otra`). */
  private limpiarFormulario(): void {
    this.valorTexto.set('');
    this.cuotas.set(null);
    this.cuotasTexto.set('');
    this.cuotasIniciales = false;
    this.observacion.set('');
    this.quincena.set('');
    this.intentado.set(false);
    this.rechazo.set(null);
    this.creada.set(null);
    this.enviadaPara.set(null);
    this.terminarDuda();
  }

  /** Quita de la pantalla la duda y su consulta (lo guardado en la sesión del navegador se queda). */
  private soltarIncierto(): void {
    this.consultaEnEstudio?.unsubscribe();
    this.consultaEnEstudio = null;
    this.incierto.set(null);
    this.comprobando.set(false);
    this.enEstudio.set(null);
    this.errorComprobacion.set(null);
  }

  /** La duda se resolvió (respuesta clara, o la cajera decidió no reenviar): se olvida también lo guardado. */
  private terminarDuda(): void {
    this.soltarIncierto();
    this.solicitudEnDuda.set(null);
    this.almacen.olvidar();
  }

  // ── Formulario ────────────────────────────────────────────────────────────────────────────────

  /**
   * Mientras se teclea el campo NO se reescribe (regla de montos en `utiles/formato.ts`): así la
   * coma o el punto decimal no se pierden a mitad de camino y «200000,00» no entra como 20.000.000.
   */
  alEscribirValor(campo: HTMLInputElement): void {
    this.valorTexto.set(campo.value);
    this.rechazo.set(null);
    this.vivo.recalcular(this.valor(), this.cuotas());
  }

  /** Al entrar al campo quedan solo los dígitos: borrar uno no cambia el sentido de un punto. */
  alEntrarAlValor(campo: HTMLInputElement): void {
    // Se lee la SEÑAL, no el campo: un atajo acaba de poner el valor y el campo puede no estar repintado.
    const crudo = montoAlEntrar(this.valorTexto());
    campo.value = crudo;
    this.valorTexto.set(crudo);
  }

  /** Al salir queda el valor entero con puntos de miles: exactamente lo que se va a enviar. */
  alSalirDelValor(campo: HTMLInputElement): void {
    const formateado = montoAlSalir(this.valorTexto());
    campo.value = formateado;
    this.valorTexto.set(formateado);
  }

  /** Atajo de monto («Usar el máximo»): pone ESE valor y deja el cursor en el campo. */
  ponerValor(valor: number): void {
    if (this.bloqueada()) return;
    const texto = conMiles(valor);
    this.valorTexto.set(texto);
    // El campo se escribe YA: el foco de abajo dispara `alEntrarAlValor` en el acto, antes de repintar.
    const campo = this.campoValor()?.nativeElement;
    if (campo) campo.value = texto;
    this.rechazo.set(null);
    this.vivo.recalcular(valor, this.cuotas());
    campo?.focus();
  }

  elegirCuotas(cuotas: number): void {
    if (this.bloqueada() || !Number.isInteger(cuotas) || cuotas < 1) return;
    this.cuotas.set(cuotas);
    this.cuotasTexto.set(String(cuotas));
    this.rechazo.set(null);
    this.vivo.recalcular(this.valor(), this.cuotas());
  }

  /** Campo libre de cuotas: solo un entero escrito con cifras (`2.5`, `1e1` o vacío no valen nada). */
  escribirCuotas(texto: string): void {
    if (this.bloqueada()) return;
    this.cuotasTexto.set(texto);
    this.cuotas.set(leerCuotas(texto));
    this.rechazo.set(null);
    this.vivo.recalcular(this.valor(), this.cuotas());
  }

  // ── Radicar ───────────────────────────────────────────────────────────────────────────────────

  async solicitar(evento?: Event): Promise<void> {
    evento?.preventDefault();
    if (this.ocupado) return;
    this.intentado.set(true);
    if (!this.puedeSolicitar()) {
      if (!this.incierto() && (this.valor() === null || this.errorValor())) this.campoValor()?.nativeElement.focus();
      return;
    }

    const documento = this.documento();
    const monto = this.valor();
    const cuotas = this.cuotas();
    if (!documento || monto === null || cuotas === null) return;

    const solicitud: SolicitudProgramado = {
      numero_documento: documento,
      monto,
      cuotas,
      observacion: this.observacion().trim() || null,
    };
    // «La próxima quincena» es no mandar el campo: la calcula el servidor.
    if (this.quincena()) solicitud.quincena_pago = this.quincena();
    // El resultado (o la duda) queda atado a quien se le envió, no a lo que haya en pantalla después.
    await this.enviar(solicitud, { documento, nombre: this.panel()?.persona?.nombre ?? null });
  }

  private async enviar(solicitud: SolicitudProgramado, para: EnviadaPara): Promise<void> {
    if (this.ocupado) return;
    this.ocupado = true;
    this.enviando.set(true);
    this.rechazo.set(null);
    this.enviadaPara.set(para);
    try {
      const creada = await firstValueFrom(this.api.solicitarProgramado(solicitud));
      // Un 2xx solo es «registrada» si el cuerpo lo dice Y cuadra con lo enviado: si no, es un resultado incierto.
      if (!esProgramadoCreado(creada, solicitud)) throw new RespuestaInesperada();
      this.terminarDuda();
      this.enfocarOtraPendiente = true;
      // Lo que se muestra es lo ENVIADO (el servidor lo confirmó o no lo repitió).
      this.creada.set({ ...creada, monto: solicitud.monto, cuotas: solicitud.cuotas });
      // El panel se vuelve a pedir sin monto: el historial ya debe mostrar lo que haya cambiado.
      this.vivo.recargar(null, null);
      this.cargarQuincenas();
    } catch (e) {
      const error = leerErrorDeEscritura(e, 'No se pudo registrar la solicitud. Inténtalo de nuevo.');
      if (esResultadoIncierto(error)) {
        // Sin respuesta clara no es un rechazo: no se sabe si quedó, y el servidor no reconoce un
        // envío repetido. Antes de dejar reintentar se miran las solicitudes en estudio de la persona.
        this.ponerEnDuda(solicitud, para, error);
      } else {
        // Un rechazo con respuesta: la duda (si la había) quedó resuelta.
        this.terminarDuda();
        this.rechazo.set(error);
        this.vivo.recargar();
      }
    } finally {
      this.ocupado = false;
      this.enviando.set(false);
    }
  }

  /** El envío quedó sin respuesta clara: se guarda tal cual (también en la sesión del navegador) y se comprueba. */
  private ponerEnDuda(solicitud: SolicitudProgramado, para: EnviadaPara, error: ErrorApi): void {
    this.solicitudEnDuda.set(solicitud);
    this.incierto.set(error);
    this.almacen.para(solicitud);
    this.almacen.guardarIntento<SolicitudEnDudaGuardada>({ solicitud, nombre: para.nombre });
    this.comprobarTrasIncierto();
  }

  /** Tras recargar la página con una solicitud en duda: se retoma bloqueada y se consultan sus solicitudes en estudio. */
  private retomarSolicitudGuardada(): void {
    const guardado = this.almacen.retomarIntento<SolicitudEnDudaGuardada>();
    const solicitud = guardado?.enviado?.solicitud;
    const documento = typeof solicitud?.numero_documento === 'string' ? solicitud.numero_documento.trim() : '';
    if (!guardado || !solicitud || !documento
        || !(Number.isSafeInteger(solicitud.monto) && solicitud.monto > 0)
        || !(Number.isInteger(solicitud.cuotas) && solicitud.cuotas >= 1)) {
      // Nada guardado (o algo ilegible): no hay duda que retomar.
      this.almacen.olvidar();
      return;
    }
    const para: EnviadaPara = { documento, nombre: guardado.enviado.nombre ?? null };
    this.documento.set(documento);
    this.valorTexto.set(conMiles(solicitud.monto));
    this.cuotas.set(solicitud.cuotas);
    this.cuotasTexto.set(String(solicitud.cuotas));
    this.observacion.set(solicitud.observacion ?? '');
    this.quincena.set(solicitud.quincena_pago ?? '');
    this.enviadaPara.set(para);
    this.solicitudEnDuda.set(solicitud);
    this.incierto.set({
      estado: 0, codigo: null, datos: {}, sinConexion: false, sinPermiso: false,
      mensaje: `La página se recargó con una solicitud sin confirmar: ${pesos(solicitud.monto)} en ${solicitud.cuotas} `
        + `${solicitud.cuotas === 1 ? 'cuota' : 'cuotas'} para ${para.nombre || documento}`
        + `${guardado.en ? ` (enviada el ${fechaHora(guardado.en)})` : ''}. No sabemos si quedó registrada.`,
    });
    this.vivo.abrir(documento, 'PROGRAMADO');
    this.comprobarTrasIncierto();
  }

  /** Consulta las solicitudes EN ESTUDIO de la persona a la que se le envió (sola, y a pedido). */
  comprobarTrasIncierto(): void {
    const enviada = this.enviadaPara();
    if (!this.incierto() || !enviada) return;
    this.consultaEnEstudio?.unsubscribe();
    this.comprobando.set(true);
    this.enEstudio.set(null);
    this.errorComprobacion.set(null);
    this.consultaEnEstudio = this.api.programados({ q: enviada.documento, estado: 'EN_ESTUDIO' }).subscribe({
      next: r => {
        const items = Array.isArray(r?.items) ? r.items : [];
        // `q` también busca por nombre y código: solo cuentan las de esta persona.
        this.enEstudio.set(items.filter(f => String(f.numero_documento ?? '').trim() === enviada.documento));
        this.comprobando.set(false);
      },
      error: e => {
        this.comprobando.set(false);
        this.errorComprobacion.set(
          leerErrorApi(e, 'No se pudieron consultar las solicitudes en estudio de esta persona.').mensaje);
      },
    });
  }

  /**
   * Ya se vio que la solicitud NO aparece en estudio: se envía de nuevo EXACTAMENTE lo mismo. La
   * duda se quita de la pantalla pero lo guardado sigue hasta que este envío tenga respuesta clara
   * (si tampoco la tiene, o hay un F5 a mitad, la duda sigue).
   */
  async reintentarTrasIncierto(): Promise<void> {
    const solicitud = this.solicitudEnDuda();
    const para = this.enviadaPara();
    if (!this.puedeReintentarTrasIncierto() || !solicitud || !para) return;
    this.soltarIncierto();
    await this.enviar(solicitud, para);
  }

  /** Ya se vio la lista (la solicitud aparece, o no se quiere reenviar): se cierra la duda y se pasa a otra persona. */
  dejarTrasIncierto(): void {
    if (!this.puedeReintentarTrasIncierto()) return;
    this.terminarDuda();
    this.otra();
  }
}
