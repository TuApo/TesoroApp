import { PLANTILLA_DESPRENDIBLES, PLANTILLA_SALDOS } from './catalogo';
import type { DefinicionPlantilla } from './definicion';

/** Una plantilla de dos columnas solo para las pruebas (cédula + correo). */
const CORREOS: DefinicionPlantilla = {
  id: 'correos-prueba', titulo: 'Correos', descripcion: 'Prueba', archivo: 'plantilla_correos_prueba', hoja: 'Correos',
  unica: 'cedula', maxFilas: 100, instrucciones: [],
  columnas: [
    { clave: 'cedula', titulo: 'Cedula', tipo: 'cedula', obligatoria: true, ayuda: 'Cédula', ejemplo: '1' },
    { clave: 'correo', titulo: 'Correo', tipo: 'correo', obligatoria: true, ayuda: 'Correo', ejemplo: 'a@b.co' },
  ],
};
import { leerMonto, validarValor } from './definicion';
import {
  analizar, crearCache, filasListas, filasVacias, leerMatriz, leerPegado, ordenarBloque, pegarEn, reconocerEncabezados, textoDeCelda,
} from './nucleo';

const S = PLANTILLA_SALDOS;
const col = (clave: string, def = S) => def.columnas.find(c => c.clave === clave)!;
const fila = (cedula: string, saldo: string, descuento_fondo = '', temporal = '', usuaria = '') =>
  ({ cedula, saldo, descuento_fondo, temporal, usuaria });

describe('plantillas · validación por celda', () => {
  it('cédula: solo cifras o X y cifras (la misma lectura estricta de cargas masivas)', () => {
    const c = col('cedula');
    expect(validarValor(c, '1099999001')).toBeNull();
    expect(validarValor(c, 'X5551234')).toBeNull();
    expect(validarValor(c, 'x5551234')).toBeNull();
    expect(validarValor(c, '12345678.0')).toBeNull();
    for (const mala of ['1.099.999.001', 'AB123456', '1234567-8', 'CC 1099', '12345678.5']) {
      expect(validarValor(c, mala)?.nivel).withContext(mala).toBe('error');
    }
    expect(validarValor(c, '')?.nivel).toBe('error');
  });

  it('dinero: acepta lo mismo que el servidor de saldos y rechaza lo ambiguo', () => {
    const c = col('saldo');
    for (const buena of ['150000', '150.000', '$ 150.000', '1.234,56', '1234,5', '0', '+50.000']) {
      expect(validarValor(c, buena)).withContext(buena).toBeNull();
    }
    for (const ambigua of ['1,234.56', '50,000', '12.5', '12 34', '150.00', 'abc']) {
      expect(validarValor(c, ambigua)?.nivel).withContext(ambigua).toBe('error');
    }
    expect(validarValor(c, '-50000')?.mensaje).toContain('negativos');
    expect(validarValor(c, '1099999001')?.nivel).toBe('aviso');
    expect(leerMonto('1.234,56')).toBe(1234.56);
    expect(leerMonto('$ -50.000')).toBe(-50000);
  });

  it('opcional vacía no es error; obligatoria vacía sí', () => {
    expect(validarValor(col('descuento_fondo'), '')).toBeNull();
    expect(validarValor(col('saldo'), '  ')?.nivel).toBe('error');
  });

  it('correo, enlace y fecha de desprendibles (con «-» como vacío)', () => {
    const D = PLANTILLA_DESPRENDIBLES;
    expect(validarValor(col('Correo', D), 'nombre@gmail.com')).toBeNull();
    expect(validarValor(col('Correo', D), 'nombre@gmail')?.nivel).toBe('error');
    expect(validarValor(col('Correo', D), '-')).toBeNull();
    expect(validarValor(col('Desprendibles', D), 'https://drive.google.com/file/d/x/view')).toBeNull();
    expect(validarValor(col('Desprendibles', D), '-')).toBeNull();
    expect(validarValor(col('Desprendibles', D), 'drive.google.com/x')?.nivel).toBe('error');
    expect(validarValor(col('Desprendibles', D), 'http://x.co')?.nivel).toBe('aviso');
    expect(validarValor(col('Ingreso', D), '14/10/2026')).toBeNull();
    expect(validarValor(col('Ingreso', D), '5/1/2026')).toBeNull();
    // DD/MM/AAAA estricto, como el campo de fecha común: lo demás no se envía.
    for (const mala of ['31/02/2026', '2026-10-14', '14/10/26', '10-14-2026', '14/13/2026', '00/10/2026', '14/10/1850', 'ayer']) {
      expect(validarValor(col('Ingreso', D), mala)?.nivel).withContext(mala).toBe('error');
    }
    expect(validarValor(col('Ingreso', D), '-')).toBeNull();
  });
});

