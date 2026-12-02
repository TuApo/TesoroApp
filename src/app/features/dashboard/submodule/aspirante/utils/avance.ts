/**
 * Avance de la ficha según el BACKEND (bloque `formulario` de ms-hr = InscripcionCampos.evaluar):
 * el mismo «Formulario %» del pipeline. Funciones puras (se prueban en Node).
 *
 *   avanceDeGrupo(seccion, formulario)  → «Faltan N» de una vista = suma de `faltan` de sus seccionesIC
 *   avanceGlobal(formulario)            → porcentaje, tramo, aplican, llenos, faltan
 *   ubicarFaltante(secciones, faltante) → a qué vista y a qué campo lleva una pregunta pendiente
 *
 * Sin `formulario` (null) no hay número: faltan y porcentaje quedan en null.
 */
import { ClaveSeccionIC, FaltanteFormulario, FormularioInscripcion, SeccionFormulario, SlugSeccion } from '../models/ficha.model';
import { CampoFicha, SeccionAspirante } from '../models/seccion.model';
import { idAdjuntosSeccion, idDomCampo, idSubseccionDom, idTituloSeccion } from './ids-dom';
import { MAX_HIJOS_IC } from './inscripcion-campos';

/** Avance de UNA vista (grupo de secciones de InscripcionCampos) según el backend. */
export interface AvanceGrupo {
  slug: SlugSeccion;
  menu: string;
  titulo: string;
  orden: number;
  seccionesIC: readonly ClaveSeccionIC[];
  /** Suma de `faltan` de sus secciones; null sin `formulario`. */
  faltan: number | null;
  /**
   * Porcentaje del grupo, SOLO si el backend manda `aplican` y `llenos` por sección (misma regla
   * de InscripcionCampos.pct: nunca 100 si falta algo). null si no los manda o no hay preguntas.
   */
  porcentaje: number | null;
  /** Hay `formulario` y no falta nada. */
  completa: boolean;
  /** Las secciones del backend que agrupa, en el orden de `seccionesIC` (solo las que vinieron). */
  secciones: SeccionFormulario[];
  /** Las preguntas pendientes del grupo (formulario.faltantes de sus secciones), en orden. */
  faltantes: FaltanteFormulario[];
}

/** Avance de toda la ficha según el backend. */
export interface AvanceGlobal {
  porcentaje: number;
  tramo: string;
  aplican: number;
  llenos: number;
  /** aplican - llenos. */
  faltan: number;
}

/** InscripcionCampos.pct: redondeo a entero; nunca 100 si falta algo. */
export function pctIC(llenos: number, aplican: number): number {
  const p = Math.round((100 * llenos) / aplican);
  return llenos < aplican ? Math.min(p, 99) : p;
}

export function avanceGlobal(formulario: FormularioInscripcion | null | undefined): AvanceGlobal | null {
  if (!formulario) return null;
  return {
    porcentaje: formulario.porcentaje,
    tramo: formulario.tramo,
    aplican: formulario.aplican,
    llenos: formulario.llenos,
    faltan: Math.max(0, formulario.aplican - formulario.llenos),
  };
}

export function avanceDeGrupo(
  seccion: Pick<SeccionAspirante, 'slug' | 'menu' | 'titulo' | 'orden' | 'seccionesIC'>,
  formulario: FormularioInscripcion | null | undefined,
): AvanceGrupo {
  const base = {
    slug: seccion.slug,
    menu: seccion.menu,
    titulo: seccion.titulo,
    orden: seccion.orden,
    seccionesIC: seccion.seccionesIC,
  };
  if (!formulario) return { ...base, faltan: null, porcentaje: null, completa: false, secciones: [], faltantes: [] };

  const claves = new Set<string>(seccion.seccionesIC);
  const porClave = new Map(formulario.secciones.map((s) => [s.clave, s] as const));
  const secciones = seccion.seccionesIC.map((c) => porClave.get(c)).filter((s): s is SeccionFormulario => !!s);
  const faltan = secciones.reduce((n, s) => n + Math.max(0, s.faltan), 0);

  let porcentaje: number | null = null;
  if (secciones.length && secciones.every((s) => typeof s.aplican === 'number' && typeof s.llenos === 'number')) {
    const aplican = secciones.reduce((n, s) => n + (s.aplican ?? 0), 0);
    const llenos = secciones.reduce((n, s) => n + (s.llenos ?? 0), 0);
    porcentaje = aplican > 0 ? pctIC(llenos, aplican) : null;
  }

  return {
    ...base,
    faltan,
    porcentaje,
    completa: faltan === 0,
    secciones,
    faltantes: formulario.faltantes.filter((f) => claves.has(f.seccion)),
  };
}

