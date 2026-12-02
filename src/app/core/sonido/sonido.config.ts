import { InjectionToken } from '@angular/core';

/**
 * Interruptor general del motor de sonido (docs/experiencia/ESTANDAR-SONIDO.md).
 *
 * Otras sesiones despliegan desde este mismo árbol: hasta integrar queda en `false` y con eso el
 * motor no crea `AudioContext`, no pone escuchas, no descarga nada y las secciones de preferencias
 * no se pintan. Lo enciende la sesión coordinadora (PLAN-NAVIDAD-2026.md, §8).
 */
export const SONIDO_ACTIVO = true;

/** Lo que lee el motor: un token para que las pruebas puedan encenderlo sin tocar la constante. */
export const SONIDO_HABILITADO = new InjectionToken<boolean>('SONIDO_HABILITADO', {
  providedIn: 'root',
  factory: () => SONIDO_ACTIVO,
});

/** Claves de la preferencia. Sobreviven al cierre de sesión: ver `core/utils/safe-storage.ts`. */
export const CLAVES_SONIDO = {
  perfil: 'tuapo.sonido.perfil',
  volumen: 'tuapo.sonido.volumen',
  categorias: 'tuapo.sonido.categorias',
  horario: 'tuapo.sonido.horario',
} as const;

/**
 * Los audios no llevan hash en el nombre y nginx los guarda en caché un año: al rehacer un sonido,
 * subir esta versión para que los equipos descarguen el nuevo.
 */
export const VERSION_AUDIO = '1';

/**
 * Televisor de sala, kiosco, parlante, turno por QR, agente del APK y acuse de alarma: son pantallas
 * operativas o públicas y el motor de interfaz no suena ahí (ESTANDAR-SONIDO §1 y §8).
 */
const RUTAS_SIN_SONIDO = /^\/?(pantalla|kiosco|parlante|t|agente-supervision|seguridad\/r|escaner-documento|campo\/qr)(\/|\?|$)/;

export function rutaSinSonido(ruta: string): boolean {
  return RUTAS_SIN_SONIDO.test(ruta);
}

export const VOLUMEN_INICIAL = 0.5;
/** En celular el parlante queda pegado a la mano: −3 dB adicionales. */
export const AJUSTE_MOVIL_DB = -3;
export const NIVEL_MUSICA_DB = -12;
/** Atenuación de la música mientras hay micrófono, llamada o reunión. */
export const ATENUACION_MUSICA_DB = -12;
export const ATENUACION_ENTRADA_MS = 100;
export const ATENUACION_SALIDA_MS = 400;
/** Con micrófono activo solo suena `error-urgente`, y a este nivel. */
export const NIVEL_EN_CAPTURA_DB = -6;

export const MAX_VOCES = 2;
export const VENTANA_MISMO_HECHO_MS = 300;
export const VENTANA_NOTIFICACIONES_MS = 10_000;
export const MAX_NOTIFICACIONES_EN_VENTANA = 3;
/** Si el contexto tarda más que esto en reanudarse, el sonido ya llegaría tarde: se omite. */
export const ESPERA_MAXIMA_REANUDAR_MS = 200;
