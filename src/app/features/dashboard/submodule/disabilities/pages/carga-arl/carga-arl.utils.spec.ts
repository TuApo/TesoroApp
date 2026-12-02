import {
  adivinarMapeo,
  enLotes,
  esPdf,
  filasDesdeTextoPdf,
  fechaIso,
  filaDeEncabezados,
  interpretarFilas,
  resumenArchivo,
  textoDiferencia,
  textoDocumento,
  type Celda,
} from './carga-arl.utils';

describe('Carga masiva ARL (S-3, 24-nov) · utilidades', () => {
  it('encuentra la fila de encabezados aunque arriba haya un titulo', () => {
    const filas: Celda[][] = [
      ['REPORTE DE TRABAJADORES ACTIVOS'],
      ['Empresa: TEMPORAL', null],
      ['Tipo de documento', 'Número de identificación', 'Nombre del trabajador', 'Fecha inicio cobertura'],
      ['CC', 1075263514, 'ANA PEREZ', new Date(2026, 3, 22)],
    ];
    expect(filaDeEncabezados(filas)).toBe(2);
    const m = adivinarMapeo(filas[2]);
    expect(m).toEqual({ tipoDocumento: 0, documento: 1, nombre: 2, fechaIngreso: 3 });
  });

  it('prefiere «fecha de ingreso» y no confunde el tipo de documento con el documento', () => {
    const m = adivinarMapeo(['TIPO DOC', 'DOCUMENTO', 'FECHA AFILIACION', 'FECHA DE INGRESO', 'NOMBRES']);
    expect(m.documento).toBe(1);
    expect(m.fechaIngreso).toBe(3);
    expect(m.nombre).toBe(4);
    expect(adivinarMapeo(['col1', 'col2']).documento).toBeNull();
  });

  it('lee las fechas de Excel y de texto con el dia primero', () => {
    expect(fechaIso(new Date(2026, 3, 22))).toBe('2026-04-22');
    expect(fechaIso(46134)).toBe('2026-04-22');
    expect(fechaIso('05/04/2026')).toBe('2026-04-05');
    expect(fechaIso('5-4-2026')).toBe('2026-04-05');
    expect(fechaIso('2026-04-05')).toBe('2026-04-05');
    expect(fechaIso('2026/04/05 00:00:00')).toBe('2026-04-05');
    expect(fechaIso('05/04/26')).toBe('2026-04-05');
    expect(fechaIso('31/02/2026')).toBeNull();
    expect(fechaIso('ACTIVO')).toBeNull();
    expect(fechaIso('')).toBeNull();
    expect(fechaIso(12)).toBeNull();
  });

  it('el documento numerico sale sin decimales', () => {
    expect(textoDocumento(1075263514)).toBe('1075263514');
    expect(textoDocumento(' 52.436.950 ')).toBe('52.436.950');
    expect(textoDocumento(null)).toBe('');
  });

  it('interpreta las filas, salta las vacias y resume lo que sirve', () => {
    const filas: Celda[][] = [
      ['Documento', 'Fecha ingreso'],
      [1075263514, '22/04/2026'],
      [null, null],
      ['', '01/10/2026'],
      [80001112, 'no se'],
    ];
    const r = interpretarFilas(filas, 0, { documento: 0, fechaIngreso: 1, nombre: null, tipoDocumento: null });
    expect(r.map((f) => f.filaExcel)).toEqual([2, 4, 5]);
    expect(r[0]).toEqual(jasmine.objectContaining({ documento: '1075263514', fechaIngreso: '2026-04-22' }));
    expect(r[2].fechaCruda).toBe('no se');
    expect(resumenArchivo(r)).toEqual({ total: 3, validas: 1, sinDocumento: 1, sinFecha: 1 });
  });

  it('parte en lotes y explica la diferencia', () => {
    expect(enLotes([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(textoDiferencia(0)).toBe('Mismo día');
    expect(textoDiferencia(3)).toBe('ARL 3 días después');
    expect(textoDiferencia(-1)).toBe('ARL 1 día antes');
    expect(textoDiferencia(null)).toBe('');
  });

  it('reconoce los encabezados del certificado de SURA (los que lee contratación)', () => {
    const m = adivinarMapeo(['Número identificación', 'Nombre', 'Fecha inicio afiliación', 'Tipo Cotizante', 'Clase de riesgo']);
    expect(m.documento).toBe(0);
    expect(m.nombre).toBe(1);
    expect(m.fechaIngreso).toBe(2);
    expect(m.tipoDocumento).toBeNull();
  });

  it('lee un PDF consolidado de la ARL: una fila por cédula, con su fecha de inicio de afiliación', () => {
    const texto = [
      'ARL SURA HACE CONSTAR que las personas relacionadas se encuentran afiliadas. NIT 800256161-9',
      'Número identificación Nombre Fecha inicio afiliación Tipo Cotizante',
      '900.000.001 ANA PRUEBA UNO 22/04/2026 DEPENDIENTE',
      '900000002 LUIS PRUEBA DOS 1/10/2026 DEPENDIENTE',
      'C.E. 765432 MARIA EXTRANJERA 05/03/2025 DEPENDIENTE',
      'Clase de riesgo 3, Porcentaje de cotización 2.436%',
    ].join('\n');
    const f = filasDesdeTextoPdf(texto);
    // Con un tipo de documento en el texto, contratación solo toma las cédulas que lo llevan:
    expect(f.map((x) => x.documento)).toEqual(['765432']);
    // Sin tipos, todas las del listado:
    const sinTipos = filasDesdeTextoPdf(texto.replace('C.E. ', ''));
    expect(sinTipos.map((x) => [x.documento, x.fechaIngreso])).toEqual([
      ['900000001', '2026-04-22'],
      ['900000002', '2026-10-01'],
      ['765432', '2025-03-05'],
    ]);
    expect(sinTipos[0].nombre).toBe('ANA PRUEBA UNO');
    expect(filasDesdeTextoPdf('')).toEqual([]);
    expect(esPdf('activos.PDF', '')).toBeTrue();
    expect(esPdf('activos.xlsx', 'application/vnd.ms-excel')).toBeFalse();
  });
});
