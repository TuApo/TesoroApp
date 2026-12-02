/**
 * IndexedDB propia de los documentos sin red. Separada de `tuapo-offline` (cola vieja) y
 * del motor de sync: «Limpiar caché» y el logout no la conocen, y aquí no hay ninguna
 * ruta que borre algo sin estado confirmado (I1).
 */
const BD = 'tuapo-documentos';
const VERSION = 1;

export const ALMACENES = {
  meta: 'meta', assets: 'assets', casos: 'casos', archivos: 'archivos', documentos: 'documentos', capturas: 'capturas',
} as const;
export type Almacen = (typeof ALMACENES)[keyof typeof ALMACENES];

let conexion: Promise<IDBDatabase> | null = null;

export function abrirBd(): Promise<IDBDatabase> {
  conexion ??= new Promise<IDBDatabase>((ok, mal) => {
    const r = indexedDB.open(BD, VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const s of Object.values(ALMACENES)) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
      r.transaction!.objectStore(ALMACENES.documentos).createIndex('caso', 'casoId');
      r.transaction!.objectStore(ALMACENES.capturas).createIndex('cedula', 'cedula');
    };
    r.onsuccess = () => {
      r.result.onclose = () => { conexion = null; };
      ok(r.result);
    };
    r.onerror = () => { conexion = null; mal(r.error); };
  });
  return conexion;
}

function pedir<T>(s: Almacen, modo: IDBTransactionMode, f: (o: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return abrirBd().then((db) => new Promise<T>((ok, mal) => {
    const t = db.transaction(s, modo);
    const r = f(t.objectStore(s));
    // Se resuelve al terminar la transacción: antes de eso la escritura aún puede abortarse.
    t.oncomplete = () => ok(r.result);
    t.onerror = t.onabort = () => mal(t.error ?? r.error);
  }));
}

export const leer = <T>(s: Almacen, k: IDBValidKey) => pedir<T | undefined>(s, 'readonly', (o) => o.get(k));
export const guardar = (s: Almacen, k: IDBValidKey, v: unknown) => pedir(s, 'readwrite', (o) => o.put(v, k));
export const borrar = (s: Almacen, k: IDBValidKey) => pedir(s, 'readwrite', (o) => o.delete(k));
export const claves = (s: Almacen) => pedir<IDBValidKey[]>(s, 'readonly', (o) => o.getAllKeys());
export const todos = <T>(s: Almacen) => pedir<T[]>(s, 'readonly', (o) => o.getAll());
export const porIndice = <T>(s: Almacen, i: string, k: IDBValidKey) =>
  pedir<T[]>(s, 'readonly', (o) => o.index(i).getAll(k));

/** sha-256 en hexadecimal, el formato de `PUT /sync/archivos/{sha256}`. */
export async function sha256Hex(b: Uint8Array): Promise<string> {
  const copia = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', copia));
  return [...h].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function uuid(): string {
  return crypto.randomUUID();
}

export function deDataUri(s: string): Uint8Array {
  const bin = atob(s.substring(s.indexOf(',') + 1));
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
