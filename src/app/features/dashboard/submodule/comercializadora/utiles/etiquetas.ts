import { CorreoDeEnvio, EstadoEnvio } from '../servicios/comercializadora-api';

/** Cómo se nombra y de qué color se pinta cada estado de un envío (clases de `tsr-chip`). */
export const ESTADOS_DE_ENVIO: Record<EstadoEnvio, { texto: string; clase: string; icono: string }> = {
  ENVIADO: { texto: 'En camino', clase: 'azul', icono: 'local_shipping' },
  RECIBIDO: { texto: 'Recibido', clase: 'verde', icono: 'task_alt' },
  RECIBIDO_CON_NOVEDAD: { texto: 'Recibido con novedad', clase: 'ambar', icono: 'report_problem' },
  ANULADO: { texto: 'Anulado', clase: 'gris', icono: 'block' },
};

export function estadoDeEnvio(estado: string | null | undefined): { texto: string; clase: string; icono: string } {
  return ESTADOS_DE_ENVIO[estado as EstadoEnvio] ?? { texto: estado || '—', clase: 'gris', icono: 'help_outline' };
}

/** Lo que se dice de un correo (el aviso al encargado o el acta) según cómo quedó. */
export function estadoDeCorreo(correo: CorreoDeEnvio | null | undefined): { texto: string; clase: string; icono: string } {
  switch (correo?.estado) {
    case 'ENVIADO': return { texto: 'Correo enviado', clase: 'verde', icono: 'mark_email_read' };
    case 'FALLIDO': return { texto: 'Correo no enviado', clase: 'rojo', icono: 'error_outline' };
    case 'SIN_DESTINATARIO': return { texto: 'Sin correo de destino', clase: 'ambar', icono: 'alternate_email' };
    case 'DESHABILITADO': return { texto: 'Correos apagados', clase: 'gris', icono: 'notifications_off' };
    case 'PENDIENTE': return { texto: 'Correo pendiente', clase: 'ambar', icono: 'schedule_send' };
    default: return { texto: '—', clase: 'gris', icono: 'mail_outline' };
  }
}

/** `true` si tiene sentido ofrecer «Reenviar»: el correo no salió (o quedó a medias). */
export function correoSinEnviar(correo: CorreoDeEnvio | null | undefined): boolean {
  return !!correo && correo.estado !== 'ENVIADO';
}
