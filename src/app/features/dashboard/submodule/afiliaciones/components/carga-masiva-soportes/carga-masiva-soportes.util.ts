/**
 * Utilidades puras de la CARGA MASIVA DE SOPORTES EPS (sin Angular, para poder probarlas solas).
 *
 * Regla de identificación: el número de cédula va en el NOMBRE del documento
 * («1067599188_respuesta.pdf»). Dentro de un zip también vale la carpeta
 * («1067599188/respuesta.pdf»). Es la misma regla que aplica ms-hr al recibir el lote.
 */

/** Las tres etapas con soporte propio del trámite EPS. */
export type TipoSoporte = 'REMISION' | 'RESPUESTA' | 'AFILIACION';

/** Mismo patrón que `TramiteDocumentosService.CEDULA` en ms-hr: 5 a 11 dígitos sueltos. */
const CEDULA = /(?<!\d)(\d{5,11})(?!\d)/g;

/** Archivos que ms-hr / gestión documental aceptan como soporte, con su MIME. */
const MIME_POR_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  tif: 'image/tiff', tiff: 'image/tiff', heic: 'image/heic', bmp: 'image/bmp',
  msg: 'application/vnd.ms-outlook', eml: 'message/rfc822',
};

/** Basura que meten los compresores y los sistemas operativos: se ignora sin avisar. */
export function esBasuraDeZip(ruta: string): boolean {
  const partes = ruta.split('/');
  const base = partes[partes.length - 1] || '';
  return partes.includes('__MACOSX') || base.startsWith('.') || /^(thumbs\.db|desktop\.ini)$/i.test(base);
}

export function nombreBase(ruta: string): string {
  const partes = ruta.split(/[\\/]/);
  return partes[partes.length - 1] || ruta;
}

export function extension(nombre: string): string {
  const i = nombre.lastIndexOf('.');
  return i < 0 ? '' : nombre.slice(i + 1).toLowerCase();
}

export function esZip(nombre: string, mime?: string): boolean {
  return extension(nombre) === 'zip' || /zip/i.test(mime || '');
}

/** MIME del soporte por extensión; null = tipo no admitido. */
export function mimeSoporte(nombre: string): string | null {
  return MIME_POR_EXT[extension(nombre)] ?? null;
}

/** Números con forma de cédula en un texto, en orden y sin repetir. */
export function cedulasEn(texto: string): string[] {
  const out: string[] = [];
  for (const m of texto.matchAll(CEDULA)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/**
 * Cédulas candidatas de un archivo: primero las del nombre del documento y, si el nombre no
 * trae ninguna, las de las carpetas del zip (de la más cercana a la más lejana).
 */
export function cedulasCandidatas(ruta: string): string[] {
  const base = nombreBase(ruta);
  const sinExt = base.replace(/\.[^.]+$/, '');
  const delNombre = cedulasEn(sinExt);
  if (delNombre.length) return delNombre;
  const carpetas = ruta.split(/[\\/]/).slice(0, -1).reverse();
  const out: string[] = [];
  for (const c of carpetas) for (const n of cedulasEn(c)) if (!out.includes(n)) out.push(n);
  return out;
}

/**
 * Nombre con el que viaja el archivo a ms-hr: si la cédula ya es el primer número del nombre se
 * deja igual; si no (venía en la carpeta, o el nombre trae antes otro número como una fecha),
 * se antepone «<cédula>_» para que el servidor lo asigne a la persona correcta.
 */
export function nombreConCedula(ruta: string, cedula: string): string {
  const base = nombreBase(ruta);
  const primero = cedulasEn(base.replace(/\.[^.]+$/, ''))[0];
  return primero === cedula ? base : `${cedula}_${base}`;
}

const PALABRAS: Record<TipoSoporte, RegExp> = {
  RESPUESTA: /respuesta|\brta\b|respondi/i,
  REMISION: /remisi[oó]n|remitid|radicad|radicaci[oó]n|\benv[ií]o\b|enviad/i,
  AFILIACION: /afiliaci[oó]n|afiliad|confirmaci[oó]n|certificad/i,
};

/**
 * Tipo de soporte por palabras del nombre («_respuesta», «remision», «afiliacion»…). Primero el
 * nombre del documento; si no dice nada, las carpetas. Si dice dos tipos a la vez es ambiguo
 * (null): mejor que el operador lo resuelva a que el soporte caiga en la etapa equivocada.
 */
export function tipoPorNombre(ruta: string): TipoSoporte | null {
  const probar = (texto: string): TipoSoporte | null | 'ambiguo' => {
    const t = texto.replace(/[_\-.]+/g, ' ');
    const hits = (Object.keys(PALABRAS) as TipoSoporte[]).filter(k => PALABRAS[k].test(t));
    return hits.length === 1 ? hits[0] : hits.length > 1 ? 'ambiguo' : null;
  };
  const base = probar(nombreBase(ruta));
  if (base === 'ambiguo') return null;
  if (base) return base;
  const carpetas = ruta.split(/[\\/]/).slice(0, -1).reverse();
  for (const c of carpetas) {
    const r = probar(c);
    if (r === 'ambiguo') return null;
    if (r) return r;
  }
  return null;
}

/** Un archivo listo para subir, con la llave que lo agrupa (cédula + tipo). */
export interface PorSubir<T> {
  clave: string;
  tamano: number;
  item: T;
}

/**
 * Parte los archivos en tandas que ms-hr acepta (≤ 12 MB y ≤ 60 archivos por petición),
 * manteniendo juntos los de una misma persona y tipo: así el trámite avanza una sola vez.
 */
export function tandasPorPersona<T>(items: PorSubir<T>[], maxBytes: number, maxArchivos: number): T[][] {
  const grupos = new Map<string, PorSubir<T>[]>();
  for (const it of items) {
    const g = grupos.get(it.clave);
    if (g) g.push(it); else grupos.set(it.clave, [it]);
  }
  const out: T[][] = [];
  let actual: T[] = [], peso = 0;
  const cerrar = () => { if (actual.length) out.push(actual); actual = []; peso = 0; };
  for (const g of grupos.values()) {
    const pesoGrupo = g.reduce((s, x) => s + x.tamano, 0);
    if (actual.length && (peso + pesoGrupo > maxBytes || actual.length + g.length > maxArchivos)) cerrar();
    for (const x of g) {
      // Un grupo que solo ya no cabe se parte donde haga falta.
      if (actual.length && (peso + x.tamano > maxBytes || actual.length >= maxArchivos)) cerrar();
      actual.push(x.item);
      peso += x.tamano;
    }
  }
  cerrar();
  return out;
}

/** Nombre único dentro de la carga: ms-hr responde los errores por nombre de archivo. */
export function nombreUnico(nombre: string, usados: Set<string>): string {
  if (!usados.has(nombre)) { usados.add(nombre); return nombre; }
  const i = nombre.lastIndexOf('.');
  const raiz = i < 0 ? nombre : nombre.slice(0, i);
  const ext = i < 0 ? '' : nombre.slice(i);
  for (let n = 2; ; n++) {
    const otro = `${raiz} (${n})${ext}`;
    if (!usados.has(otro)) { usados.add(otro); return otro; }
  }
}
