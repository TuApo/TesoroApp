/**
 * Carga masiva de certificados ARL — lógica pura, sin Angular.
 *
 * Copia el flujo de Exámenes masivos (pedido #11): se arrastran los PDF o un
 * ZIP, ms-hr cruza la cédula del nombre de cada archivo con la persona y su
 * proceso más reciente, el operador revisa los datos que se proponen leyendo
 * el texto del PDF y se sube por tandas al paso ARL del proceso.
 *
 * Diferencias con exámenes:
 *  - una persona ya contratada SÍ se acepta: se actualiza el paso ARL, pero NO el % de
 *    su contrato (con el que cotiza la nómina); ms-hr avisa si no casan;
 *  - un PDF puede ser un CONSOLIDADO (la ARL lista a varias personas): si el nombre
 *    no trae la cédula de nadie registrado, se usan las cédulas que aparecen en el texto
 *    y ms-hr crea un ítem por cédula, todos con el mismo archivo;
 *  - la fecha de inicio distinta de la de ingreso solo AVISA (el bloqueo sigue al contratar).
 */

import {
  ARL_POR_DEFECTO,
  TipoCotizante,
  fechaCorta,
  fechasCoinciden,
  isoDia,
  leerCertificadoArl,
} from '../recruitment-pipeline/arl.rules';
import { PORCENTAJE_POR_CLASE, claseDePorcentaje } from '../recruitment-pipeline/arl-cargo';

export {
  MAX_ARCHIVOS_LOTE,
  TAM_MAX_ARCHIVO,
  armarTandas,
  entradaZipEsExamen as entradaZipEsPdf,
  esPdfPorNombre,
  esZipPorNombre,
  hoyLocal,
  nombreBase,
  tamanoLegible,
} from '../examenes-masivos/examenes-masivos.util';

export { ARL_POR_DEFECTO };

export type EstadoCruceArl =
  | 'OK' | 'AVISO' | 'SIN_CEDULA' | 'SIN_CANDIDATO' | 'VARIAS_CEDULAS'
  | 'SIN_PROCESO' | 'PROCESO_CERRADO' | 'FUERA_DE_ALCANCE';

/** SUBIENDO = otra petición la está subiendo (un reintento mientras la primera sigue). */
export type EstadoCargaArl = 'PENDIENTE' | 'SUBIENDO' | 'SUBIDO' | 'ERROR';

/** Estados de cruce con los que se puede subir (el backend usa la misma lista). */
export const CRUCES_SUBIBLES_ARL: readonly string[] = ['OK', 'AVISO'];

/** Estados de cruce que se arreglan escribiendo la cédula a mano. */
export const CRUCES_CORREGIBLES_ARL: readonly string[] = ['SIN_CEDULA', 'SIN_CANDIDATO', 'VARIAS_CEDULAS'];

/** Tope de cédulas que se mandan por archivo consolidado (un listado razonable de la ARL). */
export const MAX_CEDULAS_TEXTO = 300;

// ───────── Cédulas dentro del texto (consolidados) ─────────

/**
 * Antes del número: el tipo de documento ("CC 1122…", "C.C. 1122…", "C.C 1122…", "PPT 975576",
 * "P.P.T. 975576"). Las siglas admiten un punto opcional tras cada letra.
 */
