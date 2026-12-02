import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '@/environments/environment';
import { ALMACENES, borrar, claves, deDataUri, guardar, leer, sha256Hex } from '../bd-local';
import { CampoEps, PlantillaEps, TemporalEps } from '../motor-eps/modelo';

export interface EntradaAsset {
  ruta: string; sha256: string; bytes: number;
  grupo: 'docs' | 'logos' | 'firmas' | 'fuentes' | 'mediapipe' | 'eps';
  /** Opcional = mejora, no bloquea generar documentos. Cuenta aparte en la completitud. */
  opcional?: boolean;
}

export interface Manifiesto { version: string; generado: string; entradas: EntradaAsset[] }

/** El paquete EPS: datos de las plantillas, con cada binario referido por ruta del almacén. */
export interface PaqueteEps {
  version: string;
  plantillas: (PlantillaEps & { paginas: { numero: number; tamano: string; ruta: string | null }[] })[];
  temporales: TemporalEps[];
  fuentes: Record<number, string>;
}

export interface EstadoAssets {
  version: string | null; total: number; presentes: number; faltanObligatorios: string[]; bytes: number;
}

export type ResultadoSincronizar =
  | { estado: 'al-dia' | 'actualizado'; version: string; descargados: number; bytes: number }
  | { estado: 'sin-espacio'; requerido: number; disponible: number }
  | { estado: 'incompleto'; fallidos: string[] }
  | { estado: 'sin-red' };

const ACTUAL = 'manifiesto-actual';
const EPS = 'eps-paquete';
const BASE_EPS = () => `${environment.apiUrl}/gestion_afiliaciones`;
/** Margen para no llenar el disco a lo pendiente: se deja de descargar antes, nunca se borra (I1). */
const RESERVA_BYTES = 200 * 1024 * 1024;

/** `Docs/Ficha social.pdf`, `./Docs/x`, `/Docs/x` y la URL absoluta del mismo origen son lo mismo. */
export function normalizarRuta(url: string): string {
  let r = url;
  try {
    const u = new URL(url, typeof document !== 'undefined' ? document.baseURI : 'http://x/');
    if (typeof location !== 'undefined' && u.origin === location.origin || u.protocol === 'file:') r = u.pathname;
    else if (/^[a-z]+:/i.test(url)) return url;
  } catch { /* relativa rara: se limpia tal cual */ }
  try { r = decodeURIComponent(r); } catch { /* conserva el original */ }
  const m = /(?:^|\/)((?:Docs|logos|firma|fonts|mediapipe)\/.*)$/.exec(r);
  return m ? m[1] : r.replace(/^\.?\/+/, '');
}

/**
 * Assets de los documentos, direccionados por contenido: el binario se guarda bajo su sha y
 * el manifiesto dice qué ruta apunta a cuál. Cambiar de versión es un solo `put` del
 * manifiesto, después de tener y verificar todos los binarios: un corte a media descarga
 * deja la versión anterior intacta. Lo que no está en el manifiesto vigente se limpia al final.
 */
@Injectable({ providedIn: 'root' })
export class AlmacenAssetsService {
  private readonly http = inject(HttpClient);
  private indice: Map<string, string> | null = null;

  private async mapa(): Promise<Map<string, string>> {
    if (this.indice) return this.indice;
    const m = await leer<Manifiesto>(ALMACENES.meta, ACTUAL);
    this.indice = new Map((m?.entradas ?? []).map((e) => [e.ruta, e.sha256]));
    return this.indice;
  }

  async leerRuta(url: string): Promise<Uint8Array | null> {
    const sha = (await this.mapa()).get(normalizarRuta(url));
    return sha ? this.leerSha(sha) : null;
  }

  async leerSha(sha: string): Promise<Uint8Array | null> {
    return (await leer<Uint8Array>(ALMACENES.assets, sha)) ?? null;
  }

  async estaEnManifiesto(url: string): Promise<boolean> {
    return (await this.mapa()).has(normalizarRuta(url));
  }

  async estado(): Promise<EstadoAssets> {
    const m = await leer<Manifiesto>(ALMACENES.meta, ACTUAL);
    const hay = new Set((await claves(ALMACENES.assets)).map(String));
    const entradas = m?.entradas ?? [];
    const presentes = entradas.filter((e) => hay.has(e.sha256));
    return {
      version: m?.version ?? null, total: entradas.length, presentes: presentes.length,
      faltanObligatorios: entradas.filter((e) => !e.opcional && !hay.has(e.sha256)).map((e) => e.ruta),
      bytes: presentes.reduce((s, e) => s + e.bytes, 0),
    };
  }

