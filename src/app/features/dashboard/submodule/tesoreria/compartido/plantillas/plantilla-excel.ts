import type { ColumnaPlantilla, DefinicionPlantilla, FilaPlantilla } from './definicion';
import { aMatriz, textoDeCelda } from './nucleo';

/**
 * El Excel de una plantilla de tesorería y la lectura de un Excel ya lleno.
 *
 * El libro que se descarga tiene DOS hojas, siempre en este orden:
 *  1. La hoja de datos (`def.hoja`): títulos en la fila 1 —que es donde los buscan el servidor y la
 *     página—, con color por tipo (obligatoria / opcional / informativa), nota de ayuda en cada
 *     título, fila de títulos fija, filtro, ancho y formato por columna (la cédula como TEXTO, para
 *     que Excel no la convierta en 1,0E+9) y validación de datos en cada columna. Va vacía: el
 *     ejemplo NO está aquí, para que nunca viaje como un dato.
 *  2. «Instrucciones»: cómo llenarla, qué va en cada columna y un ejemplo.
 *
 * Las librerías de hojas de cálculo pesan: se cargan solo cuando alguien descarga o abre un archivo.
 */

const VERDE = 'FF0B6B58';
const AZUL = 'FF1565C0';
const GRIS = 'FF5C6660';
const AMBAR = 'FF8A6420';
const BLANCO = 'FFFFFFFF';
const BORDE = 'FFD5DBD7';
const VERDE_SUAVE = 'FFE6F2EF';
const ROJO_SUAVE = 'FFFBEAE8';
const ROJO = 'FFA33328';
const GRIS_SUAVE = 'FFF4F6F4';

const TIPO_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Hojas cuyo nombre indica que son de ayuda y no datos (al leer un libro de varias hojas). */
export const HOJAS_DE_AYUDA = ['INSTRUCCIONES', 'AYUDA', 'LEEME', 'LÉEME'];

/** Nombre del archivo: `plantilla_saldos_2026-11-12.xlsx`. */
export function nombreDeArchivo(def: DefinicionPlantilla, sufijo = '', hoy = new Date()): string {
  const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(hoy);
  return `${def.archivo}${sufijo ? `_${sufijo}` : ''}_${dia}.xlsx`;
}

function colorDe(c: ColumnaPlantilla): string {
  if (c.informativa) return GRIS;
  return c.obligatoria ? VERDE : AZUL;
}

