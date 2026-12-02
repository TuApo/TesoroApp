import { aEntrada, cortarEn, PiezaEdit, unirConAnterior } from './piezas.util';

const p = (desde: number, hasta: number, estado = 'PROPUESTA'): PiezaEdit => ({
  id: 1, desde, hasta, typeId: 5, anio: 2020, contrato: null, datos: null, grupoHojas: null, estado, tipo: 'X', documentId: null,
});

describe('piezas.util', () => {
  it('corta y deja la parte nueva sin tipo', () => {
    const r = cortarEn([p(1, 10)], 4)!;
    expect(r.map(x => [x.desde, x.hasta])).toEqual([[1, 3], [4, 10]]);
    expect(r[1].typeId).toBeNull();
  });
  it('no corta lo publicado ni en la primera hoja', () => {
    expect(cortarEn([p(1, 10, 'PUBLICADA')], 4)).toBeNull();
    expect(cortarEn([p(1, 10)], 1)).toBeNull();
  });
  it('une solo contiguas sin publicar', () => {
    expect(unirConAnterior([p(1, 3), p(4, 6)], 1)![0].hasta).toBe(6);
    expect(unirConAnterior([p(1, 3), p(5, 6)], 1)).toBeNull();
    expect(unirConAnterior([p(1, 3, 'PUBLICADA'), p(4, 6)], 1)).toBeNull();
  });
  it('año vacío viaja como null', () => {
    expect(aEntrada({ ...p(1, 2), anio: 0 }).anio).toBeNull();
  });
});
