import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpContext, HttpParams, HttpResponse } from '@angular/common/http';
import { Observable, map } from 'rxjs';

import { environment } from '@/environments/environment';
import { CABECERA_DESDE_CACHE } from '../../../../../core/interceptors/offline.interceptor';
import { SIN_COLA_OFFLINE } from '../../../../../core/turnos-api-base/nodo.interceptor';
import { obtenerUsuarioActual } from '../../../../../core/utils/usuario-actual';
import { getLocalStorageItem, removeLocalStorageItem, setLocalStorageItem } from '../../../../../core/utils/safe-storage';
import {
  ADJUNTOS_VACIOS, AdjuntosFicha, BASE_VACIA, BaseCuenta, FichaAspirante, FichaRespuesta, FichaResumen,
  ListaFichas, PatchFicha, PatchFichaRespuesta,
} from '../models/ficha.model';
import { normalizarFormulario } from '../utils/normalizar-formulario';

export { normalizarFormulario };

/** Lectura de una ficha con la marca de si vino de la caché del equipo (sin conexión). */
export interface LecturaFicha {
  respuesta: FichaRespuesta;
  desdeCache: boolean;
}

/** Resultado de un PATCH. `respuesta` es null si el backend no devolvió la ficha (se recarga aparte). */
export interface ResultadoPatch {
  respuesta: FichaRespuesta | null;
  pendiente: boolean;
  mensaje: string;
}

function booleanoONulo(v: unknown): boolean | null {
  return v === true ? true : v === false ? false : null;
}

function textoONulo(v: unknown): string | null {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
}

/**
 * Tallas: las columnas de dotación son INT NOT NULL y el upsert guarda 0 cuando la talla llega
 * vacía. 0 = «sin talla»: se muestra vacío (y no como «0 (registrado)»).
 */
function tallasSinCero(f: FichaAspirante | null): FichaAspirante | null {
  const d = f?.dotacion;
  if (!f || !d || typeof d !== 'object' || Array.isArray(d)) return f;
  const c: Record<string, unknown> = { ...(d as Record<string, unknown>) };
  for (const k of ['camisa', 'pantalon', 'chaqueta', 'calzado']) {
    const v = c[k];
    if (v !== null && v !== undefined && String(v).trim() !== '' && Number(v) === 0) c[k] = null;
  }
  return { ...f, dotacion: c };
}

/** Defensa ante un backend que omita bloques: la vista siempre recibe la forma completa. */
export function normalizarRespuesta(raw: unknown): FichaRespuesta {
  const r = (raw ?? {}) as Partial<FichaRespuesta> & Record<string, unknown>;
  const adj = (r.adjuntos ?? {}) as Partial<AdjuntosFicha>;
  const base = (r.base ?? {}) as Partial<BaseCuenta>;
  const ficha = tallasSinCero(r.ficha && typeof r.ficha === 'object' ? (r.ficha as FichaAspirante) : null);
  const id = Number(r.candidato_id);
  const requiereVinculo = r.requiere_vinculo === true && !ficha;
  return {
    existe: r.existe === true && !!ficha,
    requiere_vinculo: requiereVinculo,
    vinculo_por_fecha: requiereVinculo ? r.vinculo_por_fecha !== false : true,
    vinculo: typeof r.vinculo === 'string' && r.vinculo ? r.vinculo : null,
    candidato_id: Number.isFinite(id) && id > 0 ? id : null,
    pendiente_revision: r.pendiente_revision === true,
    ficha,
    formulario: ficha ? normalizarFormulario(r.formulario) : null,
    adjuntos: {
      hoja_de_vida: booleanoONulo(adj.hoja_de_vida ?? ADJUNTOS_VACIOS.hoja_de_vida),
      foto: booleanoONulo(adj.foto ?? ADJUNTOS_VACIOS.foto),
      cedula_frente: booleanoONulo(adj.cedula_frente ?? ADJUNTOS_VACIOS.cedula_frente),
      cedula_reverso: booleanoONulo(adj.cedula_reverso ?? ADJUNTOS_VACIOS.cedula_reverso),
      soportes_hijos: Array.isArray(adj.soportes_hijos) ? adj.soportes_hijos.map(booleanoONulo) : [],
    },
    base: {
      tipo_doc: textoONulo(base.tipo_doc ?? BASE_VACIA.tipo_doc),
      numero_documento: textoONulo(base.numero_documento ?? BASE_VACIA.numero_documento),
      correo: textoONulo(base.correo ?? BASE_VACIA.correo),
      nombres: textoONulo(base.nombres ?? BASE_VACIA.nombres),
      apellidos: textoONulo(base.apellidos ?? BASE_VACIA.apellidos),
      celular: textoONulo(base.celular ?? BASE_VACIA.celular),
    },
  };
}

/**
 * Vínculo cuenta↔ficha (prueba de titularidad, ver VinculoFicha en ms-hr). Se guarda en el equipo
 * por usuario: solo sirve con un token de esa misma cuenta, así que verlo no le da nada a nadie.
 * Si se pierde (otro equipo, caché borrada), la persona vuelve a escribir su fecha de expedición.
 */
function claveVinculo(): string {
  const id = obtenerUsuarioActual().id;
  return `tuapo.aspirante.vinculo${id ? `.${id}` : ''}`;
}

