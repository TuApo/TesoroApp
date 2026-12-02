import {
  canonTipoDoc, docKey, docParaEnviar, esDocDelTitular, identidadDoc, numeroDocLimpio, tipoDocLabel,
} from './tipo-doc.util';

describe('tipo-doc.util · identidad (tipo, número) — ADR-010', () => {
  it('canonTipoDoc agrupa las grafías del legacy', () => {
    for (const t of ['PPT', 'P.P.T', 'P.P.T.', 'PET', 'PEP', 'P.E.P', 'PT', 'Permiso por protección temporal']) {
      expect(canonTipoDoc(t)).withContext(t).toBe('PPT');
    }
    for (const t of ['CC', 'C.C', 'C.C.', 'cedula', 'Cédula de ciudadanía', 'CONT.', 'CTRA']) {
      expect(canonTipoDoc(t)).withContext(t).toBe('CC');
    }
    expect(canonTipoDoc('C.E.')).toBe('CE');
    expect(canonTipoDoc('Cédula de extranjería')).toBe('CE');
    expect(canonTipoDoc('PASAPORTE')).toBe('PA');
    expect(canonTipoDoc('T.I.')).toBe('TI');
    expect(canonTipoDoc('NIT')).toBe('NIT');
    expect(canonTipoDoc('')).toBeNull();
    expect(canonTipoDoc(null)).toBeNull();
    expect(canonTipoDoc('basura')).toBeNull();
  });

  it('tipoDocLabel pinta el canónico', () => {
    expect(tipoDocLabel('PET')).toBe('PPT');
    expect(tipoDocLabel('C.C')).toBe('CC');
    expect(tipoDocLabel('raro')).toBe('RARO');
  });

  it('docParaEnviar ya no antepone la X: solo dígitos', () => {
    expect(docParaEnviar('PPT', '975576')).toBe('975576');
    expect(docParaEnviar('PET', 'X975576')).toBe('975576');
    expect(docParaEnviar('C.C', '1.002.498.616')).toBe('1002498616');
    expect(docParaEnviar('CE', '')).toBe('');
  });

  it('numeroDocLimpio quita la x y los separadores; lo que no es número de persona queda igual', () => {
    expect(numeroDocLimpio(' x975576 ')).toBe('975576');
    expect(numeroDocLimpio('X1.002.498-616')).toBe('1002498616');
    expect(numeroDocLimpio('EMPRESA-900864596')).toBe('EMPRESA-900864596');
    expect(numeroDocLimpio('COORD-SUBA')).toBe('COORD-SUBA');
  });

  it('identidadDoc: tipo canónico; con x y sin tipo infiere PPT', () => {
    expect(identidadDoc('X975576')).toEqual({ numero: '975576', tipo: 'PPT' });
    expect(identidadDoc('975576')).toEqual({ numero: '975576', tipo: null });
    expect(identidadDoc('X975576', 'CE')).toEqual({ numero: '975576', tipo: 'CE' });
    expect(identidadDoc('1002498616', 'C.C.')).toEqual({ numero: '1002498616', tipo: 'CC' });
  });

  it('docKey sigue quitando la X al comparar (datos viejos)', () => {
    expect(docKey('X1002498616')).toBe('1002498616');
    expect(docKey(' 1002498616 ')).toBe('1002498616');
  });

  describe('esDocDelTitular', () => {
    it('con tipo en la fila manda el tipo', () => {
      expect(esDocDelTitular({ owner_id: '6047328', tipo_documento: 'PPT' }, '6047328', 'PET')).toBeTrue();
      expect(esDocDelTitular({ owner_id: '6047328', tipo_documento: 'CC' }, '6047328', 'PPT')).toBeFalse();
      expect(esDocDelTitular({ owner_id: 'x6047328', tipo_documento: 'PPT' }, '6047328', 'P.P.T')).toBeTrue();
    });

    it('sin tipo en la fila (viejo): la x era la marca de no-CC', () => {
      expect(esDocDelTitular({ owner_id: 'x6047328' }, '6047328', 'PPT')).toBeTrue();
      expect(esDocDelTitular({ owner_id: '6047328' }, '6047328', 'PPT')).toBeFalse();
      expect(esDocDelTitular({ owner_id: '6047328' }, '6047328', 'C.C')).toBeTrue();
      expect(esDocDelTitular({ owner_id: 'X6047328' }, '6047328', 'CC')).toBeFalse();
      // Tipo de la ficha desconocido = CC, como antes.
      expect(esDocDelTitular({ owner_id: '6047328' }, '6047328', null)).toBeTrue();
    });

    it('otro número no es suyo; sin owner_id (respuesta vieja) se acepta', () => {
      expect(esDocDelTitular({ owner_id: '1234567', tipo_documento: 'CC' }, '6047328', 'CC')).toBeFalse();
      expect(esDocDelTitular({ id: 1 }, '6047328', 'PPT')).toBeTrue();
    });
  });
});
