/**
 * Memorando de remisión (C-A1, reunión del 24-nov): el oficio con el que la comercializadora remite la mercancía a la
 * encargada de una oficina (fecha, cantidades, valor) y, debajo, la constancia de recibido: acta, firma en pantalla o
 * aprobación con usuario, novedades, o la devolución. Se imprime o se guarda como PDF desde el navegador.
 *
 * Va en papel con la mercancía: mientras va en camino lleva un QR que, leído con el celular de la oficina, abre
 * «Recibir y vender» directo en ese envío (`/#/dashboard/comercializadora/recepcion?envio=<id>`).
 *
 * Se dibuja siempre en claro (es papel), con la etiqueta amarilla del total igual que en la vitrina.
 */
import QRCode from 'qrcode';

import { EnvioMercado, Remision } from '../servicios/mercados-api';
import { fechaHora, pesos } from '../utiles/formato';

/** La web pública (la misma base que usa el QR de las libranzas). */
const WEB = 'https://tesoro.tuapo.co/';

export function enlaceRecepcion(envioId: number): string {
  return `${WEB}#/dashboard/comercializadora/recepcion?envio=${encodeURIComponent(String(envioId))}`;
}

function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

export const ESTADO_ENVIO: Record<EnvioMercado['estado'], string> = {
  EN_CAMINO: 'En camino', RECIBIDO: 'Recibido', RECIBIDO_CON_NOVEDAD: 'Recibido con novedad', ANULADO: 'Anulado',
  DEVUELTO: 'Devuelto',
};

/** «25 de noviembre de 2026», en hora de Bogotá. */
export function fechaLarga(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Bogota' }).format(d);
}

