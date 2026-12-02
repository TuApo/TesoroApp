import { resolverConQuienVive } from './con-quien-vive.util';

const CATALOGO = [
  'PADRE / MADRE', 'HIJO(A)', 'HERMANO(A)', 'ABUELO(A)', 'NIETO(A)', 'TÍO(A)', 'SOBRINO(A)',
  'PRIMO(A)', 'SUEGRO(A)', 'CUÑADO(A)', 'PADRASTRO(A)', 'ESPOSO(A)', 'PAREJA',
  'FAMILIA DE LA PAREJA', 'OTROS FAMILIARES', 'AMIGO(A)', 'COMPAÑEROS DE VIVIENDA',
  'COMPAÑEROS DE TRABAJO', 'PERSONAS ALLEGADAS', 'VIVE SOLO(A)', 'OTRO',
];
const r = (v: unknown) => resolverConQuienVive(v, CATALOGO);

describe('con-quien-vive.util', () => {
  it('lleva la respuesta vieja a la opción del catálogo (caso 1004279922)', () => {
    expect(r('HERMANO')).toEqual({ codigos: ['HERMANO(A)'], sinEquivalente: [] });
  });

  it('respeta los códigos actuales tal cual', () => {
    expect(r('PADRE / MADRE, HERMANO(A)').codigos).toEqual(['PADRE / MADRE', 'HERMANO(A)']);
  });

  it('une sinónimos, plurales y tildes sin repetir', () => {
    expect(r('MAMÁ, PAPÁ, HERMANA, HERMANO(S)').codigos).toEqual(['PADRE / MADRE', 'HERMANO(A)']);
    expect(r('SOLO').codigos).toEqual(['VIVE SOLO(A)']);
    expect(r('HIJO (S)').codigos).toEqual(['HIJO(A)']);
    expect(r('ESPOSO (A)').codigos).toEqual(['ESPOSO(A)']);
    expect(r('CUÑADA').codigos).toEqual(['CUÑADO(A)']);
  });

  it('lee arreglos JSON, barras y piezas de varias palabras', () => {
    expect(r('["MAMÁ","PAPÁ"]').codigos).toEqual(['PADRE / MADRE']);
    expect(r('PAREJA/ESPOSA').codigos).toEqual(['PAREJA']);
    expect(r('MAMA PAPA HERMANO HERMANA').codigos).toEqual(['PADRE / MADRE', 'HERMANO(A)']);
    expect(r('TIA Y PRIMOS').codigos).toEqual(['TÍO(A)', 'PRIMO(A)']);
  });

  it('descarta basura y devuelve aparte lo que no tiene equivalente', () => {
    expect(r('-')).toEqual({ codigos: [], sinEquivalente: [] });
    expect(r('[]')).toEqual({ codigos: [], sinEquivalente: [] });
    expect(r('MAMÁ, COMPAÑERO')).toEqual({ codigos: ['PADRE / MADRE'], sinEquivalente: ['COMPAÑERO'] });
  });

  it('sin catálogo nada se inventa: todo queda como respuesta del formulario', () => {
    expect(resolverConQuienVive('HERMANO', [])).toEqual({ codigos: [], sinEquivalente: ['HERMANO'] });
  });
});
