import {
  ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, output, signal, viewChild,
} from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { SedeScopeService } from '@/app/shared/services/sede-scope/sede-scope.service';
import {
  AutorizacionPendiente, AutorizacionesApi, DetalleEjecucion, EjecucionRealizada, SolicitudEjecucion, esEjecucionRealizada,
} from '../servicios/autorizaciones-api';
import { etiquetaSede } from '../utiles/etiquetas';
import { codigoEjecucion, codigoEjecucionDe } from '../utiles/codigos';
import {
  ErrorApi, RespuestaInesperada, TITULO_OPERACION_OCUPADA, esResultadoIncierto, leerErrorApi, leerErrorDeEscritura,
} from '../utiles/errores';
import {
  aNumero, conMiles, errorDeMonto, fechaCorta, fechaHora, montoAlEntrar, montoAlSalir, pesos, tieneCentavos,
} from '../utiles/formato';
import { ClaveDeEnvio } from '../utiles/idempotencia';
import { FirmasLibranza } from '../../libranza-firmada/firmas-libranza';
import { EntregaPendiente, faltaEnEntrega } from '../../libranza-firmada/entrega-bono-api';
import { EntregaBono } from '../../libranza-firmada/entrega/entrega-bono';
import { BonoParaCarta, EntregaFormulario } from '../../libranza-firmada/entrega/entrega-formulario';
import { abrirDialogoFirma } from '../../libranza-firmada/dialogo-firma/dialogo-firma-libranza';

/** Títulos de los rechazos de estado: el texto de detalle lo pone el servidor. */
const TITULOS: Record<string, string> = {
  YA_EJECUTADA: 'Ese bono ya fue ejecutado',
  ANULADA: 'Esa autorización está anulada',
  VENCIDA: 'Esa autorización está vencida',
  EXCESO_NO_PERMITIDO: 'No se puede ejecutar por encima de lo autorizado',
  EXCESO_SUPERA_CUPO: 'El valor supera el cupo de la persona',
  OBSERVACION_REQUERIDA: 'Falta la observación',
  VALOR_INVALIDO: 'El valor no es válido',
  TIPO_NO_EJECUTABLE: 'Ese número no es de un bono de mercado',
  RECHAZADA_POR_REGLAS: 'Las reglas no permiten ejecutar este valor',
  AUTORIZACION_NO_EXISTE: 'No existe una autorización con ese número',
  RANGO_INVALIDO: 'El rango de fechas no es válido',
  CLAVE_IDEMPOTENCIA_REUTILIZADA: 'Ya hay una operación registrada con esa clave',
  OPERACION_OCUPADA: TITULO_OPERACION_OCUPADA,
  LEGALIZACION_NO_PERMITIDA: 'Tu usuario no puede registrar entregas tardías',
  LEGALIZACION_FUERA_DE_PLAZO: 'Ya pasó el plazo para registrar la entrega tardía',
  SUPERA_MONTO_MAXIMO: 'El valor supera el máximo por bono',
  DEMASIADAS_CONSULTAS: 'Hiciste muchas consultas seguidas',
};

/** Lo que hay que saber antes de ejecutar en la web un bono que nació en el escritorio (conviven los dos). */
export const AVISO_BONO_DEL_ESCRITORIO =
  'Este bono se autorizó en el programa de escritorio. Si lo ejecutas aquí, el escritorio lo seguirá viendo '
  + 'pendiente: no lo entregues también allá.';

