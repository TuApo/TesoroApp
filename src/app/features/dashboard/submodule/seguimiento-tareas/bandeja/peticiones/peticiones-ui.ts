import { EstadoPeticion, FuenteFecha, PeticionResumen, PropositoCuenta, RolMensajePeticion, Semaforo } from '../bandeja.models';
import { fecha } from '../bandeja-ui';

/** Textos y tonos de Peticiones (derechos de petición / PQR), en un solo lugar. Tonos = los de `.chip[data-tono]`. */

export const SEMAFOROS: Record<Semaforo, { texto: string; tono: string; icono: string }> = {
  VENCIDA: { texto: 'Vencida', tono: 'peligro', icono: 'running_with_errors' },
  VENCE_HOY: { texto: 'Vence hoy', tono: 'peligro', icono: 'alarm' },
  POR_VENCER: { texto: 'Por vencer', tono: 'aviso', icono: 'hourglass_bottom' },
  A_TIEMPO: { texto: 'A tiempo', tono: 'ok', icono: 'schedule' },
  CERRADO: { texto: 'Cerrada', tono: 'neutro', icono: 'task_alt' },
  SIN_TERMINO: { texto: 'Sin término', tono: 'neutro', icono: 'info' },
};

/** Orden de las tarjetas-resumen de la lista (CERRADO = «Respondidas»). */
export const TARJETAS_SEMAFORO: { clave: Semaforo; texto: string }[] = [
  { clave: 'VENCIDA', texto: 'Vencidas' },
  { clave: 'VENCE_HOY', texto: 'Vencen hoy' },
  { clave: 'POR_VENCER', texto: 'Por vencer' },
  { clave: 'A_TIEMPO', texto: 'A tiempo' },
  { clave: 'CERRADO', texto: 'Respondidas' },
];

export const ESTADOS_PETICION: Record<EstadoPeticion, { texto: string; tono: string; icono: string }> = {
  RECIBIDA: { texto: 'Recibida', tono: 'info', icono: 'mark_email_unread' },
  EN_TRAMITE: { texto: 'En trámite', tono: 'violeta', icono: 'pending_actions' },
  RESPONDIDA: { texto: 'Respondida', tono: 'ok', icono: 'mark_email_read' },
  CERRADA: { texto: 'Cerrada', tono: 'neutro', icono: 'task_alt' },
  DESCARTADA: { texto: 'Descartada', tono: 'neutro', icono: 'block' },
};

export const ROLES_MENSAJE: Record<RolMensajePeticion, { texto: string; tono: string; icono: string }> = {
  ORIGINAL: { texto: 'Original', tono: 'info', icono: 'mail' },
  REENVIO_ENTRANTE: { texto: 'Reenvío', tono: 'violeta', icono: 'forward_to_inbox' },
  DUPLICADO: { texto: 'Duplicado', tono: 'neutro', icono: 'content_copy' },
  SEGUIMIENTO: { texto: 'Seguimiento', tono: 'neutro', icono: 'reply_all' },
  REENVIO_ASESOR: { texto: 'Reenviado al asesor', tono: 'aviso', icono: 'forward' },
  ACUSE: { texto: 'Acuse', tono: 'neutro', icono: 'done' },
  RESPUESTA: { texto: 'Respuesta', tono: 'ok', icono: 'reply' },
};

export const PROPOSITOS: Record<PropositoCuenta, { texto: string; icono: string }> = {
  CARTERA: { texto: 'Cartera', icono: 'account_balance_wallet' },
  JURIDICO: { texto: 'Jurídico', icono: 'gavel' },
  GENERAL: { texto: 'General', icono: 'inbox' },
};

export const FUENTES_FECHA: Record<FuenteFecha, string> = {
  BUZON: 'Fecha en que llegó a este buzón',
  REENVIO_ORIGINAL: 'Fecha tomada del correo original (venía reenviado)',
  MANUAL: 'Fecha corregida a mano',
};