export function leerVinculo(): string | null {
  const v = getLocalStorageItem(claveVinculo());
  return v && /^v\d+\.[0-9]+\.[0-9]+\.[A-Za-z0-9_-]+$/.test(v) ? v : null;
}

export function guardarVinculo(v: string | null): void {
  if (v) setLocalStorageItem(claveVinculo(), v);
  else removeLocalStorageItem(claveVinculo());
}

/**
 * Cliente HTTP del contrato del módulo Aspirante (ms-hr). La base /gestion_contratacion ya
 * enruta a ms-hr en el gateway; el token lo pone auth.interceptor.
 *
 * La identidad en `mi-ficha` sale SIEMPRE del JWT: aquí no se envía ningún documento.
 * Los PATCH no pasan por la cola offline: un 200 falso diría «guardado» sin estarlo.
 */
@Injectable({ providedIn: 'root' })
export class AspiranteApiService {
  private readonly http = inject(HttpClient);
  private readonly base = `${String(environment.apiUrl || '').replace(/\/+$/, '')}/gestion_contratacion/aspirante`;
  private readonly sinCola = () => new HttpContext().set(SIN_COLA_OFFLINE, true);

  /** ?vinculo= de mi-ficha (vacío si la cuenta todavía no lo tiene). */
  private paramsVinculo(): HttpParams {
    const v = leerVinculo();
    return v ? new HttpParams().set('vinculo', v) : new HttpParams();
  }

  /** GET mi-ficha/ — la ficha de quien tiene la sesión. */
  leerMiFicha(): Observable<LecturaFicha> {
    return this.http
      .get<FichaRespuesta>(`${this.base}/mi-ficha/`, { observe: 'response', params: this.paramsVinculo() })
      .pipe(map((r) => this.lectura(r)));
  }

  /** PATCH mi-ficha/ — tipo y número de documento los fija el backend desde el token. */
  guardarMiFicha(cuerpo: PatchFicha): Observable<ResultadoPatch> {
    return this.http
      .patch<PatchFichaRespuesta>(`${this.base}/mi-ficha/`, cuerpo, { context: this.sinCola(), params: this.paramsVinculo() })
      .pipe(map((r) => this.respuestaPatch(r)));
  }

  /**
   * POST mi-ficha/vincular/ — la cuenta prueba con la fecha de expedición que es la dueña de la
   * ficha de su documento. Devuelve la ficha y guarda el vínculo para las próximas llamadas.
   */
  vincularMiFicha(fechaExpedicion: string): Observable<FichaRespuesta> {
    return this.http
      .post<FichaRespuesta>(`${this.base}/mi-ficha/vincular/`, { fecha_expedicion: fechaExpedicion }, { context: this.sinCola() })
      .pipe(map((r) => normalizarRespuesta(r)), map((r) => this.conVinculo(r)));
  }

  /** GET fichas/?q= — solo personal. q = documento o nombre. */
  buscarFichas(q: string, page = 0, size = 20): Observable<ListaFichas> {
    const params = new HttpParams()
      .set('q', String(q ?? '').trim().slice(0, 80))
      .set('page', String(Math.max(0, Math.trunc(page))))
      .set('size', String(Math.min(50, Math.max(1, Math.trunc(size)))));
    return this.http.get<ListaFichas>(`${this.base}/fichas/`, { params }).pipe(
      map((r) => ({
        count: Number(r?.count) || 0,
        results: (Array.isArray(r?.results) ? r.results : [])
          .map((x) => ({ ...x, candidato_id: Number(x?.candidato_id) }) as FichaResumen)
          .filter((x) => Number.isFinite(x.candidato_id) && x.candidato_id > 0),
      })),
    );
  }

  /** GET fichas/{id}/ — solo personal. */
  leerFicha(candidatoId: number): Observable<LecturaFicha> {
    return this.http
      .get<FichaRespuesta>(`${this.base}/fichas/${encodeURIComponent(String(candidatoId))}/`, { observe: 'response' })
      .pipe(map((r) => this.lectura(r)));
  }

  /** PATCH fichas/{id}/ — solo personal; escribe directo. */
  guardarFicha(candidatoId: number, cuerpo: PatchFicha): Observable<ResultadoPatch> {
    return this.http
      .patch<PatchFichaRespuesta>(`${this.base}/fichas/${encodeURIComponent(String(candidatoId))}/`, cuerpo, {
        context: this.sinCola(),
      })
      .pipe(map((r) => this.respuestaPatch(r)));
  }

  private lectura(r: HttpResponse<FichaRespuesta>): LecturaFicha {
    return { respuesta: normalizarRespuesta(r.body), desdeCache: r.headers?.has(CABECERA_DESDE_CACHE) ?? false };
  }

  /** El backend manda `vinculo` al vincular y al crear la ficha: se guarda para las siguientes llamadas. */
  private conVinculo(r: FichaRespuesta): FichaRespuesta {
    if (r.vinculo) guardarVinculo(r.vinculo);
    return r;
  }

  private respuestaPatch(raw: PatchFichaRespuesta | null): ResultadoPatch {
    const r = (raw ?? {}) as Partial<PatchFichaRespuesta>;
    const trajoFicha = !!raw && typeof raw === 'object' && 'ficha' in raw && 'existe' in raw;
    return {
      respuesta: trajoFicha ? this.conVinculo(normalizarRespuesta(raw)) : null,
      pendiente: r.pendiente === true,
      mensaje: typeof r.mensaje === 'string' ? r.mensaje : '',
    };
  }
}
