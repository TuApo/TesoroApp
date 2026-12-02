/**
 * Estado del registro del candidato (punto 2 del informe a Selección, 2026-11-04).
 *
 * Lo calcula ms-hr (`EstadoFormularioService`) para que el buscador, la ficha del
 * pipeline y el aviso de la Entrevista digan lo mismo. Llega en cada fila de
 * `candidatos/recientes` y en `candidatos/estado-formulario/{doc}`.
 *
 *  - SOLO_REGISTRO: dejó documento/correo/datos básicos y no siguió.
 *  - A_MEDIAS: «paso X de 22» + las secciones que le faltan (salen de los datos).
 *  - COMPLETO: envió el formulario (`formulario_enviado_at`).
 * Fichas migradas o de Excel no tienen paso: el estado sale de lo que tienen
 * (`estado_formulario_fuente = 'DATOS'`). Quien dejó el formulario a medias y se
 * completó en la Entrevista sale COMPLETO con fuente 'ENTREVISTA' (2026-11-09).
 *
 * `cambios_por_aprobar`: guardados del formulario retenidos en la bandeja «Cambios
 * por aprobar» (fichas que ya tuvieron contrato). La ficha NO los refleja; el
 * pipeline ofrece aplicarlos o descartarlos (2026-11-09).
 */
export type EstadoFormularioCodigo = 'SOLO_REGISTRO' | 'A_MEDIAS' | 'COMPLETO';

export interface EstadoFormulario {
  candidato_id?: number;
  estado_formulario: EstadoFormularioCodigo;
  estado_formulario_etiqueta: string;
  formulario_paso_actual: number | null;
  formulario_total_pasos: number;
  secciones_pendientes: string[];
  formulario_enviado_at: string | null;
  estado_formulario_fuente: 'FORMULARIO' | 'DATOS' | 'ENTREVISTA';
  /** Guardados del formulario retenidos por la oficina (un ms-hr viejo no lo manda). */
  cambios_por_aprobar?: number;
  cambios_ultimo_at?: string | null;
  /** Cuándo la persona ENVIÓ el formulario retenido (null si no llegó a enviarlo). */
  cambios_enviado_at?: string | null;
  cambios_paso?: number | null;
}

/** Opciones del filtro del buscador, en el orden en que se piden. */
export const ESTADOS_FORMULARIO: ReadonlyArray<{ value: EstadoFormularioCodigo; label: string }> = [
  { value: 'SOLO_REGISTRO', label: 'Solo registro inicial' },
  { value: 'A_MEDIAS', label: 'A medias' },
  { value: 'COMPLETO', label: 'Formulario completo' },
];

/** ¿La respuesta trae el estado calculado? (un ms-hr viejo no lo manda). */
export function tieneEstadoFormulario(x: any): x is EstadoFormulario {
  return !!x && typeof x.estado_formulario === 'string';
}

/** Clase del badge/píldora según el estado. */
export function claseEstadoFormulario(e: EstadoFormularioCodigo | null | undefined): 'completo' | 'parcial' | 'sin-iniciar' {
  return e === 'COMPLETO' ? 'completo' : e === 'A_MEDIAS' ? 'parcial' : 'sin-iniciar';
}

export function iconoEstadoFormulario(e: EstadoFormularioCodigo | null | undefined): string {
  return e === 'COMPLETO' ? 'check_circle' : e === 'A_MEDIAS' ? 'edit_note' : 'how_to_reg';
}

/** Fecha corta local dd/MM/yyyy HH:mm (sin pipes, para tooltips y Excel). */
function fechaCorta(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Texto de la etiqueta, con la fecha de envío cuando está completo. */
export function etiquetaEstadoFormulario(e: EstadoFormulario): string {
  if (e.estado_formulario === 'COMPLETO' && e.estado_formulario_fuente === 'ENTREVISTA') {
    return e.estado_formulario_etiqueta || 'Completo en la entrevista';
  }
  if (e.estado_formulario === 'COMPLETO') {
    const f = fechaCorta(e.formulario_enviado_at).slice(0, 10);
    return f ? `Formulario completo · ${f}` : 'Formulario completo';
  }
  return e.estado_formulario_etiqueta;
}

/** Tooltip: qué le falta (o cuándo lo envió) y de dónde sale el dato. */
export function tooltipEstadoFormulario(e: EstadoFormulario): string {
  const origen = e.estado_formulario_fuente === 'DATOS'
    ? ' (ficha sin avance del formulario: calculado con los datos que tiene)'
    : '';
  const retenidos = (e.cambios_por_aprobar ?? 0) > 0 ? '. ' + textoCambiosPorAprobar(e) : '';
  if (e.estado_formulario === 'COMPLETO' && e.estado_formulario_fuente === 'ENTREVISTA') {
    return 'No envió el formulario: la ficha se completó en la Entrevista' + retenidos;
  }
  if (e.estado_formulario === 'COMPLETO') {
    const f = fechaCorta(e.formulario_enviado_at);
    return (f ? `Formulario enviado el ${f}` : 'Formulario enviado') + origen + retenidos;
  }
  const faltan = e.secciones_pendientes?.length
    ? `Le falta: ${e.secciones_pendientes.join(', ')}`
    : 'Le falta enviar el formulario';
  const cab = e.estado_formulario === 'SOLO_REGISTRO'
    ? 'Solo dejó el registro inicial y no siguió. '
    : '';
  return cab + faltan + origen + retenidos;
}

/**
 * Una línea sobre lo retenido en «Cambios por aprobar»: si lo envió (y cuándo) o
 * hasta qué paso iba. Cadena vacía si no hay nada retenido.
 */
export function textoCambiosPorAprobar(e: EstadoFormulario): string {
  if (!((e.cambios_por_aprobar ?? 0) > 0)) return '';
  if (e.cambios_enviado_at) {
    const f = fechaCorta(e.cambios_enviado_at);
    return `Envió el formulario${f ? ' el ' + f : ''}, pero sus datos esperan aprobación`;
  }
  const f = fechaCorta(e.cambios_ultimo_at);
  const paso = e.cambios_paso ? ` (va en el paso ${e.cambios_paso} de ${e.formulario_total_pasos || 22})` : '';
  return `Está llenando el formulario${paso}${f ? ', último guardado el ' + f : ''}; sus datos esperan aprobación`;
}
