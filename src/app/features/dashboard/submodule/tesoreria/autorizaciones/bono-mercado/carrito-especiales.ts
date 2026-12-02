import type { CarritoPanel, LineaCarritoPanel, ProductoPedido } from '../servicios/autorizaciones-api';
import type {
  ParametrosProductoEspecial, ProductoEspecial,
} from '../../condiciones/servicios/productos-especiales-api';

/**
 * R4-T5 (reunión de tesorería del 27-nov): el carrito de productos especiales del Bono mercado, con las reglas de
 * R4-T4. Funciones puras: la pantalla las usa para avisar ANTES de preguntar al servidor; el veredicto firme es del
 * motor (`carrito` del panel y el 400 al autorizar). Contrato: `reuniones/20261127/r4-motor-contrato.md` §3 y §4.
 *
 *  - «Supera el tope» = precio redondeado al múltiplo (10.000 hacia arriba) MAYOR que el tope de referencia: el de la
 *    persona (defecto) o el general (`comparar_con` = `GENERAL`).
 *  - Uno que supera se lleva SOLO (cantidad 1, nada más con él), hasta 12 cuotas, con observación obligatoria.
 *  - Los que no superan van varios (total ≤ cupo), con las cuotas del mercado: 2 sin observación, de 3 a 6 con ella.
 */

/**
 * Las condiciones de productos especiales con las claves nuevas de R4-T4 (★ en el contrato). Todas opcionales: un
 * servidor anterior no las manda y la pantalla se comporta como en la ronda 3 (un producto, observación siempre).
 */
type ClavesR4T4 = 'tope_general' | 'comparar_con' | 'meses_minimos' | 'observacion_supera' | 'solo_uno_supera' | 'carrito'
  | 'dentro_cuotas_sin_observacion' | 'dentro_cuotas_maximas';

/** Se lee tolerante (`null` o ausente = no viene), sea cual sea la versión de `ParametrosProductoEspecial`. */
export type ParametrosCarrito = Omit<ParametrosProductoEspecial, ClavesR4T4> & {
  tope_general?: number | null;
  comparar_con?: 'PERSONA' | 'GENERAL' | string | null;
  meses_minimos?: number | null;
  observacion_supera?: boolean | null;
  solo_uno_supera?: boolean | null;
  carrito?: boolean | null;
  dentro_cuotas_sin_observacion?: number | null;
  dentro_cuotas_maximas?: number | null;
};

/** Una línea del carrito en pantalla. */
export interface LineaCarrito {
  producto: ProductoEspecial;
  cantidad: number;
}

/** Lo que se pinta de un producto ya autorizado (resultado y «Se lleva…»): del servidor o del carrito local. */
export interface ProductoMostrado {
  id: number;
  nombre: string;
  categoria: string | null;
  tiene_imagen: boolean;
  imagen_version: number;
  cantidad: number;
  /** Valor unitario en el bono (precio redondeado). */
  unitario: number | null;
  /** `unitario × cantidad`. */
  subtotal: number | null;
  supera_tope: boolean;
}

/** El servidor ya conoce las reglas de R4-T4 (si no, todo sigue como en la ronda 3). */
export function conReglasNuevas(p: ParametrosCarrito | null | undefined): boolean {
  if (!p) return false;
  return ['carrito', 'dentro_cuotas_maximas', 'dentro_cuotas_sin_observacion', 'comparar_con', 'tope_general', 'solo_uno_supera']
    .some(clave => (p as unknown as Record<string, unknown>)[clave] !== undefined && (p as unknown as Record<string, unknown>)[clave] !== null);
}

/** Paso del redondeo (10.000 si el servidor no dice otro). */
function paso(p: Pick<ParametrosCarrito, 'multiplo_cupo'> | null | undefined): number {
  const m = Number(p?.multiplo_cupo ?? 0);
  return Number.isFinite(m) && m > 0 ? m : 10_000;
}

