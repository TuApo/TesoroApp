import { HttpErrorResponse } from '@angular/common/http';

/**
 * Lectura uniforme de los errores de la API v2 de tesorería.
 *
 * El servidor responde `{ ok:false, codigo, error, ...datos }` (400 validación, 404 no existe,
 * 409 rechazo de reglas o de estado). El `codigo` es estable y es con lo que decide la pantalla;
 * el `error` ya viene escrito para la persona del mostrador y se muestra tal cual.
 *
 * Tres casos no traen ese sobre y se explican aquí: sin conexión (estado 0: la API v2 no entra
 * en la cola offline, así que no hay «guardado» falso), sin permiso (403 del servidor) y servicio
 * caído (502/503/504 del gateway).
 */
export interface ErrorApi {
  /** Estado HTTP (0 = no hubo respuesta). */
  estado: number;
  /** Código estable del contrato (`RECHAZADA_POR_REGLAS`, `YA_EJECUTADA`…) o `null`. */
  codigo: string | null;
  /** Texto para mostrar a la persona. */
  mensaje: string;
  /** El resto del cuerpo (`reglas_incumplidas`, `cupo_disponible`, `maximo_ejecutable`…). */
  datos: Record<string, any>;
  sinConexion: boolean;
  sinPermiso: boolean;
}

/**
 * 409 `OPERACION_OCUPADA`: el servidor NO hizo la operación porque otra caja estaba operando a la misma
 * persona en ese instante (cerrojo por persona). Es un «no» seguro: se puede volver a intentar.
 */
export const TITULO_OPERACION_OCUPADA = 'No se hizo: otra caja estaba operando a esta persona';

export const MENSAJE_SIN_CONEXION =
  'No hay conexión con el servidor. No se registró nada: revisa la red e inténtalo de nuevo.';
export const MENSAJE_SIN_PERMISO =
  'Tu usuario no tiene permiso para hacer esto. Si lo necesitas, pídelo a tesorería.';
/**
 * 429 `DEMASIADAS_CONSULTAS` (L-T-AUD, D4): límite por cuenta de consultas por hora (libranza, detalle de
 * ejecución, validar comprobante). No es un error de la persona ni del papel: hay que esperar.
 */
export function mensajeDemasiadasConsultas(minutos: unknown): string {
  const n = Math.ceil(Number(minutos));
  return Number.isFinite(n) && n > 0
    ? `Hiciste muchas consultas seguidas. Intenta de nuevo en ${n} ${n === 1 ? 'minuto' : 'minutos'}.`
    : 'Hiciste muchas consultas seguidas. Espera un rato e intenta de nuevo.';
}

export const MENSAJE_SERVICIO_CAIDO =
  'El servicio de tesorería no está respondiendo. Espera un momento e inténtalo de nuevo.';

function cuerpoComoObjeto(cuerpo: unknown): Record<string, any> {
  if (cuerpo && typeof cuerpo === 'object' && !(cuerpo instanceof Blob) && !Array.isArray(cuerpo)) {
    return cuerpo as Record<string, any>;
  }
  if (typeof cuerpo === 'string' && cuerpo.trim().startsWith('{')) {
    try { return JSON.parse(cuerpo); } catch { /* no era JSON: se trata como sin cuerpo */ }
  }
  return {};
}

function armar(estado: number, cuerpo: Record<string, any>, porDefecto: string): ErrorApi {
  const codigo = typeof cuerpo['codigo'] === 'string' ? cuerpo['codigo'] : null;
  const delServidor = [cuerpo['error'], cuerpo['detail'], cuerpo['message'], cuerpo['mensaje']]
    .find(t => typeof t === 'string' && t.trim().length > 0) as string | undefined;

  let mensaje = delServidor ?? porDefecto;
  if (estado === 0) mensaje = MENSAJE_SIN_CONEXION;
  else if (codigo === 'DEMASIADAS_CONSULTAS' || (estado === 429 && !codigo)) {
    // `reintentar_en_minutos` va en la raíz del sobre (como todo `datos`); se acepta también dentro de `datos`.
    mensaje = mensajeDemasiadasConsultas(cuerpo['reintentar_en_minutos'] ?? cuerpo['datos']?.['reintentar_en_minutos']);
  }
  else if (estado === 403 && !codigo) mensaje = MENSAJE_SIN_PERMISO;
  else if ([502, 503, 504].includes(estado) && !codigo) mensaje = MENSAJE_SERVICIO_CAIDO;

  return {
    estado, codigo, mensaje, datos: cuerpo,
    sinConexion: estado === 0,
    sinPermiso: estado === 403,
  };
}

