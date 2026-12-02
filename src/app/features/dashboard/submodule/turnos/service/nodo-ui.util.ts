import { HttpErrorResponse } from '@angular/common/http';

import { ComandoPantalla, EstadoReproductor, TipoBloque, TipoMedia, TipoReproductor } from './turnos.service';

/**
 * Textos y reglas de la interfaz del Nodo de Oficina y de los televisores
 * (PLAN-TURNOS-NODO-OFICINA §6 y §8). Sin estado: lo comparten Monitor, Nodo, Diseños y Publicidad.
 */

/**
 * El backend aún no tiene esta función. Un 404 con `codigo` es una respuesta de negocio
 * (por ejemplo, un código de emparejamiento que no existe) y no cuenta como falta de función.
 */
export function esNoDisponible(e: unknown): boolean {
  const r = e as HttpErrorResponse | null;
  if (r?.status === 501) return true;
  return r?.status === 404 && !r.error?.codigo;
}

export function mensajeError(e: unknown, porDefecto: string): string {
  const r = e as HttpErrorResponse | null;
  if (r?.error?.message) return r.error.message;
  if (r?.status === 401 || r?.status === 403) return 'Su usuario no tiene permiso para esta acción.';
  if (r?.status === 0) return 'No hubo respuesta del servidor. Revise la conexión.';
  return porDefecto;
}

/** Tiempo transcurrido en palabras. Un reloj del equipo adelantado no da tiempos negativos. */
export function haceCuanto(iso: string | null | undefined, ahora: number): string {
  if (!iso) return 'nunca';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 'sin dato';
  const s = Math.max(0, Math.round((ahora - t) / 1000));
  if (s < 5) return 'hace un momento';
  if (s < 60) return `hace ${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.floor(h / 24)} días`;
}

export function formatoBytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return 'sin dato';
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

export interface InfoEstado { etiqueta: string; detalle: string; icono: string; clase: string; }

export const INFO_ESTADO: Record<EstadoReproductor, InfoEstado> = {
  EN_LINEA: { etiqueta: 'En línea', detalle: 'El televisor está funcionando.', icono: 'check_circle', clase: 'tn-chip--ok' },
  INESTABLE: { etiqueta: 'Inestable', detalle: 'Lleva más de un minuto sin reportarse.', icono: 'network_check', clase: 'tn-chip--warn' },
  CAIDA: { etiqueta: 'Caída', detalle: 'Lleva más de tres minutos sin reportarse. Revise que esté encendido y conectado.', icono: 'tv_off', clase: 'tn-chip--danger' },
  SIN_AUDIO: { etiqueta: 'Sin audio', detalle: 'Está en línea, pero el sonido está bloqueado: no cantará los turnos. Use «Activar audio».', icono: 'volume_off', clase: 'tn-chip--warn' },
  ERROR: { etiqueta: 'Con error', detalle: 'El televisor reportó un error.', icono: 'error', clase: 'tn-chip--danger' },
};
export const ESTADO_DESCONOCIDO: InfoEstado = { etiqueta: 'Sin datos', detalle: 'Este televisor aún no se ha reportado.', icono: 'help', clase: '' };
export const ESTADO_DEGRADADO: InfoEstado = { etiqueta: 'Con aviso', detalle: 'Funciona, pero hay partes del diseño que este televisor no puede mostrar.', icono: 'info', clase: 'tn-chip--warn' };

/**
 * El reproductor ligero `/tv` (TV viejo) deja en `ultimo_error` lo que omitió del diseño. Es una
 * degradación esperada, no una falla: se muestra como aviso y no como ERROR.
 */
export function esDegradacionTvViejo(mensaje: string | null | undefined): boolean {
  return !!mensaje && /^\s*(Bloques no soportados|Piezas omitidas):/i.test(mensaje);
}

