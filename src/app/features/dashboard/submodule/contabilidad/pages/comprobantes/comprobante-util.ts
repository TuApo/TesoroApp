import Swal from 'sweetalert2';

import { EstadoComprobante } from '../../core/fincore.models';
import { fechaCorta } from '../../core/formato';

/**
 * Utilidades compartidas por las pantallas de comprobantes (listado, editor y detalle):
 * etiquetas de estado, orígenes conocidos, el diálogo de reversión y el mensaje de error.
 */

export interface TipoComprobante {
  codigo: string;
  nombre: string;
  prefijo: string;
  clase: string;
  subledger: string;
  activo: boolean;
}

export const ESTADOS_COMPROBANTE: { valor: EstadoComprobante; texto: string }[] = [
  { valor: 'BORRADOR', texto: 'Borrador' },
  { valor: 'CONTABILIZADO', texto: 'Contabilizado' },
  { valor: 'REVERSADO', texto: 'Reversado' },
  { valor: 'ANULADO', texto: 'Descartado' },
];

/** Orígenes posibles de un comprobante (columna `origen` de fc_journal_entry). */
export const ORIGENES: { valor: string; texto: string }[] = [
  { valor: 'MANUAL', texto: 'Manual' },
  { valor: 'REGLA', texto: 'Regla contable' },
  { valor: 'FACTURA', texto: 'Factura' },
  { valor: 'NOMINA', texto: 'Nómina' },
  { valor: 'TESORERIA', texto: 'Tesorería' },
  { valor: 'MIGRACION', texto: 'Migración' },
  { valor: 'CIERRE', texto: 'Cierre' },
  { valor: 'IA', texto: 'IA' },
  { valor: 'RECURRENTE', texto: 'Recurrente' },
];

export function textoEstado(e: string | null | undefined): string {
  return ESTADOS_COMPROBANTE.find(x => x.valor === e)?.texto ?? (e ?? '—');
}

export function textoOrigen(o: string | null | undefined): string {
  return ORIGENES.find(x => x.valor === o)?.texto ?? (o ?? '—');
}

/** Clase de chip (fin-comun.css) según el estado. */
export function chipEstado(e: string | null | undefined): string {
  switch (e) {
    case 'CONTABILIZADO': return 'fin-chip fin-chip--ok';
    case 'BORRADOR': return 'fin-chip fin-chip--warn';
    case 'REVERSADO': return 'fin-chip fin-chip--violeta';
    case 'ANULADO': return 'fin-chip';
    default: return 'fin-chip';
  }
}

/** Tono de la tabla estándar según el estado. */
export function tonoEstado(e: string | null | undefined): 'ok' | 'warn' | 'violet' | 'neutro' {
  switch (e) {
    case 'CONTABILIZADO': return 'ok';
    case 'BORRADOR': return 'warn';
    case 'REVERSADO': return 'violet';
    default: return 'neutro';
  }
}

/** Mensaje legible de un error HTTP del servidor (422 de reglas de negocio, 403, sin red…). */
export function mensajeError(e: unknown, porDefecto = 'No se pudo completar la operación'): string {
  const err = e as { status?: number; error?: { message?: string; mensaje?: string; detail?: string } | string } | null;
  if (!err) return porDefecto;
  if (err.status === 0) return 'No hay conexión con el servicio de contabilidad';
  const cuerpo = err.error;
  if (typeof cuerpo === 'string' && cuerpo.trim() && !cuerpo.trim().startsWith('<')) return cuerpo;
  if (cuerpo && typeof cuerpo === 'object') {
    const m = cuerpo.message ?? cuerpo.mensaje ?? cuerpo.detail;
    if (m) return m;
  }
  if (err.status === 403) return 'No tiene permiso para esta operación';
  return porDefecto;
}

/** Escapa texto para meterlo en el `html` de un Swal. */
export function escapar(t: string): string {
  return t.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

/**
 * Pide el motivo (obligatorio, queda en la bitácora) y la fecha de la reversión. La fecha por
 * defecto es la del original; si ese período ya cerró, el usuario elige una de un período abierto.
 */
export async function pedirReversa(c: { numero: string | null; fecha: string }): Promise<{ motivo: string; fecha: string | undefined } | null> {
  const r = await Swal.fire({
    titleText: `Reversar ${c.numero ?? 'comprobante'}`,
    html: `
      <p style="margin:0 0 12px;font-size:14px;line-height:1.45">
        Se registrará un comprobante espejo (débitos ↔ créditos) enlazado a este. El original no se modifica ni se borra.
      </p>
      <label for="fin-rv-motivo" style="display:block;text-align:left;font-weight:700;font-size:12px;margin:0 0 4px">Motivo (queda en la bitácora)</label>
      <textarea id="fin-rv-motivo" class="swal2-textarea" style="margin:0 0 12px;width:100%;box-sizing:border-box" placeholder="Ej.: valor mal digitado"></textarea>
      <label for="fin-rv-fecha" style="display:block;text-align:left;font-weight:700;font-size:12px;margin:0 0 4px">Fecha de la reversión</label>
      <input id="fin-rv-fecha" type="date" class="swal2-input" style="margin:0;width:100%;box-sizing:border-box" value="${escapar(c.fecha.substring(0, 10))}">
      <p style="margin:6px 0 0;font-size:12px;text-align:left;opacity:.75">Original del ${escapar(fechaCorta(c.fecha))}. Si ese período está cerrado, use una fecha de un período abierto.</p>`,
    icon: 'warning',
    focusConfirm: false,
    showCancelButton: true,
    confirmButtonText: 'Reversar',
    cancelButtonText: 'Cancelar',
    didOpen: () => (Swal.getPopup()?.querySelector('#fin-rv-motivo') as HTMLTextAreaElement | null)?.focus(),
    preConfirm: () => {
      const pop = Swal.getPopup();
      const motivo = (pop?.querySelector('#fin-rv-motivo') as HTMLTextAreaElement | null)?.value.trim() ?? '';
      const fecha = (pop?.querySelector('#fin-rv-fecha') as HTMLInputElement | null)?.value || undefined;
      if (!motivo) {
        Swal.showValidationMessage('Indique el motivo de la reversión');
        return false;
      }
      return { motivo, fecha };
    },
  });
  if (!r.isConfirmed || !r.value) return null;
  const v = r.value as { motivo: string; fecha: string | undefined };
  return { motivo: v.motivo, fecha: v.fecha && v.fecha !== c.fecha.substring(0, 10) ? v.fecha : undefined };
}