function letra(indice: number): string {
  let n = indice + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function formatoDe(c: ColumnaPlantilla): string {
  if (c.tipo === 'dinero') return '#,##0';
  if (c.tipo === 'entero') return '0';
  // Cédula, fecha (dd/mm/aaaa como texto), correo, enlace, lista y texto: como TEXTO, tal cual se escribe.
  return '@';
}

function queVa(c: ColumnaPlantilla): string {
  switch (c.tipo) {
    case 'cedula': return 'Cédula: solo cifras, o X y cifras';
    case 'dinero': return 'Pesos, sin centavos ni signos';
    case 'entero': return 'Número entero';
    case 'correo': return 'Correo electrónico';
    case 'enlace': return 'Enlace https://';
    case 'fecha': return 'Fecha DD/MM/AAAA';
    case 'lista': return `Una de: ${(c.opciones ?? []).join(', ')}`;
    default: return c.maximo ? `Texto (máx. ${c.maximo})` : 'Texto';
  }
}

/** La validación de datos de Excel para la columna (o `null` si no tiene). La fórmula es relativa a la fila 2. */
function validacionDe(c: ColumnaPlantilla, col: string): Record<string, unknown> | null {
  const base = {
    allowBlank: !c.obligatoria, showErrorMessage: true, errorStyle: 'stop', errorTitle: c.titulo,
    showInputMessage: true, promptTitle: c.titulo.slice(0, 32), prompt: c.ayuda.slice(0, 250),
  };
  const celda = `${col}2`;
  switch (c.tipo) {
    case 'cedula':
      return { ...base, type: 'custom',
        formulae: [`AND(LEN(${celda})<=16,OR(ISNUMBER(--${celda}),AND(UPPER(LEFT(${celda},1))="X",ISNUMBER(--MID(${celda},2,20)))))`],
        error: 'Solo cifras, o una X seguida de cifras. Sin puntos, guiones ni espacios.' };
    case 'dinero':
      return { ...base, type: 'decimal', operator: c.negativos ? 'between' : 'greaterThanOrEqual',
        formulae: c.negativos ? [-999999999999, 999999999999] : [0], error: c.negativos ? 'Debe ser un número.' : 'Debe ser un número mayor o igual a cero.' };
    case 'entero':
      return { ...base, type: 'whole', operator: 'greaterThanOrEqual', formulae: [0], error: 'Debe ser un número entero.' };
    case 'correo':
      return { ...base, type: 'custom',
        formulae: [`AND(ISERROR(FIND(" ",${celda})),ISNUMBER(FIND("@",${celda})),ISNUMBER(FIND(".",${celda},FIND("@",${celda}))))`],
        error: 'Escribe un correo válido: nombre@dominio.com' };
    case 'enlace':
      return { ...base, type: 'custom',
        formulae: [c.vacioComo ? `OR(${celda}="${c.vacioComo}",LEFT(LOWER(${celda}),8)="https://")` : `LEFT(LOWER(${celda}),8)="https://"`],
        error: `Debe empezar por https://${c.vacioComo ? ` o ser «${c.vacioComo}»` : ''}.` };
    case 'fecha':
      // Texto DD/MM/AAAA (la columna es texto): 10 caracteres con barras en la 3.ª y 6.ª posición, o el vacío de la fuente.
      return { ...base, type: 'custom',
        formulae: [`OR(${c.vacioComo ? `${celda}="${c.vacioComo}",` : ''}AND(LEN(${celda})=10,MID(${celda},3,1)="/",MID(${celda},6,1)="/",`
          + `ISNUMBER(--LEFT(${celda},2)),ISNUMBER(--MID(${celda},4,2)),ISNUMBER(--RIGHT(${celda},4))))`],
        error: `Escribe la fecha como DD/MM/AAAA (14/10/2026)${c.vacioComo ? ` o «${c.vacioComo}»` : ''}.` };
    case 'lista':
      return c.opciones?.length
        ? { ...base, type: 'list', formulae: [`"${c.opciones.join(',')}"`], error: `Elige una de: ${c.opciones.join(', ')}.` }
        : null;
    default:
      return c.maximo
        ? { ...base, type: 'textLength', operator: 'lessThanOrEqual', formulae: [c.maximo], error: `Máximo ${c.maximo} caracteres.` }
        : null;
  }
}

async function cargarExcelJS(): Promise<any> {
  const modulo: any = await import('exceljs');
  const Workbook = modulo?.Workbook ?? modulo?.default?.Workbook;
  if (!Workbook) throw new Error('No se pudo cargar la librería de Excel.');
  return Workbook;
}

/**
 * Arma el libro de la plantilla. Con `filas` la hoja de datos trae esas filas (es «lo digitado en la
 * página, en Excel»): el mismo archivo que la persona habría llenado a mano.
 */
export async function generarLibro(def: DefinicionPlantilla, filas: readonly FilaPlantilla[] = []): Promise<Blob> {
  const Workbook = await cargarExcelJS();
  const libro = new Workbook();
  libro.creator = 'TuApo · Tesorería';
  libro.created = new Date();
  libro.title = `Plantilla: ${def.titulo}`;

  const ultima = def.maxFilas + 1;
  const hoja = libro.addWorksheet(def.hoja.slice(0, 31), {
    properties: { tabColor: { argb: VERDE } },
    views: [{ state: 'frozen', ySplit: 1, xSplit: 0, activeCell: 'A2', showGridLines: true }],
  });

  hoja.columns = def.columnas.map(c => ({
    key: c.clave,
    width: c.anchoExcel ?? Math.max(14, Math.min(48, c.titulo.length + 6)),
    style: { numFmt: formatoDe(c), alignment: { vertical: 'middle' } },
  }));

  // Títulos.
  const titulos = hoja.getRow(1);
  def.columnas.forEach((c, j) => {
    const celda = titulos.getCell(j + 1);
    celda.value = c.titulo;
    celda.font = { bold: true, color: { argb: BLANCO }, size: 11 };
    celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colorDe(c) } };
    celda.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    celda.border = { bottom: { style: 'medium', color: { argb: 'FF063F34' } }, right: { style: 'thin', color: { argb: BLANCO } } };
    celda.numFmt = '@';
    celda.note = {
      texts: [
        { font: { bold: true, size: 10 }, text: `${c.titulo}${c.obligatoria ? ' (obligatoria)' : c.informativa ? ' (informativa)' : ' (opcional)'}\n` },
        { font: { size: 10 }, text: `${c.ayuda}\n` },
        { font: { italic: true, size: 10 }, text: `Ejemplo: ${c.ejemplo}` },
      ],
      margins: { insetmode: 'auto' },
    };
  });
  titulos.height = 34;

  // Datos (solo si se exporta lo digitado).
  const matriz = aMatriz(def, filas).slice(1);
  matriz.forEach((valores, i) => {
    const fila = hoja.getRow(i + 2);
    def.columnas.forEach((c, j) => {
      const texto = valores[j] ?? '';
      // Cifras puras de dinero/entero como número (así suma Excel); todo lo demás como texto tal cual.
      fila.getCell(j + 1).value = (c.tipo === 'dinero' || c.tipo === 'entero') && /^\d{1,15}$/.test(texto) ? Number(texto) : texto;
    });
  });

  // Validación de datos por columna.
  def.columnas.forEach((c, j) => {
    const col = letra(j);
    const v = validacionDe(c, col);
    if (v) hoja.dataValidations.add(`${col}2:${col}${ultima}`, v);
  });

  // La persona repetida se pinta de rojo mientras se llena.
  const unica = def.unica ? def.columnas.findIndex(c => c.clave === def.unica) : -1;
  if (unica >= 0) {
    const col = letra(unica);
    hoja.addConditionalFormatting({
      ref: `${col}2:${col}${ultima}`,
      rules: [{
        type: 'expression', priority: 1,
        formulae: [`AND(${col}2<>"",COUNTIF($${col}$2:$${col}$${ultima},${col}2)>1)`],
        style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: ROJO_SUAVE } }, font: { color: { argb: ROJO }, bold: true } },
      }],
    });
  }
  hoja.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: def.columnas.length } };

  agregarAyuda(libro, def);

  const datos = await libro.xlsx.writeBuffer();
  return new Blob([datos], { type: TIPO_MIME });
}

