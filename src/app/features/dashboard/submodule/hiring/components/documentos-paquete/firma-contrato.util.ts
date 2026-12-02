/**
 * Cómo va la firma del contrato en curso contando la de la OFICINA (23-nov-2026, CC 1118836926:
 * firmó 5 de sus 8 documentos en la oficina y la línea de firma seguía diciendo «Enviada a… aún no
 * la abre», la del correo pendiente). ms-templates manda `firmas_contrato` con cada documento que la
 * persona debe firmar y, si ya lo firmó para este contrato, por dónde y cuándo. Lógica pura.
 */
import type { EstadoFirma, FirmasContrato } from '../../service/documentos-parametrizados/documentos-parametrizados.service';

/** ¿Ya firmó todo lo de este contrato? Sin `firmas_contrato` (ms-templates anterior), lo dice el correo. */
export function firmaCompleta(ef: EstadoFirma | null | undefined): boolean {
  const fc = ef?.firmas_contrato;
  if (fc?.completa) return true;
  return !(fc && fc.firmados > 0) && ef?.ultima?.estado === 'FIRMADA';
}

/**
 * La línea de firma cuando ya hay algo firmado para este contrato; null = no hay nada firmado
 * (la línea sigue con la solicitud del correo, como antes).
 */
export function textoFirmasContrato(fc: FirmasContrato | null | undefined, ultima: EstadoFirma['ultima']): string | null {
  if (!fc || !(fc.firmados > 0)) return null;
  const enOficina = fc.documentos.filter((d) => d.firmado && d.canal === 'PRESENCIAL').length;
  const via = enOficina === fc.firmados ? ' en la oficina' : enOficina ? ` (${enOficina} en la oficina)` : '';
  if (fc.completa) {
    const n = fc.requeridos;
    return `Firmado${n === 1 ? ' el documento' : `s los ${n} documentos`}${via}`
      + (fc.ultima_firma_en ? ` · el último el ${fc.ultima_firma_en}` : '');
  }
  const faltan = fc.documentos.filter((d) => !d.firmado).map((d) => `«${d.nombre}»`).join(', ');
  const correo = ultima?.estado === 'PENDIENTE' ? ` · sigue pendiente el correo del ${ultima.solicitada_en}` : '';
  return `Firmados ${fc.firmados} de ${fc.requeridos}${via} · falta${fc.requeridos - fc.firmados === 1 ? '' : 'n'}: ${faltan}${correo}`;
}

/** Cómo va la firma de UN documento de la lista: rojo mientras falta, verde cuando ya está firmado. */
export interface FirmaDeDocumento { firmado: boolean; texto: string; }

/**
 * La firma de un documento de la lista de Documentos (pedido 23-nov-2026: «que los que se deben
 * firmar salgan en rojo y pasen a verde a medida que se firman»). null = este documento no lo firma
 * el trabajador. Firmado si ms-templates lo da por firmado para este contrato (correo u oficina) o si
 * lo que está en el expediente es su `-firmado.pdf` (un ms-templates anterior no manda `firmas_contrato`).
 */
export function firmaDeDocumento(
  ef: EstadoFirma | null | undefined,
  clave: string | null | undefined,
  item: { listo?: boolean; nombreArchivo?: string | null },
): FirmaDeDocumento | null {
  if (!clave || !ef?.documentos?.some((d) => d.clave === clave)) return null;
  const fd = ef.firmas_contrato?.documentos?.find((d) => d.clave === clave);
  if (fd?.firmado) {
    const via = fd.canal === 'PRESENCIAL' ? ' en la oficina' : fd.canal === 'CORREO' ? ' por correo' : '';
    return { firmado: true, texto: `Firmado${via}${fd.firmada_en ? ` el ${fd.firmada_en}` : ''}` };
  }
  if (item.listo && /-firmado\.pdf$/i.test(item.nombreArchivo || '')) return { firmado: true, texto: 'Firmado' };
  return { firmado: false, texto: 'Falta la firma del trabajador' };
}

/** Para el cuadro «Solicitar firma»: clave → «en la oficina el …» de los ya firmados para este contrato. */
export function firmadosPorClave(fc: FirmasContrato | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of fc?.documentos ?? []) {
    if (!d.firmado) continue;
    const via = d.canal === 'PRESENCIAL' ? 'en la oficina' : d.canal === 'CORREO' ? 'por correo' : '';
    out.set(d.clave, [via, d.firmada_en ? `el ${d.firmada_en}` : ''].filter(Boolean).join(' '));
  }
  return out;
}
