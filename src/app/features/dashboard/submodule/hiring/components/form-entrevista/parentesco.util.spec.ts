import { claveParentesco, resolverParentesco } from './parentesco.util';

/** Códigos activos de PARENTESCOS_FAMILIARES (db_admin.meta_valores, 2026-11-04). */
const CATALOGO = [
  'MADRE BIOLÓGICA', 'PADRE ADOPTIVO', 'HERMANASTR@', 'CONCUBIN@', 'ESPOS@', 'MADRE DE CRIANZA',
  'ABUEL@ ADOPTIV@', 'CURADOR LEGAL', 'HIJ@ ADOPTIV@', 'PADRE', 'HERMAN@', 'TÍ@', 'HIJ@ BIOLÓGIC@',
  'MADRE ADOPTIVA', 'HIJ@ DE CRIANZA', 'AMIG@', 'CUÑAD@', 'SOBRIN@', 'BISABUELO/BISABUEL@',
  'EX-ESPOS@', 'COMPADR@', 'YERN@', 'MEDI@ HERMAN@', 'SUEGR@', 'PADRE BIOLÓGICO', 'BISNIET@',
  'MADRE', 'PADRIN@', 'PRIM@', 'NINGUNO', 'ABUELO/ABUEL@', 'HIJ@', 'PADRE DE CRIANZA',
  'TUTOR LEGAL', 'NIET@',
];
const c = (v: unknown) => resolverParentesco(v, CATALOGO).codigo;

describe('parentesco.util', () => {
  it('cada código del catálogo tiene una clave distinta (no hay choques)', () => {
    const claves = CATALOGO.map(claveParentesco);
    expect(new Set(claves).size).toBe(CATALOGO.length);
  });

  it('respeta el código actual tal cual', () => {
    for (const cod of CATALOGO) expect(c(cod)).toBe(cod);
  });

  it('lleva las variantes del formulario viejo al código (medidas en db_hr)', () => {
    expect(c('HERMANO(A)')).toBe('HERMAN@');
    expect(c('Hermano/Hermana')).toBe('HERMAN@');
    expect(c('HERMANOA')).toBe('HERMAN@');
    expect(c('Hermano')).toBe('HERMAN@');
    expect(c('HERMANA')).toBe('HERMAN@');
    expect(c('TI@')).toBe('TÍ@');
    expect(c('TÍO(A)')).toBe('TÍ@');
    expect(c('TÍO/TÍA')).toBe('TÍ@');
    expect(c('PRIMO(A)')).toBe('PRIM@');
    expect(c('PRIMA')).toBe('PRIM@');
    expect(c('AMIGO(A)')).toBe('AMIG@');
    expect(c('AMIGOA')).toBe('AMIG@');
    expect(c('AMIG@S')).toBe('AMIG@');
    expect(c('Cuñado/Cuñada')).toBe('CUÑAD@');
    expect(c('ESPOSO(A)')).toBe('ESPOS@');
    expect(c('ESPOSOA')).toBe('ESPOS@');
    expect(c('Ex-esposo/Ex-esposa')).toBe('EX-ESPOS@');
    expect(c('EX-EXPOSO(A)')).toBe('EX-ESPOS@');
    expect(c('MADRE BIOLOGICA')).toBe('MADRE BIOLÓGICA');
    expect(c('PADRE BIOLOGICO')).toBe('PADRE BIOLÓGICO');
    expect(c('ABUELO(A)')).toBe('ABUELO/ABUEL@');
    expect(c('ABUEL@')).toBe('ABUELO/ABUEL@');
    expect(c('Abuelo/Abuela')).toBe('ABUELO/ABUEL@');
    expect(c('BISABUELO(A)')).toBe('BISABUELO/BISABUEL@');
    expect(c('ABUELO(A) ADOPTIVO(A)')).toBe('ABUEL@ ADOPTIV@');
    expect(c('HIJO(A) BIOLÓGICO(A)')).toBe('HIJ@ BIOLÓGIC@');
    expect(c('HIJO(A) DE CRIANZA')).toBe('HIJ@ DE CRIANZA');
    expect(c('MEDIO HERMANO(A)')).toBe('MEDI@ HERMAN@');
    expect(c('HERMANASTRO(A)')).toBe('HERMANASTR@');
    expect(c('COMPADRO(A)')).toBe('COMPADR@');
    expect(c('PADRINO(A)')).toBe('PADRIN@');
    expect(c('YERNO(A)')).toBe('YERN@');
    expect(c('BISNIETO(A)')).toBe('BISNIET@');
    expect(c('SUEGRO/SUEGRA')).toBe('SUEGR@');
    expect(c('CONCUBINO(A)')).toBe('CONCUBIN@');
    expect(c('ABUELOABUEL@')).toBe('ABUELO/ABUEL@');
    expect(c('CÓNYUGUE')).toBe('ESPOS@');
    expect(c('PAREJA (UNIÓN LIBRE)')).toBe('CONCUBIN@');
    expect(c('Compadre/Comadre')).toBe('COMPADR@');
    expect(c('TUTORA')).toBe('TUTOR LEGAL');
  });

  it('no confunde madre con padre ni biológico con adoptivo', () => {
    expect(c('MADRE ADOPTIVA')).toBe('MADRE ADOPTIVA');
    expect(c('PADRE ADOPTIVO')).toBe('PADRE ADOPTIVO');
    expect(c('MAMÁ')).toBe('MADRE');
    expect(c('PAPA')).toBe('PADRE');
  });

  it('lo que no tiene equivalente vuelve aparte, tal como llegó', () => {
    expect(resolverParentesco('PAREJA', CATALOGO)).toEqual({ codigo: null, sinEquivalente: 'PAREJA' });
    expect(resolverParentesco('MAMÁ/PAPÁ', CATALOGO)).toEqual({ codigo: null, sinEquivalente: 'MAMÁ/PAPÁ' });
    expect(resolverParentesco('VECINO', CATALOGO).sinEquivalente).toBe('VECINO');
  });

  it('vacíos y basura no son respuesta', () => {
    expect(resolverParentesco(null, CATALOGO)).toEqual({ codigo: null, sinEquivalente: null });
    expect(resolverParentesco('  ', CATALOGO)).toEqual({ codigo: null, sinEquivalente: null });
    expect(resolverParentesco('-', CATALOGO)).toEqual({ codigo: null, sinEquivalente: null });
  });

  it('sin catálogo nada se inventa', () => {
    expect(resolverParentesco('HERMANO', [])).toEqual({ codigo: null, sinEquivalente: 'HERMANO' });
  });
});
