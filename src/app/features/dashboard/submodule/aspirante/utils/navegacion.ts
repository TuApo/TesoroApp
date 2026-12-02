/**
 * Navegación del módulo: lo que pintan las pestañas del shell (escritorio) y el selector de paso
 * (celular, ≤ 900 px). Las dos leen la MISMA lista, así que el avance y los nombres coinciden en
 * cualquier ancho. Funciones puras (se prueban sin Angular).
 *
 *   itemGeneral(avanceGlobal)  → General con el «Formulario %» del backend
 *   itemVista(avanceGrupo)     → una vista con su «Faltan N» del backend
 *   slugDeUrl(url)             → qué vista está abierta ('general' si no es un paso)
 */
import { RUTA_ASPIRANTE } from '../aspirante-acceso';
import { seccionPorSlug } from '../secciones/secciones.registry';
import { AvanceGlobal, AvanceGrupo } from './avance';
import { idTituloSeccion } from './ids-dom';

export interface ItemNavegacion {
  slug: string;
  menu: string;
  ruta: string[];
  /** Texto corto: '72 %' (General), 'Faltan 3' o 'Completa' (vistas); '' sin `formulario` del backend. */
  avance: string;
  /** Relleno de la barra (0..100); null = sin barra. */
  porcentaje: number | null;
  estado: 'completa' | 'parcial' | 'sin-dato';
  /** Texto para lectores de pantalla. */
  aria: string;
  /**
   * Modo aspirante: está después de la primera sección incompleta y no se puede abrir todavía
   * (utils/bloqueo-avance.ts). Se pinta apagada, sin enlace.
   */
  bloqueado?: boolean;
}

/** Slug de la vista General (no es un paso: no cuenta en «Paso X de 17»). */
export const SLUG_GENERAL = 'general';

/** General: el «Formulario %» del backend (el mismo del pipeline). */
export function itemGeneral(g: AvanceGlobal | null): ItemNavegacion {
  const base = { slug: SLUG_GENERAL, menu: 'General', ruta: [RUTA_ASPIRANTE, SLUG_GENERAL] };
  if (!g) return { ...base, avance: '', porcentaje: null, estado: 'sin-dato', aria: 'General' };
  const estado = g.porcentaje >= 100 ? 'completa' : 'parcial';
  return { ...base, avance: `${g.porcentaje} %`, porcentaje: g.porcentaje, estado, aria: `General, formulario al ${g.porcentaje} %` };
}

/** Una vista: «Faltan N» del backend para sus secciones de InscripcionCampos. */
export function itemVista(a: AvanceGrupo): ItemNavegacion {
  const base = { slug: a.slug, menu: a.menu, ruta: [RUTA_ASPIRANTE, a.slug] };
  if (a.faltan === null) return { ...base, avance: '', porcentaje: null, estado: 'sin-dato', aria: a.menu };
  if (a.faltan === 0) return { ...base, avance: 'Completa', porcentaje: a.porcentaje, estado: 'completa', aria: `${a.menu}, completa` };
  const aria = `${a.menu}, ${a.faltan === 1 ? 'falta 1 respuesta' : `faltan ${a.faltan} respuestas`}`;
  return { ...base, avance: `Faltan ${a.faltan}`, porcentaje: a.porcentaje, estado: 'parcial', aria };
}

/**
 * La vista abierta según la URL ('/dashboard/aspirante/residencia?candidato=3' → 'residencia').
 * Cualquier cosa que no sea un paso del registro (la raíz, General, un slug desconocido que el
 * router manda a General) cuenta como General.
 */
export function slugDeUrl(url: string | null | undefined): string {
  const m = /\/aspirante\/([^/?#;]+)/.exec(String(url ?? ''));
  if (!m) return SLUG_GENERAL;
  let slug = m[1];
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // Un %xx roto no es un paso: queda General.
    return SLUG_GENERAL;
  }
  return seccionPorSlug(slug) ? slug : SLUG_GENERAL;
}

/** Id del <h2> de la vista General (general.page.html). */
export const ID_TITULO_GENERAL = 'asp-general-titulo';

/** Id del título que recibe el foco al llegar a una vista (General o un paso). */
export function idTituloVista(slug: string): string {
  return slug === SLUG_GENERAL ? ID_TITULO_GENERAL : idTituloSeccion(slug);
}

/**
 * Al llegar a una vista desde el selector de paso o desde «Guardar y seguir»: la pantalla vuelve al
 * comienzo del módulo (se ven la cabecera y «Paso X de 17») y el foco va al título de la vista, para
 * que el lector de pantalla diga dónde quedó la persona. Sin esto el contenedor que desplaza conserva
 * la posición del paso anterior: se llegaba a la mitad (o al pie) del paso nuevo.
 *
 * `host` es cualquier elemento dentro del módulo (la página que llega); el título necesita
 * tabindex="-1" (lo traen vista-seccion y General).
 */
export function llevarAlInicioDeVista(host: Element | null | undefined, slug: string): void {
  if (typeof document === 'undefined') return;
  const marco = host?.closest?.('app-aspirante-shell') ?? host ?? null;
  marco?.scrollIntoView?.({ block: 'start' });
  const titulo = document.getElementById(idTituloVista(slug));
  titulo?.focus?.({ preventScroll: true });
}