export const EVENTOS_PETICION: Record<string, { texto: string; icono: string }> = {
  RADICADA: { texto: 'Radicada', icono: 'confirmation_number' },
  CLASIFICADA: { texto: 'Clasificada', icono: 'category' },
  VINCULADO_MENSAJE: { texto: 'Correo vinculado', icono: 'link' },
  REENVIADA: { texto: 'Reenviada', icono: 'forward' },
  RESPUESTA_DETECTADA: { texto: 'Respuesta detectada', icono: 'mark_email_read' },
  RESPUESTA_CONFIRMADA: { texto: 'Respuesta confirmada', icono: 'verified' },
  ESTADO: { texto: 'Cambio de estado', icono: 'swap_horiz' },
  FECHA_CORREGIDA: { texto: 'Fecha corregida', icono: 'edit_calendar' },
  ASIGNADA: { texto: 'Asignada', icono: 'person_add' },
  FUSIONADA: { texto: 'Fusionada', icono: 'merge' },
  AVISO: { texto: 'Aviso enviado', icono: 'notifications' },
  NOTA: { texto: 'Nota', icono: 'sticky_note_2' },
};

/** Tono del número de días hábiles restantes (mismo criterio que el semáforo). */
export function tonoRestantes(p: Pick<PeticionResumen, 'semaforo' | 'dias_habiles_restantes'>): string {
  return SEMAFOROS[p.semaforo]?.tono ?? 'neutro';
}

/** «Vencida hace 3 d. háb.», «Vence hoy», «2 d. háb.», «—». */
export function textoRestantes(p: Pick<PeticionResumen, 'semaforo' | 'dias_habiles_restantes'>): string {
  const n = p.dias_habiles_restantes;
  if (p.semaforo === 'CERRADO') return 'Cerrada';
  if (p.semaforo === 'SIN_TERMINO' || n == null) return 'Sin término';
  if (n < 0) return `Vencida hace ${-n} ${-n === 1 ? 'día hábil' : 'días hábiles'}`;
  if (n === 0) return 'Vence hoy';
  return `${n} ${n === 1 ? 'día hábil' : 'días hábiles'}`;
}

/** Una fecha sola del servidor (YYYY-MM-DD) se lee como día local, no como medianoche UTC (que en Bogotá es el día anterior). */
export function dia(iso: string | null | undefined): Date {
  if (!iso) return new Date(NaN);
  const [a, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(a, (m || 1) - 1, d || 1);
}

/** «mar 9 dic 2026». */
export function diaTexto(iso: string | null | undefined): string {
  const d = dia(iso);
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/** «3 nov 2026, 10:15 a. m.» en hora de Bogotá (fechas del servidor sin zona). */
export function fechaLarga(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = fecha(iso);
  return isNaN(d.getTime()) ? '—' : d.toLocaleString('es-CO', {
    timeZone: 'America/Bogota', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

/** Las dos fechas son distintas a efectos de la persona (más de un minuto de diferencia). */
export function fechasDifieren(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return Math.abs(fecha(a).getTime() - fecha(b).getTime()) > 60_000;
}

/** Valor para <input type="datetime-local"> a partir de una fecha del servidor (ya es hora de Bogotá, sin zona). */
export function aInputLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const s = String(iso);
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(s)) return s.slice(0, 16);
  // Con zona: se pasa a la hora de pared de Bogotá (UTC-5, sin horario de verano).
  const d = new Date(fecha(s).getTime() - 5 * 3600_000);
  return d.toISOString().slice(0, 16);
}

/** De <input type="datetime-local"> ('YYYY-MM-DDTHH:mm') al ISO local que espera el servidor ('YYYY-MM-DDTHH:mm:ss'). */
export function deInputLocal(v: string): string {
  return v.length === 16 ? `${v}:00` : v;
}

/** Solo dígitos (cédula / NIT). */
export function soloDigitos(s: string | null | undefined): string {
  return (s ?? '').replace(/\D/g, '');
}
