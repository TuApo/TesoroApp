import type { ArchivoMesa, PiezaMesa } from './mesa.service';
import { agruparPorPersona, conLimite, nivelConfianza, partirEn, siguientePorRevisar, unirConAnterior } from './mesa.util';

const p = (id: number, desde: number, hasta: number, x: Partial<PiezaMesa> = {}): PiezaMesa => ({
  id, archivoId: 1, desde, hasta, motivoCorte: null, propTypeId: null, propTipo: null, propConfianza: null, propMotivo: null, propOtros: [],
  propCedula: null, propFuente: null, propCerteza: null, propCandidatos: [], typeId: null, tipo: null, cedula: null, nombrePersona: null, anio: null,
  contrato: null, estado: 'PROPUESTA', origen: 'analisis', confirmadaPor: null, confirmadaEn: null, documentId: null, vigente: null, nombreFinal: null, errorPublicar: null, ...x,
});
const a = (id: number, piezas: PiezaMesa[]): ArchivoMesa => ({
  id, nombre: `${id}.pdf`, rutaOrigen: null, tamano: 1, paginas: 10, estado: 'LISTO', hojasTotal: 10, hojasHechas: 10, hojasConTexto: 10, hojasIa: 0,
  hojasSinLeer: 0, degradado: false, aviso: null, error: null, intentos: 1, piezas, fuentes: {},
});

describe('mesa.util', () => {
  it('agrupa por persona a través de archivos y pone primero lo que no tiene persona', () => {
    const g = agruparPorPersona([
      a(1, [p(1, 1, 2, { cedula: '111' }), p(2, 3, 3, { cedula: '222' })]),
      a(2, [p(3, 1, 1, { cedula: '111' }), p(4, 2, 2)]),
    ]);
    expect(g.map(x => x.cedula)).toEqual([null, '111', '222']);
    expect(g[1].piezas.length).toBe(2);
  });

  it('partir deja la parte nueva sin tipo, con la misma persona y todo por revisar', () => {
    const r = partirEn([p(1, 1, 5, { typeId: 9, cedula: '111', estado: 'CONFIRMADA' })], 3)!;
    expect(r).toEqual([
      { id: 1, desde: 1, hasta: 2, typeId: 9, cedula: '111', anio: null, contrato: null, confirmada: false },
      { id: null, desde: 3, hasta: 5, typeId: null, cedula: '111', anio: null, contrato: null, confirmada: false },
    ]);
  });

  it('no parte en el comienzo ni lo publicado', () => {
    expect(partirEn([p(1, 1, 5)], 1)).toBeNull();
    expect(partirEn([p(1, 1, 5, { estado: 'PUBLICADA' })], 3)).toBeNull();
  });

  it('unir conserva la primera y exige que sean seguidas', () => {
    expect(unirConAnterior([p(1, 1, 2, { typeId: 7 }), p(2, 3, 4, { typeId: 8 })], 2)).toEqual([
      { id: 1, desde: 1, hasta: 4, typeId: 7, cedula: null, anio: null, contrato: null, confirmada: false },
    ]);
    expect(unirConAnterior([p(1, 1, 2), p(2, 4, 4)], 2)).toBeNull();
    expect(unirConAnterior([p(1, 1, 2, { estado: 'PUBLICADA' }), p(2, 3, 4)], 2)).toBeNull();
  });

  it('la siguiente por revisar da la vuelta', () => {
    const l = [p(1, 1, 1), p(2, 2, 2, { estado: 'CONFIRMADA' }), p(3, 3, 3)];
    expect(siguientePorRevisar(l, 1)!.id).toBe(3);
    expect(siguientePorRevisar(l, 3)!.id).toBe(1);
    expect(siguientePorRevisar([p(1, 1, 1, { estado: 'PUBLICADA' })], 1)).toBeNull();
  });

  it('el nivel de confianza sigue los umbrales', () => {
    expect(nivelConfianza(0.9, 0.85, 0.6)).toBe('alta');
    expect(nivelConfianza(0.7, 0.85, 0.6)).toBe('media');
    expect(nivelConfianza(0.5, 0.85, 0.6)).toBe('baja');
    expect(nivelConfianza(null, 0.85, 0.6)).toBe('baja');
  });

  it('conLimite no pasa del máximo y un fallo no detiene a los demás', async () => {
    let enCurso = 0, maximo = 0, hechos = 0;
    await conLimite([1, 2, 3, 4, 5, 6], 2, async n => {
      enCurso++; maximo = Math.max(maximo, enCurso);
      await new Promise(r => setTimeout(r, 1));
      enCurso--;
      if (n === 2) throw new Error('x');
      hechos++;
    });
    expect(maximo).toBe(2);
    expect(hechos).toBe(5);
  });
});