function agregarAyuda(libro: any, def: DefinicionPlantilla): void {
  const ayuda = libro.addWorksheet('Instrucciones', { properties: { tabColor: { argb: AMBAR } }, views: [{ showGridLines: false }] });
  ayuda.columns = [{ width: 4 }, { width: 26 }, { width: 16 }, { width: 58 }, { width: 30 }, { width: 26 }];
  const borde = { style: 'thin', color: { argb: BORDE } };
  let r = 1;

  const titulo = ayuda.getCell(`B${r}`);
  titulo.value = def.titulo;
  titulo.font = { bold: true, size: 18, color: { argb: VERDE } };
  ayuda.getRow(r).height = 30;
  r++;
  const sub = ayuda.getCell(`B${r}`);
  sub.value = def.descripcion;
  sub.font = { size: 11, color: { argb: GRIS } };
  ayuda.mergeCells(`B${r}:F${r}`);
  sub.alignment = { wrapText: true, vertical: 'top' };
  ayuda.getRow(r).height = 32;
  r += 2;

  const seccion = (texto: string) => {
    const c = ayuda.getCell(`B${r}`);
    c.value = texto;
    c.font = { bold: true, size: 13, color: { argb: VERDE } };
    c.border = { bottom: { style: 'medium', color: { argb: VERDE } } };
    ayuda.mergeCells(`B${r}:F${r}`);
    r++;
  };

  seccion('Cómo llenarla');
  const pasos = [
    ...def.instrucciones,
    `Llena solo la hoja «${def.hoja}». No cambies ni muevas los títulos de la fila 1: así se reconoce cada columna.`,
    'Una fila por persona, sin filas de totales ni comentarios. Las filas vacías se ignoran.',
    'Si copias de otro Excel, pega con «Pegado especial › Valores» para no traer formatos ni fórmulas.',
    'Guarda como libro de Excel (.xlsx). También puedes pegar estas filas directamente en la tabla de la página.',
  ];
  pasos.forEach((paso, i) => {
    const n = ayuda.getCell(`B${r}`);
    n.value = i + 1;
    n.font = { bold: true, color: { argb: BLANCO } };
    n.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERDE } };
    n.alignment = { horizontal: 'center', vertical: 'top' };
    const t = ayuda.getCell(`C${r}`);
    t.value = paso;
    t.alignment = { wrapText: true, vertical: 'top' };
    ayuda.mergeCells(`C${r}:F${r}`);
    ayuda.getRow(r).height = Math.max(18, Math.ceil(paso.length / 95) * 16);
    r++;
  });
  r++;

  seccion('Qué va en cada columna');
  const enc = ['Columna', 'Uso', 'Qué escribir', 'Formato', 'Ejemplo'];
  enc.forEach((texto, k) => {
    const c = ayuda.getCell(r, k + 2);
    c.value = texto;
    c.font = { bold: true, color: { argb: BLANCO } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GRIS } };
    c.alignment = { vertical: 'middle' };
  });
  r++;
  def.columnas.forEach((col, i) => {
    const valores = [col.titulo, col.obligatoria ? 'Obligatoria' : col.informativa ? 'Informativa' : 'Opcional', col.ayuda, queVa(col), col.ejemplo];
    valores.forEach((texto, k) => {
      const c = ayuda.getCell(r, k + 2);
      c.value = texto;
      c.alignment = { wrapText: true, vertical: 'top' };
      c.border = { bottom: borde };
      if (i % 2) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GRIS_SUAVE } };
      if (k === 0) c.font = { bold: true, color: { argb: colorDe(col) } };
      if (k === 4) c.numFmt = '@';
    });
    ayuda.getRow(r).height = Math.max(18, Math.ceil(col.ayuda.length / 60) * 15);
    r++;
  });
  r++;

  if (def.ejemplos?.length) {
    seccion(`Ejemplo (NO se carga: solo se lee la hoja «${def.hoja}»)`);
    def.columnas.forEach((col, k) => {
      const c = ayuda.getCell(r, k + 2);
      c.value = col.titulo;
      c.font = { bold: true, color: { argb: BLANCO } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colorDe(col) } };
    });
    r++;
    def.ejemplos.forEach(ej => {
      def.columnas.forEach((col, k) => {
        const c = ayuda.getCell(r, k + 2);
        c.value = ej[col.clave] ?? '';
        c.numFmt = '@';
        c.font = { italic: true, color: { argb: GRIS } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERDE_SUAVE } };
        c.border = { bottom: borde };
      });
      r++;
    });
    r++;
  }

  const leyenda = [
    { color: VERDE, texto: 'Título verde: columna obligatoria.' },
    { color: AZUL, texto: 'Título azul: opcional (vacía = no cambia).' },
    { color: GRIS, texto: 'Título gris: informativa (se muestra, no decide nada).' },
  ];
  seccion('Colores');
  leyenda.forEach(l => {
    const c = ayuda.getCell(`B${r}`);
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: l.color } };
    const t = ayuda.getCell(`C${r}`);
    t.value = l.texto;
    ayuda.mergeCells(`C${r}:F${r}`);
    r++;
  });
}

