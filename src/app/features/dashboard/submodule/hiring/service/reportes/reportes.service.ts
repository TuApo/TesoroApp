import { Injectable } from '@angular/core';
import {
  HttpClient,
  HttpParams,
  HttpErrorResponse,
  HttpEvent,
} from '@angular/common/http';
import { Observable, throwError, from } from 'rxjs';
import { catchError, map, mergeMap } from 'rxjs/operators';
import { environment } from '@/environments/environment';
import { sinTildesDeep } from '../../shared/sin-tildes.helper';

@Injectable({
  providedIn: 'root',
})
export class ReportesService {
  private readonly apiUrl = environment.apiUrl;

  constructor(private readonly http: HttpClient) {}

  /**
   * GET /reportes/?nombre=&fecha_desde=&fecha_hasta=
   * - Si NO mandas fecha_desde/fecha_hasta -> backend usa SOLO el día actual.
   */
  getReportes(filters?: {
    nombre?: string;
    fechaDesde?: string | Date;
    fechaHasta?: string | Date;
  }): Observable<{ reportes: any[]; consolidado: any[] }> {
    let params = new HttpParams();

    if (filters?.nombre) {
      params = params.set('nombre', filters.nombre.trim());
    }

    if (filters?.fechaDesde) {
      const value =
        filters.fechaDesde instanceof Date
          ? this.formatDate(filters.fechaDesde)
          : String(filters.fechaDesde).trim();
      if (value) params = params.set('fecha_desde', value);
    }

    if (filters?.fechaHasta) {
      const value =
        filters.fechaHasta instanceof Date
          ? this.formatDate(filters.fechaHasta)
          : String(filters.fechaHasta).trim();
      if (value) params = params.set('fecha_hasta', value);
    }

    const url = `${this.apiUrl}/reportes/`;

    return this.http.get<any>(url, { params }).pipe(
      map((resp: any) => {
        if (resp?.status !== 'success') {
          throw { status: 400, error: resp };
        }

        return {
          reportes: resp.reportes ?? [],
          consolidado: resp.consolidado ?? [],
        };
      }),
      catchError((error) => this.handleError(error, 'getReportes')),
    );
  }

  /**
   * POST /reportes/finalizar-contratacion/
   *
   * Registra a un candidato ya contratado en el reporte del día de su oficina.
   * El backend reutiliza los documentos que el pipeline ya subió (cédula 29,
   * traslado 18, SST 91): NO se vuelven a cargar archivos.
   *
   * Es idempotente: re-finalizar al mismo candidato actualiza su fila.
   */
  finalizarContratacion(payload: {
    numero_documento: string;
    tipo_doc?: string | null;
    responsable: string;
    oficina?: string | null;
    nota?: string | null;
    arl?: { ok: boolean; fecha: string | null; detalle?: string | null } | null;
  }): Observable<any> {
    const url = `${this.apiUrl}/reportes/finalizar-contratacion/`;

    // Lo que queda guardado (responsable, nota, detalle ARL) va sin tildes ni ñ.
    return this.http.post<any>(url, sinTildesDeep(payload)).pipe(
      map((resp: any) => {
        if (resp?.status !== 'success') {
          throw { status: 400, error: resp };
        }
        return resp;
      }),
      catchError((error) => this.handleError(error, 'finalizarContratacion')),
    );
  }

  /**
   * POST /reportes/<id>/adjuntos/
   * SST GRUPAL del día + nota. Lo individual de cada persona ya queda enlazado
   * al finalizar cada contratación.
   */
  adjuntarAlReporte(
    reporteId: number,
    data: { sst_document?: File | null; nota?: string | null },
  ): Observable<any> {
    const url = `${this.apiUrl}/reportes/${reporteId}/adjuntos/`;

    const fd = new FormData();
    if (data.sst_document) fd.append('sst_document', data.sst_document, data.sst_document.name);
    if (data.nota != null) fd.append('nota', String(data.nota));

    return this.http.post<any>(url, fd).pipe(
      map((resp: any) => {
        if (resp?.status !== 'success') {
          throw { status: 400, error: resp };
        }
        return resp.reporte;
      }),
      catchError((error) => this.handleError(error, 'adjuntarAlReporte')),
    );
  }

