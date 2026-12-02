import { HttpContext } from '@angular/common/http';
import { Injectable, Injector, inject } from '@angular/core';
import { Observable, catchError, defer, from, map, of, switchMap, throwError } from 'rxjs';
import { esAppInstalada } from '../../security/plataforma.util';
import { NetworkStatusService } from '../../services/network-status.service';
import { SIN_COLA_OFFLINE } from '../../turnos-api-base/nodo.interceptor';
import { CapturaBiometricaService, TipoBiometria } from '../../documentos-offline/captura/captura-biometrica.service';
import { DocumentoOfflineService } from '../../documentos-offline/documentos/documento-offline.service';
import { SyncService } from '../sync.service';
import {
  Clasificacion, ENTIDAD_PENDIENTE, PendienteContratacion, casoIdDeDocumento, clasificarCandidato, clasificarProceso, fusionarCandidato,
} from './contratacion.reglas';

/** Lo que recibe la pantalla cuando el guardado quedó en el equipo. Nunca trae ids: no hay nada del servidor todavía (I2). */
export interface GuardadoEnEquipo {
  offlineQueue: true;
  en_equipo: true;
  op_id: string;
}

export function quedoEnEquipo(r: unknown): r is GuardadoEnEquipo {
  return !!r && typeof r === 'object' && (r as GuardadoEnEquipo).en_equipo === true;
}

export interface DocumentoContratacion {
  titulo: string; owner_id: string; type_id: number; archivo: Blob; fileName: string; mime?: string;
  contract_number?: string; proceso_id?: string | null; cedula: string;
  /** Tipo canónico del titular (ADR-010): viaja con el número limpio. */
  tipo_documento?: string | null;
}

/**
 * Las escrituras de contratación en las apps instaladas. Con red van por el mismo endpoint de siempre
 * y con la misma respuesta. Sin red, o si la petición muere sin respuesta, quedan como operación del
 * motor con `op_id`; ya no entran a la cola genérica y su 200 falso. En web no cambia nada.
 */
@Injectable({ providedIn: 'root' })
export class ContratacionOfflineService {
  private readonly injector = inject(Injector);

  private get sync() { return this.injector.get(SyncService); }
  private get red() { return this.injector.get(NetworkStatusService); }

  private enrutar<T>(clase: Clasificacion | null, guardar: (tipo: string) => Promise<string>, directo: (c: HttpContext) => Observable<T>): Observable<T> {
    if (!esAppInstalada()) return directo(new HttpContext());
    return defer(() => from(this.sync.iniciar())).pipe(switchMap(() => {
      if (!this.sync.activo()) return directo(new HttpContext());
      const enEquipo = (): Observable<T> => {
        if (clase?.requiereRed) return throwError(() => new Error(clase.requiereRed));
        return from(guardar(clase?.tipo ?? '')).pipe(map(op_id => ({ offlineQueue: true, en_equipo: true, op_id }) as GuardadoEnEquipo as T));
      };
      if (!this.red.isOnline) return enEquipo();
      return directo(new HttpContext().set(SIN_COLA_OFFLINE, true)).pipe(catchError(e => {
        if (e?.status !== 0) return throwError(() => e);
        this.red.markOffline();
        return enEquipo();
      }));
    }));
  }

  private async encolarJson(tipo: string, body: Record<string, any>): Promise<string> {
    const numero_documento = String(body['numero_documento']).trim();
    const op_id = crypto.randomUUID();
    await this.sync.encolar({
      op_id, tipo, caso_id: await casoIdDeDocumento(numero_documento), payload: body,
      vista: {
        conjunto: 'casos', entidad: ENTIDAD_PENDIENTE, id: op_id, accion: 'upsert',
        datos: { tipo, numero_documento, proceso_id: body['proceso_id'] ?? null, cambios: body },
      },
    });
    return op_id;
  }

  /** `updateProcesoByDocumento`: `directo` es la llamada de siempre, `body` ya va normalizado. */
  proceso<T>(body: Record<string, any>, directo: (c: HttpContext) => Observable<T>): Observable<T> {
    return this.enrutar(clasificarProceso(body), tipo => this.encolarJson(tipo, body), directo);
  }

  candidato<T>(body: Record<string, any>, directo: (c: HttpContext) => Observable<T>): Observable<T> {
    return this.enrutar(clasificarCandidato(body), tipo => this.encolarJson(tipo, body), directo);
  }

  /** Firma, huella y foto. El consentimiento ya viene sellado en `meta` con la hora en que se aceptó. */
  biometria<T>(
    tipo: TipoBiometria, cedula: string, archivo: File, meta: Record<string, string | undefined> | undefined,
    directo: (c: HttpContext) => Observable<T>,
  ): Observable<T> {
    return this.enrutar(null, async () => {
      const definidos = Object.fromEntries(Object.entries(meta ?? {}).filter(([, v]) => v != null)) as Record<string, string>;
      const c = await this.injector.get(CapturaBiometricaService).registrar({
        casoId: await casoIdDeDocumento(cedula), cedula, tipo, mime: archivo.type || 'image/png',
        bytes: new Uint8Array(await archivo.arrayBuffer()), meta: definidos,
      });
      return c.opId;
    }, directo);
  }

