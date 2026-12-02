import { SelectionModel } from '@angular/cdk/collections';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, firstValueFrom } from 'rxjs';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { CampoFecha } from '../../../compartido/campo-fecha/campo-fecha';
import {
  AutorizacionesApi, BaseQuincena, PagoProgramados, PrestamoProgramado, QuincenaProgramados,
} from '../../servicios/autorizaciones-api';
import {
  ErrorApi, RespuestaInesperada, TITULO_OPERACION_OCUPADA, esResultadoIncierto, leerErrorApi, leerErrorApiDeDescarga,
  leerErrorDeEscritura,
} from '../../utiles/errores';
import { etiquetaEstado, tonoEstado } from '../../utiles/etiquetas';
import { conMiles, descargarBlob, fechaCorta, hoyBogota, pesos } from '../../utiles/formato';

/** Cómo se nombran los totales que puede mandar el servidor (se leen las claves que vengan). */
const ROTULOS_TOTALES: Record<string, string> = {
  cantidad: 'Préstamos',
  personas: 'Personas',
  monto: 'Total a pagar',
  monto_aprobado: 'Total aprobado',
  monto_total: 'Total a pagar',
  valor_cuota: 'Suma de cuotas',
  cuotas: 'Cuotas',
};

/** Títulos de los rechazos del pago; el detalle lo escribe el servidor. */
const TITULOS_PAGO: Record<string, string> = {
  NO_PAGABLES: 'Hay préstamos marcados que no se pueden pagar: no se pagó ninguno',
  FECHA_INVALIDA: 'La fecha de pago no es válida',
  FECHA_PAGO_REQUERIDA: 'Falta la fecha de pago',
  IDS_REQUERIDOS: 'No hay préstamos marcados',
  QUINCENA_INVALIDA: 'La quincena no es válida',
};

export const MENSAJE_SOLO_ADMINISTRA_BASE =
  'Solo quien administra tesorería puede descargar la base para nómina y marcar los préstamos como pagados. '
  + 'Tu usuario puede consultar la lista.';

export interface TotalDeBase {
  clave: string;
  rotulo: string;
  texto: string;
}

/**
 * Lo que se envió al marcar pagados, capturado ANTES del POST: el resultado queda atado a esto, y
 * el reintento tras una duda manda exactamente esto (no lo que haya marcado o escrito después).
 */
export interface EnvioDePago {
  quincena: string;
  ids: number[];
  cantidad: number;
  monto: number;
  fecha: string;
  observacion: string | null;
}

/**
 * Lo que se supo al comprobar un pago sin respuesta clara (el pago es todo o nada):
 *  - `NO_QUEDO`: los enviados siguen aprobados sin pagar;
 *  - `SI_QUEDO`: todos los enviados están pagados;
 *  - `OTRO_ESTADO`: no están ni todos aprobados ni todos pagados (alguien más los cambió);
 *  - `SIN_DATO`: no se pudo comprobar.
 */
export interface ComprobacionDePago {
  resultado: 'NO_QUEDO' | 'SI_QUEDO' | 'OTRO_ESTADO' | 'SIN_DATO';
  mensaje: string;
}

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
 * `POST /programados/pagar` responde `{ ok: true, quincena, pagados, cantidad, total_pagado }`. Solo
 * vale como «hecho» si trae `ok` y, cuando los manda, la quincena es la ENVIADA y la cantidad es el
 * número de ids enviados. Lo que no cuadre es un resultado incierto.
 */
export function esPagoHecho(
  r: unknown, enviado?: Pick<EnvioDePago, 'quincena' | 'ids'>,
): r is { ok: true; cantidad?: unknown; total_pagado?: unknown } {
  if (!r || typeof r !== 'object') return false;
  const p = r as { ok?: unknown; quincena?: unknown; cantidad?: unknown };
  if (p.ok !== true) return false;
  if (!enviado) return true;
  if (p.quincena !== undefined && (typeof p.quincena !== 'string' || p.quincena.trim() !== enviado.quincena)) return false;
  return cuadraNumero(p.cantidad, enviado.ids.length);
}

/** Máximo de filas por página que da el servidor: alcanza para comprobar un pago de una quincena. */
const POR_PAGINA_COMPROBACION = 200;

