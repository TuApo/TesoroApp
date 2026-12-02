import { PLANTILLA_DESPRENDIBLES, PLANTILLA_ESTADOS, PLANTILLA_SALDOS } from './catalogo';
import type { DefinicionPlantilla } from './definicion';

/** Cédula + correo, solo para probar sus validaciones de Excel. */
const CORREOS: DefinicionPlantilla = {
  id: 'correos-prueba', titulo: 'Correos', descripcion: 'Prueba', archivo: 'plantilla_correos_prueba', hoja: 'Correos',
  unica: 'cedula', maxFilas: 20_000, instrucciones: [],
  columnas: [
    { clave: 'cedula', titulo: 'Cedula', tipo: 'cedula', obligatoria: true, ayuda: 'Cédula', ejemplo: '1' },
    { clave: 'correo', titulo: 'Correo', tipo: 'correo', obligatoria: true, ayuda: 'Correo', ejemplo: 'a@b.co' },
  ],
};
import { leerMatriz } from './nucleo';
import { generarLibro, generarPlantilla, leerLibro, nombreDeArchivo } from './plantilla-excel';

async function abrir(blob: Blob): Promise<any> {
  const modulo: any = await import('exceljs');
  const Workbook = modulo?.Workbook ?? modulo?.default?.Workbook;
  const libro = new Workbook();
  await libro.xlsx.load(await blob.arrayBuffer());
  return libro;
}

