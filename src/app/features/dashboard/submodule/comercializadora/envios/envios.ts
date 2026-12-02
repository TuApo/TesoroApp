import {
  ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Subscription, firstValueFrom } from 'rxjs';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { MiniTableroComercializadora } from '../mini-tablero/mini-tablero-comer';
import { CampoFecha } from '../../tesoreria/compartido/campo-fecha/campo-fecha';
import {
  ComercializadoraApi, CorreoDeEnvio, Envio, EnvioDetalle, EnvioRegistrado, EstadoEnvio, ItemNuevo, NuevoEnvio, Oficina,
  PaginaDeEnvios, ProductoCatalogo,
} from '../servicios/comercializadora-api';
import { DocumentosComercializadora } from '../servicios/documentos';
import { ErrorApi, RespuestaInesperada, esResultadoIncierto, leerErrorApi, leerErrorDeEscritura } from '../utiles/errores';
import { correoSinEnviar, estadoDeCorreo, estadoDeEnvio } from '../utiles/etiquetas';
import {
  aNumero, cantidadAlEntrar, cantidadAlSalir, conMiles, fechaCorta, fechaHora, hoyBogota, leerCantidad, montoAlEntrar,
  montoAlSalir, pesos, sumarDias, tieneCentavos, unidades,
} from '../utiles/formato';
import { ClaveDeEnvio } from '../utiles/idempotencia';

/** Pestañas de la lista: cada una es un grupo de estados. */
type Pestana = 'todos' | 'camino' | 'recibidos' | 'novedad' | 'anulados';

const ESTADOS_DE_PESTANA: Record<Pestana, EstadoEnvio[]> = {
  todos: [],
  camino: ['ENVIADO'],
  recibidos: ['RECIBIDO', 'RECIBIDO_CON_NOVEDAD'],
  novedad: ['RECIBIDO_CON_NOVEDAD'],
  anulados: ['ANULADO'],
};

/** Un renglón del formulario de envío, tal como se va escribiendo. */
interface Renglon {
  /** Para el `track` de la plantilla (los renglones se pueden quitar del medio). */
  uid: number;
  /** Código del catálogo, o `null` si es un producto que se escribe a mano. */
  sku: string | null;
  nombre: string;
  /** Lo escrito tal cual: nunca se reescribe mientras se teclea (regla única de montos). */
  cantidad: string;
  valor: string;
  /** Se escribieron centavos en el valor: no se envían y el aviso sigue a la vista después de salir del campo. */
  centavos: boolean;
}

interface ErroresDeRenglon {
  nombre: string | null;
  cantidad: string | null;
  valor: string | null;
}

/**
 * La petición del primer intento, CONGELADA con su clave: un reintento reenvía exactamente esto,
 * aunque el formulario se hubiera podido tocar. Existe desde que se pulsa «Registrar» hasta que el
 * servidor da un resultado claro (o se comprueba que el envío ya había quedado).
 */
interface EnvioPendiente {
  cuerpo: NuevoEnvio;
  oficina: string;
  unidades: number;
  total: number;
}

/** La consulta que se hace tras un resultado incierto: los envíos recientes a esa oficina. */
interface ConsultaDeIncierto {
  cargando: boolean;
  error: ErrorApi | null;
  /** `null` mientras no haya respondido. */
  envios: Envio[] | null;
}

/** Un 2xx solo es «registrado» si el cuerpo lo dice; vacío o raro es un resultado incierto. */
function esEnvioRegistrado(r: unknown): r is EnvioRegistrado {
  const e = r as EnvioRegistrado | null;
  return !!e && typeof e === 'object' && e.ok === true && typeof e.id === 'number' && typeof e.numero === 'string';
}

const CORREO_DESCONOCIDO: CorreoDeEnvio = {
  enviado: false, estado: null, destinatario: null, enviado_en: null, intentos: 0,
  error: 'El servidor no dijo cómo quedó el aviso por correo: míralo en el detalle del envío.',
};

const TITULOS: Record<string, string> = {
  OFICINA_INACTIVA: 'Esa oficina está desactivada',
  OFICINA_NO_EXISTE: 'Esa oficina ya no existe',
  YA_RECIBIDO: 'La oficina ya recibió ese envío',
  YA_ANULADO: 'Ese envío ya estaba anulado',
  ENVIO_ANULADO: 'Ese envío está anulado',
  SIN_RECEPCION: 'Ese envío todavía no se ha recibido',
  DEMASIADOS_REINTENTOS: 'Ese correo ya se intentó varias veces',
  MIGRACION_PENDIENTE: 'El módulo todavía no está habilitado',
};

const MAX_RENGLONES = 100;
const MAX_CANTIDAD = 100000;
/** El mismo tope del servidor (`EnviosService.MAX_VALOR`). */
const MAX_VALOR = 999_999_999;

