import { armarAlcances, armarSujetos, cedulasDeTexto } from './accesos.util';

describe('accesos.util', () => {
  it('saca cédulas de una lista pegada, sin repetir', () => {
    expect(cedulasDeTexto('1.099, 200\n1099; x')).toEqual(['1099', '200']);
  });

  it('todos los usuarios de cliente no llevan valor', () => {
    expect(armarSujetos('USUARIOS_CLIENTE', ['x'], '', [])[0].valor).toBeNull();
  });

  it('una etiqueta sale del catálogo, o del valor si no está', () => {
    const op = [{ valor: 'K', texto: 'Flores', total: 1 }];
    expect(armarAlcances('EMPRESA_USUARIA', ['K', 'Z'], op).map(a => a.etiqueta)).toEqual(['Flores', 'Z']);
  });

  it('un alcance total lleva una sola fila aunque haya valores', () => {
    expect(armarAlcances('TODO', ['K'], []).length).toBe(1);
  });
});
