/**
 * Archivos que la app guarda para trabajar sin señal (selfies, audios de radio, fotos, firmas y
 * adjuntos de formularios) y paquetes JSON grandes (personal, formularios).
 *
 * En el APK van a la carpeta PRIVADA de la app (`Directory.Data`, Filesystem de Capacitor):
 * no los ve la galería ni otras apps, no se borran al limpiar la caché del navegador interno y
 * solo desaparecen al desinstalar o con «Borrar datos». En web caen a IndexedDB.
 *
 * Todo cuelga de `tuapo/<usuario>/…`: un teléfono compartido no mezcla a dos personas.
 */

import { esNativo } from './nativo';

const RAIZ = 'tuapo';

let idb: Promise<IDBDatabase> | null = null;

function web(): Promise<IDBDatabase> {
  idb ??= new Promise((ok, mal) => {
    const r = indexedDB.open('tuapo-archivos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('archivos');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { idb = null; mal(r.error); };
  });
  return idb;
}

async function webOp<T>(modo: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await web();
  return new Promise((ok, mal) => {
    const r = f(d.transaction('archivos', modo).objectStore('archivos'));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
  });
}

function ruta(usuario: string, rel: string): string {
  return `${RAIZ}/${usuario || 'anonimo'}/${rel.replace(/^\/+/, '')}`;
}

function aBase64(b: Blob): Promise<string> {
  return new Promise((ok, mal) => {
    const fr = new FileReader();
    fr.onloadend = () => ok(String(fr.result).replace(/^data:[^;]*;base64,/, ''));
    fr.onerror = () => mal(fr.error);
    fr.readAsDataURL(b);
  });
}

function deBase64(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type: mime });
}

export const ArchivosNativos = {
  /** Guarda un archivo; devuelve la ruta relativa con la que se vuelve a leer. */
  async guardar(usuario: string, rel: string, b: Blob): Promise<string> {
    const p = ruta(usuario, rel);
    if (esNativo()) {
      const { Filesystem, Directory } = await import('@capacitor/filesystem');
      await Filesystem.writeFile({ path: p, data: await aBase64(b), directory: Directory.Data, recursive: true });
      await Filesystem.writeFile({ path: `${p}.mime`, data: b.type || 'application/octet-stream', directory: Directory.Data, encoding: 'utf8' as any });
    } else {
      await webOp('readwrite', s => s.put(b, p));
    }
    return rel;
  },

  async leer(usuario: string, rel: string): Promise<Blob | null> {
    const p = ruta(usuario, rel);
    try {
      if (esNativo()) {
        const { Filesystem, Directory } = await import('@capacitor/filesystem');
        const [d, m] = await Promise.all([
          Filesystem.readFile({ path: p, directory: Directory.Data }),
          Filesystem.readFile({ path: `${p}.mime`, directory: Directory.Data, encoding: 'utf8' as any }).catch(() => ({ data: 'application/octet-stream' })),
        ]);
        return deBase64(String(d.data), String(m.data));
      }
      return ((await webOp('readonly', s => s.get(p))) as Blob) ?? null;
    } catch {
      return null;
    }
  },

  async borrar(usuario: string, rel: string): Promise<void> {
    const p = ruta(usuario, rel);
    try {
      if (esNativo()) {
        const { Filesystem, Directory } = await import('@capacitor/filesystem');
        await Filesystem.deleteFile({ path: p, directory: Directory.Data }).catch(() => undefined);
        await Filesystem.deleteFile({ path: `${p}.mime`, directory: Directory.Data }).catch(() => undefined);
      } else {
        await webOp('readwrite', s => s.delete(p));
      }
    } catch { /* ya no estaba */ }
  },

  /**
   * Escritura atómica: Filesystem.writeFile no lo es, y un apagón a mitad de la escritura dejaba
   * `pendientes.json` truncado. Se escribe aparte, se guarda copia de lo vigente y se renombra;
   * `leerJsonEstado` recupera de la copia si el principal quedó mal.
   */
  async guardarJson(usuario: string, rel: string, v: unknown): Promise<void> {
    const texto = JSON.stringify(v);
    const p = ruta(usuario, rel);
    if (esNativo()) {
      const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
      await Filesystem.writeFile({ path: `${p}.tmp`, data: texto, directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
      await Filesystem.copy({ from: p, to: `${p}.bak`, directory: Directory.Data, toDirectory: Directory.Data }).catch(() => undefined);
      await Filesystem.rename({ from: `${p}.tmp`, to: p, directory: Directory.Data, toDirectory: Directory.Data });
    } else {
      await webOp('readwrite', s => s.put(texto, p));
    }
  },

  async leerJson<T>(usuario: string, rel: string): Promise<T | null> {
    return (await ArchivosNativos.leerJsonEstado<T>(usuario, rel)).valor;
  },

  /** Como leerJson, pero distingue «no existe» de «existe y no se puede leer». */
  async leerJsonEstado<T>(usuario: string, rel: string): Promise<{ estado: 'ok' | 'ausente' | 'corrupto'; valor: T | null }> {
    const p = ruta(usuario, rel);
    if (!esNativo()) {
      try {
        const t = await webOp('readonly', s => s.get(p));
        if (typeof t !== 'string') return { estado: 'ausente', valor: null };
        return { estado: 'ok', valor: JSON.parse(t) as T };
      } catch { return { estado: 'corrupto', valor: null }; }
    }
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    let hayArchivo = false;
    // `.tmp` primero solo si falta el principal: es la escritura que quedó a medias del rename.
    for (const c of [p, `${p}.tmp`, `${p}.bak`]) {
      let texto: string;
      try {
        texto = String((await Filesystem.readFile({ path: c, directory: Directory.Data, encoding: Encoding.UTF8 })).data);
      } catch { continue; }
      hayArchivo = true;
      try { return { estado: 'ok', valor: JSON.parse(texto) as T }; } catch { /* se prueba la siguiente */ }
    }
    return { estado: hayArchivo ? 'corrupto' : 'ausente', valor: null };
  },

  /** Copias apartadas por `apartarCorrupto` que siguen en el equipo: se cuentan como pendientes (I1). */
  async listarApartados(usuario: string, rel: string): Promise<string[]> {
    const p = ruta(usuario, rel);
    const prefijo = `${p}.corrupto-`;
    try {
      if (esNativo()) {
        const { Filesystem, Directory } = await import('@capacitor/filesystem');
        const dir = p.slice(0, p.lastIndexOf('/'));
        const nombre = prefijo.slice(dir.length + 1);
        const r = await Filesystem.readdir({ path: dir, directory: Directory.Data });
        return r.files.map(f => (typeof f === 'string' ? f : f.name)).filter(n => n.startsWith(nombre));
      }
      const claves = await webOp('readonly', s => s.getAllKeys());
      return claves.map(String).filter(k => k.startsWith(prefijo));
    } catch {
      return [];
    }
  },

  /** Aparta un JSON ilegible en vez de sobrescribirlo: puede tener envíos recuperables a mano. */
  async apartarCorrupto(usuario: string, rel: string): Promise<void> {
    const p = ruta(usuario, rel);
    const destino = `${p}.corrupto-${Date.now()}`;
    if (esNativo()) {
      const { Filesystem, Directory } = await import('@capacitor/filesystem');
      await Filesystem.rename({ from: p, to: destino, directory: Directory.Data, toDirectory: Directory.Data }).catch(() => undefined);
    } else {
      const t = await webOp('readonly', s => s.get(p));
      await webOp('readwrite', s => s.put(t, destino));
    }
  },
};
