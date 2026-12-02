import { FONDOS_CESANTIAS, fondoCesantias, fondoCesantiasInicial, opcionesFondoCesantias } from './fondo-cesantias';

describe('fondo-cesantias', () => {
  it('lleva lo guardado al nombre del catálogo, erratas incluidas', () => {
    expect(fondoCesantias('PROTECCIÓN')).toBe('PROTECCIÓN');
    expect(fondoCesantias('proteccion')).toBe('PROTECCIÓN');
    expect(fondoCesantias('PORTECCION')).toBe('PROTECCIÓN');
    expect(fondoCesantias('Old Mutual')).toBe('SKANDIA');
    expect(fondoCesantias('  ')).toBeNull();
    expect(fondoCesantias(null)).toBeNull();
    expect(fondoCesantias('OTRO FONDO')).toBe('OTRO FONDO');
  });

  it('arranca en PROTECCIÓN si no hay nada guardado; lo guardado manda', () => {
    expect(fondoCesantiasInicial(null)).toBe('PROTECCIÓN');
    expect(fondoCesantiasInicial(undefined)).toBe('PROTECCIÓN');
    expect(fondoCesantiasInicial('   ')).toBe('PROTECCIÓN');
    expect(fondoCesantiasInicial('PORVENIR')).toBe('PORVENIR');
    expect(fondoCesantiasInicial('portección')).toBe('PROTECCIÓN');
    expect(fondoCesantiasInicial('OTRO FONDO')).toBe('OTRO FONDO');
    // El valor por defecto tiene que ser una opción de la casilla (si no, el select sale vacío).
    expect(FONDOS_CESANTIAS as readonly string[]).toContain(fondoCesantiasInicial(null));
  });

  it('las opciones conservan un valor guardado que no está en el catálogo', () => {
    expect(opcionesFondoCesantias('PORVENIR')).not.toContain('OTRO');
    expect(opcionesFondoCesantias('OTRO FONDO')).toContain('OTRO FONDO');
  });
});
