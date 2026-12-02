import { aBase64, deBase64 } from '../sync.util';

/** Cifrado en reposo (I7). `aad` ata cada sello a su ruta: un archivo copiado a otra no se abre. */
export interface CifradorSync {
  cifrar(claro: Uint8Array, aad: string): Promise<string>;
  /** Lanza si la llave no está o el contenido fue alterado. */
  descifrar(sello: string, aad: string): Promise<Uint8Array>;
}

const BD = 'tuapo-sync-llave';
const TIENDA = 'llaves';

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((ok, mal) => { r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); });
}

/**
 * Llave AES-256 NO extraíble en una base IndexedDB propia. No se reutiliza la de `DeviceKeyService`:
 * esa se destruye al restablecer el acceso rápido y dejaría ilegible lo pendiente.
 *
 * Nunca se reemplaza una llave: si la vigente desapareció se crea otra con `kid` nuevo, de modo que
 * lo sellado con la vieja se reporta como ilegible y se conserva, en vez de sobrescribirse.
 */
export class CifradorWebCrypto implements CifradorSync {
  private vigente: Promise<{ kid: string; llave: CryptoKey }> | null = null;

  constructor(private readonly nombreBd = BD) {}

  private abrirBd(): Promise<IDBDatabase> {
    return new Promise((ok, mal) => {
      const r = indexedDB.open(this.nombreBd, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(TIENDA);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => mal(r.error);
    });
  }

  private llaveVigente(): Promise<{ kid: string; llave: CryptoKey }> {
    this.vigente ??= (async () => {
      const bd = await this.abrirBd();
      const kid = await req(bd.transaction(TIENDA).objectStore(TIENDA).get('vigente')) as string | undefined;
      if (kid) {
        const llave = await req(bd.transaction(TIENDA).objectStore(TIENDA).get(kid)) as CryptoKey | undefined;
        if (llave) return { kid, llave };
      }
      const nueva = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      const nuevoKid = crypto.randomUUID().slice(0, 8);
      const t = bd.transaction(TIENDA, 'readwrite');
      t.objectStore(TIENDA).put(nueva, nuevoKid);
      t.objectStore(TIENDA).put(nuevoKid, 'vigente');
      await new Promise<void>((ok, mal) => { t.oncomplete = () => ok(); t.onerror = () => mal(t.error); });
      return { kid: nuevoKid, llave: nueva };
    })();
    this.vigente.catch(() => { this.vigente = null; });
    return this.vigente;
  }

  async cifrar(claro: Uint8Array, aad: string): Promise<string> {
    const { kid, llave } = await this.llaveVigente();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) }, llave, claro as BufferSource,
    );
    return `v1.${kid}.${aBase64(iv)}.${aBase64(new Uint8Array(ct))}`;
  }

  async descifrar(sello: string, aad: string): Promise<Uint8Array> {
    const [v, kid, iv, ct] = sello.split('.');
    if (v !== 'v1' || !ct) throw new Error('Sello con formato desconocido');
    const bd = await this.abrirBd();
    const llave = await req(bd.transaction(TIENDA).objectStore(TIENDA).get(kid)) as CryptoKey | undefined;
    if (!llave) throw new Error(`Falta la llave ${kid} en este equipo`);
    const claro = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: deBase64(iv) as BufferSource, additionalData: new TextEncoder().encode(aad) },
      llave, deBase64(ct) as BufferSource,
    );
    return new Uint8Array(claro);
  }
}
