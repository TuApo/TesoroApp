import { TipoNodo } from './arbol.service';
import { aplanar } from './arbol.util';

const t = (id: number, padreId: number | null, nombre = `T${id}`): TipoNodo => ({
  id, nombre, nombreBase: nombre, codigo: null, padreId, modo: 'MULTI', activo: true, documentos: 0, piezas: 0, dudosas: 0, muestras: 0, tienePerfil: false,
});

describe('aplanar', () => {
  it('respeta jerarquía y plegado', () => {
    const l = [t(1, null), t(2, 1), t(3, 2)];
    expect(aplanar(l, new Set(), '').map(f => [f.tipo.id, f.nivel])).toEqual([[1, 0], [2, 1], [3, 2]]);
    expect(aplanar(l, new Set([2]), '').map(f => f.tipo.id)).toEqual([1, 2]);
  });
  it('un padre ausente va a la raíz', () => {
    expect(aplanar([t(2, 99)], new Set(), '')[0].nivel).toBe(0);
  });
  it('filtra plano', () => {
    expect(aplanar([t(1, null, 'Cedula'), t(2, 1, 'Contrato')], new Set(), 'contr').map(f => f.tipo.id)).toEqual([2]);
  });
});
