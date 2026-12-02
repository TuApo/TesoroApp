import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, catchError, map, of, shareReplay, switchMap, tap } from 'rxjs';
import { environment } from '@/environments/environment';

import {
  CambioMapeo, CoberturaSevenet, DocumentoBreve, DocumentoPaquete, EventoPaquete, IndiceValor, PaqueteRef, DocumentoSevenet, DocumentoSevenetDetalle, EstadoDocling, EstadoSevenet,
  Etiqueta, ExpedienteSevenet, FiltrosBusqueda, FiltrosPaquetes, GrupoPersona, ListaMapeo, MapeoCandidato, MapeoTipo, NodoSevenet,
  OpcionesGenerar, PaginaSv, PaqueteDetalle, PaqueteSevenet, ResultadoGenerar, ResultadoRevision, ResumenSevenet, SimulacionDocling,
  CambioDependencia, ListaMapeoDependencias, MapeoDependencia, TipoTuapo,
} from './sevenet.modelos';

// ms-sevenet cambió de forma mientras se construía (detalle plano o anidado, `n` o `n_documentos`…). Estos
// normalizadores dejan a las pantallas un solo modelo; aceptan las dos variantes vistas el 2026-11-18.
type Obj = Record<string, unknown>;
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const lista = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** Detalle de documento: plano (`{...campos, indices…}`) o anidado (`{documento: {...}, mapeo: [...]}`). */
export function aDetalle(r: unknown): DocumentoSevenetDetalle {
  const o = (r ?? {}) as Obj;
  const base = (o['documento'] && typeof o['documento'] === 'object' ? { ...(o['documento'] as Obj), ...o } : o) as Obj;
  delete base['documento'];
  const candidatos = lista<MapeoCandidato>(o['mapeo_candidatos']).length ? lista<MapeoCandidato>(o['mapeo_candidatos'])
    : Array.isArray(o['mapeo']) ? lista<MapeoCandidato>(o['mapeo']) : [];
  const mapeo = !Array.isArray(o['mapeo']) && o['mapeo'] ? (o['mapeo'] as MapeoCandidato)
    : candidatos.find(m => m.estado === 'APROBADO') ?? candidatos.find(m => m.estado !== 'RECHAZADO') ?? null;
  return {
    ...(base as unknown as DocumentoSevenetDetalle),
    indices: lista<IndiceValor>(o['indices']), etiquetas: lista<Etiqueta>(o['etiquetas']), paquetes: lista<PaqueteRef>(o['paquetes']),
    mapeo, mapeo_candidatos: candidatos, persona: (o['persona'] as DocumentoSevenetDetalle['persona']) ?? null,
    docling: (o['docling'] as DocumentoSevenetDetalle['docling']) ?? null,
  };
}

/** Expediente por cédula: `persona` (fila de sv_persona) también llega como `resumen`; el id del tipo puede faltar. */
export function aExpediente(r: unknown): ExpedienteSevenet {
  const o = (r ?? {}) as Obj;
  return {
    cedula: String(o['cedula'] ?? ''), nombre: (o['nombre'] as string) ?? null,
    persona: ((o['persona'] ?? o['resumen']) as Obj | null) ?? null, n_documentos: num(o['n_documentos']), truncado: !!o['truncado'],
    grupos: lista<Obj>(o['grupos']).map(g => ({
      tipo_sevenet: (g['tipo_sevenet'] as string) ?? null,
      tuapo_type_id: g['tuapo_type_id'] == null ? null : num(g['tuapo_type_id']),
      // Primera versión: `tipo_tuapo` era el código; la de ahora manda `tuapo_type_codigo`.
      tuapo_type_codigo: ((g['tuapo_type_codigo'] ?? g['tipo_tuapo']) as string) ?? null,
      tipo_tuapo_nombre: ((g['tipo_tuapo_nombre'] ?? g['tipo_tuapo']) as string) ?? null,
      mapeo_estado: (g['mapeo_estado'] as string) ?? null,
      n_documentos: num(g['n_documentos']), primera_fecha: (g['primera_fecha'] as string) ?? null, ultima_fecha: (g['ultima_fecha'] as string) ?? null,
      documentos: lista<DocumentoBreve>(g['documentos']),
    } satisfies GrupoPersona)),
  };
}

