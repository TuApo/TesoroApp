import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '@/environments/environment';
import { parametros } from '../../compartido/utiles/parametros';

/**
 * Cliente de «Condiciones de topes» (`/gestion_tesoreria/v2/condiciones/**`, ms-payroll; pacto en
 * `/var/tmp/tesoreria-20261111/PACTO-INICIO-CONDICIONES.md` §2 y «Acordado»).
 *
 * Todo sale del servidor: los tramos, los bonos, los campos con sus límites, quién puede editar
 * (`puede_editar`), las validaciones, el simulador y a quién afecta un cambio. Aquí no se calcula
 * ningún cupo ni se decide ningún permiso.
 *
 * Esta API no entra en la cola offline: sin red, la llamada falla a la vista.
 */

export type TipoCampo = 'ENTERO' | 'DINERO' | 'SI_NO' | 'MESES' | 'TEXTO' | 'LISTA_SI_NO';

export interface OpcionLista {
  clave: string;
  etiqueta: string;
  cuenta: boolean;
}

export type ValorCampo = number | boolean | string | number[] | OpcionLista[] | null;

export interface CampoCondicion {
  /** Código FIJO del servidor (`MERCADO_CUOTAS_MAXIMAS`…). El front no inventa códigos. */
  codigo: string;
  etiqueta: string;
  tipo: TipoCampo | string;
  valor: ValorCampo;
  min?: number | null;
  max?: number | null;
  multiplo?: number | null;
  ayuda?: string | null;
  /** `false`: se muestra, no se edita. Ausente = editable (si la persona puede editar). */
  editable?: boolean | null;
}

export interface TramoTope {
  desde_dias: number;
  /** `null` = «en adelante» (el último tramo). */
  hasta_dias: number | null;
  tope: number;
}

export interface BonoTope {
  id: number | null;
  nombre: string;
  /** `ROL`: bono por el rol de quien atiende. `TODOS` (+ `min_dias`): bono por antigüedad. */
  tipo_sujeto: string;
  sujeto: string | null;
  valor: number;
  min_dias: number | null;
  max_dias: number | null;
  activo: boolean;
  /** Nombre del bono que este anula (hoy los de rol anulan el de antigüedad). */
  excluye: string | null;
}

export interface EscaleraTopes {
  regla: string;
  tramos: TramoTope[];
  bonos: BonoTope[];
}

export interface PestanaCondiciones {
  /** `MERCADO` | `PRESTAMO` | `DEUDA`. */
  clave: string;
  titulo: string;
  escalera: EscaleraTopes | null;
  campos: CampoCondicion[];
}

export interface DiferenciaEscritorio {
  pestana: string;
  etiqueta: string;
  web: unknown;
  escritorio: unknown;
}

export interface AvisoEscritorio {
  version: number | string;
  publicada_en?: string | null;
  motivo?: string | null;
  detectada_en?: string | null;
  diferencias: DiferenciaEscritorio[];
  propuesta?: Propuesta | null;
  /** Lo que el servidor no pudo traducir o encontró raro en esa versión (se muestra tal cual). */
  notas?: string[] | null;
  estado?: string | null;
}

export interface LimitesCondiciones {
  multiplo: number;
  monto_maximo_absoluto: number;
  cuotas_minimas: number;
  cuotas_maximas_permitidas: number;
  dias_maximos: number;
}

export interface IndicadoresCondiciones {
  cambios_30_dias?: number | null;
  ultimo_cambio?: { en: string; por: string; motivo: string | null } | null;
  activos_evaluados?: number | null;
  activos_sin_cupo_mercado?: number | null;
  corte_fecha?: string | null;
  avisos_escritorio?: number | null;
}

export interface Condiciones {
  puede_editar: boolean;
  motivo_solo_lectura?: string | null;
  /** Huella de todo lo editable (16 hex). Viaja al guardar. */
  version: string;
  actualizado_en?: string | null;
  actualizado_por?: string | null;
  escritorio?: { candado: boolean; version_pendiente: number | null; aviso: AvisoEscritorio | null } | null;
  limites: LimitesCondiciones;
  pestanas: PestanaCondiciones[];
  roles_atencion: Array<{ clave: string; etiqueta: string }>;
  indicadores?: IndicadoresCondiciones | null;
}

/** Lo que cambia: solo `codigo`+`valor` de cada campo tocado y la escalera completa si se tocó. */
export interface Propuesta {
  pestanas: Array<{
    clave: string;
    escalera?: { tramos: TramoTope[]; bonos: BonoTope[] };
    campos?: Array<{ codigo: string; valor: ValorCampo }>;
  }>;
}

export interface CasoPrueba {
  /** `MERCADO` | `PRESTAMO`. */
  tipo_operacion: string;
  fecha_ingreso: string | null;
  ya_debe: number;
  pide: number;
  /** `''` = rol sin bono. */
  rol: string;
  cuotas?: number | null;
  fecha?: string | null;
}