export function avanceDeGrupos(
  secciones: readonly Pick<SeccionAspirante, 'slug' | 'menu' | 'titulo' | 'orden' | 'seccionesIC'>[],
  formulario: FormularioInscripcion | null | undefined,
): AvanceGrupo[] {
  return [...secciones].sort((a, b) => a.orden - b.orden).map((s) => avanceDeGrupo(s, formulario));
}

/** «Falta 1 respuesta» · «Faltan 3 respuestas» · «Completa». */
export function textoFaltan(faltan: number): string {
  if (faltan <= 0) return 'Completa';
  return faltan === 1 ? 'Falta 1 respuesta' : `Faltan ${faltan} respuestas`;
}

/** Vista de cada sección de InscripcionCampos (la primera que la declara). */
export function grupoDeSeccionIC(secciones: readonly Pick<SeccionAspirante, 'slug' | 'seccionesIC'>[]): Map<ClaveSeccionIC, SlugSeccion> {
  const m = new Map<ClaveSeccionIC, SlugSeccion>();
  for (const s of secciones) for (const c of s.seccionesIC) if (!m.has(c)) m.set(c, s.slug);
  return m;
}

/** A dónde lleva una pregunta pendiente: la vista, el campo (si se encontró) y los ids del DOM. */
export interface UbicacionFaltante {
  slug: SlugSeccion;
  /** La pregunta (etiqueta de InscripcionCampos). */
  etiqueta: string;
  /** El campo que la responde; null si la vista no la declara (o es un adjunto). */
  campo: CampoFicha | null;
  /** Índice del ítem si el campo es de una subsección repetible. */
  indice: number | null;
  /** Es un adjunto (foto, documento): solo se informa. */
  adjunto: boolean;
  /** Ids del DOM en orden de preferencia: el campo, su subsección y el título de la vista. */
  destinos: string[];
}

/**
 * Busca la vista y el campo de una pregunta pendiente del backend. La vista sale de
 * `faltante.seccion` (seccionesIC); el campo, de comparar `faltante.etiqueta` con `CampoFicha.pregunta`
 * (en un repetible se prueba cada índice hasta `repetible.maximo`, o MAX_HIJOS_IC). Sin sección,
 * se busca la etiqueta en todas las vistas. null si ninguna vista agrupa esa sección.
 */
export function ubicarFaltante(
  secciones: readonly SeccionAspirante[],
  faltante: FaltanteFormulario,
): UbicacionFaltante | null {
  const etiqueta = faltante.etiqueta;
  const candidatas = faltante.seccion
    ? secciones.filter((s) => (s.seccionesIC as readonly string[]).includes(faltante.seccion))
    : [...secciones];
  for (const s of candidatas) {
    const u = ubicarEnSeccion(s, etiqueta);
    if (u) return u;
  }
  const s = candidatas[0];
  if (!s || !faltante.seccion) return null;
  return { slug: s.slug, etiqueta, campo: null, indice: null, adjunto: false, destinos: [idTituloSeccion(s.slug)] };
}

function ubicarEnSeccion(s: SeccionAspirante, etiqueta: string): UbicacionFaltante | null {
  const titulo = idTituloSeccion(s.slug);
  for (const a of s.adjuntos ?? []) {
    if (a.pregunta === etiqueta) {
      return { slug: s.slug, etiqueta, campo: null, indice: null, adjunto: true, destinos: [idAdjuntosSeccion(s.slug), titulo] };
    }
  }
  const subs = new Map(s.subsecciones.map((x) => [x.clave, x] as const));
  for (const campo of s.campos) {
    const p = campo.pregunta;
    if (!p) continue;
    const sub = subs.get(campo.subseccion);
    const destinosSub = sub ? [idSubseccionDom(s.slug, sub.clave), titulo] : [titulo];
    if (typeof p === 'string') {
      if (p === etiqueta) return { slug: s.slug, etiqueta, campo, indice: null, adjunto: false, destinos: [idDomCampo(s.slug, campo.clave), ...destinosSub] };
      continue;
    }
    const tope = sub?.repetible?.maximo ?? MAX_HIJOS_IC;
    for (let i = 0; i < tope; i++) {
      let e: string | null = null;
      try {
        e = p(i);
      } catch {
        e = null;
      }
      if (e === etiqueta) {
        const enItem = !!sub?.repetible;
        return {
          slug: s.slug, etiqueta, campo, indice: enItem ? i : null, adjunto: false,
          destinos: [idDomCampo(s.slug, campo.clave, enItem ? i : null), ...destinosSub],
        };
      }
    }
  }
  return null;
}
