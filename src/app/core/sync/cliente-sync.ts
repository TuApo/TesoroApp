import { environment } from '../../../environments/environment';
import { tokenParaUsar } from '../security/renovacion-token';
import { ErrorSync, Manifiesto, OperacionEnvio, PaginaCambios, ResultadoOperacion } from './sync.modelos';

export interface EstadoArchivoServidor {
  completo: boolean;
  /** Bytes que el servidor ya tiene; de aquí se reanuda. */
  recibidos: number;
}

/** El servidor visto por el motor. `ErrorSync.status` 0 significa sin red. */
export interface ClienteServidorSync {
  registrarDispositivo(d: { dispositivo_id: string; plataforma: string; app_version: string }): Promise<void>;
  manifiesto(): Promise<Manifiesto>;
  cambios(conjunto: string, cursor: string | null, limite: number): Promise<PaginaCambios>;
  enviarOperaciones(ops: OperacionEnvio[]): Promise<ResultadoOperacion[]>;
  estadoArchivo(sha256: string): Promise<EstadoArchivoServidor>;
  /** Devuelve true cuando el servidor verificó el sha256 completo. */
  subirTramo(sha256: string, tramo: Uint8Array, inicio: number, total: number): Promise<boolean>;
  bajarArchivo(sha256: string): Promise<Uint8Array>;
}

const BASE = `${environment.apiUrl}/api/v1/sync`;

/**
 * Va con `fetch` a propósito: el interceptor offline encola las escrituras fallidas y devuelve un 200
 * falso. Aquí eso daría por confirmado lo que no llegó, y este motor ya es la cola.
 */
export class ClienteHttpSync implements ClienteServidorSync {
  private async pedir(ruta: string, init: RequestInit = {}): Promise<Response> {
    const token = await tokenParaUsar();
    if (!token) throw new ErrorSync(401, 'Sin sesión');
    let r: Response;
    try {
      r = await fetch(`${BASE}${ruta}`, {
        ...init,
        headers: { Authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}`, ...(init.headers ?? {}) },
      });
    } catch (e) {
      throw new ErrorSync(0, `Sin red: ${(e as Error)?.message ?? e}`);
    }
    return r;
  }

  private async exigir(r: Response): Promise<Response> {
    if (r.ok) return r;
    let cuerpo: any = null;
    try { cuerpo = await r.clone().json(); } catch { /* sin cuerpo JSON */ }
    throw new ErrorSync(r.status, cuerpo?.mensaje ?? cuerpo?.message ?? `HTTP ${r.status}`, cuerpo);
  }

  private json(body: unknown): RequestInit {
    return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  }

  async registrarDispositivo(d: { dispositivo_id: string; plataforma: string; app_version: string }): Promise<void> {
    await this.exigir(await this.pedir('/dispositivos', this.json(d)));
  }

  async manifiesto(): Promise<Manifiesto> {
    const m = await (await this.exigir(await this.pedir('/manifiesto'))).json();
    return {
      ...m,
      conjuntos: (m?.conjuntos ?? []).map((c: any) => ({ ...c, nombre: c.nombre ?? c.conjunto })),
    };
  }

  async cambios(conjunto: string, cursor: string | null, limite: number): Promise<PaginaCambios> {
    const q = new URLSearchParams({ conjunto, limite: String(limite) });
    if (cursor) q.set('cursor', cursor);
    return (await this.exigir(await this.pedir(`/cambios?${q}`))).json();
  }

  async enviarOperaciones(ops: OperacionEnvio[]): Promise<ResultadoOperacion[]> {
    const r = await (await this.exigir(await this.pedir('/operaciones', this.json({ operaciones: ops })))).json();
    return r?.resultados ?? [];
  }

  async estadoArchivo(sha256: string): Promise<EstadoArchivoServidor> {
    const e = await (await this.exigir(await this.pedir(`/archivos/${sha256}`))).json();
    return { completo: e?.estado === 'CONFIRMADO', recibidos: Number(e?.bytes_recibidos) || 0 };
  }

  async subirTramo(sha256: string, tramo: Uint8Array, inicio: number, total: number): Promise<boolean> {
    const r = await this.pedir(`/archivos/${sha256}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Range': `bytes ${inicio}-${inicio + tramo.length - 1}/${total}`,
      },
      body: tramo as BodyInit,
    });
    const e = await (await this.exigir(r)).json();
    return e?.estado === 'CONFIRMADO';
  }

  async bajarArchivo(sha256: string): Promise<Uint8Array> {
    return new Uint8Array(await (await this.exigir(await this.pedir(`/archivos/${sha256}/contenido`))).arrayBuffer());
  }
}
