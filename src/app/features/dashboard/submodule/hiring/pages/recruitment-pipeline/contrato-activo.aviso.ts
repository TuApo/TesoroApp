/**
 * Detalle del CONTRATO ACTIVO de la persona consultada (novedad de la oficina, 2026-11-10:
 * "cuando consulto a un candidato, que me diga EN DETALLE si tiene un contrato activo: en qué
 * finca y la fecha de ingreso").
 *
 * Antes solo se decía "X tiene un contrato activo" (banner) o "Contratado" (pill), y para
 * saber dónde y desde cuándo había que abrir el historial laboral.
 *
 * Lógica pura, sin Angular: la usan el aviso del buscador (al consultar), el banner de
 * contrato activo y el tooltip del pill "Contratado".
 *
 *  - Contrato activo = `tieneContratoActivoReal` (contrato.rules.ts) sobre el proceso del
 *    contrato (`procesoDelContrato`) o, si ese no lo tiene, sobre `proceso_anterior`: ms-hr
 *    lo manda aparte aunque no tenga entrevista, y entonces no está en `entrevistas`.
 *  - Finca = la del carné y, si no la hay, la de nómina (`centroDeCostosImpreso`).
 *  - Temporal: AL → APOYO LABORAL, TA → TU ALIANZA.
 */
import { centroDeCostosImpreso } from '../../shared/contrato-campos';
import { fechaCorta, isoDia } from './arl.rules';
import { procesoDelContrato, tieneContratoActivoReal } from './contrato.rules';

export interface DetalleContratoActivo {
  procesoId: string | null;
  /** '' si el contrato no la trae. */
  empresaUsuaria: string;
  /** '' si el contrato no la trae. */
  finca: string;
  /** dd/mm/aaaa; '' si el contrato no tiene fecha de ingreso. */
  fechaIngreso: string;
  codigoContrato: string;
  /** APOYO LABORAL / TU ALIANZA (o lo que diga el contrato si no se reconoce); '' si no consta. */
  temporal: string;
  /** true = documentos firmados; false = sin firmar; null = no se pudo saber. */
  firmado: boolean | null;
}

/**
 * Proceso con el contrato activo de la persona, o null si no tiene ninguno. Si ese contrato es
 * una copia del sistema viejo de otro del mismo día de ingreso, el ORIGINAL (ver contratoOriginal).
 */
export function procesoConContratoActivo(candidato: any): any | null {
  const delContrato = procesoDelContrato(candidato);
  if (tieneContratoActivoReal(delContrato)) return contratoOriginal(candidato, delContrato);
  const previo = candidato?.proceso_anterior;
  return tieneContratoActivoReal(previo) ? contratoOriginal(candidato, previo) : null;
}

const texto = (v: unknown) => String(v ?? '').trim();

/** Numeración única de la plataforma (desde 2026-11-06): consecutivo desde 1.000.000; el sistema viejo usa 6 dígitos. */
function codigoDeLaPlataforma(proceso: any): boolean {
  const s = texto(proceso?.contrato?.codigo_contrato);
  return /^\d+$/.test(s) && Number(s) >= 1_000_000;
}

/**
 * Contrato hecho en la plataforma (no copiado ni importado de un Excel / del sistema viejo). Por la
 * trazabilidad o por el código: un proceso que nació importado y se contrató después en la
 * plataforma conserva origen IMPORT_EXCEL pero lleva código de la numeración única.
 */
function hechoEnLaPlataforma(proceso: any): boolean {
  const t = proceso?.contrato?.trazabilidad;
  return (texto(t?.origen_dato).toUpperCase() === 'NUEVO' && !texto(t?.migration_batch_id))
    || codigoDeLaPlataforma(proceso);
}