function nit(n: string | null | undefined): string {
  const s = String(n ?? '').replace(/\D/g, '');
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** La constancia de recibido (o de devolución) con su firma; en camino, el espacio para firmar a mano. */
function constancia(e: EnvioMercado, r: Remision | null): string {
  const firma = (momento: 'RECEPCION' | 'DEVOLUCION'): string => {
    const f = r?.firmas.find(x => x.momento === momento);
    if (!f) return '<div class="firma-linea"></div><div class="firma-pie">Firma y nombre</div>';
    const quien = esc(f.nombre_firmante || f.firmado_por || '');
    if (f.clase === 'TRAZO' && f.imagen) {
      return `<img class="firma-img" src="${esc(f.imagen)}" alt="Firma"><div class="firma-linea"></div>`
        + `<div class="firma-pie">${quien} · firmó en pantalla el ${esc(fechaHora(f.firmado_en))}</div>`;
    }
    return `<div class="aprob">✔ Aprobado en el sistema con el usuario <b>${esc(f.firmado_por ?? '')}</b>`
      + `${f.nombre_firmante ? ` (${esc(f.nombre_firmante)})` : ''} el ${esc(fechaHora(f.firmado_en))}</div>`;
  };
  if (e.estado === 'DEVUELTO') {
    const d = r?.devolucion;
    return `<section class="const devuelto"><h2>Constancia de devolución</h2>
      <p>La oficina <b>${esc(e.oficina)}</b> devolvió esta remisión${d?.en ? ` el ${esc(fechaHora(d.en))}` : ''}${d?.por ? ` (${esc(d.por)})` : ''}.
      No entró mercancía a su inventario.</p>
      ${d?.motivo ? `<p><b>Motivo:</b> ${esc(d.motivo)}</p>` : ''}${firma('DEVOLUCION')}</section>`;
  }
  if (e.estado === 'ANULADO') {
    return `<section class="const anulado"><h2>Remisión anulada</h2><p>Anulada por ${esc(e.anulado_por ?? '')}`
      + `${e.anulado_en ? ` el ${esc(fechaHora(e.anulado_en))}` : ''}: ${esc(e.motivo_anulacion ?? '')}</p></section>`;
  }
  if (e.acta_numero) {
    const novedad = e.estado === 'RECIBIDO_CON_NOVEDAD';
    return `<section class="const ${novedad ? 'novedad' : 'ok'}"><h2>Constancia de recibido · acta ${esc(e.acta_numero)}</h2>
      <p>Recibió <b>${esc(e.recibido_por ?? '')}</b>${e.recibido_en ? ` el ${esc(fechaHora(e.recibido_en))}` : ''}:
      ${novedad ? 'con novedad (ver «Llegó», «Dañado» y «Faltó» en la tabla).' : 'llegó todo bien.'}</p>
      ${e.observacion_recepcion ? `<p><b>Observaciones:</b> ${esc(e.observacion_recepcion)}</p>` : ''}${firma('RECEPCION')}</section>`;
  }
  return `<section class="const pendiente"><h2>Constancia de recibido</h2>
    <p>Recibí la mercancía relacionada: ☐ completa y en buen estado &nbsp; ☐ con faltantes &nbsp; ☐ con averías &nbsp; ☐ la devuelvo</p>
    <p class="lineas">Observaciones: ________________________________________________________________</p>
    <div class="firmas"><div>Fecha y hora</div><div>Firma y nombre de la encargada</div></div>
    <p class="nota-qr">También se registra en el sistema: escanea el código QR o entra a Comercializadora › Recibir y vender.</p></section>`;
}

/** El HTML del memorando (separado para poder probarlo sin abrir ventanas). */
export function htmlComprobante(e: EnvioMercado, qr: string | null, r: Remision | null = null): string {
  const acta = !!e.acta_numero;
  const filas = e.items.map(i => `<tr><td>${esc(i.nombre)}</td><td class="n">${i.cantidad}</td><td class="n">${esc(pesos(i.precio))}</td>`
    + `<td class="n">${esc(pesos(i.subtotal))}</td>${acta ? `<td class="n">${i.recibidas ?? ''}</td><td class="n">${i.averias ?? ''}</td><td class="n">${i.faltantes ?? ''}</td>` : ''}</tr>`
    + (i.observacion ? `<tr class="obs"><td colspan="${acta ? 7 : 4}">↳ ${esc(i.observacion)}</td></tr>` : '')).join('');
  const total = String(Math.round(Number(e.total_valor) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const empresa = r?.empresa?.razon_social || 'Comercializadora';
  const encargada = r?.oficina?.encargado_nombre;
  const claseEstado = e.estado === 'EN_CAMINO' ? 'camino' : e.estado === 'RECIBIDO_CON_NOVEDAD' ? 'novedad'
    : e.estado === 'ANULADO' || e.estado === 'DEVUELTO' ? 'anulado' : '';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Remisión ${esc(e.numero)}</title>
<style>
  @page { size: letter; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font: 13px/1.5 "Manrope", Arial, sans-serif; color: #0F1B2D; margin: 0; padding: 24px; background: #fff; }
  .cab { display: flex; justify-content: space-between; gap: 24px; align-items: flex-start; border-bottom: 3px solid #0b6b58; padding-bottom: 12px; }
  .membrete b { display: block; font-size: 16px; letter-spacing: .02em; }
  .membrete span { font-size: 11.5px; color: #44526A; }
  .ceja { font-size: 11px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; color: #0b6b58; margin-top: 14px; }
  h1 { font-size: 21px; margin: 2px 0 0; letter-spacing: -.01em; }
  .num { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 14px; font-weight: 700; }
  .estado { display: inline-block; margin-left: 8px; padding: 2px 10px; border-radius: 999px; font-size: 11px; font-weight: 800;
    letter-spacing: .05em; text-transform: uppercase; background: #e6f2ef; color: #0b6b58; vertical-align: middle; }
  .estado.camino { background: #DBEAFE; color: #1D4ED8; } .estado.novedad { background: #FEF3C7; color: #92400E; } .estado.anulado { background: #F1F4F9; color: #6B778C; }
  .qr { text-align: center; font-size: 10.5px; color: #44526A; width: 132px; }
  .qr img { width: 118px; height: 118px; display: block; margin: 0 auto 4px; }
  .oficio { margin: 16px 0 6px; display: grid; grid-template-columns: 92px 1fr; gap: 3px 10px; }
  .oficio span { font-size: 11px; color: #6B778C; text-transform: uppercase; letter-spacing: .06em; font-weight: 700; padding-top: 2px; }
  .cuerpo p { margin: 12px 0 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th { text-align: left; font-size: 10.5px; letter-spacing: .06em; text-transform: uppercase; color: #6B778C; border-bottom: 1.5px solid #0F1B2D; padding: 6px; }
  td { border-bottom: 1px solid #E3E8F0; padding: 7px 6px; } .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  tr.obs td { font-size: 11.5px; color: #44526A; padding-top: 0; }
  tfoot td { border: 0; font-weight: 800; padding-top: 10px; }
  .etq { display: inline-block; position: relative; padding: 5px 12px 5px 22px; border-radius: 4px 8px 8px 4px; background: #FFD43B;
    border: 1px solid #E0B400; font-weight: 800; font-size: 20px; letter-spacing: -.02em; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .etq::before { content: ''; position: absolute; left: 7px; top: 50%; width: 7px; height: 7px; margin-top: -3.5px; border-radius: 50%; background: rgba(0,0,0,.28); }
  .etq small { font-size: 11px; vertical-align: top; margin-right: 1px; }
  .nota { margin: 10px 0 0; padding: 8px 10px; background: #F7F9FC; border-left: 3px solid #CFD7E3; }
  .remite { margin-top: 34px; width: 46%; }
  .remite .firma-linea { border-top: 1px solid #0F1B2D; margin-top: 30px; }
  .remite div { font-size: 11.5px; color: #44526A; padding-top: 4px; }
  .const { margin-top: 26px; border: 1.5px solid #0b6b58; border-radius: 10px; padding: 12px 14px; page-break-inside: avoid; }
  .const.novedad { border-color: #B45309; } .const.devuelto, .const.anulado { border-color: #6B778C; } .const.pendiente { border-style: dashed; }
  .const h2 { margin: 0 0 4px; font-size: 13px; letter-spacing: .06em; text-transform: uppercase; color: #0b6b58; }
  .const.novedad h2 { color: #92400E; } .const.devuelto h2, .const.anulado h2 { color: #44526A; }
  .const p { margin: 6px 0 0; }
  .firma-img { display: block; max-height: 80px; max-width: 260px; margin-top: 10px; }
  .firma-linea { border-top: 1px solid #0F1B2D; width: 300px; margin-top: 4px; }
  .firma-pie { font-size: 11px; color: #44526A; padding-top: 3px; }
  .aprob { margin-top: 10px; padding: 7px 10px; background: #e6f2ef; border-radius: 6px; color: #0b6b58; font-size: 12.5px;
    -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .firmas { display: grid; grid-template-columns: 1fr 1.6fr; gap: 40px; margin-top: 46px; }
  .firmas div { border-top: 1px solid #0F1B2D; padding-top: 6px; font-size: 11.5px; color: #44526A; }
  .lineas { color: #6B778C; } .nota-qr { font-size: 11px; color: #6B778C; }
  .pie { margin-top: 22px; font-size: 10.5px; color: #79839B; }
  @media print { body { padding: 0; } .estado, .etq { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style></head><body>
  <div class="cab">
    <div>
      <div class="membrete"><b>${esc(empresa)}</b>${r?.empresa?.nit ? `<span>NIT ${esc(nit(r.empresa.nit))}</span>` : ''}</div>
      <div class="ceja">Memorando de remisión</div>
      <h1><span class="num">${esc(e.numero)}</span><span class="estado ${claseEstado}">${esc(ESTADO_ENVIO[e.estado] ?? e.estado)}</span></h1>
    </div>
    ${qr && e.estado === 'EN_CAMINO' ? `<div class="qr"><img src="${qr}" alt="">Al llegar, la oficina escanea este código y registra el recibido</div>` : ''}
  </div>
  <div class="oficio">
    <span>Fecha</span><div>${esc(fechaLarga(e.enviado_en))} · ${esc(fechaHora(e.enviado_en))}</div>
    <span>Para</span><div>${encargada ? `<b>${esc(encargada)}</b>, encargada de la oficina` : 'Encargada de la oficina'} <b>${esc(e.oficina)}</b></div>
    <span>De</span><div>${esc(empresa)}${e.enviado_por ? ` — ${esc(e.enviado_por)}` : ''}</div>
    <span>Asunto</span><div>Remisión de mercancía: ${e.total_unidades} ${e.total_unidades === 1 ? 'unidad' : 'unidades'} por ${esc(pesos(e.total_valor))}</div>
  </div>
  <div class="cuerpo">
    <p>Cordial saludo:</p>
    <p>Por medio de la presente remitimos a la oficina <b>${esc(e.oficina)}</b> la mercancía que se relaciona a continuación,
      para su recibo, custodia y venta. Le solicitamos verificar cantidades y estado al recibirla y dejar constancia en el
      sistema, indicando cualquier faltante, avería o devolución.</p>
  </div>
  <table>
    <thead><tr><th>Mercancía</th><th class="n">Cantidad</th><th class="n">Precio</th><th class="n">Subtotal</th>${acta ? '<th class="n">Llegó</th><th class="n">Dañado</th><th class="n">Faltó</th>' : ''}</tr></thead>
    <tbody>${filas}</tbody>
    <tfoot><tr><td>Total</td><td class="n">${e.total_unidades}</td><td></td><td class="n"><span class="etq"><small>$</small>${total}</span></td>${acta ? '<td></td><td></td><td></td>' : ''}</tr></tfoot>
  </table>
  ${e.observacion ? `<p class="nota"><b>Nota de la remisión:</b> ${esc(e.observacion)}</p>` : ''}
  <div class="remite"><div class="firma-linea"></div><div>Atentamente, ${esc(e.enviado_por ?? '')} · ${esc(empresa)}</div></div>
  ${constancia(e, r)}
  <div class="pie">Impreso ${esc(fechaHora(new Date().toISOString()))} · TuApo · Comercializadora</div>
  <script>window.onload = () => setTimeout(() => window.print(), 200);</script>
</body></html>`;
}

/**
 * Abre el memorando en una ventana y lanza la impresión (desde ahí también se guarda como PDF). `remision` trae la
 * empresa, la encargada y las firmas; si no llega, el memorando sale igual con lo del envío.
 */
export async function imprimirEnvio(e: EnvioMercado, remision?: () => Promise<Remision | null>): Promise<void> {
  // La ventana se abre antes de esperar nada: si se abre después de un await, el navegador la bloquea.
  const w = window.open('', '_blank', 'width=860,height=960');
  if (!w) return;
  w.document.open();
  w.document.write('<!doctype html><meta charset="utf-8"><title>Preparando…</title><p style="font:14px Arial;padding:24px">Preparando el memorando…</p>');
  let qr: string | null = null;
  let r: Remision | null = null;
  try {
    qr = e.estado === 'EN_CAMINO' ? await QRCode.toDataURL(enlaceRecepcion(e.id), { margin: 0, width: 300, errorCorrectionLevel: 'M' }) : null;
  } catch { qr = null; }
  try { r = remision ? await remision() : null; } catch { r = null; }
  w.document.open();
  w.document.write(htmlComprobante(r?.envio ?? e, qr, r));
  w.document.close();
}