/**
 * Envíos de la comercializadora a las oficinas.
 *
 * Arriba se registra un envío (oficina y varios productos, cada uno con su cantidad y su valor
 * unitario de ESTE envío); al guardarlo el servidor numera el comprobante de egreso (`ENV-…`) y
 * le avisa por correo al encargado de la oficina. Si el correo no sale, el envío queda registrado
 * igual: se dice aquí y se puede reenviar. Abajo, todos los envíos con su estado; desde el detalle
 * se imprime el comprobante, se reenvía el aviso, se anula (mientras no se haya recibido) y,
 * cuando la oficina recibe, se ve el acta.
 *
 * Quién envía o anula lo pone el servidor con la sesión.
 *
 * Doble envío (patrón de autorizaciones): al pulsar «Registrar» la petición queda CONGELADA con su
 * clave de idempotencia y el formulario se bloquea mientras va en vuelo. Si no llega una respuesta
 * clara (sin red, cualquier 5xx o un 2xx sin `ok: true`) la pantalla dice «No se sabe si quedó»,
 * el formulario sigue bloqueado (ni «Cancelar» ni «Nuevo envío» olvidan la clave) y ofrece
 * consultar los envíos recientes a esa oficina antes de reintentar; el reintento reenvía
 * exactamente la petición original. La ruta no se abandona con un envío sin resolver.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-com-envios',
  standalone: true,
  imports: [RouterLink, MatIconModule, MiniTableroComercializadora, CampoFecha, ...TABLA_ESTANDAR],
  templateUrl: './envios.html',
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/comercializadora.css', './envios.css'],
})
export class EnviosComercializadora {

  private readonly api = inject(ComercializadoraApi);
  private readonly documentos = inject(DocumentosComercializadora);
  private readonly formulario = viewChild<ElementRef<HTMLElement>>('formulario');
  private readonly miniTablero = viewChild(MiniTableroComercializadora);
  private readonly injector = inject(Injector);
  private readonly panelDetalle = viewChild<ElementRef<HTMLElement>>('panelDetalle');

  readonly pesos = pesos;
  readonly unidades = unidades;
  readonly fechaCorta = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly estadoDeEnvio = estadoDeEnvio;
  readonly estadoDeCorreo = estadoDeCorreo;
  readonly correoSinEnviar = correoSinEnviar;

  // ── Oficinas (para el formulario y el filtro) ──
  readonly oficinas = signal<Oficina[]>([]);
  readonly oficinasActivas = computed(() => this.oficinas().filter(o => o.activa));
  readonly errorOficinas = signal<ErrorApi | null>(null);

  // ── Formulario de envío ──
  readonly formularioAbierto = signal(false);
  readonly oficinaId = signal<number | null>(null);
  readonly observacion = signal('');
  readonly renglones = signal<Renglon[]>([]);
  readonly intentado = signal(false);
  readonly registrando = signal(false);
  readonly rechazo = signal<ErrorApi | null>(null);
  /** El envío recién registrado (para mostrar su número, su correo y el comprobante). */
  readonly registrado = signal<EnvioDetalle | null>(null);
  readonly registradoRepetido = signal(false);
  /** La petición del primer intento, congelada con su clave (ver {@link EnvioPendiente}). */
  readonly pendiente = signal<EnvioPendiente | null>(null);
  /** No llegó una respuesta clara: no se sabe si el envío quedó. Bloquea el formulario. */
  readonly incierto = signal<ErrorApi | null>(null);
  readonly consulta = signal<ConsultaDeIncierto | null>(null);
  /** Ya se consultó (y respondió bien) tras el resultado incierto: se puede decidir. */
  readonly consultado = computed(() => {
    const c = this.consulta();
    return !!c && !c.cargando && !c.error && c.envios !== null;
  });
  /** Con un envío en vuelo o sin saber si quedó, nada del formulario se toca. */
  readonly bloqueado = computed(() => this.registrando() || !!this.incierto());
  private siguienteUid = 1;
  private ocupado = false;
  private enfocarFormularioPendiente = false;
  private readonly clave = new ClaveDeEnvio();

  readonly oficinaElegida = computed(() => this.oficinas().find(o => o.id === this.oficinaId()) ?? null);

  readonly erroresDeRenglones = computed<ErroresDeRenglon[]>(() => this.renglones().map(r => {
    const cantidad = leerCantidad(r.cantidad);
    const valor = aNumero(r.valor);
    return {
      nombre: r.nombre.trim().length < 2 ? 'Escribe el producto.' : (r.nombre.trim().length > 255 ? 'Máximo 255 letras.' : null),
      cantidad: cantidad.error
        ?? (cantidad.valor === null || cantidad.valor < 1 ? 'Mayor que cero.'
          : (cantidad.valor > MAX_CANTIDAD ? `Máximo ${conMiles(MAX_CANTIDAD)}.` : null)),
      valor: valor === null || valor < 1 ? 'Mayor que cero.' : (valor > MAX_VALOR ? `Máximo ${pesos(MAX_VALOR)}.` : null),
    };
  }));

  readonly totalUnidades = computed(() => this.renglones().reduce((s, r) => s + (leerCantidad(r.cantidad).valor ?? 0), 0));
  readonly totalValor = computed(() => this.renglones().reduce((s, r) => s + this.subtotal(r), 0));

  readonly errorOficina = computed<string | null>(() => (this.oficinaId() === null ? 'Elige la oficina.' : null));
  readonly errorRenglones = computed<string | null>(() => (this.renglones().length === 0 ? 'Agrega al menos un producto.' : null));
  readonly renglonesValidos = computed(() => this.erroresDeRenglones().every(e => !e.nombre && !e.cantidad && !e.valor));
  readonly valido = computed(() => !this.errorOficina() && !this.errorRenglones() && this.renglonesValidos());
  readonly puedeAgregar = computed(() => this.renglones().length < MAX_RENGLONES);

  /**
   * «Botones de combos»: los productos que más salen en los envíos que se ven en la lista, con su
   * último valor unitario. Un toque los pone en el envío (o lleva a su renglón si ya está).
   */
  readonly frecuentes = computed<ProductoCatalogo[]>(() => combosFrecuentes(this.filas()));

  // ── Catálogo de productos ──
  readonly busquedaCatalogo = signal('');
  readonly catalogo = signal<ProductoCatalogo[]>([]);
  readonly buscandoCatalogo = signal(false);
  readonly errorCatalogo = signal<string | null>(null);
  private turnoCatalogo = 0;
  private relojCatalogo: ReturnType<typeof setTimeout> | null = null;

  // ── Lista ──
  readonly pestana = signal<Pestana>('todos');
  readonly filtroOficina = signal<number | null>(null);
  readonly desde = signal('');
  readonly hasta = signal('');
  readonly filas = signal<Envio[]>([]);
  readonly total = signal(0);
  readonly totales = signal<PaginaDeEnvios['totales'] | null>(null);
  readonly porEstado = signal<PaginaDeEnvios['por_estado']>({});
  readonly pagina = signal(0);
  readonly porPagina = signal(50);
  readonly cargando = signal(false);
  readonly error = signal<ErrorApi | null>(null);
  readonly sinPermiso = computed(() => this.error()?.sinPermiso === true);
  private q = '';
  private turno = 0;
  private peticion: Subscription | null = null;

  readonly errorRango = computed<string | null>(() => {
    const desde = this.desde();
    const hasta = this.hasta();
    return desde && hasta && desde > hasta ? 'La fecha inicial no puede ser posterior a la final.' : null;
  });

  readonly cuentaDe = computed<Record<Pestana, number>>(() => {
    const e = this.porEstado();
    const n = (k: EstadoEnvio) => e[k] ?? 0;
    return {
      todos: n('ENVIADO') + n('RECIBIDO') + n('RECIBIDO_CON_NOVEDAD') + n('ANULADO'),
      camino: n('ENVIADO'),
      recibidos: n('RECIBIDO') + n('RECIBIDO_CON_NOVEDAD'),
      novedad: n('RECIBIDO_CON_NOVEDAD'),
      anulados: n('ANULADO'),
    };
  });

  // ── Detalle ──
  readonly detalle = signal<EnvioDetalle | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly errorDetalle = signal<ErrorApi | null>(null);
  readonly anulando = signal(false);
  readonly motivoAbierto = signal(false);
  readonly motivo = signal('');
  readonly motivoIntentado = signal(false);
  readonly reenviando = signal(false);
  readonly rechazoDetalle = signal<ErrorApi | null>(null);
  readonly avisoDetalle = signal<string | null>(null);
  private enfocarDetallePendiente = false;
  private turnoDetalle = 0;

  readonly errorMotivo = computed<string | null>(() =>
    this.motivo().trim().length < 5 ? 'Escribe por qué se anula (mínimo 5 letras).' : null);

  readonly tituloRechazo = computed(() => this.titulo(this.rechazo(), 'No se registró el envío'));
  readonly tituloRechazoDetalle = computed(() => this.titulo(this.rechazoDetalle(), 'No se pudo completar'));

  // ── Tabla ──
  readonly columnas: ColumnaTabla<Envio>[] = [
    { id: 'numero', header: 'Envío', ordenable: false, filtrable: false, tarjeta: 'subtitulo', minAncho: '150px', valor: e => e.numero },
    { id: 'fecha', header: 'Fecha', ordenable: false, filtrable: false, tarjeta: 'meta',
      valor: e => e.enviado_en ?? '', formato: e => fechaHora(e.enviado_en) || '—' },
    { id: 'oficina', header: 'Oficina', ordenable: false, filtrable: false, tarjeta: 'titulo', minAncho: '120px',
      valor: e => e.oficina },
    { id: 'productos', header: 'Productos', ordenable: false, filtrable: false, tarjeta: 'cuerpo', minAncho: '200px',
      valor: e => e.productos },
    { id: 'unidades', header: 'Unidades', ordenable: false, filtrable: false, align: 'right', prioridad: 2, tarjeta: 'meta',
      valor: e => e.total_unidades, formato: e => unidades(e.total_unidades) },
    { id: 'valor', header: 'Valor', ordenable: false, filtrable: false, align: 'right', tarjeta: 'meta', minAncho: '120px',
      valor: e => e.total, formato: e => pesos(e.total), copiaTexto: e => String(e.total) },
    { id: 'estado', header: 'Estado', ordenable: false, filtrable: false, align: 'center', tarjeta: 'badge',
      valor: e => estadoDeEnvio(e.estado).texto,
      badge: e => ({
        texto: estadoDeEnvio(e.estado).texto,
        tono: e.estado === 'ENVIADO' ? 'info' : e.estado === 'RECIBIDO' ? 'ok' : e.estado === 'RECIBIDO_CON_NOVEDAD' ? 'warn' : 'neutro',
      }) },
    { id: 'correo', header: 'Aviso', ordenable: false, filtrable: false, align: 'center', prioridad: 2, tarjeta: 'meta',
      valor: e => estadoDeCorreo(e.correo).texto,
      badge: e => ({
        texto: estadoDeCorreo(e.correo).texto,
        tono: e.correo?.estado === 'ENVIADO' ? 'ok' : e.correo?.estado === 'FALLIDO' ? 'danger'
          : e.correo?.estado === 'DESHABILITADO' ? 'neutro' : 'warn',
      }) },
    { id: 'acta', header: 'Acta', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'meta',
      valor: e => e.acta_numero ?? '', formato: e => e.acta_numero || '—' },
    { id: 'enviado_por', header: 'Envió', ordenable: false, filtrable: false, prioridad: 3, tarjeta: 'meta',
      valor: e => e.enviado_por ?? '' },
  ];

  readonly idFila = (e: Envio) => e.id;

  constructor() {
    this.cargarOficinas();
    this.cargar();

    effect(() => {
      const formulario = this.formulario();
      if (formulario && this.enfocarFormularioPendiente) {
        this.enfocarFormularioPendiente = false;
        formulario.nativeElement.scrollIntoView?.({ block: 'nearest' });
        formulario.nativeElement.querySelector<HTMLSelectElement>('select')?.focus();
      }
    });
    effect(() => {
      const panel = this.panelDetalle();
      if (panel && this.enfocarDetallePendiente) {
        this.enfocarDetallePendiente = false;
        panel.nativeElement.scrollIntoView?.({ block: 'nearest' });
      }
    });
  }

  private titulo(r: ErrorApi | null, porDefecto: string): string {
    if (!r) return '';
    // Sin respuesta clara (sin red, 5xx, 2xx raro) no se afirma que «no se hizo»: no se sabe.
    if (esResultadoIncierto(r)) return 'No se sabe si quedó hecho';
    return (r.codigo && TITULOS[r.codigo]) || porDefecto;
  }

  /** Hay un envío sin terminar: la pantalla no se abandona hasta ver su resultado (guarda de la ruta). */
  enVuelo(): boolean {
    return this.bloqueado() || this.anulando() || this.reenviando();
  }

  // ── Oficinas ──

  async cargarOficinas(): Promise<void> {
    this.errorOficinas.set(null);
    try {
      this.oficinas.set((await firstValueFrom(this.api.oficinas())) ?? []);
    } catch (e) {
      this.oficinas.set([]);
      this.errorOficinas.set(leerErrorApi(e, 'No se pudieron cargar las oficinas.'));
    }
  }

  // ── Formulario ──

  abrirFormulario(): void {
    // Con un envío en vuelo o sin saber si quedó, no se empieza otro (sería la puerta del duplicado).
    if (this.bloqueado()) return;
    this.oficinaId.set(null);
    this.observacion.set('');
    this.renglones.set([this.renglonVacio()]);
    this.intentado.set(false);
    this.rechazo.set(null);
    this.registrado.set(null);
    // La clave NO se olvida aquí: solo cuando el servidor confirma. Con otros datos, `para()` da otra.
    this.busquedaCatalogo.set('');
    this.catalogo.set([]);
    this.errorCatalogo.set(null);
    this.enfocarFormularioPendiente = true;
    this.formularioAbierto.set(true);
    if (!this.oficinas().length) this.cargarOficinas();
  }

  cerrarFormulario(): void {
    if (this.bloqueado()) return;
    this.formularioAbierto.set(false);
    this.rechazo.set(null);
    this.intentado.set(false);
  }

  elegirOficina(valor: string): void {
    if (this.bloqueado()) return;
    this.oficinaId.set(valor ? Number(valor) : null);
  }

  escribirObservacion(texto: string): void {
    if (this.bloqueado()) return;
    this.observacion.set(texto);
  }

  private renglonVacio(): Renglon {
    return { uid: this.siguienteUid++, sku: null, nombre: '', cantidad: '', valor: '', centavos: false };
  }

  agregarRenglon(): void {
    if (!this.puedeAgregar() || this.bloqueado()) return;
    this.renglones.update(lista => [...lista, this.renglonVacio()]);
  }

  /** Añade un producto del catálogo (su código queda fijo; el valor sugerido es el último usado, en pesos enteros). */
  /** El producto ya tiene renglón en el envío que se arma. */
  enElEnvio(sku: string): boolean {
    return this.renglones().some(r => r.sku === sku);
  }

  /** Botón de combo: si el producto ya está en el envío, el cursor va a su cantidad; si no, se agrega. */
  agregarCombo(p: ProductoCatalogo): void {
    if (this.bloqueado()) return;
    const existente = this.renglones().find(r => r.sku === p.sku);
    if (!existente) {
      if (!this.puedeAgregar()) return;
      this.agregarDelCatalogo(p);
    }
    const uid = existente?.uid ?? this.renglones()[this.renglones().length - 1]?.uid;
    if (uid === undefined) return;
    afterNextRender(() => (document.getElementById(`env-cantidad-${uid}`) as HTMLInputElement | null)?.focus(),
      { injector: this.injector });
  }

  agregarDelCatalogo(p: ProductoCatalogo): void {
    if (!this.puedeAgregar() || this.bloqueado()) return;
    const ultimo = Number(p.ultimo_valor_unitario);
    const nuevo: Renglon = {
      uid: this.siguienteUid++, sku: p.sku, nombre: p.nombre, cantidad: '',
      valor: Number.isFinite(ultimo) && ultimo >= 1 ? conMiles(Math.trunc(ultimo)) : '', centavos: false,
    };
    this.renglones.update(lista => {
      // Si solo está el renglón vacío inicial, el del catálogo lo reemplaza.
      const soloVacio = lista.length === 1 && !lista[0].sku && !lista[0].nombre.trim() && !lista[0].cantidad && !lista[0].valor;
      return soloVacio ? [nuevo] : [...lista, nuevo];
    });
  }

  quitarRenglon(uid: number): void {
    if (this.bloqueado()) return;
    this.renglones.update(lista => lista.filter(r => r.uid !== uid));
  }

  /**
   * Lo que se teclea o pega se guarda TAL CUAL (el campo no se reescribe mientras se escribe): así
   * «4.800,00» es 4.800 con centavos ignorados, y no 480.000. Ver la regla en `utiles/formato.ts`.
   */
  escribir(uid: number, campo: 'nombre' | 'cantidad' | 'valor', texto: string): void {
    if (this.bloqueado()) return;
    this.renglones.update(lista => lista.map(r => {
      if (r.uid !== uid) return r;
      if (campo === 'nombre') return { ...r, nombre: texto };
      if (campo === 'cantidad') return { ...r, cantidad: texto };
      return { ...r, valor: texto, centavos: tieneCentavos(texto) };
    }));
  }

  /** Al entrar al campo quedan solo las cifras: borrar una no cambia el sentido de un punto. */
  alEntrar(uid: number, campo: 'cantidad' | 'valor', input: HTMLInputElement): void {
    if (this.bloqueado()) return;
    const texto = campo === 'valor' ? montoAlEntrar(input.value) : cantidadAlEntrar(input.value);
    input.value = texto;
    // El aviso de centavos se conserva: lo que se teclee después lo vuelve a decidir.
    this.renglones.update(lista => lista.map(r => (r.uid === uid ? { ...r, [campo]: texto } : r)));
  }

  /** Al salir queda el entero con puntos de miles: exactamente lo que se va a enviar. */
  alSalir(uid: number, campo: 'cantidad' | 'valor', input: HTMLInputElement): void {
    if (this.bloqueado()) return;
    const escrito = input.value;
    const texto = campo === 'valor' ? montoAlSalir(escrito) : cantidadAlSalir(escrito);
    input.value = texto;
    this.renglones.update(lista => lista.map(r => {
      if (r.uid !== uid) return r;
      return campo === 'valor' ? { ...r, valor: texto, centavos: tieneCentavos(escrito) } : { ...r, cantidad: texto };
    }));
  }

  /** El valor unitario que se enviará, en pesos enteros (`null` si no se puede leer). */
  valorUnitario(r: Renglon): number | null {
    return aNumero(r.valor);
  }

  subtotal(r: Renglon): number {
    return (leerCantidad(r.cantidad).valor ?? 0) * (aNumero(r.valor) ?? 0);
  }

  buscarEnCatalogo(texto: string): void {
    this.busquedaCatalogo.set(texto);
    if (this.relojCatalogo) clearTimeout(this.relojCatalogo);
    const q = texto.trim();
    if (q.length < 2) {
      this.turnoCatalogo++;
      this.catalogo.set([]);
      this.buscandoCatalogo.set(false);
      this.errorCatalogo.set(null);
      return;
    }
    this.buscandoCatalogo.set(true);
    // Se espera a que deje de teclear: una consulta por palabra, no por letra.
    this.relojCatalogo = setTimeout(() => this.consultarCatalogo(q), 300);
  }

  private async consultarCatalogo(q: string): Promise<void> {
    const turno = ++this.turnoCatalogo;
    try {
      const encontrados = await firstValueFrom(this.api.productos(q, 12));
      if (turno !== this.turnoCatalogo) return;
      this.catalogo.set(encontrados ?? []);
      this.errorCatalogo.set(null);
    } catch (e) {
      if (turno !== this.turnoCatalogo) return;
      this.catalogo.set([]);
      this.errorCatalogo.set(leerErrorApi(e, 'No se pudo consultar el catálogo.').mensaje);
    } finally {
      if (turno === this.turnoCatalogo) this.buscandoCatalogo.set(false);
    }
  }

  async registrar(evento?: Event): Promise<void> {
    evento?.preventDefault();
    // Sin saber si el intento anterior quedó, el botón de siempre no manda nada: se decide en el aviso.
    if (this.ocupado || this.incierto()) return;
    this.intentado.set(true);
    const oficinaId = this.oficinaId();
    if (oficinaId === null || !this.valido()) return;

    const items: ItemNuevo[] = this.renglones().map(r => ({
      sku: r.sku, nombre: r.nombre.trim(), cantidad: leerCantidad(r.cantidad).valor ?? 0, valor_unitario: aNumero(r.valor) ?? 0,
    }));
    const observacion = this.observacion().trim() || null;
    // La petición se congela AQUÍ, con su clave: un reintento la reenvía tal cual.
    const cuerpo: NuevoEnvio = {
      oficina_id: oficinaId, observacion, items,
      clave_idempotencia: this.clave.para({ oficinaId, observacion, items }),
    };
    this.pendiente.set({
      cuerpo, oficina: this.oficinaElegida()?.nombre ?? '', unidades: this.totalUnidades(), total: this.totalValor(),
    });
    await this.mandar(cuerpo);
  }

  /** Manda la petición congelada y decide con la respuesta: hecho, rechazado o incierto. */
  private async mandar(cuerpo: NuevoEnvio): Promise<void> {
    if (this.ocupado) return;
    this.ocupado = true;
    this.registrando.set(true);
    this.rechazo.set(null);
    try {
      const respuesta = await firstValueFrom(this.api.registrarEnvio(cuerpo));
      // Un 2xx sin `ok: true` (vacío, cortado, otro formato) no prueba nada: es incierto y la clave se conserva.
      if (!esEnvioRegistrado(respuesta)) throw new RespuestaInesperada();
      this.resolverPendiente();
      this.registrado.set({ ...respuesta, correo: respuesta.correo ?? CORREO_DESCONOCIDO });
      this.miniTablero()?.recargar();
      this.registradoRepetido.set(respuesta.repetido === true);
      this.formularioAbierto.set(false);
      this.intentado.set(false);
      this.pagina.set(0);
      this.cargar();
    } catch (e) {
      const error = leerErrorDeEscritura(e, 'No se pudo registrar el envío. Inténtalo de nuevo.');
      if (esResultadoIncierto(error)) {
        // No es un rechazo: pudo quedar. Se conserva la petición y se pide comprobar antes de repetir.
        this.incierto.set(error);
        this.consulta.set(null);
      } else {
        // Rechazo claro del servidor: no se creó nada y el formulario vuelve a quedar libre para corregir.
        this.pendiente.set(null);
        this.incierto.set(null);
        this.consulta.set(null);
        this.rechazo.set(error);
      }
    } finally {
      this.ocupado = false;
      this.registrando.set(false);
    }
  }

  /** El servidor ya dio el resultado (o se comprobó que el envío había quedado): la siguiente es otra operación. */
  private resolverPendiente(): void {
    this.clave.olvidar();
    this.pendiente.set(null);
    this.incierto.set(null);
    this.consulta.set(null);
  }

  // ── Resultado incierto ──

  /** Solo lectura: los envíos de ayer y hoy a la oficina del intento (el que quedó aparecería ahí). */
  async consultarIncierto(): Promise<void> {
    const p = this.pendiente();
    if (!p || !this.incierto() || this.registrando() || this.consulta()?.cargando) return;
    this.consulta.set({ cargando: true, error: null, envios: null });
    try {
      const hoy = hoyBogota();
      const pagina = await firstValueFrom(this.api.envios({
        oficina_id: p.cuerpo.oficina_id, desde: sumarDias(hoy, -1), hasta: hoy, pagina: 0, por_pagina: 50,
      }));
      if (this.pendiente() !== p) return;
      this.consulta.set({ cargando: false, error: null, envios: pagina?.items ?? [] });
    } catch (e) {
      if (this.pendiente() !== p) return;
      this.consulta.set({ cargando: false, error: leerErrorApi(e, 'No se pudieron consultar los envíos recientes.'), envios: null });
    }
  }

  /** Un envío de la consulta tiene la misma oficina, las mismas unidades y el mismo valor que el intento. */
  coincide(e: Envio): boolean {
    const p = this.pendiente();
    return !!p && e.estado !== 'ANULADO' && e.oficina_id === p.cuerpo.oficina_id
      && e.total_unidades === p.unidades && e.total === p.total;
  }

  /** La persona reconoce su envío en la consulta: sí había quedado. No se repite nada. */
  async esEste(envio: Envio): Promise<void> {
    if (!this.consultado() || this.registrando()) return;
    this.resolverPendiente();
    this.formularioAbierto.set(false);
    this.intentado.set(false);
    this.cargar();
    await this.ver(envio);
    if (this.detalle()?.id === envio.id) {
      this.avisoDetalle.set(`El envío sí había quedado registrado: es el ${envio.numero}. No hace falta repetirlo.`);
    }
  }

  /** No aparece: se reenvía EXACTAMENTE la petición del primer intento, con su misma clave. */
  async reintentarPendiente(): Promise<void> {
    const p = this.pendiente();
    if (!p || !this.consultado() || this.ocupado) return;
    await this.mandar(p.cuerpo);
  }

  /**
   * No aparece y se prefiere corregir antes de reintentar: el formulario se libera. La clave no se
   * olvida: si se vuelve a registrar sin cambiar nada, viaja la misma y el servidor no duplica.
   */
  volverAlFormulario(): void {
    if (!this.consultado() || this.registrando()) return;
    this.pendiente.set(null);
    this.incierto.set(null);
    this.consulta.set(null);
  }

  // ── Lista ──

  cambiarPestana(pestana: Pestana): void {
    if (this.pestana() === pestana) return;
    this.pestana.set(pestana);
    this.pagina.set(0);
    this.cargar();
  }

  filtrarOficina(valor: string): void {
    this.filtroOficina.set(valor ? Number(valor) : null);
    this.pagina.set(0);
    this.cargar();
  }

  aplicarFechas(evento?: Event): void {
    evento?.preventDefault();
    if (this.errorRango()) return;
    this.pagina.set(0);
    this.cargar();
  }

  limpiarFechas(): void {
    this.desde.set('');
    this.hasta.set('');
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
    const turno = ++this.turno;
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = this.api.envios({
      estado: ESTADOS_DE_PESTANA[this.pestana()], oficina_id: this.filtroOficina(),
      desde: this.desde(), hasta: this.hasta(), q: this.q, pagina: this.pagina(), por_pagina: this.porPagina(),
    }).subscribe({
      next: r => {
        if (turno !== this.turno) return;
        this.filas.set(r?.items ?? []);
        this.total.set(r?.total ?? 0);
        this.totales.set(r?.totales ?? null);
        this.porEstado.set(r?.por_estado ?? {});
        this.cargando.set(false);
      },
      error: e => {
        if (turno !== this.turno) return;
        this.filas.set([]);
        this.total.set(0);
        this.totales.set(null);
        this.cargando.set(false);
        this.error.set(leerErrorApi(e, 'No se pudo cargar la lista de envíos.'));
      },
    });
  }

  // ── Detalle ──

  async ver(envio: Envio | EnvioDetalle): Promise<void> {
    const turno = ++this.turnoDetalle;
    this.cargandoDetalle.set(true);
    this.errorDetalle.set(null);
    this.rechazoDetalle.set(null);
    this.avisoDetalle.set(null);
    this.motivoAbierto.set(false);
    this.motivo.set('');
    this.motivoIntentado.set(false);
    this.enfocarDetallePendiente = true;
    try {
      const detalle = await firstValueFrom(this.api.envio(envio.id));
      if (turno !== this.turnoDetalle) return;
      this.detalle.set(detalle);
    } catch (e) {
      if (turno !== this.turnoDetalle) return;
      this.detalle.set(null);
      this.errorDetalle.set(leerErrorApi(e, 'No se pudo abrir el envío.'));
    } finally {
      if (turno === this.turnoDetalle) this.cargandoDetalle.set(false);
    }
  }

  cerrarDetalle(): void {
    this.turnoDetalle++;
    this.detalle.set(null);
    this.errorDetalle.set(null);
    this.rechazoDetalle.set(null);
    this.avisoDetalle.set(null);
    this.motivoAbierto.set(false);
    this.cargandoDetalle.set(false);
  }

  comprobante(envio: EnvioDetalle, salida: 'descargar' | 'imprimir'): void {
    try {
      this.documentos.comprobante(envio.comprobante, { salida });
      this.avisoDetalle.set(null);
    } catch {
      this.avisoDetalle.set('No se pudo generar el PDF del comprobante en este equipo. El envío sí está registrado.');
    }
  }

  acta(envio: EnvioDetalle, salida: 'descargar' | 'imprimir'): void {
    if (!envio.acta) return;
    try {
      this.documentos.acta(envio.acta, { salida });
      this.avisoDetalle.set(null);
    } catch {
      this.avisoDetalle.set('No se pudo generar el PDF del acta en este equipo.');
    }
  }

  /** Reenvía el aviso al encargado (envío en camino) o el acta (ya recibido). */
  async reenviar(envio: EnvioDetalle, tipo: 'ENVIO' | 'ACTA'): Promise<void> {
    if (this.reenviando()) return;
    this.reenviando.set(true);
    this.rechazoDetalle.set(null);
    this.avisoDetalle.set(null);
    try {
      const r = await firstValueFrom(this.api.reenviarCorreo(envio.id, tipo));
      const correo = r?.correo ?? null;
      // El detalle (el abierto o el recién registrado) se queda con el estado nuevo del correo.
      const poner = (d: EnvioDetalle | null) =>
        d && d.id === envio.id && correo ? (tipo === 'ACTA' ? { ...d, acta_correo: correo } : { ...d, correo }) : d;
      this.detalle.update(poner);
      this.registrado.update(poner);
      this.avisoDetalle.set(correo?.enviado
        ? `Correo enviado a ${correo.destinatario}.`
        : `El correo no salió: ${correo?.error || 'el servicio de correos no lo confirmó'}.`);
      this.cargar();
    } catch (e) {
      const error = leerErrorDeEscritura(e, 'No se pudo reenviar el correo.');
      this.rechazoDetalle.set(error);
      // Sin respuesta clara el correo pudo salir: el detalle dice cómo quedó.
      if (esResultadoIncierto(error) && this.detalle()?.id === envio.id) this.refrescarDetalle(envio.id);
    } finally {
      this.reenviando.set(false);
    }
  }

  pedirMotivo(): void {
    this.motivo.set('');
    this.motivoIntentado.set(false);
    this.rechazoDetalle.set(null);
    this.motivoAbierto.set(true);
  }

  async anular(envio: EnvioDetalle, evento?: Event): Promise<void> {
    evento?.preventDefault();
    if (this.anulando()) return;
    this.motivoIntentado.set(true);
    if (this.errorMotivo()) return;
    this.anulando.set(true);
    this.rechazoDetalle.set(null);
    try {
      const respuesta = await firstValueFrom(this.api.anularEnvio(envio.id, this.motivo().trim()));
      this.detalle.set(respuesta);
      if (this.registrado()?.id === envio.id) this.registrado.set(null);
      this.motivoAbierto.set(false);
      this.avisoDetalle.set(`El envío ${envio.numero} quedó anulado.`);
      this.cargar();
    } catch (e) {
      const error = leerErrorDeEscritura(e, 'No se pudo anular el envío.');
      this.rechazoDetalle.set(error);
      // Si ya no está en camino (la oficina lo recibió entre tanto), o no se sabe si la anulación
      // quedó, se muestra como está ahora en el servidor.
      if (error.codigo === 'YA_RECIBIDO' || error.codigo === 'YA_ANULADO' || esResultadoIncierto(error)) {
        this.motivoAbierto.set(false);
        this.refrescarDetalle(envio.id);
        this.cargar();
      }
    } finally {
      this.anulando.set(false);
    }
  }

  private async refrescarDetalle(id: number): Promise<void> {
    try {
      const detalle = await firstValueFrom(this.api.envio(id));
      if (this.detalle()?.id === id) this.detalle.set(detalle);
    } catch {
      // Se queda con lo que había: el mensaje del rechazo ya explica qué pasó.
    }
  }
}

