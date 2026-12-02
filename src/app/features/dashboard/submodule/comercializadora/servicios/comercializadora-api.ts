import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '@/environments/environment';

/**
 * Cliente de la API de comercializadora (`/gestion_tesoreria/v2/comercializadora/**`, ms-payroll;
 * CONTRATO-TESORERIA.md §3.12).
 *
 * Todo va y viene en snake_case, tal como lo arma el servidor. Quién envía, anula o recibe sale
 * de la sesión (JWT): desde aquí nunca se manda un nombre. El inventario no se calcula en el
 * navegador: el servidor lo saca de los movimientos (recibido − vendido).
 *
 * Esta API no entra en la cola offline: sin red las llamadas fallan a la vista (estado 0).
 */

export type EstadoEnvio = 'ENVIADO' | 'RECIBIDO' | 'RECIBIDO_CON_NOVEDAD' | 'ANULADO';
export type EstadoCorreo = 'PENDIENTE' | 'ENVIADO' | 'FALLIDO' | 'SIN_DESTINATARIO' | 'DESHABILITADO';

/** Sobre de toda lista paginada de la API v2 (`pagina` base 0). */
export interface Pagina<T> {
  items: T[];
  total: number;
  pagina: number;
  por_pagina: number;
}

// ── Oficinas ────────────────────────────────────────────────────────────────────────────────────

export interface Oficina {
  id: number;
  nombre: string;
  /** La sede tal como va escrita en el inventario (SOACHA, ZIPAQUIRÁ…). No se edita. */
  destino: string;
  encargado_nombre: string | null;
  encargado_correo: string | null;
  activa: boolean;
  tiene_correo: boolean;
  actualizado_por?: string | null;
  actualizado_en?: string | null;
}

export interface DatosOficina {
  nombre?: string;
  /** Solo al crear, y solo si la sede de inventario no es el nombre en mayúsculas. */
  destino?: string | null;
  encargado_nombre?: string | null;
  encargado_correo?: string | null;
  activa?: boolean;
}

// ── Productos ───────────────────────────────────────────────────────────────────────────────────

export interface ProductoCatalogo {
  sku: string;
  nombre: string;
  unidad: string | null;
  /** Valor con que se movió la última vez: solo una sugerencia, el valor lo decide cada envío. */
  ultimo_valor_unitario: number | null;
}

// ── Envíos ──────────────────────────────────────────────────────────────────────────────────────

export interface CorreoDeEnvio {
  enviado: boolean;
  estado: EstadoCorreo | string | null;
  destinatario: string | null;
  error: string | null;
  enviado_en: string | null;
  intentos: number;
}

export interface ItemEnvio {
  id: number;
  linea: number;
  sku: string;
  nombre: string;
  cantidad: number;
  valor_unitario: number;
  subtotal: number;
  /** Los cinco siguientes son `null` hasta que la oficina recibe. */
  cantidad_recibida: number | null;
  averias: number | null;
  faltantes: number | null;
  en_buen_estado: number | null;
  observacion_recepcion: string | null;
  lote_id: number | null;
}

export interface OficinaDeEnvio {
  id: number;
  nombre: string;
  destino: string;
  encargado_nombre: string | null;
  encargado_correo: string | null;
  activa?: boolean;
}

export interface Empresa {
  razon_social: string;
  nit: string;
}

/** Datos del comprobante de egreso de inventario (el PDF se dibuja aquí, en el navegador). */
export interface Comprobante {
  numero: string;
  titulo: string;
  estado: EstadoEnvio | string;
  /** Día de Bogotá `YYYY-MM-DD`. */
  fecha: string | null;
  enviado_en: string | null;
  enviado_por: string | null;
  /** Nombre de quien registró el envío; null si no se encontró. Aditivo (L-T-C1b). */
  enviado_por_nombre?: string | null;
  empresa: Empresa;
  origen: string;
  destino: OficinaDeEnvio;
  items: { linea: number; sku: string; nombre: string; cantidad: number; valor_unitario: number; subtotal: number }[];
  total_unidades: number;
  total: number;
  observacion: string | null;
}

export interface ItemActa {
  item_id: number;
  linea: number;
  sku: string;
  nombre: string;
  cantidad_enviada: number;
  cantidad_recibida: number;
  averias: number;
  faltantes: number;
  en_buen_estado: number;
  valor_unitario: number;
  observacion: string | null;
  lote_id: number | null;
}

/** Datos del acta de recibido (el PDF se dibuja aquí, en el navegador). */
export interface Acta {
  numero: string;
  titulo: string;
  estado: EstadoEnvio | string;
  con_novedad: boolean;
  fecha: string | null;
  recibido_en: string | null;
  recibido_por: string | null;
  /** Nombre de quien recibió; null si no se encontró. Aditivo (L-T-C1b). */
  recibido_por_nombre?: string | null;
  empresa: Empresa;
  oficina: OficinaDeEnvio;
  envio: {
    id: number; numero: string; fecha: string | null; enviado_por: string | null; enviado_en: string | null; observacion: string | null;
    /** Aditivo (L-T-C1b): puede no venir. */
    enviado_por_nombre?: string | null;
  };
  items: ItemActa[];
  totales: { enviadas: number; recibidas: number; averias: number; faltantes: number; en_buen_estado: number; valor_recibido: number };
  observacion: string | null;
  /** Solo en `GET …/acta`: cómo quedó el correo del acta. */
  correo?: CorreoDeEnvio | null;
}

