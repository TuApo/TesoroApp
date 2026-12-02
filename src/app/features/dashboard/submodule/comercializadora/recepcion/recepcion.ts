import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, firstValueFrom } from 'rxjs';

import { SedeScopeService } from '@/app/shared/services/sede-scope/sede-scope.service';
import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { MiniTableroComercializadora } from '../mini-tablero/mini-tablero-comer';
import {
  Acta, ComercializadoraApi, CorreoDeEnvio, Envio, EnvioDetalle, EstadoEnvio, ItemEnvio, NuevaRecepcion, Oficina,
  RecepcionRegistrada,
} from '../servicios/comercializadora-api';
import { DocumentosComercializadora } from '../servicios/documentos';
import { ErrorApi, RespuestaInesperada, esResultadoIncierto, leerErrorApi, leerErrorDeEscritura } from '../utiles/errores';
import { correoSinEnviar, estadoDeCorreo, estadoDeEnvio } from '../utiles/etiquetas';
import { cantidadAlEntrar, cantidadAlSalir, fechaCorta, fechaHora, leerCantidad, pesos, unidades } from '../utiles/formato';
import { ClaveDeEnvio } from '../utiles/idempotencia';

type Pestana = 'pendientes' | 'recibidos';

/** Lo que la oficina va escribiendo de un renglón del envío (tal cual: los campos no se reescriben al teclear). */
interface RenglonRecibido {
  item: ItemEnvio;
  recibida: string;
  averias: string;
  observacion: string;
}

/**
 * La recepción del primer intento, CONGELADA con su clave: un reintento la reenvía exactamente.
 * Existe desde que se pulsa «Confirmar» hasta que el servidor da un resultado claro (o se comprueba
 * cómo quedó el envío).
 */
interface RecepcionPendiente {
  envio: EnvioDetalle;
  cuerpo: NuevaRecepcion;
}

/** La consulta del envío que se hace tras un resultado incierto. */
interface ConsultaDeIncierto {
  cargando: boolean;
  error: ErrorApi | null;
  /** El servidor dice que el envío sigue «En camino»: la recepción no quedó. */
  sigueEnCamino: boolean;
}

/** Un 2xx solo es «recibido» si el cuerpo lo dice (y trae el acta); vacío o raro es un resultado incierto. */
function esRecepcionRegistrada(r: unknown): r is RecepcionRegistrada {
  const x = r as RecepcionRegistrada | null;
  return !!x && typeof x === 'object' && x.ok === true && !!x.acta && typeof x.acta.numero === 'string' && !!x.acta.totales;
}

function esDetalleDe(d: unknown, id: number): d is EnvioDetalle {
  const x = d as EnvioDetalle | null;
  return !!x && typeof x === 'object' && x.id === id && typeof x.estado === 'string';
}

interface CuentaDeRenglon {
  recibida: number | null;
  averias: number | null;
  faltantes: number;
  buenas: number;
  novedad: boolean;
  errorRecibida: string | null;
  errorAverias: string | null;
}

/** Lo que queda en pantalla después de recibir: el acta y cómo salió su correo. */
interface Recibido {
  envioId: number;
  numero: string;
  acta: Acta;
  correo: CorreoDeEnvio | null;
  repetido: boolean;
  /** Se supo consultando el envío tras un resultado incierto (pudo recibirlo otra persona). */
  consultado: boolean;
  recibidoPor: string | null;
}

const TITULOS: Record<string, string> = {
  YA_RECIBIDO: 'Ese envío ya estaba recibido',
  ENVIO_ANULADO: 'La comercializadora anuló ese envío',
  ENVIO_NO_EXISTE: 'Ese envío ya no existe',
  MIGRACION_PENDIENTE: 'El módulo todavía no está habilitado',
};