  /**
   * POST /gestion_contratacion/reporte/candidatos-excel/
   *
   * Genera el Excel de cruce (plantilla base.xlsx, 195 columnas) desde BD.
   * Sustituye el archivo que antes cargaba a mano cada oficina.
   *
   * Va por POST y no por GET porque un día completo pasa de 300 cédulas y la
   * URL se corta; además `personas` permite que la columna "Persona que hace
   * Contratación" salga correcta por fila cuando el rango mezcla oficinas.
   */
  generarCruceExcel(
    cedulas: string[],
    opts?: { persona?: string; personas?: Record<string, string> },
  ): Observable<Blob> {
    const url = `${this.apiUrl}/gestion_contratacion/reporte/candidatos-excel/`;

    const body = {
      cedulas: (cedulas ?? []).map((c) => String(c ?? '').trim()).filter(Boolean),
      persona: opts?.persona ?? '',
      personas: opts?.personas ?? {},
    };

    return this.http.post(url, body, { responseType: 'blob' }).pipe(
      catchError((error) => this.handleError(error, 'generarCruceExcel')),
    );
  }

  /**
   * GET de un archivo PROTEGIDO de la API (`/api/v1/documents/{id}/download`…)
   * como Blob. Va por HttpClient para que el interceptor ponga el JWT: un
   * `fetch` o un `<iframe>` no lo llevan y el gateway responde 401.
   */
  descargarArchivo(url: string): Observable<Blob> {
    return this.http
      .get(url, { responseType: 'blob' })
      .pipe(catchError((error) => this.handleError(error, 'descargarArchivo')));
  }

  /**
   * GET /contratacion/listarErroresValidacion/
   * Sin filtros → devuelve solo los errores del día de hoy.
   */
  getErroresValidacion(filters?: {
    fechaDesde?: string | Date;
    fechaHasta?: string | Date;
    tipo?: string;
    responsable?: string;
  }): Observable<{
    /** Total REAL de errores del rango (aunque la lista venga recortada). */
    total: number;
    /** `true` si el backend recortó `errores` y no trae todos los del rango. */
    truncado: boolean;
    por_tipo: Record<string, number>;
    por_responsable: Record<string, number>;
    rango: { fecha_desde: string | null; fecha_hasta: string | null };
    errores: {
      id: number;
      tipoDeError: string;
      registro: number | null;
      mensaje: string;
      responsable: string;
      oficina: string;
      fecha_creacion: string | null;
    }[];
  }> {
    let params = new HttpParams();

    if (filters?.fechaDesde) {
      const value =
        filters.fechaDesde instanceof Date
          ? this.formatDate(filters.fechaDesde)
          : String(filters.fechaDesde).trim();
      if (value) params = params.set('fecha_desde', value);
    }
    if (filters?.fechaHasta) {
      const value =
        filters.fechaHasta instanceof Date
          ? this.formatDate(filters.fechaHasta)
          : String(filters.fechaHasta).trim();
      if (value) params = params.set('fecha_hasta', value);
    }
    if (filters?.tipo) params = params.set('tipo', filters.tipo.trim());
    if (filters?.responsable) params = params.set('responsable', filters.responsable.trim());

    const url = `${this.apiUrl}/contratacion/listarErroresValidacion/`;

    return this.http.get<any>(url, { params }).pipe(
      map((resp: any) => {
        if (resp?.status !== 'success') {
          throw { status: 400, error: resp };
        }
        const errores = Array.isArray(resp.errores) ? resp.errores : [];
        const total = Number(resp.total);
        return {
          // Nunca menos que lo que llegó: un backend viejo sin `total` sigue cuadrando.
          total: Number.isFinite(total) ? Math.max(total, errores.length) : errores.length,
          truncado: resp.truncado === true,
          por_tipo: resp.por_tipo ?? {},
          por_responsable: resp.por_responsable ?? {},
          rango: resp.rango ?? { fecha_desde: null, fecha_hasta: null },
          errores,
        };
      }),
      catchError((error) => this.handleError(error, 'getErroresValidacion')),
    );
  }