/** Inventario: `n` o `n_documentos`; total en `total_documentos` o en `totales.documentos`. */
export function aResumen(r: unknown): ResumenSevenet {
  const o = (r ?? {}) as Obj;
  const n = (x: Obj) => num(x['n'] ?? x['n_documentos']);
  return {
    total_documentos: num(o['total_documentos'] ?? (o['totales'] as Obj | undefined)?.['documentos']),
    por_dependencia: lista<Obj>(o['por_dependencia']).map(d => ({ id_dependencia: num(d['id_dependencia']), codigo: (d['codigo'] as string) ?? null,
      nombre: (d['nombre'] as string) ?? null, empresa: (d['empresa'] as string) ?? null, n: n(d) })),
    por_fase: lista<Obj>(o['por_fase']).map(f => ({ fase: String(f['fase'] ?? ''), n: n(f) })),
    por_tipo: lista<Obj>(o['por_tipo']).map(t => ({ tipo_sevenet: String(t['tipo_sevenet'] ?? '(sin tipo)'), tipo_tuapo: (t['tipo_tuapo'] as string) ?? null,
      mapeo_estado: (t['mapeo_estado'] as string) ?? null, n: n(t) })),
    por_anio: lista<Obj>(o['por_anio']).map(a => ({ anio: a['anio'] == null ? null : num(a['anio']), n: n(a) })),
    paquetes: lista<Obj>(o['paquetes']).map(p => ({ tipo: String(p['tipo'] ?? ''), estado: String(p['estado'] ?? ''), n: num(p['n']), n_documentos: num(p['n_documentos']) })),
  };
}

export function aPaquete(r: unknown): PaqueteSevenet {
  const o = (r ?? {}) as Obj;
  return { ...(o as unknown as PaqueteSevenet), nombre: ((o['nombre'] ?? o['persona_nombre']) as string) ?? null,
    n_documentos: num(o['n_documentos']), n_revisados: num(o['n_revisados']), n_observados: num(o['n_observados']) };
}

/** Detalle de paquete: `documentos` como página o como arreglo con `documentos_siguiente_cursor`/`documentos_total`. */
export function aPaqueteDetalle(r: unknown): PaqueteDetalle {
  const o = (r ?? {}) as Obj;
  const docs = o['documentos'];
  const pagina = Array.isArray(docs)
    ? { items: docs as DocumentoPaquete[], siguiente: (o['documentos_siguiente_cursor'] as string) ?? null,
        total: o['documentos_total'] == null ? null : num(o['documentos_total']) }
    : aPagina<DocumentoPaquete>(docs as PaginaCable<DocumentoPaquete>);
  return { paquete: aPaquete(o['paquete']), documentos: pagina, eventos: lista<EventoPaquete>(o['eventos']) };
}

export function aGeneracion(r: unknown): ResultadoGenerar {
  const o = (r ?? {}) as Obj;
  return { modo: o['modo'] === 'aplicar' ? 'aplicar' : 'simular', tipo: String(o['tipo'] ?? ''), paquetes_nuevos: num(o['paquetes_nuevos']),
    ya_existentes: num(o['ya_existentes'] ?? o['paquetes_existentes']), documentos: num(o['documentos']),
    documentos_agregados: num(o['documentos_agregados']), ejemplos: lista<string>(o['ejemplos'] ?? o['muestra']).map(String) };
}

/** Revisar devuelve la fila del documento con `paquete` dentro, o solo el paquete (primera versión). */
export function aRevision(r: unknown): ResultadoRevision {
  const o = (r ?? {}) as Obj;
  if (o['paquete'] && typeof o['paquete'] === 'object') {
    const { paquete, ...doc } = o;
    return { documento: doc as Partial<DocumentoPaquete>, paquete: aPaquete(paquete) };
  }
  if ('clave' in o) return { documento: null, paquete: aPaquete(o) };
  return { documento: o as Partial<DocumentoPaquete>, paquete: null };
}

type PaginaCable<T> = { items?: T[]; siguiente_cursor?: string | null; siguiente?: string | number | null; total?: number | null } | T[] | null | undefined;

