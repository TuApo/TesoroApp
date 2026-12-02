import {
  RUTA_VALIDAR, cedulaEnmascarada, codigoDesdeLectura, codigoValido, enlaceDeValidacion,
} from './enlace-comprobante';

describe('validar-comprobante/enlace-comprobante (lo que lleva el QR y cómo se lee)', () => {

  it('el enlace del QR abre la pantalla de validación de la web con el número al final (sin firma)', () => {
    expect(RUTA_VALIDAR).toBe('/dashboard/tesoreria/autorizaciones/validar');
    expect(enlaceDeValidacion('MER-261111-0007'))
      .toBe('https://tesoro.tuapo.co/#/dashboard/tesoreria/autorizaciones/validar/MER-261111-0007');
    expect(enlaceDeValidacion('  MER1QOCT26-0042  ')).toContain('/validar/MER1QOCT26-0042');
    expect(enlaceDeValidacion('')).toBeNull();
    expect(enlaceDeValidacion('MER 2611')).toBeNull();                 // con espacio: no tiene la forma
  });

  it('número válido: letras, números y guion, hasta 30 (lo mismo que acepta el servidor)', () => {
    expect(codigoValido(' CAL-261111-0001 ')).toBe('CAL-261111-0001');
    expect(codigoValido('A'.repeat(30))).toBe('A'.repeat(30));
    expect(codigoValido('A'.repeat(31))).toBeNull();
    expect(codigoValido('MER_261111')).toBeNull();
    expect(codigoValido("MER-1'; DROP")).toBeNull();
    expect(codigoValido(null)).toBeNull();
  });

  it('lee el QR viejo (solo el número) y el nuevo (el enlace), y uno pegado de la barra del navegador', () => {
    expect(codigoDesdeLectura('MER-261111-0007')).toBe('MER-261111-0007');
    expect(codigoDesdeLectura(enlaceDeValidacion('MER-261111-0007'))).toBe('MER-261111-0007');
    expect(codigoDesdeLectura('https://tesoro.tuapo.co/#/dashboard/tesoreria/autorizaciones/validar/AUT-000123?x=1'))
      .toBe('AUT-000123');
    expect(codigoDesdeLectura('https://tesoro.tuapo.co/#/dashboard/tesoreria/autorizaciones/validar?codigo=CAL-261111-0001'))
      .toBe('CAL-261111-0001');
    expect(codigoDesdeLectura('HTTPS://TESORO.TUAPO.CO/#/dashboard/tesoreria/autorizaciones/validar/MER-1')).toBe('MER-1');
  });

  it('un enlace de otro sitio o a otra pantalla no da número (y nunca se navega a lo leído)', () => {
    expect(codigoDesdeLectura('https://tesoro.tuapo.co.ejemplo.com/#/dashboard/tesoreria/autorizaciones/validar/MER-1')).toBeNull();
    expect(codigoDesdeLectura('https://ejemplo.com/#/dashboard/tesoreria/autorizaciones/validar/MER-1')).toBeNull();
    expect(codigoDesdeLectura('https://tesoro.tuapo.co/#/dashboard/tesoreria/historial?codigo=MER-1')).toBeNull();
    expect(codigoDesdeLectura('javascript:alert(1)')).toBeNull();
    expect(codigoDesdeLectura('https://tesoro.tuapo.co/#/dashboard/tesoreria/autorizaciones/validar/%E0%A4%A')).toBeNull();
    expect(codigoDesdeLectura('   ')).toBeNull();
  });

  it('la cédula nunca se ve completa: la del servidor ya viene tapada y, si llegara entera, se tapa aquí', () => {
    expect(cedulaEnmascarada('******9001')).toBe('******9001');
    expect(cedulaEnmascarada('1099999001')).toBe('******9001');
    expect(cedulaEnmascarada('1.099.999.001')).toBe('******9001');
    expect(cedulaEnmascarada('9001')).toBe('******');
    expect(cedulaEnmascarada(null)).toBe('—');
  });
});
