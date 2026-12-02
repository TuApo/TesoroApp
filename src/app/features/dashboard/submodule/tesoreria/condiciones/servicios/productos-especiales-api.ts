import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

/**
 * Productos especiales del Bono mercado (reunión de tesorería del 20-nov-2026): bicicletas, televisores,
 * lavadoras… Con uno de ellos el bono puede ir hasta 12 cuotas y, con 61 días o más, pasar el tope de $800.000
 * hasta el tope especial. Servidor: `/gestion_tesoreria/v2/productos-especiales` (ms-payroll).
 *
 * Mientras la base no tenga la tabla, el listado llega con `disponible: false` y la pantalla se ve como siempre.
 */
export interface ProductoEspecial {
  id: number;
  nombre: string;
  categoria: string | null;
  valor_referencia: number | null;
  descripcion: string | null;
  activo: boolean;
  tiene_imagen: boolean;
  imagen_version: number;
  actualizado_por?: string | null;
  actualizado_en?: string | null;
}

/** R4-T4 (27-nov): «supera el tope» se mira contra el tope de la persona (según su condición) o contra el general. */
export type CompararTopeCon = 'PERSONA' | 'GENERAL';

export interface ParametrosProductoEspecial {
  cuotas_maximas: number;
  tope: number;
  dias_minimos: number;
  /** T-A5 (24-nov): el cupo del producto es su precio redondeado a este múltiplo hacia arriba (10.000). */
  multiplo_cupo?: number;
  /** T-A6 (24-nov): ¿se exige deuda en cero para sacar un producto especial? R4-T4 (27-nov): ACORDADO encendido. */
  deuda_cero?: boolean;

  // ── R4-T4 (reunión 27-nov): condiciones dinámicas. Un servidor viejo no las manda (todas opcionales). ──
  /** Tope «para todo el mundo» (800.000): referencia cuando `comparar_con` = GENERAL. */
  tope_general?: number;
  /** «Supera el tope» = precio redondeado > tope de la persona (PERSONA, por defecto) o > tope general. */
  comparar_con?: CompararTopeCon;
  /** Antigüedad para el que supera el tope: MÁS de estos meses (0 = se usa `dias_minimos`). */
  meses_minimos?: number;
  /** Observación obligatoria para el que supera el tope. */
  observacion_supera?: boolean;
  /** El que supera el tope va solo: uno por compra y nada más con él. */
  solo_uno_supera?: boolean;
  /** Productos dentro del tope: varios en un mismo bono mientras el total no pase el cupo. */
  carrito?: boolean;
  /** Productos dentro del tope: hasta estas cuotas sin observación (2). */
  dentro_cuotas_sin_observacion?: number;
  /** Productos dentro del tope: máximo de cuotas; por encima de las «sin observación», con observación (6). */
  dentro_cuotas_maximas?: number;
}

/**
 * `true` si el servidor ya trae las condiciones dinámicas de R4-T4 (tope general, comparar con…). Con un servidor
 * viejo solo se pueden cambiar cuotas, tope especial y días mínimos (lo demás lo ignora al guardar).
 */
export function servidorConCondicionesDinamicas(p: Partial<ParametrosProductoEspecial> | null | undefined): boolean {
  return !!p && (p.tope_general !== undefined || p.comparar_con !== undefined);
}

// ── R4-T4: simulación de ejemplo (`POST …/productos-especiales/simular`, no guarda nada) ──────────────────────

/** Una línea del ejemplo: un producto del listado (`id`) o un precio libre (`nombre` + `precio`). */
export type LineaSimulacionEspecial =
  | { id: number; cantidad: number }
  | { nombre: string; precio: number; cantidad: number };

export interface SolicitudSimulacionEspecial {
  tope_persona: number;
  deuda: number;
  pendientes: number;
  /** Meses de antigüedad de la persona. */
  meses: number;
  lineas: LineaSimulacionEspecial[];
  /** Cuotas que pediría (opcional). */
  cuotas?: number;
}

export interface LineaSimuladaEspecial {
  id?: number | null;
  nombre: string;
  precio: number;
  precio_redondeado: number;
  cantidad: number;
  valor: number;
  supera_tope: boolean;
}