/**
 * Recepción de mercancía: la oficina registra lo que llegó de cada envío.
 *
 * Por cada producto se anota la cantidad recibida y, de esas, las averiadas; los faltantes los
 * calcula la pantalla (enviadas − recibidas) y el servidor los vuelve a comprobar. Con averías o
 * faltantes la observación es obligatoria. Al confirmar, el servidor crea los lotes del
 * inventario de la oficina (lo recibido en buen estado), numera el acta y la envía por correo a
 * la comercializadora; aquí se puede imprimir o guardar en PDF.
 *
 * Qué envíos ve cada quien: los dirigidos a SUS oficinas (las de su sesión). Quien no se recorta
 * por sede (administración, gerencia, sedes transversales) los ve todos y puede filtrar.
 *
 * Los renglones salen del DETALLE del envío (`GET /envios/{id}`), no de la fila de la lista: el
 * detalle es lo que el servidor va a comparar. Un envío sin productos no se puede confirmar.
 *
 * Doble envío (patrón de autorizaciones): al confirmar, la recepción queda congelada con su clave
 * y el formulario se bloquea; sin respuesta clara (sin red, 5xx, 2xx sin `ok: true`) la pantalla dice
 * «No se sabe si quedó», ofrece consultar el envío y solo si sigue «En camino» deja reenviar
 * exactamente la misma recepción. La ruta no se abandona con una recepción sin resolver.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-com-recepcion',
  standalone: true,
  imports: [RouterLink, MatIconModule, MiniTableroComercializadora, ...TABLA_ESTANDAR],
  templateUrl: './recepcion.html',
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/comercializadora.css'],
})
export class RecepcionMercancia {

  private readonly api = inject(ComercializadoraApi);
  private readonly sedes = inject(SedeScopeService);
  private readonly documentos = inject(DocumentosComercializadora);
  private readonly formulario = viewChild<ElementRef<HTMLElement>>('formulario');
  private readonly miniTablero = viewChild(MiniTableroComercializadora);

  readonly pesos = pesos;
  readonly unidades = unidades;
  readonly fechaCorta = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly estadoDeCorreo = estadoDeCorreo;
  readonly correoSinEnviar = correoSinEnviar;

  // ── De quién son los envíos que se muestran ──
  /** `true`: no se recorta por sede (ve todas las oficinas y puede filtrar). */
  readonly veTodas = this.sedes.sinLimite();
  /** Sedes de la sesión; con ellas se piden los envíos (vacío si ve todas). */
  readonly misSedes: string[] = this.veTodas ? [] : this.sedes.nombres();
  readonly misSedesTexto = this.misSedes.map(s => s.replace(/_/g, ' ')).join(', ');
  /** Ni ve todas ni tiene sede: no hay forma de saber qué envíos son suyos. */
  readonly sinSede = !this.veTodas && this.misSedes.length === 0;
  readonly oficinas = signal<Oficina[]>([]);
  readonly oficinaId = signal<number | null>(null);

  // ── Lista ──
  readonly pestana = signal<Pestana>('pendientes');
  readonly filas = signal<Envio[]>([]);
  readonly total = signal(0);
  readonly pagina = signal(0);
  readonly porPagina = signal(50);
  readonly cargando = signal(false);
  readonly error = signal<ErrorApi | null>(null);
  readonly sinPermiso = computed(() => this.error()?.sinPermiso === true);
  private q = '';
  private turno = 0;
  private peticion: Subscription | null = null;

  // ── Recibir ──
  /** El envío que se está recibiendo, tal como lo dio el detalle del servidor. */
  readonly elegido = signal<EnvioDetalle | null>(null);
  /** Id del envío cuyo detalle se está pidiendo para abrir el formulario. */
  readonly abriendo = signal<number | null>(null);
  readonly errorAbrir = signal<ErrorApi | null>(null);
  /** El envío elegido ya no estaba por recibir (lo recibieron o lo anularon): se explica aquí. */
  readonly avisoLista = signal<string | null>(null);
  readonly pendiente = signal<RecepcionPendiente | null>(null);
  readonly incierto = signal<ErrorApi | null>(null);
  readonly consulta = signal<ConsultaDeIncierto | null>(null);
  /** Se consultó el envío tras el resultado incierto y sigue en camino: se puede reenviar o corregir. */
  readonly consultado = computed(() => {
    const c = this.consulta();
    return !!c && !c.cargando && !c.error && c.sigueEnCamino;
  });
  /** Con una recepción en vuelo o sin saber si quedó, nada del formulario se toca. */
  readonly bloqueado = computed(() => this.recibiendo() || !!this.incierto());
  private turnoAbrir = 0;
  readonly renglones = signal<RenglonRecibido[]>([]);
  readonly observacion = signal('');
  readonly intentado = signal(false);
  readonly recibiendo = signal(false);
  readonly rechazo = signal<ErrorApi | null>(null);
  readonly recibido = signal<Recibido | null>(null);
  readonly reenviando = signal(false);
  readonly avisoPdf = signal<string | null>(null);
  private ocupado = false;
  private enfocarPendiente = false;
  private readonly clave = new ClaveDeEnvio();

  /** Las cuentas de cada renglón con lo que hay escrito ahora. */
  readonly cuentas = computed<CuentaDeRenglon[]>(() => this.renglones().map(r => contar(r)));

  readonly totales = computed(() => {
    const cuentas = this.cuentas();
    return {
      enviadas: this.renglones().reduce((s, r) => s + r.item.cantidad, 0),
      recibidas: cuentas.reduce((s, c) => s + (c.recibida ?? 0), 0),
      averias: cuentas.reduce((s, c) => s + (c.averias ?? 0), 0),
      faltantes: cuentas.reduce((s, c) => s + c.faltantes, 0),
      buenas: cuentas.reduce((s, c) => s + c.buenas, 0),
    };
  });

  readonly hayNovedad = computed(() => this.cuentas().some(c => c.novedad));

  /** Con averías o faltantes hay que contar qué pasó: en el renglón o en la observación general. */
  readonly errorObservacion = computed<string | null>(() => {
    if (this.observacion().trim().length >= 5) return null;
    const renglones = this.renglones();
    const sinExplicar = this.cuentas().some((c, i) => c.novedad && renglones[i].observacion.trim().length < 5);
    return sinExplicar ? 'Hay averías o faltantes: cuenta qué pasó (aquí o en la observación del producto).' : null;
  });

  readonly cantidadesValidas = computed(() => this.cuentas().every(c => !c.errorRecibida && !c.errorAverias));
  /** El detalle no trae productos: no hay nada que recibir (el servidor lo rechazaría con `ITEMS_INCOMPLETOS`). */
  readonly sinProductos = computed(() => !!this.elegido() && this.renglones().length === 0);
  readonly puedeRecibir = computed(() =>
    !!this.elegido() && !this.bloqueado() && !this.sinProductos() && this.cantidadesValidas() && !this.errorObservacion());

  readonly tituloRechazo = computed(() => {
    const r = this.rechazo();
    if (!r) return '';
    // Los resultados inciertos van en su propio aviso; esto es por si alguno llegara aquí.
    if (esResultadoIncierto(r)) return 'No se sabe si quedó registrada la recepción';
    return (r.codigo && TITULOS[r.codigo]) || 'No se registró la recepción';
  });

  // ── Tabla ──
  private readonly columnasBase: ColumnaTabla<Envio>[] = [
    { id: 'numero', header: 'Envío', ordenable: false, filtrable: false, tarjeta: 'subtitulo', valor: e => e.numero },
    { id: 'fecha', header: 'Enviado el', ordenable: false, filtrable: false, tarjeta: 'meta',
      valor: e => e.enviado_en ?? '', formato: e => fechaHora(e.enviado_en) || '—' },
    { id: 'oficina', header: 'Oficina', ordenable: false, filtrable: false, tarjeta: 'meta', valor: e => e.oficina },
    { id: 'productos', header: 'Productos', ordenable: false, filtrable: false, tarjeta: 'titulo', minAncho: '200px',
      valor: e => e.productos },
    { id: 'unidades', header: 'Unidades', ordenable: false, filtrable: false, align: 'right', tarjeta: 'meta',
      valor: e => e.total_unidades, formato: e => unidades(e.total_unidades) },
    { id: 'valor', header: 'Valor', ordenable: false, filtrable: false, align: 'right', prioridad: 2, tarjeta: 'meta',
      valor: e => e.total, formato: e => pesos(e.total), copiaTexto: e => String(e.total) },
    { id: 'enviado_por', header: 'Envió', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'cuerpo',
      valor: e => e.enviado_por ?? '' },
  ];

  private readonly columnasDeRecibido: ColumnaTabla<Envio>[] = [
    { id: 'estado', header: 'Estado', ordenable: false, filtrable: false, align: 'center', tarjeta: 'badge',
      valor: e => estadoDeEnvio(e.estado).texto,
      badge: e => ({ texto: estadoDeEnvio(e.estado).texto, tono: e.con_novedad ? 'warn' : 'ok' }) },
    { id: 'acta', header: 'Acta', ordenable: false, filtrable: false, tarjeta: 'meta', valor: e => e.acta_numero ?? '' },
    { id: 'recibido_en', header: 'Recibido el', ordenable: false, filtrable: false, tarjeta: 'meta',
      valor: e => e.recibido_en ?? '', formato: e => fechaHora(e.recibido_en) || '—' },
    { id: 'recibido_por', header: 'Recibió', ordenable: false, filtrable: false, prioridad: 2, tarjeta: 'cuerpo',
      valor: e => e.recibido_por ?? '' },
  ];

  readonly columnas = computed(() =>
    this.pestana() === 'recibidos'
      ? [...this.columnasBase.slice(0, 5), ...this.columnasDeRecibido]
      : this.columnasBase);

  readonly idFila = (e: Envio) => e.id;

  constructor() {
    if (this.veTodas) this.cargarOficinas();
    if (!this.sinSede) this.cargar();

    effect(() => {
      const formulario = this.formulario();
      if (formulario && this.enfocarPendiente) {
        this.enfocarPendiente = false;
        formulario.nativeElement.scrollIntoView?.({ block: 'nearest' });
        formulario.nativeElement.querySelector<HTMLInputElement>('input')?.focus();
      }
    });
  }

  // ── Lista ──

  private async cargarOficinas(): Promise<void> {
    try {
      this.oficinas.set((await firstValueFrom(this.api.oficinas())) ?? []);
    } catch {
      // Sin la lista de oficinas solo se pierde el filtro: los envíos se cargan igual.
      this.oficinas.set([]);
    }
  }

  cambiarPestana(pestana: Pestana): void {
    if (this.pestana() === pestana) return;
    this.pestana.set(pestana);
    this.pagina.set(0);
    this.cargar();
  }

  filtrarOficina(valor: string): void {
    this.oficinaId.set(valor ? Number(valor) : null);
    this.pagina.set(0);
    this.cargar();
  }

  buscar(texto: string): void {
    this.q = (texto ?? '').trim();
    this.pagina.set(0);
    this.cargar();
  }

  paginar(cambio: { pagina: number; porPagina: number }): void {
    this.pagina.set(cambio.pagina);
    this.porPagina.set(cambio.porPagina);
    this.cargar();
  }

  cargar(): void {
    if (this.sinSede) return;
    const turno = ++this.turno;
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    const estado: EstadoEnvio[] = this.pestana() === 'pendientes' ? ['ENVIADO'] : ['RECIBIDO', 'RECIBIDO_CON_NOVEDAD'];
    this.peticion = this.api.envios({
      estado, sede: this.misSedes, oficina_id: this.oficinaId(), q: this.q,
      pagina: this.pagina(), por_pagina: this.porPagina(),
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
        this.error.set(leerErrorApi(e, 'No se pudieron cargar los envíos.'));
      },
    });
  }

  // ── Recibir ──

  /** Hay una recepción sin terminar: la pantalla no se abandona hasta ver su resultado (guarda de la ruta). */
  enVuelo(): boolean {
    return this.bloqueado() || this.reenviando();
  }

  /**
   * Abre el formulario con el DETALLE del envío (no con la fila de la lista, que puede venir
   * recortada o vieja). Si ya no está por recibir, se dice y la lista se vuelve a pedir.
   */
  async abrir(envio: Envio): Promise<void> {
    if (this.bloqueado()) return;
    const turno = ++this.turnoAbrir;
    this.abriendo.set(envio.id);
    this.errorAbrir.set(null);
    this.avisoLista.set(null);
    this.rechazo.set(null);
    this.recibido.set(null);
    this.avisoPdf.set(null);
    try {
      const detalle = await firstValueFrom(this.api.envio(envio.id));
      if (turno !== this.turnoAbrir) return;
      if (!esDetalleDe(detalle, envio.id)) throw new RespuestaInesperada();
      if (detalle.estado !== 'ENVIADO') {
        this.elegido.set(null);
        this.avisoLista.set(yaNoPorRecibir(detalle));
        this.cargar();
        return;
      }
      this.renglones.set((detalle.items ?? []).map(item => ({
        // Lo normal es que llegue todo y bien: viene puesto así y solo se corrige lo que no.
        item, recibida: String(item.cantidad), averias: '0', observacion: '',
      })));
      this.observacion.set('');
      this.intentado.set(false);
      // La clave NO se olvida al abrir: solo cuando el servidor confirma. Otro envío da otra clave.
      this.enfocarPendiente = true;
      this.elegido.set(detalle);
    } catch (e) {
      if (turno !== this.turnoAbrir) return;
      this.errorAbrir.set(leerErrorApi(e, 'No se pudo abrir el envío para recibirlo.'));
    } finally {
      if (turno === this.turnoAbrir) this.abriendo.set(null);
    }
  }

  cerrar(): void {
    if (this.bloqueado()) return;
    this.turnoAbrir++;
    this.abriendo.set(null);
    this.elegido.set(null);
    this.rechazo.set(null);
    this.intentado.set(false);
  }

  /** Lo que se teclea o pega se guarda TAL CUAL: «4,5» es un error que se dice, no «45». */
  escribir(indice: number, campo: 'recibida' | 'averias' | 'observacion', texto: string): void {
    if (this.bloqueado()) return;
    this.renglones.update(lista => lista.map((r, i) => (i === indice ? { ...r, [campo]: texto } : r)));
  }

  escribirObservacion(texto: string): void {
    if (this.bloqueado()) return;
    this.observacion.set(texto);
  }

  alEntrar(indice: number, campo: 'recibida' | 'averias', input: HTMLInputElement): void {
    if (this.bloqueado()) return;
    const texto = cantidadAlEntrar(input.value);
    input.value = texto;
    this.renglones.update(lista => lista.map((r, i) => (i === indice ? { ...r, [campo]: texto } : r)));
  }

  alSalir(indice: number, campo: 'recibida' | 'averias', input: HTMLInputElement): void {
    if (this.bloqueado()) return;
    const texto = cantidadAlSalir(input.value);
    input.value = texto;
    this.renglones.update(lista => lista.map((r, i) => (i === indice ? { ...r, [campo]: texto } : r)));
  }

  async recibir(evento?: Event): Promise<void> {
    evento?.preventDefault();
    // Sin saber si el intento anterior quedó, el botón de siempre no manda nada: se decide en el aviso.
    if (this.ocupado || this.incierto()) return;
    this.intentado.set(true);
    const envio = this.elegido();
    if (!envio || !this.puedeRecibir()) return;

    const cuentas = this.cuentas();
    const items = this.renglones().map((r, i) => ({
      item_id: r.item.id,
      cantidad_recibida: cuentas[i].recibida ?? 0,
      averias: cuentas[i].averias ?? 0,
      faltantes: cuentas[i].faltantes,
      observacion: r.observacion.trim() || null,
    }));
    const observacion = this.observacion().trim() || null;
    // La recepción se congela AQUÍ, con su clave: un reintento la reenvía tal cual.
    const cuerpo: NuevaRecepcion = {
      observacion, items, clave_idempotencia: this.clave.para({ envio: envio.id, observacion, items }),
    };
    this.pendiente.set({ envio, cuerpo });
    await this.mandar(envio, cuerpo);
  }

  /** Manda la recepción congelada y decide con la respuesta: hecha, rechazada o incierta. */
  private async mandar(envio: EnvioDetalle, cuerpo: NuevaRecepcion): Promise<void> {
    if (this.ocupado) return;
    this.ocupado = true;
    this.recibiendo.set(true);
    this.rechazo.set(null);
    try {
      const respuesta = await firstValueFrom(this.api.recibir(envio.id, cuerpo));
      // Un 2xx sin `ok: true` o sin acta no prueba nada: es incierto y la clave se conserva.
      if (!esRecepcionRegistrada(respuesta)) throw new RespuestaInesperada();
      this.resolverPendiente();
      this.mostrarRecibido(envio, respuesta);
      this.miniTablero()?.recargar();
      this.elegido.set(null);
      this.intentado.set(false);
      this.cargar();
    } catch (e) {
      const error = leerErrorDeEscritura(e, 'No se pudo registrar la recepción. Inténtalo de nuevo.');
      if (esResultadoIncierto(error)) {
        // No es un rechazo: pudo quedar. Se conserva la recepción y se pide comprobar antes de repetir.
        this.incierto.set(error);
        this.consulta.set(null);
      } else {
        this.pendiente.set(null);
        this.incierto.set(null);
        this.consulta.set(null);
        this.rechazo.set(error);
        // Ya no está pendiente (lo recibió otra persona, o se anuló): la lista se vuelve a pedir.
        if (error.codigo && ['YA_RECIBIDO', 'ENVIO_ANULADO', 'ENVIO_NO_EXISTE'].includes(error.codigo)) this.cargar();
      }
    } finally {
      this.ocupado = false;
      this.recibiendo.set(false);
    }
  }

  private resolverPendiente(): void {
    this.clave.olvidar();
    this.pendiente.set(null);
    this.incierto.set(null);
    this.consulta.set(null);
  }

  // ── Resultado incierto ──

  /** Solo lectura: cómo está el envío ahora en el servidor. */
  async consultarIncierto(): Promise<void> {
    const p = this.pendiente();
    if (!p || !this.incierto() || this.recibiendo() || this.consulta()?.cargando) return;
    this.consulta.set({ cargando: true, error: null, sigueEnCamino: false });
    try {
      const d = await firstValueFrom(this.api.envio(p.envio.id));
      if (this.pendiente() !== p) return;
      if (!esDetalleDe(d, p.envio.id)) throw new RespuestaInesperada();
      if (d.estado === 'ENVIADO') {
        this.consulta.set({ cargando: false, error: null, sigueEnCamino: true });
        return;
      }
      // Ya no está en camino: no se repite nada. Se muestra cómo quedó.
      this.resolverPendiente();
      this.elegido.set(null);
      this.intentado.set(false);
      if ((d.estado === 'RECIBIDO' || d.estado === 'RECIBIDO_CON_NOVEDAD') && d.acta) {
        this.recibido.set({
          envioId: d.id, numero: d.numero, acta: d.acta, correo: d.acta_correo ?? null, repetido: true,
          consultado: true, recibidoPor: d.recibido_por ?? null,
        });
      } else {
        this.avisoLista.set(yaNoPorRecibir(d));
      }
      this.cargar();
    } catch (e) {
      if (this.pendiente() !== p) return;
      this.consulta.set({ cargando: false, error: leerErrorApi(e, 'No se pudo consultar el envío.'), sigueEnCamino: false });
    }
  }

  /** Sigue en camino: se reenvía EXACTAMENTE la recepción del primer intento, con su misma clave. */
  async reintentarPendiente(): Promise<void> {
    const p = this.pendiente();
    if (!p || !this.consultado() || this.ocupado) return;
    await this.mandar(p.envio, p.cuerpo);
  }

  /** Sigue en camino y se prefiere corregir: el formulario se libera (la clave no se olvida). */
  volverAlFormulario(): void {
    if (!this.consultado() || this.recibiendo()) return;
    this.pendiente.set(null);
    this.incierto.set(null);
    this.consulta.set(null);
  }

  private mostrarRecibido(envio: EnvioDetalle, r: RecepcionRegistrada): void {
    this.recibido.set({
      envioId: envio.id, numero: r.numero ?? envio.numero, acta: r.acta, correo: r.correo ?? null, repetido: r.repetido === true,
      consultado: false, recibidoPor: r.acta.recibido_por ?? null,
    });
  }

  // ── Acta ──

  /** Acta de la recepción que se acaba de registrar. */
  actaReciente(salida: 'descargar' | 'imprimir'): void {
    const r = this.recibido();
    if (r) this.dibujarActa(r.acta, salida);
  }

  /** Acta de un envío ya recibido (pestaña «Recibidos»): se pide al servidor. */
  async actaDe(envio: Envio, salida: 'descargar' | 'imprimir' = 'descargar'): Promise<void> {
    this.avisoPdf.set(null);
    try {
      this.dibujarActa(await firstValueFrom(this.api.acta(envio.id)), salida);
    } catch (e) {
      this.avisoPdf.set(leerErrorApi(e, 'No se pudo traer el acta de ese envío.').mensaje);
    }
  }

  private dibujarActa(acta: Acta, salida: 'descargar' | 'imprimir'): void {
    try {
      this.documentos.acta(acta, { salida });
      this.avisoPdf.set(null);
    } catch {
      this.avisoPdf.set('No se pudo generar el PDF del acta en este equipo. La recepción sí quedó registrada.');
    }
  }

  async reenviarActa(): Promise<void> {
    const r = this.recibido();
    if (!r || this.reenviando()) return;
    this.reenviando.set(true);
    try {
      const respuesta = await firstValueFrom(this.api.reenviarActa(r.envioId));
      this.recibido.set({ ...r, correo: respuesta?.correo ?? r.correo });
    } catch (e) {
      const error = leerErrorApi(e, 'No se pudo reenviar el acta.');
      this.recibido.set({
        ...r,
        correo: { enviado: false, estado: 'FALLIDO', destinatario: r.correo?.destinatario ?? null, error: error.mensaje,
          enviado_en: null, intentos: r.correo?.intentos ?? 0 },
      });
    } finally {
      this.reenviando.set(false);
    }
  }
}

