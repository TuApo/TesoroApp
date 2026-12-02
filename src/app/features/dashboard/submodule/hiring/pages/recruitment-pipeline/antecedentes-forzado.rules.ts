/**
 * «Forzar antecedentes» del pipeline: en qué quedó cada fuente y qué decirle al operador.
 *
 * Por qué existe (2026-11-30): el aviso esperaba 21 s —medida pensada para el worker interno,
 * que sondeaba cada 15 s y está APAGADO desde 2026-09-08— y después decía «Ninguna fuente se
 * pudo consultar … ningún robot lo ha atendido todavía». La flota real (las VMs) tarda de media
 * 3-8 min por fuente tras un forzado (medido sobre 49 forzados de 14 días), así que ese aviso
 * salía casi siempre aunque los robots resolvieran la cédula enseguida: caso CC 1122415324, 5 de
 * las 6 obligatorias con PDF entre 32 s y 2 min después del botón.
 *
 * Ahora: el aviso espera hasta ESPERA_AVISO_MS enseñando el avance fuente por fuente, se puede
 * soltar antes («Seguir trabajando»), y lo que falta se dice como lo que es —«consultando ahora»
 * o «en fila»—, no como un fallo. Antecedentes ya vigila lo forzado 20 min y pinta el PDF y el
 * dato de hoy cuando llegan.
 *
 * Lógica pura, sin Angular.
 */
import type { EstadoColaAntecedentes } from '../../service/robots/robots.service';

export interface FuenteAntecedente {
  key: keyof EstadoColaAntecedentes;
  label: string;
  /** Bloqueante = cuenta para el punto verde; las opcionales no frenan el proceso. */
  bloqueante: boolean;
}

/**
 * Las 8 fuentes de la cola, con el mismo reparto bloqueante/opcional que declara
 * `/EstadosRobots/cola/config`. Se listan aquí —y no se derivan de la respuesta— para poder
 * nombrar una fuente que el backend devuelve en `null` porque nunca se consultó.
 */
export const FUENTES_ANTECEDENTES: ReadonlyArray<FuenteAntecedente> = [
  { key: 'estado_adress',              label: 'ADRES (EPS)',         bloqueante: true },
  { key: 'estado_policivo',            label: 'Policivos / Rama',    bloqueante: true },
  { key: 'estado_procuraduria',        label: 'Procuraduría',        bloqueante: true },
  { key: 'estado_contraloria',         label: 'Contraloría',         bloqueante: true },
  { key: 'estado_ofac',                label: 'OFAC',                bloqueante: true },
  { key: 'estado_sisben',              label: 'Sisbén',              bloqueante: true },
  { key: 'estado_fondo_pension',       label: 'Fondo de pensión',    bloqueante: false },
  { key: 'estado_medidas_correctivas', label: 'Medidas correctivas', bloqueante: false },
];

/** Cuánto retiene el aviso al operador; después lo suelta y lo demás sigue en segundo plano. */
export const ESPERA_AVISO_MS = 120_000;
/** Cada cuánto el aviso vuelve a mirar la cola. */
export const SONDEO_AVISO_MS = 5_000;
/** Vigilancia en segundo plano del punto verde: lo mismo que vigila Antecedentes. */
export const VIGILANCIA_MS = 20 * 60_000;
export const SONDEO_VIGILANCIA_MS = 15_000;

export interface ClasificacionAntecedentes {
  /** FINALIZADO: el robot respondió y dejó el dato. */
  consultadas: string[];
  /** BLOQUEADO: el robot lo intentó y no pudo; hay que verificar a mano. */
  bloqueadas: string[];
  /** Obligatorias EN_PROGRESO: un robot la tiene tomada ahora mismo. */
  consultando: string[];
  /** Obligatorias SIN_CONSULTAR (o nunca tocadas): pedidas, esperando turno. */
  enFila: string[];
  /** Opcionales sin respuesta todavía (no frenan el proceso). */
  opcionalesPendientes: string[];
  obligatoriasResueltas: number;
  obligatoriasTotal: number;
  /** Todas las obligatorias tienen respuesta del robot (FINALIZADO o BLOQUEADO). */
  obligatoriasCerradas: boolean;
}

const estadoDe = (cola: EstadoColaAntecedentes | null | undefined, key: keyof EstadoColaAntecedentes): string =>
  String((cola as Record<string, unknown> | null | undefined)?.[key as string] ?? '').toUpperCase();

