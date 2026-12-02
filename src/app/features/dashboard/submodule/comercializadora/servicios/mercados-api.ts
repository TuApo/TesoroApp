/**
 * Cliente de la comercializadora rehecha (reunión 20-nov-2026): catálogo (productos, combos de oficina, imágenes,
 * carga por Excel) y mercados de oficina (envíos, recepción con acta, ventas, stock, mínimos, alertas).
 *
 * Servidor: ms-payroll `/gestion_tesoreria/v2/comercializadora/{catalogo,mercados}/**` (V52_77). Todo viaja en
 * snake_case, igual que el resto de tesorería v2. Los combos de FERIA siguen en `tesoreria/feria` (FeriaApi).
 */
import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '@/environments/environment';

export type TipoArticulo = 'COMBO' | 'PRODUCTO';
export type NivelStock = 'OK' | 'MINIMO' | 'AGOTADO' | 'SIN_MOVIMIENTO';
export type EstadoEnvioMercado = 'EN_CAMINO' | 'RECIBIDO' | 'RECIBIDO_CON_NOVEDAD' | 'ANULADO' | 'DEVUELTO';

// ── Catálogo ────────────────────────────────────────────────────────────────────────────────────

export interface ProductoCatalogo {
  id: number;
  codigo: string;
  nombre: string;
  categoria: string | null;
  unidad: string;
  precio: number;
  descripcion: string | null;
  activo: boolean;
  imagen_version: number | null;
  actualizado_en?: string | null;
}

export interface ListaProductos {
  items: ProductoCatalogo[];
  categorias: string[];
}

export interface ItemComposicion {
  producto_id: number;
  codigo?: string;
  nombre?: string;
  unidad?: string;
  cantidad: number;
}

export interface ComboOficina {
  id: number;
  nombre: string;
  precio: number;
  descripcion: string | null;
  activo: boolean;
  orden: number;
  imagen_version: number | null;
  /** Cuántos productos lleva (en el listado). */
  productos?: number;
  /** Solo en el detalle. */
  composicion?: ItemComposicion[];
}

export interface DatosCombo {
  nombre?: string;
  precio?: number | string;
  descripcion?: string | null;
  activo?: boolean;
  orden?: number;
  composicion?: { producto_id: number; cantidad: number }[];
}

export interface DatosProducto {
  codigo?: string | null;
  nombre?: string;
  categoria?: string | null;
  unidad?: string | null;
  precio?: number | string;
  descripcion?: string | null;
  activo?: boolean;
}

export type AccionCarga = 'NUEVO' | 'ACTUALIZA' | 'SIN_CAMBIO' | 'ERROR';

export interface FilaCarga {
  fila: number;
  accion: AccionCarga;
  codigo: string | null;
  nombre: string | null;
  categoria: string | null;
  precio: number | null;
  activo: boolean | null;
  cambios: string[];
  errores: string[];
}

export interface ResultadoCarga {
  aplicada: boolean;
  total: number;
  nuevos: number;
  actualiza: number;
  sin_cambio: number;
  errores: number;
  filas: FilaCarga[];
}

// ── Mercados de oficina ─────────────────────────────────────────────────────────────────────────

export interface OficinaVisible {
  id: number;
  nombre: string;
  destino: string;
}

export interface MisOficinas {
  todas: boolean;
  es_comercializadora: boolean;
  sedes: string[];
  oficinas: OficinaVisible[];
}

export interface ArticuloBase {
  articulo_tipo: TipoArticulo;
  articulo_id: number;
  nombre: string;
  precio: number;
  activo: boolean;
  imagen_version: number | null;
  categoria: string | null;
}

export interface CeldaStock extends ArticuloBase {
  stock: number;
  en_camino: number;
  minimo: number;
  nivel: NivelStock;
  vendidas_hoy: number;
  vendidas_7d: number;
}