export interface ResultadoSimulacionEspecial {
  lineas: LineaSimuladaEspecial[];
  total: number;
  supera_tope: boolean;
  tope_referencia: number;
  cupo: number;
  cuotas_maximas: number;
  cuotas_sin_observacion: number;
  observacion_obligatoria: boolean;
  permitido: boolean;
  /** Por qué no (si `permitido` = false), en palabras. */
  motivos: string[];
  explicacion: string[];
}

export interface ListadoProductosEspeciales {
  disponible: boolean;
  parametros: ParametrosProductoEspecial;
  productos: ProductoEspecial[];
  columnas_plantilla?: string[];
}

export type EstadoFilaImportacion = 'NUEVO' | 'CAMBIA' | 'IGUAL' | 'REPETIDO';

export interface ResultadoImportacion {
  aplicado: boolean;
  filas: number;
  nuevos: number;
  cambian: number;
  iguales: number;
  repetidos: number;
  detalle: Array<{
    fila: number;
    nombre: string;
    categoria: string | null;
    valor_referencia: number | null;
    descripcion: string | null;
    estado: EstadoFilaImportacion;
    mensaje?: string;
  }>;
}

export interface DatosProductoEspecial {
  nombre?: string;
  categoria?: string | null;
  valor_referencia?: number | null;
  descripcion?: string | null;
  activo?: boolean;
}

/**
 * T-A5 (reunión 24-nov): el cupo de un producto especial es su precio redondeado al múltiplo (10.000) hacia arriba,
 * sin pasar del tope especial. Lo mismo que hace el servidor (`ProductoEspecialPedido.cupoDelProducto`); en pantalla
 * solo se muestra y se propone como valor del bono.
 */
export function cupoDelProducto(
  precio: number | null | undefined, regla: Pick<ParametrosProductoEspecial, 'tope' | 'multiplo_cupo'> | null,
): number | null {
  if (precio === null || precio === undefined || !Number.isFinite(Number(precio)) || Number(precio) <= 0) return null;
  const paso = regla?.multiplo_cupo && regla.multiplo_cupo > 0 ? regla.multiplo_cupo : 10_000;
  const redondeado = Math.ceil(Number(precio) / paso) * paso;
  return regla?.tope && regla.tope > 0 ? Math.min(redondeado, regla.tope) : redondeado;
}

/** `true` si el servidor aún no tiene productos especiales (sin la ruta o sin la migración). */
export function servidorSinProductosEspeciales(e: unknown): boolean {
  return e instanceof HttpErrorResponse && [404, 405, 409, 501].includes(e.status);
}