/** Por qué un envío que se quiso abrir ya no está por recibir. */
function yaNoPorRecibir(d: EnvioDetalle): string {
  if (d.estado === 'ANULADO') return `La comercializadora anuló el envío ${d.numero}: ya no se puede recibir.`;
  if (d.estado === 'RECIBIDO' || d.estado === 'RECIBIDO_CON_NOVEDAD') {
    const quien = d.recibido_por ? ` por ${d.recibido_por}` : '';
    const acta = d.acta_numero ? ` (acta ${d.acta_numero})` : '';
    return `El envío ${d.numero} ya se recibió${quien}${acta}. Está en la pestaña «Recibidos».`;
  }
  return `El envío ${d.numero} ya no está por recibir: quedó «${estadoDeEnvio(d.estado).texto}».`;
}

/** Las cuentas de un renglón: faltantes = enviadas − recibidas; vendible = recibidas − averías. */
function contar(r: RenglonRecibido): CuentaDeRenglon {
  const enviada = r.item.cantidad;
  const leidaRecibida = leerCantidad(r.recibida);
  const leidaAverias = leerCantidad(r.averias);
  const recibida = leidaRecibida.valor;
  const averias = r.averias.trim() === '' ? 0 : leidaAverias.valor;

  // Si el texto no se pudo leer (decimales, letras), ese es el error; si no, el de las cuentas.
  const errorRecibida = leidaRecibida.error
    ?? (recibida === null ? 'Escribe cuántas llegaron (0 si no llegó ninguna).'
      : recibida > enviada ? `Se enviaron ${enviada}: no pueden llegar más.` : null);
  const errorAverias = leidaAverias.error
    ?? (averias === null ? 'Escribe un número.'
      : recibida !== null && averias > recibida ? 'No pueden ser más que las recibidas.' : null);

  const recibidaValida = recibida !== null && recibida <= enviada ? recibida : null;
  const faltantes = recibidaValida === null ? 0 : enviada - recibidaValida;
  const buenas = recibidaValida === null ? 0 : Math.max(0, recibidaValida - (averias ?? 0));
  return {
    recibida, averias, faltantes, buenas,
    novedad: faltantes > 0 || (averias ?? 0) > 0,
    errorRecibida, errorAverias,
  };
}