/** Precio redondeado al múltiplo hacia arriba (899.990 → 900.000). `null` sin precio. Sin el tope especial. */
export function precioRedondeado(
  precio: number | null | undefined, p: Pick<ParametrosCarrito, 'multiplo_cupo'> | null | undefined,
): number | null {
  const n = Number(precio);
  if (precio === null || precio === undefined || !Number.isFinite(n) || n <= 0) return null;
  const m = paso(p);
  return Math.ceil(n / m) * m;
}

/** El producto no tiene precio: no se puede sumar a un carrito (va solo y el valor lo escribe la cajera, como antes). */
export function sinPrecio(producto: Pick<ProductoEspecial, 'valor_referencia'>): boolean {
  return precioRedondeado(producto.valor_referencia, null) === null;
}

/**
 * Tope con el que se decide «supera el tope»: el del servidor (`carrito.tope_referencia`) si ya respondió; si no, el
 * general cuando `comparar_con` = GENERAL, y si no, el de la persona (`tope_aplicado` del panel SIN productos).
 */
export function topeDeReferencia(
  servidor: number | null | undefined, p: ParametrosCarrito | null | undefined, topePersona: number | null | undefined,
): number | null {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  if (n(servidor) !== null) return n(servidor);
  if (String(p?.comparar_con ?? '').toUpperCase() === 'GENERAL' && n(p?.tope_general) !== null) return n(p?.tope_general);
  return n(topePersona) ?? n(p?.tope_general);
}

/** `true` si el precio redondeado pasa el tope de referencia. Sin tope conocido, no supera (decide el servidor). */
export function superaElTope(
  producto: Pick<ProductoEspecial, 'valor_referencia'>, p: ParametrosCarrito | null | undefined, tope: number | null,
): boolean {
  const r = precioRedondeado(producto.valor_referencia, p);
  return r !== null && tope !== null && r > tope;
}

/**
 * Valor unitario del producto en el bono: su precio redondeado; si supera el tope, sin pasar del tope especial (T-A5).
 * `null` sin precio.
 */
export function valorUnitario(
  producto: Pick<ProductoEspecial, 'valor_referencia'>, p: ParametrosCarrito | null | undefined, supera: boolean,
): number | null {
  const r = precioRedondeado(producto.valor_referencia, p);
  if (r === null) return null;
  const tope = Number(p?.tope ?? 0);
  return supera && Number.isFinite(tope) && tope > 0 ? Math.min(r, tope) : r;
}

/** El carrito como se envía (panel y autorizar). */
export function comoPedido(lineas: ReadonlyArray<LineaCarrito>): ProductoPedido[] {
  return lineas.map(l => ({ id: l.producto.id, cantidad: l.cantidad }));
}

/** La respuesta `carrito` del servidor corresponde EXACTAMENTE a estas líneas (mismos ids y cantidades). */
export function carritoCoincide(carrito: CarritoPanel | null | undefined, lineas: ReadonlyArray<LineaCarrito>): boolean {
  if (!carrito || !Array.isArray(carrito.lineas) || carrito.lineas.length !== lineas.length) return false;
  return lineas.every(l => carrito.lineas.some(s => Number(s.id) === l.producto.id && Number(s.cantidad) === l.cantidad));
}

/** «Kit spa ×1 · Brochas ×2». */
export function textoDeProductos(lineas: ReadonlyArray<{ nombre: string; cantidad: number }>): string {
  return lineas.map(l => `${l.nombre} ×${l.cantidad}`).join(' · ');
}

/** Una línea del servidor (respuesta de autorizar) como se pinta. */
export function mostradoDesdeServidor(l: LineaCarritoPanel): ProductoMostrado {
  const cantidad = Number(l.cantidad) > 0 ? Number(l.cantidad) : 1;
  const unitario = l.precio_redondeado ?? (l.valor !== null && l.valor !== undefined ? Math.round(l.valor / cantidad) : null);
  return {
    id: l.id, nombre: l.nombre, categoria: l.categoria ?? null, tiene_imagen: !!l.tiene_imagen,
    imagen_version: Number(l.imagen_version ?? 0), cantidad, unitario,
    subtotal: l.valor ?? (unitario !== null ? unitario * cantidad : null), supera_tope: !!l.supera_tope,
  };
}
