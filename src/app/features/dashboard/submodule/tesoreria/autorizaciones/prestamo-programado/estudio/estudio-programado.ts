import {
  ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, firstValueFrom } from 'rxjs';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import {
  AprobacionProgramado, AutorizacionesApi, PrestamoProgramado, QuincenaProgramados, ReglaIncumplida, esIdValido,
} from '../../servicios/autorizaciones-api';
import { CampoFecha } from '../../../compartido/campo-fecha/campo-fecha';
import { enfocarCampo } from '../../utiles/foco';
import { ImpresionLibranza } from '../../servicios/impresion-libranza';
import {
  ErrorApi, RespuestaInesperada, TITULO_OPERACION_OCUPADA, esResultadoIncierto, leerErrorApi, leerErrorDeEscritura,
} from '../../utiles/errores';
import { etiquetaEstado, tonoEstado } from '../../utiles/etiquetas';
import {
  aNumero, errorDeMonto, fechaCorta, fechaHora, leerCuotas, montoAlEntrar, montoAlSalir, pesos, tieneCentavos,
} from '../../utiles/formato';

export type AccionDeEstudio = 'aprobar' | 'negar' | 'anular';

/** Filtros de estado de la lista. El vacío es «todos». */
export const FILTROS_DE_ESTADO: { valor: string; texto: string }[] = [
  { valor: 'EN_ESTUDIO', texto: 'En estudio' },
  { valor: 'APROBADO', texto: 'Aprobados' },
  { valor: 'NEGADO', texto: 'Negados' },
  { valor: 'ANULADO', texto: 'Anulados' },
  { valor: 'PAGADO', texto: 'Pagados' },
  { valor: '', texto: 'Todos' },
];

const VERBOS: Record<AccionDeEstudio, {
  titulo: string; hecho: string; icono: string; boton: string; estado: string; queda: string[];
}> = {
  // `estado`: el que trae la respuesta de la decisión recién aplicada (se coteja con él).
  // `queda`: estados en que puede estar la solicitud si la decisión se aplicó (lo que se mira al comprobar).
  aprobar: { titulo: 'Aprobar la solicitud', hecho: 'aprobada', icono: 'task_alt', boton: 'Aprobar', estado: 'APROBADO', queda: ['APROBADO', 'PAGADO'] },
  negar: { titulo: 'Negar la solicitud', hecho: 'negada', icono: 'block', boton: 'Negar', estado: 'NEGADO', queda: ['NEGADO'] },
  anular: { titulo: 'Anular la solicitud', hecho: 'anulada', icono: 'cancel', boton: 'Anular', estado: 'ANULADO', queda: ['ANULADO'] },
};

/** Títulos de los rechazos conocidos; el detalle lo escribe el servidor. */
const TITULOS: Record<string, string> = {
  RECHAZADA_POR_REGLAS: 'Las reglas del préstamo no permiten aprobarla',
  ESTADO_INVALIDO: 'La solicitud ya cambió de estado',
  YA_PAGADO: 'El préstamo ya se pagó',
  MOTIVO_REQUERIDO: 'Falta el motivo',
  QUINCENA_INVALIDA: 'La quincena de pago no es válida',
  MONTO_SUPERA_MAXIMO: 'El monto supera el máximo permitido',
  MONTO_INVALIDO: 'El monto no es válido',
  CUOTAS_INVALIDAS: 'El número de cuotas no es válido',
  OPERACION_OCUPADA: TITULO_OPERACION_OCUPADA,
};

export const MENSAJE_CUOTAS_ENTERAS = 'Escribe las cuotas como un número entero (1, 2, 3…).';

export const MENSAJE_SOLO_ADMINISTRA =
  'Solo quien administra tesorería puede aprobar, negar o anular solicitudes. Tu usuario puede verlas, '
  + 'pero no decidirlas; si te corresponde, pídele el permiso a tesorería.';

/** Lo que se envió en una decisión, capturado ANTES del POST: el resultado queda atado a esto. */
export interface EnvioDeEstudio {
  tipo: AccionDeEstudio;
  id: number;
  codigo: string;
  /** Nombre (o cédula) de la persona de la solicitud. */
  quien: string;
  /** Estado en que estaba la solicitud al decidir. */
  estadoAntes: string;
  /** Quincena de pago elegida (solo al aprobar). */
  quincena: string | null;
}

