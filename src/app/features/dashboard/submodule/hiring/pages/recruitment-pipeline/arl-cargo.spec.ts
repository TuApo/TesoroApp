import { arlDelCargo, claseDePorcentaje, claseRomana, porcentajeTexto } from './arl-cargo';

describe('arl-cargo', () => {
  describe('claseDePorcentaje', () => {
    it('la tarifa del Decreto 1772 da la clase', () => {
      expect(claseDePorcentaje(0.522)).toBe(1);
      expect(claseDePorcentaje(1.044)).toBe(2);
      expect(claseDePorcentaje(2.436)).toBe(3);
      expect(claseDePorcentaje(4.35)).toBe(4);
      expect(claseDePorcentaje(6.96)).toBe(5);
    });
    it('acepta texto con coma, % y el redondeo de un DOUBLE', () => {
      expect(claseDePorcentaje('2,436 %')).toBe(3);
      expect(claseDePorcentaje('4.350')).toBe(4);
      expect(claseDePorcentaje(2.4360000000001)).toBe(3);
    });
    it('0, vacío o fuera de la tarifa: sin clase', () => {
      for (const v of [0, null, undefined, '', 'x', 3.436, -2.436]) {
        expect(claseDePorcentaje(v)).withContext(String(v)).toBeNull();
      }
    });
  });

  describe('arlDelCargo', () => {
    const CARGOS = [
      { nombre: 'OPERARIO DE CULTIVO Y/U OFICIOS VARIOS', porcentaje_arl: 2.436 },
      { nombre: 'OPERARIO DE CULTIVO Y/U OFICIOS VARIOS DE MANTENIMIENTO', porcentaje_arl: 4.35 },
      { nombre: 'AUXILIAR SIN PORCENTAJE', porcentaje_arl: 0 },
    ];

    it('toma el % del cargo exacto de la vacante (no el que solo lo contiene) y llena la clase', () => {
      expect(arlDelCargo({ cargo: 'OPERARIO DE CULTIVO Y/U OFICIOS VARIOS' }, CARGOS)).toEqual({
        cargo: 'OPERARIO DE CULTIVO Y/U OFICIOS VARIOS', porcentaje: 2.436, clase: 3,
        origen: 'CARGO', cargoNoEncontrado: false,
      });
    });

    it('cruza sin mirar mayúsculas, tildes ni espacios de más', () => {
      expect(arlDelCargo({ cargo: ' operario de  cultivo y/u oficios varios ' }, CARGOS)?.clase).toBe(3);
    });

    it('cargo con 0 (el DEFAULT de la columna): sin porcentaje ni clase', () => {
      const r = arlDelCargo({ cargo: 'AUXILIAR SIN PORCENTAJE' }, CARGOS);
      expect(r?.porcentaje).toBeNull();
      expect(r?.clase).toBeNull();
      expect(r?.cargoNoEncontrado).toBeFalse();
    });

    it('cargo que no está en la parametrización', () => {
      const r = arlDelCargo({ cargo: 'SOLDADOR' }, CARGOS);
      expect(r?.cargoNoEncontrado).toBeTrue();
      expect(r?.clase).toBeNull();
    });

    it('vacante de contratación excepcional: manda su clase sobre la del cargo', () => {
      const r = arlDelCargo({
        cargo: 'OPERARIO DE CULTIVO Y/U OFICIOS VARIOS', contratacion_excepcional: true, porcentaje_arl: '0.522',
      }, CARGOS);
      expect(r).toEqual(jasmine.objectContaining({ porcentaje: 0.522, clase: 1, origen: 'EXCEPCIONAL' }));
    });

    it('vacante sin cargo: null', () => {
      expect(arlDelCargo({ cargo: '' }, CARGOS)).toBeNull();
      expect(arlDelCargo(null, CARGOS)).toBeNull();
    });
  });

  it('textos', () => {
    expect(claseRomana(3)).toBe('III');
    expect(claseRomana(null)).toBe('');
    expect(porcentajeTexto(2.436)).toBe('2,436 %');
    expect(porcentajeTexto(4.35)).toBe('4,350 %');
    expect(porcentajeTexto(null)).toBe('—');
  });
});
