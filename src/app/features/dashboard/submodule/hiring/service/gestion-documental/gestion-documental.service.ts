import { ContratacionOfflineService } from '@/app/core/sync/contratacion/contratacion-offline.service';
import { Injectable, Inject, PLATFORM_ID, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams } from '@angular/common/http';
import { Observable, of, throwError } from 'rxjs';
import { catchError, map, shareReplay, tap, timeout } from 'rxjs/operators';
import { isPlatformBrowser } from '@angular/common';
import { environment } from '@/environments/environment';
import { sinTildes } from '../../shared/sin-tildes.helper';
import { ExpedienteContrato, procesoValido } from './expediente-contrato.model';
import { docKey, identidadDoc } from '@/app/shared/utils/tipo-doc.util';

@Injectable({
  providedIn: 'root',
})
export class GestionDocumentalService {
  private apiUrl = environment.apiUrl;

  private readonly offline = inject(ContratacionOfflineService);

  constructor(
    private http: HttpClient,
    @Inject(PLATFORM_ID) private platformId: Object
  ) { }

  // ------------------ DOCUMENTOS (CRUD) ------------------

  /**
   * Crea/actualiza un Document en gestion_documental.
   *
   * Identidad = (tipo, número) (ADR-010): `owner_id` viaja LIMPIO (sin la x/X de los
   * extranjeros, que ya no se escribe nunca) y `tipo_documento` en su valor canónico
   * (CC | PPT | CE | PA | TI). Sin tipo conocido no se manda y ms-documents lo toma de la ficha.
   *
   * `proceso_id` = id del proceso de contratación (`entrevistas[i].proceso.id`,
   * que también es la llave del contrato en ms-hr). Con él el documento queda
   * atado a SU contrato (ms-documents V21): el examen o el contrato del 2º
   * vínculo ya no se confunden con los del 1º. Si no llega, todo sigue como antes.
   */
  guardarDocumento(
    title: any,
    owner_id: any,
    type: number,
    file: File,
    contract_number?: string,
    tipo_documento?: string,
    proceso_id?: number | string | null,
  ): Observable<any> {
    // (tipo canónico, número limpio): la x/X de antes no sale de aquí ni con red ni sin ella.
    const { numero: cedula, tipo } = identidadDoc(owner_id, tipo_documento);
    const formData = new FormData();
    // El título queda guardado en gestion_documental: sin tildes ni ñ.
    formData.append('title', typeof title === 'string' ? sinTildes(title) : title);
    formData.append('owner_id', cedula);
    formData.append('type', type.toString());
    formData.append('file', file);
    if (contract_number) formData.append('contract_number', contract_number);
    if (tipo) formData.append('tipo_documento', tipo);
    const proceso = procesoValido(proceso_id);
    if (proceso) formData.append('proceso_id', proceso);

    // Carga VALIDADA (ms-templates): si el tipo no está chuleado en el parametrizador para la
    // requisición de la persona responde 409 con el motivo en error/detail/message y no llega a
    // gestión documental. Si pasa, la guarda ms-documents igual que antes (misma respuesta).
    // Sin red no pasa por ms-templates: el comando de sync sube directo a ms-documents con el
    // mismo número limpio y el mismo tipo, y al servidor le toca revisarlo al recibirlo.
    return this.offline.documento({
      titulo: typeof title === 'string' ? sinTildes(title) : String(title), cedula, owner_id: cedula, type_id: type,
      archivo: file, fileName: file.name, mime: file.type || undefined, contract_number, proceso_id: proceso,
      tipo_documento: tipo,
    }, (context) => this.http.post(
      `${this.apiUrl}/plantillas/excel/documentos/cargar`,
      formData,
      { context },
    )).pipe(
      // El expediente de esa cédula cambió: la próxima lectura debe ir al servidor.
      tap(() => this.invalidarDocumentos(owner_id)),
    );
  }