/**
 * Lo que se supo al comprobar una decisión sin respuesta clara:
 *  - `NO_QUEDO`: la solicitud sigue en el estado de antes;
 *  - `SI_QUEDO`: está en el estado que deja la decisión;
 *  - `OTRO_ESTADO`: está en otro (alguien más la cambió);
 *  - `SIN_DATO`: no se pudo comprobar.
 */
export interface ComprobacionDeEstudio {
  resultado: 'NO_QUEDO' | 'SI_QUEDO' | 'OTRO_ESTADO' | 'SIN_DATO';
  mensaje: string;
}

/**
 * Aprobar, negar y anular responden `{ ok: true, …fila }`. Solo vale como «hecho» si trae `ok` y, si
 * manda la fila, es la MISMA solicitud (`id`) y quedó en el estado de la acción (APROBADO, NEGADO o
 * ANULADO). Cualquier otro 2xx es un resultado incierto. Un dato que viene `null` no cuadra con nada.
 */
export function esDecisionGuardada(r: unknown, enviado?: Pick<EnvioDeEstudio, 'tipo' | 'id'>): boolean {
  if (!r || typeof r !== 'object') return false;
  const d = r as { ok?: unknown; id?: unknown; estado?: unknown };
  if (d.ok !== true) return false;
  if (!enviado) return true;
  if (d.id !== undefined && !(esIdValido(d.id) && Number(d.id) === enviado.id)) return false;
  if (d.estado !== undefined
      && (typeof d.estado !== 'string' || d.estado.trim().toUpperCase() !== VERBOS[enviado.tipo].estado)) {
    return false;
  }
  return true;
}

