import { faltantesDelError, htmlAvisoFaltantes, MAX_CAMPOS_POR_DOCUMENTO, normalizar, totalCampos } from './faltantes-firma.util';

describe('faltantes-firma.util (aviso antes de pedir la firma, 2026-11-25)', () => {
  const docs = [
    { clave: 'contrato-obra-labor', nombre: 'Contrato', faltan: ['EPS', 'AFP'] },
    { clave: 'ficha-tecnica-trabajador', nombre: 'Ficha <Técnica>', faltan: ['Rh'] },
  ];

  it('lee el 409 FALTAN_CAMPOS y deja pasar los demás errores', () => {
    expect(faltantesDelError({ status: 409, error: { codigo: 'FALTAN_CAMPOS', documentos: docs } })).toEqual(docs);
    expect(faltantesDelError({ status: 409, error: { error: 'Primero dele «Contratar»' } })).toBeNull();
    expect(faltantesDelError({ status: 400, error: { codigo: 'FALTAN_CAMPOS', documentos: docs } })).toBeNull();
  });

  it('quita los documentos sin campos y cuenta el total', () => {
    const n = normalizar([...docs, { clave: 'x', nombre: 'X', faltan: [] }, { clave: 'y', faltan: ['  ', 'Barrio'] }]);
    expect(n.map((d) => d.clave)).toEqual(['contrato-obra-labor', 'ficha-tecnica-trabajador', 'y']);
    expect(n[2].nombre).toBe('y');
    expect(n[2].faltan).toEqual(['Barrio']);
    expect(totalCampos(n)).toBe(4);
  });

  it('muestra cada documento con sus campos, escapa y dice quién queda registrado', () => {
    const html = htmlAvisoFaltantes(docs, 'Ana Pérez');
    expect(html).toContain('<b>3 campos</b> en <b>2 documentos</b>');
    expect(html).toContain('<li>EPS</li><li>AFP</li>');
    expect(html).toContain('Ficha &lt;Técnica&gt;');
    expect(html).toContain('<b>Ana Pérez</b> solicitó la firma');
    expect(html).toContain('¿Va a solicitar la firma a pesar de que faltan estos campos?');
  });

  it('recorta la lista larga de un documento', () => {
    const muchos = Array.from({ length: MAX_CAMPOS_POR_DOCUMENTO + 3 }, (_, i) => `Campo ${i}`);
    const html = htmlAvisoFaltantes([{ clave: 'f', nombre: 'Ficha', faltan: muchos }], 'Ana');
    expect(html).toContain('y 3 más');
    expect(html).not.toContain(`<li>Campo ${MAX_CAMPOS_POR_DOCUMENTO}</li>`);
  });
});