  /** I5: lo que sube son los mismos bytes que se guardaron aquí. */
  documento<T>(d: DocumentoContratacion, directo: (c: HttpContext) => Observable<T>): Observable<T> {
    return this.enrutar(null, async () => {
      const { documento } = await this.injector.get(DocumentoOfflineService).persistirUnaVez({
        casoId: await casoIdDeDocumento(d.cedula), cedula: d.cedula, titulo: d.titulo, fileName: d.fileName,
        plantillaVersion: 'carga-manual', motor: 'pdf-lib', bytes: new Uint8Array(await d.archivo.arrayBuffer()),
        meta: {
          owner_id: d.owner_id, type_id: String(d.type_id), mime: d.mime,
          ...(d.contract_number ? { contract_number: d.contract_number } : {}),
          ...(d.proceso_id ? { proceso_id: d.proceso_id } : {}),
          ...(d.tipo_documento ? { tipo_documento: d.tipo_documento } : {}),
        },
      });
      return documento.opId;
    }, directo);
  }

  private async pendientesDe(documento: string): Promise<PendienteContratacion[]> {
    const filas = await this.sync.consultar({ conjunto: 'casos', entidad: ENTIDAD_PENDIENTE });
    return filas
      .filter(f => f._local && f._local.estado !== 'CONFIRMADA' && f['numero_documento'] === documento)
      .map(f => ({ tipo: f['tipo'], numero_documento: f['numero_documento'], proceso_id: f['proceso_id'], cambios: f['cambios'] ?? {} }));
  }

  /**
   * Búsqueda: con red, la respuesta del servidor más lo que falta subir. Sin red, el almacén local y
   * la caché de siempre (`red$` la sirve por el interceptor, incluida su clave sin tipo). Si no hay
   * nada de ninguno de los dos, sigue el error original.
   */
  leerCandidato<T>(documento: string, tipoDoc: string | null | undefined, red$: Observable<T>): Observable<T> {
    if (!esAppInstalada()) return red$;
    const doc = String(documento ?? '').trim();
    return defer(() => from(this.sync.iniciar())).pipe(switchMap(() => {
      if (!this.sync.activo()) return red$;
      if (this.red.isOnline) {
        return red$.pipe(switchMap(r => from(this.pendientesDe(doc).catch(() => [])).pipe(
          map(p => (p.length ? fusionarCandidato(r, [], [], p) : r) as T),
        )));
      }
      return red$.pipe(
        map(c => ({ c, err: null as unknown })),
        catchError(err => of({ c: null, err })),
        switchMap(({ c, err }) => from(this.leerLocal(doc, tipoDoc, c)).pipe(switchMap(fusion => {
          if (fusion != null) return of(fusion as T);
          return err ? throwError(() => err) : of(c as T);
        }))),
      );
    }));
  }

  private async leerLocal(doc: string, tipoDoc: string | null | undefined, cache: unknown): Promise<unknown> {
    const delDoc = (f: any) => String(f?.numero_documento ?? '').trim() === doc;
    const porTipo = (f: any[]) => {
      // El selector arranca en CC aunque la persona sea otra cosa: el tipo solo decide entre duplicados.
      const exactos = tipoDoc ? f.filter(x => (x.tipo_doc ?? x.ficha?.tipo_doc) === tipoDoc) : [];
      return exactos.length ? exactos : f;
    };
    try {
      const [fichas, procesos, pendientes] = await Promise.all([
        this.sync.consultar({ conjunto: 'casos', entidad: 'candidato' }),
        this.sync.consultar({ conjunto: 'casos', entidad: 'proceso' }),
        this.pendientesDe(doc),
      ]);
      return fusionarCandidato(cache ?? null, porTipo(fichas.filter(delDoc)), porTipo(procesos.filter(p => delDoc(p['ficha']))), pendientes);
    } catch (e) {
      console.warn('[contratacion-offline] sin lectura local', e);
      return cache;
    }
  }

  /** Lo capturado aquí que aún no sube, para pintarlo en la pantalla. */
  async biometriaEnEquipo(cedula: string): Promise<Partial<Record<TipoBiometria, string>>> {
    if (!esAppInstalada()) return {};
    const salida: Partial<Record<TipoBiometria, string>> = {};
    try {
      const capturas = this.injector.get(CapturaBiometricaService);
      for (const tipo of ['firma', 'huella', 'foto'] as TipoBiometria[]) {
        const c = await capturas.vigente(cedula, tipo);
        if (c?.estado === 'EN_EQUIPO') salida[tipo] = await capturas.comoDataUrl(c);
      }
    } catch (e) {
      console.warn('[contratacion-offline] sin biometría local', e);
    }
    return salida;
  }
}