/**
 * Pestaña «Estudio» del préstamo programado: la lista de solicitudes y lo que se decide sobre
 * cada una (aprobar con su quincena de pago, negar con motivo, anular con motivo).
 *
 * La lista la ve cualquiera que opera tesorería; decidir es de quien la administra. Esa barrera
 * la pone el servidor: si una decisión responde 403, la pestaña lo explica y deja de ofrecer
 * las acciones, sin dejar de mostrar la lista.
 *
 * Al aprobar, el servidor vuelve a evaluar las reglas del préstamo: si bloquean, responde 409
 * con las reglas incumplidas y aquí se muestran tal cual.
 *
 * Aprobar, negar y anular están protegidos por estado en el servidor (repetirlos da 409). Si una
 * decisión termina sin respuesta clara, la pestaña NO dice «no se guardó»: consulta esa solicitud,
 * dice lo que encontró («no quedó hecho» o «sí quedó hecho») y vuelve a pedir la lista. Mientras
 * esa comprobación no responda con un dato claro, la duda no se suelta: no se cambia de solicitud,
 * de estado ni de pestaña, ni se sale de la pantalla. Sí se puede «Volver a comprobar» y, por la
 * protección del servidor, repetir la decisión (decisión del líder, 12-nov).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-programado-estudio',
  standalone: true,
  imports: [MatIconModule, CampoFecha, ...TABLA_ESTANDAR],
  templateUrl: './estudio-programado.html',
  styleUrls: [
    '../../../../treasury/styles/tesoreria-comun.css',
    '../../estilos/autorizaciones.css',
    '../prestamo-programado.css',
  ],
})
export class EstudioProgramado {

  private readonly api = inject(AutorizacionesApi);
  private readonly impresion = inject(ImpresionLibranza);

  /** Puede ser un control nativo o el campo de fecha común: se lee su elemento y se enfoca con `enfocarCampo`. */
  private readonly primerCampo = viewChild('primerCampo', { read: ElementRef });

  readonly pesos = pesos;
  readonly fechaCorta = fechaCorta;
  readonly filtros = FILTROS_DE_ESTADO;

  // ── Lista ─────────────────────────────────────────────────────────────────────────────────────
  readonly estado = signal('EN_ESTUDIO');
  readonly filas = signal<PrestamoProgramado[]>([]);
  readonly total = signal(0);
  readonly pagina = signal(0);
  readonly porPagina = signal(50);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  private filtro = '';
  private turno = 0;
  private consulta: Subscription | null = null;

  readonly quincenas = signal<QuincenaProgramados[]>([]);

  // ── Decisión sobre una solicitud ──────────────────────────────────────────────────────────────
  readonly accion = signal<{ tipo: AccionDeEstudio; fila: PrestamoProgramado } | null>(null);
  readonly quincenaPago = signal('');
  /** Lo escrito en «Monto aprobado», tal cual (regla de montos en `utiles/formato.ts`). */
  readonly montoAprobadoTexto = signal('');
  readonly cuotasAprobadasTexto = signal('');
  readonly observacion = signal('');
  readonly motivo = signal('');
  readonly intentado = signal(false);
  readonly enviando = signal(false);
  readonly rechazo = signal<ErrorApi | null>(null);
  /** Lo último que se decidió, para confirmarlo a la vista. */
  readonly hecho = signal<string | null>(null);
  /** El servidor respondió 403 a una decisión: en esta sesión ya no se ofrecen. */
  readonly sinPermiso = signal(false);
  readonly mensajeSinPermiso = MENSAJE_SOLO_ADMINISTRA;

  // ── Decisión sin respuesta clara ──────────────────────────────────────────────────────────────
  /** La última decisión terminó sin respuesta clara (sin red, 5xx sin código, 2xx raro). */
  readonly incierto = signal<{ error: ErrorApi; envio: EnvioDeEstudio } | null>(null);
  /** Se está consultando cómo quedó la solicitud de la decisión incierta. */
  readonly comprobando = signal(false);
  readonly comprobado = signal<ComprobacionDeEstudio | null>(null);

  // ── Libranza de un aprobado ───────────────────────────────────────────────────────────────────
  readonly imprimiendo = signal<number | null>(null);
  readonly errorLibranza = signal<string | null>(null);

  /** Cerrojo síncrono contra el doble clic y el Enter repetido. */
  private ocupado = false;
  private enfocarPendiente = false;

  readonly columnas: ColumnaTabla<PrestamoProgramado>[] = [
    { id: 'codigo', header: 'Código', ordenable: false, filtrable: false, tarjeta: 'subtitulo', valor: f => f.codigo },
    { id: 'documento', header: 'Cédula', ordenable: false, filtrable: false, tarjeta: 'meta', valor: f => f.numero_documento },
    { id: 'nombre', header: 'Nombre', ordenable: false, filtrable: false, tarjeta: 'titulo', minAncho: '180px',
      valor: f => f.nombre ?? '' },
    { id: 'temporal', header: 'Temporal / finca', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'meta',
      valor: f => [f.temporal, f.finca].filter(t => !!t).join(' · ') },
    { id: 'monto', header: 'Monto', ordenable: false, filtrable: false, align: 'right', tarjeta: 'cuerpo',
      valor: f => f.monto, formato: f => pesos(f.monto), copiaTexto: f => String(f.monto) },
    { id: 'cuotas', header: 'Cuotas', ordenable: false, filtrable: false, align: 'center', prioridad: 2, tarjeta: 'meta',
      valor: f => f.cuotas },
    { id: 'valor_cuota', header: 'Valor cuota', ordenable: false, filtrable: false, align: 'right', prioridad: 3, tarjeta: 'meta',
      valor: f => f.valor_cuota ?? '', formato: f => f.valor_cuota === null || f.valor_cuota === undefined ? '—' : pesos(f.valor_cuota),
      copiaTexto: f => String(f.valor_cuota ?? '') },
    { id: 'estado', header: 'Estado', ordenable: false, filtrable: false, align: 'center', tarjeta: 'badge',
      valor: f => etiquetaEstado(f.estado), badge: f => ({ texto: etiquetaEstado(f.estado), tono: tonoEstado(f.estado) }) },
    { id: 'quincena', header: 'Quincena de pago', ordenable: false, filtrable: false, prioridad: 2, tarjeta: 'meta',
      valor: f => f.quincena_pago ?? '', formato: f => fechaCorta(f.quincena_pago) || '—' },
    { id: 'solicito', header: 'Solicitó', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'cuerpo',
      valor: f => f.solicitado_por ?? '', formato: f => quienYCuando(f.solicitado_por, f.solicitado_en) },
    { id: 'estudio', header: 'Estudió', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'cuerpo',
      valor: f => f.estudiado_por ?? '', formato: f => quienYCuando(f.estudiado_por, f.estudiado_en) },
    { id: 'motivo', header: 'Motivo', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'cuerpo',
      valor: f => f.motivo ?? '' },
    { id: 'observacion', header: 'Observación', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'cuerpo',
      valor: f => f.observacion ?? '' },
  ];

  readonly idFila = (f: PrestamoProgramado) => f.id;

  readonly verbo = computed(() => {
    const a = this.accion();
    return a ? VERBOS[a.tipo] : null;
  });

  /** Con una decisión en vuelo, o comprobándose, no se toca el formulario ni se repite la decisión. */
  readonly bloqueada = computed(() => this.enviando() || this.comprobando());

  /**
   * La última decisión quedó sin respuesta clara y todavía no se sabe cómo quedó: se está
   * comprobando o la comprobación no dio un dato claro («sin dato»).
   */
  readonly dudaSinResolver = computed(() => {
    if (!this.incierto()) return false;
    const c = this.comprobado();
    return this.comprobando() || !c || c.resultado === 'SIN_DATO';
  });

  /**
   * Con una decisión en vuelo o en duda la pestaña queda fija en esa solicitud: ni otra fila, ni el
   * filtro, ni la lista, ni «Volver sin decidir». (Repetir la decisión sí se puede, salvo en vuelo.)
   */
  readonly fijada = computed(() => this.enviando() || this.dudaSinResolver());

  readonly montoAprobado = computed(() => aNumero(this.montoAprobadoTexto()));
  /** Se escribieron centavos en el monto aprobado: no se envían y la pantalla lo dice. */
  readonly montoConCentavos = computed(() => tieneCentavos(this.montoAprobadoTexto()));
  /** Cuotas aprobadas escritas: solo un entero con cifras (`null` si está vacío o mal escrito). */
  readonly cuotasAprobadas = computed(() => leerCuotas(this.cuotasAprobadasTexto()));

  /** Lo escrito en «Monto aprobado» no se entiende o no es positivo (vacío = se aprueba lo solicitado). */
  readonly errorMontoAprobado = computed<string | null>(() => {
    const texto = this.montoAprobadoTexto();
    // Lo que no se entiende como monto (signo, letras, formato) se dice tal cual: no se adivina.
    const malo = errorDeMonto(texto);
    if (malo) return malo;
    const monto = this.montoAprobado();
    if (texto.trim() && (monto === null || monto <= 0)) {
      return 'El monto aprobado debe ser mayor que cero (o déjalo vacío para aprobar lo solicitado).';
    }
    return null;
  });

  /** Lo escrito en «Cuotas aprobadas» no es un entero (vacío = las solicitadas). Lo que se ve es lo que se envía. */
  readonly errorCuotasAprobadas = computed<string | null>(() =>
    this.cuotasAprobadasTexto().trim() && this.cuotasAprobadas() === null ? MENSAJE_CUOTAS_ENTERAS : null);

  /** Qué falta para poder confirmar la decisión abierta. */
  readonly errorDeAccion = computed<string | null>(() => {
    const a = this.accion();
    if (!a) return null;
    if (a.tipo === 'aprobar') {
      if (!this.quincenaPago()) return 'Elige la quincena en que se paga.';
      return this.errorMontoAprobado() ?? this.errorCuotasAprobadas();
    }
    return this.motivo().trim().length >= 5 ? null : 'Escribe el motivo (mínimo 5 letras).';
  });

  /** Reglas incumplidas que acompañan al 409 `RECHAZADA_POR_REGLAS` al aprobar. */
  readonly reglasDelRechazo = computed<ReglaIncumplida[]>(() => {
    const reglas = this.rechazo()?.datos?.['reglas_incumplidas'];
    return Array.isArray(reglas) ? reglas : [];
  });

  /** Título de un rechazo con respuesta del servidor (nunca de un resultado incierto: ese va aparte). */
  readonly tituloRechazo = computed(() => {
    const r = this.rechazo();
    if (!r) return '';
    if (r.estado === 404 && !(r.codigo && TITULOS[r.codigo])) return 'La solicitud ya no existe';
    return (r.codigo && TITULOS[r.codigo]) || 'No se guardó la decisión';
  });

  constructor() {
    this.cargar();
    this.cargarQuincenas();

    // Al abrir una decisión, el cursor va a su primer campo (quincena o motivo).
    effect(() => {
      const campo = this.primerCampo();
      if (campo && this.enfocarPendiente) {
        this.enfocarPendiente = false;
        enfocarCampo(campo.nativeElement);
      }
    });
  }

  /**
   * Hay una decisión enviada sin respuesta, o en duda (comprobándose o «sin dato»): no se cambia de
   * pestaña ni de pantalla. Se suelta cuando una comprobación da un dato claro o cuando una
   * decisión (también el reintento) termina con respuesta clara.
   */
  enVuelo(): boolean {
    return this.fijada();
  }

  // ── Lista ─────────────────────────────────────────────────────────────────────────────────────

  cargar(): void {
    const turno = ++this.turno;
    this.consulta?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.consulta = this.api.programados({
      estado: this.estado(), q: this.filtro, pagina: this.pagina(), por_pagina: this.porPagina(),
    }).subscribe({
      next: r => {
        if (turno !== this.turno) return;
        this.filas.set(r?.items ?? []);
        this.total.set(r?.total ?? 0);
        this.cargando.set(false);
      },
      error: e => {
        if (turno !== this.turno) return;
        this.filas.set([]);
        this.total.set(0);
        this.cargando.set(false);
        this.error.set(leerErrorApi(e, 'No se pudo cargar la lista de solicitudes.').mensaje);
      },
    });
  }

  private cargarQuincenas(): void {
    this.api.quincenasProgramados().subscribe({
      next: q => this.quincenas.set(Array.isArray(q) ? q : []),
      // Sin la lista, la quincena se escribe a mano en un campo de fecha.
      error: () => this.quincenas.set([]),
    });
  }

  filtrarEstado(valor: string): void {
    if (this.estado() === valor || this.fijada()) return;
    this.estado.set(valor);
    this.pagina.set(0);
    this.cerrarAccion();
    this.cargar();
  }

  // Página y búsqueda solo recargan la lista (no tocan la decisión abierta ni su duda), y la tabla
  // ya está `inert` mientras tanto: no se ignoran, para no dejarla desincronizada con lo pedido.
  paginar(cambio: { pagina: number; porPagina: number }): void {
    this.pagina.set(cambio.pagina);
    this.porPagina.set(cambio.porPagina);
    this.cargar();
  }

  buscar(texto: string): void {
    this.filtro = (texto ?? '').trim();
    this.pagina.set(0);
    this.cargar();
  }

  // ── Qué se puede hacer con cada fila ──────────────────────────────────────────────────────────

  puedeAprobarONegar(f: PrestamoProgramado): boolean {
    return !this.sinPermiso() && f.estado === 'EN_ESTUDIO';
  }

  puedeAnular(f: PrestamoProgramado): boolean {
    return !this.sinPermiso() && (f.estado === 'EN_ESTUDIO' || f.estado === 'APROBADO');
  }

  tieneLibranza(f: PrestamoProgramado): boolean {
    return f.estado === 'APROBADO' && f.transaccion_id !== null && f.transaccion_id !== undefined;
  }

  // ── Decidir ───────────────────────────────────────────────────────────────────────────────────

  abrir(tipo: AccionDeEstudio, fila: PrestamoProgramado): void {
    // Con una decisión en vuelo (o en duda) no se elige otra fila: su resultado es de la anterior.
    if (this.sinPermiso() || this.fijada()) return;
    this.rechazo.set(null);
    this.hecho.set(null);
    this.incierto.set(null);
    this.comprobado.set(null);
    this.intentado.set(false);
    this.motivo.set('');
    this.observacion.set('');
    this.montoAprobadoTexto.set('');
    this.cuotasAprobadasTexto.set('');
    // Se propone la quincena que pidió la persona si el servidor la sigue ofreciendo; si no, la primera.
    const ofrecidas = this.quincenas().map(q => q.quincena);
    const pedida = fila.quincena_pago ?? '';
    this.quincenaPago.set(ofrecidas.length === 0 || ofrecidas.includes(pedida) ? pedida : ofrecidas[0]);
    this.enfocarPendiente = true;
    this.accion.set({ tipo, fila });
  }

  cerrarAccion(): void {
    if (this.fijada()) return;
    this.accion.set(null);
    this.rechazo.set(null);
    this.intentado.set(false);
  }

  /** Mientras se teclea el campo NO se reescribe (regla de montos en `utiles/formato.ts`). */
  alEscribirMonto(campo: HTMLInputElement): void {
    this.montoAprobadoTexto.set(campo.value);
  }

  /** Al entrar quedan solo los dígitos: borrar uno no cambia el sentido de un punto. */
  alEntrarAlMonto(campo: HTMLInputElement): void {
    // Se lee la SEÑAL, no el campo (igual que en las otras pantallas con monto).
    const crudo = montoAlEntrar(this.montoAprobadoTexto());
    campo.value = crudo;
    this.montoAprobadoTexto.set(crudo);
  }

  /** Al salir queda el entero con puntos de miles: exactamente lo que se va a enviar. */
  alSalirDelMonto(campo: HTMLInputElement): void {
    const formateado = montoAlSalir(this.montoAprobadoTexto());
    campo.value = formateado;
    this.montoAprobadoTexto.set(formateado);
  }

  async confirmar(evento?: Event): Promise<void> {
    evento?.preventDefault();
    if (this.ocupado || this.comprobando()) return;
    const a = this.accion();
    if (!a) return;
    this.intentado.set(true);
    if (this.errorDeAccion()) {
      enfocarCampo(this.primerCampo()?.nativeElement);
      return;
    }

    // Lo enviado se captura antes del POST: el resultado nunca se pinta sobre otra solicitud.
    const envio: EnvioDeEstudio = {
      tipo: a.tipo,
      id: a.fila.id,
      codigo: a.fila.codigo,
      quien: a.fila.nombre || a.fila.numero_documento,
      estadoAntes: String(a.fila.estado ?? '').toUpperCase(),
      quincena: a.tipo === 'aprobar' ? this.quincenaPago() : null,
    };

    this.ocupado = true;
    this.enviando.set(true);
    this.rechazo.set(null);
    this.hecho.set(null);
    this.incierto.set(null);
    this.comprobado.set(null);
    try {
      let respuesta: unknown;
      if (a.tipo === 'aprobar') {
        const aprobacion: AprobacionProgramado = { quincena_pago: this.quincenaPago() };
        const monto = this.montoAprobado();
        if (monto !== null) aprobacion.monto_aprobado = monto;
        const cuotas = this.cuotasAprobadas();
        if (cuotas !== null) aprobacion.cuotas_aprobadas = cuotas;
        const observacion = this.observacion().trim();
        if (observacion) aprobacion.observacion = observacion;
        respuesta = await firstValueFrom(this.api.aprobarProgramado(envio.id, aprobacion));
      } else if (a.tipo === 'negar') {
        respuesta = await firstValueFrom(this.api.negarProgramado(envio.id, this.motivo().trim()));
      } else {
        respuesta = await firstValueFrom(this.api.anularProgramado(envio.id, this.motivo().trim()));
      }
      // Un 2xx solo es «hecho» si el cuerpo lo dice Y es de esta solicitud y esta acción: si no, es incierto.
      if (!esDecisionGuardada(respuesta, envio)) throw new RespuestaInesperada();
      this.hecho.set(textoDeHecho(envio, envio.quincena));
      this.accion.set(null);
      this.cargar();
      this.cargarQuincenas();
    } catch (e) {
      const error = leerErrorDeEscritura(e, 'No se pudo guardar la decisión. Inténtalo de nuevo.');
      if (error.sinPermiso) {
        // No es un error de la solicitud: es que este usuario no decide. Se explica y se dejan de ofrecer.
        this.sinPermiso.set(true);
        this.accion.set(null);
      } else if (esResultadoIncierto(error)) {
        // Sin respuesta clara NO es «no se guardó»: se pregunta al servidor cómo quedó ESA solicitud.
        this.incierto.set({ error, envio });
        this.comprobarTrasIncierto();
      } else {
        this.rechazo.set(error);
        // Ya no está como se veía (otra persona la decidió): la lista lo dirá.
        if (error.codigo === 'ESTADO_INVALIDO' || error.codigo === 'YA_PAGADO' || error.estado === 404) this.cargar();
      }
    } finally {
      this.ocupado = false;
      this.enviando.set(false);
    }
  }

  /**
   * Tras una decisión incierta: se consulta esa solicitud (por su código, sin filtro de estado) y
   * se compara su estado con el de antes. Después se vuelve a pedir la lista.
   */
  comprobarTrasIncierto(): void {
    const inc = this.incierto();
    if (!inc || this.comprobando()) return;
    const { envio } = inc;
    this.comprobando.set(true);
    this.comprobado.set(null);
    this.api.programados({ q: envio.codigo }).subscribe({
      next: r => {
        const fila = (r?.items ?? []).find(f => Number(f.id) === envio.id) ?? null;
        const comprobacion = comprobarDecision(envio, fila);
        this.comprobando.set(false);
        this.comprobado.set(comprobacion);
        // Si ya quedó (o la cambió alguien más), la decisión abierta ya no tiene sentido.
        if (comprobacion.resultado === 'SI_QUEDO' || comprobacion.resultado === 'OTRO_ESTADO') {
          this.accion.set(null);
          this.cargarQuincenas();
        }
        this.cargar();
      },
      error: e => {
        this.comprobando.set(false);
        this.comprobado.set({
          resultado: 'SIN_DATO',
          mensaje: `No se pudo comprobar: ${leerErrorApi(e, 'el servidor no respondió.').mensaje} `
            + 'Vuelve a comprobar, o repite la decisión: si ya había quedado, el sistema la rechaza y no se aplica dos veces.',
        });
      },
    });
  }

  // ── Libranza ──────────────────────────────────────────────────────────────────────────────────

  async imprimirLibranza(f: PrestamoProgramado): Promise<void> {
    if (!this.tieneLibranza(f) || this.imprimiendo() !== null) return;
    this.imprimiendo.set(f.id);
    this.errorLibranza.set(null);
    try {
      await this.impresion.imprimir(f.transaccion_id as number, { salida: 'imprimir' });
    } catch (e) {
      this.errorLibranza.set(
        `No se pudo generar la libranza de ${f.codigo}: ` + leerErrorApi(e, 'inténtalo de nuevo en un momento.').mensaje);
    } finally {
      this.imprimiendo.set(null);
    }
  }
}