  /**
   * Une las dos caras que dejó el formulario de vacantes en el documento
   * ampliado al 150% (tipo 29, CEDULA). Idempotente: si ya hay uno igual o más
   * nuevo lo devuelve sin tocarlo; sin las dos caras responde SIN_CARAS.
   */
  armarCedulaAmpliada(owner_id: string | number, tipoDoc?: string | null): Observable<{ estado: string; id: number | null }> {
    const { numero: clave, tipo } = identidadDoc(owner_id, tipoDoc);
    let params = new HttpParams();
    if (tipo) params = params.set('tipo_documento', tipo);
    return this.http
      .post<{ estado: string; id: number | null }>(
        `${this.apiUrl}/gestion_documental/cedula-ampliada/${encodeURIComponent(clave)}`, {}, { params })
      .pipe(tap((r) => { if (r?.estado === 'CREADA') this.invalidarDocumentos(clave); }));
  }

  /* ============ Expediente completo por cédula (UNA petición) ============ */

  /**
   * Todos los documentos de una cédula en UNA sola petición, compartida.
   *
   * Al abrir un candidato en el pipeline, tres componentes pedían el mismo
   * endpoint OCHO veces variando solo `type` (32, 30, 89, 16, 17, 18, 86 y una
   * sin tipo). El backend aplica la misma regla con y sin tipo —el documento
   * vigente de cada tipo, dos para referencias personales/familiares— y ninguno
   * de esos tipos tiene subtipos, así que la respuesta sin `type` contiene TODO
   * lo que las otras siete buscaban. Cada consumidor filtra por `type` en local.
   *
   * La respuesta queda cacheada unos segundos por cédula: las llamadas del
   * mismo "estallido" (pipeline + selección + contratación abriendo a la vez)
   * comparten una única petición en vuelo. Un 404 significa "sin documentos" y
   * se entrega como lista vacía; un error real no se cachea para que el
   * siguiente intento vuelva a preguntar.
   *
   * `force` salta el caché (polling que espera documentos nuevos del robot).
   * Toda subida por `guardarDocumento` invalida la cédula automáticamente;
   * subidas por OTROS servicios (p. ej. la foto) deben llamar
   * `invalidarDocumentos(cedula)`.
   *
   * Identidad = (tipo, número) (ADR-010): UNA petición con el número limpio y
   * `tipo_documento` canónico. ms-documents devuelve lo de esa pareja —y, mientras queden
   * datos viejos, también lo guardado con `x<número>` si el tipo no es CC y lo que aún no
   * tiene tipo—. Sin tipo conocido va sin el parámetro (todo lo del número). Pasar SIEMPRE el
   * tipo de la ficha: una cédula vieja de 7 dígitos puede coincidir con el PPT de OTRA persona.
   */
  getDocumentosDeCandidato(
    cedula: string | number,
    opts?: { force?: boolean; tipoDoc?: string | null },
  ): Observable<any[]> {
    const { numero, tipo } = identidadDoc(cedula, opts?.tipoDoc);
    if (!numero) return of([]);
    return this.expedientePorOwner(numero, tipo, opts?.force);
  }

  /**
   * Revisa con IA la HOJA del documento de identidad antes de subirla con "Reemplazar"
   * (ms-documents, 2026-11-04): PDF o imagen al 150 % con el frente arriba y el reverso abajo,
   * legible y con sus campos visibles. 200 = sirve (o la IA no estaba: `revisada_por_ia` false);
   * 422 `DOCUMENTO_NO_VALIDO` con `motivos`. No guarda nada.
   */
  validarHojaCedula(cedula: string, file: File, tipo_documento?: string): Observable<{ ok: boolean; revisada_por_ia?: boolean; aviso?: string }> {
    const { numero, tipo } = identidadDoc(cedula, tipo_documento);
    const fd = new FormData();
    fd.append('owner_id', numero);
    if (tipo) fd.append('tipo_documento', tipo);
    fd.append('file', file);
    return this.http.post<{ ok: boolean; revisada_por_ia?: boolean; aviso?: string }>(
      `${this.apiUrl}/gestion_documental/cedula/hoja/validar`, fd);
  }

