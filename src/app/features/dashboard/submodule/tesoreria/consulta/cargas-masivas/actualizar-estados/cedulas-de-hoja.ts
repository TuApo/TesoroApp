import { leerCedula } from '../../../compartido/utiles/cedula';

/**
 * Lectura de la plantilla de «Actualizar estados»: una hoja con una columna de cédulas.
 *
 * La cédula de cada celda se lee de forma ESTRICTA con `leerCedula` (compartida con la pantalla
 * anterior): lo que no sea un número de cédula queda como fila con error y no se envía.
 */

export { leerCedula, otraForma } from '../../../compartido/utiles/cedula';
export type { CedulaLeida } from '../../../compartido/utiles/cedula';

export interface FilaDeHoja {
  /** Número de fila como lo ve la persona en Excel. */
  fila: number;
  /** Lo que trae la celda, como texto. */
  original: string;
  cedula: string | null;
  problema: string | null;
  /** Fila en la que ya salió esta cédula (no se envía dos veces). */
  repetidaDe: number | null;
}

export interface HojaLeida {
  filas: FilaDeHoja[];
  /** Título de la columna que se usó. */
  columna: string | null;
  /** Por qué no se pudo usar el archivo, o `null`. */
  problema: string | null;
}

const TITULOS_EXACTOS = [
  'CEDULA', 'CEDULA DE CIUDADANIA', 'NUMERO DE CEDULA', 'NUMERO DE DOCUMENTO', 'NUMERO DOCUMENTO', 'DOCUMENTO',
  'IDENTIFICACION', 'NUMERO DE IDENTIFICACION',
];
const FILAS_PARA_BUSCAR_TITULOS = 10;

function normalizarTitulo(valor: unknown): string {
  return String(valor ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
    .replace(/[_.]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Elige la columna de cédulas de una fila de títulos. Vale un título exacto («CEDULA», «NUMERO DE
 * DOCUMENTO»…); si no hay, la ÚNICA columna que contenga «CEDULA». Si hay varias candidatas («CEDULA»
 * y «CEDULA JEFE», o dos exactas) no se adivina: es un error que hay que resolver en el archivo.
 */
function columnaDeCedula(titulos: string[]): { indice: number; problema: string | null } {
  const exactas = titulos.map((t, i) => (TITULOS_EXACTOS.includes(t) ? i : -1)).filter(i => i >= 0);
  if (exactas.length === 1) return { indice: exactas[0], problema: null };
  const candidatas = exactas.length ? exactas : titulos.map((t, i) => (t.includes('CEDULA') ? i : -1)).filter(i => i >= 0);
  if (candidatas.length === 1) return { indice: candidatas[0], problema: null };
  if (candidatas.length > 1) {
    return {
      indice: -1,
      problema: `El archivo tiene varias columnas que podrían ser la cédula (${candidatas.map(i => `«${titulos[i]}»`).join(', ')}). `
        + 'Deja solo la columna CEDULA de las personas a inactivar.',
    };
  }
  return { indice: -1, problema: null };
}

export function cedulasDeHoja(filas: unknown[][] | null | undefined): HojaLeida {
  if (!filas || !filas.length) return { filas: [], columna: null, problema: 'El archivo está vacío.' };

  let fila = -1;
  let columna = -1;
  for (let i = 0; i < Math.min(FILAS_PARA_BUSCAR_TITULOS, filas.length) && fila < 0; i++) {
    const titulos = (filas[i] ?? []).map(normalizarTitulo);
    const elegida = columnaDeCedula(titulos);
    if (elegida.problema) return { filas: [], columna: null, problema: elegida.problema };
    if (elegida.indice >= 0) { fila = i; columna = elegida.indice; }
  }
  if (fila < 0) {
    return { filas: [], columna: null, problema: 'No se encontró la columna CEDULA en las primeras filas del archivo.' };
  }

  const vistas = new Map<string, number>();
  const salida: FilaDeHoja[] = [];
  for (let i = fila + 1; i < filas.length; i++) {
    const celda = filas[i]?.[columna];
    const leida = leerCedula(celda);
    if (!leida.cedula && !leida.problema) continue; // celda vacía
    const numero = i + 1;
    const repetidaDe = leida.cedula ? vistas.get(leida.cedula) ?? null : null;
    if (leida.cedula && repetidaDe === null) vistas.set(leida.cedula, numero);
    salida.push({ fila: numero, original: String(celda ?? '').trim(), cedula: leida.cedula, problema: leida.problema, repetidaDe });
  }
  if (!salida.length) {
    return { filas: [], columna: String(filas[fila][columna] ?? '').trim(), problema: 'La columna de cédulas no trae ninguna fila con datos.' };
  }
  return { filas: salida, columna: String(filas[fila][columna] ?? '').trim(), problema: null };
}
