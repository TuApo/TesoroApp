/**
 * Lectura de lo que devuelven los servicios de desprendibles (los mismos de la pantalla vieja
 * `payments/pages/pay-slips`), separada de la pantalla para poder probarla sola.
 *
 * Por qué existe (verificación del 12-nov, `VERIFICACION-DESPRENDIBLES.md`): `GET /Desprendibles/
 * traerDesprendibles/{cédula}` (ms-payroll) responde las columnas compuestas en camelCase
 * (`cartaCesantias`, `entrevistaRetiro`, `cartasRetiro`, `confirmacionEnvio`, `fechaSubida`) y la
 * pantalla las leía en snake_case: salían siempre «-» y quedaban ocultos 9.847 enlaces de carta de
 * cesantías y 76.411 de entrevista de retiro. Aquí se leen las dos formas. Los enlaces se siguen
 * abriendo exactamente igual (la lógica de enlaces de Drive no cambia: la retoma Maikol).
 */

export interface FilaDesprendible {
  id: number | null;
  no: string;
  cedula: string;
  nombre: string;
  ingreso: string;
  retiro: string;
  finca: string;
  telefono: string;
  concepto: string;
  desprendibles: string;
  certificaciones: string;
  cartas_retiro: string;
  carta_cesantias: string;
  entrevista_retiro: string;
  correo: string;
  confirmacion_envio: string;
  /** ISO, o '' si el servidor no la manda. */
  fecha_subida: string;
}

/** Columnas de documentos de la tabla, en el orden en que se muestran. */
export const COLUMNAS_DOCUMENTO = [
  { clave: 'desprendibles', titulo: 'Desprendible' },
  { clave: 'certificaciones', titulo: 'Certificación' },
  { clave: 'cartas_retiro', titulo: 'Carta de retiro' },
  { clave: 'carta_cesantias', titulo: 'Carta de cesantías' },
  { clave: 'entrevista_retiro', titulo: 'Entrevista de retiro' },
] as const;

export type ColumnaDocumento = typeof COLUMNAS_DOCUMENTO[number]['clave'];

function texto(valor: unknown): string {
  return valor === null || valor === undefined ? '' : String(valor).trim();
}

/** El primer valor que exista entre las formas snake_case y camelCase del mismo campo. */
function campo(item: Record<string, unknown>, ...claves: string[]): string {
  for (const c of claves) {
    if (item[c] !== undefined && item[c] !== null) return texto(item[c]);
  }
  return '';
}

export function normalizarDesprendible(item: unknown): FilaDesprendible {
  const r = (item ?? {}) as Record<string, unknown>;
  const id = Number(r['id']);
  return {
    id: Number.isFinite(id) ? id : null,
    no: campo(r, 'no', 'No'),
    cedula: campo(r, 'cedula', 'Cedula'),
    nombre: campo(r, 'nombre', 'Nombre'),
    ingreso: campo(r, 'ingreso', 'Ingreso'),
    retiro: campo(r, 'retiro', 'Retiro'),
    finca: campo(r, 'finca', 'Finca'),
    telefono: campo(r, 'telefono', 'Telefono'),
    concepto: campo(r, 'concepto', 'CONCEPTO'),
    desprendibles: campo(r, 'desprendibles', 'Desprendibles'),
    certificaciones: campo(r, 'certificaciones', 'Certificaciones'),
    cartas_retiro: campo(r, 'cartas_retiro', 'cartasRetiro', 'Cartas_Retiro'),
    carta_cesantias: campo(r, 'carta_cesantias', 'cartaCesantias', 'Carta_Cesantias'),
    entrevista_retiro: campo(r, 'entrevista_retiro', 'entrevistaRetiro', 'Entrevista_Retiro'),
    correo: campo(r, 'correo', 'Correo'),
    confirmacion_envio: campo(r, 'confirmacion_envio', 'confirmacionEnvio', 'Confirmacion_Envio'),
    fecha_subida: campo(r, 'fecha_subida', 'fechaSubida'),
  };
}

/** El servidor responde un arreglo, o `{ desprendibles: [...] }` en versiones viejas. */
export function listaDeRespuesta(respuesta: unknown): unknown[] {
  if (Array.isArray(respuesta)) return respuesta;
  const r = respuesta as { desprendibles?: unknown } | null;
  return Array.isArray(r?.desprendibles) ? r!.desprendibles as unknown[] : [];
}

/**
 * La cédula como se busca: si empieza por letra (X de extranjeros y PPT) se conserva esa letra y del
 * resto solo las cifras; si no, solo las cifras. (La misma limpieza de siempre de esta pantalla.)
 */
export function limpiarCedula(valor: string): string {
  const t = String(valor ?? '').trim();
  if (!t) return '';
  const limpia = /^[A-Za-z]/.test(t) ? t[0] + t.slice(1).replace(/[^\d]/g, '') : t.replace(/[^\d]/g, '');
  return limpia.toUpperCase();
}

/** La misma cédula con y sin la X inicial (los desprendibles están guardados de una de las dos formas). */
export function otraFormaCedula(cedula: string): string | null {
  if (/^X\d+$/.test(cedula)) return cedula.slice(1);
  if (/^\d+$/.test(cedula)) return `X${cedula}`;
  return null;
}

/** Un enlace que la pantalla abre (los de Drive): solo `https://`. */
export function esEnlace(valor: unknown): boolean {
  return typeof valor === 'string' && valor.startsWith('https://');
}

/** «2026-10-30T22:09:28Z» → «30/10/2026», en la hora de Bogotá; '' si no hay. */
export function diaDeSubida(iso: string): string {
  if (!iso) return '';
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return '';
  return new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric' }).format(fecha);
}

/**
 * «30/10/2026, 5:09 p. m.» en la hora de Bogotá; '' si no hay. Con la hora escrita así la tabla estándar
 * la reconoce como fecha y hora (sin la hora la pinta como «00:00»).
 */
export function momentoDeSubida(iso: string): string {
  if (!iso) return '';
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return '';
  const hora = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', minute: '2-digit', hour12: true })
    .format(fecha).replace(/[\u00a0\u202f]/g, ' ');
  return `${diaDeSubida(iso)}, ${hora}`;
}

/** «2026-10-30» (día de Bogotá) para filtrar por fecha de carga; '' si no hay. */
export function claveDeDia(iso: string): string {
  if (!iso) return '';
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(fecha);
}
