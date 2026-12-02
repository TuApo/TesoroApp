/**
 * ARL registrada del proceso contra la fecha de ingreso del contrato, al FINALIZAR la
 * contratación (novedad de la oficina, 2026-11-10: "que avise al finalizar la contratación si
 * la fecha de la ARL no coincide con la del contrato").
 *
 * ms-hr exige las dos fechas iguales al pasar a `contratado` (409 `ARL_REQUERIDA`), pero entre
 * contratar y finalizar se puede mover la fecha de ingreso en Pago y Transporte, y un ADMIN puede
 * haber saltado el paso. El cruce con el Excel del portal de la ARL (arl-excel.helper) mira otra
 * cosa: lo que dice el portal, no lo que quedó guardado en el proceso.
 *
 * Lógica pura, sin Angular. Lee `proceso.arl.fecha_inicio_afiliacion` (ms-hr V74) y
 * `proceso.contrato.fecha_ingreso`, del MISMO proceso.
 */
import { fechaCorta, fechasCoinciden, inicioArlCertificado } from './arl.rules';

export type DiferenciaArlContrato =
  /**
   * El proceso no tiene certificado de la ARL. Ya no se produce: desde el 2026-11-11 el
   * certificado no es obligatorio. Se conserva el tipo para los textos del aviso.
   */
  | { tipo: 'SIN_ARL'; ingreso: string }
  /** Las dos fechas existen y son distintas. */
  | { tipo: 'DISTINTA'; inicioArl: string; ingreso: string };

/**
 * null = no hay nada que avisar (coinciden, o el proceso no tiene certificado de la ARL).
 * Fechas en dd/mm/aaaa para mostrar.
 *
 * - Sin certificado no se avisa: desde el 2026-11-11 se contrata sin él.
 * - Un certificado cargado se compara siempre, aunque el paso no aplique o lo haya saltado un ADMIN.
 * - Sin fecha de ingreso no se compara: Finalizar ya se niega antes.
 */
export function diferenciaArlContrato(proceso: any): DiferenciaArlContrato | null {
  const ingreso = proceso?.contrato?.fecha_ingreso;
  const inicioArl = inicioArlCertificado(proceso);
  return fechasCoinciden(inicioArl, ingreso) === false
    ? { tipo: 'DISTINTA', inicioArl: fechaCorta(inicioArl), ingreso: fechaCorta(ingreso) }
    : null;
}

/** Frase para el aviso y para el registro de "Validación ARL". */
export function mensajeDiferenciaArl(d: DiferenciaArlContrato): string {
  return d.tipo === 'DISTINTA'
    ? `La ARL inicia el ${d.inicioArl} y el contrato ingresa el ${d.ingreso}.`
    : `El proceso no tiene la ARL registrada (fecha de inicio de afiliación) y el contrato ingresa el ${d.ingreso}.`;
}

/** Cuerpo del aviso rojo de Finalizar contratación (HTML; solo fechas, nada que escapar). */
export function htmlDiferenciaArl(d: DiferenciaArlContrato): string {
  const fechas = d.tipo === 'DISTINTA'
    ? `<div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin:6px 0 12px">`
      + `<div style="padding:10px 16px;border-radius:10px;background:#fee2e2;border:1px solid #fca5a5">`
      + `<div style="font-size:12px;color:#7f1d1d">La ARL inicia el</div>`
      + `<div style="font-size:22px;font-weight:800;color:#b91c1c">${d.inicioArl}</div></div>`
      + `<div style="padding:10px 16px;border-radius:10px;background:#f1f5f9;border:1px solid #cbd5e1">`
      + `<div style="font-size:12px;color:#334155">El contrato ingresa el</div>`
      + `<div style="font-size:22px;font-weight:800;color:#0f172a">${d.ingreso}</div></div>`
      + `</div>`
    : `<div style="margin:6px 0 12px;padding:10px 16px;border-radius:10px;background:#fee2e2;border:1px solid #fca5a5">`
      + `<div style="font-size:16px;font-weight:800;color:#b91c1c">Sin ARL registrada en el proceso</div>`
      + `<div style="font-size:13px;color:#7f1d1d">El contrato ingresa el <b>${d.ingreso}</b></div></div>`;
  return `<p style="margin:0 0 6px;font-size:15px"><b>${mensajeDiferenciaArl(d)}</b></p>`
    + fechas
    + `<p style="margin:0;font-size:13px;text-align:left">Deben ser la misma fecha. Corrige la fecha de inicio en `
    + `<b>Selección → ARL</b> o la fecha de ingreso en <b>Contratación → Pago y Transporte</b>.</p>`;
}