/**
 * Contrato ORIGINAL de `proceso` (2026-11-11): el que se muestra en el aviso de contrato activo y
 * contra el que se mide la firma.
 *
 * La oficina contrata en la plataforma (y la persona firma ahí) y registra el mismo contrato en el
 * sistema viejo con otro código; la sincronización lo traía como un SEGUNDO proceso con contrato
 * activo, creado horas después de la firma. Ese duplicado es el más reciente, así que es el que se
 * consultaba: el aviso mostraba su código viejo y decía "Sin firmar" a quien ya había firmado
 * (`contratoFirmado` descartaba la firma por "anterior al proceso").
 *
 * Entre los contratos activos de la persona con el MISMO día de ingreso que `proceso` (él incluido),
 * el hecho en la plataforma; si ninguno lo es, el registrado primero (id más bajo): el de después es
 * el mismo contrato registrado otra vez en el sistema viejo (mismo criterio que la regla 4 del cruce
 * en ms-hr, que ya no crea estas copias; esto cubre las que ya existían). Con otro día de ingreso es
 * otro contrato y no se mezcla.
 */
export function contratoOriginal(candidato: any, proceso: any): any {
  if (!proceso || !tieneContratoActivoReal(proceso)) return proceso;
  const ingreso = texto(proceso?.contrato?.fecha_ingreso).slice(0, 10);
  if (!ingreso) return proceso;
  const entrevistas: any[] = Array.isArray(candidato?.entrevistas) ? candidato.entrevistas : [];
  const vistos = new Set<string>([String(proceso.id)]);
  const mismos = [proceso];
  for (const p of [...entrevistas.map((e) => e?.proceso), candidato?.proceso_anterior]) {
    if (!p || p.id == null || vistos.has(String(p.id))) continue;
    vistos.add(String(p.id));
    if (tieneContratoActivoReal(p) && texto(p.contrato?.fecha_ingreso).slice(0, 10) === ingreso) mismos.push(p);
  }
  const orden = (p: any) => [hechoEnLaPlataforma(p) ? 0 : 1, Number(p?.id) || Number.MAX_SAFE_INTEGER];
  const original = mismos.reduce((a, b) => {
    const [pa, ia] = orden(a), [pb, ib] = orden(b);
    return pb < pa || (pb === pa && ib < ia) ? b : a;
  });
  if (original === proceso) return proceso;
  // ms-hr manda recortado el proceso de las entrevistas viejas (sin created_at): el arranque del
  // contrato sale entonces de su fila de contrato, que es posterior al proceso (más estricto).
  return original.created_at ? original : { ...original, created_at: original.contrato?.created_at };
}

/** Proceso contra el que se mide la FIRMA del contrato de `proceso`: su original (ver contratoOriginal). */
export function procesoDeLaFirma(candidato: any, proceso: any): any {
  return contratoOriginal(candidato, proceso);
}

/**
 * 'AL' / 'TA' (o "Apoyo Laboral TS", "TU ALIANZA S.A.S"…) → nombre de la temporal. Lo que no se
 * reconoce sale tal cual, en mayúsculas. Misma lectura que `codigoTemporal` de hiring-questions.
 */
export function nombreTemporalContrato(raw: unknown): string {
  const s = texto(raw).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  if (!s) return '';
  if (s === 'AL' || /(^|[^A-Z])APOYO([^A-Z]|$)/.test(s)) return 'APOYO LABORAL';
  if (s === 'TA' || /(^|[^A-Z])ALIANZA([^A-Z]|$)/.test(s)) return 'TU ALIANZA';
  return s;
}

/** Detalle del contrato del proceso; null si el proceso no tiene un contrato activo real. */
export function detalleContratoActivo(proceso: any, firmado: boolean | null = null): DetalleContratoActivo | null {
  if (!tieneContratoActivoReal(proceso)) return null;
  const c = proceso?.contrato ?? {};
  return {
    procesoId: proceso?.id != null ? String(proceso.id) : null,
    empresaUsuaria: texto(c.empresa_usuaria) || texto(c.empresa_grupo_elite),
    finca: centroDeCostosImpreso(c),
    fechaIngreso: isoDia(c.fecha_ingreso) ? fechaCorta(c.fecha_ingreso) : '',
    codigoContrato: texto(c.codigo_contrato),
    temporal: nombreTemporalContrato(c.temporal),
    firmado,
  };
}