/** Página de ms-sevenet (`{items, siguiente_cursor, limite, total}`) o arreglo pelado → página normalizada. */
export function aPagina<T>(r: PaginaCable<T>): PaginaSv<T> {
  if (Array.isArray(r)) return { items: r, siguiente: null, total: r.length };
  const sig = r?.siguiente_cursor ?? r?.siguiente ?? null;
  return { items: r?.items ?? [], siguiente: sig == null || sig === '' ? null : String(sig), total: r?.total ?? null };
}

/**
 * Cobertura de Sevenet por cédula (PLAN §4): `{cedulas: {cedula: {tuapo_type_codigo: n}}, tipos: {codigo: id},
 * mapeo: 'aprobado'|'propuesto'}`. La matriz de Auditoría indexa por id de tipo, de ahí `tipos`. También se
 * acepta el mapa pelado `{cedula: {codigo: n}}` de la primera versión de ms-sevenet.
 */
export function aCobertura(r: unknown): CoberturaSevenet {
  const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
  const envuelto = o['cedulas'] && typeof o['cedulas'] === 'object';
  const crudo = (envuelto ? o['cedulas'] : o) as Record<string, unknown>;
  const tipos: Record<string, number> = {};
  for (const [c, id] of Object.entries((envuelto ? o['tipos'] ?? {} : {}) as Record<string, unknown>)) {
    const n = Number(id);
    if (Number.isFinite(n)) tipos[c] = n;
  }
  const porCedula: Record<string, Record<string, number>> = {};
  for (const [cedula, v] of Object.entries(crudo)) {
    if (!v || typeof v !== 'object') continue;
    const fila: Record<string, number> = {};
    for (const [codigo, n] of Object.entries(v as Record<string, unknown>)) {
      const k = Number(n);
      if (Number.isFinite(k) && k > 0) fila[codigo] = k;
    }
    porCedula[cedula] = fila;
  }
  const m = String((envuelto ? o['mapeo'] : '') ?? '').toLowerCase();
  return { porCedula, tipos, mapeo: m === 'aprobado' || m === 'propuesto' ? m : null };
}

/** Texto para el usuario desde un error de ms-sevenet (`mensaje`) o de otro servicio (`message`). */
export function mensajeError(e: unknown, porDefecto: string): string {
  const x = e as { status?: number; error?: { mensaje?: string; message?: string } | string | null } | null;
  const cuerpo = x?.error;
  const m = typeof cuerpo === 'object' && cuerpo ? (cuerpo.mensaje || cuerpo.message) : null;
  if (m) return m;
  if (x?.status === 403) return 'Necesita el rol ADMIN o un permiso de Gestión Documental o Auditoría para ver Sevenet.';
  if (x?.status === 0) return 'Sin conexión con el servidor.';
  return porDefecto;
}

/** Cliente de ms-sevenet. El JWT lo pone el interceptor; el PDF se pide como blob por HttpClient (ver visor). */
@Injectable({ providedIn: 'root' })
export class SevenetService {
  private readonly http = inject(HttpClient);
  readonly base = `${environment.apiUrl}/api/v1/sevenet`;

  estado(): Observable<EstadoSevenet> { return this.http.get<EstadoSevenet>(`${this.base}/estado`); }

  arbol(padre: number | 'raiz', fase: string | null, cursor: string | null, limite = 100): Observable<PaginaSv<NodoSevenet>> {
    let p = new HttpParams().set('padre', String(padre)).set('limite', limite);
    if (fase) p = p.set('fase', fase);
    if (cursor != null) p = p.set('cursor', cursor);
    return this.http.get<PaginaCable<NodoSevenet>>(`${this.base}/arbol`, { params: p }).pipe(map(r => aPagina(r)));
  }

  buscar(f: FiltrosBusqueda, cursor: string | null, limite = 50): Observable<PaginaSv<DocumentoSevenet>> {
    let p = this.params(f).set('limite', limite);
    if (cursor != null) p = p.set('cursor', cursor);
    return this.http.get<PaginaCable<DocumentoSevenet>>(`${this.base}/buscar`, { params: p }).pipe(map(r => aPagina(r)));
  }

  documento(id: number): Observable<DocumentoSevenetDetalle> {
    return this.http.get<unknown>(`${this.base}/documentos/${id}`).pipe(map(aDetalle));
  }

