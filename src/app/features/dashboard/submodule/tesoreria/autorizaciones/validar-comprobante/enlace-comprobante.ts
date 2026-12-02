import { RUTA_AUTORIZACIONES } from '../utiles/rutas';

/**
 * El enlace que lleva el QR de las libranzas y cómo se lee de vuelta (D4, contrato con tes-back-op
 * del 16-nov: CONTRATO-TESORERIA.md, «Validar comprobante»).
 *
 * El QR NUEVO lleva la URL de la pantalla de validación con el número al final, SIN firma: la cámara
 * del celular abre la pantalla y esta consulta al servidor, que exige sesión y permiso y devuelve lo
 * que hay en el sistema para compararlo con el papel. Un QR falso solo puede llevar a un número que
 * no existe (404) o a uno real cuyos datos no coinciden con el papel.
 *
 * Las libranzas impresas antes solo traen el número en el QR: se siguen leyendo igual.
 */

/** La web de TuApo (la que abre la cámara del celular, aunque la libranza se imprima desde la app). */
export const WEB_TUAPO = 'https://tesoro.tuapo.co/';

/** Ruta de la pantalla (sin número) y con número: `…/validar/MER-261111-0007`. */
export const RUTA_VALIDAR = `${RUTA_AUTORIZACIONES}/validar`;

/** Lo que acepta el servidor: letras, números y guion, hasta 30 (400 `CODIGO_INVALIDO` si no). */
const FORMATO_CODIGO = /^[A-Za-z0-9-]{1,30}$/;

/** El número limpio (sin espacios alrededor) si tiene la forma de un número de autorización. */
export function codigoValido(texto: unknown): string | null {
  const codigo = String(texto ?? '').trim();
  return FORMATO_CODIGO.test(codigo) ? codigo : null;
}

/** URL completa que va en el QR de la libranza; `null` si el número no tiene la forma esperada. */
export function enlaceDeValidacion(codigo: unknown): string | null {
  const limpio = codigoValido(codigo);
  return limpio ? `${WEB_TUAPO}#${RUTA_VALIDAR}/${limpio}` : null;
}

/** Hosts de los que se acepta un enlace leído (la web y sus subdominios). */
function esDeTuapo(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'tuapo.co' || h.endsWith('.tuapo.co');
}

/**
 * Lo que se leyó con la cámara (o se pegó en la casilla) → número de autorización.
 *
 * - Un número suelto (QR viejo o escrito a mano) se devuelve tal cual.
 * - Un enlace de TuApo a esta pantalla → el número del final (o `?codigo=`).
 * - Cualquier otra cosa (un enlace de otro sitio, texto raro) → `null`. Nunca se navega a lo leído.
 */
export function codigoDesdeLectura(texto: unknown): string | null {
  const leido = String(texto ?? '').trim();
  if (!leido) return null;
  if (!/^https?:\/\//i.test(leido)) return codigoValido(leido);

  let url: URL;
  try {
    url = new URL(leido);
  } catch {
    return null;
  }
  if (!esDeTuapo(url.hostname)) return null;
  // Con enrutado por hash la ruta va después del «#»; se mira también la ruta normal por si acaso.
  const ruta = `${url.pathname}${url.hash}`;
  const porRuta = /\/autorizaciones\/validar\/([^/?#&]+)/.exec(ruta);
  if (porRuta) {
    try {
      return codigoValido(decodeURIComponent(porRuta[1]));
    } catch {
      return null;
    }
  }
  const consulta = url.hash.includes('?') ? url.hash.slice(url.hash.indexOf('?')) : url.search;
  const porParametro = new URLSearchParams(consulta).get('codigo');
  return porParametro && /\/autorizaciones\/validar/.test(ruta) ? codigoValido(porParametro) : null;
}

/**
 * Cédula para mostrar: el servidor ya la manda enmascarada («******9001»). Si alguna vez llegara
 * completa, aquí se vuelve a tapar: en esta pantalla nunca se ve entera.
 */
export function cedulaEnmascarada(documento: string | null | undefined): string {
  const texto = String(documento ?? '').trim();
  if (!texto) return '—';
  if (/[*•]/.test(texto)) return texto;
  const digitos = texto.replace(/\D/g, '');
  return digitos.length > 4 ? `******${digitos.slice(-4)}` : '******';
}
