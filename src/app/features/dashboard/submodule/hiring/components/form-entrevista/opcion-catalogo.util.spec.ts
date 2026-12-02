import {
  resolverOpcion, siNoVive, SINONIMOS_ESCOLARIDAD, SINONIMOS_MOTIVO_RETIRO, SINONIMOS_OCUPACION,
} from './opcion-catalogo.util';

const OCUPACIONES = ['INDEPENDIENTE', 'ESTUDIANTE', 'OTRO', 'EMPLEADO', 'DESEMPLEADO', 'HOGAR', 'HOGAR (AM@ DE CASA)'];
const MOTIVOS = ['RENUNCIA VOLUNTARIA', 'ABANDONO DE CARGO', 'REDUCCIÓN DE PERSONAL', 'DESPIDO',
  'FIN DE CONTRATO TEMPORAL', 'CIERRE DE LA EMPRESA'];
const ESCOLARIDAD = ['SIN ESTUDIOS', 'OTROS', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'];

describe('opcion-catalogo.util', () => {
  it('ocupaciones del formulario viejo (revisión 2026-11-04)', () => {
    const o = (v: string) => resolverOpcion(v, OCUPACIONES, SINONIMOS_OCUPACION);
    expect(o('HOGAR (AM@ DE CASA)').codigo).toBe('HOGAR (AM@ DE CASA)');
    expect(o('AMA DE CASA').codigo).toBe('HOGAR (AM@ DE CASA)');
    expect(o('empleada').codigo).toBe('EMPLEADO');
    expect(o('HOGAR').codigo).toBe('HOGAR');
    expect(o('OFICIO BARIO')).toEqual({ codigo: null, sinEquivalente: 'OFICIO BARIO' });
    expect(o('-')).toEqual({ codigo: null, sinEquivalente: null });
  });

  it('motivos de retiro', () => {
    const m = (v: string) => resolverOpcion(v, MOTIVOS, SINONIMOS_MOTIVO_RETIRO).codigo;
    expect(m('VOLUNTARIO')).toBe('RENUNCIA VOLUNTARIA');
    expect(m('TERMINACION DE CONTRATO')).toBe('FIN DE CONTRATO TEMPORAL');
    expect(m('REDUCCION DE PERSONAL')).toBe('REDUCCIÓN DE PERSONAL');
    expect(m('FIN DE CONTRATO TEMPORAL')).toBe('FIN DE CONTRATO TEMPORAL');
  });

  it('escolaridad por nombre del nivel', () => {
    const e = (v: string) => resolverOpcion(v, ESCOLARIDAD, SINONIMOS_ESCOLARIDAD).codigo;
    expect(e('EDUCACION BASICA PRIMARIA')).toBe('5');
    expect(e('BACHILLER')).toBe('11');
    expect(e('11')).toBe('11');
    expect(e('Sin estudios')).toBe('SIN ESTUDIOS');
  });

  it('¿vive? acepta las escrituras de cada formulario', () => {
    expect(siNoVive('VIVE')).toBe('SI');
    expect(siNoVive('TRUE')).toBe('SI');
    expect(siNoVive('True')).toBe('SI');
    expect(siNoVive('SI')).toBe('SI');
    expect(siNoVive('False')).toBe('NO');
    expect(siNoVive('NO')).toBe('NO');
    expect(siNoVive(null)).toBe('');
    expect(siNoVive('')).toBe('');
  });
});
