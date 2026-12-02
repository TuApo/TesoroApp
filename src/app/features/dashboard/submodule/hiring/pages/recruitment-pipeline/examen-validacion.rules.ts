/**
 * Validación de los DATOS del examen médico (novedad de la oficina, 2026-11-11):
 *
 *   «validar campos como temporal, fecha de realización del examen, nombres, número de
 *   documento … validar la vigencia del examen (si la fecha del examen es posterior a 14 días
 *   después de la fecha de ingreso mandar una alarma, y si es inferior a 14 días también)».
 *
 * La cédula y el nombre los decide ms-documents (`bloquea` en el veredicto: si no son de la
 * persona, el examen no se carga). Aquí va lo demás, en lógica pura:
 *  - Temporal: la que nombra el certificado contra la del proceso (la del contrato o, mientras
 *    no lo haya, la de la vacante remitida).
 *  - Fecha: la leída del certificado contra la escrita en «Fecha realización del examen».
 *  - Vigencia: la fecha del examen contra la de ingreso (la del contrato o la que propone la
 *    vacante, la misma referencia del paso ARL). Más de 14 días antes o después = alarma.
 *
 * Ninguna de estas bloquea: suben la alerta a ámbar (casilla + motivo) y quedan a la vista.
 */

export type TemporalExamen = 'APOYO_LABORAL' | 'TU_ALIANZA';

/** Días de margen entre el examen y el ingreso, hacia los dos lados. */
export const VENTANA_VIGENCIA_DIAS = 14;

export const NOMBRE_TEMPORAL: Record<TemporalExamen, string> = {
  APOYO_LABORAL: 'APOYO LABORAL',
  TU_ALIANZA: 'TU ALIANZA',
};

const sinTildes = (s: unknown) =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

/** 'AL' / 'TA' (contrato) o el nombre ('APOYO LABORAL SAS', 'TU ALIANZA SAS'); null si no se reconoce. */
export function temporalDe(raw: unknown): TemporalExamen | null {
  const t = sinTildes(raw);
  if (!t) return null;
  if (t === 'AL' || t.includes('APOYO')) return 'APOYO_LABORAL';
  if (t === 'TA' || t.includes('ALIANZA')) return 'TU_ALIANZA';
  return null;
}

/** 'AAAA-MM-DD' de un valor ISO / Date; null si no es fecha. */
export function isoDia(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v).trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return Number.isNaN(d.getTime()) || d.getUTCDate() !== +m[3] ? null : `${m[1]}-${m[2]}-${m[3]}`;
}

/** '10/11/2026' de '2026-11-10'. */
export function fechaCorta(iso: string | null | undefined): string {
  const d = isoDia(iso);
  return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—';
}