  /** URL del PDF en vivo desde Sevenet (pide JWT: se baja como blob, nunca como `iframe src` directo). */
  urlArchivo(id: number): string { return `${this.base}/documentos/${id}/archivo?inline=true`; }

  persona(cedula: string): Observable<ExpedienteSevenet> {
    return this.http.get<unknown>(`${this.base}/personas/${encodeURIComponent(cedula.trim())}`).pipe(map(aExpediente));
  }

  /**
   * Cobertura de hasta 500 cédulas. Si la respuesta no trae `tipos` (código → id), se completa con los códigos
   * del árbol documental de ms-documents, que son los mismos `table_document_type.codigo`.
   */
  cobertura(cedulas: string[]): Observable<CoberturaSevenet> {
    const unicas = [...new Set(cedulas.map(c => c.trim()).filter(Boolean))];
    return this.http.get<unknown>(`${this.base}/personas/cobertura`, { params: { cedulas: unicas.join(',') } }).pipe(
      map(aCobertura),
      // Sin `tipos` en la respuesta: se completan con la lista de tipos TuApo (vacío si tampoco hay acceso).
      switchMap(c => (Object.keys(c.tipos).length || !Object.keys(c.porCedula).length ? of(c)
        : this.codigosTuapo().pipe(map(tipos => ({ ...c, tipos }))))),
    );
  }

  /** `table_document_type.codigo` → id, de la misma lista de tipos TuApo del mapeo (vacío si no hay acceso). */
  codigosTuapo(): Observable<Record<string, number>> {
    return this.tuapoTipos().pipe(map(t => Object.fromEntries(t.filter(x => x.codigo).map(x => [x.codigo as string, x.id]))));
  }

  resumen(f: { dependencia?: number | null; fase?: string | null; anio?: number | null }): Observable<ResumenSevenet> {
    return this.http.get<unknown>(`${this.base}/auditoria/resumen`, { params: this.params(f) }).pipe(map(aResumen));
  }

