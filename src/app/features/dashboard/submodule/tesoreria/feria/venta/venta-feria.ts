import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, firstValueFrom, forkJoin } from 'rxjs';
import Swal from 'sweetalert2';

import { SedeScopeService } from '@/app/shared/services/sede-scope/sede-scope.service';
import { AutorizacionesApi, PanelPersona, cupoDescontandoEjecutado } from '../../autorizaciones/servicios/autorizaciones-api';
import { etiquetaSede } from '../../autorizaciones/utiles/etiquetas';
import { ErrorApi, RespuestaInesperada, esResultadoIncierto, leerErrorApi } from '../../autorizaciones/utiles/errores';
import { fechaHora, pesos } from '../../autorizaciones/utiles/formato';
import { ClaveDeEnvio } from '../../autorizaciones/utiles/idempotencia';
import { ImpresionLibranza } from '../../autorizaciones/servicios/impresion-libranza';
import { ComercializadoraApi, Oficina } from '../../../comercializadora/servicios/comercializadora-api';
import { claveSede } from '../../../comercializadora/utiles/formato';
import {
  ComboFeria, CondicionesFeria, FeriaApi, ResumenFeria, VentaFeria as FilaVenta, VentaRealizada,
} from '../servicios/feria-api';
import { ImagenesCombos } from '../servicios/imagenes-combos';
import { SesionFeria } from '../servicios/sesion-feria';

/** Lo que se le muestra a la cajera cuando una venta no se hizo. */
export interface RechazoVenta {
  titulo: string;
  detalle: string;
  icono: string;
  /** A quién se le negó (cuando el servidor lo dice): confirma que la cédula tecleada era la que era. */
  persona: string | null;
  /** Cupo que tiene la persona, si el rechazo fue por cupo. */
  cupoDisponible: number | null;
  /** La misma cédula con o sin la X de extranjería, si existe. */
  sugerencia: { numero_documento: string; nombre: string | null } | null;
  /** Repetir el envío es seguro y tiene sentido (sin respuesta, operación en curso). */
  reintentable: boolean;
  /** No llegó respuesta (o llegó vacía): la venta PUDO quedar hecha. Antes de atender a otra persona hay que mirarlo. */
  incierto: boolean;
}

/**
 * La venta tal como se envió la PRIMERA vez (cédula, combo, cantidad, cuotas, feria, oficina y clave de
 * idempotencia). «Reintentar» reenvía exactamente esto, con la misma clave: nunca lo que haya en el
 * formulario en ese momento. Mientras exista, la cédula, el combo, la cantidad y las cuotas no se pueden cambiar.
 */
export interface PeticionCongelada {
  cuerpo: {
    combo_id: number;
    numero_documento: string;
    cantidad: number;
    cuotas: number | null;
    feria: string | null;
    sede: string | null;
    /** Solo si hay oficina del inventario (L-T-C2c). */
    oficina_id?: number;
    clave_idempotencia: string;
  };
  combo: ComboFeria;
  monto: number;
}

/**
 * Lo que se sabe de la cédula que se está tecleando, ANTES de vender: quién es y su cupo, según el
 * servidor (el mismo panel del mostrador nuevo, con el valor del combo). No decide nada: vender
 * sigue siendo un toque, y quien rechaza o aprueba es el servidor al registrar la venta.
 */
export interface VistaPrevia {
  estado: 'consultando' | 'lista' | 'no-existe' | 'error';
  documento: string;
  panel?: PanelPersona;
  mensaje?: string;
  /** Ya hay datos de esta cédula y se están pidiendo otra vez (cambió el combo, la cantidad o las cuotas). */
  actualizando?: boolean;
}

/** La venta que se está registrando, para mostrarla mientras llega la respuesta. */
export interface VentaEnCurso {
  documento: string;
  combo: string;
  monto: number;
}

/** Espera desde la última tecla antes de consultar la cédula (con prisa nadie espera: Enter vende ya). */
export const ESPERA_VISTA_PREVIA_MS = 400;

/** Alto que tapan arriba la barra de la app y abajo la barra de módulos en el teléfono (px). */
const TAPADO_ARRIBA = 64;
const TAPADO_ABAJO = 80;

/** Cuántas ventas recientes se piden junto con los totales del día. */
export const ULTIMAS_VENTAS = 10;
/** Cuántas ventas trae una búsqueda en las del día (si hay más, se pide afinar el texto). */
export const VENTAS_POR_BUSQUEDA = 50;