describe('plantillas · títulos y pegado', () => {
  it('reconoce títulos con tildes, guion bajo y sinónimos, en cualquier orden', () => {
    const t = reconocerEncabezados(S, ['Saldo', 'Número de documento', 'Descuento fondo', 'Otra cosa']);
    expect(t).not.toBeNull();
    expect(t!.posiciones).toEqual([1, 0, 2, -1, -1]);
    expect(t!.ignorados).toEqual(['Otra cosa']);
  });

  it('una fila de datos no se toma por títulos', () => {
    expect(reconocerEncabezados(S, ['1099999001', '150000', '20000'])).toBeNull();
  });

  it('el título exacto le gana al sinónimo («CEDULA» antes que «DOCUMENTO»)', () => {
    const t = reconocerEncabezados(S, ['DOCUMENTO', 'CEDULA', 'SALDO']);
    expect(t!.posiciones[0]).toBe(1);
  });

  it('lee lo copiado de Excel (tabuladores) y quita comillas de celdas', () => {
    expect(leerPegado('1\t2\r\n3\t"4"\n\n')).toEqual([['1', '2'], ['3', '4']]);
    expect(leerPegado('a;b')).toEqual([['a', 'b']]);
  });

  it('con títulos, reordena el bloque por columnas', () => {
    const b = ordenarBloque(S, leerPegado('SALDO\tCEDULA\n150000\t1099999001'));
    expect(b.conTitulos).toBeTrue();
    expect(b.filas).toEqual([['1099999001', '150000', '', '', '']]);
  });

  it('ROJO E2 motivo 2: pegar en la primera casilla REEMPLAZA la tabla (no quedan datos de otra persona)', () => {
    const diez = Array.from({ length: 10 }, (_, i) => fila(String(1000 + i), '100', '5000', 'APOYO'));
    const bloque = ordenarBloque(S, leerPegado(Array.from({ length: 6 }, (_, i) => `${2000 + i}\t300`).join('\n')));
    const r = pegarEn(S, diez, 0, 0, bloque);
    expect(r.modo).toBe('reemplazo');
    expect(r.filas.length).toBe(6);
    expect(r.filas.every(f => f['descuento_fondo'] === '' && f['temporal'] === '')).toBeTrue();
  });

  it('desde otra fila, reescribe ENTERA cada fila tocada y deja las demás', () => {
    const tres = [fila('1', '10', '5'), fila('2', '20', '5'), fila('3', '30', '5')];
    const r = pegarEn(S, tres, 1, 0, ordenarBloque(S, [['9', '90']]));
    expect(r.modo).toBe('filas');
    expect(r.filas[0]).toEqual(fila('1', '10', '5'));
    expect(r.filas[1]).toEqual(fila('9', '90'));
    expect(r.filas[2]).toEqual(fila('3', '30', '5'));
  });

  it('un bloque sin títulos fuera de la primera columna no se aplica', () => {
    const r = pegarEn(S, [fila('1', '10')], 0, 1, ordenarBloque(S, [['5', '6'], ['7', '8']]));
    expect(r.modo).toBe('rechazado');
    expect(r.filas).toEqual([fila('1', '10')]);
  });

  it('respeta el máximo de filas de la plantilla', () => {
    const chica = { ...S, maxFilas: 3 };
    const r = pegarEn(chica, [], 0, 0, ordenarBloque(chica, [['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']]));
    expect(r.pegadas).toBe(3);
    expect(r.descartadas).toBe(2);
  });
});

