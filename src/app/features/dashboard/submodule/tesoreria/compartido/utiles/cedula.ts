/**
 * Lectura ESTRICTA de una cédula que viene de una celda de Excel o de un texto, para cargas que
 * escriben sobre una persona («Actualizar estados»). La comparten la pantalla nueva
 * (`tesoreria/consulta/cargas-masivas`) y la anterior (`treasury/pages/upload-treasury`).
 *
 * Existe porque la lectura anterior juntaba TODOS los dígitos de la celda: «12345678.0» se volvía
 * 123456780, «AB123456» 123456 y «1234567-8» 12345678, y el cambio caía sobre quien tuviera ese número.
 * Aquí solo vale:
 *  - una celda NUMÉRICA de Excel con un entero (1099999001),
 *  - un texto de solo cifras, también con el «.0» que deja Excel al guardar un número como texto,
 *  - una X seguida de cifras (permiso por protección temporal y extranjeros, como lo guarda tesorería).
 * Cualquier otra cosa se devuelve con su motivo y NO debe enviarse.
 */

export interface CedulaLeida {
  /** La cédula tal como se buscará, o `null` si la celda está vacía o no se entiende. */
  cedula: string | null;
  /** Por qué no se entiende (o `null`: celda válida o vacía). */
  problema: string | null;
}

const MAX_CIFRAS = 15;

export function leerCedula(valor: unknown): CedulaLeida {
  if (typeof valor === 'number') {
    if (Number.isInteger(valor) && valor > 0 && String(valor).length <= MAX_CIFRAS) return { cedula: String(valor), problema: null };
    return { cedula: null, problema: `«${valor}» no es una cédula: es un número con decimales o fuera de rango.` };
  }
  const texto = String(valor ?? '').trim().toUpperCase();
  if (!texto) return { cedula: null, problema: null };
  // «12345678.0»: un número guardado como texto por Excel. Solo se quita un «.0…» final de un texto de cifras.
  const conCeroDecimal = /^(\d+)\.0+$/.exec(texto);
  const limpio = conCeroDecimal ? conCeroDecimal[1] : texto;
  if (/^\d+$/.test(limpio) && limpio.length <= MAX_CIFRAS) return { cedula: limpio, problema: null };
  if (/^X\d+$/.test(limpio) && limpio.length <= MAX_CIFRAS + 1) return { cedula: limpio, problema: null };
  return {
    cedula: null,
    problema: `«${String(valor).trim()}» no se entiende como cédula: solo se aceptan cifras, o una X seguida de cifras. `
      + 'No se envía; corrígela en el archivo.',
  };
}

/** La misma cédula con y sin la X inicial: tesorería guarda los PPT y extranjeros de una de las dos formas. */
export function otraForma(cedula: string): string {
  return cedula.startsWith('X') ? cedula.slice(1) : `X${cedula}`;
}

/** Una fila de Excel que se rechazó al leer la cédula. */
export interface FilaRechazada {
  /** Número de fila como lo ve la persona en Excel. */
  fila: number;
  valor: string;
  problema: string;
}

/** Para poner un texto que viene del archivo dentro del `html` de un aviso. */
export function escaparHtml(texto: string): string {
  return texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

/** Lista HTML (escapada) de filas rechazadas, para un aviso de SweetAlert2. Muestra hasta `maximo`. */
export function filasRechazadasHtml(rechazadas: FilaRechazada[], maximo = 15): string {
  if (!rechazadas.length) return '';
  const visibles = rechazadas.slice(0, maximo)
    .map(r => `<li>Fila ${r.fila}: «${escaparHtml(r.valor)}»</li>`).join('');
  const resto = rechazadas.length > maximo ? `<li>… y ${rechazadas.length - maximo} más</li>` : '';
  return `<div style="text-align:left;color:#a33328;margin-top:10px"><p style="margin:0 0 4px"><b>${rechazadas.length} `
    + `${rechazadas.length === 1 ? 'fila rechazada' : 'filas rechazadas'} (no se envían)</b>: la cédula no se entiende `
    + '(solo cifras, o X y cifras).</p>'
    + `<ul style="max-height:150px;overflow-y:auto;margin:0;padding-left:18px">${visibles}${resto}</ul></div>`;
}