/**
 * Venta rápida de feria: botón del combo → cédula → queda el descuento.
 *
 * Está pensada para una fila de gente (cien ventas por hora): el combo elegido se queda elegido,
 * el cursor vuelve solo a la cédula después de cada venta, no hay diálogos en el camino y el
 * resultado —nombre, combo, valor y cupo restante, o por qué no se pudo— sale junto al campo.
 *
 * Mientras se teclea la cédula se muestra quién es y su cupo, tal como lo da el servidor (el panel de
 * la persona del mostrador nuevo, evaluado con el valor del combo): es el «cupo en tiempo real» del
 * mostrador, sin esperarlo. Si la consulta tarda o falla, se vende igual.
 *
 * Aquí no se calcula ningún cupo: decide el servidor. Cada envío lleva una clave de idempotencia,
 * así que el doble toque y el reintento por mala señal devuelven la misma venta y no cobran dos
 * veces. Sin red la venta falla a la vista (esta API no entra en la cola offline).
 *
 * La pantalla anterior (`/dashboard/market/load-fair-market`) sigue viva y no se toca.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-feria-venta',
  standalone: true,
  imports: [RouterLink, MatIconModule],
  templateUrl: './venta-feria.html',
  // Atajos de mostrador en toda la pantalla (Alt+1…9 elige combo, Alt+L imprime la libranza de la última venta).
  host: { '(document:keydown)': 'alTeclear($event)' },
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../../autorizaciones/estilos/autorizaciones.css',
    '../estilos/feria.css',
    './venta-feria.css',
  ],
})
export class VentaFeria {

  private readonly api = inject(FeriaApi);
  private readonly autorizaciones = inject(AutorizacionesApi);
  private readonly sedeScope = inject(SedeScopeService);
  private readonly libranzas = inject(ImpresionLibranza);
  private readonly comercializadora = inject(ComercializadoraApi);
  readonly sesion = inject(SesionFeria);
  /** La imagen de cada combo (si tiene): se ve en su botón. Si no baja, el botón queda como siempre. */
  readonly imagenes = inject(ImagenesCombos);

  private readonly injector = inject(Injector);
  private readonly campoCedula = viewChild<ElementRef<HTMLInputElement>>('campoCedula');
  private readonly recuadroRef = viewChild<ElementRef<HTMLElement>>('cajaRecuadro');

  readonly pesos = pesos;
  readonly fechaHora = fechaHora;
  readonly etiquetaSede = etiquetaSede;
  readonly cupoDescontandoEjecutado = cupoDescontandoEjecutado;

  /** Milisegundos desde la última tecla hasta consultar la cédula. Visible para las pruebas. */
  esperaVistaPrevia = ESPERA_VISTA_PREVIA_MS;

  // ── Lo que se carga al abrir ──────────────────────────────────────────────────────────────────
  readonly cargando = signal(true);
  readonly errorCarga = signal<ErrorApi | null>(null);
  readonly combos = signal<ComboFeria[]>([]);
  readonly condiciones = signal<CondicionesFeria | null>(null);
  /** Oficinas de comercializadora (L-T-C2c). Vacía si el servidor no las da: entonces no se ofrece elegir ni se manda nada. */
  readonly oficinas = signal<Oficina[]>([]);

  // ── La venta en curso ─────────────────────────────────────────────────────────────────────────
  readonly comboId = signal<number | null>(null);
  readonly cedula = signal('');
  /** Teclado completo para documentos con letras (extranjería: X1234567) o con punto; por defecto, numérico. */
  readonly conLetras = signal(false);
  readonly cantidad = signal(1);
  /** `null` = las que ponga el servidor. */
  readonly cuotas = signal<number | null>(null);
  readonly vendiendo = signal(false);
  readonly faltaCombo = signal(false);
  /** La venta enviada y aún sin un final claro (ver {@link PeticionCongelada}). */
  readonly congelada = signal<PeticionCongelada | null>(null);
  /** Lo tecleado en numérico no se entiende como cédula (p. ej. «12345678.5»): se dice y no se vende. */
  readonly cedulaIlegible = signal<string | null>(null);

  // ── El resultado de la última venta (o de su intento) ─────────────────────────────────────────
  readonly ultima = signal<VentaRealizada | null>(null);
  readonly rechazo = signal<RechazoVenta | null>(null);
  readonly enCurso = signal<VentaEnCurso | null>(null);
  /** Quién es la cédula que se está tecleando y su cupo (antes de vender). */
  readonly previa = signal<VistaPrevia | null>(null);

  // ── El día ────────────────────────────────────────────────────────────────────────────────────
  readonly resumen = signal<ResumenFeria | null>(null);
  readonly cargandoDia = signal(false);
  readonly errorDia = signal<string | null>(null);
  readonly anulando = signal<number | null>(null);
  readonly avisoAnulacion = signal<string | null>(null);
  /** Transacción cuya libranza se está imprimiendo (una a la vez). */
  readonly imprimiendo = signal<number | null>(null);

  readonly avisoDeInventario = avisoDeInventario;

  /** Nombre de una oficina de comercializadora por su id (para los avisos de inventario). */
  nombreOficina(id: number | null | undefined): string | null {
    return id ? this.oficinas().find(o => o.id === id)?.nombre ?? null : null;
  }

  /** Cuántos combos tienen atajo de teclado (Alt+1 … Alt+9). */
  readonly ATAJOS_DE_COMBO = ATAJOS_DE_COMBO;

  // ── Buscar entre TODAS las ventas del día (para anular una que ya no está entre las últimas) ──
  readonly busqueda = signal('');
  /** `null` = no se está buscando: se ven las últimas. */
  readonly encontradas = signal<FilaVenta[] | null>(null);
  readonly totalEncontradas = signal(0);
  readonly buscando = signal(false);
  readonly errorBusqueda = signal<string | null>(null);

  /** Cerrojo síncrono contra el doble toque y el Enter repetido. */
  private ocupado = false;
  private readonly claveDeEnvio = new ClaveDeEnvio();
  private turnoDia = 0;
  private turnoBusqueda = 0;
  private turnoPrevia = 0;
  private temporizadorPrevia: ReturnType<typeof setTimeout> | null = null;
  private consultaPrevia: Subscription | null = null;
  /** El campo de la cédula todavía no existe (se está cargando): se enfoca en cuanto aparezca. */
  private enfocarAlAparecer = false;

  readonly combo = computed(() => this.combos().find(c => c.id === this.comboId()) ?? null);

  /** Lo que se va a descontar: precio del combo por la cantidad. Solo para mostrarlo; el servidor lo vuelve a calcular. */
  readonly total = computed(() => {
    const c = this.combo();
    return c ? c.precio * this.cantidad() : null;
  });

  readonly cantidadMaxima = computed(() => Math.max(1, this.condiciones()?.cantidad_maxima ?? 1));

  /** Cuotas que se pueden elegir: de 1 al máximo que diga el servidor (sin número propio). */
  readonly opcionesCuotas = computed(() => {
    const maximo = Math.max(1, this.condiciones()?.cuotas_maximas ?? 1);
    return Array.from({ length: maximo }, (_, i) => i + 1);
  });

  readonly cedulaValida = computed(() => this.cedula().length >= 3);

  /** Cédula, combo, cantidad y cuotas quietos: hay una venta en vuelo o una pendiente de aclarar. */
  readonly bloqueada = computed(() => this.vendiendo() || this.congelada() !== null);

  readonly puedeVender = computed(() => !!this.combo() && this.cedulaValida() && !this.bloqueada());

  readonly puedeAnular = computed(() => this.condiciones()?.puede_administrar === true);

  /**
   * Qué ocupa el recuadro de encima de la cédula, en orden de importancia: la venta que se está
   * registrando, por qué no se vendió, quién es la cédula que se teclea, o la última venta hecha.
   */
  readonly recuadro = computed<'en-curso' | 'rechazo' | 'previa' | 'hecha' | 'vacio'>(() => {
    if (this.enCurso()) return 'en-curso';
    if (this.rechazo()) return 'rechazo';
    if (this.previa()) return 'previa';
    if (this.ultima()) return 'hecha';
    return 'vacio';
  });

  readonly ultimas = computed<FilaVenta[]>(() => this.resumen()?.ultimas ?? []);

  /** Lo que se lista abajo: el resultado de la búsqueda, o las últimas ventas si no se busca nada. */
  readonly ventasListadas = computed<FilaVenta[]>(() => this.encontradas() ?? this.ultimas());

  /** De qué son los totales: de la feria escrita arriba o de todo el día. */
  readonly alcanceDelDia = computed(() => {
    const feria = this.sesion.feria();
    return feria ? `Hoy en «${feria}»` : 'Hoy (todas las ferias)';
  });

  /** Oficina con la que quedan las ventas, para mostrarla cuando la sede activa es transversal. */
  readonly oficinaElegida = computed(() =>
    this.sedeScope.trabajaDesdeTransversal() ? this.sesion.oficina() : null);
  readonly desdeTransversal = computed(() => this.sedeScope.trabajaDesdeTransversal());

  /** La oficina de comercializadora que corresponde a la sede de las ventas (misma sede, sin tildes ni mayúsculas). */
  readonly oficinaDeLaSede = computed<Oficina | null>(() => {
    const sede = claveSede(this.sedeScope.trabajaDesdeTransversal() ? this.sesion.oficina() : this.sedeScope.activa());
    if (!sede) return null;
    return this.oficinas().find(o => claveSede(o.destino) === sede || claveSede(o.nombre) === sede) ?? null;
  });

  /**
   * De qué oficina sale la mercancía (L-T-C2c): la elegida a propósito, o la de la sede. `null` = no se descuenta inventario
   * (no hay oficinas, se eligió «sin descontar» o la sede no es una oficina).
   */
  readonly oficinaInventario = computed<Oficina | null>(() => {
    const elegida = this.sesion.oficinaInventario();
    if (elegida === 0) return null;
    if (elegida !== null) return this.oficinas().find(o => o.id === elegida) ?? this.oficinaDeLaSede();
    return this.oficinaDeLaSede();
  });

  constructor() {
    this.cargar();
    inject(DestroyRef).onDestroy(() => this.cancelarVistaPrevia());

    // Con el combo ya elegido (solo hay uno), el cursor empieza en la cédula: vender es teclear y
    // Enter. Con varios combos no se enfoca nada todavía: en un teléfono el teclado taparía los
    // botones, y lo primero es tocar el combo (que ya deja el cursor en la cédula).
    effect(() => {
      const campo = this.campoCedula();
      if (campo && this.enfocarAlAparecer && this.comboId() !== null) {
        this.enfocarAlAparecer = false;
        campo.nativeElement.focus();
      }
    });
  }

  // ── Carga ─────────────────────────────────────────────────────────────────────────────────────

  cargar(): void {
    this.cargando.set(true);
    this.errorCarga.set(null);
    this.imagenes.refrescar();
    forkJoin({ combos: this.api.combos(true), condiciones: this.api.condiciones() }).subscribe({
      next: r => {
        const combos = r.combos ?? [];
        this.combos.set(combos);
        this.condiciones.set(r.condiciones ?? null);
        this.cuotas.set(r.condiciones?.cuotas_por_defecto ?? null);
        // Si el combo elegido ya no está activo se suelta; con un solo combo no hay nada que elegir.
        if (!combos.some(c => c.id === this.comboId())) this.comboId.set(combos.length === 1 ? combos[0].id : null);
        this.enfocarAlAparecer = true;
        this.cargando.set(false);
      },
      error: e => {
        this.cargando.set(false);
        this.errorCarga.set(leerErrorApi(e, 'No se pudieron cargar los combos de la feria.'));
      },
    });
    this.refrescarDia();
    this.cargarOficinas();
  }

  /** Oficinas de comercializadora para el inventario. Si fallan (sin permiso, servidor sin el lote) no se ofrece nada. */
  cargarOficinas(): void {
    this.comercializadora.oficinas(true).subscribe({
      next: lista => this.oficinas.set((lista ?? []).filter(o => o.activa !== false)),
      error: () => this.oficinas.set([]),
    });
  }

  /** «Inventario de»: una oficina, `0` = no descontar, `null` = la de la sede. */
  elegirOficinaInventario(valor: string): void {
    if (this.bloqueada()) return;
    const texto = String(valor ?? '');
    this.sesion.fijarOficinaInventario(texto === 'auto' ? null : Number(texto));
    this.enfocarCedula();
  }

  /** Totales del día y últimas ventas, en una sola llamada. No bloquea la venta: si falla, se avisa aparte. */
  refrescarDia(): void {
    const turno = ++this.turnoDia;
    this.cargandoDia.set(true);
    this.api.resumen({ feria: this.sesion.feria() || null, ultimas: ULTIMAS_VENTAS }).subscribe({
      next: r => {
        if (turno !== this.turnoDia) return;
        this.resumen.set(r);
        this.errorDia.set(null);
        this.cargandoDia.set(false);
      },
      error: e => {
        if (turno !== this.turnoDia) return;
        this.cargandoDia.set(false);
        this.errorDia.set(leerErrorApi(e, 'No se pudieron cargar las ventas del día.').mensaje);
      },
    });
  }

  /**
   * Busca por cédula, nombre, código o combo entre todas las ventas de hoy (de la feria escrita
   * arriba, si la hay). Con el texto vacío vuelve a las últimas.
   */
  buscarVentas(evento?: Event): void {
    evento?.preventDefault();
    const texto = this.busqueda().trim();
    const turno = ++this.turnoBusqueda;
    this.errorBusqueda.set(null);
    if (!texto) {
      this.buscando.set(false);
      this.encontradas.set(null);
      return;
    }
    this.buscando.set(true);
    this.api.ventas({ feria: this.sesion.feria() || null, q: texto, por_pagina: VENTAS_POR_BUSQUEDA }).subscribe({
      next: r => {
        if (turno !== this.turnoBusqueda) return;
        this.encontradas.set(r?.items ?? []);
        this.totalEncontradas.set(r?.total ?? 0);
        this.buscando.set(false);
      },
      error: e => {
        if (turno !== this.turnoBusqueda) return;
        this.buscando.set(false);
        this.errorBusqueda.set(leerErrorApi(e, 'No se pudo buscar en las ventas del día.').mensaje);
      },
    });
  }

  quitarBusqueda(): void {
    this.busqueda.set('');
    this.buscarVentas();
  }

  // ── Lo que se fija una vez ────────────────────────────────────────────────────────────────────

  alCambiarFeria(nombre: string): void {
    if (nombre.trim() === this.sesion.feria()) return;
    this.sesion.fijarFeria(nombre);
    this.refrescarDia();
    if (this.encontradas() !== null) this.buscarVentas();
  }

  /** Desde una sede transversal: elegir (o cambiar) la oficina a la que pertenecen las ventas. */
  async elegirOficina(): Promise<void> {
    const oficina = await this.sedeScope.oficinaParaRegistrar({ sugerida: this.sesion.oficina(), que: 'donde se hace la feria' });
    if (oficina) this.sesion.fijarOficina(oficina);
    this.enfocarCedula();
  }

  // ── Armar la venta ────────────────────────────────────────────────────────────────────────────

  elegirCombo(combo: ComboFeria): void {
    if (this.bloqueada()) return;
    const cambio = this.comboId() !== combo.id;
    this.comboId.set(combo.id);
    this.faltaCombo.set(false);
    this.rechazo.set(null);
    if (cambio) this.programarVistaPrevia();
    this.enfocarCedula();
    this.mostrarCaja();
  }

  alEscribirCedula(campo: HTMLInputElement): void {
    if (this.bloqueada()) {
      // Con una venta en vuelo o pendiente la cédula no cambia (el campo es de solo lectura; esto es por si acaso).
      campo.value = this.cedula();
      return;
    }
    let recortado: string;
    if (this.conLetras()) {
      // Con letras se admite también el punto: hay unas pocas fichas antiguas guardadas con un punto
      // dentro del número, y el documento se manda tal cual está en tesorería.
      recortado = campo.value.toUpperCase().replace(/[^A-Z0-9.]/g, '').slice(0, 20);
      this.cedulaIlegible.set(null);
    } else {
      const leida = cedulaTecleada(campo.value);
      if (leida === null) {
        // No se «arregla» un número que no se entiende (pegar «12345678.5» no es 123456785): se dice.
        this.cedulaIlegible.set(`«${campo.value.trim()}» no es un número de cédula. Escribe solo las cifras.`);
        recortado = '';
      } else {
        this.cedulaIlegible.set(null);
        recortado = leida.slice(0, 20);
        if (campo.value !== recortado) campo.value = recortado;
      }
    }
    if (recortado === this.cedula()) return;
    this.cedula.set(recortado);
    // Lo que se ve es de la cédula anterior: al teclear otra, el rechazo ya no viene al caso.
    this.rechazo.set(null);
    this.programarVistaPrevia();
  }

  alternarLetras(): void {
    if (this.bloqueada()) return;
    this.conLetras.update(v => !v);
    this.enfocarCedula();
  }

  cambiarCantidad(paso: number): void {
    if (this.bloqueada()) return;
    const antes = this.cantidad();
    this.cantidad.update(c => Math.min(this.cantidadMaxima(), Math.max(1, c + paso)));
    this.rechazo.set(null);
    if (this.cantidad() !== antes) this.programarVistaPrevia();
  }

  elegirCuotas(cuotas: number): void {
    if (this.bloqueada() || cuotas === this.cuotas()) return;
    this.cuotas.set(cuotas);
    this.rechazo.set(null);
    this.programarVistaPrevia();
  }

  // ── Quién es y cuánto cupo tiene, mientras se teclea ──────────────────────────────────────────

  /**
   * Pide el panel de la persona un instante después de la última tecla (o al cambiar el combo, la
   * cantidad o las cuotas), con el valor de esta venta. Respuestas viejas se descartan. Nada de esto
   * frena la venta: Enter vende en cualquier momento.
   */
  private programarVistaPrevia(): void {
    this.cancelarVistaPrevia();
    const documento = this.cedula();
    if (!this.cedulaValida()) {
      this.previa.set(null);
      return;
    }
    const actual = this.previa();
    // Si ya se ve esta misma cédula, se deja a la vista mientras se actualiza (sin parpadeo).
    this.previa.set(actual && actual.documento === documento && actual.estado === 'lista'
      ? { ...actual, actualizando: true }
      : { estado: 'consultando', documento });
    const turno = this.turnoPrevia;
    this.temporizadorPrevia = setTimeout(() => {
      this.temporizadorPrevia = null;
      if (turno !== this.turnoPrevia) return;
      this.consultaPrevia = this.autorizaciones.panel(documento, 'FERIA', this.total(), this.cuotas()).subscribe({
        next: panel => {
          if (turno !== this.turnoPrevia) return;
          this.previa.set(panel?.existe
            ? { estado: 'lista', documento, panel }
            : { estado: 'no-existe', documento });
          this.mostrarCaja();
        },
        error: e => {
          if (turno !== this.turnoPrevia) return;
          this.previa.set({ estado: 'error', documento, mensaje: leerErrorApi(e, 'No se pudo consultar el cupo.').mensaje });
          this.mostrarCaja();
        },
      });
    }, this.esperaVistaPrevia);
  }

  private cancelarVistaPrevia(): void {
    this.turnoPrevia++;
    if (this.temporizadorPrevia !== null) clearTimeout(this.temporizadorPrevia);
    this.temporizadorPrevia = null;
    this.consultaPrevia?.unsubscribe();
    this.consultaPrevia = null;
  }

  // ── Vender ────────────────────────────────────────────────────────────────────────────────────

  async vender(evento?: Event): Promise<void> {
    evento?.preventDefault();
    if (this.ocupado) return;
    // Con una venta pendiente de aclarar, Enter (o el botón) es «Reintentar» ESA venta, no una nueva.
    if (this.congelada()) {
      await this.reintentar();
      return;
    }
    const combo = this.combo();
    if (!combo) {
      this.faltaCombo.set(true);
      return;
    }
    if (!this.cedulaValida()) {
      this.enfocarCedula();
      return;
    }
    // Todo lo de la venta se lee AQUÍ, antes de cualquier espera: lo que pase después en la pantalla no la cambia.
    const documento = this.cedula();
    const cantidad = this.cantidad();
    const cuotas = this.cuotas();
    const feria = this.sesion.feria() || null;
    const oficinaId = this.oficinaInventario()?.id ?? null;

    this.ocupado = true;
    this.vendiendo.set(true);
    this.rechazo.set(null);
    // Desde aquí manda la respuesta del servidor: la consulta previa ya no viene al caso.
    this.cancelarVistaPrevia();
    this.previa.set(null);
    // La confirmación que se ve es de la venta ANTERIOR: se quita al enviar, para que nadie la lea
    // como si fuera de esta (sobre todo si esta tarda o falla). Mientras tanto se ve qué se registra.
    this.ultima.set(null);
    this.enCurso.set({ documento, combo: combo.nombre, monto: combo.precio * cantidad });
    try {
      const sede = await this.sedeDeLaVenta();
      if (sede === undefined) return;      // canceló la pregunta de la oficina: no se envió nada

      // `oficina_id` solo viaja si hay oficina: sin ella el cuerpo es el de siempre (y la clave también).
      const datos = { combo_id: combo.id, numero_documento: documento, cantidad, cuotas, feria, sede,
        ...(oficinaId ? { oficina_id: oficinaId } : {}) };
      const peticion: PeticionCongelada = {
        cuerpo: { ...datos, clave_idempotencia: this.claveDeEnvio.para(datos) },
        combo, monto: combo.precio * cantidad,
      };
      this.congelada.set(peticion);
      await this.enviar(peticion);
    } finally {
      this.ocupado = false;
      this.vendiendo.set(false);
      this.enCurso.set(null);
      this.mostrarCaja();
    }
  }

  /** «Reintentar»: reenvía EXACTAMENTE la venta congelada (misma cédula, combo, cantidad y clave). */
  async reintentar(): Promise<void> {
    const peticion = this.congelada();
    if (this.ocupado || !peticion) return;
    this.ocupado = true;
    this.vendiendo.set(true);
    this.rechazo.set(null);
    this.ultima.set(null);
    this.enCurso.set({ documento: peticion.cuerpo.numero_documento, combo: peticion.combo.nombre, monto: peticion.monto });
    try {
      await this.enviar(peticion);
    } finally {
      this.ocupado = false;
      this.vendiendo.set(false);
      this.enCurso.set(null);
      this.mostrarCaja();
    }
  }

  /**
   * Un envío de la venta congelada. Si termina bien (o el servidor la niega con claridad) la venta deja de
   * estar congelada; si no se sabe qué pasó, sigue congelada para «Reintentar».
   */
  private async enviar(peticion: PeticionCongelada): Promise<void> {
    const documento = peticion.cuerpo.numero_documento;
    try {
      const venta = await firstValueFrom(this.api.vender(peticion.cuerpo));
      // Un 2xx sin la venta no confirma nada: se trata como si no hubiera llegado respuesta.
      if (!venta || venta.venta_id === undefined || venta.venta_id === null) throw new RespuestaInesperada();
      this.claveDeEnvio.olvidar();
      this.congelada.set(null);
      this.ultima.set(venta);
      this.prepararLaSiguiente();
      this.refrescarDia();
      this.sesion.avisarMovimiento();
    } catch (e) {
      const error = leerErrorApi(e, 'No se pudo registrar la venta. Inténtalo de nuevo.');
      this.ultima.set(null);
      const rechazo = describirRechazo(error, documento, peticion.combo);
      this.rechazo.set(rechazo);
      if (error.codigo === 'CLAVE_YA_USADA') {
        // Esa clave es de OTRA venta: esta no se registró. Se reintenta la misma venta con una clave nueva.
        this.claveDeEnvio.olvidar();
        const { clave_idempotencia: _vieja, ...datos } = peticion.cuerpo;
        this.congelada.set({ ...peticion, cuerpo: { ...datos, clave_idempotencia: this.claveDeEnvio.para(datos) } });
      } else if (!rechazo.reintentable) {
        // Negada con claridad (sin cupo, cédula que no existe…): no quedó nada. La cédula se suelta para corregirla.
        this.congelada.set(null);
      }
      // El combo dejó de venderse mientras la pantalla estaba abierta: se vuelve a pedir la lista.
      if (error.codigo === 'COMBO_INACTIVO' || error.codigo === 'COMBO_NO_EXISTE') this.cargar();
      // La oficina elegida ya no existe: se vuelve a pedir la lista de oficinas (y vuelve la de la sede).
      else if (error.codigo === 'OFICINA_NO_EXISTE' || error.codigo === 'OFICINA_INVALIDA') {
        this.sesion.fijarOficinaInventario(null);
        this.cargarOficinas();
      }
      // Si no se sabe si quedó hecha, la lista del día es donde se ve.
      else if (rechazo.incierto) this.refrescarDia();
      if (this.congelada()) this.enfocarReintentar();
      else this.seleccionarCedula();
    }
  }

  /**
   * «Atender a otra persona» con una venta congelada. Si no se sabe si quedó hecha, primero se le
   * dice a la cajera que la busque en las ventas de hoy (y se busca esa cédula); solo si confirma se
   * descarta. Si el servidor dijo que no quedó, se descarta sin más. `true` si se descartó.
   */
  async atenderAOtraPersona(): Promise<boolean> {
    const peticion = this.congelada();
    if (this.ocupado || !peticion) return true;
    if (this.rechazo()?.incierto) {
      const documento = peticion.cuerpo.numero_documento;
      this.busqueda.set(documento);
      this.buscarVentas();
      const r = await Swal.fire({
        icon: 'warning',
        title: 'No se sabe si quedó la venta',
        text: `${documento} · ${peticion.combo.nombre} · ${pesos(peticion.monto)}. Antes de atender a otra persona, `
          + 'mira en «Ventas de hoy» (abajo ya está buscada esa cédula) si la venta quedó registrada. '
          + 'Si no quedó y la persona se lleva el combo, hay que vendérselo de nuevo.',
        showCancelButton: true,
        confirmButtonText: 'Ya revisé: atender a otra persona',
        cancelButtonText: 'Volver a la venta',
      });
      if (!r.isConfirmed) {
        this.enfocarReintentar();
        return false;
      }
    }
    this.descartarCongelada();
    return true;
  }

  /** Para el guard de la ruta: salir de la pestaña con una venta en vuelo o sin aclarar. */
  async puedeSalir(): Promise<boolean> {
    if (this.vendiendo()) {
      await Swal.fire({
        icon: 'info', title: 'Hay una venta registrándose',
        text: 'Espera la respuesta antes de cambiar de pestaña.', confirmButtonText: 'Entendido',
      });
      return false;
    }
    return this.atenderAOtraPersona();
  }

  private descartarCongelada(): void {
    this.congelada.set(null);
    this.claveDeEnvio.olvidar();
    this.rechazo.set(null);
    this.prepararLaSiguiente();
  }

  /** Vende a la cédula sugerida (la misma con o sin la X) en un toque. */
  venderASugerida(): void {
    const sugerida = this.rechazo()?.sugerencia?.numero_documento;
    if (!sugerida) return;
    if (/[A-Z]/.test(sugerida)) this.conLetras.set(true);
    this.cedula.set(sugerida);
    const campo = this.campoCedula()?.nativeElement;
    if (campo) campo.value = sugerida;
    void this.vender();
  }

  /** Deja todo listo para la siguiente persona: mismo combo, una unidad, cuotas del servidor y el cursor en la cédula. */
  private prepararLaSiguiente(): void {
    this.cedula.set('');
    this.cedulaIlegible.set(null);
    this.cantidad.set(1);
    this.cuotas.set(this.condiciones()?.cuotas_por_defecto ?? null);
    const campo = this.campoCedula()?.nativeElement;
    if (campo) campo.value = '';
    this.enfocarCedula();
  }

  /**
   * Sede con la que queda la venta. En una oficina normal, la activa, sin preguntar. Desde una sede
   * transversal se pregunta UNA vez por feria y se recuerda. `undefined` = canceló la pregunta.
   */
  private async sedeDeLaVenta(): Promise<string | null | undefined> {
    if (!this.sedeScope.trabajaDesdeTransversal()) return this.sedeScope.activa() || null;
    const recordada = this.sesion.oficina();
    if (recordada) return recordada;
    const elegida = await this.sedeScope.oficinaParaRegistrar({ que: 'donde se hace la feria' });
    if (!elegida) return undefined;
    this.sesion.fijarOficina(elegida);
    return elegida;
  }

  // ── Anular una venta del día ──────────────────────────────────────────────────────────────────

  async anular(venta: FilaVenta): Promise<void> {
    if (this.anulando() !== null || venta.estado !== 'ACTIVA') return;
    const r = await Swal.fire({
      icon: 'warning',
      title: 'Anular la venta',
      text: `${venta.nombre || venta.numero_documento} · ${venta.combo} · ${pesos(venta.monto)}. Escribe por qué se anula.`,
      input: 'text',
      inputPlaceholder: 'Ej.: cédula equivocada',
      inputAttributes: { maxlength: '500', autocomplete: 'off' },
      showCancelButton: true,
      confirmButtonText: 'Anular venta',
      cancelButtonText: 'Volver',
      inputValidator: valor => (String(valor ?? '').trim().length >= 5 ? null : 'Escribe el motivo (mínimo 5 letras).'),
    });
    if (!r.isConfirmed) {
      this.enfocarCedula();
      return;
    }
    this.anulando.set(venta.id);
    this.avisoAnulacion.set(null);
    try {
      const anulada = await firstValueFrom(this.api.anular(venta.id, String(r.value ?? '').trim()));
      this.avisoAnulacion.set(`Se anuló la venta ${venta.codigo} de ${venta.nombre || venta.numero_documento}.`
        + (anulada?.inventario_devuelto ? ' La mercancía volvió al inventario de la oficina.' : ''));
      // Si era la que se acaba de confirmar arriba, ya no es una venta hecha.
      if (this.ultima()?.venta_id === venta.id) this.ultima.set(null);
      this.refrescarDia();
      this.sesion.avisarMovimiento();
      if (this.encontradas() !== null) this.buscarVentas();
    } catch (e) {
      const error = leerErrorApi(e, 'No se pudo anular la venta. Inténtalo de nuevo.');
      await Swal.fire({
        icon: 'error',
        title: error.sinPermiso ? 'No tienes permiso para anular' : 'No se anuló la venta',
        text: error.sinPermiso
          ? 'Anular ventas de feria lo hace Comercializadora o Tesorería. Pídeselo a quien administra la feria.'
          : error.mensaje,
      });
      if (error.codigo === 'YA_ANULADA') this.refrescarDia();
    } finally {
      this.anulando.set(null);
      this.enfocarCedula();
    }
  }

  // ── Teclado: una fila de cien ventas por hora no suelta el teclado ─────────────────────────────

  /**
   * Atajos de toda la pantalla: Alt+1…9 elige el combo de ese número (en el orden de los botones) y
   * deja el cursor en la cédula; Alt+L imprime la libranza de la última venta. Con una venta en
   * vuelo o pendiente de aclarar no cambian nada (igual que los botones).
   */
  alTeclear(e: KeyboardEvent): void {
    if (e.defaultPrevented || !e.altKey || e.ctrlKey || e.metaKey || this.cargando()) return;
    const n = numeroDeAtajo(e);
    if (n !== null) {
      const combo = this.combos()[n - 1];
      if (!combo) return;
      e.preventDefault();
      this.elegirCombo(combo);
      return;
    }
    if (e.code === 'KeyL') {
      const venta = this.ultima();
      if (!venta) return;
      e.preventDefault();
      void this.imprimirLibranza(venta.transaccion_id);
    }
  }

  /**
   * Teclas dentro de la cédula: «+» y «−» suben o bajan la cantidad (no se escriben), Esc borra la
   * cédula para empezar otra. Enter vende (lo hace el formulario).
   */
  alTeclearEnCedula(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '+' || e.code === 'NumpadAdd') {
      e.preventDefault();
      this.cambiarCantidad(1);
    } else if (e.key === '-' || e.code === 'NumpadSubtract') {
      e.preventDefault();
      this.cambiarCantidad(-1);
    } else if (e.key === 'Escape' && !this.bloqueada() && (this.cedula() || this.cedulaIlegible())) {
      e.preventDefault();
      this.borrarCedula();
    }
  }

  private borrarCedula(): void {
    this.cancelarVistaPrevia();
    this.cedula.set('');
    this.cedulaIlegible.set(null);
    this.previa.set(null);
    this.rechazo.set(null);
    const campo = this.campoCedula()?.nativeElement;
    if (campo) campo.value = '';
    this.enfocarCedula();
  }

  // ── Libranza (opcional: la venta ya quedó; el papel es para firmar si la feria lo pide) ────────

  /**
   * Imprime la libranza de la venta (media carta, original y copia) con los datos del servidor:
   * la misma libranza de tesorería con asunto «Bono feria». Si falla, lo dice; la venta no cambia.
   */
  async imprimirLibranza(transaccionId: number | null | undefined): Promise<void> {
    if (!transaccionId || this.imprimiendo() !== null) return;
    this.imprimiendo.set(transaccionId);
    try {
      await this.libranzas.imprimir(transaccionId, { salida: 'imprimir' });
    } catch (e) {
      const error = leerErrorApi(e, 'No se pudo imprimir la libranza. La venta sí quedó registrada.');
      await Swal.fire({ icon: 'error', title: 'No se imprimió la libranza', text: error.mensaje });
    } finally {
      this.imprimiendo.set(null);
      this.enfocarCedula();
    }
  }

  // ── Foco y lo que se ve ───────────────────────────────────────────────────────────────────────

  /**
   * En el teléfono los combos ocupan la pantalla y el recuadro (venta hecha, rechazo, quién es)
   * quedaría debajo, tapado por la barra o por el teclado. Tras pintar, si el recuadro o la cédula
   * no se ven enteros, se sube el recuadro arriba: debajo de él queda la cédula. Si ya se ven
   * (escritorio, tableta) no se mueve nada.
   */
  private mostrarCaja(): void {
    afterNextRender(() => this.llevarALaVista(), { injector: this.injector });
  }

  private llevarALaVista(): void {
    const recuadro = this.recuadroRef()?.nativeElement;
    const campo = this.campoCedula()?.nativeElement;
    if (!recuadro || !campo || typeof window === 'undefined') return;
    const vista = window.visualViewport;
    const abajo = vista ? vista.offsetTop + vista.height : window.innerHeight;
    const arriba = recuadro.getBoundingClientRect().top;
    const finCampo = campo.getBoundingClientRect().bottom;
    if (arriba >= TAPADO_ARRIBA && finCampo <= abajo - TAPADO_ABAJO) return;
    recuadro.scrollIntoView?.({ block: 'start' });
  }

  private enfocarCedula(): void {
    this.campoCedula()?.nativeElement.focus();
  }

  /** «1099999001 · Combo aseo × 2 · $ 70.000»: la venta pendiente tal como se envió. */
  describirPendiente(c: PeticionCongelada): string {
    const cantidad = c.cuerpo.cantidad > 1 ? ` × ${c.cuerpo.cantidad}` : '';
    return `${c.cuerpo.numero_documento} · ${c.combo.nombre}${cantidad} · ${pesos(c.monto)}`;
  }

  /** Con una venta congelada, el cursor va al botón «Reintentar» (Enter lo pulsa). */
  private enfocarReintentar(): void {
    afterNextRender(() => (document.getElementById('fv-reintentar') as HTMLButtonElement | null)?.focus(),
      { injector: this.injector });
  }

  private seleccionarCedula(): void {
    const campo = this.campoCedula()?.nativeElement;
    if (!campo) return;
    campo.focus();
    campo.select();
  }
}