@Injectable({ providedIn: 'root' })
export class ProductosEspecialesApi {

  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2/productos-especiales`;

  listado(todos = false): Observable<ListadoProductosEspeciales> {
    return this.http.get<ListadoProductosEspeciales>(this.base, { params: todos ? { todos: 'true' } : {} });
  }

  crear(datos: DatosProductoEspecial): Observable<ProductoEspecial> {
    return this.http.post<ProductoEspecial>(this.base, datos);
  }

  actualizar(id: number, datos: DatosProductoEspecial): Observable<ProductoEspecial> {
    return this.http.put<ProductoEspecial>(`${this.base}/${id}`, datos);
  }

  imagen(id: number, version: number): Observable<Blob> {
    return this.http.get(`${this.base}/${id}/imagen`, { params: { v: String(version) }, responseType: 'blob' });
  }

  subirImagen(id: number, imagen: Blob, nombre = 'producto.jpg'): Observable<ProductoEspecial> {
    const datos = new FormData();
    datos.append('imagen', imagen, nombre);
    return this.http.post<ProductoEspecial>(`${this.base}/${id}/imagen`, datos);
  }

  quitarImagen(id: number): Observable<ProductoEspecial> {
    return this.http.delete<ProductoEspecial>(`${this.base}/${id}/imagen`);
  }

  /** Acepta cualquier subconjunto (también las claves de R4-T4) y responde los parámetros vigentes; 400 si uno no vale. */
  guardarParametros(p: Partial<ParametrosProductoEspecial>): Observable<ParametrosProductoEspecial> {
    return this.http.put<ParametrosProductoEspecial>(`${this.base}/parametros`, p);
  }

  /**
   * R4-T4: qué pasaría con un ejemplo (tope de la persona, deuda, meses y productos). No guarda nada. Un servidor
   * viejo responde 404/405 (ver `servidorSinProductosEspeciales`).
   */
  simular(cuerpo: SolicitudSimulacionEspecial): Observable<ResultadoSimulacionEspecial> {
    return this.http.post<ResultadoSimulacionEspecial>(`${this.base}/simular`, cuerpo);
  }

  plantilla(): Observable<Blob> {
    return this.http.get(`${this.base}/plantilla`, { responseType: 'blob' });
  }

  /** `aplicar=false`: solo dice qué haría. */
  importar(archivo: File, aplicar: boolean): Observable<ResultadoImportacion> {
    const datos = new FormData();
    datos.append('archivo', archivo, archivo.name);
    return this.http.post<ResultadoImportacion>(`${this.base}/importar`, datos, { params: { aplicar: String(aplicar) } });
  }
}

const puedeCrearUrls = (): boolean =>
  typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof URL.revokeObjectURL === 'function';

/**
 * Las fotos de los productos especiales para pintarlas en el bono y en Condiciones. La imagen se pide con el token
 * (no sirve `<img src>` directo a la API): se baja como blob UNA vez por `producto:versión` y se muestra con una URL
 * local. Si una imagen no baja, el producto se ve sin foto y ya.
 */
@Injectable({ providedIn: 'root' })
export class ImagenesProductosEspeciales {

  private readonly api = inject(ProductosEspecialesApi);
  private readonly locales = signal<ReadonlyMap<number, { version: number; url: string }>>(new Map());
  private readonly descargando = new Set<string>();

  /** URL local de la foto, o `null` (no tiene o aún no bajó). Lee señales: úsala en la plantilla. */
  url(p: Pick<ProductoEspecial, 'id' | 'imagen_version' | 'tiene_imagen'>): string | null {
    if (!p.tiene_imagen) return null;
    const local = this.locales().get(p.id);
    return local && local.version === p.imagen_version ? local.url : null;
  }

  /** Descarga las fotos que falten o cambiaron. */
  asegurar(productos: ReadonlyArray<ProductoEspecial>): void {
    if (!puedeCrearUrls()) return;
    for (const p of productos) {
      if (!p.tiene_imagen) continue;
      const local = this.locales().get(p.id);
      if (local && local.version === p.imagen_version) continue;
      const clave = `${p.id}:${p.imagen_version}`;
      if (this.descargando.has(clave)) continue;
      this.descargando.add(clave);
      this.api.imagen(p.id, p.imagen_version).subscribe({
        next: blob => {
          this.descargando.delete(clave);
          const mapa = new Map(this.locales());
          const vieja = mapa.get(p.id);
          if (vieja) URL.revokeObjectURL(vieja.url);
          mapa.set(p.id, { version: p.imagen_version, url: URL.createObjectURL(blob) });
          this.locales.set(mapa);
        },
        error: () => this.descargando.delete(clave),
      });
    }
  }
}

/**
 * Achica una foto en el navegador (lado mayor 800 px, JPEG 0,82) antes de subirla: la del celular pesa varios MB y
 * el servidor acepta hasta 2 MB. Si el navegador no puede (sin canvas), sube el archivo tal cual.
 */
export async function achicarFoto(archivo: File, ladoMaximo = 800): Promise<Blob> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return archivo;
  try {
    const imagen = await createImageBitmap(archivo);
    const escala = Math.min(1, ladoMaximo / Math.max(imagen.width, imagen.height));
    const ancho = Math.max(1, Math.round(imagen.width * escala));
    const alto = Math.max(1, Math.round(imagen.height * escala));
    const lienzo = document.createElement('canvas');
    lienzo.width = ancho;
    lienzo.height = alto;
    const ctx = lienzo.getContext('2d');
    if (!ctx) return archivo;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, ancho, alto);
    ctx.drawImage(imagen, 0, 0, ancho, alto);
    const blob = await new Promise<Blob | null>(ok => lienzo.toBlob(ok, 'image/jpeg', 0.82));
    return blob ?? archivo;
  } catch {
    return archivo;
  }
}
