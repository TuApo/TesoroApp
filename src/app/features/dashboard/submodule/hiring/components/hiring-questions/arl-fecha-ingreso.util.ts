/**
 * ARL contra la fecha de ingreso al CONTRATAR y al corregir la fecha de alguien ya
 * contratado (novedad 8, 2026-11-10: «¿cómo generamos una ALERTA al finalizar la
 * contratación de que la ARL no coincide con la fecha del contrato?»).
 *
 * ms-hr ya responde 409 `ARL_REQUERIDA` cuando la fecha de inicio de afiliación no es
 * la de ingreso (`ArlRequisitos`), pero:
 *  - solo al pasar a `contratado` (de falso a verdadero): corregir después la fecha de
 *    ingreso de alguien ya contratado se guarda sin volver a mirar la ARL;
 *  - no aplica a los procesos de antes del corte (2026-10-21), a la contratación
 *    excepcional ni cuando un ADMIN registró el salto (`proceso.arl_bloqueo`).
 *
 * Desde el 2026-11-11 el certificado no es obligatorio: sin él solo se recuerda la
 * afiliación, y las fechas se comparan únicamente con un certificado CARGADO.
 *
 * Aquí solo se decide QUÉ mostrar; la regla la sigue poniendo ms-hr. Las fechas se
 * comparan con `fechasCoinciden` (arl.rules.ts): por día, sin hora, aceptando Date,
 * ISO con hora, 'AAAA-MM-DD' y 'DD/MM/AAAA'. Se muestran como 'DD/MM/AAAA'.
 *
 * Lógica pura, sin Angular.
 */
import { fechaCorta, fechasCoinciden, inicioArlCertificado, isoDia } from '../../pages/recruitment-pipeline/arl.rules';

/** Por qué ms-hr deja contratar a este proceso sin cumplir la ARL. */
export type ExencionArl = 'excepcional' | 'anterior' | 'salto';

/**
 * ¿ms-hr exige la ARL para contratar este proceso? Se lee de `proceso.arl_bloqueo`
 * (lo arma `ArlRequisitos.resumenParaPipeline`):
 *  - un motivo: no la exige (contratación excepcional, proceso anterior al corte o
 *    salto de un ADMIN);
 *  - 'ninguna': la exige y nadie la saltó;
 *  - null: el proceso no trae `arl_bloqueo` y no se sabe; entonces decide ms-hr.
 */
export function exencionArl(proc: any): ExencionArl | 'ninguna' | null {
  const b = proc?.arl_bloqueo;
  if (!b || typeof b !== 'object') return null;
  if (b.excepcional === true) return 'excepcional';
  if (b.salto) return 'salto';
  if (b.aplica === false) return 'anterior';
  if (b.aplica === true) return 'ninguna';
  return null;
}

/** Una línea que explica por qué la plataforma no exige la ARL a este proceso. */
export function textoExencionArl(e: ExencionArl, proc: any): string {
  switch (e) {
    case 'excepcional':
      return 'Es una contratación excepcional: la plataforma no exige la ARL para contratar.';
    case 'salto': {
      const por = String(proc?.arl_bloqueo?.salto?.por ?? '').trim();
      return `Un administrador${por ? ` (${por})` : ''} autorizó contratar sin cumplir la ARL.`;
    }
    case 'anterior': {
      const desde = isoDia(proc?.arl_bloqueo?.desde);
      return desde
        ? `El proceso es anterior al ${fechaCorta(desde)}: la plataforma no le exige la ARL para contratar.`
        : 'El proceso es anterior a la regla de la ARL: la plataforma no se la exige para contratar.';
    }
  }
}

export type EstadoArlIngreso = 'coincide' | 'no_coincide' | 'sin_arl' | 'sin_ingreso';

/** Lo que muestra la confirmación de "Contratar" sobre la ARL. */
export interface ArlAlContratar {
  readonly estado: EstadoArlIngreso;
  /** 'DD/MM/AAAA', o '—' si no hay. */
  readonly ingreso: string;
  /** 'DD/MM/AAAA', o '—' si no hay. */
  readonly inicioArl: string;
  readonly exencion: ExencionArl | 'ninguna' | null;
  /**
   * ms-hr respondería 409 `ARL_REQUERIDA`: no se ofrece contratar, solo corregir.
   * Solo con las dos fechas distintas en un proceso al que la regla aplica sin salto.
   * Sin certificado de la ARL nunca se bloquea: ya no es obligatorio.
   */
  readonly bloquea: boolean;
}

/**
 * Evalúa la ARL del proceso contra la fecha de ingreso que se va a mandar al contratar
 * (`contrato_detalle.fecha_ingreso`, la misma que compara ms-hr).
 */
export function arlAlContratar(proc: any, ingreso: unknown): ArlAlContratar {
  const inicio = inicioArlCertificado(proc);
  const exencion = exencionArl(proc);
  let estado: EstadoArlIngreso;
  if (!isoDia(inicio)) estado = 'sin_arl';
  else if (!isoDia(ingreso)) estado = 'sin_ingreso';
  else estado = fechasCoinciden(inicio, ingreso) ? 'coincide' : 'no_coincide';
  return {
    estado,
    ingreso: fechaCorta(isoDia(ingreso)),
    inicioArl: fechaCorta(isoDia(inicio)),
    exencion,
    bloquea: estado === 'no_coincide' && exencion === 'ninguna',
  };
}

