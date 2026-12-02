import { leerCedula } from '../utiles/cedula';

/**
 * Cómo se describe una plantilla de carga de tesorería (Excel + captura en la página, REQUISITOS §F8).
 *
 * Una sola descripción alimenta las tres caras de la carga, para que nunca digan cosas distintas:
 *  - el Excel que se descarga (títulos, formato, validación de datos, notas y hoja de ayuda),
 *  - la tabla editable de la página (columnas, validación en vivo, pegado desde Excel),
 *  - la lectura de un Excel ya lleno (los títulos y sus sinónimos).
 *
 * La validación de aquí es una AYUDA para corregir antes de enviar: el servidor sigue siendo quien
 * decide (la página manda el mismo JSON o el mismo archivo, al mismo endpoint).
 */

export type TipoColumna = 'texto' | 'cedula' | 'dinero' | 'entero' | 'correo' | 'enlace' | 'fecha' | 'lista';

/** Lo que la validación encontró en una celda o en una fila. `error` no se debe enviar; `aviso` sí, pero conviene mirarlo. */
export interface Hallazgo {
  nivel: 'error' | 'aviso';
  mensaje: string;
}

/** Una fila de la plantilla: el texto de cada columna, por su clave. */
export type FilaPlantilla = Readonly<Record<string, string>>;

export interface ColumnaPlantilla {
  /** Clave de la columna en la fila y en el JSON que se arma. */
  clave: string;
  /** Título EXACTO en la fila 1 del Excel. Es el que buscan el servidor y la lectura de archivos. */
  titulo: string;
  /** Otros títulos que también se reconocen al leer un Excel o un bloque pegado con títulos. */
  sinonimos?: readonly string[];
  /** Nombre corto en la página (si no se da, el título). */
  etiqueta?: string;
  tipo: TipoColumna;
  obligatoria?: boolean;
  /** Se muestra y viaja, pero el servidor no la usa para decidir nada. */
  informativa?: boolean;
  /** Qué va en la columna, en una frase (nota del título en Excel, ayuda en la página). */
  ayuda: string;
  /** Un valor de ejemplo, para la hoja de ayuda y el texto de la casilla vacía. */
  ejemplo: string;
  /** Valores permitidos, para `lista`. */
  opciones?: readonly string[];
  /** Máximo de caracteres. */
  maximo?: number;
  /** `dinero`: si se admiten valores negativos (por defecto no). */
  negativos?: boolean;
  /** `enlace`, `fecha`, `texto`: el valor que en la fuente significa «vacío» (en desprendibles, «-»). */
  vacioComo?: string;
  /** Ancho de la columna en Excel (caracteres) y en la página (px). */
  anchoExcel?: number;
  anchoWeb?: number;
  /** Regla propia, además de la del tipo. */
  validar?: (valor: string, fila: FilaPlantilla) => Hallazgo | null;
}

export interface DefinicionPlantilla {
  /** Identificador estable (para pruebas y para el nombre del archivo). */
  id: string;
  /** «Actualización de saldos». */
  titulo: string;
  /** Una frase: para qué sirve la plantilla. */
  descripcion: string;
  /** Nombre base del archivo, sin fecha ni extensión. */
  archivo: string;
  /** Nombre de la hoja de datos (la PRIMERA del libro: es la que leen el servidor y la página). */
  hoja: string;
  columnas: readonly ColumnaPlantilla[];
  /** Pasos para llenarla, en el orden en que se hacen. */
  instrucciones: readonly string[];
  /** Clave de la columna que identifica a la persona: no puede repetirse con datos distintos. */
  unica?: string;
  /** Otras columnas que, junto con `unica`, forman la clave (p. ej. cédula + concepto en desprendibles). */
  unicaJunto?: readonly string[];
  /** Máximo de filas que acepta el destino (el servidor tiene el suyo; este es el de la página). */
  maxFilas: number;
  /** Filas de ejemplo de la hoja de ayuda. Nunca están en la hoja de datos: no viajan. */
  ejemplos?: readonly Record<string, string>[];
}

// ── Validación de una celda ───────────────────────────────────────────────────────────────────────

/**
 * Montos con la MISMA lectura estricta del servidor de saldos (`CruceSaldos.monto`, ms-payroll):
 * entero (`150000`), decimales con coma (`1234,56`), miles con punto con o sin decimales (`50.000`,
 * `1.234,56`), con signo y símbolo de pesos delante. Todo lo demás (`1,234.56`, `50,000`, `12.5`) es
 * ambiguo: ¿miles o decimales?
 */
const MONTO = /^([+-]?)[\s ]*\$?[\s ]*([+-]?)[\s ]*(\d{1,15}|\d{1,15},\d{1,2}|\d{1,3}(?:\.\d{3}){1,4}(?:,\d{1,2})?)$/;

/** Un monto por encima de esto casi siempre es una cédula o un número pegado en la columna equivocada. */
export const MONTO_SOSPECHOSO = 100_000_000;

const CORREO = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
const FECHA = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

