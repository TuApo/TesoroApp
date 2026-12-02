/** JSON canónico: claves ordenadas y sin espacios. El hash_payload se calcula siempre sobre esto. */
export function jsonCanonico(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return `[${v.map(x => jsonCanonico(x === undefined ? null : x)).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const claves = Object.keys(o).filter(k => o[k] !== undefined).sort();
    return `{${claves.map(k => `${JSON.stringify(k)}:${jsonCanonico(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export async function sha256Hex(datos: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', datos as BufferSource);
  return Array.from(new Uint8Array(h)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export function hashPayload(payload: unknown): Promise<string> {
  return sha256Hex(new TextEncoder().encode(jsonCanonico(payload)));
}

/** Cambia ids locales por reales en los VALORES de un payload. Devuelve el mismo objeto si no hubo cambios. */
export function reescribirIds<T>(v: T, mapa: Record<string, string>): T {
  if (typeof v === 'string') return (Object.prototype.hasOwnProperty.call(mapa, v) ? mapa[v] : v) as unknown as T;
  if (Array.isArray(v)) {
    const nuevo = v.map(x => reescribirIds(x, mapa));
    return nuevo.some((x, i) => x !== v[i]) ? nuevo as unknown as T : v;
  }
  if (v && typeof v === 'object') {
    let cambio = false;
    const salida: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const n = reescribirIds(x, mapa);
      if (n !== x) cambio = true;
      salida[k] = n;
    }
    return cambio ? salida as T : v;
  }
  return v;
}

export function aBase64(b: Uint8Array): string {
  let s = '';
  const paso = 0x8000;
  for (let i = 0; i < b.length; i += paso) s += String.fromCharCode(...b.subarray(i, i + paso));
  return btoa(s);
}

export function deBase64(t: string): Uint8Array {
  const bin = atob(t);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

/** Espera exponencial con techo de 30 min; `azar` en [0,1) evita que toda una oficina reintente a la vez. */
export function esperaBackoff(intentos: number, azar = 0.5): number {
  const base = Math.min(30 * 60_000, 5_000 * 2 ** Math.max(0, intentos - 1));
  return Math.round(base * (0.75 + azar * 0.5));
}

/** Serializa trabajos asíncronos: el siguiente arranca cuando termina el anterior, falle o no. */
export class ColaSerial {
  private cola: Promise<unknown> = Promise.resolve();

  correr<T>(trabajo: () => Promise<T>): Promise<T> {
    const r = this.cola.then(trabajo, trabajo);
    this.cola = r.catch(() => undefined);
    return r;
  }
}