const TIPO_DOC = /(?:^|[^A-Z])(C\.?\s?C\.?|CEDULA(?:\s+DE\s+CIUDADANIA)?|C\.?\s?E\.?|CEDULA\s+DE\s+EXTRANJERIA|P\.?P\.?T\.?|P\.?T\.?|P\.?E\.?P\.?|T\.?\s?I\.?|P\.?A\.?|PASAPORTE)\s*[:#.\-]?\s*(\d{5,12})(?!\d)/g;

/**
 * Cédulas que aparecen en el texto de un certificado (para un PDF con varias personas).
 *
 * Si el texto marca el tipo de documento delante del número (CC, CE, PPT…) se toman
 * SOLO esos: es lo que traen las tablas de la ARL y evita el NIT, teléfonos y radicados.
 * Si no hay ninguno marcado, se toman las corridas de 6 a 11 dígitos que no son NIT
 * (seguido de "-dígito" o precedido de "NIT"), ni celulares (10 dígitos que empiezan
 * por 3), ni fijos (60…), ni fechas pegadas.
 *
 * Solo el número, sin la X que antes se ponía a PPT/PT/PEP (ADR-010: la x no se vuelve a
 * escribir). ms-hr cruza el número con sus variantes (n / Xn), así que encuentra igual a la
 * persona; una cédula que no exista queda como «No registrada».
 */
export function cedulasDelTexto(texto: string | null | undefined, max = MAX_CEDULAS_TEXTO): string[] {
  const t = String(texto ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    // Separador de miles entre dígitos: "1.122.415.324" → "1122415324".
    .replace(/(?<=\d)[.,](?=\d{3}(?!\d))/g, '')
    .replace(/\s+/g, ' ');
  const vistas = new Set<string>();
  const out: string[] = [];
  const agregar = (c: string) => {
    if (out.length >= max || vistas.has(c)) return;
    vistas.add(c);
    out.push(c);
  };

  for (const m of t.matchAll(TIPO_DOC)) agregar(m[2]);
  if (out.length) return out;

  for (const m of t.matchAll(/(?<![\d/\-])\d{6,11}(?![\d/])/g)) {
    const num = m[0];
    const i = m.index ?? 0;
    const despues = t.slice(i + num.length, i + num.length + 3);
    const antes = t.slice(Math.max(0, i - 6), i);
    if (/^\s?-\s?\d/.test(despues)) continue;          // NIT 800256161-9
    if (/NIT\s*[:.]?\s*$/.test(antes)) continue;
    if (num.length === 10 && (num.startsWith('3') || num.startsWith('60'))) continue;
    if (num.length === 11) continue;                    // radicados, no cédulas
    agregar(num);
  }
  return out;
}

/**
 * El tramo del texto que va desde la cédula hasta la siguiente cédula del listado (la fila
 * de esa persona en un consolidado). null si el texto no lista a varias personas o si la
 * cédula no aparece: entonces vale la lectura normal del certificado.
 */
export function filaDeCedula(texto: string, cedula: string | null | undefined): string | null {
  const ced = String(cedula ?? '').replace(/\D/g, '');
  if (ced.length < 5) return null;
  const otras = cedulasDelTexto(texto).map((c) => c.replace(/\D/g, '')).filter((c) => c && c !== ced);
  if (!otras.length) return null;
  // Misma normalización que `leerCertificadoArl` para que las posiciones casen.
  const plano = String(texto).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/\s+/g, ' ').replace(/[.,]/g, '');
  const pos = plano.indexOf(ced);
  if (pos < 0) return null;
  const desde = pos + ced.length;
  let fin = plano.length;
  for (const o of otras) {
    const j = plano.indexOf(o, desde);
    if (j >= 0 && j < fin) fin = j;
  }
  return plano.slice(pos, fin);
}

// ───────── Emparejar ítems con los PDF del navegador ─────────

/**
 * Para cada ítem que devolvió ms-hr, el índice del PDF local que le toca (o -1).
 *
 * Igual que en exámenes: por posición si el nombre coincide (ms-hr guarda los primeros
 * 255 caracteres) y, si no, buscándolo por nombre entre los no usados. Lo nuevo: los
 * ítems de un CONSOLIDADO vienen seguidos y comparten archivo, así que reutilizan el
 * PDF del ítem anterior. Sin PDF la fila no se sube: nunca el certificado de otra persona.
 */
export function emparejarArchivos(
  items: readonly { archivo: string; consolidado?: boolean | null }[],
  nombres: readonly string[],
): number[] {
  const clave = (n: string) => String(n ?? '').slice(0, 255);
  const usados = new Set<number>();
  const out: number[] = [];
  let pos = 0;
  let anterior: { archivo: string; j: number } | null = null;
  for (const it of items) {
    if (it.consolidado && anterior && anterior.j >= 0 && anterior.archivo === it.archivo) {
      out.push(anterior.j);
      continue;
    }
    let j = pos < nombres.length && !usados.has(pos) && clave(nombres[pos]) === it.archivo ? pos : -1;
    if (j < 0) j = nombres.findIndex((n, k) => !usados.has(k) && clave(n) === it.archivo);
    if (j >= 0) {
      usados.add(j);
      pos = j + 1;
    }
    out.push(j);
    anterior = { archivo: it.archivo, j };
  }
  return out;
}

// ───────── Propuesta de datos por ítem ─────────

/** Lo editable de una fila: lo que viaja al subir. */
export interface DatosArlFila {
  arl_nombre: string | null;
  fecha_inicio_afiliacion: string | null;
  tipo_cotizante: TipoCotizante | null;
  clase_riesgo: number | null;
  porcentaje_cotizacion: number | null;
}

/** Lo que mira la propuesta de un ítem del backend. */
export interface ItemParaProponer extends Partial<Omit<DatosArlFila, 'porcentaje_cotizacion' | 'tipo_cotizante'>> {
  cedula: string | null;
  /** ms-hr lo serializa como DECIMAL: puede llegar como texto. */
  porcentaje_cotizacion?: number | string | null;
  tipo_cotizante?: string | null;
  clase_riesgo_cargo?: number | null;
  porcentaje_cargo?: number | string | null;
}

export interface Propuesta extends DatosArlFila {
  /** true/false si el PDF tiene texto; null si es un escaneo (no se pudo comprobar). */
  cedula_en_pdf: boolean | null;
  /** De dónde salió la clase: del certificado o del cargo de la remisión. */
  origen_clase: 'PDF' | 'CARGO' | null;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace('%', '').replace(',', '.').trim());
  return Number.isFinite(n) ? n : null;
};