/** Días de `desde` a `hasta` (positivo si `hasta` es posterior). null si falta alguna. */
export function diasEntre(desde: unknown, hasta: unknown): number | null {
  const a = isoDia(desde);
  const b = isoDia(hasta);
  if (!a || !b) return null;
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export type NivelCampo = 'OK' | 'INFO' | 'ALERTA';

export interface ValidacionCampo {
  readonly campo: 'TEMPORAL' | 'FECHA' | 'VIGENCIA';
  readonly etiqueta: string;
  readonly nivel: NivelCampo;
  readonly texto: string;
}

export interface IngresoReferencia {
  readonly fecha: string | null;
  /** CONTRATO = la fecha de ingreso guardada; VACANTE = la que propone la vacante. */
  readonly origen: 'CONTRATO' | 'VACANTE' | null;
}

const DE_ORIGEN: Record<'CONTRATO' | 'VACANTE', string> = {
  CONTRATO: 'del contrato',
  VACANTE: 'propuesta por la vacante',
};

/**
 * Vigencia: el examen y el ingreso no pueden separarse más de 14 días, antes o después.
 * Sin fecha del examen o sin ingreso no hay alarma, solo el aviso de que falta comparar.
 */
export function validarVigencia(fechaExamen: unknown, ingreso: IngresoReferencia | null | undefined): ValidacionCampo {
  const etiqueta = 'Vigencia';
  const ex = isoDia(fechaExamen);
  const ing = isoDia(ingreso?.fecha);
  if (!ex) {
    return { campo: 'VIGENCIA', etiqueta, nivel: 'INFO', texto: 'Sin fecha del examen: no se pudo comparar con el ingreso.' };
  }
  if (!ing) {
    return { campo: 'VIGENCIA', etiqueta, nivel: 'INFO',
      texto: 'Todavía no hay fecha de ingreso: la alarma de vigencia sale al fijarla en Contratación.' };
  }
  const dias = diasEntre(ex, ing)!;
  const deDonde = ingreso?.origen ? ` (${DE_ORIGEN[ingreso.origen]})` : '';
  const base = `Examen del ${fechaCorta(ex)} · ingreso ${fechaCorta(ing)}${deDonde}`;
  if (dias > VENTANA_VIGENCIA_DIAS) {
    return { campo: 'VIGENCIA', etiqueta, nivel: 'ALERTA',
      texto: `ALARMA: el examen es de ${dias} días antes del ingreso (más de ${VENTANA_VIGENCIA_DIAS}). ${base}.` };
  }
  if (dias < -VENTANA_VIGENCIA_DIAS) {
    return { campo: 'VIGENCIA', etiqueta, nivel: 'ALERTA',
      texto: `ALARMA: el examen es de ${-dias} días después del ingreso (más de ${VENTANA_VIGENCIA_DIAS}). ${base}.` };
  }
  const rel = dias === 0 ? 'el mismo día del ingreso'
    : dias > 0 ? `${dias} día${dias === 1 ? '' : 's'} antes del ingreso`
      : `${-dias} día${dias === -1 ? '' : 's'} después del ingreso`;
  return { campo: 'VIGENCIA', etiqueta, nivel: 'OK', texto: `Dentro de los ${VENTANA_VIGENCIA_DIAS} días: ${rel}. ${base}.` };
}

export interface TemporalEsperada {
  readonly temporal: TemporalExamen;
  readonly origen: 'CONTRATO' | 'VACANTE';
}

/** La temporal que nombra el certificado contra la del proceso. */
export function validarTemporal(
  leidas: readonly TemporalExamen[] | null | undefined,
  esperada: TemporalEsperada | null | undefined,
): ValidacionCampo {
  const etiqueta = 'Temporal';
  const ls = [...new Set(leidas ?? [])];
  const dice = ls.map((t) => NOMBRE_TEMPORAL[t]).join(' y ');
  if (!esperada) {
    return { campo: 'TEMPORAL', etiqueta, nivel: 'INFO',
      texto: ls.length ? `El examen dice ${dice}; el proceso aún no tiene temporal para comparar.`
        : 'No aparece en el examen y el proceso aún no tiene temporal para comparar.' };
  }
  const nombre = NOMBRE_TEMPORAL[esperada.temporal];
  const de = esperada.origen === 'CONTRATO' ? 'la del contrato' : 'la de la vacante';
  if (!ls.length) {
    return { campo: 'TEMPORAL', etiqueta, nivel: 'INFO',
      texto: `No aparece en el examen (el proceso es de ${nombre}). Revísala en el certificado.` };
  }
  if (!ls.includes(esperada.temporal)) {
    return { campo: 'TEMPORAL', etiqueta, nivel: 'ALERTA',
      texto: `El examen dice ${dice}, pero el proceso es de ${nombre} (${de}).` };
  }
  return { campo: 'TEMPORAL', etiqueta, nivel: 'OK', texto: `${nombre}, ${de}.` };
}

export interface FechaLeidaExamen {
  readonly fecha: string;
  /** EXAMEN = del rótulo del certificado; IMPRESION = solo el pie «impreso el». */
  readonly origen: 'EXAMEN' | 'IMPRESION';
}

/**
 * La fecha del examen que se toma de los PDF: la más reciente con rótulo del examen (el
 * certificado suele ser el último); si ninguno la trae, la de impresión.
 */
export function fechaDeLosPdf(leidas: readonly (FechaLeidaExamen | null | undefined)[]): FechaLeidaExamen | null {
  const validas = leidas.filter((f): f is FechaLeidaExamen => !!f && !!isoDia(f.fecha));
  const deExamen = validas.filter((f) => f.origen === 'EXAMEN').map((f) => isoDia(f.fecha)!).sort();
  if (deExamen.length) return { fecha: deExamen[deExamen.length - 1], origen: 'EXAMEN' };
  const impresas = validas.map((f) => isoDia(f.fecha)!).sort();
  return impresas.length ? { fecha: impresas[impresas.length - 1], origen: 'IMPRESION' } : null;
}

/** La fecha leída de los PDF contra la escrita en «Fecha realización del examen». */
export function validarFecha(
  leidas: readonly (FechaLeidaExamen | null | undefined)[],
  fechaCampo: unknown,
  hoyIso: string,
): ValidacionCampo {
  const etiqueta = 'Fecha del examen';
  const f = fechaDeLosPdf(leidas);
  const campo = isoDia(fechaCampo);
  if (!f) {
    return { campo: 'FECHA', etiqueta, nivel: 'INFO',
      texto: campo ? `No se pudo leer del examen; la escrita es ${fechaCorta(campo)}. Revísala en el certificado.`
        : 'No se pudo leer del examen: escríbela en «Fecha realización del examen» mirando el certificado.' };
  }
  const distintas = [...new Set(leidas.filter((x) => x?.origen === 'EXAMEN').map((x) => isoDia(x!.fecha)).filter(Boolean))];
  const varias = distintas.length > 1 ? ` Los PDF traen fechas distintas: ${distintas.sort().map((d) => fechaCorta(d)).join(', ')}.` : '';
  const de = f.origen === 'EXAMEN' ? 'leída del certificado' : 'solo la fecha de impresión del certificado';
  if (diasEntre(hoyIso, f.fecha)! > 0) {
    return { campo: 'FECHA', etiqueta, nivel: 'ALERTA', texto: `${fechaCorta(f.fecha)} (${de}) es una fecha futura.${varias}` };
  }
  if (campo && campo !== f.fecha) {
    return { campo: 'FECHA', etiqueta, nivel: 'ALERTA',
      texto: `El examen dice ${fechaCorta(f.fecha)} (${de}), pero en «Fecha realización» está ${fechaCorta(campo)}.${varias}` };
  }
  return { campo: 'FECHA', etiqueta, nivel: f.origen === 'EXAMEN' && !varias ? 'OK' : 'INFO',
    texto: `${fechaCorta(f.fecha)} (${de}).${varias}${campo ? '' : ' Se pondrá en «Fecha realización del examen».'}` };
}

/** La fecha que se usa para la vigencia: la leída de los PDF o, si no hay, la escrita. */
export function fechaParaVigencia(leidas: readonly (FechaLeidaExamen | null | undefined)[], fechaCampo: unknown): string | null {
  return fechaDeLosPdf(leidas)?.fecha ?? isoDia(fechaCampo);
}
