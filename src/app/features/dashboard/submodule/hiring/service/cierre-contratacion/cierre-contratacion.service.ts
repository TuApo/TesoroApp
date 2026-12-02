import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '@/environments/environment';

/**
 * Cierre diario de contratación (pedido del 18-nov-2026), ms-hr `/gestion_contratacion/cierre`.
 *
 * Para cerrar el día de una oficina, cada persona contratada ese día debe tener en PDF el examen
 * médico, el documento de identidad y la ARL y, desde el 23-nov-2026, firmados todos los documentos
 * que su parametrización marca «Requiere firma del empleado». Se exige desde los contratos del
 * 19-nov-2026; solo un ADMIN puede forzar el cierre con justificación y evidencias.
 */

export interface DocCierre {
  ok: boolean;
  documento_id: number | null;
}

export interface PersonaCierre {
  fecha: string;
  oficina: string;
  proceso_id: number;
  cedula: string;
  tipo_doc: string | null;
  nombre: string;
  codigo_contrato: string;
  fecha_ingreso: string | null;
  examen: DocCierre;
  identidad: DocCierre;
  arl: DocCierre;
  /** Antecedentes de los robots (24-nov-2026): policivos, procuraduría, contraloría, OFAC, EPS, SISBÉN, AFP. */
  antecedentes?: AntecedentesCierre | null;
  /** Firmas del contrato; null = no se revisaron (días no exigibles, auditoría). */
  firmas?: FirmasCierre | null;
  faltantes: string[];
  completa: boolean;
}

export interface AntecedentesCierre {
  ok: boolean;
  requeridos: number;
  /** Nombres de los antecedentes sin PDF («OFAC», «AFP»…), en el orden de la pantalla. */
  faltan: string[];
  /** Nombre → id del documento de los que sí están. */
  documentos: Record<string, number>;
}

export interface FirmasCierre {
  ok: boolean;
  /** false = no se pudo leer qué debe firmar (cuenta como faltante). */
  verificado: boolean;
  requeridas: number;
  /** Nombres de los documentos que aún no firmó para este contrato. */
  faltan: string[];
}

export interface CierreRegistrado {
  id: number;
  fecha: string;
  oficina: string;
  total: number;
  completos: number;
  forzado: boolean;
  justificacion: string | null;
  evidencias: number[];
  reporte_id: number | null;
  cerrado_por: string | null;
  cerrado_at: string | null;
  actualizado_at: string | null;
}

export interface ConteoFaltantes {
  examen: number;
  identidad: number;
  arl: number;
  /** Personas con algún antecedente de los robots sin PDF. */
  antecedentes?: number;
  /** Personas con firmas pendientes o sin verificar (solo en la pantalla de cierre). */
  firmas?: number;
}

export interface RequisitosCierre {
  fecha: string;
  oficina: string;
  exigible: boolean;
  exigir_desde: string;
  total: number;
  completos: number;
  con_faltantes: number;
  faltan: ConteoFaltantes;
  personas: PersonaCierre[];
  cierre: CierreRegistrado | null;
  es_admin: boolean;
  /** ADMIN o GERENCIA: pueden cerrar con faltantes (24-nov-2026). Respuestas viejas no lo traen. */
  puede_forzar?: boolean;
}

export interface ConfigCierre {
  exigir_desde: string;
  hoy: string;
  es_admin: boolean;
  puede_forzar?: boolean;
  min_justificacion: number;
  max_evidencias: number;
  max_dias: number;
}

export type EstadoDiaCierre =
  | 'CERRADO'
  | 'CERRADO_CON_FALTANTES'
  | 'ABIERTO'
  | 'PENDIENTE'
  | 'HISTORICO'
  | 'SIN_CONTRATOS'
  | 'NO_APLICA';

export interface DiaCierre {
  fecha: string;
  oficina: string;
  estado: EstadoDiaCierre;
  exigible: boolean;
  contratados: number;
  completos: number;
  con_faltantes: number;
  faltan: ConteoFaltantes;
  cierre: CierreRegistrado | null;
  reportes_enviados: number;
  reportado_por: string[];
}

export interface AuditoriaDias {
  desde: string;
  hasta: string;
  exigir_desde: string;
  hoy: string;
  por_estado: Partial<Record<EstadoDiaCierre, number>>;
  dias: DiaCierre[];
}