/**
 * Ejecución de bonos de mercado: la cajera digita el número de autorización (o lo elige de la
 * lista de autorizados sin ejecutar) y el VALOR REAL de la compra.
 *
 * El valor real puede ser menor que lo autorizado (lo que sobra vuelve al cupo) o mayor. Si es
 * mayor, lo que se permite lo dice el servidor al consultar la autorización: si se admite
 * exceso (`permite_exceso`), hasta cuánto (`maximo_ejecutable`) y si el rol de quien ejecuta
 * puede pasar del cupo. Aquí solo se muestra la diferencia y se pide la observación.
 *
 * Es la pestaña «Ejecución de bonos» de la pantalla Bono de mercado (`bono-mercado-pestanas`).
 * La pantalla vieja (`/dashboard/market/load-market`) sigue viva y no se toca.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-ejecucion-bonos',
  standalone: true,
  imports: [MatIconModule, FirmasLibranza, EntregaFormulario, EntregaBono, ...TABLA_ESTANDAR],
  templateUrl: './ejecucion-bonos.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../estilos/autorizaciones.css',
    './ejecucion-bonos.css',
  ],
})
export class EjecucionBonos {

  private readonly api = inject(AutorizacionesApi);
  private readonly sedeScope = inject(SedeScopeService);
  private readonly dialogo = inject(MatDialog);

  private readonly campoCodigo = viewChild<ElementRef<HTMLInputElement>>('campoCodigo');
  private readonly campoValor = viewChild<ElementRef<HTMLInputElement>>('campoValor');
  private readonly campoObservacion = viewChild<ElementRef<HTMLInputElement>>('campoObservacion');
  private readonly botonOtro = viewChild<ElementRef<HTMLButtonElement>>('botonOtro');

  /** Se ejecutó un bono (aviso para la pantalla que contiene esta pestaña). */
  readonly operacionHecha = output<void>();

  readonly pesos = pesos;
  readonly fechaHora = fechaHora;
  readonly fechaCorta = fechaCorta;
  readonly etiquetaSede = etiquetaSede;
  readonly avisoEscritorio = AVISO_BONO_DEL_ESCRITORIO;
  /** R4-T6: el único código de ejecución (autorización + «-EJ»); el aleatorio del escritorio nunca se muestra aquí. */
  readonly codigoEjecucion = codigoEjecucion;
  readonly codigoEjecucionDe = codigoEjecucionDe;

  // ── Búsqueda por número ───────────────────────────────────────────────────────────────────────
  readonly codigoTexto = signal('');
  readonly buscando = signal(false);
  readonly errorBusqueda = signal<ErrorApi | null>(null);
  readonly detalle = signal<DetalleEjecucion | null>(null);

  // ── Ejecución ─────────────────────────────────────────────────────────────────────────────────
  readonly valorTexto = signal('');
  readonly observacion = signal('');
  readonly factura = signal('');
  readonly intentado = signal(false);
  readonly ejecutando = signal(false);
  readonly rechazo = signal<ErrorApi | null>(null);
  readonly hecha = signal<EjecucionRealizada | null>(null);
  /** De quién era el bono que se acaba de ejecutar (el detalle ya se soltó). */
  readonly hechaDe = signal<{ codigo: string; nombre: string | null; documento: string } | null>(null);
  /** El último registro fue una entrega tardía de un bono vencido. */
  readonly hechaLegalizada = signal(false);
  /** T10 (modo prueba): el bloque de firma se monta solo al abrirlo. */
  readonly firmaEjecucionAbierta = signal(false);

  // ── Quién recibe el bono (R4-T7 d / R4-T8, modo prueba) ────────────────────────────────────────
  /** Lo que se llena en el formulario antes de ejecutar: titular (con «Revisé el carné») u otra persona con su carta. */
  readonly entregaPendiente = signal<EntregaPendiente | null>(null);
  /** Lo llenado para el bono que se acaba de ejecutar: se registra en el resultado (y se puede reintentar). */
  readonly entregaHecha = signal<EntregaPendiente | null>(null);
  /** Un tercero sin nombre, cédula o carta no deja ejecutar: el bono quedaría entregado sin soporte. */
  readonly faltaEntrega = computed(() => {
    const d = this.detalle();
    return faltaEnEntrega(this.entregaPendiente(), true,
      d?.persona?.numero_documento ?? d?.autorizacion.numero_documento ?? null);
  });
  /** Lo que la carta de autorización dice del bono que se está ejecutando. */
  readonly bonoParaCarta = computed<BonoParaCarta | null>(() => {
    const d = this.detalle();
    if (!d) return null;
    return {
      codigo_autorizacion: d.autorizacion.codigo_autorizacion,
      codigo_ejecucion: codigoEjecucionDe(d.autorizacion.codigo_autorizacion), tipo: 'Bono de mercado',
      valor: this.valor() ?? d.autorizacion.monto_autorizado, cuotas: d.autorizacion.cuotas ?? null,
      trabajador_nombre: d.persona?.nombre ?? d.autorizacion.nombre ?? null,
      trabajador_documento: d.persona?.numero_documento ?? d.autorizacion.numero_documento ?? null,
    };
  });
  /** El bono que se acaba de ejecutar, para la carta del resultado. */
  readonly bonoHecho = computed<BonoParaCarta | null>(() => {
    const h = this.hecha();
    const de = this.hechaDe();
    if (!h) return null;
    const aut = h.codigo_autorizacion ?? de?.codigo ?? null;
    return {
      codigo_autorizacion: aut, codigo_ejecucion: codigoEjecucion(aut, h.codigo_ejecucion) ?? codigoEjecucionDe(aut),
      tipo: 'Bono de mercado', valor: h.monto_ejecutado ?? h.monto_autorizado, cuotas: null,
      trabajador_nombre: de?.nombre ?? null, trabajador_documento: de?.documento ?? h.numero_documento ?? null,
    };
  });

  /**
   * Registrando la ENTREGA TARDÍA de un bono vencido: el mercado ya se entregó y la cajera no lo marcó a
   * tiempo. Solo se llega aquí si el servidor dijo `puede_legalizar: true` en su 409 (quién puede lo decide
   * él); el envío es la misma ejecución con `legalizar_vencida: true` y observación obligatoria.
   */
  readonly legalizando = signal(false);

  // ── Autorizados sin ejecutar ──────────────────────────────────────────────────────────────────
  readonly pendientes = signal<AutorizacionPendiente[]>([]);
  readonly total = signal(0);
  readonly pagina = signal(0);
  readonly porPagina = signal(50);
  readonly cargandoPendientes = signal(false);
  readonly errorPendientes = signal<string | null>(null);
  /** Rango de días que aplicó el servidor a la lista (por defecto, los últimos 30). */
  readonly rango = signal<{ desde: string | null; hasta: string | null }>({ desde: null, hasta: null });
  private filtro = '';

  /**
   * El servidor ya entiende «solo mis bonos» y la lista de vencidos (lo dice el eco `mias`/`vigencia`/`plazo_dias`
   * en su respuesta). Con un servidor anterior no se ofrecen: un filtro que el servidor ignora mostraría todo
   * diciendo que son «los míos».
   */
  readonly filtrosDelServidor = signal(false);
  /** Solo los bonos que autorizó quien está en la caja (lo pidió Nathalia: cada cajera ve los SUYOS sin marcar). */
  readonly soloMios = signal(false);
  /** Días que vive un bono sin reclamar, según el servidor. */
  readonly plazoDias = signal<number | null>(null);

  // ── Vencidos sin marcar ──
  readonly vencidas = signal<AutorizacionPendiente[]>([]);
  readonly totalVencidas = signal(0);
  readonly paginaVencidas = signal(0);
  readonly porPaginaVencidas = signal(25);
  readonly cargandoVencidas = signal(false);
  readonly errorVencidas = signal<string | null>(null);
  private turnoVencidas = 0;
  private consultaVencidas: Subscription | null = null;

  /** Cerrojo síncrono contra el doble clic y el Enter repetido. */
  private ocupado = false;
  private readonly claveDeEnvio = new ClaveDeEnvio();
  private enfocarValorPendiente = false;
  private enfocarOtroPendiente = false;
  private turnoDetalle = 0;
  private turnoPendientes = 0;
  private consultaPendientes: Subscription | null = null;

  readonly columnas: ColumnaTabla<AutorizacionPendiente>[] = [
    { id: 'codigo', header: 'N.º de autorización', ordenable: false, filtrable: false, tarjeta: 'subtitulo',
      valor: a => a.codigo_autorizacion },
    { id: 'documento', header: 'Cédula', ordenable: false, filtrable: false, tarjeta: 'meta',
      valor: a => a.numero_documento },
    { id: 'nombre', header: 'Nombre', ordenable: false, filtrable: false, tarjeta: 'titulo', minAncho: '180px',
      valor: a => a.nombre ?? '' },
    { id: 'monto', header: 'Autorizado', ordenable: false, filtrable: false, align: 'right', tarjeta: 'badge',
      valor: a => a.monto_autorizado, formato: a => pesos(a.monto_autorizado), copiaTexto: a => String(a.monto_autorizado) },
    { id: 'cuotas', header: 'Cuotas', ordenable: false, filtrable: false, align: 'center', prioridad: 2, tarjeta: 'meta',
      valor: a => a.cuotas ?? '' },
    { id: 'autorizado_en', header: 'Autorizado el', ordenable: false, filtrable: false, prioridad: 2, tarjeta: 'meta',
      valor: a => a.autorizado_en ?? '', formato: a => fechaHora(a.autorizado_en) || '—' },
    { id: 'autorizado_por', header: 'Autorizó', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'cuerpo',
      valor: a => a.autorizado_por ?? '' },
    { id: 'sede', header: 'Sede', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'meta',
      valor: a => etiquetaSede(a.sede_autorizacion) },
    { id: 'origen', header: 'Dónde se autorizó', ordenable: false, filtrable: false, prioridad: 2, tarjeta: 'meta',
      valor: a => a.creada_en_escritorio ? 'Escritorio' : 'Web',
      badge: a => a.creada_en_escritorio
        ? { texto: 'Autorizada en el escritorio', tono: 'warn', icono: 'desktop_windows' }
        : { texto: 'Autorizada en la web', tono: 'neutro' } },
    { id: 'vence', header: 'Vence', ordenable: false, filtrable: false, prioridad: 1, tarjeta: 'meta',
      valor: a => a.vence_en ?? '',
      formato: a => this.textoVence(a),
      badge: a => {
        const s = this.semaforo(a);
        return s ? { texto: s.texto, tono: s.tono, icono: s.tono === 'ok' ? 'schedule' : 'warning' } : null;
      } },
    { id: 'observacion', header: 'Observación', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'cuerpo',
      valor: a => a.observacion ?? '' },
  ];

  readonly idFila = (a: AutorizacionPendiente) => a.id;

  readonly columnasVencidas: ColumnaTabla<AutorizacionPendiente>[] = [
    { id: 'codigo', header: 'N.º de autorización', ordenable: false, filtrable: false, tarjeta: 'subtitulo',
      valor: a => a.codigo_autorizacion },
    { id: 'documento', header: 'Cédula', ordenable: false, filtrable: false, tarjeta: 'meta',
      valor: a => a.numero_documento },
    { id: 'nombre', header: 'Nombre', ordenable: false, filtrable: false, tarjeta: 'titulo', minAncho: '180px',
      valor: a => a.nombre ?? '' },
    { id: 'monto', header: 'Autorizado', ordenable: false, filtrable: false, align: 'right', tarjeta: 'badge',
      valor: a => a.monto_autorizado, formato: a => pesos(a.monto_autorizado), copiaTexto: a => String(a.monto_autorizado) },
    { id: 'estado', header: 'Estado', ordenable: false, filtrable: false, prioridad: 1, tarjeta: 'meta',
      valor: a => a.estado ?? '',
      badge: a => String(a.estado ?? '').toUpperCase() === 'ANULADA'
        ? { texto: 'Anulado al vencer', tono: 'danger', icono: 'event_busy' }
        : { texto: 'Vencido sin marcar', tono: 'warn', icono: 'warning' } },
    { id: 'vencida_desde', header: 'Venció el', ordenable: false, filtrable: false, prioridad: 1, tarjeta: 'meta',
      valor: a => a.vencida_desde ?? a.vence_en ?? '', formato: a => fechaCorta(a.vencida_desde ?? a.vence_en) || '—' },
    { id: 'autorizado_en', header: 'Autorizado el', ordenable: false, filtrable: false, prioridad: 2, tarjeta: 'meta',
      valor: a => a.autorizado_en ?? '', formato: a => fechaHora(a.autorizado_en) || '—' },
    { id: 'autorizado_por', header: 'Autorizó', ordenable: false, filtrable: false, prioridad: 2, tarjeta: 'cuerpo',
      valor: a => a.autorizado_por ?? '' },
    { id: 'sede', header: 'Sede', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'meta',
      valor: a => etiquetaSede(a.sede_autorizacion) },
    { id: 'legalizable', header: 'Entrega tardía', ordenable: false, filtrable: false, prioridad: 2, tarjeta: 'meta',
      valor: a => a.puede_legalizar ? 'Puedes registrarla' : 'Solo tesorería',
      badge: a => a.puede_legalizar ? { texto: 'Puedes registrarla', tono: 'info', icono: 'history_edu' } : null },
  ];
  /** Semáforo de vencimiento con los días que da el servidor (sin plazos escritos aquí). */
  private semaforo(a: AutorizacionPendiente): { texto: string; tono: 'ok' | 'warn' | 'danger' } | null {
    const dias = a.dias_para_vencer;
    if (dias === null || dias === undefined) return null;
    if (dias < 0) return { texto: 'Vencido', tono: 'danger' };
    if (dias <= 1) return { texto: dias === 0 ? 'Vence hoy' : 'Vence mañana', tono: 'warn' };
    return { texto: `Quedan ${dias} días`, tono: 'ok' };
  }
  /** Lo que vence hoy o mañana se resalta: si no se ejecuta, la persona pierde el bono. */
  readonly claseFila = (a: AutorizacionPendiente) =>
    a.dias_para_vencer !== null && a.dias_para_vencer !== undefined && a.dias_para_vencer <= 1 ? 'te-fila--alerta' : '';

  // ── Cuentas de la ejecución (todas sobre datos que dio el servidor) ───────────────────────────

  readonly autorizado = computed(() => this.detalle()?.autorizacion.monto_autorizado ?? 0);
  readonly valor = computed(() => aNumero(this.valorTexto()));
  /** Se escribieron centavos: no se envían (pesos enteros) y la pantalla lo dice. */
  readonly conCentavos = computed(() => tieneCentavos(this.valorTexto()));

  /** Lo que sobra (positivo) o lo que se pasa (negativo) frente a lo autorizado. */
  readonly diferencia = computed(() => {
    const v = this.valor();
    return v === null || !this.detalle() ? null : this.autorizado() - v;
  });

  readonly exceso = computed(() => {
    const d = this.diferencia();
    return d !== null && d < 0 ? -d : 0;
  });

  readonly maximo = computed(() => this.detalle()?.maximo_ejecutable ?? null);

  /** El bono nació en el escritorio: ejecutarlo aquí no lo cierra allá. */
  readonly delEscritorio = computed(() => this.detalle()?.autorizacion.creada_en_escritorio === true);

  /** Lo que no se consumió del último bono ejecutado (sale de los dos montos, no del signo de `diferencia`). */
  readonly sobranteHecho = computed(() => {
    const h = this.hecha();
    return h ? Math.max(0, h.monto_autorizado - h.monto_ejecutado) : 0;
  });

  readonly excesoHecho = computed(() => {
    const h = this.hecha();
    return h ? Math.max(0, h.monto_ejecutado - h.monto_autorizado) : 0;
  });

  /** El valor pasa incluso del máximo, pero el rol de quien ejecuta puede: se avisa y se deja. */
  readonly pasaDelCupoPorRol = computed(() => {
    const d = this.detalle();
    const v = this.valor();
    const max = this.maximo();
    return !!d && this.exceso() > 0 && d.permite_exceso && d.puede_exceder_cupo && v !== null && max !== null && v > max;
  });

  readonly errorValor = computed<string | null>(() => {
    const d = this.detalle();
    if (!d) return null;
    // Lo que no se entiende como monto (signo, letras, formato) se dice tal cual: no se adivina.
    const malo = errorDeMonto(this.valorTexto());
    if (malo) return malo;
    const v = this.valor();
    if (v === null) return this.intentado() ? 'Escribe el valor real de la compra.' : null;
    if (v <= 0) return 'El valor debe ser mayor que cero.';
    // Entrega tardía sin el monto autorizado a la vista: el tope lo pone el servidor (≤ lo autorizado).
    if (this.legalizando() && !(this.autorizado() > 0)) return null;
    if (this.exceso() > 0) {
      if (!d.permite_exceso) {
        return `No se puede ejecutar por encima de lo autorizado (${pesos(this.autorizado())}).`;
      }
      const max = this.maximo();
      if (max !== null && v > max && !d.puede_exceder_cupo) {
        return `Lo máximo que se puede ejecutar es ${pesos(max)}: lo autorizado más el cupo que le queda a la persona.`;
      }
    }
    return null;
  });

  readonly observacionObligatoria = computed(() => this.exceso() > 0 || this.legalizando());

  readonly errorObservacion = computed<string | null>(() => {
    if (!this.observacionObligatoria()) return null;
    if (this.observacion().trim().length >= 5) return null;
    return this.legalizando()
      ? 'Cuenta qué se entregó y por qué no se marcó a tiempo (mínimo 5 letras).'
      : 'Explica por qué la compra superó lo autorizado (mínimo 5 letras).';
  });

  /** La búsqueda dio un bono vencido y el servidor dice que quien consulta puede registrar su entrega tardía. */
  readonly puedeLegalizarBusqueda = computed(() => {
    const e = this.errorBusqueda();
    return !!e && (e.codigo === 'VENCIDA' || e.codigo === 'ANULADA') && e.datos?.['puede_legalizar'] === true;
  });

  readonly puedeEjecutar = computed(() =>
    !!this.detalle() && !this.ejecutando() && !this.comprobando() && !this.sinResolver() && !this.comprobadoCerrado()
    && this.valor() !== null && !this.errorValor() && !this.errorObservacion() && !this.faltaEntrega());

  /** Sin respuesta del servidor no es «no se ejecutó»: no se sabe. (Reintentar es seguro: un bono ya ejecutado responde 409.) */
  readonly tituloRechazo = computed(() =>
    esResultadoIncierto(this.rechazo()) ? 'No se sabe si quedó ejecutado' : this.titulo(this.rechazo(), 'No se ejecutó'));
  readonly tituloErrorBusqueda = computed(() => {
    const e = this.errorBusqueda();
    if (e?.estado === 404 && !(e.codigo && TITULOS[e.codigo])) return 'No existe una autorización con ese número';
    return this.titulo(e, 'No se pudo consultar la autorización');
  });

  /** Máximo que el servidor devolvió junto al rechazo `EXCESO_SUPERA_CUPO`, para usarlo de un toque. */
  /** Reglas incumplidas que acompañan al 409 `RECHAZADA_POR_REGLAS` (exceso que el motor no deja pasar). */
  readonly reglasDelRechazo = computed<{ codigo: string; nombre: string; mensaje: string | null }[]>(() => {
    const reglas = this.rechazo()?.datos?.['reglas_incumplidas'];
    return Array.isArray(reglas) ? reglas : [];
  });

  readonly maximoDelRechazo = computed(() => {
    const max = Number(this.rechazo()?.datos?.['maximo_ejecutable']);
    return Number.isFinite(max) && max > 0 ? max : null;
  });

  constructor() {
    this.cargarPendientes();

    // El cursor empieza en el número de autorización: es lo primero que se digita.
    afterNextRender(() => this.campoCodigo()?.nativeElement.focus());

    // Al cargar una autorización, el cursor va directo al valor real (vacío: hay que digitarlo).
    effect(() => {
      const campo = this.campoValor();
      if (campo && this.enfocarValorPendiente) {
        this.enfocarValorPendiente = false;
        campo.nativeElement.focus();
        campo.nativeElement.select();
      }
    });

    effect(() => {
      const boton = this.botonOtro();
      if (boton && this.enfocarOtroPendiente) {
        this.enfocarOtroPendiente = false;
        boton.nativeElement.focus();
      }
    });
  }

  // ── Buscar una autorización ───────────────────────────────────────────────────────────────────

  buscarPorCodigo(evento?: Event): void {
    evento?.preventDefault();
    const codigo = this.codigoTexto().trim();
    if (!codigo) {
      this.campoCodigo()?.nativeElement.focus();
      return;
    }
    this.cargar(codigo);
  }

  /** Desde la lista: se vuelve a pedir al servidor, que es quien sabe si sigue pendiente. */
  elegirPendiente(a: AutorizacionPendiente): void {
    if (this.enVuelo()) return;
    this.codigoTexto.set(a.codigo_autorizacion);
    this.cargar(a.codigo_autorizacion);
  }

  /**
   * «Registrar entrega tardía»: arma el formulario con lo que el servidor contó del bono vencido en su 409
   * (`autorizacion`, si lo manda) y deja escribir el valor real y la observación. Nada se calcula aquí: el
   * servidor vuelve a decidir al recibir el envío.
   */
  iniciarLegalizacion(): void {
    const e = this.errorBusqueda();
    if (!e || !this.puedeLegalizarBusqueda() || this.enVuelo()) return;
    const a: Record<string, any> = e.datos?.['autorizacion'] && typeof e.datos['autorizacion'] === 'object'
      ? e.datos['autorizacion'] : {};
    const codigo = String(a['codigo_autorizacion'] ?? this.codigoTexto()).trim();
    if (!codigo) return;
    const monto = Number(a['monto_autorizado']);
    const montoConocido = Number.isFinite(monto) && monto > 0 ? monto : 0;
    const documento = String(a['numero_documento'] ?? '').trim();
    this.claveDeEnvio.olvidar();
    this.limpiarEjecucion();
    this.hecha.set(null);
    this.errorBusqueda.set(null);
    this.legalizando.set(true);
    this.enfocarValorPendiente = true;
    this.detalle.set({
      autorizacion: {
        id: Number(a['id']) || 0,
        codigo_autorizacion: codigo,
        numero_documento: documento,
        nombre: a['nombre'] ?? null,
        monto_autorizado: montoConocido,
        cuotas: a['cuotas'] ?? null,
        autorizado_en: a['autorizado_en'] ?? e.datos?.['autorizado_en'] ?? null,
        autorizado_por: a['autorizado_por'] ?? null,
        sede_autorizacion: a['sede_autorizacion'] ?? null,
        vence_en: e.datos?.['vence_en'] ?? null,
        dias_para_vencer: null,
        observacion: a['observacion'] ?? null,
        creada_en_escritorio: a['creada_en_escritorio'] ?? null,
        estado: e.codigo === 'ANULADA' ? 'ANULADA' : 'VENCIDA',
      },
      persona: { nombre: a['nombre'] ?? null, numero_documento: documento, temporal: a['temporal'] ?? null },
      cupo_disponible: null,
      // Por encima de lo autorizado no se legaliza desde aquí: el sobrante o la diferencia se tratan aparte.
      permite_exceso: false,
      maximo_ejecutable: montoConocido || null,
      puede_exceder_cupo: false,
    });
  }

  /**
   * Desde la lista de vencidos: se vuelve a preguntar al servidor por ese bono. Si sigue vencido y quien
   * consulta puede registrar la entrega tardía, se abre ese formulario de una vez; si no, se ve su mensaje.
   */
  elegirVencida(a: AutorizacionPendiente): void {
    if (this.enVuelo()) return;
    this.codigoTexto.set(a.codigo_autorizacion);
    this.cargar(a.codigo_autorizacion, true);
  }

  private cargar(codigo: string, legalizarSiSePuede = false): void {
    // Con una ejecución en vuelo (o sin saber cómo quedó) no se cambia de bono.
    if (this.enVuelo()) return;
    this.legalizando.set(false);
    this.claveDeEnvio.olvidar();
    const turno = ++this.turnoDetalle;
    this.buscando.set(true);
    this.errorBusqueda.set(null);
    this.detalle.set(null);
    this.hecha.set(null);
    this.entregaHecha.set(null);
    this.limpiarEjecucion();
    this.api.autorizacionParaEjecutar(codigo).subscribe({
      next: d => {
        if (turno !== this.turnoDetalle) return;
        this.buscando.set(false);
        // El valor real NO viene puesto: precargar lo autorizado dejaba ejecutar el total con dos Enter
        // seguidos, sin mirar la factura. Si de verdad fue el total, hay un botón para decirlo.
        this.enfocarValorPendiente = true;
        this.detalle.set(d);
      },
      error: e => {
        if (turno !== this.turnoDetalle) return;
        this.buscando.set(false);
        this.errorBusqueda.set(leerErrorApi(e, 'No se pudo consultar la autorización. Inténtalo de nuevo.'));
        if (legalizarSiSePuede && this.puedeLegalizarBusqueda()) {
          this.iniciarLegalizacion();
          return;
        }
        this.campoCodigo()?.nativeElement.select();
      },
    });
  }

  private limpiarEjecucion(): void {
    this.comprobado.set(null);
    this.comprobando.set(false);
    this.valorTexto.set('');
    this.observacion.set('');
    this.factura.set('');
    this.intentado.set(false);
    this.rechazo.set(null);
    this.entregaPendiente.set(null);
  }

  /** Hay un envío sin terminar: la pantalla no se abandona hasta ver su resultado (guarda de la ruta). */
  enVuelo(): boolean {
    return this.ejecutando() || this.comprobando() || this.sinResolver();
  }

  /**
   * R4-T7 b / R4-T8: un bono que ya estaba ejecutado (lo dijo el 409 `YA_EJECUTADA`) se puede firmar después y registrar
   * quién lo recibió, con su carta. Necesita el id que trae el 409 (servidor nuevo); sin él no se ofrece.
   */
  readonly idYaEjecutada = (e: ErrorApi | null): number | null => {
    if (!e || e.codigo !== 'YA_EJECUTADA') return null;
    const id = Number(e.datos?.['id'] ?? e.datos?.['transaccion_id']);
    return Number.isFinite(id) && id > 0 ? id : null;
  };

  firmarYaEjecutada(e: ErrorApi | null): void {
    const id = this.idYaEjecutada(e);
    if (!id) return;
    const datos = e?.datos ?? {};
    const texto = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));
    const aut = texto(datos['codigo_autorizacion']) ?? (this.codigoTexto().trim().toUpperCase() || null);
    abrirDialogoFirma(this.dialogo, {
      transaccionId: id, estado: 'EJECUTADA',
      bono: {
        codigo_autorizacion: aut,
        codigo_ejecucion: codigoEjecucion(aut, texto(datos['codigo_ejecucion'])) ?? codigoEjecucionDe(aut), tipo: 'Bono de mercado',
        valor: Number(datos['monto_ejecutado']) || null, cuotas: null,
        trabajador_nombre: texto(datos['nombre']), trabajador_documento: texto(datos['numero_documento']),
      },
    });
  }

  /** Suelta lo que hay y deja el cursor en el número, para el siguiente bono. */
  otro(): void {
    if (this.enVuelo()) return;
    this.legalizando.set(false);
    this.hechaLegalizada.set(false);
    this.claveDeEnvio.olvidar();
    this.turnoDetalle++;
    this.buscando.set(false);
    this.detalle.set(null);
    this.hecha.set(null);
    this.hechaDe.set(null);
    this.entregaHecha.set(null);
    this.errorBusqueda.set(null);
    this.codigoTexto.set('');
    this.limpiarEjecucion();
    const campo = this.campoCodigo()?.nativeElement;
    if (campo) { campo.value = ''; campo.focus(); }
  }

  // ── Ejecutar ──────────────────────────────────────────────────────────────────────────────────

  /** Mientras se teclea el campo NO se reescribe (regla de montos en `utiles/formato.ts`). */
  alEscribirValor(campo: HTMLInputElement): void {
    // Con el formulario bloqueado (envío en vuelo o en duda) lo que se ve tiene que seguir siendo lo enviado.
    if (this.enVuelo()) { campo.value = this.valorTexto(); return; }
    this.valorTexto.set(campo.value);
    this.rechazo.set(null);
  }

  alEntrarAlValor(campo: HTMLInputElement): void {
    // Se lee la SEÑAL, no el campo: un atajo acaba de poner el valor y el campo puede no estar repintado.
    const crudo = montoAlEntrar(this.valorTexto());
    campo.value = crudo;
    this.valorTexto.set(crudo);
  }

  alSalirDelValor(campo: HTMLInputElement): void {
    const formateado = montoAlSalir(this.valorTexto());
    campo.value = formateado;
    this.valorTexto.set(formateado);
  }

  ponerValor(valor: number): void {
    if (this.enVuelo()) return;
    const texto = conMiles(valor);
    this.valorTexto.set(texto);
    // El campo se escribe YA: el foco de abajo dispara `alEntrarAlValor` en el acto, antes de repintar.
    const campo = this.campoValor()?.nativeElement;
    if (campo) campo.value = texto;
    this.rechazo.set(null);
    campo?.focus();
  }

  async ejecutar(evento?: Event): Promise<void> {
    evento?.preventDefault();
    if (this.ocupado) return;
    this.intentado.set(true);
    const detalle = this.detalle();
    const valor = this.valor();
    if (!detalle || valor === null || !this.puedeEjecutar()) {
      if (valor === null || this.errorValor()) this.campoValor()?.nativeElement.focus();
      else if (this.errorObservacion()) this.campoObservacion()?.nativeElement.focus();
      return;
    }

    this.ocupado = true;
    this.ejecutando.set(true);
    this.rechazo.set(null);
    this.comprobado.set(null);
    try {
      // Mientras conviven los dos programas, un bono del escritorio ejecutado aquí sigue «pendiente» allá.
      if (detalle.autorizacion.creada_en_escritorio && !(await this.confirmarBonoDelEscritorio())) return;

      const sede = await this.sedeScope.oficinaParaRegistrar({
        sugerida: detalle.autorizacion.sede_autorizacion, que: 'donde se entrega el mercado',
      });
      if (!sede && this.sedeScope.trabajaDesdeTransversal()) return;

      const legalizar = this.legalizando();
      const solicitud: SolicitudEjecucion = {
        codigo_autorizacion: detalle.autorizacion.codigo_autorizacion,
        valor_real: valor,
        observacion: this.observacion().trim() || null,
        numero_factura: this.factura().trim() || null,
        sede: sede || null,
        ...(legalizar ? { legalizar_vencida: true } : {}),
        clave_idempotencia: this.claveDeEnvio.para({
          codigo: detalle.autorizacion.codigo_autorizacion, valor, observacion: this.observacion().trim(), factura: this.factura().trim(),
          sede: sede || null, ...(legalizar ? { legalizar: true } : {}),
        }),
      };
      const hecha = await firstValueFrom(this.api.ejecutar(solicitud));
      // Un 2xx solo es «hecho» si el cuerpo lo dice Y cuadra con lo enviado (código y valor); si no, es incierto.
      if (!esEjecucionRealizada(hecha, solicitud)) throw new RespuestaInesperada();
      this.claveDeEnvio.olvidar();
      this.hechaDe.set({
        codigo: detalle.autorizacion.codigo_autorizacion,
        nombre: detalle.persona?.nombre ?? detalle.autorizacion.nombre,
        documento: detalle.persona?.numero_documento ?? detalle.autorizacion.numero_documento,
      });
      this.enfocarOtroPendiente = true;
      // Lo dice el servidor: con la marca y el bono aún vigente, fue una ejecución normal.
      this.hechaLegalizada.set(hecha.legalizacion_tardia === true);
      this.legalizando.set(false);
      // R4-T7 d / R4-T8: lo llenado en «¿Quién recibe el bono?» se registra en el resultado, ya con el bono ejecutado.
      this.entregaHecha.set(this.entregaPendiente() ?? { recibe: 'TITULAR', carne_revisado: false });
      this.hecha.set(hecha);
      this.detalle.set(null);
      this.codigoTexto.set('');
      this.cargarPendientes();
      this.operacionHecha.emit();
    } catch (e) {
      const error = leerErrorDeEscritura(e, 'No se pudo ejecutar el bono. Inténtalo de nuevo.');
      this.rechazo.set(error);
      // Resultado incierto: se vuelve a preguntar por ESE bono. Si ya quedó ejecutado, el servidor lo dice
      // (409) y la pantalla lo muestra; si sigue pendiente, se puede reintentar con la misma clave.
      if (esResultadoIncierto(error)) this.comprobarTrasIncierto(detalle.autorizacion.codigo_autorizacion);
      if (error.codigo === 'CLAVE_IDEMPOTENCIA_REUTILIZADA') {
        // Con esa clave el servidor ya tiene una operación: se pregunta cómo quedó ESE bono antes de seguir,
        // y el próximo envío (si sigue pendiente) es otra operación, con clave nueva.
        this.claveDeEnvio.olvidar();
        this.comprobarTrasIncierto(detalle.autorizacion.codigo_autorizacion);
      }
      // Si ya no está pendiente (o no se sabe si quedó hecha), la lista se vuelve a pedir.
      if (error.codigo === 'YA_EJECUTADA' || error.codigo === 'ANULADA' || error.codigo === 'VENCIDA' || !error.codigo) {
        this.cargarPendientes();
      }
    } finally {
      this.ocupado = false;
      this.ejecutando.set(false);
    }
  }

  /** Tras un envío sin respuesta clara: el estado real del bono lo dice el servidor, no la memoria de la pantalla. */
  readonly comprobando = signal(false);
  /** Lo que se supo al comprobar un envío incierto (`YA_EJECUTADA` = sí quedó hecho). */
  readonly comprobado = signal<ErrorApi | 'PENDIENTE' | null>(null);

  /** El último envío terminó sin respuesta clara. */
  readonly incierta = computed(() => esResultadoIncierto(this.rechazo()));

  /**
   * Incierto y todavía sin una respuesta del servidor sobre ese bono (no se ha comprobado, o la
   * comprobación tampoco tuvo respuesta): no se reintenta ni se suelta el bono a ciegas.
   */
  readonly sinResolver = computed(() => {
    if (!this.incierta()) return false;
    const c = this.comprobado();
    return c === null || (c !== 'PENDIENTE' && esResultadoIncierto(c));
  });

  /** La comprobación dijo que ese bono ya no se puede ejecutar (ya ejecutado, anulado, vencido…). */
  readonly comprobadoCerrado = computed(() => {
    const c = this.comprobado();
    return !!c && c !== 'PENDIENTE' && !!c.codigo;
  });

  /** Vuelve a preguntar por el bono del envío incierto (si la primera comprobación tampoco tuvo respuesta). */
  volverAComprobar(): void {
    const d = this.detalle();
    if (!d || this.comprobando()) return;
    this.comprobarTrasIncierto(d.autorizacion.codigo_autorizacion);
  }

  private comprobarTrasIncierto(codigo: string): void {
    this.comprobando.set(true);
    this.comprobado.set(null);
    this.api.autorizacionParaEjecutar(codigo).subscribe({
      next: () => { this.comprobando.set(false); this.comprobado.set('PENDIENTE'); },
      error: e => {
        this.comprobando.set(false);
        const error = leerErrorApi(e, 'No se pudo comprobar el estado del bono.');
        // Registrando una entrega tardía, que el bono SIGA vencido (y legalizable) quiere decir que no quedó
        // registrada: se puede reintentar con la misma clave. Ya ejecutado = sí quedó.
        const sigueVencido = this.legalizando() && (error.codigo === 'VENCIDA' || error.codigo === 'ANULADA')
          && error.datos?.['puede_legalizar'] !== undefined;
        this.comprobado.set(sigueVencido ? 'PENDIENTE' : error);
      },
    });
  }

  // ── Lista de autorizados sin ejecutar ─────────────────────────────────────────────────────────

  cargarPendientes(): void {
    const turno = ++this.turnoPendientes;
    this.consultaPendientes?.unsubscribe();
    this.cargandoPendientes.set(true);
    this.errorPendientes.set(null);
    this.consultaPendientes = this.api.pendientesDeEjecucion({
      mias: this.soloMios() || null, q: this.filtro, pagina: this.pagina(), por_pagina: this.porPagina(),
    }).subscribe({
      next: r => {
        if (turno !== this.turnoPendientes) return;
        this.pendientes.set(r?.items ?? []);
        this.total.set(r?.total ?? 0);
        this.rango.set({ desde: r?.desde ?? null, hasta: r?.hasta ?? null });
        this.cargandoPendientes.set(false);
        const entiende = !!r && typeof r === 'object' && ('mias' in r || 'vigencia' in r || 'plazo_dias' in r);
        this.filtrosDelServidor.set(entiende);
        const plazo = Number(r?.plazo_dias);
        this.plazoDias.set(Number.isFinite(plazo) && plazo > 0 ? plazo : null);
        if (entiende) this.cargarVencidas();
      },
      error: e => {
        if (turno !== this.turnoPendientes) return;
        this.pendientes.set([]);
        this.total.set(0);
        this.cargandoPendientes.set(false);
        this.errorPendientes.set(leerErrorApi(e, 'No se pudo cargar la lista de autorizados sin ejecutar.').mensaje);
      },
    });
  }

  /** «Todos» o «solo los que autoricé yo»: vale para las dos listas. */
  elegirSoloMios(solo: boolean): void {
    if (this.soloMios() === solo) return;
    this.soloMios.set(solo);
    this.pagina.set(0);
    this.paginaVencidas.set(0);
    this.cargarPendientes();
  }

  /** Vencidos sin marcar (pendientes vencidas y anuladas por la caducidad), dentro del plazo de legalización. */
  cargarVencidas(): void {
    const turno = ++this.turnoVencidas;
    this.consultaVencidas?.unsubscribe();
    this.cargandoVencidas.set(true);
    this.errorVencidas.set(null);
    this.consultaVencidas = this.api.pendientesDeEjecucion({
      vigencia: 'VENCIDAS', mias: this.soloMios() || null, pagina: this.paginaVencidas(), por_pagina: this.porPaginaVencidas(),
    }).subscribe({
      next: r => {
        if (turno !== this.turnoVencidas) return;
        this.vencidas.set(r?.items ?? []);
        this.totalVencidas.set(r?.total ?? 0);
        this.cargandoVencidas.set(false);
      },
      error: e => {
        if (turno !== this.turnoVencidas) return;
        this.vencidas.set([]);
        this.totalVencidas.set(0);
        this.cargandoVencidas.set(false);
        this.errorVencidas.set(leerErrorApi(e, 'No se pudo cargar la lista de vencidos sin marcar.').mensaje);
      },
    });
  }

  paginarVencidas(cambio: { pagina: number; porPagina: number }): void {
    this.paginaVencidas.set(cambio.pagina);
    this.porPaginaVencidas.set(cambio.porPagina);
    this.cargarVencidas();
  }

  paginar(cambio: { pagina: number; porPagina: number }): void {
    this.pagina.set(cambio.pagina);
    this.porPagina.set(cambio.porPagina);
    this.cargarPendientes();
  }

  buscarEnLista(texto: string): void {
    this.filtro = (texto ?? '').trim();
    this.pagina.set(0);
    this.cargarPendientes();
  }

  private async confirmarBonoDelEscritorio(): Promise<boolean> {
    const r = await Swal.fire({
      icon: 'warning',
      title: 'Bono autorizado en el escritorio',
      text: AVISO_BONO_DEL_ESCRITORIO,
      showCancelButton: true,
      confirmButtonText: 'Sí, ejecutar aquí',
      cancelButtonText: 'Volver',
    });
    return r.isConfirmed === true;
  }

  private textoVence(a: AutorizacionPendiente): string {
    const dias = a.dias_para_vencer;
    if (dias === null || dias === undefined) return fechaCorta(a.vence_en) || '—';
    if (dias <= 0) return 'Hoy';
    if (dias === 1) return 'Mañana';
    return `En ${dias} días`;
  }

  private titulo(e: ErrorApi | null, porDefecto: string): string {
    if (!e) return '';
    if (e.sinConexion) return 'Sin conexión';
    return (e.codigo && TITULOS[e.codigo]) || porDefecto;
  }
}
