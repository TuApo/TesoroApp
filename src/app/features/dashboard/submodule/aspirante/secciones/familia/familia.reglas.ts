/**
 * Reglas propias de la vista «Familia y referencias» (funciones puras: las usan la config, el armado
 * del PATCH y las pruebas). La regla de «falta» NO está aquí: es la de InscripcionCampos
 * (utils/inscripcion-campos.ts) y la declara cada campo con su `pregunta`.
 *
 * El formulario general v2 (Tu-Apo-Web form-vacancies-v2.ts, payloadUpsert → conNombre) guarda de cada
 * persona relacionada (pareja, papá, mamá, hijos, referencias):
 *   · las cuatro partes del nombre (primer_nombre, segundo_nombre, primer_apellido, segundo_apellido);
 *   · `nombre`   = nombres + apellidos (el nombre completo que leen TesoroApp y los reportes);
 *   · `apellido` = apellidos (solo en familiares: pareja, papá, mamá).
 * Aquí el nombre se pide por partes (el v2 pide «Nombres» y «Apellidos» y los parte por la primera
 * palabra): el primer nombre y el primer apellido llevan la pregunta de InscripcionCampos; el segundo,
 * no (vacío si no tiene).
 */
import { leerRuta, normalizarComparable } from '../../utils/ruta-ficha';

/** Partes del nombre, en el orden en que el v2 arma el nombre completo. */
export const PARTES_NOMBRE = ['primer_nombre', 'segundo_nombre', 'primer_apellido', 'segundo_apellido'] as const;
export const PARTES_APELLIDO = ['primer_apellido', 'segundo_apellido'] as const;

/** Familiares 1:1 de esta vista (FamiliarContacto: una fila por tipo). La emergencia es de «Residencia y contacto». */
export const FAMILIARES = ['conyuge', 'padre', 'madre'] as const;
export type Familiar = (typeof FAMILIARES)[number];

export const LISTAS_REFERENCIAS = ['referencias_personales', 'referencias_familiares'] as const;
export type ListaReferencias = (typeof LISTAS_REFERENCIAS)[number];

/** Cuántas referencias de cada lista pide el v2 (y cuenta InscripcionCampos): dos y dos. */
export const REFERENCIAS_POR_LISTA = 2;

/**
 * «¿Hace cuánto lo conoce?» de un familiar que se deja vacío: el v2 lo guarda como «Toda la vida»
 * (FormVacanciesV2.TIEMPO_FAMILIAR_DEFECTO, pedido de Selección del 04-nov-2026).
 */
export const TIEMPO_FAMILIAR_DEFECTO = 'TODA_LA_VIDA';

type Bloque = Record<string, unknown>;

function bloqueDe(origen: unknown): Bloque {
  return origen && typeof origen === 'object' && !Array.isArray(origen) ? (origen as Bloque) : {};
}

function texto(v: unknown): string {
  return v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim();
}

/** Une partes no vacías con un espacio, en MAYÚSCULAS ('' si no hay ninguna). */
function unir(b: Bloque, partes: readonly string[]): string {
  return partes.map((p) => texto(b[p])).filter(Boolean).join(' ').toUpperCase();
}

/** Nombre completo a partir de sus partes, como el `nombre` del v2 ('' si no hay ninguna). */
export function componerNombre(bloque: unknown): string {
  return unir(bloqueDe(bloque), PARTES_NOMBRE);
}

/** Apellidos a partir de sus partes, como el `apellido` del v2 ('' si no hay ninguno). */
export function componerApellidos(bloque: unknown): string {
  return unir(bloqueDe(bloque), PARTES_APELLIDO);
}

/** Alguna parte del nombre tiene texto. */
export function conPartesNombre(bloque: unknown): boolean {
  const b = bloqueDe(bloque);
  return PARTES_NOMBRE.some((p) => texto(b[p]) !== '');
}

/** La persona tiene nombre: alguna parte o el nombre completo guardado. */
export function tieneNombre(bloque: unknown): boolean {
  return conPartesNombre(bloque) || texto(bloqueDe(bloque)['nombre']) !== '';
}

/** Las partes del nombre de `a` y `b` dicen lo mismo (sin tildes, mayúsculas ni espacios de más). */
export function mismasPartes(a: unknown, b: unknown): boolean {
  const x = bloqueDe(a);
  const y = bloqueDe(b);
  return PARTES_NOMBRE.every((p) => normalizarComparable(x[p]) === normalizarComparable(y[p]));
}

/**
 * Hay un nombre completo guardado que NO es el que dan sus partes: fichas viejas (el legacy, la
 * entrevista de TesoroApp o el módulo anterior guardaban solo `nombre`), o partes que se están
 * corrigiendo. Se muestra como «Nombre registrado» (solo lectura): InscripcionCampos lo da por lleno
 * aunque las partes estén vacías, y así la persona ve por qué esa pregunta no sale en rojo.
 */
export function nombreRegistradoDistinto(bloque: unknown): boolean {
  const b = bloqueDe(bloque);
  if (texto(b['nombre']) === '') return false;
  return normalizarComparable(b['nombre']) !== normalizarComparable(componerNombre(b));
}

/** Igual, para el `apellido` guardado de la pareja, el papá o la mamá. */
export function apellidoRegistradoDistinto(bloque: unknown): boolean {
  const b = bloqueDe(bloque);
  if (texto(b['apellido']) === '') return false;
  return normalizarComparable(b['apellido']) !== normalizarComparable(componerApellidos(b));
}

/** Bloque de la ficha en `ruta` (objeto vacío si no hay). */
export function bloqueEn(ficha: unknown, ruta: string): Bloque {
  return bloqueDe(leerRuta(ficha, ruta));
}