/** Clase 1-5 o null. */
const clase = (v: unknown): number | null => {
  const n = num(v);
  return n != null && Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
};

const tipo = (v: unknown): TipoCotizante | null => {
  const s = String(v ?? '').trim().toUpperCase();
  return s === 'DEPENDIENTE' || s === 'INDEPENDIENTE' ? s : null;
};

/**
 * Datos propuestos para un ítem: lo que ya traiga el ítem (un lote reabierto) manda;
 * si no, lo que se lee del PDF con `leerCertificadoArl` (la fila de ESA cédula en un
 * consolidado); la ARL cae a la del lote. Clase y % van juntos: si el certificado no
 * trae ninguno se usan los del cargo de la remisión que devuelve ms-hr; con solo uno
 * se completa el otro por la tarifa.
 */
export function proponerDatosArl(
  texto: string | null | undefined,
  it: ItemParaProponer,
  arlLote?: string | null,
): Propuesta {
  const hayTexto = !!String(texto ?? '').trim();
  const pdf = hayTexto ? leerCertificadoArl(String(texto), it.cedula) : null;
  // En un consolidado la ventana de `leerCertificadoArl` alcanza la fila siguiente (otra
  // persona): fecha y tipo se leen de la fila de ESTA cédula, cortada en la próxima cédula.
  const fila = hayTexto ? filaDeCedula(String(texto), it.cedula) : null;
  if (pdf && fila) {
    const deFila = leerCertificadoArl(fila, it.cedula);
    pdf.fechaInicio = deFila.fechaInicio;
    pdf.tipoCotizante = deFila.tipoCotizante;
  }

  let c = clase(it.clase_riesgo);
  let p = num(it.porcentaje_cotizacion);
  // Lo que ya traía el ítem no se marca como propuesta de ningún lado.
  let origen: Propuesta['origen_clase'] = null;
  if (c == null && p == null && pdf && (pdf.claseRiesgo != null || pdf.porcentajeCotizacion != null)) {
    c = clase(pdf.claseRiesgo);
    p = pdf.porcentajeCotizacion;
    origen = 'PDF';
  }
  if (c == null && p == null) {
    c = clase(it.clase_riesgo_cargo);
    p = num(it.porcentaje_cargo);
    origen = c != null || p != null ? 'CARGO' : null;
  }
  if (c != null && p == null) p = PORCENTAJE_POR_CLASE[c] ?? null;
  if (p != null && c == null) c = claseDePorcentaje(p);

  return {
    arl_nombre: String(it.arl_nombre ?? '').trim() || pdf?.arl || String(arlLote ?? '').trim() || null,
    fecha_inicio_afiliacion: isoDia(it.fecha_inicio_afiliacion) ?? pdf?.fechaInicio ?? null,
    tipo_cotizante: tipo(it.tipo_cotizante) ?? pdf?.tipoCotizante ?? null,
    clase_riesgo: c,
    porcentaje_cotizacion: p,
    cedula_en_pdf: pdf ? pdf.cedulaEncontrada : null,
    origen_clase: origen,
  };
}

// ───────── Validación de una fila ─────────

/** Lo mínimo de una fila de revisión que miran estas reglas. */
export interface FilaArlRevisable extends DatosArlFila {
  estado_cruce: string | null;
  estado_carga: string | null;
  excluida?: boolean;
}

