import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '@/environments/environment';

/**
 * Cliente de la API del bono feria (`/gestion_tesoreria/v2/feria/**`, ms-payroll; CONTRATO-TESORERIA.md §3.11).
 *
 * Todo va y viene en snake_case, tal como lo arma el servidor. Aquí no hay ni un tope ni una regla:
 * el cupo, las cuotas máximas y los rechazos los decide el servidor. Quién vende o anula sale de la
 * sesión, nunca del cuerpo.
 *
 * Esta API no entra en la cola offline: sin red las llamadas fallan a la vista (estado 0), nunca
 * devuelven un «guardado» falso. Vender lleva una `clave_idempotencia`: repetir el mismo envío con la
 * misma clave devuelve la venta original (`reintento: true`) y no vende otra vez.
 */

export interface ComboFeria {
  id: number;
  nombre: string;
  categoria: string | null;
  precio: number;
  descripcion: string | null;
  activo: boolean;
  /** Posición del botón en la pantalla de venta. */
  orden: number;
  actualizado_por?: string | null;
  actualizado_en?: string | null;
}

/**
 * La imagen de un combo, sin el contenido (`GET /combos/imagenes`). Una por combo: subir otra la reemplaza y sube
 * la `version`, que es la que va en `?v=` al descargarla (así la copia guardada nunca es la vieja).
 */
export interface ImagenCombo {
  combo_id: number;
  version: number;
  /** `image/jpeg` · `image/png` · `image/webp` (el servidor lo lee de los bytes, no del nombre). */
  tipo: string;
  /** Bytes. */
  tamano: number;
  subida_en: string | null;
}

/** Respuesta de quitar la imagen: el combo queda sin versión. */
export interface ImagenQuitada {
  combo_id: number;
  version: null;
  /** `false` si el combo ya no tenía imagen. */
  quitada?: boolean;
}

/** Lo que se manda al crear; al editar, solo las claves que cambian. */
export interface DatosCombo {
  nombre: string;
  categoria?: string | null;
  precio: number;
  descripcion?: string | null;
  activo?: boolean;
  orden?: number;
}

/** Lo que el servidor permite hoy. Las cuotas y el monto máximo son los del motor de reglas. */
export interface CondicionesFeria {
  cuotas_por_defecto: number;
  cuotas_maximas: number;
  monto_maximo: number | null;
  cantidad_maxima: number;
  nombre_maximo: number;
  categoria_maxima: number;
  descripcion_maxima: number;
  feria_maxima: number;
  /** `false` (hoy): lo ya comprado en la web sin reflejar en saldos solo se avisa, no resta cupo. */
  ejecutado_sin_reflejar_resta_cupo: boolean;
  /** Si quien consulta puede crear o cambiar combos y anular ventas (lo decide el servidor en cada llamada). */
  puede_administrar: boolean;
}

export interface SolicitudVenta {
  combo_id: number;
  numero_documento: string;
  cantidad?: number;
  /** Sin enviarlas, el servidor pone las suyas (acotadas por la regla vigente). */
  cuotas?: number | null;
  /** Nombre o lugar del evento. */
  feria?: string | null;
  sede?: string | null;
  /**
   * Oficina de comercializadora (`/v2/comercializadora/oficinas`) de cuyo inventario sale el combo (L-T-C2c). Opcional en el
   * modo AVISAR; obligatoria en ESTRICTO. Sin ella, la venta no descuenta inventario.
   */
  oficina_id?: number | null;
  clave_idempotencia: string;
}

/** Lo que la venta hizo con el inventario de la oficina (L-T-C2c; `null` o ausente en servidores sin ese lote). */
export interface InventarioDeVenta {
  /** `APLICADO` · `NEGATIVO` (se vendió sin existencias) · `SIN_COMPOSICION` · `SIN_OFICINA` · `APAGADO`. */
  estado: 'APLICADO' | 'NEGATIVO' | 'SIN_COMPOSICION' | 'SIN_OFICINA' | 'APAGADO' | string;
  oficina_id: number | null;
  faltantes: { sku: string; faltante: number }[] | null;
}

/** Un producto del inventario que lleva un combo (por SKU, como el inventario de comercializadora). */
export interface ItemComposicion {
  sku: string;
  cantidad: number;
}

/** Qué lleva un combo y cómo la venta trata el inventario (L-T-C2c). */
export interface ComposicionCombo {
  combo_id: number;
  items: ItemComposicion[];
  /** `AVISAR`: si falta se vende igual y queda la alerta · `ESTRICTO`: sin existencias no se vende · `APAGADO`. */
  modo: 'AVISAR' | 'ESTRICTO' | 'APAGADO' | string;
  inventario_activo: boolean;
}