export interface FilaTablero {
  id: number;
  nombre: string;
  destino: string;
  encargado_nombre: string | null;
  minimo_general: number | null;
  stock_total: number;
  en_camino: number;
  por_reponer: number;
  articulos: CeldaStock[];
}

export interface AlertaReposicion {
  id: number;
  oficina_id: number;
  articulo_tipo: TipoArticulo;
  articulo_id: number;
  articulo: string;
  nivel: 'MINIMO' | 'AGOTADO';
  stock: number;
  minimo: number;
  abierta_en: string;
  actualizada_en: string;
  aviso_estado: string | null;
}

export interface Tablero {
  dia: string;
  minimo_por_defecto: number;
  es_comercializadora: boolean;
  columnas: ArticuloBase[];
  oficinas: FilaTablero[];
  alertas: AlertaReposicion[];
  resumen: {
    oficinas: number;
    oficinas_por_reponer: number;
    oficinas_con_agotados: number;
    unidades_en_camino: number;
    vendidas_hoy: number;
    valor_hoy: number;
    vendidas_7d: number;
    valor_7d: number;
  };
}

export interface ItemEnvioMercado {
  linea: number;
  articulo_tipo: TipoArticulo;
  articulo_id: number;
  nombre: string;
  cantidad: number;
  precio: number;
  subtotal: number;
  recibidas: number | null;
  averias: number | null;
  faltantes: number | null;
  observacion: string | null;
}

export interface EnvioMercado {
  id: number;
  numero: string;
  oficina_id: number;
  oficina: string;
  estado: EstadoEnvioMercado;
  observacion: string | null;
  total_unidades: number;
  total_valor: number;
  enviado_por: string | null;
  enviado_en: string;
  acta_numero: string | null;
  recibido_por: string | null;
  recibido_en: string | null;
  observacion_recepcion: string | null;
  anulado_por: string | null;
  anulado_en: string | null;
  motivo_anulacion: string | null;
  items: ItemEnvioMercado[];
  /** C-A1 (ronda 3): cómo se firmó el recibido o la devolución, y la devolución si la hubo. */
  firma?: 'TRAZO' | 'APROBACION' | null;
  devuelto_por?: string | null;
  devuelto_en?: string | null;
  motivo_devolucion?: string | null;
}

export interface PaginaEnvios {
  items: EnvioMercado[];
  total: number;
  pagina: number;
  por_pagina: number;
  por_estado: Partial<Record<EstadoEnvioMercado, number>>;
}

export interface NuevoEnvio {
  oficina_id: number;
  observacion?: string | null;
  clave_idempotencia: string;
  items: { articulo_tipo: TipoArticulo; articulo_id: number; cantidad: number }[];
}

export interface NuevaRecepcion {
  clave_idempotencia: string;
  observacion?: string | null;
  items: { linea: number; recibidas: number; averias: number; observacion?: string | null }[];
}

export interface VentaOficina {
  id: number;
  referencia: string;
  oficina_id: number;
  articulo_tipo: TipoArticulo;
  articulo_id: number;
  articulo: string;
  cantidad: number;
  precio_unitario: number;
  total: number;
  documento: string | null;
  codigo_bono: string | null;
  observacion: string | null;
  estado: 'ACTIVA' | 'ANULADA';
  vendido_por: string | null;
  vendido_en: string;
  dia: string;
  anulada_por: string | null;
  motivo_anulacion: string | null;
  puede_deshacer?: boolean;
  /** Solo en la respuesta de vender/anular. */
  stock?: number;
  minimo?: number;
  nivel?: NivelStock;
  /** C-A3 (ronda 3): CONTADO o LIBRANZA; con libranza, la operación de tesorería que la respalda. */
  forma?: 'CONTADO' | 'LIBRANZA';
  transaccion_id?: number | null;
  codigo_autorizacion?: string | null;
  codigo_ejecucion?: string | null;
  cuotas?: number | null;
  persona_nombre?: string | null;
  /** Solo en la respuesta de vender con libranza. */
  cupo_restante?: number | null;
  advertencias?: string[];
}

