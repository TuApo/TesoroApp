/**
 * Dirección guiada (18-nov-2026): la dirección se llena IGUAL que en el formulario público v2
 * (Tu-Apo-Web form-vacancies-v2.ts, RF-009/036): vía + «N1 # N2-N3» + complemento, y para las vías
 * sin placa (vereda, kilómetro, otra) una sola descripción. El control guarda el texto ya compuesto
 * («CALLE 5 # 12-30 CASA 2»), que es lo que el v2 vuelve a repartir en sus partes al abrir la ficha.
 *
 *   componerDireccion  ≡ v2 `alCambiarDireccion`  (a medias → '' para que el campo siga contando
 *                                                  como vacío y no se dé por buena media dirección)
 *   repartirDireccion  ≡ v2 `repartirDireccion`    (texto guardado → partes)
 *
 * Sin Angular: se prueban en Node. Si el v2 cambia su regla, cambiar aquí también.
 *
 * 24-nov-2026: los números llevan letras y «BIS» (misma regla que el v2, Tu-Apo-Web
 * form-vacancies-v2/direccion-numero.ts). FORMATO CANÓNICO de cada número, en MAYÚSCULAS:
 *   número + letra PEGADA + « BIS» + « letra» + « CUADRANTE»
 *   12 · 12A · 12 BIS · 12 BIS A · 7A BIS · 7A BIS B · 50 SUR · 12A BIS C ESTE
 *   N1 (vía): 1-3 cifras + letra? + BIS? (+ letra?) + SUR|ESTE|NORTE|OESTE?
 *   N2 (placa): igual, sin cuadrante.   N3 (final): 1-3 cifras + letra?
 * El cuadrante final («CALLE 20 # 1-30 ESTE») va en el complemento: el texto queda igual.
 * Se acepta escrito de cualquier forma («12bisa», «7 a bis b») y se guarda canónico; lo guardado
 * antes («12BIS», «12 A») se reparte igual. Lo que no es un número de dirección no se compone.
 */
import { VIAS_DIRECCION, VIAS_SIN_NUMERO } from './esquema-v2';

export interface PartesDireccion {
  via: string;
  num1: string;
  num2: string;
  num3: string;
  comp: string;
  libre: string;
}

export const VIAS = VIAS_DIRECCION;

export function partesVacias(): PartesDireccion {
  return { via: '', num1: '', num2: '', num3: '', comp: '', libre: '' };
}

export function viaSinNumero(via: string): boolean {
  return VIAS_SIN_NUMERO.includes(via);
}

const limpio = (v: string) => String(v || '').trim().toUpperCase().replace(/\s+/g, ' ');

// ───────────────────────── Números con letra y BIS (≡ v2 direccion-numero.ts) ─────────────────────────

export type CuadritoDir = 'via' | 'placa' | 'final';

const RE_VIA = /^(\d{1,3})([A-Z])?(?:(BIS)([A-Z])?)?(SUR|ESTE|NORTE|OESTE)?$/;
const RE_PLACA = /^(\d{1,3})([A-Z])?(?:(BIS)([A-Z])?)?$/;
const RE_FINAL = /^(\d{1,3})([A-Z])?$/;
const SIN_TILDE: Readonly<Record<string, string>> = { Á: 'A', É: 'E', Í: 'I', Ó: 'O', Ú: 'U' };

/** Mayúsculas sin tildes (la Ñ no es letra de placa) ni espacios: «12 bis a» → «12BISA». */
function compacto(valor: unknown): string {
  return String(valor ?? '')
    .toUpperCase()
    .replace(/[ÁÉÍÓÚ]/g, (x) => SIN_TILDE[x])
    .replace(/\s+/g, '');
}

/**
 * Un número → su forma canónica. Vacío → ''. No es un número de dirección → null.
 *   ('12bis', 'via') → '12 BIS'   ('7 a bis b', 'via') → '7A BIS B'   ('abc', 'via') → null
 */
