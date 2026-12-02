import {
  ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, output, signal,
  viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Observable, Subscription, firstValueFrom, map, of, switchMap } from 'rxjs';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { CampoFecha } from '../../compartido/campo-fecha/campo-fecha';
import { AutorizacionesApi, PaginaCalamidad, PrestamoCalamidad } from '../servicios/autorizaciones-api';
import {
  ErrorApi, RespuestaInesperada, TITULO_OPERACION_OCUPADA, esResultadoIncierto, leerErrorApi, leerErrorDeEscritura,
} from '../utiles/errores';
import { etiquetaFormaPago } from '../utiles/etiquetas';
import { enfocarCampo } from '../utiles/foco';
import { diaBogota, fechaCorta, fechaHora, hoyBogota, pesos, sumarDias } from '../utiles/formato';

type EstadoGiro = 'PENDIENTE' | 'GIRADO';

/** Títulos de los rechazos del servidor; el detalle lo escribe el servidor. */
const TITULOS: Record<string, string> = {
  YA_GIRADO: 'Ese préstamo ya estaba girado',
  ANULADA: 'El préstamo está anulado',
  VENCIDA: 'La autorización está vencida',
  FECHA_INVALIDA: 'Revisa la fecha del giro',
  FECHA_GIRO_REQUERIDA: 'Falta la fecha del giro',
  OPERACION_OCUPADA: TITULO_OPERACION_OCUPADA,
};

/** Rechazos que dicen que el préstamo ya no está pendiente: la lista se vuelve a pedir. */
const YA_NO_PENDIENTE: readonly string[] = ['YA_GIRADO', 'ANULADA', 'VENCIDA'];

/** Rechazos que se corrigen en el campo de la fecha (el cursor va allá). */
const DE_LA_FECHA: readonly string[] = ['FECHA_INVALIDA', 'FECHA_GIRO_REQUERIDA'];

/** Lo que se le confirma a contabilidad después de marcar un giro. */
interface GiroConfirmado {
  codigo: string | null;
  nombre: string | null;
  monto: number;
  fecha: string | null;
  por: string | null;
  en: string | null;
  /** El servidor reconoció el mismo envío: ese giro ya estaba registrado y no se giró dos veces. */
  repetida: boolean;
}

/**
 * Lo que se supo al comprobar un giro con resultado incierto, PREGUNTANDO por ese préstamo:
 * `PENDIENTE` (sigue en pendientes: no quedó), `GIRADO` (aparece entre los girados: sí quedó),
 * `NINGUNO` (no está en ninguna de las dos listas: pudo anularse o vencer) o el error de la propia
 * comprobación.
 */
type Comprobacion = 'GIRADO' | 'PENDIENTE' | 'NINGUNO' | ErrorApi;

/** Un valor que vino de verdad en la respuesta (ni ausente ni `null`). */
function vino(valor: unknown): boolean {
  return valor !== null && valor !== undefined;
}

/**
 * Un 2xx de «marcar girado» solo vale como hecho si el cuerpo trae `ok: true` y, cuando los trae,
 * dice lo MISMO que se envió: el id (y el código) de ese préstamo y el giro en `GIRADO`. Lo que no
 * cuadre es un resultado incierto.
 */
function esGiroRegistrado(r: unknown, prestamo: PrestamoCalamidad): r is Record<string, any> {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
  const cuerpo = r as Record<string, unknown>;
  if (cuerpo['ok'] !== true) return false;
  if (vino(cuerpo['id']) && String(cuerpo['id']).trim() !== String(prestamo.id)) return false;
  if (vino(cuerpo['codigo_autorizacion']) && prestamo.codigo_autorizacion
      && String(cuerpo['codigo_autorizacion']).trim() !== prestamo.codigo_autorizacion.trim()) return false;
  const giro = cuerpo['giro'];
  if (vino(giro)) {
    if (typeof giro !== 'object' || Array.isArray(giro)) return false;
    const estado = (giro as Record<string, unknown>)['estado'];
    if (vino(estado) && String(estado).toUpperCase() !== 'GIRADO') return false;
  }
  return true;
}

/** La fila de ese préstamo en una lista de giros (por id), si está. */
function filaDe(pagina: PaginaCalamidad, prestamo: PrestamoCalamidad): PrestamoCalamidad | undefined {
  return pagina.items.find(p => p.id === prestamo.id);
}

