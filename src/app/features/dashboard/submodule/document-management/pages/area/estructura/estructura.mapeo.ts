/** De la lista plana del backend al árbol y a las cifras de retención. Sin Angular, para probarlo solo. */
import { DocumentTypeNode, TipoFila } from './estructura.service';

/**
 * Arma el árbol. Un padre que no existe o un ciclo no pueden dejar tipos fuera de la vista:
 * esos quedan como raíz. Hermanos por nombre.
 */
export function armarArbol(filas: readonly TipoFila[]): DocumentTypeNode[] {
  const nodos = new Map<number, DocumentTypeNode>();
  for (const f of filas) nodos.set(f.id, aNodo(f));
  const raices: DocumentTypeNode[] = [];
  for (const f of filas) {
    const n = nodos.get(f.id)!;
    const padre = f.parentId == null ? undefined : nodos.get(f.parentId);
    if (padre && !enCiclo(f.id, filas)) padre.subtypes.push(n);
    else { n.parent_id = padre ? n.parent_id : null; raices.push(n); }
  }
  const ordenar = (ns: DocumentTypeNode[]) => {
    ns.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    ns.forEach(n => ordenar(n.subtypes));
  };
  ordenar(raices);
  return raices;
}

function enCiclo(id: number, filas: readonly TipoFila[]): boolean {
  const padres = new Map(filas.map(f => [f.id, f.parentId]));
  const vistos = new Set<number>([id]);
  let actual = padres.get(id) ?? null;
  while (actual != null) {
    if (vistos.has(actual)) return actual === id;
    vistos.add(actual);
    actual = padres.get(actual) ?? null;
  }
  return false;
}

function aNodo(f: TipoFila): DocumentTypeNode {
  return {
    id: f.id, code: f.codigo ?? f.name, name: f.name, nombre_base: f.nombreBase, codigo: f.codigo, parent_id: f.parentId,
    estado: f.estado, collection_mode: f.collectionMode, slot_count: f.slotCount, retention_days: f.retentionDays, skip_ocr: f.skipOcr,
    documentos: f.documentos, referencias: f.referencias, fuente: f.fuente, renewal_config: f.renovacion,
    acceptance_conditions: f.condiciones, is_required: f.exigido, subtypes: [],
  };
}

/** 0 = «Sin plazo definido»; años o meses exactos en palabras; el resto, en días. */
export function textoPlazo(dias: number | null | undefined): string {
  const d = Number(dias) || 0;
  if (d <= 0) return 'Sin plazo definido';
  if (d % 365 === 0) { const a = d / 365; return a === 1 ? '1 año' : `${a} años`; }
  if (d % 30 === 0) { const m = d / 30; return m === 1 ? '1 mes' : `${m} meses`; }
  return d === 1 ? '1 día' : `${d} días`;
}

/** Número con separador colombiano, sin depender de que el locale de Angular esté registrado. */
export function miles(n: number | null | undefined): string {
  return (n ?? 0).toLocaleString('es-CO');
}

/** Fila de la pestaña Retención. */
export interface TipoPlano {
  id: number;
  nombre: string;
  /** Camino sin el propio tipo («Nómina › Primas»), vacío en una raíz. */
  ubicacion: string;
  raizId: number;
  raiz: string;
  dias: number;
  documentos: number;
  activo: boolean;
  carpeta: boolean;
}

/**
 * Lo que puede tener plazo. Una carpeta sin documentos no guarda nada, así que no cuenta; una que sí
 * tiene (el legado guardó en tipos con subtipos) sí: el plazo se mide por tipo, no se hereda.
 */
export function aplanarRetencion(raices: readonly DocumentTypeNode[]): TipoPlano[] {
  const out: TipoPlano[] = [];
  const bajar = (ns: readonly DocumentTypeNode[], camino: string[], raiz: DocumentTypeNode | null) => {
    for (const n of ns) {
      const r = raiz ?? n;
      const carpeta = n.subtypes.length > 0 || n.fuente?.tipo === 'CARPETA';
      if (!carpeta || (n.documentos ?? 0) > 0) {
        out.push({
          id: n.id, nombre: n.name, ubicacion: camino.join(' › '), raizId: r.id, raiz: r.name,
          dias: n.retention_days ?? 0, documentos: n.documentos ?? 0, activo: n.estado !== false, carpeta,
        });
      }
      bajar(n.subtypes, [...camino, n.name], r);
    }
  };
  bajar(raices, [], null);
  return out;
}

export interface CifrasRetencion {
  conPlazo: number;
  sinPlazo: number;
  documentosCubiertos: number;
  documentosSinCubrir: number;
  /** null si ningún tipo tiene plazo. */
  plazoComun: { dias: number; tipos: number } | null;
  inactivos: number;
}

export function cifrasRetencion(tipos: readonly TipoPlano[]): CifrasRetencion {
  const c: CifrasRetencion = { conPlazo: 0, sinPlazo: 0, documentosCubiertos: 0, documentosSinCubrir: 0, plazoComun: null, inactivos: 0 };
  const cuenta = new Map<number, number>();
  for (const t of tipos) {
    if (!t.activo) c.inactivos++;
    if (t.dias > 0) {
      c.conPlazo++;
      c.documentosCubiertos += t.documentos;
      cuenta.set(t.dias, (cuenta.get(t.dias) ?? 0) + 1);
    } else {
      c.sinPlazo++;
      c.documentosSinCubrir += t.documentos;
    }
  }
  for (const [dias, n] of cuenta) {
    if (!c.plazoComun || n > c.plazoComun.tipos || (n === c.plazoComun.tipos && dias < c.plazoComun.dias)) c.plazoComun = { dias, tipos: n };
  }
  return c;
}