describe('plantillas · Excel', () => {
  for (const def of [PLANTILLA_SALDOS, PLANTILLA_ESTADOS, PLANTILLA_DESPRENDIBLES]) {
    it(`${def.id}: la hoja de datos va PRIMERA, con los títulos exactos en la fila 1 y vacía`, async () => {
      const libro = await abrir(await generarPlantilla(def));
      const nombres = libro.worksheets.map((h: any) => h.name);
      expect(nombres).toEqual([def.hoja, 'Instrucciones']);
      const hoja = libro.worksheets[0];
      const titulos = def.columnas.map((_, j) => hoja.getRow(1).getCell(j + 1).value);
      expect(titulos).toEqual(def.columnas.map(c => c.titulo));
      // El ejemplo nunca está en la hoja de datos: no viaja.
      expect(hoja.actualRowCount).toBe(1);
      expect(hoja.views[0].state).toBe('frozen');
    });
  }

  it('cada título lleva su nota de ayuda y su color según sea obligatoria, opcional o informativa', async () => {
    const hoja = (await abrir(await generarPlantilla(PLANTILLA_SALDOS))).worksheets[0];
    const nota = hoja.getCell('A1').note;
    const texto = typeof nota === 'string' ? nota : nota.texts.map((t: any) => t.text).join('');
    expect(texto).toContain('obligatoria');
    expect(texto).toContain('X1234567');
    expect(hoja.getCell('A1').fill.fgColor.argb).toBe('FF0B6B58');
    expect(hoja.getCell('C1').fill.fgColor.argb).toBe('FF1565C0');
    expect(hoja.getCell('D1').fill.fgColor.argb).toBe('FF5C6660');
  });

  it('la cédula es TEXTO (sin notación científica) y el dinero lleva miles', async () => {
    const hoja = (await abrir(await generarPlantilla(PLANTILLA_SALDOS))).worksheets[0];
    expect(hoja.getColumn(1).numFmt).toBe('@');
    expect(hoja.getColumn(2).numFmt).toBe('#,##0');
  });

  it('trae validación de datos por columna y marca las cédulas repetidas', async () => {
    const hoja = (await abrir(await generarPlantilla(CORREOS))).worksheets[0];
    const validaciones = hoja.dataValidations.model;
    const cedula = validaciones['A2:A20001'] ?? hoja.getCell('A2').dataValidation;
    const correo = validaciones['B2:B20001'] ?? hoja.getCell('B2').dataValidation;
    expect(cedula?.type).toBe('custom');
    expect(correo?.type).toBe('custom');
    expect(hoja.conditionalFormattings.length).toBeGreaterThan(0);
  });

  it('las columnas de fecha piden DD/MM/AAAA en el Excel (como el campo de fecha común)', async () => {
    const hoja = (await abrir(await generarPlantilla(PLANTILLA_DESPRENDIBLES))).worksheets[0];
    const ingreso = hoja.getCell('D2').dataValidation;
    expect(hoja.getCell('D1').value).toBe('Ingreso');
    expect(ingreso?.type).toBe('custom');
    expect(String(ingreso?.formulae?.[0])).toContain('LEN(D2)=10');
    expect(String(ingreso?.formulae?.[0])).toContain('D2="-"');
    expect(hoja.getColumn(4).numFmt).toBe('@');
  });

  it('la hoja de ayuda explica cada columna y trae el ejemplo', async () => {
    const ayuda = (await abrir(await generarPlantilla(PLANTILLA_SALDOS))).getWorksheet('Instrucciones');
    const textos: string[] = [];
    ayuda.eachRow((fila: any) => fila.eachCell((c: any) => textos.push(String(c.value ?? ''))));
    const todo = textos.join(' | ');
    expect(todo).toContain('Actualización de saldos');
    expect(todo).toContain('DESCUENTO_FONDO');
    expect(todo).toContain('1099999001');
    expect(todo).toContain('NO se carga');
  });

  it('lo digitado sale en el mismo formato y se vuelve a leer igual (ida y vuelta)', async () => {
    const filas = [
      { cedula: '1099999001', saldo: '150000', descuento_fondo: '', temporal: 'APOYO LABORAL TS', usuaria: '' },
      { cedula: 'X5551234', saldo: '1.234,56', descuento_fondo: '20000', temporal: '', usuaria: 'LA NENA' },
    ];
    const blob = await generarLibro(PLANTILLA_SALDOS, filas);
    const leido = await leerLibro(blob);
    expect(leido.hoja).toBe('Saldos');
    const hoja = leerMatriz(PLANTILLA_SALDOS, leido.matriz)!;
    expect(hoja.filas.length).toBe(2);
    expect(hoja.filas[0]).toEqual(filas[0]);
    expect(hoja.filas[1]).toEqual(filas[1]);
  });

  it('al leer un libro se salta la hoja «Instrucciones» aunque vaya primera', async () => {
    const modulo: any = await import('exceljs');
    const libro = new (modulo?.Workbook ?? modulo?.default?.Workbook)();
    libro.addWorksheet('Instrucciones').addRow(['Lee esto']);
    const datos = libro.addWorksheet('Datos');
    datos.addRow(['CEDULA']);
    datos.addRow(['55']);
    const blob = new Blob([await libro.xlsx.writeBuffer()]);
    const leido = await leerLibro(blob);
    expect(leido.hoja).toBe('Datos');
    expect(leido.matriz[1][0]).toBe('55');
  });

  it('las fechas de Excel se leen como día/mes/año sin correrse por la zona horaria', async () => {
    const modulo: any = await import('exceljs');
    const libro = new (modulo?.Workbook ?? modulo?.default?.Workbook)();
    const hoja = libro.addWorksheet('Desprendibles');
    hoja.addRow(['Cedula', 'Ingreso']);
    const fila = hoja.addRow(['1003741601', new Date(Date.UTC(2026, 9, 14))]);
    fila.getCell(2).numFmt = 'dd/mm/yyyy';
    const leido = await leerLibro(new Blob([await libro.xlsx.writeBuffer()]));
    expect(leido.matriz[1][1]).toBe('14/10/2026');
  });

  it('nombre del archivo con el día de Bogotá', () => {
    expect(nombreDeArchivo(PLANTILLA_SALDOS, '', new Date('2026-11-13T03:00:00Z'))).toBe('plantilla_saldos_2026-11-12.xlsx');
    expect(nombreDeArchivo(PLANTILLA_SALDOS, 'digitado', new Date('2026-11-13T12:00:00Z'))).toBe('plantilla_saldos_digitado_2026-11-13.xlsx');
  });
});
