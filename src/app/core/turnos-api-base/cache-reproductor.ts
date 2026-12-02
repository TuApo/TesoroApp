import type { VistaPantalla } from '@/app/features/dashboard/submodule/turnos/service/turnos.service';

/**
 * Lo que un televisor conserva para seguir mostrando algo sin red.
 *
 * <p>La foto va en localStorage, y sin la cola: los turnos llevan nombres y una cola vieja engaña;
 * sin red se muestra vacía con aviso (§6.4). La media va en IndexedDB y no en Cache API, porque el
 * televisor abre el nodo por `http://<ip>:8787` y Cache API solo existe en contexto seguro.
 */

const CLAVE_REPRODUCTOR = 'tuapo.tv.reproductor_id';
const CLAVE_CODIGO = 'tuapo.tv.codigo';
const PREFIJO_FOTO = 'tuapo.tv.foto.';
const BD = 'tuapo-tv-media';
const ALMACEN = 'piezas';
const TOPE_TOTAL_BYTES = 1024 * 1024 * 1024;
const TOPE_PIEZA_BYTES = 300 * 1024 * 1024;
const REVALIDAR_MS = 24 * 60 * 60 * 1000;

interface PiezaGuardada { ruta: string; blob: Blob; guardado: number; }

function leer(clave: string): string | null {
  try { return localStorage.getItem(clave); } catch { return null; }
}
function escribir(clave: string, valor: string | null): void {
  try {
    if (valor === null) localStorage.removeItem(clave);
    else localStorage.setItem(clave, valor);
  } catch { /* modo privado o sin espacio: el televisor sigue, sin copia */ }
}

/** Identidad del reproductor. Si se borra, vuelve a pedir emparejamiento (§6.1). */
export function reproductorId(): string {
  // En la APK la identidad vive en un archivo: sobrevive a que se borre el almacenamiento del WebView.
  const nativo = (window as unknown as { ReproductorNativo?: { reproductorId?: () => string } }).ReproductorNativo?.reproductorId?.();
  if (nativo) return nativo;
  const previo = leer(CLAVE_REPRODUCTOR);
  if (previo) return previo;
  const nuevo = (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
    ? crypto.randomUUID()
    : `r${Date.now()}${Math.random().toString(16).slice(2, 10)}`;
  escribir(CLAVE_REPRODUCTOR, nuevo);
  return nuevo;
}

export function codigoAsignado(): string | null { return leer(CLAVE_CODIGO); }
export function guardarCodigoAsignado(codigo: string | null): void { escribir(CLAVE_CODIGO, codigo); }

export function guardarFoto(codigo: string, vista: VistaPantalla): void {
  escribir(PREFIJO_FOTO + codigo, JSON.stringify({ ...vista, en_curso: [], en_espera: [] }));
}

export function leerFoto(codigo: string): VistaPantalla | null {
  const crudo = leer(PREFIJO_FOTO + codigo);
  if (!crudo) return null;
  try { return JSON.parse(crudo) as VistaPantalla; } catch { return null; }
}

function abrirBd(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(BD, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ALMACEN, { keyPath: 'ruta' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function todas(bd: IDBDatabase): Promise<PiezaGuardada[]> {
  return new Promise((resolve, reject) => {
    const r = bd.transaction(ALMACEN).objectStore(ALMACEN).getAll();
    r.onsuccess = () => resolve(r.result as PiezaGuardada[]);
    r.onerror = () => reject(r.error);
  });
}

function aplicar(bd: IDBDatabase, op: (s: IDBObjectStore) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = bd.transaction(ALMACEN, 'readwrite');
    op(t.objectStore(ALMACEN));
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export interface ResultadoPrecarga { faltan: number; }

/**
 * Deja en el equipo la media asignada, una pieza a la vez para no saturar la red de la oficina.
 * `alListo` recibe cada pieza disponible para que se use en local. Lo que ya no se usa se borra, y
 * lo que excede el tope cuenta como faltante en vez de bajarse a medias.
 */
export async function precargarMedia(
  rutas: string[],
  aUrl: (ruta: string) => string,
  alListo: (ruta: string, blob: Blob) => void,
): Promise<ResultadoPrecarga> {
  const unicas = [...new Set(rutas)];
  let bd: IDBDatabase;
  try { bd = await abrirBd(); } catch { return { faltan: unicas.length }; }
  try {
    const guardadas = new Map((await todas(bd)).map(p => [p.ruta, p]));
    for (const ruta of guardadas.keys()) {
      if (!unicas.includes(ruta)) { await aplicar(bd, s => s.delete(ruta)); guardadas.delete(ruta); }
    }
    let total = [...guardadas.values()].reduce((n, p) => n + p.blob.size, 0);
    let faltan = 0;
    for (const ruta of unicas) {
      const previa = guardadas.get(ruta);
      if (previa) alListo(ruta, previa.blob);
      if (previa && Date.now() - previa.guardado < REVALIDAR_MS) continue;
      try {
        const r = await fetch(aUrl(ruta));
        if (!r.ok) throw new Error(`media ${r.status}`);
        const blob = await r.blob();
        const sinPrevia = total - (previa?.blob.size ?? 0);
        if (blob.size > TOPE_PIEZA_BYTES || sinPrevia + blob.size > TOPE_TOTAL_BYTES) {
          if (!previa) faltan++;
          continue;
        }
        await aplicar(bd, s => s.put({ ruta, blob, guardado: Date.now() } satisfies PiezaGuardada));
        total = sinPrevia + blob.size;
        alListo(ruta, blob);
      } catch {
        // Sin red la copia anterior sigue valiendo; sin copia, la pieza falta.
        if (!previa) faltan++;
      }
    }
    return { faltan };
  } finally {
    bd.close();
  }
}
