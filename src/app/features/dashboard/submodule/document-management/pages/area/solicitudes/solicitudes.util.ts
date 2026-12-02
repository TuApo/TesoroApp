export const TEXTO_TIPO: Record<string, string> = {
  CREAR_USUARIO: 'Crear usuario',
  DESACTIVAR_USUARIO: 'Desactivar usuario',
  CAMBIAR_ACCESO: 'Cambiar acceso',
  PEDIR_DOCUMENTO: 'Pedir documento',
  OTRA: 'Otra',
};
export const TIPOS_SOLICITUD = Object.entries(TEXTO_TIPO).map(([valor, texto]) => ({ valor, texto }));

export const TEXTO_ESTADO: Record<string, string> = {
  PENDIENTE: 'Pendiente',
  EN_REVISION: 'En revisión',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
  CANCELADA: 'Cancelada',
};

export const TEXTO_EVENTO: Record<string, string> = {
  CREADA: 'Creada', TOMADA: 'Tomada', COMENTARIO: 'Comentario', APROBADA: 'Aprobada', RECHAZADA: 'Rechazada',
  CANCELADA: 'Cancelada', ADMINISTRACION_HECHA: 'Hecho en administración',
};

export function formularioVacio() {
  return {
    tipo: 'CREAR_USUARIO', prioridad: 'NORMAL', cliente: '', descripcion: '',
    documentoTipo: 'CC', documento: '', nombres: '', apellidos: '', correo: '', telefono: '', cargo: '',
    objetivoCedula: '', objetivoNombre: '', documentoPedido: '',
  };
}
export type FormularioSolicitud = ReturnType<typeof formularioVacio>;

/** Solo los datos del tipo elegido: lo que quedó escrito en otro tipo no viaja. */
export function armarDatos(f: FormularioSolicitud): Record<string, unknown> {
  switch (f.tipo) {
    case 'CREAR_USUARIO':
      return { persona: { documentoTipo: f.documentoTipo, documento: f.documento, nombres: f.nombres, apellidos: f.apellidos,
        correo: f.correo, telefono: f.telefono, cargo: f.cargo } };
    case 'DESACTIVAR_USUARIO':
    case 'CAMBIAR_ACCESO':
      return { usuarioObjetivo: { cedula: f.objetivoCedula, nombre: f.objetivoNombre } };
    case 'PEDIR_DOCUMENTO':
      return { documentoPedido: f.documentoPedido };
    default:
      return {};
  }
}

/** ¿Se pasó de la fecha y sigue abierta? */
export function estaVencida(estado: string, venceEn: string | null, ahora = Date.now()): boolean {
  return (estado === 'PENDIENTE' || estado === 'EN_REVISION') && !!venceEn && new Date(venceEn).getTime() < ahora;
}