export interface VentaRealizada {
  ok: boolean;
  /** `true` si la venta ya existía con esa clave: no se vendió otra vez. */
  reintento: boolean;
  venta_id: number;
  transaccion_id: number;
  codigo: string;
  codigo_ejecucion: string | null;
  estado: 'ACTIVA' | 'ANULADA' | string;
  persona: { nombre: string | null; numero_documento: string };
  combo: { id: number; nombre: string; categoria: string | null; precio: number };
  cantidad: number;
  monto: number;
  cuotas: number;
  /** Cupo que le queda a la persona según el servidor; `null` si su concepto no tiene tope. */
  cupo_restante: number | null;
  feria: string | null;
  sede: string | null;
  vendido_por: string | null;
  vendido_en: string | null;
  con_excepcion_de_rol: boolean;
  /** Avisos del servidor (por ejemplo, compras web que aún no están en el saldo de la persona). */
  advertencias?: string[] | null;
  /** Qué pasó con el inventario de la oficina (L-T-C2c). */
  inventario?: InventarioDeVenta | null;
}

export interface VentaFeria {
  id: number;
  codigo: string;
  codigo_ejecucion: string | null;
  numero_documento: string;
  nombre: string | null;
  combo_id: number;
  combo: string;
  categoria: string | null;
  cantidad: number;
  precio_unitario: number;
  monto: number;
  cuotas: number;
  feria: string | null;
  sede: string | null;
  estado: 'ACTIVA' | 'ANULADA' | string;
  vendido_por: string | null;
  vendido_en: string | null;
  dia: string | null;
  anulada_por: string | null;
  anulada_en: string | null;
  motivo_anulacion: string | null;
  transaccion_id: number;
}

export interface FiltrosVentas {
  /** Día de Bogotá `YYYY-MM-DD`; sin enviarlo, hoy. */
  fecha?: string | null;
  feria?: string | null;
  q?: string | null;
  estado?: 'ACTIVA' | 'ANULADA' | null;
  pagina?: number;
  por_pagina?: number;
}

export interface PaginaVentas {
  items: VentaFeria[];
  total: number;
  pagina: number;
  por_pagina: number;
  fecha?: string | null;
  feria?: string | null;
}

export interface TotalesFeria {
  ventas: number;
  unidades: number;
  monto: number;
  personas: number;
  anuladas: number;
  monto_anulado: number;
}

export interface VentasPorCombo {
  combo_id: number;
  combo: string;
  categoria: string | null;
  ventas: number;
  unidades: number;
  monto: number;
}

export interface ResumenFeria {
  fecha: string;
  feria: string | null;
  totales: TotalesFeria | null;
  por_combo: VentasPorCombo[];
  /** Nombres de feria con ventas ese día. */
  ferias: string[];
  /** Solo si se pidió con `ultimas`. */
  ultimas?: VentaFeria[];
}

export interface VentaAnulada {
  ok: boolean;
  venta_id: number;
  estado: string;
  transaccion_id: number;
  codigo: string;
  numero_documento: string;
  monto: number;
  anulada_por: string | null;
  anulada_en: string | null;
  motivo: string;
  transaccion_ya_anulada: boolean;
  fila_compensatoria: { id: number; codigo_autorizacion: string; codigo_ejecucion: string; monto: number } | null;
  /** L-T-C2c: lo que la venta había sacado del inventario volvió a la oficina. */
  inventario_devuelto?: boolean;
}

/** Arma los parámetros omitiendo lo vacío: el servidor trata «sin filtro» como ausencia. */
function parametros(valores: object): HttpParams {
  let params = new HttpParams();
  for (const [clave, valor] of Object.entries(valores)) {
    if (valor === null || valor === undefined) continue;
    const texto = String(valor).trim();
    if (texto === '') continue;
    params = params.set(clave, texto);
  }
  return params;
}

