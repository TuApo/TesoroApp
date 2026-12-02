import { compararDatos, limpiarNumero, mismasPalabras, mismoNumero, nombreCandidato, nombreCoincide, normalizarNombre } from './escaner-documento.util';

describe('escaner-documento.util', () => {
  it('normaliza tildes, Ñ y espacios', () => {
    expect(normalizarNombre('  Bermúdez  Castañeda ')).toBe('BERMUDEZ CASTANEDA');
  });

  it('el nombre leído coincide con el inscrito aunque falte un segundo nombre', () => {
    const inscrito = nombreCandidato({ primer_nombre: 'Iván', segundo_nombre: 'David', primer_apellido: 'Bermúdez', segundo_apellido: 'Castañeda' });
    expect(nombreCoincide('BERMUDEZ CASTANEDA IVAN DAVID', inscrito)).toBeTrue();
    expect(nombreCoincide('BERMÚDEZ IVÁN', inscrito)).toBeTrue();
  });

  it('otra persona no coincide; sin datos no se sabe', () => {
    expect(nombreCoincide('PEREZ GOMEZ ANA MARIA', 'IVAN DAVID BERMUDEZ CASTANEDA')).toBeFalse();
    expect(nombreCoincide(null, 'IVAN')).toBeNull();
    expect(nombreCoincide('IVAN', '')).toBeNull();
  });

  it('el número queda en dígitos (y la X de los no-CC)', () => {
    expect(limpiarNumero('1.122.415.324')).toBe('1122415324');
    expect(limpiarNumero(' 123456x ')).toBe('123456X');
  });

  it('compara leído vs inscrito fila por fila', () => {
    const cand = { primer_nombre: 'Iván', segundo_nombre: 'David', primer_apellido: 'Bermúdez', segundo_apellido: 'Castañeda', numero_documento: '1122415324' };
    const filas = compararDatos({ nombres: 'IVAN DAVID', apellidos: 'BERMUDEZ CASTAÑEDA', numero: '1122415324' }, cand);
    expect(filas.map(f => f.coincide)).toEqual([true, true, true]);
    const otra = compararDatos({ nombres: 'ANA', apellidos: 'BERMUDEZ CASTANEDA', numero: '1122415325' }, cand);
    expect(otra.map(f => f.coincide)).toEqual([false, true, false]);
    expect(compararDatos({ nombres: null, apellidos: null, numero: null }, cand).map(f => f.coincide)).toEqual([null, null, null]);
  });

  it('palabras y número: tolerante a segundo nombre, tildes, puntos y X', () => {
    expect(mismasPalabras('IVAN', 'Iván David')).toBeTrue();
    expect(mismasPalabras('PEDRO', 'Iván David')).toBeFalse();
    expect(mismoNumero('1.122.415.324', '1122415324')).toBeTrue();
    expect(mismoNumero('123456X', '123456')).toBeTrue();
    expect(mismoNumero('', '1')).toBeNull();
  });
});