/** "Firmados" / "Sin firmar" / "No se pudo consultar". */
export function textoFirmaContrato(firmado: boolean | null): string {
  if (firmado === true) return 'Firmados';
  if (firmado === false) return 'Sin firmar';
  return 'No se pudo consultar';
}

/**
 * Una línea para el banner: "Finca X · Ingreso dd/mm/aaaa · Código N · TU ALIANZA · Empresa
 * usuaria Y". Finca e ingreso salen siempre (son lo que se pidió); lo demás solo si consta.
 */
export function lineaDetalleContrato(d: DetalleContratoActivo | null | undefined): string {
  if (!d) return '';
  return [
    `Finca: ${d.finca || 'sin registrar'}`,
    `Ingreso: ${d.fechaIngreso || 'sin fecha'}`,
    d.codigoContrato ? `Código: ${d.codigoContrato}` : '',
    d.temporal,
    d.empresaUsuaria ? `Empresa usuaria: ${d.empresaUsuaria}` : '',
  ].filter(Boolean).join(' · ');
}

/** Tooltip del pill "Contratado": una cosa por línea (usar con `tooltip-multilinea`). */
export function tooltipContratoActivo(d: DetalleContratoActivo | null | undefined): string {
  if (!d) return 'Contratado · click para dar de baja el contrato';
  return [
    'Contrato activo',
    `Empresa usuaria: ${d.empresaUsuaria || '—'}`,
    `Finca: ${d.finca || '—'}`,
    `Fecha de ingreso: ${d.fechaIngreso || '—'}`,
    `Código de contrato: ${d.codigoContrato || '—'}`,
    `Temporal: ${d.temporal || '—'}`,
    `Documentos: ${textoFirmaContrato(d.firmado)}`,
    '',
    'Click para dar de baja el contrato',
  ].join('\n');
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (ch) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string));

/** Cuerpo del aviso que sale al consultar a la persona (Swal, HTML escapado). */
export function htmlAvisoContratoActivo(
  d: DetalleContratoActivo, nombre: string | null | undefined, documento: string | null | undefined,
): string {
  const fila = (etiqueta: string, valor: string, fuerte = false) =>
    `<tr><th style="text-align:left;padding:5px 10px 5px 0;color:#555;font-weight:600;white-space:nowrap;vertical-align:top">${etiqueta}</th>`
    + `<td style="text-align:left;padding:5px 0;${fuerte ? 'font-weight:700;font-size:15px' : ''}">${valor}</td></tr>`;
  const vacio = '<span style="color:#999">sin registrar</span>';
  const firma = d.firmado === true
    ? '<span style="color:#15803d;font-weight:700">Firmados</span>'
    : d.firmado === false
      ? '<span style="color:#b45309;font-weight:700">Sin firmar</span>'
      : '<span style="color:#999">No se pudo consultar</span>';
  const quien = [esc(texto(nombre) || 'La persona'), texto(documento) ? `CC ${esc(texto(documento))}` : '']
    .filter(Boolean).join(' · ');
  const pie = d.firmado === false
    ? 'Los documentos aún no están firmados: todavía se pueden corregir datos y documentos sin dar de baja.'
    : 'No puede empezar un proceso nuevo hasta dar de baja el contrato vigente.';
  return `<div style="text-align:left">`
    + `<p style="margin:0 0 10px"><b>${quien}</b> tiene un contrato <b>ACTIVO</b>:</p>`
    + `<table style="width:100%;border-collapse:collapse;font-size:14px">`
    + fila('Empresa usuaria', d.empresaUsuaria ? esc(d.empresaUsuaria) : vacio)
    + fila('Finca', d.finca ? esc(d.finca) : vacio, true)
    + fila('Fecha de ingreso', d.fechaIngreso ? esc(d.fechaIngreso) : vacio, true)
    + fila('Código de contrato', d.codigoContrato ? esc(d.codigoContrato) : vacio)
    + fila('Temporal', d.temporal ? esc(d.temporal) : vacio)
    + fila('Documentos', firma)
    + `</table>`
    + `<p style="margin:12px 0 0;font-size:13px;color:#555">${pie}</p>`
    + `</div>`;
}