export interface PersonaAuditoria extends PersonaCierre {
  estado_dia: EstadoDiaCierre;
  exigible: boolean;
  cierre: { id: number; forzado: boolean; cerrado_por: string; cerrado_at: string } | null;
  al_cierre: { examen: boolean; identidad: boolean; arl: boolean; faltantes: string | null } | null;
}

export interface AuditoriaPersonas {
  desde: string;
  hasta: string;
  exigir_desde: string;
  total: number;
  completas: number;
  incompletas: number;
  personas: PersonaAuditoria[];
}

export interface PeticionCierre {
  fecha: string;
  oficina: string;
  reporte_id?: number | null;
  forzar?: boolean;
  justificacion?: string | null;
  evidencias?: number[];
}

export interface EvidenciaSubida {
  nombre: string;
  documento_id?: number | null;
  error?: string;
}

/** Texto y tono de cada estado del día, para chips y filtros. */
export const ESTADOS_CIERRE: Record<EstadoDiaCierre, { texto: string; tono: 'ok' | 'warn' | 'danger' | 'info' | 'neutro' | 'violet' }> = {
  CERRADO: { texto: 'Cerrado', tono: 'ok' },
  CERRADO_CON_FALTANTES: { texto: 'Cerrado con faltantes', tono: 'violet' },
  ABIERTO: { texto: 'Abierto (hoy)', tono: 'info' },
  PENDIENTE: { texto: 'Pendiente', tono: 'danger' },
  HISTORICO: { texto: 'Antes del cierre obligatorio', tono: 'neutro' },
  SIN_CONTRATOS: { texto: 'Sin contratos', tono: 'neutro' },
  NO_APLICA: { texto: 'No aplica', tono: 'neutro' },
};

@Injectable({ providedIn: 'root' })
export class CierreContratacionService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_contratacion/cierre`;

  config(): Observable<ConfigCierre> {
    return this.http.get<ConfigCierre>(`${this.base}/config`);
  }

  requisitos(fecha: string, oficina: string): Observable<RequisitosCierre> {
    const params = new HttpParams().set('fecha', fecha).set('oficina', oficina);
    return this.http.get<RequisitosCierre>(`${this.base}/requisitos`, { params });
  }

  cerrar(peticion: PeticionCierre): Observable<RequisitosCierre> {
    return this.http.post<RequisitosCierre>(`${this.base}`, peticion);
  }

  subirEvidencias(archivos: File[], oficina: string, fecha: string): Observable<{ evidencias: EvidenciaSubida[] }> {
    const fd = new FormData();
    for (const f of archivos) fd.append('files', f, f.name);
    fd.append('oficina', oficina);
    fd.append('fecha', fecha);
    return this.http.post<{ evidencias: EvidenciaSubida[] }>(`${this.base}/evidencias`, fd);
  }

  auditoriaDias(desde: string, hasta: string, oficina?: string | null): Observable<AuditoriaDias> {
    let params = new HttpParams().set('desde', desde).set('hasta', hasta);
    if (oficina) params = params.set('oficina', oficina);
    return this.http.get<AuditoriaDias>(`${this.base}/auditoria/dias`, { params });
  }

  auditoriaPersonas(
    desde: string,
    hasta: string,
    opciones: { oficina?: string | null; soloFaltantes?: boolean; q?: string | null } = {},
  ): Observable<AuditoriaPersonas> {
    let params = new HttpParams().set('desde', desde).set('hasta', hasta);
    if (opciones.oficina) params = params.set('oficina', opciones.oficina);
    if (opciones.soloFaltantes) params = params.set('solo_faltantes', 'true');
    if (opciones.q) params = params.set('q', opciones.q);
    return this.http.get<AuditoriaPersonas>(`${this.base}/auditoria/personas`, { params });
  }
}

/** YYYY-MM-DD en hora local (el navegador corre en Bogotá). */
export function isoLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** dd/mm/aaaa de un YYYY-MM-DD sin pasar por Date (no corre el día por la zona horaria). */
export function fechaCorta(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [a, m, d] = iso.substring(0, 10).split('-');
  return a && m && d ? `${d}/${m}/${a}` : iso;
}

/** dd/mm/aaaa hh:mm (hora local) de un instante ISO del servidor. */
export function fechaHora(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