  /**
   * Trae el conjunto `documentos`. Sin `no-store`: la versión la decide el manifiesto y cada
   * binario se verifica por sha, así que la caché del navegador solo puede ahorrar bajada.
   * El manifiesto sí se revalida: es el único archivo que dice qué es lo vigente.
   */
  async sincronizar(incluirOpcionales = true): Promise<ResultadoSincronizar> {
    let manifiesto: Manifiesto;
    try {
      const r = await fetch('documentos-offline/manifiesto.json', { cache: 'no-cache' });
      if (!r.ok) return { estado: 'sin-red' };
      manifiesto = await r.json();
    } catch {
      return { estado: 'sin-red' };
    }
    const hay = new Set((await claves(ALMACENES.assets)).map(String));
    const faltan = manifiesto.entradas.filter((e) => !hay.has(e.sha256) && (incluirOpcionales || !e.opcional));
    const requerido = faltan.reduce((s, e) => s + e.bytes, 0);
    const est = await navigator.storage?.estimate?.();
    if (est?.quota != null && est.usage != null) {
      const disponible = est.quota - est.usage;
      if (disponible - requerido < RESERVA_BYTES) return { estado: 'sin-espacio', requerido, disponible };
    }
    const fallidos: string[] = [];
    for (const e of faltan) {
      try {
        const r = await fetch(encodeURI(e.ruta));
        if (!r.ok) throw new Error(String(r.status));
        const b = new Uint8Array(await r.arrayBuffer());
        if ((await sha256Hex(b)) !== e.sha256) throw new Error('sha distinto');
        await guardar(ALMACENES.assets, e.sha256, b);
      } catch {
        fallidos.push(e.ruta);
      }
    }
    if (fallidos.some((f) => !manifiesto.entradas.find((e) => e.ruta === f)?.opcional)) return { estado: 'incompleto', fallidos };
    const previo = await leer<Manifiesto>(ALMACENES.meta, ACTUAL);
    await guardar(ALMACENES.meta, ACTUAL, manifiesto);
    this.indice = null;
    await this.limpiar();
    return {
      estado: faltan.length || previo?.version !== manifiesto.version ? 'actualizado' : 'al-dia',
      version: manifiesto.version, descargados: faltan.length - fallidos.length, bytes: requerido,
    };
  }

  /** Baja plantillas, fondos, fuentes y temporales con los endpoints existentes de ms-hr. */
  async sincronizarEps(): Promise<PaqueteEps> {
    const get = <T>(p: string) => firstValueFrom(this.http.get<T>(`${BASE_EPS()}${p}`));
    const texto = (p: string) => firstValueFrom(this.http.get(`${BASE_EPS()}${p}`, { responseType: 'text' }));
    const guardarUri = async (uri: string): Promise<string> => {
      const b = deDataUri(uri);
      const sha = await sha256Hex(b);
      await guardar(ALMACENES.assets, sha, b);
      return sha;
    };

    const resumen = await get<{ id: number; activa: boolean }[]>('/plantillas');
    const plantillas: PaqueteEps['plantillas'] = [];
    const custom = new Set<number>();
    for (const { id, activa } of resumen) {
      const d: any = await get(`/plantillas/${id}`);
      const paginas: PaqueteEps['plantillas'][number]['paginas'] = [];
      // Las inactivas solo sirven para explicar el motivo: no se bajan sus escaneos.
      for (const p of activa ? d.paginas ?? [] : []) {
        const fondo = p.tieneImagen ?? p.tiene_imagen ? await texto(`/plantillas/${id}/paginas/${p.numero}/fondo`) : null;
        paginas.push({ numero: p.numero, tamano: p.tamano, ruta: fondo ? await guardarUri(fondo) : null });
      }
      for (const c of (d.campos ?? []) as CampoEps[]) {
        const m = /^custom:\s*(\d+)/.exec(c.fontFamily ?? '');
        if (m) custom.add(+m[1]);
      }
      plantillas.push({ ...d, tieneHtml: !!d.htmlContenido, paginas });
    }
    const fuentes: Record<number, string> = {};
    for (const id of custom) {
      fuentes[id] = await guardarUri(await texto(`/fuentes/${id}/archivo`));
    }
    const temporales = await get<TemporalEps[]>('/temporales');
    const paquete: PaqueteEps = {
      version: (await sha256Hex(new TextEncoder().encode(JSON.stringify({ plantillas, temporales, fuentes })))).slice(0, 16),
      plantillas, temporales, fuentes,
    };
    await guardar(ALMACENES.meta, EPS, paquete);
    return paquete;
  }

  paqueteEps(): Promise<PaqueteEps | undefined> {
    return leer<PaqueteEps>(ALMACENES.meta, EPS);
  }

  /** Un documento ya generado guarda sus bytes aparte: borrar un asset viejo no lo afecta. */
  private async limpiar(): Promise<void> {
    const m = await leer<Manifiesto>(ALMACENES.meta, ACTUAL);
    const eps = await this.paqueteEps();
    const vivos = new Set([
      ...(m?.entradas ?? []).map((e) => e.sha256),
      ...(eps?.plantillas ?? []).flatMap((p) => p.paginas.map((g) => g.ruta).filter(Boolean) as string[]),
      ...Object.values(eps?.fuentes ?? {}),
    ]);
    for (const k of await claves(ALMACENES.assets)) if (!vivos.has(String(k))) await borrar(ALMACENES.assets, k);
  }
}