/**
 * Pestaña «Base de quincena»: los préstamos programados aprobados que se pagan en una quincena.
 * Es lo que se le reporta a nómina: se elige la quincena, se revisa la lista y sus totales, se
 * descarga el Excel y, cuando nómina paga, se marcan como pagados.
 *
 * Pagar nunca es «todos de un golpe»: se marcan las filas y al servidor viajan sus ids, uno por
 * uno. Solo cuentan las que siguen APROBADO en la lista de la quincena que se está mirando.
 *
 * Pagar está protegido por estado en el servidor (un pago repetido da 409 `NO_PAGABLES`). Si el
 * pago termina sin respuesta clara, la pestaña NO dice «no se marcaron»: consulta cómo quedaron
 * los préstamos enviados, dice lo que encontró y vuelve a pedir la base de esa quincena. Mientras
 * esa comprobación no dé un dato claro, la duda no se suelta: no se cambia de quincena, de filas
 * ni de pestaña, ni se sale de la pantalla. Sí se puede «Volver a comprobar» y, por la protección
 * del servidor, «Reintentar el mismo pago» (decisión del líder, 12-nov).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-programado-base-quincena',
  standalone: true,
  imports: [MatIconModule, CampoFecha, ...TABLA_ESTANDAR],
  templateUrl: './base-quincena.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../estilos/autorizaciones.css',
    '../prestamo-programado.css',
  ],
})
export class BaseQuincenaProgramados {

  private readonly api = inject(AutorizacionesApi);

  readonly pesos = pesos;
  readonly fechaCorta = fechaCorta;
  /** Hoy en Bogotá: la fecha de pago no puede pasar de aquí. */
  readonly hoy = hoyBogota;

  // ── Quincenas ─────────────────────────────────────────────────────────────────────────────────
  readonly quincenas = signal<QuincenaProgramados[]>([]);
  readonly cargandoQuincenas = signal(false);
  readonly errorQuincenas = signal<string | null>(null);
  /** Quincena que se está mirando (`YYYY-MM-DD`). */
  readonly quincena = signal('');

  // ── Base de la quincena ───────────────────────────────────────────────────────────────────────
  /** La base que llegó, con `quincena` = la que se PIDIÓ (las filas son de esa quincena y de ninguna otra). */
  readonly base = signal<BaseQuincena | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  private turno = 0;
  private consulta: Subscription | null = null;

  /** Lo marcado en la tabla. El modelo no es una señal: `marcados` lo refleja. */
  readonly seleccion = new SelectionModel<PrestamoProgramado>(true, []);
  readonly marcados = signal<PrestamoProgramado[]>([]);

  // ── Excel para nómina ─────────────────────────────────────────────────────────────────────────
  readonly descargando = signal(false);
  readonly errorExcel = signal<string | null>(null);

  // ── Marcar pagados ────────────────────────────────────────────────────────────────────────────
  readonly pagoAbierto = signal(false);
  readonly fechaPago = signal(hoyBogota());
  readonly observacionPago = signal('');
  readonly pagando = signal(false);
  readonly rechazoPago = signal<ErrorApi | null>(null);
  /** Con 409 `NO_PAGABLES` el servidor dice cuáles no se pueden pagar y por qué (no se pagó ninguno). */
  readonly rechazadosAlPagar = computed<{ id: number; codigo: string | null; motivo: string | null }[]>(() => {
    const lista = this.rechazoPago()?.datos?.['no_pagables'];
    return Array.isArray(lista) ? lista : [];
  });
  readonly hecho = signal<string | null>(null);

  // ── Pago sin respuesta clara ──────────────────────────────────────────────────────────────────
  readonly incierto = signal<{ error: ErrorApi; envio: EnvioDePago } | null>(null);
  readonly comprobando = signal(false);
  readonly comprobado = signal<ComprobacionDePago | null>(null);

  /** El servidor respondió 403 al Excel o al pago: en esta sesión se explica y no se insiste. */
  readonly sinPermiso = signal(false);
  readonly mensajeSinPermiso = MENSAJE_SOLO_ADMINISTRA_BASE;

  /** Cerrojo síncrono contra el doble clic. */
  private ocupado = false;

  readonly columnas: ColumnaTabla<PrestamoProgramado>[] = [
    { id: 'documento', header: 'Cédula', tarjeta: 'subtitulo', valor: f => f.numero_documento },
    { id: 'nombre', header: 'Nombre', tarjeta: 'titulo', minAncho: '180px', valor: f => f.nombre ?? '' },
    { id: 'temporal', header: 'Temporal', prioridad: 2, tarjeta: 'meta', valor: f => f.temporal ?? '' },
    { id: 'finca', header: 'Centro de costo', prioridad: 3, tarjeta: 'meta', valor: f => f.finca ?? '' },
    { id: 'monto', header: 'Monto', align: 'right', tarjeta: 'cuerpo',
      valor: f => f.monto, formato: f => pesos(f.monto), copiaTexto: f => String(f.monto) },
    { id: 'cuotas', header: 'Cuotas', align: 'center', prioridad: 2, tarjeta: 'meta', valor: f => f.cuotas },
    { id: 'valor_cuota', header: 'Valor cuota', align: 'right', prioridad: 2, tarjeta: 'meta',
      valor: f => f.valor_cuota ?? '', formato: f => f.valor_cuota === null || f.valor_cuota === undefined ? '—' : pesos(f.valor_cuota),
      copiaTexto: f => String(f.valor_cuota ?? '') },
    { id: 'codigo', header: 'Código', prioridad: 3, tarjeta: 'meta', valor: f => f.codigo },
    { id: 'estado', header: 'Estado', align: 'center', tarjeta: 'badge',
      valor: f => etiquetaEstado(f.estado), badge: f => ({ texto: etiquetaEstado(f.estado), tono: tonoEstado(f.estado) }) },
    { id: 'estudio', header: 'Aprobó', prioridad: 3, tarjeta: 'cuerpo', valor: f => f.estudiado_por ?? '' },
  ];

  readonly idFila = (f: PrestamoProgramado) => f.id;

  readonly filas = computed(() => this.base()?.items ?? []);
  private readonly idsDeLaLista = computed(() => new Set(this.filas().map(f => f.id)));

  /** Con un pago en vuelo, o comprobándose, no se toca el formulario ni se repite el pago. */
  readonly bloqueada = computed(() => this.pagando() || this.comprobando());

  /**
   * El último pago quedó sin respuesta clara y todavía no se sabe cómo quedó: se está comprobando
   * o la comprobación no dio un dato claro («sin dato»).
   */
  readonly dudaSinResolver = computed(() => {
    if (!this.incierto()) return false;
    const c = this.comprobado();
    return this.comprobando() || !c || c.resultado === 'SIN_DATO';
  });

  /**
   * Con un pago en vuelo o en duda la pestaña queda fija en esa quincena: ni otra quincena, ni
   * otras filas, ni otro pago. (Reintentar el MISMO pago sí se puede, salvo en vuelo.)
   */
  readonly fijada = computed(() => this.pagando() || this.dudaSinResolver());

  /** «Reintentar el mismo pago»: solo con la duda sin resolver y nada en vuelo. */
  readonly puedeReintentarPago = computed(() => this.dudaSinResolver() && !this.bloqueada());

  /**
   * De lo marcado, lo que sí se puede pagar: lo que sigue aprobado y está en la lista de la
   * quincena que se ve (una fila de otra quincena nunca viaja en el pago).
   */
  readonly pagables = computed(() => {
    const enLaLista = this.idsDeLaLista();
    return this.marcados().filter(f => f.estado === 'APROBADO' && enLaLista.has(f.id));
  });
  readonly noPagables = computed(() => this.marcados().length - this.pagables().length);
  readonly montoAPagar = computed(() => this.pagables().reduce((suma, f) => suma + (Number(f.monto) || 0), 0));

  /**
   * Totales de la quincena. Si el servidor los manda se muestran los suyos; si no, la cuenta de
   * lo que hay en la lista, dicho así para que nadie lo tome por el total oficial.
   */
  readonly totales = computed<{ delServidor: boolean; cifras: TotalDeBase[] }>(() => {
    const base = this.base();
    if (!base) return { delServidor: false, cifras: [] };
    const delServidor = Object.entries(base.totales ?? {})
      .filter(([, valor]) => valor !== null && valor !== undefined && Number.isFinite(Number(valor)));
    if (delServidor.length) {
      return {
        delServidor: true,
        cifras: delServidor.map(([clave, valor]) => ({
          clave,
          rotulo: ROTULOS_TOTALES[clave] ?? rotuloDeClave(clave),
          texto: esDinero(clave) ? pesos(valor) : conMiles(valor),
        })),
      };
    }
    const items = base.items ?? [];
    return {
      delServidor: false,
      cifras: [
        { clave: 'cantidad', rotulo: 'Préstamos de esta lista', texto: conMiles(items.length) },
        { clave: 'monto', rotulo: 'Suma de esta lista', texto: pesos(items.reduce((s, f) => s + (Number(f.monto) || 0), 0)) },
      ],
    };
  });

  /** La fecha de pago es un día ya ocurrido (el servidor rechaza una futura con 400 `FECHA_INVALIDA`). */
  readonly errorFechaPago = computed<string | null>(() => {
    const fecha = this.fechaPago();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return 'Indica la fecha en que se pagaron.';
    if (fecha > hoyBogota()) return 'La fecha de pago no puede ser futura: usa el día en que nómina pagó.';
    return null;
  });

  readonly errorDePago = computed<string | null>(() => {
    if (this.pagables().length === 0) return 'Marca en la tabla los préstamos aprobados que ya se pagaron.';
    return this.errorFechaPago();
  });

  readonly tituloRechazoPago = computed(() => {
    const r = this.rechazoPago();
    if (!r) return '';
    if (r.codigo === 'OPERACION_OCUPADA') return TITULO_OPERACION_OCUPADA;
    return (r.codigo && TITULOS_PAGO[r.codigo]) || 'No se marcaron como pagados';
  });

  constructor() {
    this.seleccion.changed.pipe(takeUntilDestroyed()).subscribe(() => {
      // Mientras llega la base no se marca nada: las filas que se ven aún pueden ser de antes.
      if (this.cargando() && this.seleccion.selected.length) {
        this.seleccion.clear();
        return;
      }
      this.marcados.set([...this.seleccion.selected]);
      if (this.seleccion.selected.length === 0) this.pagoAbierto.set(false);
    });
    this.cargarQuincenas(true);
  }

  /**
   * Hay un pago enviado sin respuesta, o en duda (comprobándose o «sin dato»): no se cambia de
   * pestaña ni de pantalla. Se suelta cuando una comprobación da un dato claro o cuando un pago
   * (también el reintento) termina con respuesta clara.
   */
  enVuelo(): boolean {
    return this.fijada();
  }

  // ── Quincenas ─────────────────────────────────────────────────────────────────────────────────

  /** Pide las quincenas; la primera vez elige la primera que devuelva el servidor. */
  cargarQuincenas(elegirPrimera = false): void {
    this.cargandoQuincenas.set(true);
    this.errorQuincenas.set(null);
    this.api.quincenasProgramados().subscribe({
      next: q => {
        const lista = Array.isArray(q) ? q : [];
        this.quincenas.set(lista);
        this.cargandoQuincenas.set(false);
        if (elegirPrimera && !this.quincena() && lista.length) this.elegirQuincena(lista[0].quincena);
      },
      error: e => {
        this.cargandoQuincenas.set(false);
        this.errorQuincenas.set(leerErrorApi(e, 'No se pudieron cargar las quincenas.').mensaje);
      },
    });
  }

  elegirQuincena(quincena: string): void {
    // Con un pago en vuelo (o en duda) no se cambia de quincena: su resultado es de la anterior.
    if (!quincena || this.fijada()) return;
    // Las filas de otra quincena no se quedan a la vista bajo el título de esta.
    if (quincena !== this.quincena()) this.base.set(null);
    this.quincena.set(quincena);
    this.hecho.set(null);
    this.errorExcel.set(null);
    this.incierto.set(null);
    this.comprobado.set(null);
    this.cargarBase();
  }

  // ── Base ──────────────────────────────────────────────────────────────────────────────────────

  cargarBase(): void {
    const quincena = this.quincena();
    if (!quincena) return;
    const turno = ++this.turno;
    this.consulta?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.soltarPago();
    this.seleccion.clear();
    this.consulta = this.api.baseDeQuincena(quincena).subscribe({
      next: base => {
        if (turno !== this.turno) return;
        // La selección se suelta también al LLEGAR los datos: nada marcado sobrevive a la recarga.
        this.seleccion.clear();
        this.base.set({ ...base, quincena, items: base?.items ?? [] });
        this.cargando.set(false);
      },
      error: e => {
        if (turno !== this.turno) return;
        this.seleccion.clear();
        this.base.set(null);
        this.cargando.set(false);
        this.error.set(leerErrorApi(e, 'No se pudo cargar la base de la quincena.').mensaje);
      },
    });
  }

  // ── Excel ─────────────────────────────────────────────────────────────────────────────────────

  async descargarExcel(): Promise<void> {
    const quincena = this.quincena();
    if (!quincena || this.descargando()) return;
    this.descargando.set(true);
    this.errorExcel.set(null);
    try {
      const blob = await firstValueFrom(this.api.baseDeQuincenaExcel(quincena));
      descargarBlob(blob, `prestamos-programados-quincena-${quincena}.xlsx`);
    } catch (e) {
      const error = await leerErrorApiDeDescarga(e, 'No se pudo descargar el Excel. Inténtalo de nuevo.');
      if (error.sinPermiso) this.sinPermiso.set(true);
      else this.errorExcel.set(error.mensaje);
    } finally {
      this.descargando.set(false);
    }
  }

  // ── Marcar pagados ────────────────────────────────────────────────────────────────────────────

  abrirPago(): void {
    // Con un pago en duda no se arma otro: si hay que repetirlo, es «Reintentar el mismo pago».
    if (this.sinPermiso() || this.cargando() || this.fijada() || this.pagables().length === 0) return;
    this.rechazoPago.set(null);
    this.hecho.set(null);
    this.fechaPago.set(hoyBogota());
    this.observacionPago.set('');
    this.pagoAbierto.set(true);
  }

  cerrarPago(): void {
    if (this.bloqueada()) return;
    this.soltarPago();
  }

  private soltarPago(): void {
    this.pagoAbierto.set(false);
    this.rechazoPago.set(null);
  }

  async pagar(evento?: Event): Promise<void> {
    evento?.preventDefault();
    if (this.ocupado || this.fijada() || this.comprobando() || this.cargando() || this.errorDePago()) return;
    // Se paga la quincena de las filas que se ven (la que se pidió), nunca otra.
    const quincena = this.base()?.quincena ?? null;
    const pagables = this.pagables();
    if (!quincena || quincena !== this.quincena() || pagables.length === 0) return;

    // Lo enviado se captura antes del POST: el resultado nunca se pinta bajo otra quincena.
    await this.enviarPago({
      quincena,
      ids: pagables.map(f => f.id),
      cantidad: pagables.length,
      monto: this.montoAPagar(),
      fecha: this.fechaPago(),
      observacion: this.observacionPago().trim() || null,
    });
  }

  /**
   * La comprobación no dio un dato claro: se repite EXACTAMENTE el pago que quedó en duda (misma
   * quincena, mismos ids, misma fecha y observación). Si el primero sí había quedado, el servidor lo
   * rechaza con 409 `NO_PAGABLES` y no paga dos veces.
   */
  async reintentarPago(): Promise<void> {
    const inc = this.incierto();
    if (!inc || this.ocupado || !this.puedeReintentarPago()) return;
    await this.enviarPago(inc.envio);
  }

  private async enviarPago(envio: EnvioDePago): Promise<void> {
    if (this.ocupado) return;
    this.ocupado = true;
    this.pagando.set(true);
    this.rechazoPago.set(null);
    this.hecho.set(null);
    this.incierto.set(null);
    this.comprobado.set(null);
    try {
      const pago: PagoProgramados = { quincena: envio.quincena, ids: envio.ids, fecha_pago: envio.fecha };
      if (envio.observacion) pago.observacion = envio.observacion;
      const respuesta = await firstValueFrom(this.api.pagarProgramados(pago));
      // Un 2xx solo es «hecho» si el cuerpo lo dice Y cuadra con lo enviado: si no, es un resultado incierto.
      if (!esPagoHecho(respuesta, envio)) throw new RespuestaInesperada();
      const cantidad = numeroFinito(respuesta.cantidad) ?? envio.cantidad;
      const total = numeroFinito(respuesta.total_pagado) ?? envio.monto;
      this.hecho.set(textoDePago(envio, cantidad, total));
      this.cargarBase();
      this.cargarQuincenas();
    } catch (e) {
      const error = leerErrorDeEscritura(e, 'No se pudieron marcar como pagados. Inténtalo de nuevo.');
      if (error.sinPermiso) {
        this.sinPermiso.set(true);
        this.soltarPago();
      } else if (esResultadoIncierto(error)) {
        // Sin respuesta clara NO es «no se marcaron»: se pregunta al servidor cómo quedaron los enviados.
        this.incierto.set({ error, envio });
        this.soltarPago();
        this.comprobarTrasIncierto();
      } else {
        this.rechazoPago.set(error);
      }
    } finally {
      this.ocupado = false;
      this.pagando.set(false);
    }
  }

  /**
   * Tras un pago incierto: se consultan los préstamos aprobados y pagados de ESA quincena y se mira
   * cómo quedaron los ids enviados. Después se vuelve a pedir la base de la quincena.
   */
  comprobarTrasIncierto(): void {
    const inc = this.incierto();
    if (!inc || this.comprobando()) return;
    const { envio } = inc;
    this.comprobando.set(true);
    this.comprobado.set(null);
    this.api.programados({
      quincena: envio.quincena, estado: 'APROBADO,PAGADO', pagina: 0, por_pagina: POR_PAGINA_COMPROBACION,
    }).subscribe({
      next: r => {
        const items = Array.isArray(r?.items) ? r.items : [];
        const comprobacion = comprobarPago(envio, items, Number(r?.total ?? items.length));
        this.comprobando.set(false);
        this.comprobado.set(comprobacion);
        this.cargarBase();
        if (comprobacion.resultado !== 'NO_QUEDO') this.cargarQuincenas();
      },
      error: e => {
        this.comprobando.set(false);
        this.comprobado.set({
          resultado: 'SIN_DATO',
          mensaje: `No se pudo comprobar: ${leerErrorApi(e, 'el servidor no respondió.').mensaje} `
            + 'Vuelve a comprobar, o reintenta el mismo pago: si ya había quedado, el sistema lo rechaza y no se paga dos veces.',
        });
      },
    });
  }
}

