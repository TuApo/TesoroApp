import { aplanarRetencion, armarArbol, cifrasRetencion, textoPlazo } from './estructura.mapeo';
import { TipoFila } from './estructura.service';

const f = (id: number, name: string, parentId: number | null = null, extra: Partial<TipoFila> = {}): TipoFila => ({
  id, name, nombreBase: name, codigo: null, parentId, estado: true, collectionMode: 'MULTI', slotCount: 0, retentionDays: 0, skipOcr: false,
  documentos: 0, referencias: 0, fuente: null, renovacion: null, condiciones: null, exigido: false, ...extra,
});

describe('estructura.mapeo', () => {
  it('arma el árbol, ordena hermanos y mapea el nodo', () => {
    const a = armarArbol([f(2, 'Zeta'), f(1, 'Alfa'), f(4, 'Sub B', 1), f(3, 'Sub A', 1, { codigo: 'COD', retentionDays: 30, exigido: true, skipOcr: true })]);
    expect(a.map(n => n.name)).toEqual(['Alfa', 'Zeta']);
    const s = a[0].subtypes[0];
    expect(a[0].subtypes.map(n => n.name)).toEqual(['Sub A', 'Sub B']);
    expect([s.code, s.parent_id, s.retention_days, s.is_required, s.skip_ocr]).toEqual(['COD', 1, 30, true, true]);
    expect(a[0].subtypes[1].code).toBe('Sub B');
  });

  it('un padre inexistente o un ciclo no dejan tipos fuera', () => {
    const huerfano = armarArbol([f(1, 'A', 99)]);
    expect(huerfano[0].parent_id).toBeNull();
    const ciclo = armarArbol([f(1, 'A', 2), f(2, 'B', 1), f(3, 'C', 1)]);
    const contar = (ns: { subtypes: any[] }[]): number => ns.reduce((s, n) => s + 1 + contar(n.subtypes), 0);
    expect(contar(ciclo)).toBe(3);
  });

  it('dice el plazo en palabras', () => {
    expect(textoPlazo(0)).toBe('Sin plazo definido');
    expect(textoPlazo(null)).toBe('Sin plazo definido');
    expect(textoPlazo(1825)).toBe('5 años');
    expect(textoPlazo(365)).toBe('1 año');
    expect(textoPlazo(90)).toBe('3 meses');
    expect(textoPlazo(30)).toBe('1 mes');
    expect(textoPlazo(45)).toBe('45 días');
    expect(textoPlazo(1)).toBe('1 día');
  });

  it('aplana lo que puede tener plazo y deja la raíz y el camino', () => {
    const a = armarArbol([f(1, 'Raíz'), f(2, 'Medio', 1), f(3, 'Hoja', 2, { documentos: 5 }), f(4, 'Con docs', 1, { documentos: 2 }), f(5, 'H', 4), f(6, 'Vacía', null, { fuente: { tipo: 'CARPETA' } })]);
    const p = aplanarRetencion(a);
    expect(p.map(t => t.id).sort()).toEqual([3, 4, 5]);
    const h = p.find(t => t.id === 3)!;
    expect([h.ubicacion, h.raiz, h.raizId, h.documentos]).toEqual(['Raíz › Medio', 'Raíz', 1, 5]);
  });

  it('saca las cifras sin inventar un plazo común', () => {
    const t = (id: number, dias: number, documentos: number, activo = true) => ({ id, nombre: '', ubicacion: '', raizId: 1, raiz: '', dias, documentos, activo, carpeta: false });
    expect(cifrasRetencion([t(1, 0, 10)])).toEqual({ conPlazo: 0, sinPlazo: 1, documentosCubiertos: 0, documentosSinCubrir: 10, plazoComun: null, inactivos: 0 });
    const c = cifrasRetencion([t(1, 365, 1), t(2, 365, 2), t(3, 90, 4), t(4, 0, 8, false)]);
    expect(c).toEqual({ conPlazo: 3, sinPlazo: 1, documentosCubiertos: 7, documentosSinCubrir: 8, plazoComun: { dias: 365, tipos: 2 }, inactivos: 1 });
  });
});