function estaGirado(p: PrestamoCalamidad): boolean {
  return String(p.giro?.estado ?? '').toUpperCase() === 'GIRADO';
}

/** Una respuesta de la lista solo sirve para comprobar si trae la lista. */
function esPaginaDeGiros(r: unknown): r is PaginaCalamidad {
  return !!r && typeof r === 'object' && Array.isArray((r as Record<string, unknown>)['items']);
}

/**
 * Aprobación de giros: contabilidad marca como «girado» cada préstamo por calamidad autorizado
 * en el mostrador, con la fecha y la referencia del giro.
 *
 * Quién gira y cuándo lo registra el servidor con la sesión (nunca se manda desde aquí), y al
 * marcar el giro el préstamo queda ejecutado. No hay «deshacer» en la pantalla: un giro marcado
 * por error lo corrige tesorería.
 *
 * Marcar es una escritura que el servidor protege por estado (repetirla da 409 `YA_GIRADO`): si
 * no llega una respuesta clara, la pantalla NO dice «no se pudo», sino que recarga la lista y le
 * pregunta al servidor por ESE préstamo: si sigue pendiente y, si no, si aparece girado (que ya no
 * esté pendiente no prueba que se giró). Mientras el envío está en vuelo o sin comprobar no se
 * cambia de fila, de Pendientes/Girados ni de filtros (`enVuelo()`).
 *
 * Solo puede entrar quien tiene la capacidad de girar: si el servidor responde 403 se explica,
 * en vez de mostrar una tabla vacía que parecería «no hay nada por girar».
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-giros',
  standalone: true,
  imports: [MatIconModule, CampoFecha, ...TABLA_ESTANDAR],
  templateUrl: './giros.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../estilos/autorizaciones.css',
    './giros.css',
  ],
})
export class AprobacionGiros {

  private readonly api = inject(AutorizacionesApi);
  private readonly injector = inject(Injector);

  /** Se marcó un giro (aviso para la pantalla que contiene esta pestaña). */
  readonly operacionHecha = output<void>();
  private readonly formulario = viewChild<ElementRef<HTMLElement>>('formulario');
  /** El campo de fecha común envuelve su casilla: se lee su elemento y se enfoca lo de adentro (`enfocarCampo`). */
  private readonly campoFecha = viewChild('campoFecha', { read: ElementRef });
  private readonly campoReferencia = viewChild<ElementRef<HTMLInputElement>>('campoReferencia');

  readonly pesos = pesos;
  readonly fechaCorta = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly etiquetaFormaPago = etiquetaFormaPago;

  // ── Lista ─────────────────────────────────────────────────────────────────────────────────────
  readonly estado = signal<EstadoGiro>('PENDIENTE');
  readonly desde = signal('');
  readonly hasta = signal('');
  readonly filas = signal<PrestamoCalamidad[]>([]);
  readonly total = signal(0);
  readonly pagina = signal(0);
  readonly porPagina = signal(50);
  readonly cargando = signal(false);
  readonly error = signal<ErrorApi | null>(null);
  /** El servidor dijo 403: este usuario no aprueba giros. */
  readonly sinPermiso = computed(() => this.error()?.sinPermiso === true);
  /** Alguna fila llegó con la cuenta enmascarada (`••••1234`): quien mira no gira ni administra. */
  readonly hayDatosOcultos = computed(() => this.filas().some(p => p.datos_pago?.completo === false));
  private q = '';
  private turno = 0;
  private peticion: Subscription | null = null;

  readonly errorRango = computed<string | null>(() => {
    const desde = this.desde();
    const hasta = this.hasta();
    return desde && hasta && desde > hasta ? 'La fecha inicial no puede ser posterior a la final.' : null;
  });

  // ── Marcar girado ─────────────────────────────────────────────────────────────────────────────
  /** Préstamo que se está marcando (abre el formulario). */
  readonly elegido = signal<PrestamoCalamidad | null>(null);
  /** Rango de días que aplicó el servidor (los girados se acotan a los últimos 30 si no se dan fechas). */
  readonly rango = signal<{ desde: string | null; hasta: string | null }>({ desde: null, hasta: null });
  readonly hoy = signal(hoyBogota());
  readonly fechaGiro = signal(hoyBogota());
  readonly referencia = signal('');
  readonly observacion = signal('');
  readonly intentado = signal(false);
  readonly girando = signal(false);
  readonly rechazo = signal<ErrorApi | null>(null);
  readonly confirmado = signal<GiroConfirmado | null>(null);
  /** Préstamo del último envío, capturado ANTES del POST: su resultado (o su duda) es de él y de nadie más. */
  readonly enviado = signal<PrestamoCalamidad | null>(null);
  /** Cerrojo síncrono contra el doble clic y el Enter repetido. */
  private ocupado = false;
  private enfocarFormularioPendiente = false;

  // ── Resultado incierto ────────────────────────────────────────────────────────────────────────
  /** Se está preguntando al servidor si el préstamo del envío incierto sigue pendiente. */
  readonly comprobando = signal(false);
  readonly comprobado = signal<Comprobacion | null>(null);
  private peticionComprobacion: Subscription | null = null;

  /** El último envío terminó sin respuesta clara (sin red, 5xx, 2xx sin cuerpo): pudo quedar o no. */
  readonly incierta = computed(() => esResultadoIncierto(this.rechazo()));

  /**
   * Incierto y todavía sin respuesta del servidor sobre ese préstamo (no se ha comprobado, o la
   * comprobación tampoco tuvo respuesta): no se suelta el préstamo ni se reintenta a ciegas.
   */
  readonly sinResolver = computed(() => {
    if (!this.incierta()) return false;
    const c = this.comprobado();
    return c === null || (typeof c === 'object' && esResultadoIncierto(c));
  });

  /** La comprobación dijo que sí quedó girado: no hay nada más que marcar en ese préstamo. */
  readonly comprobadoGirado = computed(() => this.incierta() && this.comprobado() === 'GIRADO');

  /**
   * La comprobación no lo encontró ni pendiente ni girado (pudo anularse o vencer): no se reintenta
   * desde aquí; hay que revisarlo antes de seguir.
   */
  readonly comprobadoNinguno = computed(() => this.incierta() && this.comprobado() === 'NINGUNO');

  /** El error de la comprobación (si la comprobación misma falló). */
  readonly errorComprobacion = computed<ErrorApi | null>(() => {
    const c = this.comprobado();
    return c !== null && typeof c === 'object' ? c : null;
  });

  /** Con un giro en vuelo o sin comprobar no se toca nada: ni otra fila, ni filtros, ni Cancelar. */
  readonly bloqueada = computed(() => this.girando() || this.comprobando() || this.sinResolver());

  readonly errorFecha = computed<string | null>(() => {
    const fecha = this.fechaGiro();
    if (!fecha) return 'Elige la fecha en que se hizo el giro.';
    if (fecha > this.hoy()) return 'La fecha del giro no puede ser futura.';
    return null;
  });

  readonly puedeMarcar = computed(() =>
    !!this.elegido() && !this.bloqueada() && !this.comprobadoGirado() && !this.comprobadoNinguno() && !this.errorFecha());

  readonly tituloRechazo = computed(() => {
    const r = this.rechazo();
    if (!r) return '';
    // Sin respuesta clara no es «no se marcó»: no se sabe.
    if (esResultadoIncierto(r)) return 'No sabemos si el giro quedó registrado';
    return (r.codigo && TITULOS[r.codigo]) || 'No se marcó el giro';
  });

  // ── Tabla ─────────────────────────────────────────────────────────────────────────────────────

  private readonly columnasBase: ColumnaTabla<PrestamoCalamidad>[] = [
    { id: 'codigo', header: 'Código', ordenable: false, filtrable: false, tarjeta: 'subtitulo',
      valor: p => p.codigo_autorizacion ?? '' },
    { id: 'documento', header: 'Cédula', ordenable: false, filtrable: false, tarjeta: 'meta',
      valor: p => p.numero_documento },
    { id: 'nombre', header: 'Nombre', ordenable: false, filtrable: false, tarjeta: 'titulo', minAncho: '180px',
      valor: p => p.nombre ?? '' },
    { id: 'temporal', header: 'Temporal', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'meta',
      valor: p => p.temporal ?? '' },
    { id: 'monto', header: 'Valor', ordenable: false, filtrable: false, align: 'right', tarjeta: 'badge',
      valor: p => p.monto, formato: p => pesos(p.monto), copiaTexto: p => String(p.monto) },
    { id: 'cuotas', header: 'Cuotas', ordenable: false, filtrable: false, align: 'center', prioridad: 3, tarjeta: 'meta',
      valor: p => p.cuotas ?? '' },
    { id: 'forma_pago', header: 'Forma de pago', ordenable: false, filtrable: false, prioridad: 2, tarjeta: 'meta',
      valor: p => etiquetaFormaPago(p.forma_pago) },
    // Banco, cuenta y celular: lo que contabilidad necesita para hacer la transferencia.
    { id: 'datos_pago', header: 'Datos para el giro', ordenable: false, filtrable: false, tarjeta: 'cuerpo', minAncho: '160px',
      valor: p => p.datos_pago?.resumen ?? '' },
    { id: 'autorizado_en', header: 'Autorizado el', ordenable: false, filtrable: false, prioridad: 2, tarjeta: 'meta',
      valor: p => p.autorizado_en ?? '', formato: p => fechaHora(p.autorizado_en) || '—' },
    { id: 'autorizado_por', header: 'Autorizó', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'cuerpo',
      valor: p => p.autorizado_por ?? '' },
  ];

  private readonly columnasDelGiro: ColumnaTabla<PrestamoCalamidad>[] = [
    { id: 'fecha_giro', header: 'Fecha de giro', ordenable: false, filtrable: false, tarjeta: 'meta',
      valor: p => p.giro?.fecha_giro ?? '', formato: p => fechaCorta(p.giro?.fecha_giro) || '—' },
    // Quién giró y con qué referencia son lo que se viene a mirar aquí: siempre visibles.
    { id: 'girado_por', header: 'Giró', ordenable: false, filtrable: false, tarjeta: 'cuerpo',
      valor: p => p.giro?.girado_por ?? '' },
    { id: 'girado_en', header: 'Marcado el', ordenable: false, filtrable: false, prioridad: 2, tarjeta: 'meta',
      valor: p => p.giro?.girado_en ?? '', formato: p => fechaHora(p.giro?.girado_en) || '—' },
    { id: 'referencia', header: 'Referencia', ordenable: false, filtrable: false, tarjeta: 'cuerpo',
      valor: p => p.giro?.referencia ?? '' },
  ];

  /** En «Girados» se añade quién giró, cuándo y con qué referencia. */
  readonly columnas = computed(() =>
    this.estado() === 'GIRADO' ? [...this.columnasBase, ...this.columnasDelGiro] : this.columnasBase);

  readonly idFila = (p: PrestamoCalamidad) => p.id;

  constructor() {
    this.cargar();

    // Al abrir el formulario se lleva a la vista y el cursor va a la referencia (la fecha ya es hoy).
    effect(() => {
      const formulario = this.formulario();
      const referencia = this.campoReferencia();
      if (formulario && referencia && this.enfocarFormularioPendiente) {
        this.enfocarFormularioPendiente = false;
        formulario.nativeElement.scrollIntoView?.({ block: 'nearest' });
        referencia.nativeElement.focus();
      }
    });
  }

  /**
   * Hay un giro sin terminar o sin comprobar: la pantalla que contiene esta pestaña no deja
   * cambiar de pestaña ni salir hasta ver su resultado.
   */
  enVuelo(): boolean {
    return this.bloqueada();
  }

  // ── Lista ─────────────────────────────────────────────────────────────────────────────────────

  cambiarEstado(estado: EstadoGiro): void {
    if (this.estado() === estado || this.bloqueada()) return;
    this.estado.set(estado);
    this.pagina.set(0);
    this.cerrarFormulario();
    this.cargar();
  }

  aplicarFechas(evento?: Event): void {
    evento?.preventDefault();
    if (this.errorRango() || this.bloqueada()) return;
    this.pagina.set(0);
    this.cargar();
  }

  limpiarFechas(): void {
    if (this.bloqueada()) return;
    this.desde.set('');
    this.hasta.set('');
    this.pagina.set(0);
    this.cargar();
  }

  buscar(texto: string): void {
    if (this.bloqueada()) return;
    this.q = (texto ?? '').trim();
    this.pagina.set(0);
    this.cargar();
  }

  paginar(cambio: { pagina: number; porPagina: number }): void {
    if (this.bloqueada()) return;
    this.pagina.set(cambio.pagina);
    this.porPagina.set(cambio.porPagina);
    this.cargar();
  }

  cargar(): void {
    const turno = ++this.turno;
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = this.api.giros({
      estado: this.estado(), desde: this.desde(), hasta: this.hasta(), q: this.q,
      pagina: this.pagina(), por_pagina: this.porPagina(),
    }).subscribe({
      next: r => {
        if (turno !== this.turno) return;
        this.filas.set(r?.items ?? []);
        this.total.set(r?.total ?? 0);
        this.rango.set({ desde: r?.desde ?? null, hasta: r?.hasta ?? null });
        this.cargando.set(false);
      },
      error: e => {
        if (turno !== this.turno) return;
        this.filas.set([]);
        this.total.set(0);
        this.cargando.set(false);
        this.error.set(leerErrorApi(e, 'No se pudo cargar la lista de giros.'));
      },
    });
  }

  // ── Marcar girado ─────────────────────────────────────────────────────────────────────────────

  abrirFormulario(prestamo: PrestamoCalamidad): void {
    // Con un giro en vuelo o sin comprobar no se pasa a otra fila: el resultado que llegue es de la anterior.
    if (this.bloqueada()) return;
    const hoy = hoyBogota();
    this.hoy.set(hoy);
    this.fechaGiro.set(hoy);
    this.referencia.set('');
    this.observacion.set('');
    this.intentado.set(false);
    this.limpiarResultado();
    this.confirmado.set(null);
    this.enfocarFormularioPendiente = true;
    this.elegido.set(prestamo);
  }

  cerrarFormulario(): void {
    if (this.bloqueada()) return;
    this.elegido.set(null);
    this.intentado.set(false);
    this.limpiarResultado();
  }

  private limpiarResultado(): void {
    this.peticionComprobacion?.unsubscribe();
    this.peticionComprobacion = null;
    this.rechazo.set(null);
    this.comprobando.set(false);
    this.comprobado.set(null);
    this.enviado.set(null);
  }

  async marcar(evento?: Event): Promise<void> {
    evento?.preventDefault();
    if (this.ocupado) return;
    this.intentado.set(true);
    // El día se vuelve a leer: con la pantalla abierta desde ayer, «hoy» ya es otro.
    this.hoy.set(hoyBogota());
    const prestamo = this.elegido();
    if (!prestamo || !this.puedeMarcar()) {
      if (this.errorFecha()) enfocarCampo(this.campoFecha()?.nativeElement);
      return;
    }

    this.ocupado = true;
    this.girando.set(true);
    this.rechazo.set(null);
    this.comprobado.set(null);
    this.enviado.set(prestamo);
    const fecha = this.fechaGiro();
    try {
      const respuesta = await firstValueFrom(this.api.marcarGirado(prestamo.id, {
        fecha_giro: fecha,
        referencia: this.referencia().trim() || null,
        observacion: this.observacion().trim() || null,
      }));
      // Un 2xx solo es «girado» si el cuerpo lo dice y cuadra con el préstamo enviado: vacío, raro o
      // de otro préstamo es un resultado incierto.
      if (!esGiroRegistrado(respuesta, prestamo)) throw new RespuestaInesperada();
      // El contrato no fija la forma de la respuesta: se lee «quién y cuándo» donde venga.
      const giro: Record<string, any> = respuesta['giro'] && typeof respuesta['giro'] === 'object' ? respuesta['giro'] : respuesta;
      this.confirmado.set({
        codigo: prestamo.codigo_autorizacion,
        nombre: prestamo.nombre,
        monto: prestamo.monto,
        fecha: giro['fecha_giro'] ?? fecha,
        por: giro['girado_por'] ?? null,
        en: giro['girado_en'] ?? null,
        repetida: respuesta['repetida'] === true,
      });
      this.elegido.set(null);
      this.enviado.set(null);
      this.intentado.set(false);
      this.cargar();
      this.operacionHecha.emit();
    } catch (e) {
      const error = leerErrorDeEscritura(e, 'No se pudo marcar el giro. Inténtalo de nuevo.');
      // El rechazo (o la duda) es del préstamo que se envió: el formulario sigue en él.
      if (this.elegido()?.id !== prestamo.id) this.elegido.set(prestamo);
      this.rechazo.set(error);
      if (esResultadoIncierto(error)) {
        // No se sabe si quedó: la lista se recarga sola y se le pregunta al servidor por ESE préstamo.
        this.cargar();
        this.comprobarTrasIncierto(prestamo);
      } else {
        // Si ya no está pendiente (o el servidor no explicó el rechazo), la lista se vuelve a pedir.
        if (!error.codigo || YA_NO_PENDIENTE.includes(error.codigo)) this.cargar();
        if (error.codigo && DE_LA_FECHA.includes(error.codigo)) this.enfocarFechaTrasPintar();
      }
    } finally {
      this.ocupado = false;
      this.girando.set(false);
    }
  }

  /** El campo está apagado mientras el envío vuelve: el cursor va a la fecha cuando ya se pintó encendido. */
  private enfocarFechaTrasPintar(): void {
    afterNextRender(() => enfocarCampo(this.campoFecha()?.nativeElement), { injector: this.injector });
  }

  /**
   * La comprobación tampoco tuvo respuesta (o no lo encontró en ninguna lista): se vuelve a preguntar
   * (y se recarga la lista).
   */
  volverAComprobar(): void {
    const prestamo = this.enviado();
    if (!prestamo || this.comprobando() || !(this.sinResolver() || this.comprobadoNinguno())) return;
    this.cargar();
    this.comprobarTrasIncierto(prestamo);
  }

  /**
   * Tras un envío sin respuesta clara, el estado real lo dice el servidor, no la memoria de la
   * pantalla, y se PREGUNTA por ESE préstamo (por su código), en dos pasos:
   *  1. ¿Sigue en pendientes? (sin fechas: lo pendiente sale entero) → no quedó: se puede volver a
   *     intentar (y si en realidad sí quedó, el servidor responde 409 «ya estaba girado»).
   *  2. Si no sigue, eso NO prueba que se giró (pudo anularse o vencer): se busca entre los girados,
   *     desde el día en que se autorizó (sin fechas, el servidor solo mira los últimos 30 días).
   *     Si aparece, sí quedó girado; si tampoco, no se sabe qué pasó y hay que revisarlo.
   * Si cualquiera de las dos consultas falla, sigue sin comprobarse («Volver a comprobar»).
   */
  private comprobarTrasIncierto(prestamo: PrestamoCalamidad): void {
    this.peticionComprobacion?.unsubscribe();
    this.comprobando.set(true);
    this.comprobado.set(null);
    const q = prestamo.codigo_autorizacion || prestamo.numero_documento;
    const autorizadoEl = diaBogota(prestamo.autorizado_en);
    this.peticionComprobacion = this.api.giros({ estado: 'PENDIENTE', q, pagina: 0, por_pagina: 200 }).pipe(
      switchMap((pendientes): Observable<Comprobacion> => {
        // Una respuesta sin lista no dice nada: sigue sin comprobarse.
        if (!esPaginaDeGiros(pendientes)) throw new RespuestaInesperada();
        const pendiente = filaDe(pendientes, prestamo);
        if (pendiente && !estaGirado(pendiente)) return of<Comprobacion>('PENDIENTE');
        return this.api.giros({
          estado: 'GIRADO', q, desde: autorizadoEl ? sumarDias(autorizadoEl, -1) : null, pagina: 0, por_pagina: 200,
        }).pipe(map((girados): Comprobacion => {
          if (!esPaginaDeGiros(girados)) throw new RespuestaInesperada();
          const girado = filaDe(girados, prestamo);
          return girado && (!girado.giro?.estado || estaGirado(girado)) ? 'GIRADO' : 'NINGUNO';
        }));
      }),
    ).subscribe({
      next: resultado => {
        this.comprobando.set(false);
        this.comprobado.set(resultado);
        // Sí quedó: se avisa a la pantalla que contiene esta pestaña.
        if (resultado === 'GIRADO') this.operacionHecha.emit();
      },
      error: e => {
        this.comprobando.set(false);
        this.comprobado.set(leerErrorApi(e, 'No se pudo comprobar cómo quedó el giro de ese préstamo.'));
      },
    });
  }
}
