/**
 * Da presentación al Excel que arma el servidor (`/v2/historial/excel`, `/v2/informes/excel`) antes de
 * guardarlo: títulos con tilde y con el color de la marca, filtro en la fila de títulos, fila fija,
 * pesos con «$», y el estado pintado (pendiente ámbar, ejecutada verde, anulada gris).
 *
 * No cambia ningún dato: solo formato. Si el libro es muy grande (el navegador tardaría) o algo falla
 * al leerlo, se devuelve el archivo original del servidor tal cual: la descarga nunca se pierde por esto.
 * exceljs se carga solo cuando alguien descarga.
 */

/** Por encima de este tamaño se entrega el original (≈ 35.000 filas del historial). */
export const MAX_BYTES_EMBELLECER = 6 * 1024 * 1024;

const TINTA_MARCA = 'FF21263C';
const BLANCO = 'FFFFFFFF';
const BORDE = 'FFCFD7E3';

const TILDES: Record<string, string> = {
  'Cedula': 'Cédula',
  'Observacion': 'Observación',
  'Fecha de ejecucion': 'Fecha de ejecución',
  'Sede autorizacion': 'Sede de autorización',
  'Sede ejecucion': 'Sede de ejecución',
  'Codigo autorizacion': 'Código de autorización',
  'Codigo ejecucion': 'Código de ejecución',
  'Monto atipico': 'Monto atípico',
  'Numero documento': 'Número de documento',
  'Telefono': 'Teléfono',
};

const COLOR_ESTADO: Record<string, string> = {
  PENDIENTE: 'FFFEF3C7',
  EJECUTADA: 'FFDCFCE7',
  ANULADA: 'FFE6EBF2',
  VENCIDA: 'FFE6EBF2',
};

const ES_DINERO = /^(valor|monto|saldo|deuda|total|cupo|ejecutado|autorizado|pendiente)/i;

export async function embellecerExcel(original: Blob): Promise<Blob> {
  if (!original || original.size === 0 || original.size > MAX_BYTES_EMBELLECER) return original;
  try {
    const modulo: any = await import('exceljs');
    const Workbook = modulo.Workbook ?? modulo.default?.Workbook;
    const libro = new Workbook();
    await libro.xlsx.load(await original.arrayBuffer());
    libro.eachSheet((hoja: any) => darFormato(hoja));
    const datos = await libro.xlsx.writeBuffer();
    return new Blob([datos], { type: original.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  } catch {
    return original;
  }
}

function darFormato(hoja: any): void {
  const titulos = hoja.getRow(1);
  const columnas: string[] = [];
  titulos.eachCell({ includeEmpty: false }, (celda: any, n: number) => {
    columnas[n] = typeof celda.value === 'string' ? celda.value : '';
  });
  const usadas = columnas.filter(Boolean).length;
  // Una hoja sin fila de títulos (p. ej. un resumen con rótulos sueltos) solo recibe la tipografía.
  if (usadas < 2) return;

  titulos.height = 30;
  titulos.eachCell({ includeEmpty: false }, (celda: any, n: number) => {
    const texto = columnas[n];
    if (texto && TILDES[texto]) celda.value = TILDES[texto];
    celda.font = { bold: true, color: { argb: BLANCO }, size: 11 };
    celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TINTA_MARCA } };
    celda.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    celda.border = { bottom: { style: 'thin', color: { argb: BORDE } } };
  });

  const ultima = columnas.length - 1;
  hoja.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ultima } };
  hoja.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];

  columnas.forEach((titulo, n) => {
    if (!titulo) return;
    const col = hoja.getColumn(n);
    if (ES_DINERO.test(titulo)) col.numFmt = '"$" #,##0';
  });

  const colEstado = columnas.findIndex(t => /^estado$/i.test(t));
  if (colEstado > 0) {
    hoja.getColumn(colEstado).eachCell({ includeEmpty: false }, (celda: any, fila: number) => {
      if (fila === 1) return;
      const color = COLOR_ESTADO[String(celda.value ?? '').trim().toUpperCase()];
      if (color) celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
    });
  }
}
