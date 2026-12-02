import type { FilaPlantilla } from '../../../compartido/plantillas/definicion';
import type { FilaSaldo } from '../../servicios/saldos-api';

/**
 * De la tabla de la página (componente común de plantillas, `PLANTILLA_SALDOS`) al cuerpo de
 * `POST /v2/saldos/previsualizar`. La tabla, el pegado y la validación en vivo viven en
 * `compartido/plantillas/`; aquí solo se arma lo que viaja, con la misma regla de siempre:
 * los montos tecleados NO se reescriben.
 */

/**
 * Un valor de dinero tal como debe viajar. Si son solo cifras (`150000`) va como NÚMERO, que es
 * lo que pide el servidor para lo digitado en la web. Cualquier otra forma (`150.000`, `1.234,56`,
 * `$ 50.000`, `1,234.56`…) viaja como texto, sin tocar: qué formas se aceptan y cuáles son
 * ambiguas lo decide el servidor, con las mismas reglas que aplica al Excel, y explica cada rechazo.
 */
export function valorDeDinero(texto: string | null | undefined): string | number | null {
  const limpio = String(texto ?? '').trim();
  if (limpio === '') return null;
  return /^-?\d{1,15}$/.test(limpio) ? Number(limpio) : limpio;
}

function texto(fila: FilaPlantilla, clave: string): string {
  return String(fila[clave] ?? '').trim();
}

function vacia(fila: FilaPlantilla): boolean {
  return ['cedula', 'saldo', 'descuento_fondo', 'temporal', 'usuaria'].every(c => !texto(fila, c));
}

/**
 * Las filas con algo escrito, tal como las espera `POST /v2/saldos/previsualizar`. TODAS viajan,
 * también las que la tabla marca con error: el servidor las juzga con sus reglas y las devuelve
 * como inválidas con su motivo, con el número de fila que la persona ve en la tabla.
 */
export function aFilasDeSolicitud(filas: readonly FilaPlantilla[]): FilaSaldo[] {
  const salida: FilaSaldo[] = [];
  filas.forEach((f, i) => {
    if (vacia(f)) return;
    salida.push({
      fila: i + 1,
      cedula: texto(f, 'cedula'),
      saldo: valorDeDinero(f['saldo']),
      descuento_fondo: valorDeDinero(f['descuento_fondo']),
      temporal: texto(f, 'temporal') || null,
      usuaria: texto(f, 'usuaria') || null,
    });
  });
  return salida;
}