/**
 * Error que nace en la pantalla (no en el servidor) y ya trae el texto para la persona, con un
 * código estable por si hay que decidir con él.
 */
export class ErrorVisible extends Error {
  constructor(mensaje: string, readonly codigo: string | null = null) {
    super(mensaje);
    this.name = 'ErrorVisible';
  }
}

/** Convierte cualquier fallo de `HttpClient` en algo que la pantalla puede mostrar. */
export function leerErrorApi(
  e: unknown, porDefecto = 'No se pudo completar la operación. Inténtalo de nuevo.',
): ErrorApi {
  if (e instanceof HttpErrorResponse) {
    return armar(e.status ?? 0, cuerpoComoObjeto(e.error), porDefecto);
  }
  if (e instanceof ErrorVisible) {
    return { estado: -1, codigo: e.codigo, mensaje: e.message, datos: {}, sinConexion: false, sinPermiso: false };
  }
  // Un error que no es HTTP (por ejemplo, el interceptor offline lanza `Error` cuando no hay red).
  const texto = (e as any)?.message;
  const pareceSinRed = typeof texto === 'string' && /sin conexi[oó]n|offline/i.test(texto);
  return armar(pareceSinRed ? 0 : -1, {}, porDefecto);
}

/**
 * Igual que {@link leerErrorApi}, para las descargas: cuando se pide un Excel como blob, el
 * cuerpo del error también llega como blob y hay que leerlo para recuperar `codigo` y `error`.
 */
export async function leerErrorApiDeDescarga(
  e: unknown, porDefecto = 'No se pudo descargar el archivo. Inténtalo de nuevo.',
): Promise<ErrorApi> {
  if (e instanceof HttpErrorResponse && e.error instanceof Blob) {
    let cuerpo: Record<string, any> = {};
    try { cuerpo = cuerpoComoObjeto(await e.error.text()); } catch { /* sin cuerpo legible */ }
    return armar(e.status ?? 0, cuerpo, porDefecto);
  }
  return leerErrorApi(e, porDefecto);
}

export const MENSAJE_ESCRITURA_SIN_RESPUESTA =
  'No llegó una respuesta clara del servidor, así que no sabemos si quedó registrado. Antes de repetirlo hay '
  + 'que comprobarlo: si ya aparece, quedó hecho.';

/**
 * `true` cuando una escritura terminó SIN una respuesta clara del servidor (sin red a mitad de camino,
 * el gateway cortó por tiempo, un 500 sin explicación, un 2xx sin cuerpo): pudo quedar hecha o no.
 * No es un rechazo: hay que comprobar antes de repetir.
 */
export function esResultadoIncierto(e: ErrorApi | null | undefined): boolean {
  // Sin código del contrato y: sin respuesta (0), cualquier 5xx (también un 500 a secas), o un fallo
  // que no es HTTP (por ejemplo, un 2xx cuyo cuerpo no es el esperado): en todos el servidor pudo
  // haber procesado la operación.
  return !!e && !e.codigo && (e.estado === 0 || e.estado >= 500 || e.estado < 0);
}

/**
 * El servidor respondió 2xx pero el cuerpo no es el del contrato (vacío, no JSON, sin `ok`): no se
 * puede dar por hecho ni por fallido. Se trata como resultado incierto.
 */
export class RespuestaInesperada extends Error {
  constructor() {
    super('El servidor respondió, pero no dijo si la operación quedó registrada.');
    this.name = 'RespuestaInesperada';
  }
}

/**
 * Error de una ESCRITURA (autorizar, ejecutar, girar, aprobar…). Cuando no hay respuesta (sin
 * red a mitad de camino, o el gateway corta por tiempo) el servidor pudo haberla procesado: decir
 * «no se registró nada» invitaría a repetirla y duplicar la operación. Aquí el mensaje pide
 * comprobar antes de reintentar.
 */
export function leerErrorDeEscritura(
  e: unknown, porDefecto = 'No se pudo completar la operación. Inténtalo de nuevo.',
): ErrorApi {
  const error = leerErrorApi(e, porDefecto);
  if (esResultadoIncierto(error)) return { ...error, mensaje: MENSAJE_ESCRITURA_SIN_RESPUESTA };
  return error;
}
