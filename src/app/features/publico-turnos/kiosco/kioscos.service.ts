import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { TurnosApiBase } from '../../../core/turnos-api-base/turnos-api-base.service';

/**
 * Cliente del kiosco de turnos: vista pública y administración.
 *
 * <p>Va aparte de `TurnosService` porque el kiosco también corre servido por el Nodo de Oficina.
 * El contrato de estas formas está en PLAN-TURNOS-NODO-OFICINA.md §7. Snake_case, como todo
 * ms-turnos.
 */

export type PedirDocumento = 'NO' | 'OPCIONAL' | 'OBLIGATORIO';
export type TemaKiosco = 'CLARO' | 'OSCURO' | 'CORPORATIVO';
export type TipoImpresora = 'NINGUNA' | 'NAVEGADOR' | 'ELECTRON' | 'RED';
export type EstadoKiosco = 'EN_LINEA' | 'INESTABLE' | 'CAIDA' | 'ERROR';

export interface KioscoServicio {
  id: string; area_id: string | null; nombre: string; descripcion: string | null;
  prefijo: string; color: string | null; icono: string | null;
  requiere_documento: boolean; en_espera: number; espera_estimada_min: number;
}

export interface KioscoArea {
  id: string; nombre: string; referencia: string | null; color: string | null; icono: string | null;
}

/** GET /kiosco/{codigo}. Áreas y servicios ya vienen filtrados y en el orden configurado. */
export interface KioscoConfig {
  id: string; oficina_nombre: string; nombre: string;
  tema: TemaKiosco; logo_url: string | null; mensaje_bienvenida: string | null;
  pedir_documento: PedirDocumento; preferencial: boolean;
  impresora_tipo: TipoImpresora; inactividad_s: number;
  areas: KioscoArea[]; servicios: KioscoServicio[]; en_espera: number;
}

export interface KioscoTurnoIn {
  servicio_id: string; documento: string | null; prioridad: 'NORMAL' | 'PREFERENCIAL';
}

/** Lo que se muestra e imprime. A propósito no lleva documento: §7, datos personales. */
export interface KioscoTiquete {
  turno_id: string; codigo: string; servicio_nombre: string;
  area_nombre: string | null; area_referencia: string | null;
  delante: number; espera_estimada_min: number; prioridad: 'NORMAL' | 'PREFERENCIAL';
  oficina_nombre: string; emitido_en: string;
}

export interface KioscoLatidoIn {
  version: string | null; resolucion: string; tipo: 'NAVEGADOR' | 'ELECTRON' | 'APK';
  impresora_ok: boolean | null; ultimo_error: string | null;
}

/** Administración: tn_kiosco más su estado por latido. */
export interface Kiosco {
  id: string; oficina_id: string; oficina_nombre: string | null;
  nombre: string; codigo_publico: string; activo: boolean;
  areas: string[]; servicios: string[];
  tema: TemaKiosco; logo_url: string | null; mensaje_bienvenida: string | null;
  pedir_documento: PedirDocumento; preferencial: boolean;
  impresora_tipo: TipoImpresora; impresora_destino: string | null;
  inactividad_s: number; pin_configurado: boolean;
  url: string; qr_data_uri: string | null;
  estado: EstadoKiosco; ultimo_latido: string | null; tipo_dispositivo: string | null;
  version: string | null; resolucion: string | null; impresora_ok: boolean | null; ultimo_error: string | null;
  creado_en: string;
}

export interface KioscoIn {
  nombre: string; activo: boolean; areas: string[]; servicios: string[];
  tema: TemaKiosco; logo_url: string | null; mensaje_bienvenida: string | null;
  pedir_documento: PedirDocumento; preferencial: boolean;
  impresora_tipo: TipoImpresora; impresora_destino: string | null;
  inactividad_s: number;
  /** null = no cambiar el PIN actual. El servidor solo guarda su hash. */
  pin_salida: string | null;
}

@Injectable({ providedIn: 'root' })
export class KioscosService {
  private http = inject(HttpClient);
  private apiBase = inject(TurnosApiBase);
  // Getters a propósito: la base conmuta sola entre nube y nodo, no se puede guardar.
  private get base(): string { return this.apiBase.base; }
  private get basePublica(): string { return `${this.apiBase.basePublica}/kiosco`; }

  // ── Pública, sin sesión ──
  config(codigo: string): Observable<KioscoConfig> {
    return this.http.get<KioscoConfig>(`${this.basePublica}/${encodeURIComponent(codigo)}`);
  }
  /** La misma clave en cada reintento del mismo tiquete: el servidor devuelve el turno ya creado. */
  tomarTurno(codigo: string, in_: KioscoTurnoIn, clave: string): Observable<KioscoTiquete> {
    const headers = new HttpHeaders({ 'Idempotency-Key': clave });
    return this.http.post<KioscoTiquete>(`${this.basePublica}/${encodeURIComponent(codigo)}/turno`, in_, { headers });
  }
  latido(codigo: string, in_: KioscoLatidoIn): Observable<unknown> {
    return this.http.post(`${this.basePublica}/${encodeURIComponent(codigo)}/latido`, in_);
  }
  /** Lo valida el servidor: el PIN nunca viaja a la pantalla, ni en hash. */
  validarPin(codigo: string, pin: string): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(`${this.basePublica}/${encodeURIComponent(codigo)}/salida`, { pin });
  }
  /** ESC/POS de red. Solo el nodo lo atiende; en la nube responde 404 y se pasa al siguiente modo. */
  imprimirEnRed(codigo: string, turnoId: string): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(`${this.basePublica}/${encodeURIComponent(codigo)}/imprimir`, { turno_id: turnoId });
  }

  // ── Administración ──
  listar(oficinaId: string): Observable<Kiosco[]> { return this.http.get<Kiosco[]>(`${this.base}/oficinas/${oficinaId}/kioscos`); }
  crear(oficinaId: string, in_: KioscoIn): Observable<Kiosco> { return this.http.post<Kiosco>(`${this.base}/oficinas/${oficinaId}/kioscos`, in_); }
  actualizar(id: string, in_: KioscoIn): Observable<Kiosco> { return this.http.put<Kiosco>(`${this.base}/kioscos/${id}`, in_); }
  rotarCodigo(id: string): Observable<Kiosco> { return this.http.post<Kiosco>(`${this.base}/kioscos/${id}/rotar-codigo`, {}); }
  desactivar(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/kioscos/${id}`); }
}