/** El valor de un monto ya leído (para avisos), o `null` si no se entiende. Exportado para las pruebas. */
export function leerMonto(texto: string): number | null {
  const m = MONTO.exec(texto.trim());
  if (!m || (m[1] && m[2])) return null;
  const numero = Number(m[3].replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(numero)) return null;
  return m[1] === '-' || m[2] === '-' ? -numero : numero;
}

function sinTildes(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Cómo se comparan títulos: sin tildes, mayúsculas, sin `_`, espacios repetidos ni puntos finales. */
export function normalizarTitulo(texto: unknown): string {
  return sinTildes(String(texto ?? '')).toUpperCase().replace(/[_\s.]+/g, ' ').trim();
}

/** Lo que hay que escribir en la casilla vacía: un ejemplo o lo obligatorio. */
export function textoGuia(c: ColumnaPlantilla): string {
  return c.ejemplo ? `Ej.: ${c.ejemplo}` : c.obligatoria ? 'Obligatoria' : '';
}

/** Valida UN valor según su columna. `null` = está bien (o está vacío y no es obligatorio). */
export function validarValor(c: ColumnaPlantilla, bruto: string, fila: FilaPlantilla = {}): Hallazgo | null {
  const valor = String(bruto ?? '').trim();
  const vacio = valor === '' || (!!c.vacioComo && valor === c.vacioComo);
  if (vacio) return c.obligatoria ? { nivel: 'error', mensaje: `${c.etiqueta ?? c.titulo} es obligatoria.` } : null;
  if (c.maximo && valor.length > c.maximo) {
    return { nivel: 'error', mensaje: `Máximo ${c.maximo} caracteres (tiene ${valor.length}).` };
  }
  const delTipo = validarTipo(c, valor);
  if (delTipo) return delTipo;
  return c.validar ? c.validar(valor, fila) : null;
}

function validarTipo(c: ColumnaPlantilla, valor: string): Hallazgo | null {
  switch (c.tipo) {
    case 'cedula': {
      const leida = leerCedula(valor);
      return leida.cedula ? null : { nivel: 'error', mensaje: 'Solo cifras, o una X seguida de cifras (sin puntos, guiones ni espacios).' };
    }
    case 'dinero': {
      const monto = leerMonto(valor);
      if (monto === null) {
        return { nivel: 'error', mensaje: `«${valor}» no se entiende como monto: escribe 150000 o 150.000 (centavos con coma: 1.234,56).` };
      }
      if (monto < 0 && !c.negativos) return { nivel: 'error', mensaje: 'No se admiten valores negativos.' };
      if (Math.abs(monto) >= MONTO_SOSPECHOSO) {
        return { nivel: 'aviso', mensaje: 'Valor muy alto: revisa que no sea una cédula o un número pegado en la columna equivocada.' };
      }
      return null;
    }
    case 'entero':
      return /^\d{1,15}$/.test(valor) ? null : { nivel: 'error', mensaje: 'Solo cifras, sin puntos ni signos.' };
    case 'correo':
      return CORREO.test(valor) ? null : { nivel: 'error', mensaje: `«${valor}» no es un correo válido (nombre@dominio.com).` };
    case 'enlace':
      if (/^https:\/\/\S+$/i.test(valor)) return null;
      if (/^http:\/\/\S+$/i.test(valor)) return { nivel: 'aviso', mensaje: 'El enlace no es seguro (http): la consulta solo abre enlaces https.' };
      return { nivel: 'error', mensaje: `Debe ser un enlace que empiece por https://${c.vacioComo ? ` (o «${c.vacioComo}» si no hay)` : ''}.` };
    case 'fecha': {
      // DD/MM/AAAA, como el campo de fecha común de tesorería (`compartido/campo-fecha`): día primero, año de 4 cifras.
      const m = FECHA.exec(valor);
      if (!m) return { nivel: 'error', mensaje: `«${valor}» no es una fecha DD/MM/AAAA (ej.: 14/10/2026).` };
      const [d, mes, a] = [Number(m[1]), Number(m[2]), Number(m[3])];
      if (a < 1900 || a > 2100) return { nivel: 'error', mensaje: `${valor}: el año no es razonable.` };
      const fecha = new Date(Date.UTC(a, mes - 1, d));
      const real = fecha.getUTCFullYear() === a && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === d;
      return real ? null : { nivel: 'error', mensaje: `${valor} no es una fecha que exista.` };
    }
    case 'lista': {
      const opciones = c.opciones ?? [];
      const ok = opciones.some(o => normalizarTitulo(o) === normalizarTitulo(valor));
      return ok ? null : { nivel: 'error', mensaje: `Debe ser una de: ${opciones.join(', ')}.` };
    }
    default:
      return null;
  }
}

/** La clave con la que se comparan filas repetidas (la cédula se lee estricta: `X55` y `x55` son la misma). */
export function claveUnica(c: ColumnaPlantilla, valor: string): string {
  const v = String(valor ?? '').trim();
  if (!v || (c.vacioComo && v === c.vacioComo)) return '';
  if (c.tipo === 'cedula') return leerCedula(v).cedula ?? '';
  return normalizarTitulo(v);
}
