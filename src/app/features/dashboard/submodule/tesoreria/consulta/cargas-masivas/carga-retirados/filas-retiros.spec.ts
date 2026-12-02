import {
  MAXIMO_FILAS_RETIROS, diaDeFecha, diaDeSerie, fechaDeCelda, retirosDeMatriz, retirosDeTabla,
} from './filas-retiros';

describe('Carga de retirados · lectura de la plantilla', () => {

  describe('fechas de Excel', () => {
    it('un número de serie pasa a AAAA-MM-DD (sistema de 1900, con su 29/02/1900 inventado)', () => {
      expect(diaDeSerie(46341)).toBe('2026-11-15');
      expect(diaDeSerie(45658)).toBe('2025-01-01');
      expect(diaDeSerie(1)).toBe('1900-01-01');
      expect(diaDeSerie(59)).toBe('1900-02-28');
      expect(diaDeSerie(60)).toBeNull();
      expect(diaDeSerie(61)).toBe('1900-03-01');
    });

    it('la hora de la celda se descarta y el sistema de 1904 también se entiende', () => {
      expect(diaDeSerie(46341.75)).toBe('2026-11-15');
      expect(diaDeSerie(44879, true)).toBe('2026-11-15');
    });

    it('lo que no es una fecha razonable no se convierte', () => {
      expect(diaDeSerie(0)).toBeNull();
      expect(diaDeSerie(-3)).toBeNull();
      expect(diaDeSerie(Number.NaN)).toBeNull();
      // Una cédula pegada en la columna de la fecha.
      expect(diaDeSerie(1099999001)).toBeNull();
    });

    it('un Date a medianoche UTC o a medianoche local da el mismo día, sin correrse', () => {
      expect(diaDeFecha(new Date(Date.UTC(2026, 10, 15)))).toBe('2026-11-15');
      expect(diaDeFecha(new Date(2026, 10, 15))).toBe('2026-11-15');
      expect(diaDeFecha(new Date(Number.NaN))).toBeNull();
    });

    it('fechaDeCelda: número y Date → AAAA-MM-DD; un texto viaja tal cual; un número raro, como texto', () => {
      expect(fechaDeCelda(46341)).toBe('2026-11-15');
      expect(fechaDeCelda(new Date(Date.UTC(2026, 10, 15)))).toBe('2026-11-15');
      expect(fechaDeCelda(' 15/11/2026 ')).toBe('15/11/2026');
      expect(fechaDeCelda('15-nov')).toBe('15-nov');
      expect(fechaDeCelda(1099999001)).toBe('1099999001');
      expect(fechaDeCelda('')).toBe('');
      expect(fechaDeCelda(null)).toBe('');
    });
  });

  describe('hoja de Excel', () => {
    it('lee CEDULA, FECHA_RETIRO y OBSERVACION con su número de fila de Excel', () => {
      const lectura = retirosDeMatriz([
        ['CEDULA', 'FECHA_RETIRO', 'OBSERVACION'],
        [1099999001, 46341, 'Renuncia'],
        ['X5551234', '14/11/2026', ''],
        ['', '', ''],
        ['12345678.0', 46340.5, '  Fin de obra  '],
      ]);
      expect(lectura.problema).toBeNull();
      expect(lectura.noEnviadas).toEqual([]);
      expect(lectura.filas).toEqual([
        { fila: 2, cedula: '1099999001', fecha_retiro: '2026-11-15', observacion: 'Renuncia' },
        { fila: 3, cedula: 'X5551234', fecha_retiro: '14/11/2026', observacion: null },
        { fila: 5, cedula: '12345678', fecha_retiro: '2026-11-14', observacion: 'Fin de obra' },
      ]);
    });

    it('la cédula se lee ESTRICTA: la que no se entiende (o falta) no viaja y se dice por qué', () => {
      const lectura = retirosDeMatriz([
        ['Cédula', 'Fecha de retiro'],
        ['1.099.999.001', 46341],
        ['AB123456', 46341],
        ['', 46341],
        [1099999002, 46341],
      ]);
      expect(lectura.filas.map(f => f.cedula)).toEqual(['1099999002']);
      expect(lectura.noEnviadas.map(n => n.fila)).toEqual([2, 3, 4]);
      expect(lectura.noEnviadas[0].original).toBe('1.099.999.001');
      expect(lectura.noEnviadas[0].problema).toContain('no se entiende como cédula');
      expect(lectura.noEnviadas[2].problema).toContain('Falta la cédula');
    });

    it('encuentra los títulos más abajo (con sinónimos), ignora las demás columnas y respeta dónde empieza la hoja', () => {
      const lectura = retirosDeMatriz([
        ['Reporte de retiros noviembre'],
        [],
        ['NOMBRE', 'NUMERO DE DOCUMENTO', 'FINCA', 'FECHA DE RETIRO'],
        ['PEREZ JUAN', '1099999001', 'LA NENA', 46341],
      ], { primeraFila: 4 });
      expect(lectura.problema).toBeNull();
      expect(lectura.ignorados).toEqual(['NOMBRE', 'FINCA']);
      expect(lectura.filas).toEqual([{ fila: 7, cedula: '1099999001', fecha_retiro: '2026-11-15', observacion: null }]);
    });

    it('sin las columnas obligatorias, con dos columnas de cédula o vacía, no se usa', () => {
      expect(retirosDeMatriz([['CEDULA'], ['1099999001']]).problema).toContain('CEDULA y FECHA_RETIRO');
      expect(retirosDeMatriz([['CEDULA', 'CEDULA', 'FECHA_RETIRO']]).problema).toContain('varias columnas');
      expect(retirosDeMatriz([]).problema).toBe('El archivo está vacío.');
      expect(retirosDeMatriz([['CEDULA', 'FECHA_RETIRO']]).problema).toContain('ninguna fila con datos');
    });

    it(`más de ${MAXIMO_FILAS_RETIROS} filas con datos no se envían: hay que dividir la lista`, () => {
      const filas = Array.from({ length: MAXIMO_FILAS_RETIROS + 1 }, (_, i) => [String(1000000 + i), 46341]);
      const lectura = retirosDeMatriz([['CEDULA', 'FECHA_RETIRO'], ...filas]);
      expect(lectura.filas).toEqual([]);
      expect(lectura.problema).toContain('máximo por carga es 2.000');
      expect(retirosDeMatriz([['CEDULA', 'FECHA_RETIRO'], ...filas.slice(1)]).filas.length).toBe(MAXIMO_FILAS_RETIROS);
    });
  });

  describe('tabla de la página', () => {
    it('usa la posición en la tabla como número de fila; la fecha va tal cual; vacía no es problema', () => {
      const lectura = retirosDeTabla([
        { cedula: '1099999001', fecha_retiro: '15/11/2026', observacion: '' },
        { cedula: '', fecha_retiro: '', observacion: '' },
        { cedula: '12-34', fecha_retiro: '15/11/2026', observacion: 'x' },
      ]);
      expect(lectura.filas).toEqual([{ fila: 1, cedula: '1099999001', fecha_retiro: '15/11/2026', observacion: null }]);
      expect(lectura.noEnviadas.map(n => n.fila)).toEqual([3]);
      expect(retirosDeTabla([{ cedula: '', fecha_retiro: '', observacion: '' }])).toEqual(
        { filas: [], noEnviadas: [], ignorados: [], problema: null });
    });
  });
});