export interface NuevaVenta {
  oficina_id: number;
  articulo_tipo: TipoArticulo;
  articulo_id: number;
  cantidad: number;
  documento?: string | null;
  codigo_bono?: string | null;
  observacion?: string | null;
  clave_idempotencia: string;
}

export interface ListaVentas {
  desde: string;
  hasta: string;
  unidades: number;
  valor: number;
  items: VentaOficina[];
}

export interface MinimosOficina {
  oficina_id: number;
  por_defecto: number;
  general: number | null;
  por_articulo: { articulo_tipo: TipoArticulo; articulo_id: number; nombre: string | null; minimo: number }[];
}

export interface MovimientoKardex {
  id: number;
  articulo_tipo: TipoArticulo;
  articulo_id: number;
  articulo: string | null;
  movimiento: 'RECEPCION' | 'VENTA' | 'VENTA_ANULADA' | 'AJUSTE';
  cantidad: number;
  referencia: string | null;
  observacion: string | null;
  por: string | null;
  en: string;
}

// ── Ronda 3 (reunión del 24-nov) ──────────────────────────────────────────────────────────────────

/** C-A1: cómo firma la encargada. TRAZO = firmó en pantalla (PNG); APROBACION = aprobó con su usuario. */
export interface FirmaEnvio {
  clase: 'TRAZO' | 'APROBACION';
  imagen?: string | null;
  aprobado?: boolean;
  nombre?: string | null;
}

export interface FirmaRegistrada {
  momento: 'RECEPCION' | 'DEVOLUCION';
  clase: 'TRAZO' | 'APROBACION';
  nombre_firmante: string | null;
  firmado_por: string | null;
  firmado_en: string;
  imagen: string | null;
}

/** C-A1: todo lo del memorando de remisión y su recibido. */
export interface Remision {
  envio: EnvioMercado;
  oficina: { id: number; nombre: string; encargado_nombre: string | null; encargado_correo: string | null };
  empresa: { razon_social: string; nit: string };
  devolucion: { por: string | null; en: string; motivo: string | null } | null;
  firmas: FirmaRegistrada[];
}

export interface CondicionesLibranza {
  activa: boolean;
  cuotas_por_defecto: number;
  cuotas_maximas: number;
  cuotas_sin_observacion: number;
  maximo_por_venta: number;
  persona?: { numero_documento: string; nombre: string; activo: boolean; bloqueado: boolean } | null;
  libranzas_hoy?: number;
}

export interface NuevaVentaLibranza {
  oficina_id: number;
  articulo_tipo: TipoArticulo;
  articulo_id: number;
  cantidad: number;
  documento: string;
  cuotas: number;
  observacion?: string | null;
  clave_idempotencia: string;
}

/** Lo que el panel de tesorería dice del cupo de la persona (`/v2/personas/{doc}/panel`, solo lo que se usa aquí). */
export interface PanelCupo {
  existe: boolean;
  mensaje?: string;
  persona?: { nombre: string | null; activo: boolean; bloqueado: boolean; observacion_bloqueo?: string | null };
  cupo?: {
    aprobado: boolean | null;
    motivo: string | null;
    cupo_disponible: number | null;
    deuda_total?: number | null;
    advertencias?: string[];
  };
}

/** C-A2: a quién le llega el correo cuando una oficina baja del mínimo. */
export interface AvisosCorreo {
  activo: boolean;
  correos_servidor: boolean;
  correos_generales: string[];
  oficinas: { id: number; nombre: string; correos: string[] }[];
  maximo_por_lista: number;
}

/** C-A5: qué lleva un combo de feria, con productos del catálogo. */
export interface ItemContenidoFeria {
  producto_id: number;
  codigo?: string;
  nombre: string;
  categoria?: string | null;
  precio: number;
  activo?: boolean;
  cantidad: number;
  tiene_imagen?: boolean;
  imagen_version?: number;
}