/** Compara cómo están ahora los préstamos enviados con cómo estaban al pagar (todos APROBADO). */
export function comprobarPago(envio: EnvioDePago, items: PrestamoProgramado[], total: number): ComprobacionDePago {
  const estados = new Map(items.map(f => [Number(f.id), String(f.estado ?? '').toUpperCase()]));
  const ahora = envio.ids.map(id => estados.get(id) ?? null);
  const enQuincena = `la quincena del ${fechaCorta(envio.quincena)}`;
  if (ahora.every(e => e === 'APROBADO')) {
    return {
      resultado: 'NO_QUEDO',
      mensaje: 'Comprobado: no quedó hecho, puedes volver a intentarlo. '
        + (envio.cantidad === 1
          ? `El préstamo sigue aprobado sin pagar en ${enQuincena}: vuelve a marcarlo.`
          : `Los ${envio.cantidad} préstamos siguen aprobados sin pagar en ${enQuincena}: vuelve a marcarlos.`),
    };
  }
  if (ahora.every(e => e === 'PAGADO')) {
    return { resultado: 'SI_QUEDO', mensaje: `Comprobado: sí quedó hecho. ${textoDePago(envio, envio.cantidad, envio.monto)}` };
  }
  if (ahora.some(e => e === null) && total > items.length) {
    return {
      resultado: 'SIN_DATO',
      mensaje: `No se pudo comprobar del todo: ${enQuincena} tiene más préstamos de los que caben en una consulta. `
        + 'Vuelve a comprobar, o reintenta el mismo pago: si ya había quedado, el sistema lo rechaza y no se paga dos veces.',
    };
  }
  const pagados = ahora.filter(e => e === 'PAGADO').length;
  const aprobados = ahora.filter(e => e === 'APROBADO').length;
  return {
    resultado: 'OTRO_ESTADO',
    mensaje: `Comprobado: de los ${envio.cantidad} enviados, ${pagados} aparecen pagados y ${aprobados} siguen aprobados; `
      + 'los demás cambiaron de estado. Revisa la lista antes de volver a intentarlo.',
  };
}

function textoDePago(envio: EnvioDePago, cantidad: number, total: number): string {
  return `Quincena del ${fechaCorta(envio.quincena)}: ${cantidad} `
    + `${cantidad === 1 ? 'préstamo quedó marcado como pagado' : 'préstamos quedaron marcados como pagados'} `
    + `(${pesos(total)}) con fecha ${fechaCorta(envio.fecha)}.`;
}

function numeroFinito(valor: unknown): number | null {
  if (valor === null || valor === undefined || valor === '') return null;
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

function esDinero(clave: string): boolean {
  return /monto|valor|total|suma/i.test(clave);
}

function rotuloDeClave(clave: string): string {
  const texto = clave.replace(/_/g, ' ').trim();
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}
