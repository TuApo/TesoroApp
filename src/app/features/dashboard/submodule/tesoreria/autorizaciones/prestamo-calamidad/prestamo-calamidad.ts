import {
  ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';

import { PanelPersona, cupoDescontandoEjecutado } from '../servicios/autorizaciones-api';
import { confirmarSobregiroPorComprasSinReflejar } from '../utiles/confirmaciones';
import { avisarAntesDeSalir } from '../utiles/guardas';
import { ClaveDeEnvio } from '../utiles/idempotencia';
import { RUTA_AUTORIZACIONES } from '../utiles/rutas';
import { AprobacionGiros } from '../giros/giros';
import { RUTA_VALIDAR } from '../validar-comprobante/enlace-comprobante';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { SedeScopeService } from '@/app/shared/services/sede-scope/sede-scope.service';
import { BuscadorPersona } from '../../../treasury/components/buscador-persona/buscador-persona';
import { ResultadoBusqueda } from '../../../treasury/service/tesoreria-api.service';
import { CampoFecha } from '../../compartido/campo-fecha/campo-fecha';
import { HistorialRecienteAutz } from '../componentes/historial-reciente/historial-reciente';
import { PanelPersonaAutz } from '../componentes/panel-persona/panel-persona';
import { ResultadoAutorizacion } from '../componentes/resultado-autorizacion/resultado-autorizacion';
import {
  AutorizacionCreada, AutorizacionesApi, FormaPago, PaginaCalamidad, PrestamoCalamidad as Calamidad, ReglaIncumplida,
  SolicitudAutorizacion, esAutorizacionCreada,
} from '../servicios/autorizaciones-api';
import { ImpresionLibranza } from '../servicios/impresion-libranza';
import { PanelEnVivo } from '../servicios/panel-en-vivo';
import {
  ErrorApi, RespuestaInesperada, TITULO_OPERACION_OCUPADA, esResultadoIncierto, leerErrorApi, leerErrorApiDeDescarga,
  leerErrorDeEscritura,
} from '../utiles/errores';
import { etiquetaEstado, etiquetaFormaPago, tonoEstado } from '../utiles/etiquetas';
import {
  aNumero, conMiles, descargarBlob, errorDeMonto, fechaCorta, fechaHora, hoyBogota, inicioDeMes, leerCuotas,
  montoAlEntrar, montoAlSalir, pesos, tieneCentavos,
} from '../utiles/formato';

type Pestana = 'autorizar' | 'consulta' | 'informe' | 'giros';

/** El envío que quedó sin respuesta clara (o cuya clave el servidor ya tenía): se reintenta TAL CUAL. */
interface IntentoPendiente {
  solicitud: SolicitudAutorizacion;
  /** `true`: el servidor respondió 409 `CLAVE_IDEMPOTENCIA_REUTILIZADA` (ya hay una operación con esa clave). */
  porClave: boolean;
}

/** Estados de una autorización dichos de un préstamo (masculino), para los mensajes. */
const ESTADO_DEL_PRESTAMO: Record<string, string> = {
  ANULADA: 'ANULADO',
  VENCIDA: 'VENCIDO',
  EJECUTADA: 'EJECUTADO',
};

/** Qué decir cuando el servidor reconoce el mismo envío pero ese préstamo ya no está pendiente. */
function textoDeRepetida(codigo: string, estado: string): string {
  if (estado === 'EJECUTADA') {
    return `Ese mismo envío ya se había registrado como ${codigo} y ese préstamo ya se giró (está EJECUTADO): `
      + 'la persona ya recibió ese dinero. No se creó otro préstamo.';
  }
  return `Ese mismo envío ya se había registrado como ${codigo} y ese préstamo está ${ESTADO_DEL_PRESTAMO[estado] ?? estado}. `
    + 'Si hay que prestarle otra vez, pulsa Autorizar de nuevo: se hará un préstamo nuevo.';
}

/** Clave de `sessionStorage` donde queda el préstamo enviado sin respuesta clara (sobrevive a un F5). */
export const ALMACEN_INTENTO_CALAMIDAD = 'tuapo.autz.intento.calamidad';

/** Pestañas que van en la URL detrás de la pantalla (`…/prestamo-calamidad/<pestaña>`). */
const PESTANAS_EN_URL: readonly Pestana[] = ['consulta', 'informe', 'giros'];
const RUTA_CALAMIDAD = `${RUTA_AUTORIZACIONES}/prestamo-calamidad`;

/** Si el servidor no dice las formas de pago, las dos del requisito (efectivo/caja menor y transferencia). */
const FORMAS_POR_DEFECTO: string[] = ['EFECTIVO', 'TRANSFERENCIA'];

/** Rótulos de los totales del informe. El contrato solo dice «+ totales»: se pinta lo que venga. */
const ROTULOS_TOTALES: Record<string, string> = {
  cantidad: 'Préstamos',
  total: 'Préstamos',
  monto: 'Valor autorizado',
  monto_autorizado: 'Valor autorizado',
  monto_girado: 'Valor girado',
  monto_pendiente: 'Valor pendiente de giro',
  monto_pendiente_giro: 'Valor pendiente de giro',
  girados: 'Girados',
  pendientes: 'Pendientes de giro',
  pendientes_giro: 'Pendientes de giro',
  anulados: 'Anulados',
  personas: 'Personas',
  // Forma real de B2: agrupados por estado del giro, cada uno con cantidad y monto.
  'pendientes_de_giro.cantidad': 'Pendientes de giro',
  'pendientes_de_giro.monto': 'Valor pendiente de giro',
  'girados.cantidad': 'Girados',
  'girados.monto': 'Valor girado',
};

/** Claves de totales que son conteos (todo lo demás se pinta como dinero). */
const ES_CONTEO = /cantidad|numero|personas|registros|^total$|^girados$|^pendientes(_giro)?$|^anulados$|^ejecutados$/;

/**
 * Préstamo en efectivo / calamidad (pantalla nueva), en tres pestañas:
 *
 *  - **Autorizar**: buscar a la persona → ver su tope y su cupo de préstamo AHORA → valor, cuotas
 *    y forma de pago (efectivo de caja menor o transferencia, con los datos de la cuenta) →
 *    autorizar → libranza. El préstamo nace pendiente de giro: contabilidad lo marca en
 *    «Aprobación de giros».
 *  - **Consulta**: los préstamos de una persona por su documento, con reimpresión de la libranza.
 *  - **Informe**: por rango de fechas, con totales y descarga a Excel.
 *
 * Como en el bono de mercado, aquí no hay topes ni reglas: el cupo, el monto máximo por préstamo,
 * las cuotas y las formas de pago los da el servidor (`condiciones` del panel con
 * `tipo_operacion=CALAMIDAD`), y el veredicto firme es el de `POST /v2/autorizaciones`.
 *
 * La pantalla vieja (`/dashboard/money-loan/emergency-loan`) sigue viva y no se toca.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-prestamo-calamidad',
  standalone: true,
  imports: [
    MatIconModule, RouterLink, BuscadorPersona, AprobacionGiros, CampoFecha,
    PanelPersonaAutz, HistorialRecienteAutz, ResultadoAutorizacion, ...TABLA_ESTANDAR,
  ],
  providers: [PanelEnVivo],
  templateUrl: './prestamo-calamidad.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../estilos/autorizaciones.css',
    './prestamo-calamidad.css',
  ],
})
export class PrestamoCalamidad {

  private readonly api = inject(AutorizacionesApi);
  private readonly impresion = inject(ImpresionLibranza);
  private readonly sedeScope = inject(SedeScopeService);
  private readonly router = inject(Router);
  readonly vivo = inject(PanelEnVivo);

  private readonly buscador = viewChild(BuscadorPersona);
  /** La pestaña de giros, cuando está montada: su envío en vuelo también bloquea la pantalla. */
  private readonly giros = viewChild(AprobacionGiros);
  private readonly campoValor = viewChild<ElementRef<HTMLInputElement>>('campoValor');
  private readonly campoBanco = viewChild<ElementRef<HTMLInputElement>>('campoBanco');
  private readonly campoCuenta = viewChild<ElementRef<HTMLInputElement>>('campoCuenta');
  private readonly campoCelular = viewChild<ElementRef<HTMLInputElement>>('campoCelular');
  private readonly campoObservacion = viewChild<ElementRef<HTMLInputElement>>('campoObservacion');
  private readonly campoConsulta = viewChild<ElementRef<HTMLInputElement>>('campoConsulta');

  readonly pesos = pesos;
  readonly fechaCorta = fechaCorta;
  readonly etiquetaFormaPago = etiquetaFormaPago;

  readonly pestana = signal<Pestana>('autorizar');
  /** «Validar comprobante» (D4): pantalla de solo lectura para comparar una libranza con el sistema. */
  readonly rutaValidar = RUTA_VALIDAR;

  // ══ Autorizar ═════════════════════════════════════════════════════════════════════════════════

  readonly documento = signal<string | null>(null);
  readonly valorTexto = signal('');
  readonly cuotas = signal<number | null>(null);
  /** Lo escrito en el campo libre de cuotas (solo cuando el servidor no da un máximo). */
  readonly cuotasTexto = signal('');
  readonly formaPago = signal<string | null>(null);
  readonly banco = signal('');
  readonly numeroCuenta = signal('');
  readonly celular = signal('');
  readonly observacion = signal('');
  /** Ya se pulsó «Autorizar»: a partir de ahí se señalan los campos que faltan. */
  readonly intentado = signal(false);
  readonly autorizando = signal(false);
  readonly rechazo = signal<ErrorApi | null>(null);
  readonly creada = signal<AutorizacionCreada | null>(null);
  readonly sedeUsada = signal<string | null>(null);

  /** Cerrojo síncrono contra el doble clic y el Enter repetido. */
  private ocupado = false;
  /** Guarda en la sesión del navegador el préstamo que quede sin respuesta clara: sobrevive a un F5. */
  private readonly claveDeEnvio = new ClaveDeEnvio(ALMACEN_INTENTO_CALAMIDAD);
  /** Panel de la persona tal como estaba al ENVIAR: el préstamo queda atado a quien se le hizo. */
  readonly panelDeLaCreada = signal<PanelPersona | null>(null);
  private enfocarValorPendiente = false;

  readonly panel = this.vivo.panel;
  readonly condiciones = computed(() => this.panel()?.condiciones ?? null);
  readonly cupo = computed(() => this.panel()?.cupo ?? null);
  readonly cupoDisponible = computed(() => this.cupo()?.cupo_disponible ?? null);
  readonly valor = computed(() => aNumero(this.valorTexto()));
  /** Se escribieron centavos: no se envían (pesos enteros) y la pantalla lo dice. */
  readonly conCentavos = computed(() => tieneCentavos(this.valorTexto()));

  /** Múltiplo que exige el servidor (0 = libre; en préstamo lo normal es libre). */
  readonly multiplo = computed(() => {
    const m = Number(this.condiciones()?.multiplo ?? 0);
    return Number.isFinite(m) && m > 0 ? m : 0;
  });

  /** Tope por préstamo que da el servidor (0 = lo decide el cupo). */
  readonly montoMaximo = computed(() => {
    const m = Number(this.condiciones()?.monto_maximo ?? 0);
    return Number.isFinite(m) && m > 0 ? m : 0;
  });

  readonly cuotasMaximas = computed(() => {
    const m = Number(this.condiciones()?.cuotas_maximas ?? 0);
    return Number.isFinite(m) && m >= 1 ? Math.floor(m) : null;
  });

  readonly cuotasSinObservacion = computed(() => {
    const v = this.condiciones()?.cuotas_sin_observacion;
    return v === null || v === undefined ? null : Number(v);
  });

  readonly opcionesCuotas = computed(() => {
    const max = this.cuotasMaximas();
    return max ? Array.from({ length: max }, (_, i) => i + 1) : [];
  });

  readonly formasPago = computed(() => {
    const delServidor = (this.condiciones()?.formas_pago ?? []).filter(f => typeof f === 'string' && f.trim().length > 0);
    return delServidor.length ? delServidor : FORMAS_POR_DEFECTO;
  });

  readonly esTransferencia = computed(() => this.formaPago() === 'TRANSFERENCIA');

  readonly observacionObligatoria = computed(() => {
    const limite = this.cuotasSinObservacion();
    const cuotas = this.cuotas();
    return limite !== null && cuotas !== null && cuotas > limite;
  });

  /** Lo más que se puede pedir de un toque: el cupo, recortado al tope por préstamo y al múltiplo. */
  readonly valorMaximo = computed(() => {
    const cupo = this.cupoDisponible();
    const tope = this.montoMaximo();
    let max = cupo !== null && cupo > 0 ? cupo : 0;
    if (tope > 0) max = max > 0 ? Math.min(max, tope) : 0;
    const paso = this.multiplo();
    if (paso > 0) max = Math.floor(max / paso) * paso;
    return max > 0 ? max : 0;
  });

  // ── Avisos tempranos (el veredicto firme es del servidor al autorizar) ──

  readonly errorValor = computed<string | null>(() => {
    // Lo que no se entiende como monto (signo, letras, formato) se dice tal cual: no se adivina.
    const malo = errorDeMonto(this.valorTexto());
    if (malo) return malo;
    const v = this.valor();
    if (v === null) return this.intentado() ? 'Escribe el valor del préstamo.' : null;
    if (v <= 0) return 'El valor debe ser mayor que cero.';
    const m = this.multiplo();
    if (m > 0 && v % m !== 0) return `Solo se autorizan múltiplos de ${pesos(m)}.`;
    const tope = this.montoMaximo();
    if (tope > 0 && v > tope) return `Lo máximo por préstamo es ${pesos(tope)}.`;
    return null;
  });

  readonly superaCupo = computed(() => {
    const v = this.valor();
    const cupo = this.cupoDisponible();
    return v !== null && cupo !== null && v > cupo;
  });

  readonly errorCuotas = computed<string | null>(() => {
    const c = this.cuotas();
    const max = this.cuotasMaximas();
    if (c === null && this.opcionesCuotas().length === 0 && this.cuotasTexto().trim()) {
      return 'Escribe las cuotas como un número entero (1, 2, 3…).';
    }
    if (c === null || !Number.isInteger(c) || c < 1) return 'Elige el número de cuotas.';
    if (max !== null && c > max) return `Máximo ${max} cuotas.`;
    return null;
  });

  readonly errorFormaPago = computed<string | null>(() =>
    this.formaPago() ? null : 'Elige cómo se le entrega el dinero.');

  readonly errorBanco = computed<string | null>(() =>
    this.esTransferencia() && this.banco().trim().length < 2 ? 'Escribe el banco o la billetera (Nequi, Daviplata…).' : null);

  readonly errorCuenta = computed<string | null>(() =>
    this.esTransferencia() && this.numeroCuenta().trim().length < 4 ? 'Escribe el número de la cuenta.' : null);

  readonly errorCelular = computed<string | null>(() => {
    if (!this.esTransferencia()) return null;
    const c = this.celular().trim();
    return c && !/^\d{10}$/.test(c) ? 'El celular debe tener 10 dígitos (o déjalo vacío).' : null;
  });

  readonly errorObservacion = computed<string | null>(() => {
    if (!this.observacionObligatoria()) return null;
    if (this.observacion().trim().length >= 5) return null;
    return `Con más de ${this.cuotasSinObservacion()} cuotas hay que escribir el motivo (mínimo 5 letras).`;
  });

  /** El último veredicto del servidor fue «no». Mientras se recalcula sigue mandando ese. */
  readonly veredictoNegativo = computed(() => {
    const c = this.cupo();
    return !!c && !c.aprobado;
  });

  /** El servidor dejaría pasar solo por el rol de quien autoriza: hay que confirmarlo. */
  readonly porExcepcion = computed(() => {
    const c = this.cupo();
    return !!c && c.aprobado && c.con_excepcion_de_rol;
  });

  /**
   * El último envío terminó SIN respuesta: no se sabe si quedó hecho. Mientras el servidor no tenga
   * idempotencia, repetirlo podría duplicarlo: hasta volver a consultar a la persona y revisar su
   * historial, no se deja intentar otra vez.
   */
  readonly incierto = signal<ErrorApi | null>(null);

  /** La cajera pidió a mano volver a consultar a la persona tras el envío incierto (la recarga automática no cuenta). */
  readonly revisionPedida = signal(false);

  /** El panel ya se volvió a consultar bien, a pedido, después del envío incierto: se puede revisar y decidir. */
  readonly puedeDescartarIncierto = computed(() =>
    !!this.incierto() && this.revisionPedida() && !this.vivo.cargando() && !this.vivo.recalculando() && !this.vivo.error());

  /**
   * El préstamo que quedó sin respuesta clara (o cuya clave el servidor ya tenía con otros datos). Si
   * se reintenta, se manda TAL CUAL —mismos datos, misma forma de pago, misma oficina, misma clave—,
   * nunca lo que diga el formulario en ese momento. Se guarda también en la sesión del navegador.
   */
  readonly intentoPendiente = signal<IntentoPendiente | null>(null);

  /**
   * Con un envío en vuelo, sin resolver o pendiente de reintento no se toca nada: ni datos, ni
   * persona, ni Cancelar, ni pestaña.
   */
  readonly bloqueada = computed(() => this.autorizando() || !!this.incierto() || !!this.intentoPendiente());

  readonly tituloIncierto = computed(() =>
    this.intentoPendiente()?.porClave ? 'Ya hay una operación registrada con esa clave' : 'No se sabe si quedó autorizado el préstamo');

  /** Monto que dice el botón: el del intento en duda (se reenvía tal cual) o el que está escrito. */
  readonly montoDelBotonAutorizar = computed<number | null>(() => {
    const pendiente = this.intentoPendiente();
    return pendiente ? pendiente.solicitud.monto : this.valor();
  });

  /** Lo que se va a reenviar, dicho en una línea (monto, cuotas, forma de pago, cuenta y oficina). */
  readonly resumenDelIntento = computed(() => {
    const s = this.intentoPendiente()?.solicitud;
    if (!s) return '';
    const partes = [`${pesos(s.monto)} en ${s.cuotas} ${s.cuotas === 1 ? 'cuota' : 'cuotas'}`];
    if (s.forma_pago) partes.push(etiquetaFormaPago(s.forma_pago));
    const d = s.datos_pago;
    if (d) partes.push([d.banco, d.numero_cuenta, d.celular].filter(x => !!x).join(' · '));
    if (s.sede) partes.push(`oficina ${s.sede}`);
    return partes.filter(x => !!x).join(' · ');
  });

  /** El servidor no mandó el cupo o las condiciones: sin eso no hay con qué autorizar. */
  readonly faltanDatosDelServidor = computed(() => {
    const p = this.panel();
    if (!p?.existe) return false;
    const disponible = p.cupo?.cupo_disponible;
    return !p.cupo || disponible === null || disponible === undefined || !p.condiciones;
  });

  readonly puedeAutorizar = computed(() => {
    if (this.autorizando() || this.creada() || !this.panel()?.existe) return false;
    if (this.incierto()) return false;
    // Reintento ya revisado: se manda lo que se envió la primera vez; el servidor decide con eso.
    if (this.intentoPendiente()) return true;
    if (this.faltanDatosDelServidor()) return false;
    if (this.valor() === null || this.errorValor() || this.errorCuotas() || this.errorFormaPago()) return false;
    if (this.errorBanco() || this.errorCuenta() || this.errorCelular() || this.errorObservacion()) return false;
    if (this.veredictoNegativo()) return false;
    if (this.superaCupo()) {
      // Por encima del cupo solo pasa quien tiene excepción de rol, y eso lo dice el servidor
      // para ESTE valor: mientras llega la respuesta no se puede saber.
      if (this.vivo.recalculando() || !this.porExcepcion()) return false;
    }
    return true;
  });

  readonly notaDelBoton = computed(() => {
    if (this.autorizando()) return 'Autorizando…';
    if (this.incierto()) return 'Revisa el historial de la persona antes de volver a intentar.';
    if (this.intentoPendiente()) return 'Se mandará lo mismo de la primera vez, con la misma clave.';
    if (this.faltanDatosDelServidor()) return 'El servidor no envió el cupo o las condiciones de esta persona: vuelve a consultarla.';
    if (this.vivo.recalculando()) return 'Verificando el cupo…';
    if (this.veredictoNegativo()) return 'No se le puede autorizar: mira las condiciones de la persona.';
    if (this.superaCupo() && !this.porExcepcion()) {
      return `El valor supera el cupo disponible (${pesos(this.cupoDisponible())}).`;
    }
    return '';
  });

  readonly reglasDelRechazo = computed<ReglaIncumplida[]>(() => {
    const reglas = this.rechazo()?.datos?.['reglas_incumplidas'];
    return Array.isArray(reglas) ? reglas : [];
  });

  readonly tituloRechazo = computed(() => {
    const codigo = this.rechazo()?.codigo ?? '';
    if (codigo === 'RECHAZADA_POR_REGLAS') return 'No se puede autorizar';
    if (codigo === 'OPERACION_OCUPADA') return TITULO_OPERACION_OCUPADA;
    // El servidor reconoció el mismo envío, pero ese préstamo ya no está pendiente: no es un «no».
    if (codigo.startsWith('REPETIDA_')) return 'Ese envío ya estaba registrado';
    return 'No se autorizó';
  });

  // ══ Consulta por documento ════════════════════════════════════════════════════════════════════

  readonly consultaTexto = signal('');
  /** Documento que está consultado (lo que muestra la tabla). */
  readonly consultaDocumento = signal<string | null>(null);
  readonly consultaFilas = signal<Calamidad[]>([]);
  readonly consultaTotal = signal(0);
  readonly consultaPagina = signal(0);
  readonly consultaPorPagina = signal(50);
  readonly consultaCargando = signal(false);
  readonly consultaError = signal<string | null>(null);
  /** Alguna fila llegó con la cuenta enmascarada (`••••1234`): quien mira no gira ni administra. */
  readonly consultaConDatosOcultos = computed(() => this.consultaFilas().some(p => p.datos_pago?.completo === false));
  /** Id del préstamo cuya libranza se está generando. */
  readonly reimprimiendo = signal<number | null>(null);
  readonly errorLibranza = signal<string | null>(null);
  private turnoConsulta = 0;
  private peticionConsulta: Subscription | null = null;
  private enfocarConsultaPendiente = false;

  // ══ Informe por fechas ════════════════════════════════════════════════════════════════════════

  readonly informeDesde = signal(inicioDeMes(hoyBogota()));
  readonly informeHasta = signal(hoyBogota());
  readonly informeEstado = signal('');
  readonly informeGiro = signal('');
  readonly informeFilas = signal<Calamidad[]>([]);
  readonly informeTotal = signal(0);
  readonly informePagina = signal(0);
  readonly informePorPagina = signal(50);
  readonly informeCargando = signal(false);
  readonly informeError = signal<string | null>(null);
  readonly informeTotales = signal<Record<string, number | null> | null>(null);
  /** Alguna fila del informe llegó con la cuenta enmascarada: quien mira no gira ni administra. */
  readonly informeConDatosOcultos = computed(() => this.informeFilas().some(p => p.datos_pago?.completo === false));
  /** Rango de lo que está EN PANTALLA: el Excel sale de aquí, no de fechas escritas sin buscar. */
  readonly rangoEnPantalla = signal<{ desde: string; hasta: string } | null>(null);
  readonly descargando = signal(false);
  readonly errorDescarga = signal<string | null>(null);
  private informeQ = '';
  private informeFiltros: { estado: string; giro: string } = { estado: '', giro: '' };
  private turnoInforme = 0;
  private peticionInforme: Subscription | null = null;

  readonly errorRango = computed<string | null>(() => {
    const desde = this.informeDesde();
    const hasta = this.informeHasta();
    if (!desde || !hasta) return 'Elige la fecha inicial y la final.';
    if (desde > hasta) return 'La fecha inicial no puede ser posterior a la final.';
    return null;
  });

  /** Totales tal como los mandó el servidor, con rótulo legible. */
  readonly totalesVisibles = computed(() => {
    const totales = this.informeTotales();
    if (!totales) return [];
    const planos: [string, number][] = [];
    for (const [clave, valor] of Object.entries(totales as Record<string, unknown>)) {
      if (typeof valor === 'number' && Number.isFinite(valor)) {
        planos.push([clave, valor]);
      } else if (valor && typeof valor === 'object') {
        // Grupo `{ cantidad, monto }`: cada cifra sale con su propio rótulo.
        for (const [sub, v] of Object.entries(valor as Record<string, unknown>)) {
          if (typeof v === 'number' && Number.isFinite(v)) planos.push([`${clave}.${sub}`, v]);
        }
      }
    }
    return planos
      .map(([clave, valor]) => ({
        clave,
        rotulo: ROTULOS_TOTALES[clave] ?? (clave.charAt(0).toUpperCase() + clave.slice(1)).replace(/[_.]/g, ' '),
        texto: ES_CONTEO.test(clave) ? conMiles(valor) : pesos(valor),
      }));
  });

  // ══ Tablas ════════════════════════════════════════════════════════════════════════════════════

  private readonly columnasDelPrestamo: ColumnaTabla<Calamidad>[] = [
    { id: 'codigo', header: 'Código', ordenable: false, filtrable: false, tarjeta: 'subtitulo',
      valor: p => p.codigo_autorizacion ?? '' },
    { id: 'autorizado_en', header: 'Fecha', ordenable: false, filtrable: false, tarjeta: 'meta',
      valor: p => p.autorizado_en ?? '', formato: p => fechaHora(p.autorizado_en) || '—' },
    { id: 'monto', header: 'Valor', ordenable: false, filtrable: false, align: 'right', tarjeta: 'badge',
      valor: p => p.monto, formato: p => pesos(p.monto), copiaTexto: p => String(p.monto) },
    { id: 'cuotas', header: 'Cuotas', ordenable: false, filtrable: false, align: 'center', prioridad: 2, tarjeta: 'meta',
      valor: p => p.cuotas ?? '' },
    { id: 'forma_pago', header: 'Forma de pago', ordenable: false, filtrable: false, prioridad: 2, tarjeta: 'meta',
      valor: p => etiquetaFormaPago(p.forma_pago) },
    { id: 'datos_pago', header: 'Datos del pago', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'cuerpo',
      valor: p => p.datos_pago?.resumen ?? '' },
    { id: 'origen', header: 'Dónde se autorizó', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'meta',
      valor: p => p.creada_en_escritorio ? 'Escritorio' : 'Web' },
    { id: 'estado', header: 'Estado', ordenable: false, filtrable: false, align: 'center', tarjeta: 'meta',
      valor: p => etiquetaEstado(p.estado),
      badge: p => ({ texto: etiquetaEstado(p.estado), tono: tonoEstado(p.estado) }) },
    { id: 'giro', header: 'Giro', ordenable: false, filtrable: false, align: 'center', tarjeta: 'meta',
      valor: p => this.textoGiro(p),
      badge: p => p.giro?.estado ? { texto: this.textoGiro(p), tono: p.giro.estado === 'GIRADO' ? 'ok' : 'warn' } : null },
    { id: 'fecha_giro', header: 'Fecha de giro', ordenable: false, filtrable: false, prioridad: 2, tarjeta: 'meta',
      valor: p => p.giro?.fecha_giro ?? '', formato: p => fechaCorta(p.giro?.fecha_giro) || '—' },
    { id: 'girado_por', header: 'Giró', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'cuerpo',
      valor: p => p.giro?.girado_por ?? '' },
    { id: 'autorizado_por', header: 'Autorizó', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'cuerpo',
      valor: p => p.autorizado_por ?? '' },
    { id: 'observacion', header: 'Observación', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'cuerpo',
      valor: p => p.observacion ?? '' },
  ];

  /** Consulta: todos los préstamos son de la misma persona, así que no hace falta repetirla. */
  readonly columnasConsulta: ColumnaTabla<Calamidad>[] = this.columnasDelPrestamo;

  /** Informe: además, de quién es cada préstamo. */
  readonly columnasInforme: ColumnaTabla<Calamidad>[] = [
    this.columnasDelPrestamo[0],
    { id: 'documento', header: 'Cédula', ordenable: false, filtrable: false, tarjeta: 'meta',
      valor: p => p.numero_documento },
    { id: 'nombre', header: 'Nombre', ordenable: false, filtrable: false, tarjeta: 'titulo', minAncho: '180px',
      valor: p => p.nombre ?? '' },
    { id: 'temporal', header: 'Temporal', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'meta',
      valor: p => p.temporal ?? '' },
    { id: 'ingreso', header: 'Ingreso', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'meta',
      valor: p => p.ingreso ?? '', formato: p => fechaCorta(p.ingreso) || '—' },
    ...this.columnasDelPrestamo.slice(1),
  ];

  readonly idFila = (p: Calamidad) => p.id;
  readonly claseFila = (p: Calamidad) => (String(p.estado).toUpperCase() === 'ANULADA' ? 'te-fila--atenuada' : '');

  constructor() {
    // Un F5 con un préstamo en duda no lo pierde: se retoma en «Autorizar», bloqueado y con su clave.
    // Va ANTES de leer la URL: con el envío en duda la pantalla no se va a otra pestaña.
    this.retomarIntentoGuardado();

    // La pestaña va en la URL: enlace directo (p. ej. a «Aprobación de giros») y botón atrás.
    inject(ActivatedRoute).paramMap.pipe(takeUntilDestroyed()).subscribe(parametros => {
      const pedida = parametros.get('pestana') as Pestana | null;
      const pestana: Pestana = pedida && PESTANAS_EN_URL.includes(pedida) ? pedida : 'autorizar';
      // Con un envío en vuelo (aquí o en giros) la guarda de la ruta no deja cambiar la URL; esto es por si acaso.
      if (pestana !== this.pestana() && !this.enVuelo()) this.mostrar(pestana);
    });

    // Cuotas por defecto: las que diga el servidor, la primera vez que llega el panel de la persona.
    effect(() => {
      const condiciones = this.condiciones();
      if (!condiciones) return;
      untracked(() => {
        if (this.cuotas() !== null) return;
        const porDefecto = Math.max(1, Math.floor(Number(condiciones.cuotas_por_defecto ?? 1) || 1));
        const max = this.cuotasMaximas();
        const elegidas = max ? Math.min(porDefecto, max) : porDefecto;
        this.cuotas.set(elegidas);
        this.cuotasTexto.set(String(elegidas));
        // Si el servidor solo admite una forma de pago no hay nada que elegir: queda puesta.
        const formas = this.formasPago();
        if (formas.length === 1 && this.formaPago() === null) this.formaPago.set(formas[0]);
      });
    });

    // Al aparecer el formulario de una persona nueva, el cursor va directo al valor.
    effect(() => {
      const campo = this.campoValor();
      if (campo && this.enfocarValorPendiente) {
        this.enfocarValorPendiente = false;
        campo.nativeElement.focus();
      }
    });

    // Al abrir la pestaña de consulta, el cursor va al documento.
    effect(() => {
      const campo = this.campoConsulta();
      if (campo && this.enfocarConsultaPendiente) {
        this.enfocarConsultaPendiente = false;
        campo.nativeElement.focus();
      }
    });
  }

  irA(pestana: Pestana): void {
    // Con una autorización o un giro en vuelo (o sin resolver) no se sale de la pestaña: hay que ver su resultado.
    if (this.pestana() === pestana || this.enVuelo()) return;
    this.mostrar(pestana);
    void this.router.navigateByUrl(pestana === 'autorizar' ? RUTA_CALAMIDAD : `${RUTA_CALAMIDAD}/${pestana}`).catch(() => undefined);
  }

  private mostrar(pestana: Pestana): void {
    if (pestana === 'consulta') this.enfocarConsultaPendiente = true;
    this.pestana.set(pestana);
    // El informe arranca con el mes en curso la primera vez que se abre.
    if (pestana === 'informe' && !this.rangoEnPantalla() && !this.informeCargando()) this.buscarInforme();
  }

  // ══ Autorizar: persona ════════════════════════════════════════════════════════════════════════

  alElegirPersona(p: ResultadoBusqueda): void {
    // Con una autorización en vuelo (o sin saber si quedó hecha) no se cambia de persona, ni
    // siquiera volviendo a elegir a la misma: eso borraría la duda y la clave del envío.
    if (this.bloqueada()) return;
    this.limpiarFormulario();
    this.documento.set(p.numero_documento);
    this.enfocarValorPendiente = true;
    this.vivo.abrir(p.numero_documento, 'CALAMIDAD');
  }

  /** La cajera revisó el historial tras un envío sin respuesta y no aparece: puede volver a intentar. */
  confirmarQueNoQuedo(): void {
    if (!this.puedeDescartarIncierto()) return;
    this.incierto.set(null);
    this.revisionPedida.set(false);
    // Si el servidor ya tenía esa clave con otros datos, reenviar lo mismo daría el mismo error: lo que
    // sigue es un préstamo nuevo, con clave nueva. Si no, el reintento es el MISMO envío (misma clave).
    if (this.intentoPendiente()?.porClave) this.descartarIntento();
  }

  /** La cajera vio el préstamo en el historial: quedó hecho. Se cierra la duda sin reenviar nada. */
  darPorHecha(): void {
    if (!this.puedeDescartarIncierto()) return;
    this.terminarIntento();
    // Fuera los datos del préstamo que ya quedó: otro clic en Autorizar no puede repetirlo por descuido.
    this.valorTexto.set('');
    this.observacion.set('');
    this.banco.set('');
    this.numeroCuenta.set('');
    this.celular.set('');
    this.intentado.set(false);
    this.vivo.recargar(null, null);
  }

  /** Ya se comprobó que el envío no quedó: en vez de reenviarlo, la cajera prefiere empezar de nuevo. */
  descartarIntento(): void {
    if (this.autorizando() || this.incierto()) return;
    this.terminarIntento();
  }

  /** El intento terminó (bien, rechazado o descartado): se olvidan su clave y lo guardado en la sesión. */
  private terminarIntento(): void {
    this.claveDeEnvio.olvidar();
    this.intentoPendiente.set(null);
    this.incierto.set(null);
    this.revisionPedida.set(false);
  }

  /** Vuelve a consultar a la persona porque la cajera lo pidió: es el paso que habilita «Ya revisé…». */
  revisarTrasIncierto(): void {
    this.revisionPedida.set(true);
    this.vivo.recargar();
  }

  reintentarPanel(): void {
    this.vivo.recargar();
  }

  /**
   * Hay un envío sin terminar o sin resolver (autorizar aquí, o marcar un giro en su pestaña): la
   * pantalla no se abandona ni cambia de pestaña hasta ver su resultado (guarda de la ruta).
   */
  enVuelo(): boolean {
    return this.bloqueada() || (this.giros()?.enVuelo() ?? false);
  }

  /** Recargar o cerrar la pestaña del navegador con un envío en vuelo o sin resolver: el navegador pregunta antes. */
  @HostListener('window:beforeunload', ['$event'])
  alSalirDeLaPagina(evento: BeforeUnloadEvent): void {
    avisarAntesDeSalir(evento, this.enVuelo());
  }

  /** Deja la pestaña lista para la siguiente persona, con el cursor en el buscador. */
  siguiente(): void {
    if (this.bloqueada()) return;
    this.limpiarFormulario();
    this.documento.set(null);
    this.vivo.cerrar();
    this.buscador()?.limpiar();
  }

  private limpiarFormulario(): void {
    this.valorTexto.set('');
    this.cuotas.set(null);
    this.cuotasTexto.set('');
    this.formaPago.set(null);
    this.banco.set('');
    this.numeroCuenta.set('');
    this.celular.set('');
    this.observacion.set('');
    this.intentado.set(false);
    this.rechazo.set(null);
    this.creada.set(null);
    this.incierto.set(null);
    this.intentoPendiente.set(null);
    this.revisionPedida.set(false);
    this.panelDeLaCreada.set(null);
    this.claveDeEnvio.olvidar();
    this.sedeUsada.set(null);
  }

  // ══ Autorizar: formulario ═════════════════════════════════════════════════════════════════════

  /**
   * Mientras se teclea el campo NO se reescribe (regla de montos en `utiles/formato.ts`): lo que se
   * ve es lo escrito, y el valor entero que se enviará se muestra debajo y en el botón.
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

  /** Atajo de monto («Lo máximo»): pone ese valor y deja el cursor en el campo. */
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

  /** Campo libre de cuotas: solo un entero escrito con cifras (lo que se ve es lo que se envía). */
  escribirCuotas(texto: string): void {
    if (this.bloqueada()) return;
    this.cuotasTexto.set(texto);
    this.cuotas.set(leerCuotas(texto));
    this.rechazo.set(null);
    this.vivo.recalcular(this.valor(), this.cuotas());
  }

  elegirFormaPago(forma: string): void {
    if (this.bloqueada()) return;
    this.formaPago.set(forma);
    this.rechazo.set(null);
  }

  /** Cualquier corrección en un campo de texto borra el rechazo anterior: ya no describe lo que hay. */
  alEscribir(destino: 'banco' | 'cuenta' | 'celular' | 'observacion', texto: string): void {
    if (this.bloqueada()) return;
    if (destino === 'banco') this.banco.set(texto);
    else if (destino === 'cuenta') this.numeroCuenta.set(texto);
    else if (destino === 'celular') this.celular.set(texto);
    else this.observacion.set(texto);
    this.rechazo.set(null);
  }

  // ══ Autorizar: envío ══════════════════════════════════════════════════════════════════════════

  async autorizar(evento?: Event): Promise<void> {
    evento?.preventDefault();
    if (this.ocupado) return;
    this.intentado.set(true);
    if (!this.puedeAutorizar()) { this.enfocarLoQueFalta(); return; }

    const panelAlEnviar = this.panel();
    this.ocupado = true;
    this.autorizando.set(true);
    this.rechazo.set(null);
    try {
      // Reintento de un envío que quedó en duda: va EXACTAMENTE lo mismo, sin volver a preguntar nada
      // (ni la oficina, ni las confirmaciones) y sin leer el formulario.
      const pendiente = this.intentoPendiente();
      const solicitud = pendiente ? pendiente.solicitud : await this.armarSolicitud();
      if (!solicitud) return;
      await this.enviar(solicitud, panelAlEnviar);
    } finally {
      this.ocupado = false;
      this.autorizando.set(false);
    }
  }

  /** Confirmaciones, oficina y clave de un préstamo NUEVO. `null` si la cajera lo cancela. */
  private async armarSolicitud(): Promise<SolicitudAutorizacion | null> {
    const documento = this.documento();
    const valor = this.valor();
    const cuotas = this.cuotas();
    const forma = this.formaPago();
    if (!documento || valor === null || cuotas === null || !forma) return null;

    if (this.porExcepcion()) {
      if (!(await this.confirmarExcepcion(valor))) return null;
    } else {
      // Cabe en el cupo, pero con lo que ya compró en la web (aún sin reflejar) quedaría sobregirado.
      const conLoComprado = cupoDescontandoEjecutado(this.cupo());
      if (conLoComprado !== null && valor > conLoComprado
          && !(await confirmarSobregiroPorComprasSinReflejar(valor - conLoComprado))) return null;
    }

    // Desde una sede transversal (ADMINISTRATIVOS, VIRTUAL) se pregunta a qué oficina pertenece
    // el registro; cancelar la pregunta cancela la autorización.
    const sede = await this.sedeScope.oficinaParaRegistrar({ que: 'de este préstamo' });
    if (!sede && this.sedeScope.trabajaDesdeTransversal()) return null;

    const observacion = this.observacion().trim();
    // Los datos de la cuenta solo viajan con transferencia (en efectivo no hay a dónde girar) y van
    // tal como se escribieron: las longitudes las valida el servidor, aquí no se recorta nada.
    const datosPago = forma === 'TRANSFERENCIA'
      ? { banco: this.banco().trim(), numero_cuenta: this.numeroCuenta().trim(), celular: this.celular().trim() || null }
      : null;
    return {
      numero_documento: documento,
      tipo_operacion: 'CALAMIDAD',
      monto: valor,
      cuotas,
      observacion: observacion || null,
      forma_pago: forma as FormaPago,
      datos_pago: datosPago,
      sede: sede || null,
      clave_idempotencia: this.claveDeEnvio.para({
        documento, tipo: 'CALAMIDAD', valor, cuotas, observacion, forma, datosPago, sede: sede || null,
      }),
    };
  }

  private async enviar(solicitud: SolicitudAutorizacion, panelAlEnviar: PanelPersona | null): Promise<void> {
    try {
      const creada = await firstValueFrom(this.api.autorizar(solicitud));
      // Un 2xx solo es «hecho» si el cuerpo lo dice Y cuadra con lo enviado (documento, tipo, monto,
      // cuotas, id real); si no, es un resultado incierto y el envío se conserva tal cual.
      if (!esAutorizacionCreada(creada, solicitud)) throw new RespuestaInesperada();
      const estado = String(creada.estado ?? '').toUpperCase();
      if (creada.repetida && estado && estado !== 'PENDIENTE') {
        // El servidor reconoció el mismo envío… de un préstamo que ya no está pendiente (anulado,
        // vencido o ya girado). No es un préstamo autorizado ahora: no hay libranza que imprimir.
        this.terminarIntento();
        this.rechazo.set({
          estado: 200, codigo: `REPETIDA_${estado}`, datos: {}, sinConexion: false, sinPermiso: false,
          mensaje: textoDeRepetida(creada.codigo_autorizacion, estado),
        });
        this.vivo.recargar();
        return;
      }
      this.terminarIntento();
      this.panelDeLaCreada.set(panelAlEnviar);
      this.sedeUsada.set(solicitud.sede ?? null);
      this.creada.set(creada);
      if (this.documento() !== solicitud.numero_documento) {
        // No debería ocurrir (el cambio de persona se bloquea mientras se envía), pero un préstamo
        // nunca se muestra sobre otra persona: la pantalla vuelve a quien se le autorizó.
        this.documento.set(solicitud.numero_documento);
        this.vivo.abrir(solicitud.numero_documento, 'CALAMIDAD');
      } else {
        // El panel se vuelve a pedir sin valor: el cupo y el historial ya cuentan este préstamo.
        this.vivo.recargar(null, null);
      }
    } catch (e) {
      const error = leerErrorDeEscritura(e, 'No se pudo autorizar el préstamo. Inténtalo de nuevo.');
      const porClave = error.codigo === 'CLAVE_IDEMPOTENCIA_REUTILIZADA';
      if (esResultadoIncierto(error) || porClave) {
        // No se sabe si quedó hecho (o el servidor ya tiene una operación con esa clave): se guarda el
        // envío tal cual, también en la sesión del navegador, y no se deja hacer nada hasta revisar.
        this.intentoPendiente.set({ solicitud, porClave });
        this.claveDeEnvio.guardarIntento<IntentoPendiente>({ solicitud, porClave });
        this.revisionPedida.set(false);
        this.incierto.set(porClave ? {
          ...error,
          mensaje: 'El servidor ya tiene una operación registrada con la clave de este envío (puede ser este mismo préstamo '
            + 'con algún dato distinto). Revisa el historial de la persona antes de seguir: si el préstamo ya aparece, quedó hecho.',
        } : error);
      } else {
        // Un rechazo con respuesta: el intento terminó (el siguiente es otro envío, con clave nueva).
        this.terminarIntento();
        this.rechazo.set(error);
      }
      // El veredicto que acompaña a un rechazo es más fresco que el de pantalla; y si no hubo
      // respuesta, el historial dirá si el préstamo alcanzó a quedar hecho.
      this.vivo.recargar();
    }
  }

  /** Tras recargar la página con un préstamo en duda: se retoma tal cual, bloqueado hasta revisar el historial. */
  private retomarIntentoGuardado(): void {
    const guardado = this.claveDeEnvio.retomarIntento<Partial<IntentoPendiente>>();
    const solicitud = guardado?.enviado?.solicitud;
    const valido = !!solicitud && typeof solicitud.numero_documento === 'string' && !!solicitud.numero_documento.trim()
      && solicitud.tipo_operacion === 'CALAMIDAD'
      && Number.isSafeInteger(solicitud.monto) && solicitud.monto > 0
      && Number.isInteger(solicitud.cuotas) && solicitud.cuotas >= 1
      && solicitud.clave_idempotencia === guardado?.clave;
    if (!guardado || !solicitud || !valido) {
      // Nada que retomar (o algo que no es un préstamo de esta pantalla): no se inventa nada.
      this.claveDeEnvio.olvidar();
      return;
    }
    this.documento.set(solicitud.numero_documento);
    this.valorTexto.set(conMiles(solicitud.monto));
    this.cuotas.set(solicitud.cuotas);
    this.cuotasTexto.set(String(solicitud.cuotas));
    this.observacion.set(solicitud.observacion ?? '');
    this.formaPago.set(solicitud.forma_pago ?? null);
    this.banco.set(solicitud.datos_pago?.banco ?? '');
    this.numeroCuenta.set(solicitud.datos_pago?.numero_cuenta ?? '');
    this.celular.set(solicitud.datos_pago?.celular ?? '');
    this.intentoPendiente.set({ solicitud, porClave: !!guardado.enviado.porClave });
    const forma = solicitud.forma_pago ? ` (${etiquetaFormaPago(solicitud.forma_pago)})` : '';
    this.incierto.set({
      estado: 0, codigo: null, datos: {}, sinConexion: false, sinPermiso: false,
      mensaje: `La página se recargó con un préstamo sin confirmar: ${pesos(solicitud.monto)} en ${solicitud.cuotas} `
        + `${solicitud.cuotas === 1 ? 'cuota' : 'cuotas'}${forma} para ${solicitud.numero_documento}`
        + `${guardado.en ? ` (enviado el ${fechaHora(guardado.en)})` : ''}. No sabemos si quedó registrado.`,
    });
    this.vivo.abrir(solicitud.numero_documento, 'CALAMIDAD');
  }

  private async confirmarExcepcion(valor: number): Promise<boolean> {
    const r = await Swal.fire({
      icon: 'warning',
      title: 'Se autorizará por excepción',
      text: `Las reglas no permitirían prestar ${pesos(valor)} a esta persona; tu rol sí puede pasar. `
        + 'El préstamo quedará marcado como excepción y con tu nombre.',
      showCancelButton: true,
      confirmButtonText: 'Autorizar de todos modos',
      cancelButtonText: 'Volver',
      focusCancel: true,
    });
    return r.isConfirmed === true;
  }

  private enfocarLoQueFalta(): void {
    if (this.valor() === null || this.errorValor() || this.superaCupo()) this.campoValor()?.nativeElement.focus();
    else if (this.errorBanco()) this.campoBanco()?.nativeElement.focus();
    else if (this.errorCuenta()) this.campoCuenta()?.nativeElement.focus();
    else if (this.errorCelular()) this.campoCelular()?.nativeElement.focus();
    else if (this.errorObservacion()) this.campoObservacion()?.nativeElement.focus();
  }

  // ══ Consulta ══════════════════════════════════════════════════════════════════════════════════

  consultar(evento?: Event): void {
    evento?.preventDefault();
    const documento = this.consultaTexto().trim();
    if (!documento) {
      this.campoConsulta()?.nativeElement.focus();
      return;
    }
    this.consultaDocumento.set(documento);
    this.consultaPagina.set(0);
    this.errorLibranza.set(null);
    this.cargarConsulta();
  }

  paginarConsulta(cambio: { pagina: number; porPagina: number }): void {
    this.consultaPagina.set(cambio.pagina);
    this.consultaPorPagina.set(cambio.porPagina);
    this.cargarConsulta();
  }

  cargarConsulta(): void {
    const documento = this.consultaDocumento();
    if (!documento) return;
    const turno = ++this.turnoConsulta;
    this.peticionConsulta?.unsubscribe();
    this.consultaCargando.set(true);
    this.consultaError.set(null);
    this.peticionConsulta = this.api.calamidades({
      documento, pagina: this.consultaPagina(), por_pagina: this.consultaPorPagina(),
    }).subscribe({
      next: r => {
        if (turno !== this.turnoConsulta) return;
        this.consultaFilas.set(r?.items ?? []);
        this.consultaTotal.set(r?.total ?? 0);
        this.consultaCargando.set(false);
      },
      error: e => {
        if (turno !== this.turnoConsulta) return;
        this.consultaFilas.set([]);
        this.consultaTotal.set(0);
        this.consultaCargando.set(false);
        this.consultaError.set(leerErrorApi(e, 'No se pudieron consultar los préstamos de esa persona.').mensaje);
      },
    });
  }

  async reimprimir(prestamo: Calamidad): Promise<void> {
    if (this.reimprimiendo() !== null) return;
    this.reimprimiendo.set(prestamo.id);
    this.errorLibranza.set(null);
    try {
      await this.impresion.imprimir(prestamo.id, { salida: 'imprimir' });
    } catch (e) {
      this.errorLibranza.set(
        `No se pudo generar la libranza de ${prestamo.codigo_autorizacion ?? 'ese préstamo'}: `
        + leerErrorApi(e, 'inténtalo de nuevo.').mensaje);
    } finally {
      this.reimprimiendo.set(null);
    }
  }

  // ══ Informe ═══════════════════════════════════════════════════════════════════════════════════

  buscarInforme(evento?: Event): void {
    evento?.preventDefault();
    if (this.errorRango()) return;
    this.rangoEnPantalla.set({ desde: this.informeDesde(), hasta: this.informeHasta() });
    this.informeFiltros = { estado: this.informeEstado(), giro: this.informeGiro() };
    this.informePagina.set(0);
    this.errorDescarga.set(null);
    this.cargarInforme();
  }

  buscarEnInforme(texto: string): void {
    this.informeQ = (texto ?? '').trim();
    this.informePagina.set(0);
    this.cargarInforme();
  }

  paginarInforme(cambio: { pagina: number; porPagina: number }): void {
    this.informePagina.set(cambio.pagina);
    this.informePorPagina.set(cambio.porPagina);
    this.cargarInforme();
  }

  cargarInforme(): void {
    const rango = this.rangoEnPantalla();
    if (!rango) return;
    const turno = ++this.turnoInforme;
    this.peticionInforme?.unsubscribe();
    this.informeCargando.set(true);
    this.informeError.set(null);
    this.peticionInforme = this.api.calamidades({
      desde: rango.desde, hasta: rango.hasta, estado: this.informeFiltros.estado, giro: this.informeFiltros.giro,
      q: this.informeQ, pagina: this.informePagina(), por_pagina: this.informePorPagina(),
    }).subscribe({
      next: (r: PaginaCalamidad) => {
        if (turno !== this.turnoInforme) return;
        this.informeFilas.set(r?.items ?? []);
        this.informeTotal.set(r?.total ?? 0);
        this.informeTotales.set(r?.totales ?? null);
        this.informeCargando.set(false);
      },
      error: e => {
        if (turno !== this.turnoInforme) return;
        this.informeFilas.set([]);
        this.informeTotal.set(0);
        this.informeTotales.set(null);
        this.informeCargando.set(false);
        this.informeError.set(leerErrorApi(e, 'No se pudo cargar el informe de préstamos.').mensaje);
      },
    });
  }

  async descargarExcel(): Promise<void> {
    const rango = this.rangoEnPantalla();
    if (!rango || this.descargando()) return;
    this.descargando.set(true);
    this.errorDescarga.set(null);
    try {
      const archivo = await firstValueFrom(this.api.calamidadesExcel(rango.desde, rango.hasta));
      descargarBlob(archivo, `prestamos-calamidad_${rango.desde}_a_${rango.hasta}.xlsx`);
    } catch (e) {
      const error = await leerErrorApiDeDescarga(e, 'No se pudo descargar el Excel. Inténtalo de nuevo.');
      this.errorDescarga.set(error.sinPermiso
        ? 'La descarga a Excel del informe es solo para quien administra tesorería (tesorería, gerencia). '
          + 'Puedes consultar el informe en pantalla o pedirle el archivo a tesorería.'
        : error.mensaje);
    } finally {
      this.descargando.set(false);
    }
  }

  private textoGiro(p: Calamidad): string {
    // Los «Dinero» del escritorio llegan con el giro sin estado: su giro no se lleva en este programa.
    if (!p.giro || !p.giro.estado) return p.creada_en_escritorio ? 'Lo lleva el escritorio' : '';
    return String(p.giro.estado).toUpperCase() === 'GIRADO' ? 'Girado' : 'Pendiente de giro';
  }
}