export interface ContenidoFeria {
  items: ItemContenidoFeria[];
  unidades: number;
  valor_productos: number;
}

/** Un producto especial del Bono mercado (Tesorería · Condiciones de topes), visto desde la vitrina. */
export interface ProductoEspecialBono {
  id: number;
  nombre: string;
  categoria: string | null;
  valor_referencia: number | null;
  activo: boolean;
}

export interface ListadoEspeciales {
  disponible: boolean;
  parametros: { cuotas_maximas: number; tope: number; dias_minimos: number };
  productos: ProductoEspecialBono[];
}

@Injectable({ providedIn: 'root' })
export class MercadosApi {
  private readonly http = inject(HttpClient);
  private readonly catalogo = `${environment.apiUrl}/gestion_tesoreria/v2/comercializadora/catalogo`;
  private readonly mercados = `${environment.apiUrl}/gestion_tesoreria/v2/comercializadora/mercados`;

  // Catálogo
  productos(filtro: { q?: string; activos?: boolean; categoria?: string } = {}): Observable<ListaProductos> {
    let p = new HttpParams().set('limite', 2000);
    if (filtro.q) p = p.set('q', filtro.q);
    if (filtro.activos) p = p.set('activos', 'true');
    if (filtro.categoria) p = p.set('categoria', filtro.categoria);
    return this.http.get<ListaProductos>(`${this.catalogo}/productos`, { params: p });
  }
  crearProducto(d: DatosProducto): Observable<ProductoCatalogo> {
    return this.http.post<ProductoCatalogo>(`${this.catalogo}/productos`, d);
  }
  actualizarProducto(id: number, d: DatosProducto): Observable<ProductoCatalogo> {
    return this.http.put<ProductoCatalogo>(`${this.catalogo}/productos/${id}`, d);
  }
  plantillaProductos(): Observable<Blob> {
    return this.http.get(`${this.catalogo}/productos/plantilla`, { responseType: 'blob' });
  }
  previsualizarCarga(archivo: File): Observable<ResultadoCarga> {
    return this.http.post<ResultadoCarga>(`${this.catalogo}/productos/carga/previsualizar`, this.formulario('archivo', archivo));
  }
  aplicarCarga(archivo: File): Observable<ResultadoCarga> {
    return this.http.post<ResultadoCarga>(`${this.catalogo}/productos/carga/aplicar`, this.formulario('archivo', archivo));
  }
  combos(activos = false): Observable<ComboOficina[]> {
    const p = activos ? new HttpParams().set('activos', 'true') : undefined;
    return this.http.get<ComboOficina[]>(`${this.catalogo}/combos`, { params: p });
  }
  combo(id: number): Observable<ComboOficina> {
    return this.http.get<ComboOficina>(`${this.catalogo}/combos/${id}`);
  }
  crearCombo(d: DatosCombo): Observable<ComboOficina> {
    return this.http.post<ComboOficina>(`${this.catalogo}/combos`, d);
  }
  actualizarCombo(id: number, d: DatosCombo): Observable<ComboOficina> {
    return this.http.put<ComboOficina>(`${this.catalogo}/combos/${id}`, d);
  }
  imagen(tipo: TipoArticulo, id: number): Observable<Blob> {
    return this.http.get(`${this.catalogo}/imagenes/${tipo}/${id}`, { responseType: 'blob' });
  }
  subirImagen(tipo: TipoArticulo, id: number, imagen: Blob, nombre: string): Observable<{ ok: boolean; imagen_version: number }> {
    const f = new FormData();
    f.append('imagen', imagen, nombre);
    return this.http.post<{ ok: boolean; imagen_version: number }>(`${this.catalogo}/imagenes/${tipo}/${id}`, f);
  }
  quitarImagen(tipo: TipoArticulo, id: number): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(`${this.catalogo}/imagenes/${tipo}/${id}/quitar`, {});
  }

  // Mercados
  misOficinas(): Observable<MisOficinas> {
    return this.http.get<MisOficinas>(`${this.mercados}/mis-oficinas`);
  }
  tablero(oficinaId?: number | null): Observable<Tablero> {
    const p = oficinaId ? new HttpParams().set('oficina_id', oficinaId) : undefined;
    return this.http.get<Tablero>(`${this.mercados}/tablero`, { params: p });
  }
  kardex(oficinaId: number, tipo?: TipoArticulo, articuloId?: number, limite = 60): Observable<MovimientoKardex[]> {
    let p = new HttpParams().set('limite', limite);
    if (tipo && articuloId) p = p.set('articulo_tipo', tipo).set('articulo_id', articuloId);
    return this.http.get<MovimientoKardex[]>(`${this.mercados}/oficinas/${oficinaId}/kardex`, { params: p });
  }
  envios(filtro: { estado?: string; oficina_id?: number | null; q?: string; pagina?: number; por_pagina?: number } = {}): Observable<PaginaEnvios> {
    let p = new HttpParams();
    if (filtro.estado) p = p.set('estado', filtro.estado);
    if (filtro.oficina_id) p = p.set('oficina_id', filtro.oficina_id);
    if (filtro.q) p = p.set('q', filtro.q);
    p = p.set('pagina', filtro.pagina ?? 0).set('por_pagina', filtro.por_pagina ?? 30);
    return this.http.get<PaginaEnvios>(`${this.mercados}/envios`, { params: p });
  }
  crearEnvio(d: NuevoEnvio): Observable<EnvioMercado> {
    return this.http.post<EnvioMercado>(`${this.mercados}/envios`, d);
  }
  recibir(envioId: number, d: NuevaRecepcion): Observable<EnvioMercado> {
    return this.http.post<EnvioMercado>(`${this.mercados}/envios/${envioId}/recepcion`, d);
  }
  anularEnvio(envioId: number, motivo: string): Observable<EnvioMercado> {
    return this.http.post<EnvioMercado>(`${this.mercados}/envios/${envioId}/anular`, { motivo });
  }
  vender(d: NuevaVenta): Observable<VentaOficina> {
    return this.http.post<VentaOficina>(`${this.mercados}/ventas`, d);
  }
  ventas(oficinaId: number | null, desde?: string, hasta?: string): Observable<ListaVentas> {
    let p = new HttpParams();
    if (oficinaId) p = p.set('oficina_id', oficinaId);
    if (desde) p = p.set('desde', desde);
    if (hasta) p = p.set('hasta', hasta);
    return this.http.get<ListaVentas>(`${this.mercados}/ventas`, { params: p });
  }
  anularVenta(ventaId: number, motivo?: string | null): Observable<VentaOficina> {
    return this.http.post<VentaOficina>(`${this.mercados}/ventas/${ventaId}/anular`, motivo ? { motivo } : {});
  }
  minimos(oficinaId: number): Observable<MinimosOficina> {
    return this.http.get<MinimosOficina>(`${this.mercados}/minimos`, { params: new HttpParams().set('oficina_id', oficinaId) });
  }
  guardarMinimo(d: { oficina_id: number; articulo_tipo: TipoArticulo | 'TODOS'; articulo_id?: number; minimo: number | null }): Observable<MinimosOficina> {
    return this.http.put<MinimosOficina>(`${this.mercados}/minimos`, d);
  }
  ajustar(d: { oficina_id: number; articulo_tipo: TipoArticulo; articulo_id: number; cantidad: number; motivo: string }): Observable<{ ok: boolean; stock: number }> {
    return this.http.post<{ ok: boolean; stock: number }>(`${this.mercados}/ajustes`, d);
  }

  /**
   * Productos especiales del Bono mercado (solo lectura): la vitrina marca los que también se pueden llevar con el
   * bono a varias cuotas. Es de tesorería (`/v2/productos-especiales`); si no hay permiso o falla, la vitrina sigue sin la marca.
   */
  especialesDelBono(): Observable<ListadoEspeciales> {
    return this.http.get<ListadoEspeciales>(`${environment.apiUrl}/gestion_tesoreria/v2/productos-especiales`);
  }

  // ── Ronda 3 ──
  /** C-A1: memorando de remisión, con la devolución y las firmas. */
  remision(envioId: number): Observable<Remision> {
    return this.http.get<Remision>(`${this.mercados}/envios/${envioId}/remision`);
  }
  /** C-A1: recibir firmando o aprobando (la recepción de siempre + la firma, en una sola operación). */
  recibirFirmado(envioId: number, d: NuevaRecepcion & { firma: FirmaEnvio }): Observable<Remision> {
    return this.http.post<Remision>(`${this.mercados}/envios/${envioId}/recibido`, d);
  }
  /** C-A1: devolver el envío entero. */
  devolver(envioId: number, d: { motivo: string; firma: FirmaEnvio }): Observable<Remision> {
    return this.http.post<Remision>(`${this.mercados}/envios/${envioId}/devolucion`, d);
  }
  /** C-A3 */
  condicionesLibranza(documento?: string | null): Observable<CondicionesLibranza> {
    let p = new HttpParams();
    if (documento) p = p.set('documento', documento);
    return this.http.get<CondicionesLibranza>(`${this.mercados}/ventas/libranza/condiciones`, { params: p });
  }
  venderConLibranza(d: NuevaVentaLibranza): Observable<VentaOficina> {
    return this.http.post<VentaOficina>(`${this.mercados}/ventas/libranza`, d);
  }
  /** El cupo de mercado de la persona con ese valor y esas cuotas (el mismo panel del Bono mercado). */
  panelCupo(documento: string, monto?: number | null, cuotas?: number | null, sede?: string | null): Observable<PanelCupo> {
    let p = new HttpParams().set('tipo_operacion', 'MERCADO');
    if (monto) p = p.set('monto', String(monto));
    if (cuotas) p = p.set('cuotas', String(cuotas));
    if (sede) p = p.set('sede', sede);
    return this.http.get<PanelCupo>(`${environment.apiUrl}/gestion_tesoreria/v2/personas/${encodeURIComponent(documento)}/panel`, { params: p });
  }
  /** C-A2 */
  avisosCorreo(): Observable<AvisosCorreo> {
    return this.http.get<AvisosCorreo>(`${this.mercados}/avisos-correo`);
  }
  guardarAvisosCorreo(d: { activo?: boolean; correos_generales?: string[]; oficinas?: { id: number; correos: string[] }[] }): Observable<AvisosCorreo> {
    return this.http.put<AvisosCorreo>(`${this.mercados}/avisos-correo`, d);
  }
  probarAvisoCorreo(oficinaId: number): Observable<{ enviados: number; resultados: { correo: string; enviado: boolean; motivo: string }[]; mensaje: string }> {
    return this.http.post<{ enviados: number; resultados: { correo: string; enviado: boolean; motivo: string }[]; mensaje: string }>(
      `${this.mercados}/avisos-correo/prueba`, null, { params: new HttpParams().set('oficina_id', oficinaId) });
  }
  /** C-A5: qué lleva cada combo de feria (todos) y cambiar el de uno. */
  contenidosFeria(): Observable<{ combos: Record<string, ContenidoFeria> }> {
    return this.http.get<{ combos: Record<string, ContenidoFeria> }>(`${environment.apiUrl}/gestion_tesoreria/v2/comercializadora/feria-combos/contenido`);
  }
  cambiarContenidoFeria(comboId: number, items: { producto_id: number; cantidad: number }[]): Observable<ContenidoFeria> {
    return this.http.put<ContenidoFeria>(`${environment.apiUrl}/gestion_tesoreria/v2/comercializadora/feria-combos/${comboId}/contenido`, { items });
  }

  private formulario(campo: string, archivo: File): FormData {
    const f = new FormData();
    f.append(campo, archivo, archivo.name);
    return f;
  }
}