/** El porcentaje no es el de la tarifa de esa clase (lo mismo que rechaza ms-hr). */
export function claseYPorcentajeIncoherentes(c: number | null, p: number | null): boolean {
  if (c == null || p == null) return false;
  const tarifa = PORCENTAJE_POR_CLASE[c];
  return tarifa != null && Math.abs(tarifa - p) >= 0.0005;
}

/** ¿Se puede subir esta fila tal como está? null = sí; si no, el motivo. */
export function motivoNoSubibleArl(f: FilaArlRevisable): string | null {
  if (f.excluida) return 'Quitada del lote';
  if (f.estado_carga === 'SUBIDO') return 'Ya se subió';
  if (f.estado_carga === 'SUBIENDO') return 'Se está subiendo en otra petición';
  if (!CRUCES_SUBIBLES_ARL.includes(String(f.estado_cruce))) return 'No se cruzó con un proceso';
  if (!String(f.arl_nombre ?? '').trim()) return 'Falta la ARL';
  if (!isoDia(f.fecha_inicio_afiliacion)) return 'Falta la fecha de inicio de afiliación';
  if (!tipo(f.tipo_cotizante)) return 'Falta el tipo de cotizante';
  if (f.clase_riesgo != null && clase(f.clase_riesgo) == null) return 'La clase de riesgo va de 1 a 5';
  if (f.porcentaje_cotizacion != null && !(f.porcentaje_cotizacion > 0 && f.porcentaje_cotizacion < 100)) {
    return 'Porcentaje de cotización inválido';
  }
  // Igual que ms-hr (ArlMasivoReglas.validar): hace falta la clase o el %, y un % suelto
  // tiene que ser el de la tarifa de alguna clase.
  if (f.clase_riesgo == null && f.porcentaje_cotizacion == null) {
    return 'Falta la clase de riesgo o el % de cotización';
  }
  if (f.clase_riesgo == null && claseDePorcentaje(f.porcentaje_cotizacion) == null) {
    return 'El % no es de la tarifa de ninguna clase: escribe la clase';
  }
  if (claseYPorcentajeIncoherentes(f.clase_riesgo, f.porcentaje_cotizacion)) {
    return 'El porcentaje no corresponde a la clase de riesgo';
  }
  return null;
}

/**
 * Aviso (no bloquea) cuando la fecha de inicio no es la de ingreso del proceso: al
 * contratar ms-hr exige que coincidan (409 ARL_REQUERIDA). null si coinciden o falta alguna.
 */
export function avisoFechaIngreso(inicio: string | null | undefined, ingreso: string | null | undefined): string | null {
  if (fechasCoinciden(inicio, ingreso) !== false) return null;
  return `Inicio ${fechaCorta(inicio)} ≠ ingreso ${fechaCorta(ingreso)}: al contratar deben coincidir.`;
}

/** El cuerpo de `items` de la subida para una fila. */
export function itemParaSubir(f: DatosArlFila & { id: number }, identidadJustificacion?: string | null): {
  id: number; arl_nombre: string | null; fecha_inicio_afiliacion: string | null;
  tipo_cotizante: TipoCotizante | null; clase_riesgo: number | null; porcentaje_cotizacion: number | null;
  identidad_justificacion?: string;
} {
  const just = String(identidadJustificacion ?? '').trim();
  return {
    id: f.id,
    arl_nombre: String(f.arl_nombre ?? '').trim() || null,
    fecha_inicio_afiliacion: isoDia(f.fecha_inicio_afiliacion),
    tipo_cotizante: tipo(f.tipo_cotizante),
    clase_riesgo: clase(f.clase_riesgo),
    porcentaje_cotizacion: num(f.porcentaje_cotizacion),
    ...(just ? { identidad_justificacion: just } : {}),
  };
}

/**
 * ms-hr coteja cada PDF (cédula o nombre en el texto, como el paso individual) y rechaza la
 * fila que no casa si no lleva justificación. Reconoce ese error para pedirla al reintentar.
 */
export function esErrorDeIdentidad(error: string | null | undefined): boolean {
  return /no muestra la c[eé]dula ni el nombre/i.test(String(error ?? ''));
}

/** Normaliza lo que escribe el operador en el campo de porcentaje ("2,436" → 2.436). */
export function leerPorcentaje(v: unknown): number | null {
  return num(v);
}

/** Normaliza la clase del selector ("" → null). */
export function leerClase(v: unknown): number | null {
  return clase(v);
}
