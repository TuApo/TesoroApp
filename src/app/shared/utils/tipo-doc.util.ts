/**
 * Identidad documental de una persona (ADR-010, 2026-12-01): una persona = (tipo, número).
 *
 * - Tipo canónico (el valor que se GUARDA y se ENVÍA): CC | PPT | CE | PA | TI.
 *   NIT e INTERNO existen en ms-documents solo para titulares que no son personas.
 * - Número: solo dígitos, SIN la «x/X» que antes marcaba a los extranjeros. Esa letra no se
 *   vuelve a escribir: la marca del tipo es el tipo.
 *
 * Misma normalización que ms-documents (`IdentidadTitular`) y que el grupo de ms-hr
 * (`DocumentoResolver.tipoCanonico`, que usa «PET» como nombre INTERNO del grupo; el valor que
 * viaja es «PPT»). Si se cambia aquí, se cambia allá.
 *
 * Por qué canonizar en el front: en BD el tipo llegó en muchas grafías (CC 155 k · C.C 13 k ·
 * PET 2,8 k · P.P.T 1,3 k · CONT./CTRA …). Comparar el valor crudo mezclaba personas: un 'C.C' se
 * tomaba por extranjero y un 'PET' no casaba con un 'PPT'.
 */

/** Tipos canónicos de una persona. */
export const CANON_TIPOS = ['CC', 'PPT', 'CE', 'PA', 'TI'] as const;

/** Titulares que no son personas (EMPRESA-…, COORD-…): ms-documents los marca así. */
export const TIPOS_NO_PERSONA = ['NIT', 'INTERNO'] as const;

/**
 * Grafías conocidas → canónico. Se compara SOLO con letras (sin puntos, espacios ni tildes):
 * 'C.C.' → 'CC', 'P.P.T' → 'PPT', 'CONT.' → 'CONT'.
 */
const ALIAS: Record<string, string> = {
  // Cédula de ciudadanía. La contraseña (CONT./CTRA) es la misma cédula en trámite.
  CCC: 'CC', CDC: 'CC', CEDULA: 'CC', CEDULACIUDADANIA: 'CC', CEDULADECIUDADANIA: 'CC',
  CONT: 'CC', CTR: 'CC', CTRA: 'CC', CONTRASENA: 'CC',
  // Permiso de protección temporal y sus nombres históricos.
  PET: 'PPT', PEP: 'PPT', PT: 'PPT', PTT: 'PPT', PPTT: 'PPT', PP: 'PPT',
  PERMISO: 'PPT', PERMISOPERMANENCIA: 'PPT', PERMISOPROTECCIONTEMPORAL: 'PPT',
  PERMISODEPROTECCIONTEMPORAL: 'PPT', PERMISOESPECIALDEPERMANENCIA: 'PPT',
  // Cédula de extranjería.
  CEX: 'CE', CEDULAEXTRANJERIA: 'CE', CEDULADEEXTRANJERIA: 'CE',
  // Pasaporte y tarjeta de identidad.
  PASAPORTE: 'PA', TARJETA: 'TI', TARJETAIDENTIDAD: 'TI', TARJETADEIDENTIDAD: 'TI',
};

/** Devuelve el tipo canónico (CC | PPT | CE | PA | TI, o NIT/INTERNO), o null si no se reconoce. */
export function canonTipoDoc(raw: unknown): string | null {
  let t = String(raw ?? '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')   // tildes
    .replace(/[^A-Z]/g, '');           // solo letras: mata puntos y números
  if (!t) return null;
  t = ALIAS[t] ?? t;
  if ((CANON_TIPOS as readonly string[]).includes(t)) return t;
  if ((TIPOS_NO_PERSONA as readonly string[]).includes(t)) return t;
  // Nombres largos («Permiso por protección temporal», «Cédula de extranjería …»): por prefijo,
  // en el mismo orden que ms-hr (extranjería antes que cédula).
  if (t.startsWith('CEDULAEXTRANJ') || t.startsWith('CEDULADEEXTRANJ')) return 'CE';
  if (t.startsWith('CEDULA') || t.startsWith('CONTRASE')) return 'CC';
  if (t.startsWith('PERMISO')) return 'PPT';
  if (t.startsWith('PASAPORTE')) return 'PA';
  if (t.startsWith('TARJETA')) return 'TI';
  return null;
}

