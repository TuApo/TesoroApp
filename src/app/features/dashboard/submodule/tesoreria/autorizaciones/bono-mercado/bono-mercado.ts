import {
  ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, output, signal, untracked, viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';

import { SedeScopeService } from '@/app/shared/services/sede-scope/sede-scope.service';
import { BuscadorPersona } from '../../../treasury/components/buscador-persona/buscador-persona';
import { FichaPersona } from '../../../treasury/components/ficha-persona/ficha-persona';
import { ResultadoBusqueda } from '../../../treasury/service/tesoreria-api.service';
import { HistorialRecienteAutz } from '../componentes/historial-reciente/historial-reciente';
import { PanelPersonaAutz } from '../componentes/panel-persona/panel-persona';
import { ResultadoAutorizacion } from '../componentes/resultado-autorizacion/resultado-autorizacion';
import {
  AutorizacionCreada, AutorizacionesApi, MovimientoReciente, PanelPersona, ReglaIncumplida, ReglaPanel,
  SolicitudAutorizacion, cupoDescontandoEjecutado, esAutorizacionCreada, productosComoParametro,
} from '../servicios/autorizaciones-api';
import { ImpresionLibranza } from '../servicios/impresion-libranza';
import { PanelEnVivo } from '../servicios/panel-en-vivo';
import {
  ErrorApi, RespuestaInesperada, TITULO_OPERACION_OCUPADA, esResultadoIncierto, leerErrorApi, leerErrorDeEscritura,
} from '../utiles/errores';
import { confirmarSobregiroPorComprasSinReflejar } from '../utiles/confirmaciones';
import {
  aNumero, conMiles, errorDeMonto, fechaHora, leerCuotas, montoAlEntrar, montoAlSalir, pesos, tieneCentavos,
} from '../utiles/formato';
import { ClaveDeEnvio } from '../utiles/idempotencia';
import {
  ImagenesProductosEspeciales, ProductoEspecial, ProductosEspecialesApi, cupoDelProducto,
  servidorSinProductosEspeciales,
} from '../../condiciones/servicios/productos-especiales-api';
import { LetreroModoPrueba } from '../../modo-prueba/letrero-modo-prueba';
import { DeudaDesprendibleTes } from '../../compartido/deuda-desprendible/deuda-desprendible';
import {
  LineaCarrito, ParametrosCarrito, ProductoMostrado, carritoCoincide, comoPedido, conReglasNuevas, mostradoDesdeServidor,
  precioRedondeado, sinPrecio, superaElTope, topeDeReferencia, valorUnitario,
} from './carrito-especiales';

/** Tope de unidades de un mismo producto en un bono (contra un dedo que se queda pegado en «+»). */
const CANTIDAD_MAXIMA = 99;

/** Un entero ≥ 1 que vino de verdad, o `null`. */
function enteroPositivo(v: unknown): number | null {
  const n = Number(v);
  return v !== null && v !== undefined && v !== '' && Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
}

/** Un entero ≥ 0 que vino de verdad, o `null`. */
function enteroNoNegativo(v: unknown): number | null {
  const n = Number(v);
  return v !== null && v !== undefined && v !== '' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/** Cómo el carrito cambia cuotas y observación (R4-T4). `null` en las reglas = las del mercado (condiciones). */
interface ReglasDelCarrito {
  /** Lleva un producto que supera el tope (o uno sin precio, que se trata igual). */
  supera: boolean;
  cuotasMaximas: number | null;
  /** Observación obligatoria con cualquier número de cuotas. */
  observacionSiempre: boolean;
  /** Por encima de este número de cuotas, observación obligatoria; `null` = la regla del mercado. */
  cuotasSinObservacion: number | null;
}

/**
 * Bono de mercado (pantalla nueva del mostrador).
 *
 * El recorrido es uno solo y corto: buscar a la persona → ver su cupo AHORA y lo que ha movido
 * (sobre todo hoy) → valor, cuotas y, si hace falta, observación → autorizar → libranza → siguiente.
 *
 * Tres cosas que esta pantalla NO hace, a propósito:
 *  - No calcula cupos ni topes. Todo sale del servidor (`/v2/personas/{doc}/panel`): el cupo, el
 *    múltiplo del valor, las cuotas por defecto y máximas y desde cuántas cuotas se exige
 *    observación. Si mañana cambian en «Condiciones de topes», aquí cambian solos.
 *  - No decide los rechazos. El veredicto firme lo da `POST /v2/autorizaciones`; la pantalla
 *    muestra el mensaje del servidor según su `codigo`.
 *  - No guarda nada sin red: la API v2 no entra en la cola offline y un fallo se ve como fallo.
 *
 * Es la pestaña «Autorizar» de la pantalla Bono de mercado (`bono-mercado-pestanas`); la otra
 * pestaña es la ejecución de bonos. La pantalla vieja (`/dashboard/authorizations/market-bonus`)
 * sigue viva y no se toca.
 */
/** Qué decir cuando el servidor reconoce el mismo envío pero esa autorización ya no está vigente. */
function textoDeRepetida(codigo: string, estado: string): string {
  if (estado === 'EJECUTADA') {
    return `Ese mismo envío ya se había registrado como ${codigo} y ya fue EJECUTADO: la persona ya recibió ese bono. No se creó otro.`;
  }
  return `Ese mismo envío ya se había registrado como ${codigo} y esa autorización está ${estado}. `
    + 'Si hay que autorizarlo otra vez, pulsa Autorizar de nuevo: se hará una autorización nueva.';
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-bono-mercado',
  standalone: true,
  imports: [
    MatIconModule, BuscadorPersona, FichaPersona,
    PanelPersonaAutz, HistorialRecienteAutz, ResultadoAutorizacion, LetreroModoPrueba, DeudaDesprendibleTes,
  ],
  providers: [PanelEnVivo],
  templateUrl: './bono-mercado.html',
  styleUrls: [
    '../../../treasury/styles/tesoreria-comun.css',
    '../estilos/autorizaciones.css',
    './bono-mercado.css',
  ],
})
export class BonoMercado {

  private readonly api = inject(AutorizacionesApi);
  private readonly sedeScope = inject(SedeScopeService);
  private readonly impresion = inject(ImpresionLibranza);
  readonly vivo = inject(PanelEnVivo);
  private readonly especialesApi = inject(ProductosEspecialesApi);
  readonly imagenesEspeciales = inject(ImagenesProductosEspeciales);

  private readonly buscador = viewChild(BuscadorPersona);

  /** Se autorizó un bono (aviso para la pantalla que contiene esta pestaña). */
  readonly operacionHecha = output<void>();
  private readonly campoValor = viewChild<ElementRef<HTMLInputElement>>('campoValor');
  private readonly campoObservacion = viewChild<ElementRef<HTMLInputElement>>('campoObservacion');

  readonly pesos = pesos;

  /** Persona que se está atendiendo. */
  readonly documento = signal<string | null>(null);
  /** Lo que hay escrito en el campo de valor, ya con puntos de miles. */
  readonly valorTexto = signal('');
  readonly cuotas = signal<number | null>(null);
  /** Lo escrito en el campo libre de cuotas (solo cuando el servidor no da un máximo). */
  readonly cuotasTexto = signal('');
  readonly observacion = signal('');
  /** Ya se pulsó «Autorizar»: a partir de ahí se señalan los campos que faltan. */
  readonly intentado = signal(false);
  readonly autorizando = signal(false);
  /** Rechazo del último intento, tal como lo explicó el servidor. */
  readonly rechazo = signal<ErrorApi | null>(null);
  readonly creada = signal<AutorizacionCreada | null>(null);
  /** Panel de la persona tal como estaba al ENVIAR: la autorización queda atada a quien se le hizo. */
  readonly panelDeLaCreada = signal<PanelPersona | null>(null);
  /** Oficina con la que quedó la autorización (va en la libranza). */
  readonly sedeUsada = signal<string | null>(null);
  readonly verFicha = signal(false);
  /** Movimiento del historial cuya libranza se está reimprimiendo, y el aviso si no se pudo. */
  readonly reimprimiendo = signal<number | null>(null);
  readonly avisoReimpresion = signal<string | null>(null);

  /** Sede para la ficha completa (la misma regla que la consulta de persona). */
  readonly sedeDeFicha = this.sedeScope.trabajaDesdeTransversal() ? null : (this.sedeScope.activa() || null);

  /** Cerrojo síncrono contra el doble clic y el Enter repetido (una señal se leería tarde). */
  private ocupado = false;
  private enfocarValorPendiente = false;
  /** Guarda en la sesión del navegador el envío que quede sin respuesta clara: sobrevive a un F5. */
  private readonly claveDeEnvio = new ClaveDeEnvio('tuapo.autz.intento.mercado');

  // ── Producto especial (reunión de tesorería del 20-nov) ──────────────────────────────────────
  // Bicicleta, televisor, lavadora…: hasta 12 cuotas y, con 61 días o más, un tope que puede pasar el del tramo.
  // El listado se pide solo cuando la cajera elige «Producto especial».

  /** `true` = la cajera dijo que lleva un producto especial. */
  readonly modoEspecial = signal(false);
  /** `null` = aún no se pidió; `[]` = no hay; `'NO_DISPONIBLE'` = el servidor aún no tiene el listado. */
  readonly especiales = signal<ProductoEspecial[] | 'NO_DISPONIBLE' | null>(null);
  readonly cargandoEspeciales = signal(false);
  /**
   * R4-T5 (reunión 27-nov): el carrito de productos especiales. Con un servidor anterior (sin las reglas de R4-T4)
   * lleva como mucho UNA línea, como en la ronda 3.
   */
  readonly lineas = signal<LineaCarrito[]>([]);
  /** El primer producto del carrito (con un servidor anterior, el único). */
  readonly productoEspecial = computed<ProductoEspecial | null>(() => this.lineas()[0]?.producto ?? null);
  /** Por qué no se agregó lo que se pulsó, o qué cambió solo en el carrito (se dice junto al carrito). */
  readonly avisoCarrito = signal<string | null>(null);
  /** Los productos con los que quedó hecha la autorización (T-A3/R4-T5: se ven en el resultado con su foto). */
  readonly productosDeLaCreada = signal<ProductoMostrado[]>([]);
  /** Las condiciones de los productos especiales que vinieron con el listado (tope, múltiplo, reglas de R4-T4). */
  readonly parametrosEspeciales = signal<ParametrosCarrito | null>(null);
  readonly filtroEspecial = signal('');
  readonly especialesFiltrados = computed(() => {
    const lista = this.especiales();
    if (!Array.isArray(lista)) return [];
    const f = this.filtroEspecial().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
    if (!f) return lista;
    return lista.filter(p => `${p.nombre} ${p.categoria ?? ''}`.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().includes(f));
  });

  readonly panel = this.vivo.panel;
  /** Lo que el motor aplica al producto elegido (cuotas máximas, tope especial y si sube con sus días). */
  readonly infoEspecial = computed(() => this.panel()?.producto_especial ?? null);

  // ── Carrito (R4-T5) con las reglas de R4-T4 ───────────────────────────────────────────────────

  /** El servidor ya trae las reglas de R4-T4 (si no, todo como en la ronda 3: un producto, observación siempre). */
  readonly reglasNuevas = computed(() => conReglasNuevas(this.parametrosEspeciales()) || !!this.panel()?.carrito);

  /** Se pueden llevar varios productos en un bono (parámetro `carrito`; si no viene, lo dice el panel). */
  readonly permiteVarios = computed(() => {
    if (!this.reglasNuevas()) return false;
    const c = this.parametrosEspeciales()?.carrito;
    return c !== undefined && c !== null ? c === true : !!this.panel()?.carrito;
  });

  /** El tope de la persona sin productos (con uno que supera el tope, el panel puede traer otro). */
  readonly topePersona = computed(() =>
    this.vivo.panelSinProductos()?.cupo?.tope_aplicado ?? this.panel()?.cupo?.tope_aplicado ?? null);

  /** Contra qué tope se decide «supera el tope». */
  readonly topeReferencia = computed(() =>
    topeDeReferencia(this.panel()?.carrito?.tope_referencia, this.parametrosEspeciales(), this.topePersona()));

  /** La respuesta `carrito` del servidor, solo si es de ESTE carrito (mismos productos y cantidades). */
  readonly carritoServidor = computed(() => {
    const c = this.panel()?.carrito;
    return c && carritoCoincide(c, this.lineas()) ? c : null;
  });

  /** «Supera el tope»: lo que diga el servidor de ese producto; mientras tanto, la cuenta de la pantalla. */
  supera(p: ProductoEspecial): boolean {
    const delServidor = this.panel()?.carrito?.lineas?.find(l => Number(l.id) === p.id);
    if (delServidor) return !!delServidor.supera_tope;
    return superaElTope(p, this.parametrosEspeciales(), this.topeReferencia());
  }

  /** Se lleva solo: supera el tope (con «uno solo por compra») o no tiene precio para sumarlo. */
  vaSolo(p: ProductoEspecial): boolean {
    if (sinPrecio(p)) return true;
    return this.supera(p) && this.parametrosEspeciales()?.solo_uno_supera !== false;
  }

  /** Valor unitario en el bono: el del servidor si ya respondió por ese producto; si no, el precio redondeado. */
  unitario(p: ProductoEspecial): number | null {
    const l = this.panel()?.carrito?.lineas?.find(x => Number(x.id) === p.id);
    if (l) {
      if (typeof l.precio_redondeado === 'number' && l.precio_redondeado > 0) return l.precio_redondeado;
      if (typeof l.valor === 'number' && l.valor > 0 && l.cantidad > 0) return Math.round(l.valor / l.cantidad);
    }
    return valorUnitario(p, this.parametrosEspeciales(), this.reglasNuevas() ? this.supera(p) : true);
  }

  /** Cuántas unidades de ese producto lleva el carrito (0 = ninguna). */
  cantidadEnCarrito(id: number): number {
    return this.lineas().find(l => l.producto.id === id)?.cantidad ?? 0;
  }

  /** Precio redondeado para la tarjeta del listado. */
  precioDeTarjeta(p: ProductoEspecial): number | null {
    return precioRedondeado(p.valor_referencia, this.parametrosEspeciales());
  }

  /**
   * Con las reglas de R4-T4 el valor del bono es el TOTAL del carrito (suma de precio redondeado × cantidad) y no se
   * edita. `null` = el valor se escribe (mercado, servidor anterior o un producto sin precio).
   */
  readonly valorFijo = computed<number | null>(() => {
    const lineas = this.lineas();
    if (!lineas.length || !this.reglasNuevas()) return null;
    const s = this.carritoServidor();
    if (s && typeof s.total === 'number' && s.total > 0) return s.total;
    let total = 0;
    for (const l of lineas) {
      if (sinPrecio(l.producto)) return null;
      const u = this.unitario(l.producto);
      if (u === null) return null;
      total += u * l.cantidad;
    }
    return total;
  });

  /** Las líneas como se pintan en el carrito y junto a Autorizar. */
  readonly lineasMostradas = computed<ProductoMostrado[]>(() => this.lineas().map(l => {
    const unitario = this.unitario(l.producto);
    return {
      id: l.producto.id, nombre: l.producto.nombre, categoria: l.producto.categoria ?? null,
      tiene_imagen: l.producto.tiene_imagen, imagen_version: l.producto.imagen_version, cantidad: l.cantidad,
      unitario, subtotal: unitario !== null ? unitario * l.cantidad : null,
      supera_tope: this.reglasNuevas() && this.supera(l.producto),
    };
  }));

  /** Cuotas y observación según el carrito (R4-T4). `null` = las del mercado (sin productos o servidor anterior). */
  readonly reglasCarrito = computed<ReglasDelCarrito | null>(() => {
    const lineas = this.lineas();
    if (!lineas.length || !this.reglasNuevas()) return null;
    const s = this.carritoServidor();
    if (s) {
      return s.supera_tope
        ? { supera: true, cuotasMaximas: enteroPositivo(s.cuotas_maximas), observacionSiempre: s.observacion_obligatoria !== false,
            cuotasSinObservacion: s.observacion_obligatoria === false ? enteroNoNegativo(s.cuotas_sin_observacion) : null }
        : { supera: false, cuotasMaximas: enteroPositivo(s.cuotas_maximas), observacionSiempre: false,
            cuotasSinObservacion: enteroNoNegativo(s.cuotas_sin_observacion) };
    }
    const p = this.parametrosEspeciales();
    if (lineas.some(l => this.vaSolo(l.producto) || this.supera(l.producto))) {
      const maximas = enteroPositivo(p?.cuotas_maximas);
      return { supera: true, cuotasMaximas: maximas, observacionSiempre: p?.observacion_supera !== false,
        cuotasSinObservacion: p?.observacion_supera === false ? maximas : null };
    }
    return {
      supera: false, cuotasMaximas: enteroPositivo(p?.dentro_cuotas_maximas), observacionSiempre: false,
      cuotasSinObservacion: enteroNoNegativo(p?.dentro_cuotas_sin_observacion),
    };
  });

  /** Lo que no cumple el carrito (R4-T4), en palabras: lo dice la pantalla y lo dice el servidor (`carrito.errores`). */
  readonly erroresCarrito = computed<string[]>(() => {
    const lineas = this.lineas();
    if (!lineas.length) return [];
    const errores: string[] = [];
    if (lineas.length > 1) {
      if (!this.permiteVarios()) {
        errores.push('Este bono lleva un solo producto especial: deja uno.');
      } else {
        const solo = lineas.find(l => this.vaSolo(l.producto));
        if (solo) {
          errores.push(`«${solo.producto.nombre}» ${sinPrecio(solo.producto) ? 'no tiene precio' : 'supera el tope'} y se lleva solo: quita los demás productos.`);
        }
      }
      // Pedido con varias líneas y el panel respondió sin `carrito`: ese servidor todavía no los sabe sumar.
      if (!this.vivo.recalculando() && !this.vivo.cargando() && !this.panel()?.carrito
          && this.vivo.productosDelPanel() === productosComoParametro(comoPedido(lineas))) {
        errores.push('El servidor todavía no acepta varios productos en un bono: deja uno solo.');
      }
    }
    if (this.reglasNuevas()) {
      const varias = lineas.find(l => l.cantidad > 1 && this.vaSolo(l.producto));
      if (varias) errores.push(`«${varias.producto.nombre}» supera el tope: va una sola unidad.`);
    }
    // Lo que ya dicen las reglas del servidor junto al carrito (`reglasDelProducto`) no se repite aquí.
    const yaDichos = new Set(this.reglasDelProducto().map(r => (r.mensaje ?? '').trim()).filter(Boolean));
    // Un carrito que el servidor rechazó entero (`CARRITO_APAGADO`, `PRODUCTO_SIN_PRECIO`…) llega sin líneas y con sus
    // errores: no «coincide» con la pantalla, pero sus motivos hay que decirlos igual.
    const delPanel = this.panel()?.carrito;
    const delServidor = this.carritoServidor()?.errores
      ?? (delPanel && !(delPanel.lineas ?? []).length ? delPanel.errores ?? [] : []);
    for (const e of delServidor) {
      const t = (e ?? '').trim();
      if (t && !errores.includes(t) && !yaDichos.has(t)) errores.push(t);
    }
    return errores;
  });

  /** Reglas del servidor que bloquean y hablan del producto especial: se dicen también junto al carrito. */
  readonly reglasDelProducto = computed<ReglaPanel[]>(() => (this.panel()?.cupo?.reglas ?? [])
    .filter(r => r.bloquea && /ESPECIAL|PRODUCTO|CARRITO|SUPERA/i.test(`${r.codigo}`)));

  /** El letrero «Modo prueba» del producto especial, con la regla que aplica. */
  readonly detalleModoPruebaEspecial = computed(() => this.reglasNuevas()
    ? 'Productos especiales (reunión 27-nov): varios dentro del tope, o uno solo que supera el tope (hasta 12 cuotas, con observación).'
    : 'Producto especial (hasta 12 cuotas y tope especial con 61 días o más): los valores finales se confirman en la reunión.');

  /** Condiciones del producto que supera el tope, dichas al pie del carrito. */
  readonly textoCondicionesSupera = computed(() => {
    const p = this.parametrosEspeciales();
    const partes: string[] = [];
    const meses = Number(p?.meses_minimos ?? 0);
    if (meses > 0) partes.push(`más de ${meses} ${meses === 1 ? 'mes' : 'meses'} de antigüedad`);
    else if (Number(p?.dias_minimos ?? 0) > 0) partes.push(`${p!.dias_minimos} días o más de antigüedad`);
    if (p?.deuda_cero) partes.push('deuda y pendientes en cero');
    return partes.join(' y ');
  });

  /**
   * T-A5 (reunión 24-nov): el valor del bono con un producto especial es su precio redondeado a 10.000 hacia arriba
   * (lo confirma el servidor en `cupo_del_producto`). `null` sin producto o si el producto no tiene precio.
   * Con el carrito (R4-T5) es el total del carrito.
   */
  readonly valorDelProducto = computed(() => {
    const fijo = this.valorFijo();
    if (fijo !== null) return fijo;
    const p = this.productoEspecial();
    if (!p) return null;
    return this.infoEspecial()?.cupo_del_producto ?? cupoDelProducto(p.valor_referencia, this.parametrosEspeciales());
  });

  /**
   * Se escribió un valor distinto del precio del producto elegido: se avisa (así se ve si se eligió el que no era).
   * Solo cuando el valor se puede escribir (servidor anterior): con el carrito el valor es el total y no se toca.
   */
  readonly valorDistintoDelProducto = computed(() => {
    if (this.valorFijo() !== null) return false;
    const esperado = this.valorDelProducto();
    const v = this.valor();
    return esperado !== null && v !== null && v !== esperado;
  });
  readonly condiciones = computed(() => this.panel()?.condiciones ?? null);
  readonly cupo = computed(() => this.panel()?.cupo ?? null);
  readonly cupoDisponible = computed(() => this.cupo()?.cupo_disponible ?? null);

  /** El valor que se envía: el total del carrito si lo hay (R4-T5), o lo escrito. */
  readonly valor = computed(() => this.valorFijo() ?? aNumero(this.valorTexto()));
  /** Lo que muestra el campo de valor. */
  readonly valorEnCampo = computed(() => {
    const fijo = this.valorFijo();
    return fijo !== null ? conMiles(fijo) : this.valorTexto();
  });
  /** Se escribieron centavos: no se envían (pesos enteros) y la pantalla lo dice. */
  readonly conCentavos = computed(() => tieneCentavos(this.valorTexto()));

  /** Múltiplo que exige el servidor (0 = libre). */
  readonly multiplo = computed(() => {
    const m = Number(this.condiciones()?.multiplo ?? 0);
    return Number.isFinite(m) && m > 0 ? m : 0;
  });

  /** Tope duro por operación que da el servidor (`null` = no hay). No es el cupo: el cupo manda igual. */
  readonly montoMaximo = computed(() => {
    const m = Number(this.condiciones()?.monto_maximo ?? 0);
    return Number.isFinite(m) && m > 0 ? m : null;
  });

  readonly cuotasMaximas = computed(() => {
    // R4-T4: con carrito, las del carrito (12 si supera el tope; 6 si no); si no las hay, las del servidor.
    const delCarrito = this.reglasCarrito()?.cuotasMaximas ?? null;
    if (delCarrito !== null) return delCarrito;
    const m = Number(this.condiciones()?.cuotas_maximas ?? 0);
    return Number.isFinite(m) && m >= 1 ? Math.floor(m) : null;
  });

  /** Por encima de este número de cuotas el servidor exige observación (`null` = nunca). */
  readonly cuotasSinObservacion = computed(() => {
    const delCarrito = this.reglasCarrito();
    if (delCarrito?.observacionSiempre) return 0;
    if (delCarrito && delCarrito.cuotasSinObservacion !== null) return delCarrito.cuotasSinObservacion;
    const v = this.condiciones()?.cuotas_sin_observacion;
    return v === null || v === undefined ? null : Number(v);
  });

  /** El bono de mercado nunca va a una cuota: lo dice el servidor (`cuotas_minimas`, normalmente 2). */
  readonly cuotasMinimas = computed(() => {
    const m = Number(this.condiciones()?.cuotas_minimas ?? 1);
    return Number.isFinite(m) && m >= 1 ? Math.floor(m) : 1;
  });

  readonly opcionesCuotas = computed(() => {
    const max = this.cuotasMaximas();
    if (!max) return [];
    const min = Math.min(this.cuotasMinimas(), max);
    return Array.from({ length: max - min + 1 }, (_, i) => i + min);
  });

  readonly observacionObligatoria = computed(() => {
    // Con un servidor anterior, un producto especial pide observación siempre (como en la ronda 3). Con R4-T4, solo
    // el que supera el tope; los pequeños, como el mercado (2 cuotas sin observación).
    if (this.lineas().length && !this.reglasNuevas()) return true;
    if (this.reglasCarrito()?.observacionSiempre) return true;
    const limite = this.cuotasSinObservacion();
    const cuotas = this.cuotas();
    return limite !== null && cuotas !== null && cuotas > limite;
  });

  /** La observación es obligatoria por el producto (no por las cuotas): cambia el texto de la ayuda. */
  readonly observacionPorProducto = computed(() =>
    this.lineas().length > 0 && (!this.reglasNuevas() || !!this.reglasCarrito()?.observacionSiempre));

  /** Montos de un toque: múltiplos del paso que caben en el cupo, y «todo el cupo». */
  readonly atajos = computed(() => {
    const paso = this.multiplo() || 10_000;
    const cupo = this.cupoDisponible();
    const caben = [5, 10, 15, 20, 30, 40, 50, 60, 80]
      .map(n => n * paso)
      .filter(v => (cupo === null || v <= cupo) && (this.montoMaximo() === null || v <= this.montoMaximo()!))
      .slice(0, 6);
    const todo = cupo !== null && cupo > 0 ? Math.floor(cupo / paso) * paso : 0;
    return { montos: caben, todoElCupo: todo > 0 && !caben.includes(todo) ? todo : 0 };
  });

  // ── Avisos tempranos (el veredicto firme es del servidor al autorizar) ────────────────────────

  readonly errorValor = computed<string | null>(() => {
    // Lo que no se entiende como monto (signo, letras, formato) se dice tal cual: no se adivina.
    const malo = errorDeMonto(this.valorTexto());
    if (malo) return malo;
    const v = this.valor();
    if (v === null) return this.intentado() ? 'Escribe el valor del bono.' : null;
    if (v <= 0) return 'El valor debe ser mayor que cero.';
    const m = this.multiplo();
    if (m > 0 && v % m !== 0) return `Solo se autorizan múltiplos de ${pesos(m)}.`;
    const max = this.montoMaximo();
    if (max !== null && v > max) return `El máximo por bono es ${pesos(max)}.`;
    return null;
  });

  /** Los dos múltiplos más cercanos a un valor que no lo es, para corregirlo de un toque. */
  readonly multiplosCercanos = computed(() => {
    const v = this.valor();
    const m = this.multiplo();
    if (v === null || m <= 0 || v % m === 0) return [];
    const abajo = Math.floor(v / m) * m;
    return [abajo, abajo + m].filter(x => x > 0);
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
    const min = this.cuotasMinimas();
    if (c < min) return `El bono de mercado va como mínimo a ${min} cuotas (nunca a una).`;
    if (max !== null && c > max) return `Máximo ${max} cuotas.`;
    return null;
  });

  readonly errorObservacion = computed<string | null>(() => {
    if (!this.observacionObligatoria()) return null;
    if (this.observacion().trim().length >= 5) return null;
    if (this.observacionPorProducto()) {
      return this.reglasNuevas()
        ? 'Este producto supera el tope: escribe quién lo autorizó (y la referencia si la hay). Mínimo 5 letras.'
        : 'Para un producto especial escribe quién lo autorizó (y la referencia si la hay). Mínimo 5 letras.';
    }
    return `Con más de ${this.cuotasSinObservacion()} cuotas hay que escribir qué producto lleva y quién lo autorizó (mínimo 5 letras).`;
  });

  /** Dijo «Producto especial» pero no eligió cuál, o el carrito no cumple las reglas (R4-T4). */
  readonly errorEspecial = computed<string | null>(() => {
    if (!this.modoEspecial()) return null;
    if (!this.lineas().length) {
      return this.permiteVarios()
        ? 'Agrega al menos un producto especial al carrito, o vuelve a «Mercado».'
        : 'Elige el producto especial de la lista, o vuelve a «Mercado».';
    }
    return this.erroresCarrito()[0] ?? null;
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

  /** El panel ya se volvió a consultar bien después del envío incierto: se puede revisar y decidir. */
  readonly puedeDescartarIncierto = computed(() =>
    !!this.incierto() && this.revisionPedida() && !this.vivo.cargando() && !this.vivo.recalculando() && !this.vivo.error());

  /** La cajera pidió a mano volver a consultar a la persona tras el envío incierto (la recarga automática no cuenta). */
  readonly revisionPedida = signal(false);

  /**
   * El envío que quedó sin respuesta clara (o cuya clave el servidor ya tenía con otros datos). Si se
   * reintenta, se manda TAL CUAL —mismos datos, misma sede, misma clave—, nunca lo que diga el
   * formulario en ese momento. Se guarda también en la sesión del navegador (sobrevive a un F5).
   */
  readonly intentoPendiente = signal<{ solicitud: SolicitudAutorizacion; porClave: boolean } | null>(null);

  /** Con un envío en vuelo, sin resolver o pendiente de reintento no se toca nada: ni datos, ni persona, ni Cancelar. */
  readonly bloqueada = computed(() => this.autorizando() || !!this.incierto() || !!this.intentoPendiente());

  readonly tituloIncierto = computed(() =>
    this.intentoPendiente()?.porClave ? 'Ya hay una operación registrada con esa clave' : 'No se sabe si quedó autorizada');

  /** El servidor no mandó el cupo o las condiciones: sin eso no hay con qué autorizar. */
  readonly faltanDatosDelServidor = computed(() => {
    const p = this.panel();
    if (!p?.existe) return false;
    const disponible = p.cupo?.cupo_disponible;
    return !p.cupo || disponible === null || disponible === undefined || !p.condiciones;
  });

  readonly puedeAutorizar = computed(() => {
    // Con la autorización ya hecha no hay nada más que enviar hasta pasar a la siguiente persona.
    if (this.autorizando() || this.creada() || !this.panel()?.existe) return false;
    if (this.incierto()) return false;
    // Reintento confirmado: se manda lo que se envió la primera vez; el servidor decide con eso.
    if (this.intentoPendiente()) return true;
    if (this.faltanDatosDelServidor()) return false;
    if (this.valor() === null || this.errorValor() || this.errorCuotas() || this.errorObservacion() || this.errorEspecial()) return false;
    if (this.veredictoNegativo()) return false;
    if (this.superaCupo()) {
      // Por encima del cupo solo pasa quien tiene excepción de rol, y eso lo dice el servidor
      // para ESTE valor: mientras llega la respuesta no se puede saber.
      if (this.vivo.recalculando() || !this.porExcepcion()) return false;
    }
    return true;
  });

  /** Por qué el botón está apagado (o qué está pasando), dicho junto al botón. */
  readonly notaDelBoton = computed(() => {
    if (this.autorizando()) return 'Autorizando…';
    if (this.incierto()) return 'Revisa el historial de la persona antes de volver a intentar.';
    if (this.faltanDatosDelServidor()) return 'El servidor no envió el cupo o las condiciones de esta persona: vuelve a consultarla.';
    if (this.vivo.recalculando()) return 'Verificando el cupo…';
    if (this.veredictoNegativo()) return 'No se le puede autorizar: mira las condiciones de la persona.';
    if (this.superaCupo() && !this.porExcepcion()) {
      return `El valor supera el cupo disponible (${pesos(this.cupoDisponible())}).`;
    }
    // R4-T5: con productos especiales el botón dice por qué no (el carrito, las cuotas o la observación).
    if (this.modoEspecial()) {
      const especial = this.errorEspecial();
      if (especial) return especial;
      if (this.lineas().length) {
        if (this.cuotas() !== null && this.errorCuotas()) return this.errorCuotas()!;
        if (this.errorObservacion()) return this.errorObservacion()!;
      }
    }
    return '';
  });

  /** Reglas incumplidas que acompañan al rechazo `RECHAZADA_POR_REGLAS`. */
  /** Título del rechazo: «no se puede» por reglas, «otra caja…» por cerrojo, y si no, «no se autorizó». */
  readonly tituloRechazo = computed(() => {
    const codigo = this.rechazo()?.codigo ?? '';
    if (codigo === 'RECHAZADA_POR_REGLAS') return 'No se puede autorizar';
    if (codigo === 'OPERACION_OCUPADA') return TITULO_OPERACION_OCUPADA;
    return 'No se autorizó';
  });

  readonly reglasDelRechazo = computed<ReglaIncumplida[]>(() => {
    const reglas = this.rechazo()?.datos?.['reglas_incumplidas'];
    return Array.isArray(reglas) ? reglas : [];
  });

  constructor() {
    // Un F5 con una autorización en duda no la pierde: se retoma bloqueada, con su clave.
    this.retomarIntentoGuardado();

    // Cuotas por defecto: las que diga el servidor, la primera vez que llega el panel de la persona.
    effect(() => {
      const condiciones = this.condiciones();
      if (!condiciones) return;
      untracked(() => {
        if (this.cuotas() !== null) return;
        const minimas = this.cuotasMinimas();
        const porDefecto = Math.max(minimas, Math.floor(Number(condiciones.cuotas_por_defecto ?? 1) || 1));
        const max = this.cuotasMaximas();
        const elegidas = max ? Math.min(porDefecto, max) : porDefecto;
        this.cuotas.set(elegidas);
        this.cuotasTexto.set(String(elegidas));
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
  }

  // ── Persona ───────────────────────────────────────────────────────────────────────────────────

  alElegirPersona(p: ResultadoBusqueda): void {
    // Con una autorización en vuelo (o sin saber si quedó hecha) no se cambia de persona.
    if (this.bloqueada()) return;
    this.limpiarFormulario();
    this.documento.set(p.numero_documento);
    this.enfocarValorPendiente = true;
    this.vivo.abrir(p.numero_documento, 'MERCADO');
  }

  /** La cajera revisó el historial tras un envío sin respuesta y no aparece: puede volver a intentar. */
  confirmarQueNoQuedo(): void {
    if (!this.puedeDescartarIncierto()) return;
    this.incierto.set(null);
    this.revisionPedida.set(false);
    // Si el servidor ya tenía esa clave con otros datos, reenviar lo mismo daría el mismo error: lo que
    // sigue es una autorización nueva, con clave nueva. Si no, el reintento es el MISMO envío (misma clave).
    if (this.intentoPendiente()?.porClave) this.descartarIntento();
  }

  /** La cajera vio la autorización en el historial: quedó hecha. Se cierra la duda sin reenviar nada. */
  darPorHecha(): void {
    if (!this.puedeDescartarIncierto()) return;
    this.terminarIntento();
    this.valorTexto.set('');
    this.observacion.set('');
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

  /** Hay un envío sin terminar: la pantalla no se abandona hasta ver su resultado (guarda de la ruta). */
  enVuelo(): boolean {
    return this.bloqueada();
  }

  /** Deja la pantalla lista para la siguiente persona, con el cursor en el buscador. */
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
    // El producto especial es de esta persona y este bono: la siguiente empieza en mercado normal.
    this.modoEspecial.set(false);
    this.lineas.set([]);
    this.avisoCarrito.set(null);
    this.productosDeLaCreada.set([]);
    this.filtroEspecial.set('');
    this.observacion.set('');
    this.intentado.set(false);
    this.rechazo.set(null);
    this.creada.set(null);
    this.cuotasTexto.set('');
    this.incierto.set(null);
    this.intentoPendiente.set(null);
    this.revisionPedida.set(false);
    this.panelDeLaCreada.set(null);
    this.claveDeEnvio.olvidar();
    this.sedeUsada.set(null);
    this.verFicha.set(false);
    this.avisoReimpresion.set(null);
  }

  // ── Formulario ────────────────────────────────────────────────────────────────────────────────

  /**
   * Mientras se teclea el campo NO se reescribe (ver la regla de montos en `utiles/formato.ts`):
   * lo que se ve es lo escrito, y el valor entero que se enviará se muestra al lado.
   */
  alEscribirValor(campo: HTMLInputElement): void {
    // Con el formulario bloqueado (envío en vuelo o en duda) lo que se ve tiene que seguir siendo lo enviado.
    if (this.bloqueada()) { campo.value = this.valorTexto(); return; }
    // R4-T5: con carrito el valor es su total; el campo no se edita.
    if (this.valorFijo() !== null) { campo.value = this.valorEnCampo(); return; }
    this.valorTexto.set(campo.value);
    this.rechazo.set(null);
    this.vivo.recalcular(this.valor(), this.cuotas());
  }

  /** Al entrar al campo quedan solo los dígitos: borrar uno no cambia el sentido de un punto. */
  alEntrarAlValor(campo: HTMLInputElement): void {
    if (this.valorFijo() !== null) return;
    // Se lee la SEÑAL, no el campo: un atajo acaba de poner el valor y el campo puede no estar repintado.
    const crudo = montoAlEntrar(this.valorTexto());
    campo.value = crudo;
    this.valorTexto.set(crudo);
  }

  /** Al salir queda el valor entero con puntos de miles: exactamente lo que se va a enviar. */
  alSalirDelValor(campo: HTMLInputElement): void {
    if (this.valorFijo() !== null) { campo.value = this.valorEnCampo(); return; }
    const formateado = montoAlSalir(this.valorTexto());
    campo.value = formateado;
    this.valorTexto.set(formateado);
  }

  ponerValor(valor: number): void {
    if (this.bloqueada() || this.valorFijo() !== null) return;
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

  // ── Producto especial ─────────────────────────────────────────────────────────────────────────

  /** «Mercado» o «Producto especial». Al volver a mercado se suelta el producto y el panel se recalcula. */
  async elegirModo(especial: boolean): Promise<void> {
    if (this.bloqueada()) return;
    this.modoEspecial.set(especial);
    this.rechazo.set(null);
    if (!especial) {
      this.elegirProductoEspecial(null);
      return;
    }
    if (this.especiales() === null && !this.cargandoEspeciales()) {
      this.cargandoEspeciales.set(true);
      try {
        const l = await firstValueFrom(this.especialesApi.listado(false));
        if (l.disponible) {
          this.parametrosEspeciales.set(l.parametros ?? null);
          this.especiales.set(l.productos);
          this.imagenesEspeciales.asegurar(l.productos);
        } else {
          this.especiales.set('NO_DISPONIBLE');
        }
      } catch (e) {
        this.especiales.set(servidorSinProductosEspeciales(e) ? 'NO_DISPONIBLE' : null);
      } finally {
        this.cargandoEspeciales.set(false);
      }
    }
  }

  /** Elige UN producto (o suelta el carrito con `null`). Con el carrito activo, es «agregar». */
  elegirProductoEspecial(p: ProductoEspecial | null): void {
    if (this.bloqueada()) return;
    if (p) { this.agregarProducto(p); return; }
    this.avisoCarrito.set(null);
    this.fijarCarrito([]);
  }

  /**
   * R4-T5: pulsar un producto del listado.
   *  - Servidor anterior o carrito apagado: un solo producto por bono; elegir otro lo cambia (como en la ronda 3).
   *  - Uno que supera el tope (o sin precio) se lleva solo: el carrito queda solo con él.
   *  - Si el carrito ya tiene uno que supera el tope, no se agrega nada más y se explica.
   *  - Uno dentro del tope que ya está en el carrito suma una unidad.
   */
  agregarProducto(p: ProductoEspecial): void {
    if (this.bloqueada()) return;
    this.avisoCarrito.set(null);
    const actuales = this.lineas();
    let nuevas: LineaCarrito[];
    if (!this.permiteVarios()) {
      if (actuales.length === 1 && actuales[0].producto.id === p.id) return;
      nuevas = [{ producto: p, cantidad: 1 }];
    } else if (this.vaSolo(p)) {
      if (actuales.length === 1 && actuales[0].producto.id === p.id) return;
      if (actuales.length) {
        this.avisoCarrito.set(`${p.nombre} ${sinPrecio(p) ? 'no tiene precio' : 'supera el tope'} y se lleva solo: el carrito quedó solo con él.`);
      }
      nuevas = [{ producto: p, cantidad: 1 }];
    } else {
      const solo = actuales.find(l => this.vaSolo(l.producto));
      if (solo) {
        this.avisoCarrito.set(`«${solo.producto.nombre}» ${sinPrecio(solo.producto) ? 'no tiene precio' : 'supera el tope'} y se lleva solo: `
          + 'no se le puede agregar nada más. Quítalo para llevar otros productos.');
        return;
      }
      const ya = actuales.find(l => l.producto.id === p.id);
      if (ya && ya.cantidad >= CANTIDAD_MAXIMA) return;
      nuevas = ya
        ? actuales.map(l => (l === ya ? { ...l, cantidad: l.cantidad + 1 } : l))
        : [...actuales, { producto: p, cantidad: 1 }];
    }
    this.fijarCarrito(nuevas);
    // El siguiente paso con un producto que pide observación es escribirla.
    if (this.observacionPorProducto()) setTimeout(() => this.campoObservacion()?.nativeElement.focus(), 0);
  }

  /** + / − de un producto dentro del tope (el que supera el tope va siempre una unidad). Para quitarlo, «Quitar». */
  cambiarCantidad(id: number, delta: number): void {
    if (this.bloqueada()) return;
    const linea = this.lineas().find(l => l.producto.id === id);
    if (!linea) return;
    if (delta > 0 && this.vaSolo(linea.producto)) {
      this.avisoCarrito.set(`«${linea.producto.nombre}» supera el tope: va una sola unidad.`);
      return;
    }
    const cantidad = linea.cantidad + Math.trunc(delta);
    if (cantidad < 1 || cantidad > CANTIDAD_MAXIMA || cantidad === linea.cantidad) return;
    this.avisoCarrito.set(null);
    this.fijarCarrito(this.lineas().map(l => (l === linea ? { ...l, cantidad } : l)));
  }

  quitarProducto(id: number): void {
    if (this.bloqueada()) return;
    this.avisoCarrito.set(null);
    this.fijarCarrito(this.lineas().filter(l => l.producto.id !== id));
  }

  /** Deja el carrito y pregunta YA al servidor con él y con su valor. */
  private fijarCarrito(nuevas: LineaCarrito[]): void {
    this.lineas.set(nuevas);
    this.rechazo.set(null);
    // Si las cuotas elegidas ya no caben (se quitó el que supera el tope: de 12 a 6), quedan en el máximo nuevo.
    const max = this.cuotasMaximas();
    const cuotas = this.cuotas();
    if (max !== null && cuotas !== null && cuotas > max) {
      this.cuotas.set(max);
      this.cuotasTexto.set(String(max));
    }
    let monto: number | undefined;
    const fijo = this.valorFijo();
    if (fijo !== null) {
      // R4-T5: el valor es el total del carrito (se deja también en el campo por si se vacía después).
      monto = fijo;
      this.escribirValor(fijo);
    } else if (nuevas.length === 1) {
      // T-A5 (servidor anterior o producto sin precio): se propone el precio redondeado (899.990 → 900.000); si la
      // cajera lo cambia, la pantalla avisa que no coincide con el producto elegido.
      const valor = cupoDelProducto(nuevas[0].producto.valor_referencia, this.parametrosEspeciales());
      if (valor !== null) {
        monto = valor;
        this.escribirValor(valor);
      }
    }
    // Producto(s) y valor van al servidor en la misma consulta.
    this.vivo.elegirProductos(comoPedido(nuevas), monto);
  }

  /** Deja el valor en el campo (con puntos de miles) sin consultar al servidor: quien llama decide cuándo. */
  private escribirValor(valor: number): void {
    const texto = conMiles(valor);
    this.valorTexto.set(texto);
    const campo = this.campoValor()?.nativeElement;
    if (campo) campo.value = texto;
  }

  /** Pone el valor del producto sin mover el foco (el siguiente paso es la observación). */
  ponerValorDelProducto(valor: number): void {
    if (this.bloqueada()) return;
    this.escribirValor(valor);
    this.rechazo.set(null);
    this.vivo.recalcular(valor, this.cuotas());
  }

  alEscribirObservacion(texto: string): void {
    if (this.bloqueada()) return;
    this.observacion.set(texto);
    this.rechazo.set(null);
  }

  // ── Autorizar ─────────────────────────────────────────────────────────────────────────────────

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
      // Reintento de un envío que quedó en duda: va EXACTAMENTE lo mismo, sin volver a preguntar nada.
      const pendiente = this.intentoPendiente();
      const solicitud = pendiente ? pendiente.solicitud : await this.armarSolicitud();
      if (!solicitud) return;
      await this.enviar(solicitud, panelAlEnviar);
    } finally {
      this.ocupado = false;
      this.autorizando.set(false);
    }
  }

  /** Confirmaciones, oficina y clave de un envío NUEVO. `null` si la cajera lo cancela. */
  private async armarSolicitud(): Promise<SolicitudAutorizacion | null> {
    const documento = this.documento();
    const valor = this.valor();
    const cuotas = this.cuotas();
    if (!documento || valor === null || cuotas === null) return null;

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
    const sede = await this.sedeScope.oficinaParaRegistrar({ que: 'de esta autorización' });
    if (!sede && this.sedeScope.trabajaDesdeTransversal()) return null;

    const observacion = this.observacion().trim();
    const pedido = comoPedido(this.lineas());
    // `producto_especial_id` (el primero) lo entiende un servidor anterior; `productos_especiales`, el de R4-T5.
    const productoEspecialId = pedido[0]?.id ?? null;
    const productos = productosComoParametro(pedido);
    return {
      numero_documento: documento,
      tipo_operacion: 'MERCADO',
      monto: valor,
      cuotas,
      observacion: observacion || null,
      sede: sede || null,
      ...(productoEspecialId !== null ? { producto_especial_id: productoEspecialId, productos_especiales: pedido } : {}),
      clave_idempotencia: this.claveDeEnvio.para({
        documento, tipo: 'MERCADO', valor, cuotas, observacion, sede: sede || null,
        ...(productoEspecialId !== null ? { producto: productoEspecialId, productos } : {}),
      }),
    };
  }

  private async enviar(solicitud: SolicitudAutorizacion, panelAlEnviar: PanelPersona | null): Promise<void> {
    try {
      const creada = await firstValueFrom(this.api.autorizar(solicitud));
      // Un 2xx solo es «hecho» si el cuerpo lo dice Y cuadra con lo enviado; si no, es un resultado incierto.
      if (!esAutorizacionCreada(creada, solicitud)) throw new RespuestaInesperada();
      const estado = String(creada.estado ?? '').toUpperCase();
      if (creada.repetida && estado && estado !== 'PENDIENTE') {
        // El servidor reconoció el mismo envío… de una autorización que ya no está vigente. No es un éxito.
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
      // R4-T5: los productos que dice el servidor; si no los manda, los del carrito con que se envió.
      this.productosDeLaCreada.set(Array.isArray(creada.productos) && creada.productos.length
        ? creada.productos.map(mostradoDesdeServidor)
        : (solicitud.producto_especial_id ? this.lineasMostradas() : []));
      this.creada.set(creada);
      if (this.documento() !== solicitud.numero_documento) {
        // No debería ocurrir (el cambio de persona se bloquea mientras se envía), pero una autorización
        // nunca se muestra sobre otra persona: la pantalla vuelve a quien se le autorizó.
        this.documento.set(solicitud.numero_documento);
        this.vivo.abrir(solicitud.numero_documento, 'MERCADO');
      } else {
        // El panel se vuelve a pedir sin valor ni producto: el cupo y el historial ya cuentan esta autorización (con
        // el producto aún elegido, el panel diría «ya tiene un producto sin pagar», que es justo el que se acaba de hacer).
        if (solicitud.producto_especial_id) this.vivo.soltarProductos();
        this.vivo.recargar(null, null);
      }
      this.operacionHecha.emit();
    } catch (e) {
      const error = leerErrorDeEscritura(e, 'No se pudo autorizar. Inténtalo de nuevo.');
      const porClave = error.codigo === 'CLAVE_IDEMPOTENCIA_REUTILIZADA';
      if (esResultadoIncierto(error) || porClave) {
        // No se sabe si quedó hecha (o el servidor ya tenía esa clave): se guarda el envío tal cual,
        // también en la sesión del navegador, y no se deja hacer nada hasta revisar el historial.
        this.intentoPendiente.set({ solicitud, porClave });
        this.claveDeEnvio.guardarIntento({ solicitud, porClave });
        this.revisionPedida.set(false);
        this.incierto.set(porClave ? {
          ...error,
          mensaje: 'El servidor ya tiene una operación registrada con la clave de este envío (puede ser este mismo envío con '
            + 'algún dato distinto). Revisa el historial de la persona antes de seguir.',
        } : error);
      } else {
        // Un rechazo con respuesta: el intento terminó.
        this.terminarIntento();
        this.rechazo.set(error);
      }
      // El veredicto que acompaña a un rechazo es más fresco que el de pantalla; y si no hubo
      // respuesta, el historial dirá si la autorización alcanzó a quedar hecha.
      this.vivo.recargar();
    }
  }

  /** Tras recargar la página con un envío en duda: se retoma tal cual, bloqueado hasta revisar el historial. */
  private retomarIntentoGuardado(): void {
    const guardado = this.claveDeEnvio.retomarIntento<{ solicitud: SolicitudAutorizacion; porClave?: boolean }>();
    const solicitud = guardado?.enviado?.solicitud;
    if (!guardado || !solicitud?.numero_documento || solicitud.tipo_operacion !== 'MERCADO') {
      this.claveDeEnvio.olvidar();
      return;
    }
    this.documento.set(solicitud.numero_documento);
    this.valorTexto.set(conMiles(solicitud.monto));
    this.cuotas.set(solicitud.cuotas);
    this.cuotasTexto.set(String(solicitud.cuotas));
    this.observacion.set(solicitud.observacion ?? '');
    this.intentoPendiente.set({ solicitud, porClave: !!guardado.enviado.porClave });
    this.incierto.set({
      estado: 0, codigo: null, datos: {}, sinConexion: false, sinPermiso: false,
      mensaje: `La página se recargó con una autorización sin confirmar: ${pesos(solicitud.monto)} en ${solicitud.cuotas} `
        + `${solicitud.cuotas === 1 ? 'cuota' : 'cuotas'} para ${solicitud.numero_documento}`
        + `${guardado.en ? ` (enviada el ${fechaHora(guardado.en)})` : ''}. No sabemos si quedó registrada.`,
    });
    this.vivo.abrir(solicitud.numero_documento, 'MERCADO');
  }

  /** T-A2 (reunión 24-nov): la libranza de un movimiento del historial en vista previa, antes de reimprimirla. */
  async verLibranza(movimiento: MovimientoReciente): Promise<void> {
    if (this.reimprimiendo() !== null) return;
    this.reimprimiendo.set(movimiento.id);
    this.avisoReimpresion.set(null);
    try {
      await this.impresion.vistaPrevia(movimiento.id);
    } catch (e) {
      this.avisoReimpresion.set(
        leerErrorApi(e, 'No se pudo generar la libranza de ese movimiento. Inténtalo de nuevo.').mensaje);
    } finally {
      this.reimprimiendo.set(null);
    }
  }

  /** Reimprime la libranza de un movimiento del historial (se dañó la hoja, se perdió la copia…). */
  async reimprimirLibranza(movimiento: MovimientoReciente): Promise<void> {
    if (this.reimprimiendo() !== null) return;
    this.reimprimiendo.set(movimiento.id);
    this.avisoReimpresion.set(null);
    try {
      await this.impresion.imprimir(movimiento.id, { salida: 'imprimir' });
    } catch (e) {
      this.avisoReimpresion.set(
        leerErrorApi(e, 'No se pudo generar la libranza de ese movimiento. Inténtalo de nuevo.').mensaje);
    } finally {
      this.reimprimiendo.set(null);
    }
  }

  private async confirmarExcepcion(valor: number): Promise<boolean> {
    const r = await Swal.fire({
      icon: 'warning',
      title: 'Se autorizará por excepción',
      text: `Las reglas no permitirían autorizar ${pesos(valor)} a esta persona; tu rol sí puede pasar. `
        + 'La autorización quedará marcada como excepción y con tu nombre.',
      showCancelButton: true,
      confirmButtonText: 'Autorizar de todos modos',
      cancelButtonText: 'Volver',
      focusCancel: true,
    });
    return r.isConfirmed === true;
  }

  private enfocarLoQueFalta(): void {
    if (this.valor() === null || this.errorValor() || this.superaCupo()) {
      this.campoValor()?.nativeElement.focus();
    } else if (this.errorObservacion()) {
      this.campoObservacion()?.nativeElement.focus();
    }
  }
}
