/**
 * Formato de dinero, cantidades y fechas de las pantallas de comercializadora.
 *
 * MONTOS: la regla es la ÚNICA de tesorería (`tesoreria/autorizaciones/utiles/formato.ts`, «REGLA
 * ÚNICA DE LOS MONTOS») y se IMPORTA de allí, no se copia: el campo no se reescribe mientras se
 * teclea, la coma (o un punto con 0–2 cifras al final) es decimal, los centavos se ignoran y la
 * pantalla lo dice, y al salir del campo queda el entero con puntos de miles. Antes este archivo
 * quitaba todo lo que no fuera dígito en cada pulsación y «4.800,00» entraba como 480.000.
 *
 * CANTIDADES (unidades): se leen con la misma regla, pero no admiten decimales ni signos: «4,5»
 * no es «45» ni «4», es un error que se le dice a la persona.
 *
 * Los miles se arman a mano (y no con `toLocaleString`) para que el mismo número se lea igual en
 * el navegador, en el APK, en el PDF y en las pruebas: `150000` siempre es `150.000`.
 *
 * Fechas: la API manda instantes en UTC (`2026-11-11T23:05:00Z`) y días de calendario de Bogotá
 * (`2026-11-11`). Los instantes se pintan en hora de Bogotá; los días, tal cual, sin pasar por
 * `Date` (que los correría un día hacia atrás).
 */
import {
  aNumero, conMiles, hoyBogota, montoAlEntrar, montoAlSalir, pesos, sumarDias, tieneCentavos,
} from '../../tesoreria/autorizaciones/utiles/formato';

export { aNumero, conMiles, hoyBogota, montoAlEntrar, montoAlSalir, pesos, sumarDias, tieneCentavos };

const ZONA = 'America/Bogota';

/** Una cantidad de unidades: `1200` → `1.200`; `null` → `—`. */
export function unidades(valor: number | string | null | undefined): string {
  const texto = conMiles(valor);
  return texto === '' ? '—' : texto;
}

/** Lo que se lee de un campo de cantidad: unidades enteras, o por qué no se pudo leer. */
export interface CantidadLeida {
  /** Unidades enteras; `null` si el campo está vacío o no se pudo leer. */
  valor: number | null;
  /** Por qué no se pudo leer (`null` si está bien o vacío: el vacío lo juzga cada pantalla). */
  error: string | null;
}

/**
 * Cantidad de unidades escrita o pegada (`50`, `1.500`, ` 1 500 `). Con la regla de montos: el
 * punto seguido de tres cifras es de miles. Decimales (`4,5`, `1.5`) o letras y signos (`-3`,
 * `1a0`) son un error: NUNCA se quitan caracteres para «arreglarla».
 */
export function leerCantidad(texto: unknown): CantidadLeida {
  const t = String(texto ?? '').trim();
  if (!t) return { valor: null, error: null };
  if (/[^\d.,\s]/.test(t)) return { valor: null, error: 'Solo números: sin letras ni signos.' };
  if (tieneCentavos(t)) return { valor: null, error: 'Sin decimales: las unidades van enteras.' };
  const valor = aNumero(t);
  return valor === null ? { valor: null, error: 'Escribe un número.' } : { valor, error: null };
}

/** Texto del campo de cantidad al SALIR: con puntos de miles si se pudo leer; si no, tal cual (para corregirlo). */
export function cantidadAlSalir(texto: unknown): string {
  const c = leerCantidad(texto);
  return c.valor === null ? String(texto ?? '') : conMiles(c.valor);
}

/** Texto del campo de cantidad al ENTRAR: solo las cifras si se pudo leer; si no, tal cual. */
export function cantidadAlEntrar(texto: unknown): string {
  const c = leerCantidad(texto);
  return c.valor === null ? String(texto ?? '') : String(c.valor);
}

function esDiaCalendario(valor: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(valor);
}

function partes(instante: Date, opciones: Intl.DateTimeFormatOptions): Record<string, string> {
  const salida: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat('es-CO', { timeZone: ZONA, ...opciones }).formatToParts(instante)) {
    salida[p.type] = p.value;
  }
  return salida;
}

/** `2026-11-11` o un instante ISO → `11/11/2026` (día de Bogotá). Vacío si no hay fecha. */
export function fechaCorta(valor: string | null | undefined): string {
  if (!valor) return '';
  const texto = String(valor).trim();
  if (esDiaCalendario(texto)) {
    const [a, m, d] = texto.split('-');
    return `${d}/${m}/${a}`;
  }
  const instante = new Date(texto);
  if (Number.isNaN(instante.getTime())) return texto;
  const p = partes(instante, { day: '2-digit', month: '2-digit', year: 'numeric' });
  return `${p['day']}/${p['month']}/${p['year']}`;
}

/** Instante ISO → `11/11/2026 6:05 p. m.` (hora de Bogotá). Un día de calendario sale sin hora. */
export function fechaHora(valor: string | null | undefined): string {
  if (!valor) return '';
  const texto = String(valor).trim();
  if (esDiaCalendario(texto)) return fechaCorta(texto);
  const instante = new Date(texto);
  if (Number.isNaN(instante.getTime())) return texto;
  const p = partes(instante, { hour: 'numeric', minute: '2-digit', hour12: true });
  const periodo = (p['dayPeriod'] ?? '').replace(/\s+/g, ' ').trim();
  return `${fechaCorta(texto)} ${p['hour']}:${p['minute']}${periodo ? ' ' + periodo : ''}`;
}

/** Guarda un archivo que llegó como blob (el Excel del inventario). */
export function descargarBlob(blob: Blob, nombre: string): void {
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombre;
  enlace.style.display = 'none';
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  // El navegador necesita un instante para empezar la descarga antes de soltar la URL.
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** La sede como clave de comparación: sin tildes, sin mayúsculas y con el guion bajo como espacio. */
export function claveSede(sede: unknown): string {
  return String(sede ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}