export interface ReglaEvaluada {
  codigo: string;
  nombre?: string | null;
  estado?: string | null;
  mensaje: string;
  bloquea: boolean;
}

export interface Veredicto {
  puede: boolean;
  tope: number;
  bono: number;
  usado: number;
  disponible: number;
  le_quedan: number;
  motivo: string | null;
  reglas?: ReglaEvaluada[] | null;
}

export interface ResultadoPrueba {
  dias_trabajados: number | null;
  ingreso_texto?: string | null;
  hoy: Veredicto;
  con_cambio: Veredicto;
  frase: string;
}

export interface Validacion {
  pestana: string;
  /** `ERROR` bloquea el guardado; `AVISO` no. */
  nivel: string;
  codigo: string;
  mensaje: string;
  campo?: string | null;
}

export interface CambioCondicion {
  pestana: string;
  campo: string;
  etiqueta: string;
  antes: unknown;
  despues: unknown;
}

export interface ResumenAfectados {
  activos: number;
  suben: number;
  bajan: number;
  quedan_en_cero: number;
  cupo_total_antes: number;
  cupo_total_despues: number;
  ejemplos?: Array<{ numero_documento: string; nombre: string | null; antes: number; despues: number }> | null;
}

export interface Afectados extends ResumenAfectados {
  por_concepto?: Record<string, ResumenAfectados> | null;
}

export interface CasoEjemplo {
  nombre: string;
  caso: CasoPrueba;
  hoy: Pick<Veredicto, 'puede' | 'le_quedan'> & Partial<Veredicto>;
  con_cambio: Pick<Veredicto, 'puede' | 'le_quedan'> & Partial<Veredicto>;
}

export interface Revision {
  validaciones: Validacion[];
  cambios: CambioCondicion[];
  afectados: Afectados | null;
  casos: CasoEjemplo[];
}

export interface RespuestaGuardado {
  ok: boolean;
  version: string;
  historial_id: string | number | null;
  cambios?: CambioCondicion[] | null;
  /** El GET ya actualizado (para no recargar). */
  condiciones?: Condiciones | null;
}

export interface CambioHistorial {
  /** `C-<n>` guardado en la web; `R-<n>` cambio de una regla anterior a esta pantalla. */
  id: string;
  guardado_en: string;
  guardado_por: string | null;
  motivo: string | null;
  /** `WEB` | `PANTALLA_ANTERIOR` | `ESCRITORIO` | `MIGRACION`. */
  origen: string;
  cambios: Array<{ pestana: string; etiqueta: string; antes: unknown; despues: unknown }>;
}

export interface PaginaHistorial {
  items: CambioHistorial[];
  total: number;
  pagina: number;
  por_pagina: number;
}

@Injectable({ providedIn: 'root' })
export class CondicionesApi {

  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/gestion_tesoreria/v2/condiciones`;

  obtener(): Observable<Condiciones> {
    return this.http.get<Condiciones>(this.base);
  }

  /** Simulador de un trabajador: HOY y CON TU CAMBIO. Barato: se llama mientras se teclea. */
  probar(propuesta: Propuesta | null, caso: CasoPrueba): Observable<ResultadoPrueba> {
    return this.http.post<ResultadoPrueba>(`${this.base}/probar`, { propuesta, caso });
  }

  /** Validaciones, lo que cambia, a quiénes afecta hoy y casos de ejemplo (≈1 s). */
  revisar(version: string, propuesta: Propuesta | null): Observable<Revision> {
    return this.http.post<Revision>(`${this.base}/revisar`, { version, propuesta });
  }

  /** Solo quien `puede_editar`; el servidor lo vuelve a comprobar. */
  guardar(cuerpo: {
    version: string; motivo: string; propuesta: Propuesta; clave_idempotencia: string;
    /** Si lo que se guarda es la versión del escritorio cargada en el editor: el servidor la marca como adoptada. */
    version_escritorio?: number | null;
  }): Observable<RespuestaGuardado> {
    return this.http.put<RespuestaGuardado>(this.base, cuerpo);
  }

  historial(pagina = 0, porPagina = 20, filtros: { desde?: string | null; hasta?: string | null; pestana?: string | null } = {}): Observable<PaginaHistorial> {
    return this.http.get<PaginaHistorial>(`${this.base}/historial`, {
      params: parametros({ ...filtros, pagina, por_pagina: porPagina }),
    });
  }

  detalleHistorial(id: string): Observable<CambioHistorial & { antes?: unknown; despues?: unknown }> {
    return this.http.get<CambioHistorial & { antes?: unknown; despues?: unknown }>(`${this.base}/historial/${encodeURIComponent(id)}`);
  }

  /** El aviso de una versión del escritorio queda como visto, sin aplicarla (solo editores). */
  descartarEscritorio(version: number | string, motivo: string): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(`${this.base}/escritorio/${encodeURIComponent(String(version))}/descartar`, { motivo });
  }
}