/** Una fila de la lista de envíos (y la base del detalle). */
export interface Envio {
  id: number;
  numero: string;
  estado: EstadoEnvio;
  oficina_id: number;
  oficina: string;
  destino: string;
  observacion: string | null;
  total: number;
  total_unidades: number;
  renglones: number;
  /** «Mercado ×50 · Kit aseo ×10». */
  productos: string;
  items: ItemEnvio[];
  enviado_por: string | null;
  /** Nombre de quien registró el envío; null si no se encontró. Aditivo (L-T-C1b). */
  enviado_por_nombre?: string | null;
  enviado_en: string | null;
  fecha_envio: string | null;
  correo: CorreoDeEnvio;
  acta_numero: string | null;
  recibido_por: string | null;
  /** Nombre de quien recibió; null si no se encontró. Aditivo (L-T-C1b). */
  recibido_por_nombre?: string | null;
  recibido_en: string | null;
  fecha_recepcion: string | null;
  observacion_recepcion: string | null;
  con_novedad: boolean;
  acta_correo: CorreoDeEnvio | null;
  anulado_por: string | null;
  /** Nombre de quien anuló (cuenta de Administración); null si no se encontró. Aditivo (L-T-C1b). */
  anulado_por_nombre?: string | null;
  anulado_en: string | null;
  motivo_anulacion: string | null;
}

export interface EnvioDetalle extends Envio {
  oficina_detalle: OficinaDeEnvio;
  comprobante: Comprobante;
  acta: Acta | null;
}

/** Respuesta de registrar (o anular) un envío: el detalle completo más `ok` y `repetido`. */
export interface EnvioRegistrado extends EnvioDetalle {
  ok: boolean;
  /** `true` si el servidor reconoció el mismo formulario y devolvió el envío que ya existía. */
  repetido?: boolean;
}

export interface PaginaDeEnvios extends Pagina<Envio> {
  totales: { envios: number; unidades: number; valor: number };
  /** Cuántos envíos hay en cada estado con los demás filtros (para las pestañas). */
  por_estado: Partial<Record<EstadoEnvio, number>>;
}

export interface FiltroDeEnvios {
  /** Uno o varios estados. */
  estado?: EstadoEnvio[] | null;
  oficina_id?: number | null;
  /** Sedes de quien recibe (nombres tal como vienen en la sesión). */
  sede?: string[] | null;
  desde?: string | null;
  hasta?: string | null;
  q?: string | null;
  pagina?: number;
  por_pagina?: number;
}

export interface ItemNuevo {
  sku?: string | null;
  nombre: string;
  cantidad: number;
  valor_unitario: number;
}

export interface NuevoEnvio {
  oficina_id: number;
  observacion?: string | null;
  /** Una por formulario: si el mismo formulario llega dos veces no nace otro envío. */
  clave_idempotencia: string;
  items: ItemNuevo[];
}

export interface ItemRecibido {
  item_id: number;
  cantidad_recibida: number;
  averias: number;
  faltantes: number;
  observacion?: string | null;
}

export interface NuevaRecepcion {
  observacion?: string | null;
  clave_idempotencia: string;
  items: ItemRecibido[];
}

export interface RecepcionRegistrada {
  ok: boolean;
  repetido?: boolean;
  id: number;
  numero: string;
  estado: EstadoEnvio;
  acta: Acta;
  lotes: { item_id: number; lote_id: number; sku: string; cantidad: number }[];
  correo: CorreoDeEnvio;
}

export interface CorreoReenviado {
  ok: boolean;
  id: number;
  numero: string;
  tipo: 'ENVIO' | 'ACTA';
  correo: CorreoDeEnvio;
}

// ── Inventario ──────────────────────────────────────────────────────────────────────────────────

export interface FilaInventario {
  oficina: string;
  oficina_id: number | null;
  destino: string;
  /** La sede tiene mercancía pero no está registrada como oficina. */
  sin_oficina: boolean;
  sku: string;
  producto: string;
  recibido: number;
  vendido: number;
  disponible: number;
  valor_unitario: number;
  valor_disponible: number;
  lotes: number;
  /** Unidades de ese producto (a ese valor) que van en camino a la oficina. */
  en_transito: number;
  por_reponer: boolean;
  ultima_recepcion: string | null;
}

export interface TarjetaOficina {
  oficina_id: number | null;
  oficina: string;
  destino: string;
  sin_oficina: boolean;
  activa: boolean;
  encargado_nombre: string | null;
  productos: number;
  recibido: number;
  vendido: number;
  disponible: number;
  valor_disponible: number;
  agotados: number;
  por_reponer: number;
  en_transito_unidades: number;
  en_transito_valor: number;
  ultima_recepcion: string | null;
}