@Injectable({ providedIn: 'root' })
export class FeriaApi {

  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2/feria`;

  // ── Combos ────────────────────────────────────────────────────────────────────────────────────

  /** Los combos en el orden de los botones. Con `soloActivos`, los que se pueden vender hoy. */
  combos(soloActivos = false): Observable<ComboFeria[]> {
    return this.http.get<ComboFeria[]>(`${this.base}/combos`, { params: parametros({ activos: soloActivos ? 'true' : null }) });
  }

  crearCombo(datos: DatosCombo): Observable<ComboFeria> {
    return this.http.post<ComboFeria>(`${this.base}/combos`, datos);
  }

  /** Cambia solo las claves que se manden. */
  editarCombo(id: number, cambios: Partial<DatosCombo>): Observable<ComboFeria> {
    return this.http.put<ComboFeria>(`${this.base}/combos/${id}`, cambios);
  }

  estadoCombo(id: number, activo: boolean): Observable<ComboFeria> {
    return this.http.post<ComboFeria>(`${this.base}/combos/${id}/estado`, { activo });
  }

  /** Qué productos del inventario lleva el combo (L-T-C2c). 404/409 en servidores sin ese lote. */
  composicion(comboId: number): Observable<ComposicionCombo> {
    return this.http.get<ComposicionCombo>(`${this.base}/combos/${comboId}/composicion`);
  }

  /** Reemplaza la composición entera; una lista vacía = el combo no toca inventario. */
  guardarComposicion(comboId: number, items: ItemComposicion[]): Observable<ComposicionCombo> {
    return this.http.put<ComposicionCombo>(`${this.base}/combos/${comboId}/composicion`, { items });
  }

  /** Deja los combos en ese orden (el primero queda en la posición 1). Devuelve la lista completa. */
  ordenarCombos(ids: number[]): Observable<ComboFeria[]> {
    return this.http.post<ComboFeria[]>(`${this.base}/combos/orden`, { ids });
  }

  // ── Imagen de cada combo ──────────────────────────────────────────────────────────────────────

  /**
   * Los combos que tienen imagen, con su versión (sin el contenido). En servidores sin ese lote responde 404/405
   * (no existe la ruta) o 409 `MIGRACION_PENDIENTE`: quien llama lo trata como «sin imágenes».
   */
  imagenes(): Observable<ImagenCombo[]> {
    return this.http.get<ImagenCombo[]>(`${this.base}/combos/imagenes`);
  }

  /**
   * La imagen como blob. Va con el token (lo pone el interceptor), por eso no sirve un `<img src>` directo a la API.
   * `v` = la versión: con ella el navegador guarda la imagen mientras no cambie. 404 `IMAGEN_NO_EXISTE`.
   */
  imagenCombo(id: number, version: number): Observable<Blob> {
    return this.http.get(`${this.base}/combos/${id}/imagen`, { params: parametros({ v: version }), responseType: 'blob' });
  }

  /**
   * Sube (o reemplaza) la imagen del combo: multipart con el campo `imagen`. Solo JPG, PNG o WEBP de hasta 2 MB
   * (la pantalla ya la reduce antes). 400 `IMAGEN_REQUERIDA` · `IMAGEN_NO_VALIDA` · `IMAGEN_MUY_GRANDE`;
   * 404 `COMBO_NO_EXISTE`; 409 `MIGRACION_PENDIENTE`; 403 sin permiso de comercializadora.
   */
  subirImagen(id: number, archivo: Blob, nombre: string): Observable<ImagenCombo> {
    const cuerpo = new FormData();
    cuerpo.append('imagen', archivo, nombre);
    return this.http.post<ImagenCombo>(`${this.base}/combos/${id}/imagen`, cuerpo);
  }

  /** Deja el combo sin imagen (si no tenía, no pasa nada). */
  quitarImagen(id: number): Observable<ImagenQuitada> {
    return this.http.post<ImagenQuitada>(`${this.base}/combos/${id}/imagen/quitar`, {});
  }

  // ── Venta rápida ──────────────────────────────────────────────────────────────────────────────

  condiciones(): Observable<CondicionesFeria> {
    return this.http.get<CondicionesFeria>(`${this.base}/condiciones`);
  }

  /** 201 si la venta es nueva; 200 con `reintento: true` si esa clave ya había vendido. */
  vender(solicitud: SolicitudVenta): Observable<VentaRealizada> {
    return this.http.post<VentaRealizada>(`${this.base}/ventas`, solicitud);
  }

  ventas(filtros: FiltrosVentas = {}): Observable<PaginaVentas> {
    return this.http.get<PaginaVentas>(`${this.base}/ventas`, { params: parametros(filtros) });
  }

  /** Totales del día por combo; con `ultimas`, también las ventas más recientes en la misma llamada. */
  resumen(opciones: { fecha?: string | null; feria?: string | null; ultimas?: number | null } = {}): Observable<ResumenFeria> {
    return this.http.get<ResumenFeria>(`${this.base}/resumen`, { params: parametros(opciones) });
  }

  anular(ventaId: number, motivo: string): Observable<VentaAnulada> {
    return this.http.post<VentaAnulada>(`${this.base}/ventas/${ventaId}/anular`, { motivo });
  }
}
