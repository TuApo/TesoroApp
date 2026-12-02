import { MAX_BYTES_EMBELLECER, embellecerExcel } from './excel-bonito';

/** Un libro como el que arma el servidor (encabezados sin tilde, montos y estado). */
async function libroDelServidor(): Promise<Blob> {
  const modulo: any = await import('exceljs');
  const Workbook = modulo.Workbook ?? modulo.default?.Workbook;
  const libro = new Workbook();
  const hoja = libro.addWorksheet('Historial');
  hoja.addRow(['Cedula', 'Nombre', 'Valor autorizado', 'Valor ejecutado', 'Estado', 'Observacion']);
  hoja.addRow(['1099999001', 'ANA PEREZ', 150000, 142500, 'EJECUTADA', null]);
  hoja.addRow(['1099999002', 'LUIS ROJAS', 250000, null, 'PENDIENTE', 'Bicicleta']);
  const resumen = libro.addWorksheet('Resumen');
  resumen.addRow(['Informe de tesorería']);
  const datos = await libro.xlsx.writeBuffer();
  return new Blob([datos], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

async function leer(blob: Blob): Promise<any> {
  const modulo: any = await import('exceljs');
  const Workbook = modulo.Workbook ?? modulo.default?.Workbook;
  const libro = new Workbook();
  await libro.xlsx.load(await blob.arrayBuffer());
  return libro;
}

describe('embellecerExcel (presentación del Excel del servidor)', () => {
  it('pone tildes y color a los títulos, filtro, fila fija, pesos con «$» y el estado pintado, sin tocar los datos', async () => {
    const bonito = await embellecerExcel(await libroDelServidor());
    const libro = await leer(bonito);
    const hoja = libro.getWorksheet('Historial');

    expect(hoja.getRow(1).values.slice(1)).toEqual(['Cédula', 'Nombre', 'Valor autorizado', 'Valor ejecutado', 'Estado', 'Observación']);
    expect(hoja.getCell('A1').fill.fgColor.argb).toBe('FF21263C');
    expect(hoja.getCell('A1').font.bold).toBeTrue();
    expect(hoja.autoFilter).toBeTruthy();
    expect(hoja.views[0].ySplit).toBe(1);
    expect(hoja.getCell('C2').numFmt).toBe('"$" #,##0');
    expect(hoja.getCell('E2').fill.fgColor.argb).toBe('FFDCFCE7');   // ejecutada
    expect(hoja.getCell('E3').fill.fgColor.argb).toBe('FFFEF3C7');   // pendiente
    // Los datos, intactos.
    expect(hoja.getCell('A2').value).toBe('1099999001');
    expect(hoja.getCell('C3').value).toBe(250000);
    expect(hoja.getCell('F3').value).toBe('Bicicleta');
    // Una hoja sin fila de títulos no se toca.
    expect(libro.getWorksheet('Resumen').getCell('A1').fill).toBeUndefined();
  });

  it('si no puede leer el archivo, o es muy grande, devuelve el original tal cual', async () => {
    const falso = new Blob(['PK-no-es-un-xlsx']);
    expect(await embellecerExcel(falso)).toBe(falso);
    const grande = { size: MAX_BYTES_EMBELLECER + 1 } as Blob;
    expect(await embellecerExcel(grande)).toBe(grande);
  });
});