  /**
   * GET /reportes/<tipo>-zip/?fecha_desde=&fecha_hasta=&nombre=
   * tipo: 'cedulas' -> /reportes/cedulas-zip/
   *       'traslados' -> /reportes/traslados-zip/
   *       'sst' -> /reportes/sst-zip/
   * Filtros opcionales: si no se envían, devuelve documentos de TODOS los reportes.
   * Devuelve un ZIP (Blob) con los documentos (sin duplicados).
   */
  downloadDocumentosZip(
    tipo: 'cedulas' | 'traslados' | 'sst',
    filters?: {
      nombre?: string;
      fechaDesde?: string | Date;
      fechaHasta?: string | Date;
    },
  ): Observable<HttpEvent<Blob>> {
    let params = new HttpParams();

    if (filters?.nombre) {
      params = params.set('nombre', filters.nombre.trim());
    }

    if (filters?.fechaDesde) {
      const value =
        filters.fechaDesde instanceof Date
          ? this.formatDate(filters.fechaDesde)
          : String(filters.fechaDesde).trim();
      if (value) params = params.set('fecha_desde', value);
    }

    if (filters?.fechaHasta) {
      const value =
        filters.fechaHasta instanceof Date
          ? this.formatDate(filters.fechaHasta)
          : String(filters.fechaHasta).trim();
      if (value) params = params.set('fecha_hasta', value);
    }

    const path =
      tipo === 'traslados'
        ? 'traslados-zip'
        : tipo === 'sst'
          ? 'sst-zip'
          : 'cedulas-zip';
    const url = `${this.apiUrl}/reportes/${path}/`;

    return this.http
      .get(url, {
        params,
        responseType: 'blob',
        observe: 'events',
        reportProgress: true,
      })
      .pipe(catchError((error) => this.handleError(error, 'downloadDocumentosZip')));
  }

  /**
   * POST /reportes/
   * ✅ Django:
   * - Si hay archivos -> multipart/form-data (FormData)
   * - Si no hay archivos -> JSON
   *
   * Archivos esperados:
   *  - sst_document (1)
   *  - cruce_document (1)
   *  - cedulas (N)
   *  - traslados (N)
   */
  createReporte(
    payload: any,
    files?: {
      sst_document?: File | null;
      cruce_document?: File | null;
      cedulas?: File[] | null;
      traslados?: File[] | null;
    },
  ): Observable<any> {
    const url = `${this.apiUrl}/reportes/`;

    // Permite que los archivos vengan en payload o en el parámetro files
    const sst = (files?.sst_document ?? payload?.sst_document) as File | null | undefined;
    const cruce = (files?.cruce_document ?? payload?.cruce_document) as File | null | undefined;
    const cedulas = (files?.cedulas ?? payload?.cedulas) as File[] | null | undefined;
    const traslados = (files?.traslados ?? payload?.traslados) as File[] | null | undefined;

    const hasFiles =
      !!sst ||
      !!cruce ||
      (Array.isArray(cedulas) && cedulas.length > 0) ||
      (Array.isArray(traslados) && traslados.length > 0);

    if (!hasFiles) {
      // JSON puro (sin archivos) — Django lo soporta
      const body = {
        ...payload,
        fecha: this.toIsoOrNull(payload?.fecha),
      };

      return this.http.post<any>(url, body).pipe(
        map((resp: any) => {
          if (resp?.status !== 'success' || !resp.reporte) {
            throw { status: 400, error: resp };
          }
          return resp.reporte;
        }),
        catchError((error) => this.handleError(error, 'createReporte')),
      );
    }

    // multipart/form-data (lo normal en tu caso)
    const fd = new FormData();

    // Campos que Django lee por request.POST
    // (si tu UI manda más, no pasa nada, pero estos son los que Django usa)
    fd.append('nombre', String(payload?.nombre ?? '').trim());

    const fechaIso = this.toIsoOrNull(payload?.fecha);
    if (fechaIso) fd.append('fecha', fechaIso);

    if (payload?.sede != null) fd.append('sede', String(payload.sede));

    // Django acepta "" -> None (lo convierte a None)
    fd.append(
      'cantidadContratosTuAlianza',
      payload?.cantidadContratosTuAlianza == null ? '' : String(payload.cantidadContratosTuAlianza),
    );
    fd.append(
      'cantidadContratosApoyoLaboral',
      payload?.cantidadContratosApoyoLaboral == null ? '' : String(payload.cantidadContratosApoyoLaboral),
    );

    if (payload?.nota != null) fd.append('nota', String(payload.nota));

    // Archivos que Django lee por request.FILES
    if (sst) fd.append('sst_document', sst, sst.name);
    if (cruce) fd.append('cruce_document', cruce, cruce.name);

    for (const f of Array.isArray(cedulas) ? cedulas : []) {
      if (f) fd.append('cedulas', f, f.name);
    }

    for (const f of Array.isArray(traslados) ? traslados : []) {
      if (f) fd.append('traslados', f, f.name);
    }

    return this.http.post<any>(url, fd).pipe(
      map((resp: any) => {
        if (resp?.status !== 'success' || !resp.reporte) {
          throw { status: 400, error: resp };
        }
        return resp.reporte;
      }),
      catchError((error) => this.handleError(error, 'createReporte')),
    );
  }