/** Por qué no se vendió, en palabras de mostrador. El detalle fino lo pone el servidor. */
export function describirRechazo(error: ErrorApi, documento: string, combo: ComboFeria | null): RechazoVenta {
  const datos = error.datos ?? {};
  const persona = typeof datos['persona']?.nombre === 'string' ? `${datos['persona'].nombre} · ${documento}` : null;
  const base: RechazoVenta = {
    titulo: 'No se pudo vender', detalle: error.mensaje, icono: 'error_outline', persona,
    cupoDisponible: null, sugerencia: null, reintentable: false, incierto: false,
  };

  // Sin respuesta clara (sin red, el servidor cortó, un 500 sin explicación, un 2xx vacío, un fallo
  // que no es HTTP): la venta pudo quedar hecha. «Reintentar» reenvía la MISMA venta con la misma
  // clave: si ya se vendió, vuelve esa venta y no se cobra dos veces. Regla común: esResultadoIncierto.
  if (esResultadoIncierto(error)) {
    return {
      ...base,
      titulo: error.estado === 0 ? 'Sin conexión: no llegó respuesta' : 'El servidor no respondió con claridad',
      detalle: 'No se sabe si la venta quedó registrada. Toca «Reintentar» antes de atender a otra persona: '
        + 'se reenvía esta misma venta y no se cobra dos veces.',
      icono: 'cloud_off', reintentable: true, incierto: true,
    };
  }
  if (error.sinPermiso && !error.codigo) {
    return { ...base, titulo: 'Tu usuario no puede vender en feria', icono: 'lock' };
  }

  switch (error.codigo) {
    case 'PERSONA_NO_EXISTE': {
      const s = datos['sugerencia'];
      return {
        ...base,
        titulo: 'Esa cédula no está en tesorería',
        detalle: `Revisa el número ${documento}. No se vendió nada.`,
        icono: 'person_off',
        sugerencia: s && typeof s.numero_documento === 'string'
          ? { numero_documento: s.numero_documento, nombre: typeof s.nombre === 'string' ? s.nombre : null } : null,
      };
    }
    case 'RECHAZADA_POR_REGLAS':
      switch (datos['motivo']) {
        case 'SIN_CUPO': {
          const cupo = Number(datos['cupo_disponible']);
          const cupoDisponible = Number.isFinite(cupo) ? cupo : null;
          const vale = Number(datos['monto'] ?? (combo ? combo.precio : NaN));
          return {
            ...base,
            titulo: 'Sin cupo',
            detalle: cupoDisponible !== null && Number.isFinite(vale)
              ? `Le quedan ${pesos(cupoDisponible)} de cupo y esta venta vale ${pesos(vale)}.`
              : error.mensaje,
            icono: 'money_off', cupoDisponible,
          };
        }
        case 'PERSONA_INACTIVA':
          return { ...base, titulo: 'Persona retirada', icono: 'person_off' };
        case 'PERSONA_BLOQUEADA':
          return { ...base, titulo: 'Persona bloqueada', icono: 'block' };
        case 'PERSONA_NO_HABILITADA':
          return { ...base, titulo: 'A esta persona no se le puede vender', icono: 'person_off' };
        case 'CUOTAS':
          return { ...base, titulo: 'Ese número de cuotas no se permite', icono: 'event_busy' };
        default:
          return { ...base, titulo: 'Las reglas de tesorería no permiten esta venta', icono: 'rule' };
      }
    case 'COMBO_INACTIVO':
    case 'COMBO_NO_EXISTE':
      return { ...base, titulo: 'Ese combo ya no se vende', icono: 'remove_shopping_cart' };
    case 'STOCK_INSUFICIENTE': {
      // L-T-C2c en modo ESTRICTO: no se vendió nada; se dice qué falta en la oficina.
      const faltan = Array.isArray(datos['faltantes']) ? datos['faltantes'] as { sku?: string; faltante?: number; pedido?: number }[] : [];
      const lista = faltan.filter(f => f && f.sku).map(f => `${f.faltante ?? '?'} de ${f.sku}`).join(', ');
      return {
        ...base, titulo: 'No hay existencias en la oficina', icono: 'inventory_2',
        detalle: `${lista ? `Faltan ${lista}. ` : ''}No se vendió nada. Pide a la comercializadora que reponga o vende otro combo.`,
      };
    }
    case 'OFICINA_REQUERIDA':
      return { ...base, titulo: 'Elige de qué oficina sale la mercancía', icono: 'store',
        detalle: 'Este combo descuenta inventario: elige la oficina en «Inventario de». No se vendió nada.' };
    case 'OFICINA_NO_EXISTE':
    case 'OFICINA_INVALIDA':
      return { ...base, titulo: 'Esa oficina ya no está', icono: 'store',
        detalle: 'Se volvió a la oficina de tu sede. Revisa «Inventario de» y vende otra vez. No se vendió nada.' };
    case 'VENTA_EN_CURSO':
      return { ...base, titulo: 'La venta no terminó', icono: 'hourglass_top', reintentable: true };
    case 'OPERACION_OCUPADA':
      // El servidor ya lo intentó varias veces (otra caja operaba a la vez) y no quedó nada.
      return { ...base, titulo: 'Otra caja estaba operando a la vez', icono: 'hourglass_top', reintentable: true };
    case 'CLAVE_YA_USADA':
    case 'VENTA_NO_REGISTRADA':
      return { ...base, titulo: 'No quedó registrada', icono: 'refresh', reintentable: true };
    default:
      return error.estado === 400 ? { ...base, titulo: 'Revisa los datos de la venta' } : base;
  }
}