export interface ResumenInventario {
  generado_en: string;
  /** Con estas unidades o menos, un producto sale en «por reponer». Lo fija el servidor. */
  stock_minimo: number;
  oficinas: TarjetaOficina[];
  totales: {
    productos: number; recibido: number; vendido: number; disponible: number; agotados: number; por_reponer: number;
    en_transito_unidades: number; valor_disponible: number; en_transito_valor: number;
  };
  por_reponer: FilaInventario[];
}

@Injectable({ providedIn: 'root' })
export class ComercializadoraApi {

  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2/comercializadora`;

  // ── Oficinas ──
  oficinas(soloActivas = false): Observable<Oficina[]> {
    const params = soloActivas ? new HttpParams().set('activas', 'true') : new HttpParams();
    return this.http.get<Oficina[]>(`${this.base}/oficinas`, { params });
  }

  crearOficina(datos: DatosOficina): Observable<Oficina & { ok: boolean }> {
    return this.http.post<Oficina & { ok: boolean }>(`${this.base}/oficinas`, datos);
  }

  actualizarOficina(id: number, datos: DatosOficina): Observable<Oficina & { ok: boolean }> {
    return this.http.put<Oficina & { ok: boolean }>(`${this.base}/oficinas/${id}`, datos);
  }

  // ── Productos ──
  productos(q: string, limite = 20): Observable<ProductoCatalogo[]> {
    let params = new HttpParams().set('limite', String(limite));
    if (q.trim()) params = params.set('q', q.trim());
    return this.http.get<ProductoCatalogo[]>(`${this.base}/productos`, { params });
  }

  // ── Envíos ──
  registrarEnvio(envio: NuevoEnvio): Observable<EnvioRegistrado> {
    return this.http.post<EnvioRegistrado>(`${this.base}/envios`, envio);
  }

  envios(filtro: FiltroDeEnvios = {}): Observable<PaginaDeEnvios> {
    let params = new HttpParams()
      .set('pagina', String(filtro.pagina ?? 0))
      .set('por_pagina', String(filtro.por_pagina ?? 50));
    if (filtro.estado?.length) params = params.set('estado', filtro.estado.join(','));
    if (filtro.oficina_id != null) params = params.set('oficina_id', String(filtro.oficina_id));
    for (const sede of filtro.sede ?? []) {
      if (sede && sede.trim()) params = params.append('sede', sede.trim());
    }
    if (filtro.desde) params = params.set('desde', filtro.desde);
    if (filtro.hasta) params = params.set('hasta', filtro.hasta);
    if (filtro.q && filtro.q.trim()) params = params.set('q', filtro.q.trim());
    return this.http.get<PaginaDeEnvios>(`${this.base}/envios`, { params });
  }

  envio(id: number): Observable<EnvioDetalle> {
    return this.http.get<EnvioDetalle>(`${this.base}/envios/${id}`);
  }

  anularEnvio(id: number, motivo: string): Observable<EnvioRegistrado> {
    return this.http.post<EnvioRegistrado>(`${this.base}/envios/${id}/anular`, { motivo });
  }

  /** Reenvía el aviso al encargado (envío sin recibir) o el acta (ya recibido). Solo comercializadora. */
  reenviarCorreo(id: number, tipo?: 'ENVIO' | 'ACTA'): Observable<CorreoReenviado> {
    return this.http.post<CorreoReenviado>(`${this.base}/envios/${id}/reenviar-correo`, tipo ? { tipo } : {});
  }

  // ── Recepción ──
  recibir(id: number, recepcion: NuevaRecepcion): Observable<RecepcionRegistrada> {
    return this.http.post<RecepcionRegistrada>(`${this.base}/envios/${id}/recepcion`, recepcion);
  }

  acta(id: number): Observable<Acta> {
    return this.http.get<Acta>(`${this.base}/envios/${id}/acta`);
  }

  /** La oficina que recibió vuelve a mandar su acta si el correo falló. */
  reenviarActa(id: number): Observable<CorreoReenviado> {
    return this.http.post<CorreoReenviado>(`${this.base}/envios/${id}/acta/reenviar-correo`, {});
  }

  // ── Inventario ──
  inventario(filtro: { oficina_id?: number | null; q?: string | null; solo_disponible?: boolean } = {}): Observable<FilaInventario[]> {
    let params = new HttpParams();
    if (filtro.oficina_id != null) params = params.set('oficina_id', String(filtro.oficina_id));
    if (filtro.q && filtro.q.trim()) params = params.set('q', filtro.q.trim());
    if (filtro.solo_disponible) params = params.set('solo_disponible', 'true');
    return this.http.get<FilaInventario[]>(`${this.base}/inventario`, { params });
  }

  resumenInventario(): Observable<ResumenInventario> {
    return this.http.get<ResumenInventario>(`${this.base}/inventario/resumen`);
  }

  /** Excel del inventario (hojas Inventario, Por reponer y Por oficina). */
  excelInventario(oficinaId?: number | null): Observable<Blob> {
    const params = oficinaId != null ? new HttpParams().set('oficina_id', String(oficinaId)) : new HttpParams();
    return this.http.get(`${this.base}/inventario/excel`, { params, responseType: 'blob' });
  }
}
