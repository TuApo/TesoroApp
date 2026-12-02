export type EventoSonido =
  | 'ingreso' | 'salida' | 'tap' | 'navegar' | 'abrir' | 'confirmar' | 'exito' | 'exito-lote'
  | 'advertencia' | 'error' | 'error-urgente' | 'notificacion' | 'escaneo-ok' | 'escaneo-falla' | 'logro';

export type PerfilSonido = 'silencio' | 'esencial' | 'completo';
export type BusEvento = 'ui' | 'alerta';
export type CategoriaSonido = 'sesion' | 'interfaz' | 'resultados' | 'alertas' | 'notificaciones' | 'captura';

export interface DefinicionSonido {
  /** Nivel relativo al máster, en dB. */
  db: number;
  /** Suena en el perfil Esencial. Completo suena todo. */
  esencial: boolean;
  /** El paquete de la temporada puede traer su propia versión. */
  temporada: boolean;
  bus: BusEvento;
  categoria: CategoriaSonido;
  antirrepeticionMs: number;
  /** ±3 % de tono y ±1,5 dB, para que lo que se oye cien veces no canse. */
  variar: boolean;
}

const INTERACCION = 150;
const NOTIFICACION = 1000;
const ERROR = 2000;

/** Sección 3 del estándar. No se agregan eventos sin actualizar ese documento. */
export const CATALOGO_SONIDO: Readonly<Record<EventoSonido, DefinicionSonido>> = {
  ingreso:         { db: -6, esencial: true,  temporada: true,  bus: 'ui',     categoria: 'sesion',         antirrepeticionMs: INTERACCION,  variar: false },
  salida:          { db: -6, esencial: true,  temporada: true,  bus: 'ui',     categoria: 'sesion',         antirrepeticionMs: INTERACCION,  variar: false },
  tap:             { db: -9, esencial: false, temporada: false, bus: 'ui',     categoria: 'interfaz',       antirrepeticionMs: INTERACCION,  variar: true },
  navegar:         { db: -9, esencial: false, temporada: false, bus: 'ui',     categoria: 'interfaz',       antirrepeticionMs: INTERACCION,  variar: true },
  abrir:           { db: -9, esencial: false, temporada: false, bus: 'ui',     categoria: 'interfaz',       antirrepeticionMs: INTERACCION,  variar: false },
  confirmar:       { db: -6, esencial: false, temporada: false, bus: 'ui',     categoria: 'resultados',     antirrepeticionMs: INTERACCION,  variar: false },
  exito:           { db: -6, esencial: false, temporada: false, bus: 'ui',     categoria: 'resultados',     antirrepeticionMs: INTERACCION,  variar: false },
  'exito-lote':    { db: -3, esencial: true,  temporada: true,  bus: 'ui',     categoria: 'resultados',     antirrepeticionMs: INTERACCION,  variar: false },
  advertencia:     { db: -3, esencial: true,  temporada: false, bus: 'alerta', categoria: 'alertas',        antirrepeticionMs: ERROR,        variar: false },
  error:           { db: -3, esencial: true,  temporada: false, bus: 'alerta', categoria: 'alertas',        antirrepeticionMs: ERROR,        variar: false },
  'error-urgente': { db: 0,  esencial: true,  temporada: false, bus: 'alerta', categoria: 'alertas',        antirrepeticionMs: ERROR,        variar: false },
  notificacion:    { db: 0,  esencial: true,  temporada: true,  bus: 'alerta', categoria: 'notificaciones', antirrepeticionMs: NOTIFICACION, variar: false },
  // «Solo en pantallas de captura»: estos dos solo los emiten los componentes de captura.
  'escaneo-ok':    { db: -3, esencial: true,  temporada: false, bus: 'ui',     categoria: 'captura',        antirrepeticionMs: INTERACCION,  variar: false },
  'escaneo-falla': { db: -3, esencial: true,  temporada: false, bus: 'alerta', categoria: 'captura',        antirrepeticionMs: INTERACCION,  variar: false },
  logro:           { db: -6, esencial: false, temporada: true,  bus: 'ui',     categoria: 'resultados',     antirrepeticionMs: INTERACCION,  variar: false },
};

/** Orden de descarga: lo que más se necesita al entrar va primero. */
export const EVENTOS_SONIDO: readonly EventoSonido[] = [
  'ingreso', 'error', 'error-urgente', 'notificacion', 'advertencia', 'escaneo-ok', 'escaneo-falla',
  'exito-lote', 'salida', 'tap', 'navegar', 'abrir', 'confirmar', 'exito', 'logro',
];

/**
 * Gestos: un clic que ya sonó no le quita el turno a lo que resulte de él (ver `mismoHecho`).
 * Sin esto, un error que llegara 200 ms después del clic se perdería.
 */
export const EVENTOS_DE_GESTO: ReadonlySet<EventoSonido> = new Set<EventoSonido>(['tap', 'navegar', 'abrir']);

export const CATEGORIAS_SONIDO: readonly { clave: CategoriaSonido; titulo: string; desc: string }[] = [
  { clave: 'sesion', titulo: 'Entrada y salida', desc: 'Al iniciar y cerrar sesión' },
  { clave: 'interfaz', titulo: 'Interfaz', desc: 'Clics, cambios de pantalla y diálogos' },
  { clave: 'resultados', titulo: 'Resultados', desc: 'Acciones aceptadas y procesos terminados' },
  { clave: 'alertas', titulo: 'Alertas', desc: 'Advertencias y errores' },
  { clave: 'notificaciones', titulo: 'Notificaciones', desc: 'Mensajes dirigidos a ti' },
  { clave: 'captura', titulo: 'Captura', desc: 'Escáner, QR, firma y huella' },
];