describe('plantillas · lectura de una hoja', () => {
  it('busca los títulos en las primeras filas y numera como Excel', () => {
    const hoja = leerMatriz(S, [['Plantilla de saldos'], [], ['CEDULA', 'SALDO'], ['1099999001', '150000'], [], ['X55', '0']]);
    expect(hoja!.filaTitulos).toBe(3);
    expect(hoja!.numeros).toEqual([4, 6]);
    expect(hoja!.filas[1]['cedula']).toBe('X55');
  });

  it('sin títulos no adivina el orden', () => {
    expect(leerMatriz(S, [['1099999001', '150000']])).toBeNull();
  });

  it('las celdas numéricas no pasan por notación científica ni pierden la coma', () => {
    expect(textoDeCelda(1099999001)).toBe('1099999001');
    expect(textoDeCelda(931381000000000)).toBe('931381000000000');
    expect(textoDeCelda(1234.5)).toBe('1234,5');
    expect(textoDeCelda(new Date(Date.UTC(2026, 9, 14)))).toBe('14/10/2026');
  });

  it('la plantilla de desprendibles de siempre (títulos exactos del servidor) se sigue leyendo', () => {
    const titulos = PLANTILLA_DESPRENDIBLES.columnas.map(c => c.titulo);
    const hoja = leerMatriz(PLANTILLA_DESPRENDIBLES, [titulos, ['1', '1003741601', 'PEREZ', '14/10/2026', '-', 'LA NENA', '313', 'NOMINA', 'https://d/x', '-', '-', '-', '-', 'a@b.co', 'ok']]);
    expect(hoja!.filas[0]['Cedula']).toBe('1003741601');
    expect(hoja!.filas[0]['Confirmacion_Envio']).toBe('ok');
  });
});

describe('plantillas · revisión del lote', () => {
  it('cuenta listas, con error y con aviso, y señala la primera con error', () => {
    const filas = [fila('1099999001', '150000'), fila('AB1', '10'), fila('1099999002', '1099999002'), ...filasVacias(S, 3)];
    const a = analizar(S, filas);
    expect(a.conDatos).toBe(3);
    expect(a.listas).toBe(2);
    expect(a.conError).toBe(1);
    expect(a.conAviso).toBe(1);
    expect(a.primerError).toBe(1);
    expect(a.filas[3].nivel).toBe('vacia');
  });

  it('repetidas: iguales = aviso y van una vez; distintas = error en todas', () => {
    const filas = [fila('55', '10'), fila('55', '10'), fila('77', '1'), fila('X77', '1'), fila('x77', '2')];
    const a = analizar(S, filas);
    expect(a.filas[0].nivel).toBe('ok');
    expect(a.filas[1].nivel).toBe('aviso');
    expect(a.filas[1].copiaDe).toBe(0);
    // «77» no es «X77»: tesorería las guarda como personas distintas.
    expect(a.filas[2].nivel).toBe('ok');
    expect(a.filas[3].nivel).toBe('error');
    expect(a.filas[4].nivel).toBe('error');
    expect(filasListas(S, filas, a).map(f => f.numero)).toEqual([1, 3]);
  });

  it('desprendibles: la misma cédula en dos conceptos no es repetida', () => {
    const D = PLANTILLA_DESPRENDIBLES;
    const base = { No: '', Cedula: '55', Nombre: 'A', Ingreso: '', Retiro: '', Finca: '', Telefono: '', CONCEPTO: 'Q1',
      Desprendibles: '-', Certificaciones: '-', Cartas_Retiro: '-', Carta_Cesantias: '-', Entrevista_Retiro: '-', Correo: '', Confirmacion_Envio: '' };
    const a = analizar(D, [base, { ...base, CONCEPTO: 'Q2' }, { ...base, Nombre: 'B' }]);
    expect(a.filas[0].nivel).toBe('error');
    expect(a.filas[1].nivel).toBe('ok');
    expect(a.filas[2].nivel).toBe('error');
  });

  it('una fila que no cambió no se vuelve a validar (caché por fila)', () => {
    const cache = crearCache();
    const filas = [fila('1', '1'), fila('2', '2')];
    analizar(S, filas, cache);
    const revisada = cache.get(filas[0]);
    analizar(S, [filas[0], fila('3', '3')], cache);
    expect(cache.get(filas[0])).toBe(revisada);
  });

  it('20.000 filas se revisan en menos de dos segundos (en la máquina de pruebas, con poca CPU)', () => {
    const filas = Array.from({ length: 20_000 }, (_, i) => fila(String(1000000 + i), String(i * 10)));
    const inicio = performance.now();
    const a = analizar(S, filas);
    expect(a.listas).toBe(20_000);
    expect(performance.now() - inicio).toBeLessThan(2000);
  });

  it('correos: la misma cédula con dos correos distintos no se envía', () => {
    const a = analizar(CORREOS, [{ cedula: '1', correo: 'a@b.co' }, { cedula: '1', correo: 'c@d.co' }]);
    expect(a.conError).toBe(2);
  });
});