// ───────── HTML de los avisos (Swal) ─────────
// Swal pinta fuera del componente: los estilos van en línea y con los tokens del tema
// (theme/tokens.css), que cambian solos con el modo oscuro. El color de respaldo es el
// del tema claro.

const ROJO = 'background:var(--danger-bg,#FEE2E2);border:1px solid var(--danger-border,#FECACA);color:var(--danger-fg,#B91C1C)';
const AMBAR = 'background:var(--warn-bg,#FEF3C7);border:1px solid var(--warn-border,#FDE68A);color:var(--warn-fg,#92400E)';
const VERDE_BORDE = 'var(--ok-border,#BBF7D0)';
const BORDE = 'var(--border,#E3E8F0)';

function escapar(texto: string): string {
  return String(texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** "Fecha de ingreso" y "ARL inicia", lado a lado. */
export function htmlFechasLadoALado(ingreso: string, inicioArl: string, estado: EstadoArlIngreso): string {
  const borde = estado === 'no_coincide' ? 'var(--danger-border,#FECACA)'
    : estado === 'sin_arl' ? 'var(--warn-border,#FDE68A)'
    : estado === 'coincide' ? VERDE_BORDE : BORDE;
  const caja = (etiqueta: string, valor: string, color: string) =>
    `<div style="flex:1;min-width:0;padding:6px 8px;border-radius:8px;border:2px solid ${color}">`
    + `<div style="font-size:.8em;opacity:.75">${etiqueta}</div>`
    + `<div style="font-weight:700;font-size:1.05em">${escapar(valor)}</div></div>`;
  return `<div style="display:flex;gap:8px;margin:8px 0 0;text-align:center">`
    + caja('Fecha de ingreso', ingreso, borde)
    + caja('ARL inicia', inicioArl, borde)
    + `</div>`;
}

function bloque(estilo: string, titulo: string, lineas: string[]): string {
  return `<div style="margin:10px 0 0;padding:8px 10px;border-radius:8px;text-align:left;font-size:.92em;${estilo}">`
    + `<b>${titulo}</b>`
    + lineas.filter(Boolean).map(l => `<div style="margin-top:4px">${l}</div>`).join('')
    + `</div>`;
}

/**
 * Fechas lado a lado y, si hace falta, el aviso: rojo cuando no coinciden, ámbar cuando
 * no hay ARL registrada. Va dentro de la confirmación de "Contratar".
 */
export function htmlArlAlContratar(a: ArlAlContratar, proc: any): string {
  const fechas = htmlFechasLadoALado(a.ingreso, a.inicioArl, a.estado);
  const exento = a.exencion && a.exencion !== 'ninguna' ? escapar(textoExencionArl(a.exencion, proc)) : '';
  const dondeCorregir = 'Corrige la fecha de ingreso o vuelve a cargar el certificado con la fecha correcta en '
    + '<b>Selección → ARL</b>.';

  if (a.estado === 'no_coincide') {
    if (a.bloquea) {
      return fechas + bloque(ROJO, 'La ARL no coincide con la fecha de ingreso', [
        'No se puede contratar así: la afiliación a la ARL debe iniciar el mismo día del ingreso.',
        dondeCorregir,
      ]);
    }
    return fechas + bloque(ROJO, 'La ARL no coincide con la fecha de ingreso', [
      exento,
      exento ? 'Revisa que sea correcto antes de contratar.' : dondeCorregir,
    ]);
  }
  if (a.estado === 'sin_arl') {
    const lineas = a.exencion === 'ninguna'
      ? ['Se puede contratar sin el certificado. La persona igual debe quedar afiliada desde el día de '
        + 'ingreso; si lo tienes, cárgalo en <b>Selección → ARL</b>.']
      : [exento, exento ? 'La persona igual debe quedar afiliada desde el día de ingreso.' : ''];
    return fechas + bloque(AMBAR, 'No hay certificado de la ARL en este proceso', lineas);
  }
  return fechas;
}

// ───────── Ya contratado: corregir la fecha de ingreso ─────────

/**
 * Llave del aviso "la ARL ya no coincide" tras cambiar la fecha de ingreso: el proceso
 * más las dos fechas. null si no hay que avisar (coinciden o falta alguna).
 *
 * Se avisa UNA vez por llave: elegir la misma fecha otra vez, o que el guardado
 * automático recargue a la persona, no repite el aviso; otra fecha distinta sí.
 */
export function llaveAvisoArl(procesoId: unknown, inicioArl: unknown, ingreso: unknown): string | null {
  if (fechasCoinciden(inicioArl, ingreso) !== false) return null;
  return `${procesoId ?? ''}|${isoDia(inicioArl)}|${isoDia(ingreso)}`;
}

/** Cuerpo del aviso a quien corrige la fecha de ingreso de alguien ya contratado. */
export function htmlArlTrasCambioIngreso(ingreso: unknown, inicioArl: unknown): string {
  const fi = fechaCorta(isoDia(ingreso));
  const fa = fechaCorta(isoDia(inicioArl));
  return htmlFechasLadoALado(fi, fa, 'no_coincide')
    + `<p style="margin:10px 0 0;text-align:left">La persona ya está contratada: la nueva fecha de ingreso `
    + `se guarda, pero la afiliación a la ARL sigue iniciando el <b>${escapar(fa)}</b>.</p>`
    + `<p style="margin:8px 0 0;text-align:left">Vuelve a cargar en <b>Selección → ARL</b> el certificado `
    + `con inicio el <b>${escapar(fi)}</b>, o deja la fecha de ingreso en el ${escapar(fa)} si esa era la correcta.</p>`;
}
