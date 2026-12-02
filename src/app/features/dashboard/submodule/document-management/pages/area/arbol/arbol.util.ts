import type { TipoNodo } from './arbol.service';

export interface FilaArbol { tipo: TipoNodo; nivel: number; tieneHijos: boolean; }

/**
 * Aplana la jerarquía respetando lo plegado. Un tipo cuyo padre no llegó (inactivo u oculto) va a la raíz, y
 * un ciclo en los datos no cuelga la pantalla.
 */
export function aplanar(tipos: TipoNodo[], plegados: ReadonlySet<number>, filtro: string): FilaArbol[] {
  const ids = new Set(tipos.map(t => t.id));
  const hijos = new Map<number | null, TipoNodo[]>();
  for (const t of tipos) {
    const p = t.padreId != null && ids.has(t.padreId) && t.padreId !== t.id ? t.padreId : null;
    hijos.set(p, [...(hijos.get(p) ?? []), t]);
  }
  const q = filtro.trim().toLowerCase();
  if (q) {
    return tipos.filter(t => t.nombre.toLowerCase().includes(q) || (t.codigo ?? '').toLowerCase().includes(q))
      .map(tipo => ({ tipo, nivel: 0, tieneHijos: false }));
  }
  const out: FilaArbol[] = [];
  const vistos = new Set<number>();
  const andar = (padre: number | null, nivel: number) => {
    for (const t of hijos.get(padre) ?? []) {
      if (vistos.has(t.id)) continue;
      vistos.add(t.id);
      const tieneHijos = (hijos.get(t.id) ?? []).length > 0;
      out.push({ tipo: t, nivel, tieneHijos });
      if (!plegados.has(t.id)) andar(t.id, nivel + 1);
    }
  };
  andar(null, 0);
  return out;
}
