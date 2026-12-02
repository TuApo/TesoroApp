/**
 * Traduce un error HTTP del contrato del módulo a `ErrorAspirante` con un mensaje claro.
 * Errores del contrato: 401 sin token válido; 403 sin permiso; 409 { codigo } en conflictos;
 * 422 { errores: { campo: mensaje } } en validación.
 */
import { HttpErrorResponse } from '@angular/common/http';
import { ErrorAspirante } from '../models/ficha.model';

const MENSAJES_409: Record<string, string> = {
  CORREO_CONFIRMADO: 'El correo ya está confirmado y no se puede cambiar desde aquí. Si necesita cambiarlo, pídalo en la oficina.',
  DOCUMENTO_AMBIGUO: 'Hay más de una ficha con ese documento. La oficina debe revisarla antes de que se pueda editar.',
  FICHA_NO_EXISTE: 'Todavía no tiene ficha. Guarde primero «Datos personales»: ahí se crea.',
  VINCULO_EN_OFICINA: 'Su ficha no tiene fecha de expedición registrada. Acérquese a la oficina con su documento.',
};

/** Códigos con un mensaje del servidor que se muestra tal cual (ya está en español claro). */
const CON_MENSAJE_DEL_SERVIDOR = new Set([
  'VINCULO_REQUERIDO', 'VINCULO_BLOQUEADO', 'TIPO_DOCUMENTO_NO_DISPONIBLE', 'ALCANCE_NO_DISPONIBLE', 'SIN_PERMISO',
]);

function textoDe(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/** Acepta { errores: {...} } o { errors: {...} }; los valores pueden ser texto o lista de textos. */
function erroresDe(cuerpo: unknown): Record<string, string> {
  const raw = (cuerpo as { errores?: unknown; errors?: unknown } | null)?.errores
    ?? (cuerpo as { errors?: unknown } | null)?.errors;
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const msg = Array.isArray(v) ? v.map(String).join(' ') : String(v ?? '');
    if (msg.trim()) out[k] = msg.trim();
  }
  return out;
}

export function esErrorAspirante(e: unknown): e is ErrorAspirante {
  return !!e && typeof e === 'object' && 'status' in e && 'mensaje' in e && 'errores' in e && !(e instanceof HttpErrorResponse);
}

export function aErrorAspirante(e: unknown): ErrorAspirante {
  if (esErrorAspirante(e)) return e;
  const http = e instanceof HttpErrorResponse ? e : null;
  const status = http?.status ?? 0;
  const cuerpo = http?.error;
  const codigo = textoDe((cuerpo as { codigo?: unknown } | null)?.codigo) ?? textoDe((cuerpo as { code?: unknown } | null)?.code);
  const delServidor =
    textoDe((cuerpo as { mensaje?: unknown } | null)?.mensaje) ??
    textoDe((cuerpo as { message?: unknown } | null)?.message) ??
    textoDe((cuerpo as { detail?: unknown } | null)?.detail);
  const errores = erroresDe(cuerpo);

  let mensaje: string;
  switch (true) {
    case !!http && !!codigo && CON_MENSAJE_DEL_SERVIDOR.has(codigo) && !!delServidor:
      mensaje = delServidor as string;
      break;
    case !http:
      mensaje = 'Ocurrió un error inesperado. Inténtelo de nuevo.';
      break;
    case status === 0:
      mensaje = 'No hay conexión con el servidor. Revise su internet e inténtelo de nuevo.';
      break;
    case status === 401:
      mensaje = 'Su sesión venció. Vuelva a iniciar sesión.';
      break;
    case status === 403:
      mensaje = 'No tiene permiso para ver o cambiar esta ficha.';
      break;
    case status === 404:
      mensaje = 'No se encontró la ficha.';
      break;
    case status === 409:
      mensaje = (codigo && MENSAJES_409[codigo]) || delServidor || 'No se pudo guardar por un conflicto con los datos registrados.';
      break;
    case status === 422:
      mensaje = delServidor || 'Revise los datos marcados.';
      break;
    case status === 429:
      mensaje = 'Demasiadas solicitudes seguidas. Espere unos segundos e inténtelo de nuevo.';
      break;
    case status >= 500:
      mensaje = 'El servidor no pudo atender la solicitud. Inténtelo más tarde.';
      break;
    default:
      mensaje = delServidor || 'No se pudo completar la solicitud.';
  }
  return { status, codigo, mensaje, errores };
}