export function clasificarCola(
  cola: EstadoColaAntecedentes | null | undefined,
  fuentes: ReadonlyArray<FuenteAntecedente> = FUENTES_ANTECEDENTES,
): ClasificacionAntecedentes {
  const c: ClasificacionAntecedentes = {
    consultadas: [], bloqueadas: [], consultando: [], enFila: [], opcionalesPendientes: [],
    obligatoriasResueltas: 0, obligatoriasTotal: 0, obligatoriasCerradas: false,
  };
  for (const f of fuentes) {
    const e = estadoDe(cola, f.key);
    const resuelta = e === 'FINALIZADO' || e === 'BLOQUEADO';
    if (f.bloqueante) {
      c.obligatoriasTotal++;
      if (resuelta) c.obligatoriasResueltas++;
    }
    if (e === 'FINALIZADO') c.consultadas.push(f.label);
    else if (e === 'BLOQUEADO') c.bloqueadas.push(f.label);
    else if (!f.bloqueante) c.opcionalesPendientes.push(f.label);
    else if (e === 'EN_PROGRESO') c.consultando.push(f.label);
    else c.enFila.push(f.label);
  }
  c.obligatoriasCerradas = c.obligatoriasTotal > 0 && c.obligatoriasResueltas === c.obligatoriasTotal;
  return c;
}

/** Huella de los estados, para no re-pintar si nada cambió. */
export function firmaCola(cola: EstadoColaAntecedentes | null | undefined): string {
  return FUENTES_ANTECEDENTES.map((f) => estadoDe(cola, f.key)).join('|');
}

const escapar = (s: string): string =>
  s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));

const lista = (titulo: string, items: string[], color: string): string => items.length
  ? `<p style="margin:.35rem 0;"><b style="color:${color}">${titulo}</b><br>${items.map(escapar).join(', ')}</p>`
  : '';

const listas = (c: ClasificacionAntecedentes): string =>
  lista('Consultados', c.consultadas, '#15803d')
  + lista('Bloqueados · verificar a mano', c.bloqueadas, '#b45309')
  + lista('Consultando ahora', c.consultando, '#1d4ed8')
  + lista('En fila para los robots', c.enFila, '#6b7280')
  + lista('Opcionales · no frenan el proceso', c.opcionalesPendientes, '#9ca3af');

const tiempo = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
};

/** Cuerpo del aviso mientras se espera: avance de las obligatorias y lista por estado. */
export function progresoForzadoHtml(doc: string, c: ClasificacionAntecedentes, transcurridoMs: number): string {
  return `<p style="margin:0 0 .5rem;">Cédula <b>${escapar(doc)}</b> · `
    + `<b>${c.obligatoriasResueltas} de ${c.obligatoriasTotal}</b> obligatorias con respuesta`
    + ` · ${tiempo(transcurridoMs)}</p>`
    + listas(c)
    + '<p style="margin:.75rem 0 0;font-size:.9em;color:#6b7280;">Los robots tardan unos minutos '
    + 'por fuente. Puedes seguir trabajando: <b>Antecedentes</b> se actualiza sola con el PDF y '
    + 'el dato de hoy.</p>';
}

export interface AvisoAntecedentes {
  icon: 'success' | 'warning' | 'info';
  title: string;
  html: string;
}

/** Resumen al cerrar la espera: qué hay, qué falta y qué tiene que hacer el operador. */
export function resumenForzado(c: ClasificacionAntecedentes): AvisoAntecedentes {
  const faltanObligatorias = c.consultando.length + c.enFila.length > 0;

  let icon: AvisoAntecedentes['icon'];
  let title: string;
  if (c.obligatoriasCerradas) {
    icon = c.bloqueadas.length ? 'warning' : 'success';
    title = 'Antecedentes consultados';
  } else {
    icon = c.bloqueadas.length ? 'warning' : 'info';
    title = c.obligatoriasResueltas ? 'Antecedentes en camino' : 'Pedido a los robots';
  }

  let html = listas(c);
  if (c.bloqueadas.length) {
    html += '<p style="margin:.75rem 0 0;">Lo <b>bloqueado</b> es el robot diciendo '
      + '"lo intenté y no pude": esas fuentes hay que consultarlas manualmente.</p>';
  }
  if (faltanObligatorias) {
    html += '<p style="margin:.5rem 0 0;">Lo que falta <b>ya está pedido</b> y lo resuelve la '
      + 'flota en unos minutos (más si hay fila). No hace falta esperar aquí: <b>Antecedentes</b> '
      + 'se actualiza sola con el PDF y el dato de hoy. Si el proceso no puede esperar, '
      + '<b>verifícalo a mano</b>.</p>';
  } else if (c.opcionalesPendientes.length) {
    html += '<p style="margin:.5rem 0 0;">Las <b>opcionales</b> suelen tardar más; si las '
      + 'necesitas ya, consúltalas a mano.</p>';
  }
  return { icon, title, html };
}