  /** Inventario completo, una vez por sesión: de ahí salen las listas de dependencias y tipos de los filtros. */
  catalogo(): Observable<ResumenSevenet> {
    this.catalogo$ ??= this.resumen({}).pipe(
      tap({ error: () => { this.catalogo$ = undefined; } }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.catalogo$;
  }
  private catalogo$?: Observable<ResumenSevenet>;

  paquetes(f: FiltrosPaquetes, cursor: string | null, limite = 50): Observable<PaginaSv<PaqueteSevenet>> {
    let p = this.params(f).set('limite', limite);
    if (cursor != null) p = p.set('cursor', cursor);
    return this.http.get<PaginaCable<PaqueteSevenet>>(`${this.base}/auditoria/paquetes`, { params: p }).pipe(
      map(r => { const pg = aPagina(r); return { ...pg, items: pg.items.map(aPaquete) }; }),
    );
  }

  paquete(id: number, docCursor: string | null = null, docLimite = 500): Observable<PaqueteDetalle> {
    let p = new HttpParams().set('doc_limite', docLimite);
    if (docCursor) p = p.set('doc_cursor', docCursor);
    return this.http.get<unknown>(`${this.base}/auditoria/paquetes/${id}`, { params: p }).pipe(map(aPaqueteDetalle));
  }

  /** `modo` y `tipo` van en la query; los filtros, en el cuerpo (snake_case). Aplicar es solo de ADMIN. */
  generar(modo: 'simular' | 'aplicar', o: OpcionesGenerar): Observable<ResultadoGenerar> {
    const { tipo, ...filtros } = o;
    const cuerpo = Object.fromEntries(Object.entries(filtros).filter(([, v]) => v !== null && v !== undefined && v !== ''));
    return this.http.post<unknown>(`${this.base}/auditoria/paquetes/generar`, cuerpo, { params: { modo, tipo } }).pipe(map(aGeneracion));
  }

  /** Devuelve la fila del documento y el paquete con sus contadores al día (lo que mande el servidor). */
  revisar(paqueteId: number, idArchivo: number, cambio: { estado_revision: 'OK' | 'OBSERVADO'; tipo_confirmado: string | null; nota: string | null }): Observable<ResultadoRevision> {
    return this.http.post<unknown>(`${this.base}/auditoria/paquetes/${paqueteId}/documentos/${idArchivo}`, cambio).pipe(map(aRevision));
  }

  /** Cerrar como REVISADO con documentos pendientes exige `forzar` (si no, 409). */
  cerrar(paqueteId: number, estado: 'REVISADO' | 'OBSERVADO', observaciones: string | null, forzar = false): Observable<PaqueteSevenet> {
    return this.http.post<unknown>(`${this.base}/auditoria/paquetes/${paqueteId}/cerrar`, { estado, observaciones, forzar }).pipe(map(aPaquete));
  }

  mapeoTipos(): Observable<ListaMapeo> {
    return this.http.get<{ items?: MapeoTipo[]; puede_aprobar?: boolean } | MapeoTipo[]>(`${this.base}/mapeo/tipos`).pipe(
      map(r => (Array.isArray(r) ? { items: r, puede_aprobar: false } : { items: r?.items ?? [], puede_aprobar: !!r?.puede_aprobar })),
    );
  }

  guardarMapeo(id: number, c: CambioMapeo): Observable<MapeoTipo> {
    return this.http.put<MapeoTipo>(`${this.base}/mapeo/tipos/${id}`, c);
  }

  mapeoDependencias(): Observable<ListaMapeoDependencias> {
    return this.http.get<{ items?: MapeoDependencia[]; puede_aprobar?: boolean }>(`${this.base}/mapeo/dependencias`).pipe(
      map(r => ({ items: r?.items ?? [], puede_aprobar: !!r?.puede_aprobar })),
    );
  }

  /** Solo ADMIN. Devuelve la fila de `sv_mapeo_dependencia` actualizada. */
  guardarDependencia(idDependencia: number, c: CambioDependencia): Observable<Partial<MapeoDependencia>> {
    return this.http.put<Partial<MapeoDependencia>>(`${this.base}/mapeo/dependencias/${idDependencia}`, c);
  }

  /**
   * Tipos de TuApo para elegir en el mapeo: el espejo `sv_tuapo_tipo` de ms-sevenet (los ids que su PUT acepta);
   * si esa ruta no responde, el árbol documental de ms-documents.
   */
  tuapoTipos(): Observable<TipoTuapo[]> {
    this.tuapoTipos$ ??= this.http.get<{ items?: Record<string, unknown>[] }>(`${this.base}/mapeo/tuapo-tipos`).pipe(
      map(r => (r?.items ?? []).map(t => ({ id: Number(t['type_id']), codigo: (t['codigo'] as string) ?? null, nombre: String(t['nombre'] ?? ''),
        padre_nombre: (t['padre_nombre'] as string) ?? null, activo: t['activo'] !== false }))),
      catchError(() => this.http.get<{ tipos?: { id: number; codigo: string | null; nombre: string; activo: boolean }[] }>(
        `${environment.apiUrl}/gestion_documental/area/arbol`, { params: { inactivos: true } }).pipe(
        map(r => (r?.tipos ?? []).map(t => ({ id: t.id, codigo: t.codigo, nombre: t.nombre, padre_nombre: null, activo: t.activo }))),
        catchError(() => { this.tuapoTipos$ = undefined; return of([] as TipoTuapo[]); }),
      )),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.tuapoTipos$;
  }
  private tuapoTipos$?: Observable<TipoTuapo[]>;

  etiquetar(idArchivo: number, etiqueta: string): Observable<Etiqueta> {
    return this.http.post<Etiqueta>(`${this.base}/etiquetas`, { id_archivo: idArchivo, etiqueta: etiqueta.trim() });
  }

  docling(): Observable<EstadoDocling> { return this.http.get<EstadoDocling>(`${this.base}/docling/estado`); }

  /** Solo estima: ms-sevenet no encola nada. Sin cuerpo = todo el archivo de Sevenet. */
  simularDocling(): Observable<SimulacionDocling> { return this.http.post<SimulacionDocling>(`${this.base}/docling/simular`, {}); }

  private params(f: object): HttpParams {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(f)) {
      if (v === null || v === undefined || v === '') continue;
      p = p.set(k, String(v).trim());
    }
    return p;
  }
}