/** Cuántos botones de combos se muestran. */
export const MAXIMO_COMBOS_FRECUENTES = 8;

/**
 * Los productos más enviados en `envios` (sin los anulados), del más frecuente al menos, con el
 * valor unitario del envío más reciente en que aparecen (la lista llega del más nuevo al más viejo).
 */
export function combosFrecuentes(envios: Envio[], maximo = MAXIMO_COMBOS_FRECUENTES): ProductoCatalogo[] {
  const cuenta = new Map<string, { producto: ProductoCatalogo; veces: number; orden: number }>();
  let orden = 0;
  for (const envio of envios ?? []) {
    if (envio.estado === 'ANULADO') continue;
    for (const item of envio.items ?? []) {
      if (!item?.sku) continue;
      const visto = cuenta.get(item.sku);
      if (visto) {
        visto.veces++;
      } else {
        cuenta.set(item.sku, {
          producto: { sku: item.sku, nombre: item.nombre, unidad: null, ultimo_valor_unitario: Number(item.valor_unitario) || null },
          veces: 1, orden: orden++,
        });
      }
    }
  }
  return [...cuenta.values()]
    .sort((a, b) => b.veces - a.veces || a.orden - b.orden)
    .slice(0, Math.max(0, maximo))
    .map(c => c.producto);
}
