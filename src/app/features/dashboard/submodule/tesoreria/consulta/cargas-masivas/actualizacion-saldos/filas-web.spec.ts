import { PLANTILLA_SALDOS } from '../../../compartido/plantillas/catalogo';
import { leerPegado, ordenarBloque, pegarEn } from '../../../compartido/plantillas/nucleo';
import { aFilasDeSolicitud, valorDeDinero } from './filas-web';

describe('actualización de saldos: de la tabla al cuerpo de la previsualización', () => {
  const pegado = (texto: string) => pegarEn(PLANTILLA_SALDOS, [], 0, 0, ordenarBloque(PLANTILLA_SALDOS, leerPegado(texto)), 8).filas;

  it('solo cifras viaja como número; cualquier otra forma, como texto sin tocar (lo juzga el servidor)', () => {
    expect(valorDeDinero('150000')).toBe(150000);
    expect(valorDeDinero(' -5000 ')).toBe(-5000);
    for (const t of ['150.000', '1.234,56', '$ 50.000', '1,234.56', '150000.50']) expect(valorDeDinero(t)).toBe(t);
    expect(valorDeDinero('')).toBeNull();
    expect(valorDeDinero(undefined)).toBeNull();
  });

  it('arma las filas con su número de la tabla y sin las vacías', () => {
    const filas = pegado('CÉDULA\tSALDO\tDESCUENTO_FONDO\r\n1099999001\t150.000\t20000\r\nX1234567\t0\t\r\n');
    expect(aFilasDeSolicitud(filas)).toEqual([
      { fila: 1, cedula: '1099999001', saldo: '150.000', descuento_fondo: 20000, temporal: null, usuaria: null },
      { fila: 2, cedula: 'X1234567', saldo: 0, descuento_fondo: null, temporal: null, usuaria: null },
    ]);
  });

  it('ROJO E2 motivo 2, de punta a punta: un segundo pegado en la primera casilla no deja nada de las personas anteriores', () => {
    const diez = pegado(Array.from({ length: 10 }, (_, i) => `10${i}\t${(i + 1) * 1000}\t${(i + 1) * 100}\tAPOYO\tFLORES`).join('\n'));
    const seis = pegarEn(PLANTILLA_SALDOS, diez, 0, 0,
      ordenarBloque(PLANTILLA_SALDOS, Array.from({ length: 6 }, (_, i) => [`20${i}`, `${(i + 1) * 5}`])), 8);
    expect(seis.modo).toBe('reemplazo');
    expect(aFilasDeSolicitud(seis.filas).map(f => [f.cedula, f.saldo, f.descuento_fondo, f.temporal])).toEqual([
      ['200', 5, null, null], ['201', 10, null, null], ['202', 15, null, null],
      ['203', 20, null, null], ['204', 25, null, null], ['205', 30, null, null],
    ]);
  });

  it('las filas con error también viajan: el servidor las devuelve como inválidas con su motivo', () => {
    const filas = pegado('AB123\t1,234.56');
    expect(aFilasDeSolicitud(filas)).toEqual([
      { fila: 1, cedula: 'AB123', saldo: '1,234.56', descuento_fondo: null, temporal: null, usuaria: null },
    ]);
  });
});