/** Chip del estado; un ERROR que solo es la degradación del TV viejo baja a aviso. */
export function infoEstado(estado: EstadoReproductor | null | undefined, ultimoError: string | null | undefined): InfoEstado {
  if (estado === 'ERROR' && esDegradacionTvViejo(ultimoError)) return ESTADO_DEGRADADO;
  return (estado && INFO_ESTADO[estado]) || ESTADO_DESCONOCIDO;
}

export const NOMBRE_REPRODUCTOR: Record<TipoReproductor, string> = {
  NAVEGADOR: 'Navegador', TV_VIEJO: 'TV viejo (reproductor ligero)', ANDROID_TV: 'Android TV / Google TV', ANDROID_KIOSCO: 'Android en modo kiosco',
  APPLE_TV: 'Apple TV', CHROMECAST: 'Chromecast', PC_HDMI: 'PC por HDMI',
};

export const COMANDOS: { valor: ComandoPantalla; nombre: string; icono: string }[] = [
  { valor: 'identificar', nombre: 'Identificar', icono: 'badge' },
  { valor: 'recargar', nombre: 'Recargar', icono: 'refresh' },
  { valor: 'silenciar', nombre: 'Silenciar', icono: 'volume_off' },
  { valor: 'activar_audio', nombre: 'Activar audio', icono: 'volume_up' },
  { valor: 'aplicar_diseno', nombre: 'Aplicar diseño', icono: 'dashboard_customize' },
];

/**
 * Cómo presentar un equipo hallado en la red. Detectado no significa funcionando (§6.3).
 * La marca de internet no sale de aquí: la dice `requiere_internet` del equipo (null = sin confirmar).
 */
export interface InfoEquipo { nombre: string; marca: string | null; asignable: boolean; }

export function infoEquipo(tipo: string | null | undefined, conPantalla: boolean): InfoEquipo {
  switch (tipo) {
    case 'CHROMECAST': return { nombre: 'Chromecast', marca: null, asignable: true };
    case 'APPLE_TV': return { nombre: 'Apple TV', marca: conPantalla ? null : 'Se detecta pero no se puede controlar', asignable: conPantalla };
    case 'ANDROID_TV': return { nombre: 'Android TV / Google TV', marca: null, asignable: true };
    case 'CAST_INTEGRADO': return { nombre: 'Televisor con Cast', marca: null, asignable: true };
    case 'AIRPLAY': return { nombre: 'Equipo AirPlay', marca: 'Solo para duplicar desde otro equipo', asignable: false };
    case 'DIAL': return { nombre: 'Smart TV', marca: null, asignable: true };
    default: return { nombre: tipo || 'Sin identificar', marca: null, asignable: true };
  }
}

/** Bloques que dibuja el reproductor ligero `/tv` (§6.5). */
const BLOQUES_TV_VIEJO: readonly TipoBloque[] = ['TURNO_LLAMADO', 'LISTA_ESPERA', 'LISTA_ATENCION', 'RELOJ', 'TEXTO', 'LOGO', 'IMAGEN'];
export const AVISO_TV_VIEJO = 'Este bloque no se ve en TV viejos';

export function seVeEnTvViejo(tipo: TipoBloque): boolean { return BLOQUES_TV_VIEJO.includes(tipo); }

export function requiereInternet(tipo: TipoMedia): boolean { return tipo === 'YOUTUBE' || tipo === 'VIMEO'; }

/** Una dirección absoluta depende de internet: el nodo solo guarda lo que se sube como archivo. */
export function esUrlExterna(url: string | null | undefined): boolean { return !!url && /^(https?:)?\/\//i.test(url.trim()); }

/** Lo que se le advierte a quien publica una pieza que depende de internet (§6.6). */
export function avisoPiezaSinInternet(tipo: TipoMedia, url: string | null | undefined): string | null {
  if (requiereInternet(tipo)) return 'No se verá sin internet; suba el archivo';
  if (tipo === 'HTML' && esUrlExterna(url)) return 'Página externa: no se verá sin internet';
  return null;
}