export function normalizarNumeroDir(valor: unknown, cuadrito: CuadritoDir): string | null {
  const c = compacto(valor);
  if (!c) return '';
  const re = cuadrito === 'via' ? RE_VIA : cuadrito === 'placa' ? RE_PLACA : RE_FINAL;
  const m = re.exec(c);
  if (!m) return null;
  let t = String(Number(m[1])) + (m[2] || ''); // «05» → «5»
  if (m[3]) t += ' BIS' + (m[4] ? ' ' + m[4] : '');
  if (m[5]) t += ' ' + m[5];
  return t;
}

type NumerosDir = Pick<PartesDireccion, 'num1' | 'num2' | 'num3'>;

/** Los tres números en forma canónica, o null si alguno está escrito pero no vale. */
export function normalizarNumerosDir(p: NumerosDir): NumerosDir | null {
  const num1 = normalizarNumeroDir(p.num1, 'via');
  const num2 = normalizarNumeroDir(p.num2, 'placa');
  const num3 = normalizarNumeroDir(p.num3, 'final');
  if (num1 === null || num2 === null || num3 === null) return null;
  return { num1, num2, num3 };
}

export const MENSAJE_NUMERO_DIR =
  'Revise los números: van con su letra o «BIS» si la tienen (12, 12A, 12 BIS, 7A BIS B, 50 SUR).';

/** Aviso bajo la dirección si algún número escrito no vale; '' si todo bien o si la vía no lleva placa. */
export function errorNumerosDir(p: PartesDireccion): string {
  if (!p.via || viaSinNumero(p.via)) return '';
  return normalizarNumerosDir(p) ? '' : MENSAJE_NUMERO_DIR;
}

/** Lo que va tras la vía («12 BIS A # 5B-30 CASA 2», o «12BIS # …» guardado antes) → partes; null si no. */
function leerPlaca(resto: string): (NumerosDir & { comp: string }) | null {
  const v = limpio(resto);
  const m = /^([^#]+?)\s*#\s*([^#-]+?)\s*-\s*(\d{1,3}(?:\s?[A-Z](?![A-Z0-9]))?)(?![A-Z0-9])\s*(.*)$/.exec(v);
  if (!m) return null;
  const n = normalizarNumerosDir({ num1: m[1], num2: m[2], num3: m[3] });
  if (!n || !n.num1 || !n.num2 || !n.num3) return null;
  return { ...n, comp: (m[4] || '').trim() };
}

/** Partes → texto, como el v2. Sin vía, con la placa incompleta o con un número que no vale: ''. */
export function componerDireccion(p: PartesDireccion): string {
  if (!p.via) return '';
  if (viaSinNumero(p.via)) return [limpio(p.via), limpio(p.libre)].filter(Boolean).join(' ');
  const n = normalizarNumerosDir(p);
  if (!n || !(n.num1 && n.num2 && n.num3)) return '';
  let texto = `${limpio(p.via)} ${n.num1} # ${n.num2}-${n.num3}`;
  if (p.comp && limpio(p.comp)) texto += ` ${limpio(p.comp)}`;
  return texto;
}

/**
 * Texto guardado → partes, como el v2. Lo que no empieza por una vía conocida queda como «Otra» con
 * el texto en la descripción; una vía conocida sin placa reconocible deja el resto en `libre`
 * (el texto guardado no se toca hasta que la persona cambie algo). Los números salen en forma
 * canónica («CALLE 12BIS # 5-30» → num1 «12 BIS»).
 */
export function repartirDireccion(texto: unknown): PartesDireccion {
  const v = String(texto ?? '').trim().toUpperCase();
  if (!v) return partesVacias();
  const via = VIAS_DIRECCION.map((x) => x.codigo)
    .sort((a, b) => b.length - a.length) // «AVENIDA CALLE» antes que «AVENIDA»
    .find((x) => v.startsWith(x + ' '));
  if (!via) return { ...partesVacias(), via: 'OTRA', libre: v };
  const resto = v.substring(via.length).trim();
  const m = leerPlaca(resto);
  if (m) return { via, num1: m.num1, num2: m.num2, num3: m.num3, comp: m.comp, libre: '' };
  return { ...partesVacias(), via, libre: resto };
}
