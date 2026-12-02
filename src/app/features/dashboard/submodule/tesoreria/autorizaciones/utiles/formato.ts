/**
 * Formato de dinero y fechas de las pantallas de autorizaciones.
 *
 * Los miles se arman a mano (y no con `toLocaleString`) para que el mismo número se lea igual en
 * el navegador de la cajera, en el APK y en las pruebas: `150000` siempre es `150.000`.
 *
 * Fechas: la API manda instantes en UTC (`2026-11-11T23:05:00Z`) y días de calendario de Bogotá
 * (`2026-11-11`). Los instantes se pintan en hora de Bogotá; los días se pintan tal cual, sin
 * pasar por `Date` (que los correría un día hacia atrás).
 */

const ZONA = 'America/Bogota';

/** `150000` → `150.000`. Vacío para `null`/no numérico. Redondea a pesos enteros. */
export function conMiles(valor: number | string | null | undefined): string {
  if (valor === null || valor === undefined || valor === '') return '';
  const n = Math.round(Number(valor));
  if (!Number.isFinite(n)) return '';
  const signo = n < 0 ? '-' : '';
  return signo + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** `150000` → `$ 150.000`; `null` → `—`. */
export function pesos(valor: number | string | null | undefined): string {
  const texto = conMiles(valor);
  return texto === '' ? '—' : `$ ${texto}`;
}

/**
 * REGLA ÚNICA DE LOS MONTOS (pesos enteros, sin centavos)
 *
 * El campo NO se reescribe mientras se teclea: lo que se ve es lo que la cajera escribió. Así la
 * coma o el punto decimal nunca se pierden a mitad de camino (antes «4800,00» terminaba entrando
 * como 480.000). Formato colombiano:
 *
 *  - Coma = separador decimal: lo de después son centavos (máximo dos cifras).
 *  - Punto = separador de miles, en grupos de 3 (`150.000`, `1.250.000`). Excepción: un punto con
 *    0, 1 o 2 cifras AL FINAL es decimal (`4800.00`, `100000.5`, `150.`), como lo pegan muchas facturas.
 *  - Los centavos se IGNORAN (no se redondea) y la pantalla lo dice («Sin centavos: se toma $ X»).
 *  - Cualquier otra cosa NO se adivina: signo, letras (`1e5`), formato gringo (`1,500.00`), grupos de
 *    miles mal formados (`4800.000`) o tres decimales son un error visible y no se envía nada.
 *
 * Al SALIR del campo se deja el valor entero con puntos de miles (`montoAlSalir`), y al ENTRAR se
 * dejan solo los dígitos (`montoAlEntrar`) para que borrar una cifra no cambie el sentido de un punto.
 */
export interface LecturaDeMonto {
  /** Pesos enteros, o `null` si no hay número o el texto no se entiende. */
  entero: number | null;
  /** Se escribieron centavos (cifras después del separador decimal): no se envían. */
  conCentavos: boolean;
  /** Por qué el texto no se acepta, dicho para la cajera; `null` si está bien (o vacío). */
  error: string | null;
}

const FORMATO_NO_RECONOCIDO =
  'No se entiende el valor: usa puntos para los miles y coma para los centavos (por ejemplo 1.500 o 1.500,00).';

export function leerMonto(texto: unknown): LecturaDeMonto {
  const t = String(texto ?? '').replace(/[\s $]/g, '');
  if (!t) return { entero: null, conCentavos: false, error: null };
  if (t.includes('-') || t.includes('+')) {
    return { entero: null, conCentavos: false, error: 'El valor va sin signo: escribe solo el número.' };
  }
  if (/[^0-9.,]/.test(t)) {
    return { entero: null, conCentavos: false, error: 'Escribe solo números, sin letras ni otros signos.' };
  }

  let parteEntera = t;
  let decimales = '';
  const coma = t.indexOf(',');
  if (coma >= 0) {
    if (t.indexOf(',', coma + 1) >= 0 || t.indexOf('.', coma + 1) >= 0) {
      return { entero: null, conCentavos: false, error: FORMATO_NO_RECONOCIDO };
    }
    parteEntera = t.slice(0, coma);
    decimales = t.slice(coma + 1);
  } else {
    const decimalConPunto = /^(.*)\.(\d{0,2})$/.exec(t);
    if (decimalConPunto) {
      parteEntera = decimalConPunto[1];
      decimales = decimalConPunto[2];
    }
  }
  if (decimales.length > 2) {
    return { entero: null, conCentavos: false, error: 'Los centavos van con dos cifras como máximo (y no se cobran).' };
  }
  // La parte entera: solo cifras, o grupos de miles bien formados (1 a 3 cifras y luego de a 3).
  if (parteEntera.includes('.') && !/^\d{1,3}(\.\d{3})+$/.test(parteEntera)) {
    return { entero: null, conCentavos: false, error: FORMATO_NO_RECONOCIDO };
  }
  const digitos = parteEntera.replace(/\./g, '');
  const conCentavos = decimales.length > 0;
  if (!digitos) {
    return { entero: conCentavos ? 0 : null, conCentavos, error: null };
  }
  const n = parseInt(digitos, 10);
  if (!Number.isSafeInteger(n)) return { entero: null, conCentavos, error: FORMATO_NO_RECONOCIDO };
  return { entero: n, conCentavos, error: null };
}

/** Valor en pesos enteros de lo escrito o pegado (`150.000`, `$ 4.800,00`, `100000.00`). Sin número o sin sentido → `null`. */
export function aNumero(texto: unknown): number | null {
  return leerMonto(texto).entero;
}

/** `true` si lo escrito trae cifras de centavos: no se envían y hay que decirlo. */
export function tieneCentavos(texto: unknown): boolean {
  return leerMonto(texto).conCentavos;
}

/** Por qué lo escrito no se acepta como monto (signo, letras, formato), o `null`. */
export function errorDeMonto(texto: unknown): string | null {
  return leerMonto(texto).error;
}

/** Texto del campo al SALIR de él: el valor entero con puntos de miles (exactamente lo que se envía). Si no se entiende, se deja como está. */
export function montoAlSalir(texto: unknown): string {
  const l = leerMonto(texto);
  if (l.error) return String(texto ?? '');
  return l.entero === null ? '' : conMiles(l.entero);
}

/** Texto del campo al ENTRAR en él: solo los dígitos del valor, sin puntos, listos para corregir. Si no se entiende, se deja como está. */
export function montoAlEntrar(texto: unknown): string {
  const l = leerMonto(texto);
  if (l.error) return String(texto ?? '');
  return l.entero === null ? '' : String(l.entero);
}

/**
 * @deprecated Reescribía el campo en cada pulsación y por eso perdía la coma decimal. Hoy equivale a
 * `montoAlSalir` y SOLO debe usarse al salir del campo, nunca en el evento `input`.
 */
export function reescribirConMiles(texto: unknown): string {
  return montoAlSalir(texto);
}

/**
 * Cuotas escritas a mano (cuando el servidor no da un máximo y el campo es libre): solo un entero
 * positivo escrito con cifras. `2.5`, `1e1`, `-2` o vacío → `null` (y la pantalla pide corregir);
 * nunca se envía un número distinto del que se ve.
 */
export function leerCuotas(texto: unknown): number | null {
  const t = String(texto ?? '').trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = parseInt(t, 10);
  return n >= 1 ? n : null;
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

/** Día de hoy en Bogotá como `YYYY-MM-DD` (lo que esperan los filtros `desde`/`hasta`). */
export function hoyBogota(ahora: Date = new Date()): string {
  const p = partes(ahora, { day: '2-digit', month: '2-digit', year: 'numeric' });
  return `${p['year']}-${p['month']}-${p['day']}`;
}

/** Día de Bogotá (`YYYY-MM-DD`) en que cae un instante ISO; un día de calendario se devuelve igual. */
export function diaBogota(valor: string | null | undefined): string {
  if (!valor) return '';
  const texto = String(valor).trim();
  if (esDiaCalendario(texto)) return texto;
  const instante = new Date(texto);
  return Number.isNaN(instante.getTime()) ? '' : hoyBogota(instante);
}

/** Suma (o resta) días a un día de calendario `YYYY-MM-DD`. */
export function sumarDias(dia: string, dias: number): string {
  const [a, m, d] = dia.split('-').map(Number);
  const fecha = new Date(Date.UTC(a, m - 1, d + dias));
  return fecha.toISOString().slice(0, 10);
}

/** Primer día del mes de un día de calendario. */
export function inicioDeMes(dia: string): string {
  return `${dia.slice(0, 7)}-01`;
}

/** Guarda un archivo que llegó como blob (Excel de informes). */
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