/** La plantilla vacía, lista para descargar. */
export function generarPlantilla(def: DefinicionPlantilla): Promise<Blob> {
  return generarLibro(def, []);
}

// ── Lectura ───────────────────────────────────────────────────────────────────────────────────────

export interface LibroLeido {
  /** Nombre de la hoja que se leyó. */
  hoja: string;
  /** Todas las hojas del libro. */
  hojas: string[];
  /** Celdas de la hoja como textos (ver `textoDeCelda`). */
  matriz: string[][];
}

/**
 * Lee la hoja de datos de un Excel: la PRIMERA que no sea de ayuda («Instrucciones»), igual que el
 * servidor lee la primera. Cada celda se convierte a texto sin interpretar nada dudoso (las fechas de
 * Excel, como día/mes/año, sin desplazarse por la zona horaria).
 */
export async function leerLibro(archivo: Blob, maximoFilas = 50_000): Promise<LibroLeido> {
  const XLSX: any = await import('xlsx');
  const libro = XLSX.read(await archivo.arrayBuffer(), { type: 'array', cellDates: false, cellNF: true });
  const hojas: string[] = libro.SheetNames ?? [];
  const nombre = hojas.find(h => !HOJAS_DE_AYUDA.includes(String(h).toUpperCase().trim())) ?? hojas[0];
  const hoja = nombre ? libro.Sheets[nombre] : null;
  if (!hoja || !hoja['!ref']) return { hoja: nombre ?? '', hojas, matriz: [] };
  const rango = XLSX.utils.decode_range(hoja['!ref']);
  const ultimaFila = Math.min(rango.e.r, rango.s.r + maximoFilas);
  // Un libro con formato aplicado a columnas enteras puede declarar 16.384 columnas: se leen las primeras 80.
  const ultimaColumna = Math.min(rango.e.c, rango.s.c + 80);
  const matriz: string[][] = [];
  for (let f = rango.s.r; f <= ultimaFila; f++) {
    const fila: string[] = [];
    for (let c = rango.s.c; c <= ultimaColumna; c++) {
      fila.push(textoDeCeldaXlsx(XLSX, hoja[XLSX.utils.encode_cell({ r: f, c })]));
    }
    matriz.push(fila);
  }
  return { hoja: nombre, hojas, matriz };
}

function textoDeCeldaXlsx(XLSX: any, celda: any): string {
  if (!celda) return '';
  if (celda.t === 'n' && typeof celda.v === 'number' && celda.z && XLSX.SSF?.is_date?.(celda.z)) {
    const d = XLSX.SSF.parse_date_code(celda.v);
    if (d && d.y) return `${String(d.d).padStart(2, '0')}/${String(d.m).padStart(2, '0')}/${d.y}`;
  }
  if (celda.t === 'e') return '';
  return textoDeCelda(celda.v);
}