  /** El expediente de una pareja (número limpio, tipo canónico | null), con caché. Ver `getDocumentosDeCandidato`. */
  private expedientePorOwner(numero: string, tipo: string | null, force?: boolean): Observable<any[]> {
    const clave = GestionDocumentalService.claveCache(numero, tipo);
    const hit = this.docsPorCedula.get(clave);
    if (hit && !force && Date.now() - hit.creadoEn < GestionDocumentalService.DOCS_TTL_MS) {
      return hit.obs;
    }

    let params = new HttpParams().set('cedula', numero);
    if (tipo) params = params.set('tipo_documento', tipo);
    const obs = this.http
      .get(`${this.apiUrl}/gestion_documental/documentos/`, { params })
      .pipe(
        map((r) => (Array.isArray(r) ? r : [])),
        catchError((err: HttpErrorResponse) => {
          // "No hay documentos" no es un error: es un expediente vacío.
          if (err.status === 404) return of([] as any[]);
          return throwError(() => err);
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );

    this.docsPorCedula.set(clave, { obs, creadoEn: Date.now() });
    // Un error real no debe quedar cacheado como si fuera la respuesta.
    obs.subscribe({ error: () => this.docsPorCedula.delete(clave) });
    return obs;
  }

  /**
   * Retira un documento del expediente (borrado LOGICO en ms-documents).
   *
   * Invalida el caché de la cédula: sin eso el documento borrado seguía saliendo
   * hasta que venciera el TTL de 30 s, y parecía que el borrado no había hecho
   * nada.
   */
  eliminarDocumento(id: number | string, cedula?: string | number): Observable<any> {
    return this.http
      .delete(`${this.apiUrl}/gestion_documental/documentos/${id}/`)
      .pipe(tap(() => this.invalidarDocumentos(cedula)));
  }

  /** Olvida el expediente cacheado de una cédula, con cualquier tipo (o todos, sin argumento). */
  invalidarDocumentos(cedula?: string | number): void {
    if (cedula == null || cedula === '') {
      this.docsPorCedula.clear();
      return;
    }
    const numero = docKey(identidadDoc(cedula).numero).toUpperCase();
    for (const clave of [...this.docsPorCedula.keys()]) {
      if (clave.slice(clave.indexOf('|') + 1).toUpperCase() === numero) this.docsPorCedula.delete(clave);
    }
  }

  /** Llave del caché: `<tipo>|<número>` (tipo vacío = pedido sin tipo). */
  private static claveCache(numero: string, tipo: string | null): string {
    return `${tipo ?? ''}|${numero}`;
  }

  /** Expedientes ya pedidos, por (tipo, número). Ver `getDocumentosDeCandidato`. */
  private readonly docsPorCedula = new Map<string, { obs: Observable<any[]>; creadoEn: number }>();

  /**
   * Cubre el estallido de apertura de un candidato (todas las llamadas caen en
   * segundos) sin arriesgar datos viejos si lo vuelven a consultar más tarde.
   */
  private static readonly DOCS_TTL_MS = 30_000;

  /**
   * Obtiene documentos filtrados por cédula (obligatoria) y opcionalmente tipo o contrato.
   *
   * Con `contract_number` o `proceso_id` el backend devuelve SOLO los documentos
   * etiquetados con ese contrato (lo histórico casi nunca lo está). Para ver un
   * contrato completo, con lo de la persona y lo sin asignar, usar
   * `getExpedienteContrato`.
   *
   * `tipoDoc` = tipo de documento de la FICHA (ADR-010): con él la lectura es de la pareja
   * (tipo, número) y no se mezcla con otra persona del mismo número. Sin él, todo el número.
   */
  getDocuments(cedula: string, type?: number, contract_number?: string,
    proceso_id?: number | string | null, tipoDoc?: string | null): Observable<any> {
    const { numero, tipo } = identidadDoc(cedula, tipoDoc);
    let params = new HttpParams().set('cedula', numero);
    if (tipo) params = params.set('tipo_documento', tipo);
    if (type !== undefined && type !== null) {
      params = params.set('type', type.toString());
    }
    if (contract_number) {
      params = params.set('contract_number', contract_number);
    }
    const proceso = procesoValido(proceso_id);
    if (proceso) params = params.set('proceso_id', proceso);
    return this.http.get(`${this.apiUrl}/gestion_documental/documentos/`, { params });
  }

  // ------------------ EXPEDIENTE POR CONTRATO ------------------

  /**
   * GET /gestion_documental/expediente-contrato
   *
   * Documentos de UN contrato + los de la persona (cédula, hoja de vida, foto,
   * firma, huella, antecedentes) + los exigidos con su estado. Basta la cédula
   * (toma su último contrato) o el proceso. `tipos` reemplaza los exigidos por
   * defecto (mismos ids que las columnas del checklist).
   */
  getExpedienteContrato(filtro: {
    cedula?: string | number | null;
    proceso_id?: number | string | null;
    contract_number?: string | null;
    tipos?: number[] | null;
  }): Observable<ExpedienteContrato> {
    let params = new HttpParams();
    const ced = String(filtro?.cedula ?? '').trim();
    if (ced) params = params.set('cedula', ced);
    const proceso = procesoValido(filtro?.proceso_id);
    if (proceso) params = params.set('proceso_id', proceso);
    const cn = String(filtro?.contract_number ?? '').trim();
    if (cn) params = params.set('contract_number', cn);
    const tipos = filtro?.tipos;
    if (Array.isArray(tipos) && tipos.length) {
      params = params.set('tipos', tipos.join(','));
    }
    return this.http.get<ExpedienteContrato>(
      `${this.apiUrl}/gestion_documental/expediente-contrato`, { params });
  }

  // Alias para compatibilidad regresiva (si es necesario)
  obtenerDocumentosPorTipo(owner_id: any, type: number, contract_number?: string): Observable<any> {
    return this.getDocuments(owner_id, type, contract_number);
  }

  consultarDocumentosPorCedulaYTipo(cedula: string, type?: number): Observable<any> {
    return this.getDocuments(cedula, type);
  }

  // ------------------ ZIP POR CÉDULAS + ORDEN ------------------

  /**
   * Descarga el ZIP del empalme en lote: un PDF por cédula con los tipos de `orden` (solo esos,
   * en ese orden), lo que no se puede unir aparte en `anexos/` y un `RESUMEN.csv`.
   * Las cédulas van como texto: las hay con letras (PPT, pasaporte) y con ceros delante.
   *
   * Notas operativas:
   *  - `responseType: 'blob'` → el offlineInterceptor lo excluye del queue.
   *  - `timeout(15 min)` → el backend genera el ZIP en disco (puede tardar
   *    minutos si hay muchas cédulas). El timeout default de fetch es ~5min
   *    en Electron/Chromium y depende del SO; lo subimos explícitamente.
   *  - Si el server responde con un error JSON (no blob), lo capturamos en
   *    el catchError para devolver un Error con mensaje legible.
   *  - `observe: 'body'` (default) → recibimos el blob completo.
   */
  descargarZipPorCedulasYOrden(cedulas: string[], orden: number[]): Observable<Blob> {
    const body = { cedulas, orden };

    // 15 minutos: cota generosa. Si tarda más, hay algo realmente mal.
    const ZIP_TIMEOUT_MS = 15 * 60 * 1000;

    return this.http
      .post(`${this.apiUrl}/gestion_documental/descargar-zip`, body, {
        responseType: 'blob',
        // ⚠️ NO mandar `Accept: application/zip`: DRF (Django REST Framework)
        // hace content negotiation contra sus renderers configurados
        // (por default solo JSONRenderer). Si recibe un Accept específico
        // que NO matchea ningún renderer, devuelve 406 Not Acceptable
        // ("Could not satisfy the request Accept header").
        // Como esperamos un binario, lo correcto es `*/*`.
        headers: new HttpHeaders({
          'Accept': '*/*',
          'X-Requested-With': 'XMLHttpRequest',
        }),
      })
      .pipe(
        timeout({
          each: ZIP_TIMEOUT_MS,
          with: () => throwError(() => new Error(
            'La descarga tardó más de 15 min. Reintenta con menos cédulas a la vez.'
          )),
        }),
        catchError((err: unknown) => {
          // Si la respuesta de error es Blob, intentamos parsear el JSON
          // dentro para mostrar el mensaje real del backend.
          if (err instanceof HttpErrorResponse && err.error instanceof Blob) {
            return new Observable<Blob>((sub) => {
              const reader = new FileReader();
              reader.onloadend = () => {
                let detail = 'Error al generar el ZIP';
                try {
                  const parsed = JSON.parse(String(reader.result || '{}'));
                  detail = parsed?.error || parsed?.detail || detail;
                } catch { /* no era JSON */ }
                sub.error(new Error(detail));
              };
              reader.onerror = () => sub.error(new Error('Error al generar el ZIP'));
              reader.readAsText(err.error);
            });
          }
          return throwError(() => err);
        }),
      );
  }

  // ------------------ NUEVO: CHECKLIST DOCUMENTAL ------------------

  /**
   * POST /gestion_documental/documentos-checklist/
   * Envía SOLO cédulas; el backend usa los tipos por defecto si no envías 'tipos'.
   * @param cedulas array de cédulas (string|number) -> se envían como string
   * @param tipos   opcional para override puntual
   * @param contrato opcional: solo cuentan los documentos de ESE contrato en los
   *   tipos de contrato (la cédula, la foto y los antecedentes no se filtran).
   *   Viaja en la query para no cambiar el cuerpo.
   */
  getDocumentosChecklist(cedulas: Array<string | number>, tipos?: number[],
    contrato?: { proceso_id?: number | string | null; contract_number?: string | null }): Observable<any> {
    const body: any = { cedulas: cedulas.map(String) };
    if (Array.isArray(tipos) && tipos.length) body.tipos = tipos;
    let params = new HttpParams();
    const proceso = procesoValido(contrato?.proceso_id);
    if (proceso) params = params.set('proceso_id', proceso);
    const cn = String(contrato?.contract_number ?? '').trim();
    if (cn) params = params.set('contract_number', cn);
    return this.http.post(
      `${this.apiUrl}/gestion_documental/documentos-checklist/`,
      body,
      { params }
    );
  }

  /**
   * GET /gestion_documental/documentos-checklist/?cedulas=...[,...]&tipos=...[,...]
   * Alternativa por querystring. Si omites 'tipos', el backend usará los defaults.
   */
  getDocumentosChecklistByGet(cedulas: Array<string | number>, tipos?: number[]): Observable<any> {
    let params = new HttpParams().set('cedulas', cedulas.map(String).join(','));
    if (Array.isArray(tipos) && tipos.length) {
      params = params.set('tipos', tipos.join(','));
    }
    return this.http.get(
      `${this.apiUrl}/gestion_documental/documentos-checklist/`,
      { params }
    );
  }

  /**
   * GET /gestion_contratacion/entrevistas/cedulas-por-oficina/
   * Devuelve cédulas únicas con entrevista en una de las sedes y dentro del rango.
   * Útil para la "consulta automática" del módulo de checklist documental.
   */
  getCedulasPorOficina(
    oficinas: string[],
    start?: string | null,
    end?: string | null,
  ): Observable<{ docs: string[]; count: number }> {
    let params = new HttpParams().set('oficinas', (oficinas ?? []).join(','));
    if (start) params = params.set('start', start);
    if (end) params = params.set('end', end);
    return this.http.get<{ docs: string[]; count: number }>(
      `${this.apiUrl}/gestion_contratacion/entrevistas/cedulas-por-oficina/`,
      { params },
    );
  }
}