/**
 * La cédula tecleada (o pegada) en el teclado NUMÉRICO, o `null` si no se entiende. Solo cifras; se
 * aceptan además el «.0» que deja Excel al copiar un número (`12345678.0`) y los puntos de miles
 * (`1.005.851.505`). Nada más se «arregla»: juntar todas las cifras de `12345678.5` daría 123456785,
 * que puede ser OTRA persona.
 */
export function cedulaTecleada(texto: string): string | null {
  const t = String(texto ?? '').replace(/\s/g, '');
  if (/^\d*$/.test(t)) return t;
  // Puntos de miles primero: «52.000» es 52000, no 52.
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) return t.replace(/\./g, '');
  const conCero = /^(\d+)[.,]0{1,2}$/.exec(t);
  if (conCero) return conCero[1];
  return null;
}

/** Cuántos combos tienen atajo (Alt+1 … Alt+9). */
export const ATAJOS_DE_COMBO = 9;

/**
 * El número de Alt+número (1…9), por la TECLA y no por el carácter: con Alt, algunos teclados
 * (Mac, distribuciones latinas) escriben otro símbolo en `key`.
 */
export function numeroDeAtajo(e: Pick<KeyboardEvent, 'altKey' | 'code'>): number | null {
  if (!e.altKey) return null;
  const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code ?? '');
  return m ? Number(m[1]) : null;
}

/** Qué decirle a la cajera sobre el inventario después de una venta hecha (L-T-C2c), o `null` si no hay nada que decir. */
export function avisoDeInventario(inventario: { estado?: string | null; faltantes?: { sku: string; faltante: number }[] | null } | null | undefined,
  oficina: string | null): { tono: 'aviso' | 'info'; texto: string } | null {
  if (!inventario) return null;
  const donde = oficina ? `en ${oficina}` : 'en la oficina';
  if (inventario.estado === 'NEGATIVO') {
    const faltan = (inventario.faltantes ?? []).filter(f => f && f.sku).map(f => `${f.faltante} de ${f.sku}`).join(', ');
    return { tono: 'aviso', texto: `Se vendió sin existencias ${donde}${faltan ? `: faltan ${faltan}` : ''}. Quedó la alerta para la comercializadora.` };
  }
  if (inventario.estado === 'SIN_OFICINA') {
    return { tono: 'info', texto: 'Este combo descuenta inventario, pero la venta no tiene oficina: no se descontó. Elige «Inventario de».' };
  }
  return null;
}
