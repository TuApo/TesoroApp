/**
 * Exportación a Excel de los reportes densos de FinCore (balance, auxiliar): un .xlsx real con
 * encabezado del reporte (empresa, título, rango), fila de títulos con el color de la marca,
 * paneles congelados, NÚMEROS COMO NÚMEROS con formato contable (negativos entre paréntesis),
 * sangría por nivel y filas de agrupación/total en negrita. `exceljs` se carga bajo demanda.
 */

export interface ColumnaExcel {
  titulo: string;
  /** Ancho en caracteres (por defecto según el contenido). */
  ancho?: number;
  /** Columna de cifras: número con formato contable y alineado a la derecha. */
  cifra?: boolean;
}

export interface FilaExcel {
  celdas: (string | number | null)[];
  /** grupo = subtotal de agrupación · total = fila de totales. */
  estilo?: 'grupo' | 'total';
  /** Sangría (niveles) que se aplica a la columna `columnaSangria`. */
  sangria?: number;
}

export interface LibroExcel {
  archivo: string;
  hoja: string;
  titulo: string;
  subtitulos: string[];
  columnas: ColumnaExcel[];
  filas: FilaExcel[];
  /** Índice (0) de la columna a la que se le aplica la sangría. */
  columnaSangria?: number;
}

const COLOR_ENCABEZADO = 'FF21263C';
const COLOR_GRUPO = 'FFF1F4F9';
const FORMATO_CIFRA = '#,##0.00;(#,##0.00);"-"';

export async function exportarExcel(libro: LibroExcel): Promise<void> {
  const mod: any = await import('exceljs');
  const Workbook = mod?.Workbook ?? mod?.default?.Workbook;
  if (!Workbook) throw new Error('No se pudo cargar ExcelJS');
  const wb = new Workbook();
  wb.creator = 'Tu Apo · Contabilidad';
  wb.created = new Date();

  const nombreHoja = libro.hoja.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31) || 'Reporte';
  const filaTitulos = 2 + libro.subtitulos.length + 1;
  const ws = wb.addWorksheet(nombreHoja, { views: [{ state: 'frozen', ySplit: filaTitulos }] });

  // Encabezado del reporte.
  const t = ws.addRow([libro.titulo]);
  t.font = { bold: true, size: 14 };
  for (const s of libro.subtitulos) ws.addRow([s]).font = { size: 10, color: { argb: 'FF5B6477' } };
  ws.addRow([]);

  // Títulos de columna.
  const cab = ws.addRow(libro.columnas.map(c => c.titulo));
  cab.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10.5 };
  cab.height = 20;
  cab.eachCell((cell: any, n: number) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR_ENCABEZADO } };
    cell.alignment = { vertical: 'middle', horizontal: libro.columnas[n - 1]?.cifra ? 'right' : 'left' };
  });

  // Datos.
  for (const f of libro.filas) {
    const r = ws.addRow(f.celdas.map(v => (v === null || v === undefined ? '' : v)));
    libro.columnas.forEach((c, i) => {
      const cell = r.getCell(i + 1);
      if (c.cifra) {
        cell.numFmt = FORMATO_CIFRA;
        cell.alignment = { horizontal: 'right' };
      }
    });
    if (f.sangria && libro.columnaSangria !== undefined) {
      r.getCell(libro.columnaSangria + 1).alignment = { indent: Math.min(f.sangria * 2, 15) };
    }
    if (f.estilo === 'grupo') {
      r.font = { bold: true };
      r.eachCell({ includeEmpty: true }, (cell: any) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR_GRUPO } };
      });
    } else if (f.estilo === 'total') {
      r.font = { bold: true };
      r.eachCell({ includeEmpty: true }, (cell: any) => {
        cell.border = { top: { style: 'thin' }, bottom: { style: 'double' } };
      });
    }
  }

  // Anchos: los pedidos o según el contenido (tope 60).
  libro.columnas.forEach((c, i) => {
    let ancho = c.ancho ?? Math.max(10, c.titulo.length + 2);
    if (!c.ancho) {
      for (const f of libro.filas) {
        const v = f.celdas[i];
        const largo = typeof v === 'number' ? 16 : String(v ?? '').length + (f.sangria ?? 0) * 2 + 2;
        ancho = Math.max(ancho, Math.min(60, largo));
      }
    }
    ws.getColumn(i + 1).width = ancho;
  });
  ws.autoFilter = { from: { row: filaTitulos, column: 1 }, to: { row: filaTitulos, column: libro.columnas.length } };

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${libro.archivo.replace(/[^\w\-áéíóúñÁÉÍÓÚÑ ]+/g, '_')}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Texto sin tildes y en minúscula, para filtros tolerantes («depositos» encuentra «Depósitos»). */
export function normalizar(t: string | null | undefined): string {
  return (t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}