/**
 * Clave de identidad de una PERSONA. Espejo de `Candidato.normalize_doc`:
 * quita la `X` inicial, para que 'X1002498616' y '1002498616' se reconozcan
 * como la misma persona al deduplicar listas. Sigue quitándola al COMPARAR mientras
 * queden datos viejos con x (ADR-010, hasta la fase 6).
 */
export function docKey(numero: unknown): string {
  return String(numero ?? '').trim().replace(/\s+/g, '').replace(/^[xX]+(?=\d)/, '');
}

/**
 * Número de documento LIMPIO (ADR-010): sin la x/X de relleno, sin espacios, puntos ni guiones.
 * Lo que no es el número de una persona (pasaporte con letras, EMPRESA-…, COORD-…, códigos) se
 * devuelve tal cual (recortado): ms-documents no los toca.
 */
export function numeroDocLimpio(raw: unknown): string {
  const t = String(raw ?? '').trim();
  if (/^[xX]*[0-9 .\-]+$/.test(t)) return t.replace(/^[xX]+/, '').replace(/\D+/g, '');
  return t;
}

/**
 * La pareja (tipo canónico, número limpio) que viaja a ms-documents.
 * Sin tipo conocido y con la x de antes en el número, el tipo se infiere PPT: es la misma
 * convención que aplica el servidor («llegó con x → PPT»), para no perder la información al
 * quitar la letra. Sin tipo y sin x → `tipo` null (el servidor decide por la ficha).
 */
export function identidadDoc(numeroRaw: unknown, tipoRaw?: unknown): { numero: string; tipo: string | null } {
  const crudo = String(numeroRaw ?? '').trim();
  const numero = numeroDocLimpio(crudo);
  const tipo = canonTipoDoc(tipoRaw) ?? (/^[xX]+\d/.test(crudo) ? 'PPT' : null);
  return { numero, tipo };
}

/**
 * Número de documento tal como se envía a ms-hr al guardar la ficha: SOLO dígitos, sin la `X`
 * que antes se anteponía a los no-CC (ADR-010). ms-hr resuelve la ficha por (grupo del tipo,
 * variantes n / Xn), así que una ficha vieja guardada con X se sigue encontrando.
 */
export function docParaEnviar(_tipoRaw: unknown, numeroRaw: unknown): string {
  return String(numeroRaw ?? '').trim().replace(/^[xX]+(?=\d)/, '').replace(/\D+/g, '');
}

/**
 * ¿La fila de gestión documental es de la persona (tipo, número)?
 *
 * Con el tipo, ms-documents ya devuelve solo lo de esa pareja (más lo viejo sin tipo); esto
 * es la red del front para lo viejo:
 *  - la fila trae `tipo_documento`: manda el tipo canónico;
 *  - no lo trae (documentos de antes de llenar la columna): la x del owner era la marca de
 *    «no es CC» (con x = extranjero, sin x = CC);
 *  - sin `owner_id` (respuesta vieja) se acepta.
 * Tipo de la ficha desconocido = CC, como siempre.
 */
export function esDocDelTitular(doc: unknown, numero: unknown, tipoFicha: unknown): boolean {
  const d = (doc ?? {}) as Record<string, unknown>;
  if (d['owner_id'] == null) return true;
  const owner = String(d['owner_id']).trim();
  if (docKey(owner).toUpperCase() !== docKey(numero).toUpperCase()) return false;
  const tipo = canonTipoDoc(tipoFicha) ?? 'CC';
  const delDoc = canonTipoDoc(d['tipo_documento']);
  if (delDoc) return delDoc === tipo;
  const conX = /^[xX]\d/.test(owner);
  return tipo === 'CC' ? !conX : conX;
}

/** Etiqueta para pintar. Nunca mostrar el valor crudo de la BD. */
export function tipoDocLabel(raw: unknown): string {
  return canonTipoDoc(raw) ?? String(raw ?? '').trim().toUpperCase();
}