function textoDeHecho(envio: EnvioDeEstudio, quincena: string | null): string {
  const enQuincena = envio.tipo === 'aprobar' && quincena ? ` Se paga en la quincena del ${fechaCorta(quincena)}.` : '';
  return `La solicitud ${envio.codigo} de ${envio.quien} quedó ${VERBOS[envio.tipo].hecho}.${enQuincena}`;
}

/** Compara cómo está la solicitud ahora con cómo estaba al decidir. */
export function comprobarDecision(envio: EnvioDeEstudio, fila: PrestamoProgramado | null): ComprobacionDeEstudio {
  if (!fila) {
    return {
      resultado: 'SIN_DATO',
      mensaje: `No se pudo comprobar: la solicitud ${envio.codigo} no apareció al consultarla. `
        + 'Mira la lista antes de repetir la decisión (si ya quedó, el sistema rechazará el segundo intento).',
    };
  }
  const ahora = String(fila.estado ?? '').toUpperCase();
  if (ahora === envio.estadoAntes) {
    return {
      resultado: 'NO_QUEDO',
      mensaje: `Comprobado: no quedó hecho, puedes volver a intentarlo. La solicitud sigue «${etiquetaEstado(ahora)}».`,
    };
  }
  if (VERBOS[envio.tipo].queda.includes(ahora)) {
    return {
      resultado: 'SI_QUEDO',
      mensaje: `Comprobado: sí quedó hecho. ${textoDeHecho(envio, fila.quincena_pago ?? envio.quincena)}`,
    };
  }
  return {
    resultado: 'OTRO_ESTADO',
    mensaje: `Comprobado: tu decisión no quedó aplicada; la solicitud ${envio.codigo} está ahora «${etiquetaEstado(ahora)}». `
      + 'Revisa la lista.',
  };
}

function quienYCuando(quien: string | null, cuando: string | null): string {
  if (!quien && !cuando) return '—';
  return [quien, fechaHora(cuando)].filter(t => !!t).join(' · ');
}
