import { autorizacionDe, codigoEjecucion, codigoEjecucionDe, referenciaInterna } from './codigos';

/** R4-T6 (reunión del 27-nov): la misma regla de `CodigoUnico` en ms-payroll. */
describe('codigos (R4-T6, código único)', () => {
  it('escritorio: dos códigos al azar → autorización + «-EJ»; el guardado queda como referencia interna', () => {
    expect(codigoEjecucion('1Q1RFTJNE6', 'CAHVHI6YCY')).toBe('1Q1RFTJNE6-EJ');
    expect(referenciaInterna('1Q1RFTJNE6', 'CAHVHI6YCY')).toBe('CAHVHI6YCY');
    expect(codigoEjecucion('M105581', 'EJ-M105581')).toBe('M105581-EJ');
  });

  it('tienda aliada y EJE viejo → ligados a la autorización', () => {
    expect(codigoEjecucion('MER1QOCT26-0602', 'EJE1QOCT26-0602')).toBe('MER1QOCT26-0602-EJ');
    expect(codigoEjecucion('MER-261112-0005', 'EJE-261112-0031')).toBe('MER-261112-0005-EJ');
  });

  it('web: lo que ya empieza por la autorización se respeta y no hay referencia interna', () => {
    expect(codigoEjecucion('MER-261124-0001', 'MER-261124-0001-EJ')).toBe('MER-261124-0001-EJ');
    expect(codigoEjecucion('MER-261124-0001', 'MER-261124-0001-EJ2')).toBe('MER-261124-0001-EJ2');
    expect(referenciaInterna('MER-261124-0001', 'MER-261124-0001-EJ')).toBeNull();
  });

  it('sin ejecución no hay código; los 4 primeros siempre coinciden', () => {
    expect(codigoEjecucion('MER-261124-0001', null)).toBeNull();
    expect(codigoEjecucion('MER-261124-0001', '  ')).toBeNull();
    expect(codigoEjecucion('M100', 'M1001234')).toBe('M100-EJ');
    for (const [a, e] of [['1Q1RFTJNE6', 'CAHVHI6YCY'], ['M555', 'MOH32702'], ['AUT-19F89D782CB-8571', 'EJE-X']]) {
      expect(codigoEjecucion(a, e)!.slice(0, 4)).toBe(a.slice(0, 4));
    }
    expect(codigoEjecucionDe('MER-261130-0001')).toBe('MER-261130-0001-EJ');
    expect(codigoEjecucionDe(null)).toBeNull();
  });

  it('de un código de ejecución canónico se saca la autorización', () => {
    expect(autorizacionDe('MER-261124-0001-EJ')).toBe('MER-261124-0001');
    expect(autorizacionDe('1q1rftjne6-ej')).toBe('1Q1RFTJNE6');
    expect(autorizacionDe('MER-261124-0001')).toBeNull();
    expect(autorizacionDe('EJ-M105581')).toBeNull();
  });
});
