/**
 * Formato de cifras de FinCore: pesos colombianos con separador de miles «.» y decimales «,»,
 * negativos entre paréntesis (convención contable), cifras tabulares.
 */

const PESOS = new Intl.NumberFormat('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const PESOS_2 = new Intl.NumberFormat('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** $ 1.190.000 · ($ 25.000) para negativos. */
export function pesos(v: number | null | undefined, opciones: { decimales?: boolean; parentesis?: boolean; signo?: boolean } = {}): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
  const n = Number(v);
  const f = (opciones.decimales ? PESOS_2 : PESOS).format(Math.abs(n));
  if (n < 0) return opciones.parentesis === false ? `-$ ${f}` : `($ ${f})`;
  return `${opciones.signo && n > 0 ? '+' : ''}$ ${f}`;
}

/** 1.190.000 (sin símbolo), para columnas densas. Vacío si es cero y se pide. */
export function cifra(v: number | null | undefined, vacioSiCero = false): string {
  if (v === null || v === undefined) return '';
  const n = Number(v);
  if (vacioSiCero && n === 0) return '';
  const f = PESOS_2.format(Math.abs(n)).replace(/,00$/, '');
  return n < 0 ? `(${f})` : f;
}

/**
 * Para tarjetas: $ 2.256,7 M (millones) · $ 845 mil · $ 950. Con separador de miles colombiano. Negativos entre
 * paréntesis, igual que `pesos()` y `cifra()` en las tablas: ($ 114,4 M).
 */
export function compacto(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  const n = Number(v), a = Math.abs(n);
  const f1 = new Intl.NumberFormat('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
  const t = a >= 1e6 ? `$ ${f1.format(a / 1e6)} M`
    : a >= 1e3 ? `$ ${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(a / 1e3)} mil`
    : `$ ${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(a)}`;
  return n < 0 && t !== '$ 0' ? `(${t})` : t;
}

/** Variación porcentual con signo; null si no hay base. */
export function variacion(actual: number, anterior: number): number | null {
  if (!anterior) return actual ? null : 0;
  return ((actual - anterior) / Math.abs(anterior)) * 100;
}

/** Lee "1.234.567,89", "1234567.89", "$ 1.234" → número; null si no es número. */
export function leerMonto(texto: string | number | null | undefined): number | null {
  if (texto === null || texto === undefined) return null;
  if (typeof texto === 'number') return texto;
  let t = texto.trim().replace(/\s|\$/g, '');
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t) || t.startsWith('-');
  t = t.replace(/[()\-]/g, '');
  const ultComa = t.lastIndexOf(','), ultPunto = t.lastIndexOf('.');
  if (ultComa > ultPunto) t = t.replace(/\./g, '').replace(',', '.');           // 1.234.567,89
  else if (ultPunto > ultComa && t.split('.').length > 2) t = t.replace(/\./g, ''); // 1.234.567
  else if (ultPunto > ultComa && /\.\d{3}$/.test(t) && ultComa < 0) t = t.replace(/\./g, ''); // 1.234 (miles)
  else t = t.replace(/,/g, '');                                                  // 1,234,567.89
  const n = Number(t);
  if (Number.isNaN(n)) return null;
  return Math.round((neg ? -n : n) * 100) / 100;
}

/** Suma exacta en centavos (evita 0,1 + 0,2). */
export function sumar(valores: (number | null | undefined)[]): number {
  let c = 0;
  for (const v of valores) c += Math.round(Number(v ?? 0) * 100);
  return c / 100;
}

export function fechaCorta(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [a, m, d] = iso.substring(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

export function fechaHora(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString('es-CO', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function hoyIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function nitCompleto(numero: string, dv?: string | null): string {
  const n = numero.replace(/\D/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return dv ? `${n}-${dv}` : n;
}

/** Texto legible de un valor de parámetro (número, %, lista, JSON). */
export function valorParametro(v: unknown, unidad?: string | null): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'number') {
    if (unidad === '%') return `${String(v).replace('.', ',')} %`;
    if (unidad === 'COP') return pesos(v);
    return new Intl.NumberFormat('es-CO', { maximumFractionDigits: 6 }).format(v) + (unidad ? ` ${unidad}` : '');
  }
  if (Array.isArray(v) || typeof v === 'object') return resumenEstructura(v);
  return String(v);
}

/**
 * Resumen legible de un valor estructurado (listas y objetos de parámetros TABLA/REGLA): nunca «[object Object]»
 * ni JSON crudo. Listas cortas y objetos planos se muestran como «clave: valor»; lo grande se cuenta.
 */
export function resumenEstructura(v: unknown, profundidad = 0): string {
  if (v === null || v === undefined) return '—';
  if (typeof v !== 'object') return typeof v === 'number' ? new Intl.NumberFormat('es-CO', { maximumFractionDigits: 6 }).format(v) : String(v);
  if (Array.isArray(v)) {
    if (v.length === 0) return 'lista vacía';
    if (v.every(x => x === null || typeof x !== 'object')) return v.map(x => resumenEstructura(x, profundidad + 1)).join(' · ');
    if (profundidad > 0 || v.length > 3) return `${v.length} ${v.length === 1 ? 'elemento' : 'elementos'}`;
    return v.map(x => resumenEstructura(x, profundidad + 1)).join(' | ');
  }
  const entradas = Object.entries(v as Record<string, unknown>);
  if (entradas.length === 0) return 'sin datos';
  if (profundidad > 1 || entradas.length > 4) return `${entradas.length} campos`;
  return entradas.map(([k, x]) => `${k.replace(/_/g, ' ')}: ${x === null || x === undefined ? 'sin tope' : resumenEstructura(x, profundidad + 1)}`).join(', ');
}