  // ============ Helpers ============

  private formatDate(d: Date): string {
    const year = d.getFullYear();
    const month = `${d.getMonth() + 1}`.padStart(2, '0');
    const day = `${d.getDate()}`.padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  private toIsoOrNull(value: any): string | null {
    if (value == null || value === '') return null;
    if (value instanceof Date) return value.toISOString();
    const s = String(value).trim();
    return s ? s : null; // Django acepta ISO o YYYY-MM-DD
  }

  /**
   * Normaliza errores Django:
   * - JSON normal (error.error es objeto)
   * - ZIP/Blob error (error.error es Blob con JSON dentro)
   */
  private handleError(error: any, context: string): Observable<never> {
    const statusCode: number = error?.status ?? 0;

    // Caso especial: cuando responseType='blob', Django puede mandar JsonResponse (error) dentro de Blob
    if (error instanceof HttpErrorResponse && error.error instanceof Blob) {
      return from(error.error.text()).pipe(
        mergeMap((txt: string) => {
          let backend: any = {};
          try {
            backend = txt ? JSON.parse(txt) : {};
          } catch {
            backend = {};
          }

          const normalized = {
            statusCode,
            code: backend?.code || this.defaultCodeForStatus(statusCode),
            message:
              backend?.message ||
              this.defaultMessageForStatus(statusCode) ||
              'Ocurrió un error procesando la solicitud.',
            detail: backend?.detail,
            location: backend?.location || context,
            extra: backend?.extra,
            raw: error,
          };

          // eslint-disable-next-line no-console
          console.error('[ReportesService] Error en', context, normalized);

          return throwError(() => normalized);
        }),
      );
    }

    const backend = error?.error ?? {};

    const normalized = {
      statusCode,
      code: (backend as any).code || this.defaultCodeForStatus(statusCode),
      message:
        (backend as any).message ||
        this.defaultMessageForStatus(statusCode) ||
        'Ocurrió un error procesando la solicitud.',
      detail: (backend as any).detail,
      location: (backend as any).location || context,
      extra: (backend as any).extra,
      raw: error,
    };

    // eslint-disable-next-line no-console
    console.error('[ReportesService] Error en', context, normalized);

    return throwError(() => normalized);
  }

  private defaultCodeForStatus(statusCode: number): string {
    if (statusCode >= 400 && statusCode < 500) return 'client_error';
    if (statusCode >= 500) return 'server_error';
    return 'unknown_error';
  }

  private defaultMessageForStatus(statusCode: number): string {
    switch (statusCode) {
      case 0:
        return 'No se pudo recibir la respuesta del servidor (conexión interrumpida o respuesta bloqueada por el navegador).';
      case 400:
        return 'La solicitud es inválida. Verifica los datos enviados.';
      case 401:
        return 'No autorizado. Inicia sesión nuevamente.';
      case 403:
        return 'No tienes permisos para realizar esta acción.';
      case 404:
        return 'Recurso no encontrado.';
      case 500:
        return 'Error interno del servidor.';
      default:
        return '';
    }
  }
}
