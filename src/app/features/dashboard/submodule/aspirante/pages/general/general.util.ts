/**
 * Lógica de la vista «General» del módulo Aspirante, sin Angular de por medio (se prueba en Node).
 *
 * TODO número sale del bloque `formulario` que manda ms-hr (InscripcionCampos.evaluar): el mismo
 * «Formulario %» de la cabecera del proceso y de Estado de candidatos › Inscritos. Aquí no se
 * cuenta nada por cuenta propia:
 *   · el porcentaje, «X de Y preguntas» y lo que falta en total son los del backend;
 *   · el «Faltan N» de cada vista es el de utils/avance.ts (suma de `faltan` de sus seccionesIC),
 *     el mismo que pinta el menú lateral;
 *   · la lista de lo que falta son las etiquetas EXACTAS de `formulario.faltantes`.
 * Sin `formulario` (null) no hay número: `disponible` es false y todo lo contable queda en null.
 */
import {
  AdjuntosFicha, BaseCuenta, ClaveAdjunto, ClaveSeccionIC, FaltanteFormulario, FichaAspirante, FichaHijo,
  FormularioInscripcion, SECCIONES_IC, SlugSeccion,
} from '../../models/ficha.model';
import { SeccionAspirante } from '../../models/seccion.model';
import { AvanceGrupo, ubicarFaltante } from '../../utils/avance';
import { adjuntoFaltante } from '../../utils/completitud';
import { idAdjuntosSeccion, idSubseccionDom, idTituloSeccion } from '../../utils/ids-dom';
import { PREGUNTAS_IC, seccionDePregunta } from '../../utils/inscripcion-campos';
import { leerRuta } from '../../utils/ruta-ficha';
import { AYUDA_ADJUNTO_FALTA } from '../../utils/validadores-ficha';

/** Preguntas de InscripcionCampos que son adjuntos (foto y las dos caras del documento). */
const PREGUNTAS_ADJUNTO: ReadonlySet<string> = new Set<string>(Object.values(PREGUNTAS_IC.FOTOS));

const ETIQUETA_SECCION_IC: ReadonlyMap<string, string> = new Map<string, string>(SECCIONES_IC.map((s) => [s.clave, s.etiqueta] as const));

// ── Lo que falta ─────────────────────────────────────────────────────────────

/** Una pregunta sin contestar (del backend), con a dónde llevar a la persona. */
export interface FaltanteGeneral {
  /** La etiqueta EXACTA de InscripcionCampos («Hijo 2 · sexo»). */
  etiqueta: string;
  /** Sección de InscripcionCampos (la del backend o, si no vino, la deducida de la etiqueta). */
  seccion: ClaveSeccionIC;
  /** Vista del módulo que la responde. */
  slug: SlugSeccion;
  /** Foto o cara del documento: no se llena aquí, se carga en la oficina o en el formulario. */
  adjunto: boolean;
  /** Ids del DOM de la vista, en orden de preferencia: el campo, su subsección y el título. */
  destinos: string[];
}

/** Las preguntas que faltan de UNA sección de InscripcionCampos dentro de una vista. */
export interface SeccionFaltantes {
  clave: ClaveSeccionIC;
  etiqueta: string;
  /** `faltan` del backend para la sección. */
  faltan: number;
  faltantes: FaltanteGeneral[];
}

export type EstadoGrupoGeneral = 'sin-dato' | 'completa' | 'falta';

/** Una de las seis vistas, con su avance del backend. */
export interface GrupoGeneral {
  slug: SlugSeccion;
  menu: string;
  titulo: string;
  orden: number;
  /** 'sin-dato' = no vino `formulario`: no se muestra número. */
  estado: EstadoGrupoGeneral;
  /** «Faltan N» del backend (AvanceGrupo.faltan); null sin `formulario`. */
  faltan: number | null;
  /** Solo si el backend manda aplican/llenos por sección (AvanceGrupo.porcentaje). */
  porcentaje: number | null;
  /** Qué agrupa la vista, en palabras (etiquetas de sus secciones de InscripcionCampos). */
  contenido: string;
  /** Todas las preguntas que faltan de la vista, en el orden del backend. */
  faltantes: FaltanteGeneral[];
  /** Las mismas, por sección de InscripcionCampos (solo las secciones con algo pendiente). */
  secciones: SeccionFaltantes[];
  /** Ids de respaldo para llegar a la vista (su título). */
  destinos: string[];
}

export interface ResumenGeneral {
  /** Vino `formulario` del backend: hay números que mostrar. */
  disponible: boolean;
  /** «Formulario %» (0..100, nunca 100 si falta algo); null sin `formulario`. */
  porcentaje: number | null;
  tramo: string;
  /** Preguntas que el formulario le muestra a esta persona. */
  aplican: number | null;
  /** De esas, cuántas están contestadas. */
  llenos: number | null;
  /** aplican − llenos. */
  faltan: number | null;
  /** Hay `formulario` y no falta nada. */
  completo: boolean;
  grupos: GrupoGeneral[];
  /** Primera vista, en orden, a la que le falta algo (null si no hay `formulario` o no falta nada). */
  siguiente: GrupoGeneral | null;
  /** Preguntas que faltan y que ninguna vista agrupa (sección desconocida). Solo se listan. */
  otras: string[];
}

/** Sección de un faltante: la que mandó el backend o la que se deduce de la etiqueta. */
export function seccionDeFaltante(f: FaltanteFormulario): ClaveSeccionIC | null {
  return f.seccion ? f.seccion : seccionDePregunta(f.etiqueta);
}

/** Vista de cada sección de InscripcionCampos (la primera que la declara). */
function vistaPorSeccion(secciones: readonly SeccionAspirante[]): Map<ClaveSeccionIC, SeccionAspirante> {
  const m = new Map<ClaveSeccionIC, SeccionAspirante>();
  for (const s of secciones) for (const c of s.seccionesIC) if (!m.has(c)) m.set(c, s);
  return m;
}

/**
 * Resumen de la ficha para General. `progreso` es `AspiranteStore.progreso()` (utils/avance.ts →
 * avanceDeGrupos): de ahí salen el «Faltan N» y el estado de cada vista, los mismos del menú.
 */
export function resumirGeneral(
  secciones: readonly SeccionAspirante[],
  progreso: readonly AvanceGrupo[],
  formulario: FormularioInscripcion | null | undefined,
): ResumenGeneral {
  const porSlug = new Map(secciones.map((s) => [s.slug, s] as const));
  const vistaDe = vistaPorSeccion(secciones);

  // Los faltantes del backend, en su orden, repartidos por vista (sin sección: se deduce de la etiqueta).
  const porVista = new Map<SlugSeccion, FaltanteGeneral[]>();
  const otras: string[] = [];
  for (const f of formulario?.faltantes ?? []) {
    const clave = seccionDeFaltante(f);
    const vista = clave ? vistaDe.get(clave) : undefined;
    if (!clave || !vista) {
      otras.push(f.etiqueta);
      continue;
    }
    const u = ubicarFaltante(secciones, { etiqueta: f.etiqueta, seccion: clave });
    const item: FaltanteGeneral = {
      etiqueta: f.etiqueta,
      seccion: clave,
      slug: vista.slug,
      adjunto: PREGUNTAS_ADJUNTO.has(f.etiqueta) || !!u?.adjunto,
      destinos: u && u.slug === vista.slug ? u.destinos : [idTituloSeccion(vista.slug)],
    };
    const lista = porVista.get(vista.slug);
    if (lista) lista.push(item);
    else porVista.set(vista.slug, [item]);
  }

  const grupos: GrupoGeneral[] = [...progreso]
    .sort((a, b) => a.orden - b.orden)
    .map((a): GrupoGeneral => {
      const claves = porSlug.get(a.slug)?.seccionesIC ?? a.seccionesIC;
      const faltantes = formulario ? (porVista.get(a.slug) ?? []) : [];
      const faltanSeccion = new Map(a.secciones.map((s) => [s.clave, s.faltan] as const));
      const subgrupos: SeccionFaltantes[] = [];
      for (const clave of claves) {
        const deEsta = faltantes.filter((f) => f.seccion === clave);
        const faltan = Math.max(0, faltanSeccion.get(clave) ?? 0);
        if (!deEsta.length && !faltan) continue;
        const etiqueta = a.secciones.find((s) => s.clave === clave)?.etiqueta ?? ETIQUETA_SECCION_IC.get(clave) ?? clave;
        subgrupos.push({ clave, etiqueta, faltan, faltantes: deEsta });
      }
      let estado: EstadoGrupoGeneral = 'sin-dato';
      if (formulario && a.faltan !== null) estado = a.faltan > 0 ? 'falta' : 'completa';
      return {
        slug: a.slug,
        menu: a.menu,
        titulo: a.titulo,
        orden: a.orden,
        estado,
        faltan: formulario ? a.faltan : null,
        porcentaje: formulario ? a.porcentaje : null,
        contenido: claves.map((c) => ETIQUETA_SECCION_IC.get(c) ?? c).join(' · '),
        faltantes,
        secciones: subgrupos,
        destinos: [idTituloSeccion(a.slug)],
      };
    });

  if (!formulario) {
    return {
      disponible: false, porcentaje: null, tramo: '', aplican: null, llenos: null, faltan: null, completo: false,
      grupos, siguiente: null, otras: [],
    };
  }
  const faltan = Math.max(0, formulario.aplican - formulario.llenos);
  return {
    disponible: true,
    porcentaje: formulario.porcentaje,
    tramo: formulario.tramo,
    aplican: formulario.aplican,
    llenos: formulario.llenos,
    faltan,
    completo: formulario.porcentaje >= 100 && faltan === 0,
    grupos,
    siguiente: grupos.find((g) => g.estado === 'falta') ?? null,
    otras,
  };
}

/**
 * Los primeros `limite` faltantes de una vista, conservando la agrupación por sección (para el
 * «Ver todas»). `limite` null = todos.
 */
export function recortarSecciones(secciones: readonly SeccionFaltantes[], limite: number | null): SeccionFaltantes[] {
  if (limite === null) return [...secciones];
  const out: SeccionFaltantes[] = [];
  let quedan = Math.max(0, limite);
  for (const s of secciones) {
    if (quedan <= 0) break;
    if (!s.faltantes.length) continue;
    const tomados = s.faltantes.slice(0, quedan);
    quedan -= tomados.length;
    out.push({ ...s, faltantes: tomados });
  }
  return out;
}

// ── «Continuar» ──────────────────────────────────────────────────────────────

/** A dónde lleva «Continuar»: la vista y los ids del DOM a buscar en ella. */
export interface DestinoContinuar {
  slug: SlugSeccion;
  menu: string;
  /** La primera pregunta que falta, o '' si se va al inicio de la vista. */
  detalle: string;
  destinos: string[];
}

/**
 * Sin ficha: la vista que la crea. Con ficha y `formulario`: la primera vista con algo pendiente,
 * a su primera pregunta. Sin `formulario` o sin nada pendiente: null (no se adivina).
 */
export function destinoContinuar(
  resumen: Pick<ResumenGeneral, 'siguiente'>,
  existe: boolean,
  slugCrea: SlugSeccion,
  secciones: readonly Pick<SeccionAspirante, 'slug' | 'menu'>[],
): DestinoContinuar | null {
  if (!existe) {
    const s = secciones.find((x) => x.slug === slugCrea);
    return s ? { slug: s.slug, menu: s.menu, detalle: '', destinos: [idTituloSeccion(s.slug)] } : null;
  }
  const g = resumen.siguiente;
  if (!g) return null;
  const f = g.faltantes[0];
  return { slug: g.slug, menu: g.menu, detalle: f?.etiqueta ?? '', destinos: f ? f.destinos : g.destinos };
}

// ── Datos de la persona ──────────────────────────────────────────────────────

export interface DatoPersona {
  clave: 'nombre' | 'documento' | 'oficina' | 'correo' | 'celular';
  etiqueta: string;
  icono: string;
  /** Texto a mostrar; '' si no hay dato. */
  valor: string;
  /** Qué se muestra cuando `valor` está vacío. */
  siVacio: string;
}

function texto(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).replace(/\s+/g, ' ').trim();
}

/** 3001234567 → '300 123 4567'. Lo que no sea un celular de 10 dígitos se deja como viene. */
export function formatearCelular(v: unknown): string {
  const t = texto(v);
  const d = t.replace(/\D/g, '');
  return d.length === 10 && d === t.replace(/[\s-]/g, '') ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : t;
}

/**
 * Nombre, documento, oficina, correo y celular. Primero lo de la ficha; si la ficha no lo trae,
 * lo de la cuenta (`base`). La oficina es la de la entrevista más reciente (`entrevista.oficina`,
 * la «Oficina más cercana» del formulario v2).
 */
export function datosPersona(
  identidad: { nombre: string; documento: string },
  ficha: FichaAspirante | null,
  base: BaseCuenta | null,
): DatoPersona[] {
  const correo = texto(leerRuta(ficha, 'contacto.email')) || texto(base?.correo);
  const celular = texto(leerRuta(ficha, 'contacto.celular')) || texto(base?.celular);
  return [
    { clave: 'nombre', etiqueta: 'Nombre', icono: 'person', valor: texto(identidad.nombre), siVacio: 'Sin dato' },
    { clave: 'documento', etiqueta: 'Documento', icono: 'badge', valor: texto(identidad.documento), siVacio: 'Sin dato' },
    { clave: 'oficina', etiqueta: 'Oficina', icono: 'store', valor: texto(leerRuta(ficha, 'entrevista.oficina')), siVacio: 'Sin dato' },
    // El formulario público guarda el correo en MAYÚSCULAS: se muestra en minúsculas, que es como se escribe.
    { clave: 'correo', etiqueta: 'Correo', icono: 'mail', valor: correo.toLowerCase(), siVacio: 'Sin dato' },
    { clave: 'celular', etiqueta: 'Celular', icono: 'smartphone', valor: formatearCelular(celular), siVacio: 'Sin dato' },
  ];
}

// ── Adjuntos ─────────────────────────────────────────────────────────────────

export interface AdjuntoGeneral {
  clave: string;
  etiqueta: string;
  /** true = cargado · false = falta · null = no se pudo saber. */
  estado: boolean | null;
  /** Cuenta en el avance (InscripcionCampos) y falta: rojo. Hoja de vida y soportes nunca. */
  enRojo: boolean;
  ayuda: string;
  /** Vista donde se ve. */
  slug: SlugSeccion;
}

export interface ResumenAdjuntos {
  principales: AdjuntoGeneral[];
  /** Un soporte por hijo registrado (mismo orden de ficha.hijos). */
  hijos: AdjuntoGeneral[];
  cargados: number;
  /** Los que faltan (cuenten o no). */
  faltan: number;
  /** De los que faltan, los que cuentan en el avance (en rojo). */
  enRojo: number;
  sinDato: number;
}

/** Un adjunto de la ficha tal como lo resume General. */
export interface AdjuntoDefinido {
  clave: ClaveAdjunto;
  etiqueta: string;
  ayuda: string;
  /** Pregunta de InscripcionCampos; sin ella nunca sale en rojo. */
  pregunta?: string;
  slug: SlugSeccion;
}

/** Los cuatro adjuntos de la ficha. Foto y documento cuentan en el avance; la hoja de vida no. */
export const ADJUNTOS_GENERAL: readonly AdjuntoDefinido[] = [
  { clave: 'foto', etiqueta: 'Foto', ayuda: 'Foto tipo documento.', pregunta: PREGUNTAS_IC.FOTOS.foto, slug: 'documento' },
  {
    clave: 'cedula_frente', etiqueta: 'Documento (frente)', ayuda: 'Cédula u otro documento de identidad, por el frente.',
    pregunta: PREGUNTAS_IC.FOTOS.documentoFrente, slug: 'documento',
  },
  {
    clave: 'cedula_reverso', etiqueta: 'Documento (reverso)', ayuda: 'Cédula u otro documento de identidad, por detrás.',
    pregunta: PREGUNTAS_IC.FOTOS.documentoReverso, slug: 'documento',
  },
  { clave: 'hoja_de_vida', etiqueta: 'Hoja de vida', ayuda: 'Hoja de vida en PDF. No cuenta en el avance.', slug: 'experiencia' },
];

function estadoAdjunto(v: unknown): boolean | null {
  return v === true ? true : v === false ? false : null;
}

function nombreHijo(h: FichaHijo | undefined, i: number): string {
  const n = texto([h?.primer_nombre, h?.primer_apellido].filter(Boolean).join(' ')) || texto(h?.nombre);
  return n ? `Soporte de ${n}` : `Soporte del hijo ${i + 1}`;
}

/** Falta: el estado dice que no, o cuenta y el backend lo da por faltante aunque el estado no se sepa. */
function faltaAdjunto(x: Pick<AdjuntoGeneral, 'estado' | 'enRojo'>): boolean {
  return x.estado === false || (x.enRojo && x.estado !== true);
}

/**
 * Estado de los adjuntos (solo informa: el módulo no sube archivos). Con `formulario`, el rojo de
 * foto y documento lo decide el backend (sus etiquetas en `faltantes`), igual que en las vistas.
 */
export function resumirAdjuntos(
  adjuntos: AdjuntosFicha | null,
  ficha: FichaAspirante | null,
  formulario: FormularioInscripcion | null | undefined,
): ResumenAdjuntos {
  const a = adjuntos;
  const principales: AdjuntoGeneral[] = ADJUNTOS_GENERAL.map((d): AdjuntoGeneral => {
    const enRojo = adjuntoFaltante({ clave: d.clave, etiqueta: d.etiqueta, pregunta: d.pregunta }, a, formulario ?? null);
    return {
      clave: d.clave,
      etiqueta: d.etiqueta,
      estado: estadoAdjunto(a?.[d.clave]),
      enRojo,
      ayuda: enRojo ? AYUDA_ADJUNTO_FALTA : d.ayuda,
      slug: d.slug,
    };
  });
  const listaHijos: FichaHijo[] = ficha && Array.isArray(ficha.hijos) ? ficha.hijos : [];
  const soportes: (boolean | null)[] = a && Array.isArray(a.soportes_hijos) ? a.soportes_hijos : [];
  const n = Math.max(listaHijos.length, soportes.length);
  const hijos: AdjuntoGeneral[] = Array.from({ length: n }, (_, i): AdjuntoGeneral => ({
    clave: `soporte_hijo_${i}`,
    etiqueta: nombreHijo(listaHijos[i], i),
    estado: estadoAdjunto(soportes[i]),
    enRojo: false,
    ayuda: 'Registro civil o documento del hijo. No cuenta en el avance.',
    slug: 'hijos',
  }));
  const todos = [...principales, ...hijos];
  return {
    principales,
    hijos,
    cargados: todos.filter((x) => x.estado === true).length,
    faltan: todos.filter(faltaAdjunto).length,
    enRojo: todos.filter((x) => x.enRojo && x.estado !== true).length,
    sinDato: todos.filter((x) => x.estado === null && !faltaAdjunto(x)).length,
  };
}

/** Ids del DOM para llegar a los adjuntos de una vista: el bloque de los hijos, el de «Documentos» o el título. */
export function destinosAdjuntos(seccion: Pick<SeccionAspirante, 'slug' | 'subsecciones'> | undefined, slug: SlugSeccion): string[] {
  const titulo = idTituloSeccion(slug);
  const conSoportes = seccion?.subsecciones.find((s) => s.repetible?.adjuntoItem === 'soportes_hijos');
  if (conSoportes) return [idSubseccionDom(slug, conSoportes.clave), titulo];
  return [idAdjuntosSeccion(slug), titulo];
}

// ── Al terminar el último paso ───────────────────────────────────────────────

/** Un paso al que todavía le falta algo (para enlazarlo desde el aviso final). */
export interface PasoPendiente {
  slug: SlugSeccion;
  menu: string;
  faltan: number;
}

/**
 * Aviso de General después de guardar el ÚLTIMO paso con «Guardar» (modo propio): si el formulario
 * quedó completo o qué falta y dónde. Los números son los del backend (ya refrescados con la
 * respuesta del PATCH); sin `formulario` no se dice ningún número.
 */
export interface AvisoFinal {
  tono: 'ok' | 'pendiente' | 'falta' | 'info';
  titulo: string;
  detalle: string;
  /** Pasos con preguntas sin contestar, en orden (vacío si está completo o no hay dato). */
  pasos: PasoPendiente[];
}

export function avisoFinal(
  pendiente: boolean,
  global: { faltan: number } | null,
  grupos: readonly Pick<GrupoGeneral, 'slug' | 'menu' | 'faltan'>[],
): AvisoFinal {
  const enRevision = 'Lo que acaba de enviar queda en revisión de la oficina y se sumará al avance cuando lo aprueben.';
  if (!global) {
    return {
      tono: pendiente ? 'pendiente' : 'info',
      titulo: pendiente ? 'Envió el último paso a revisión.' : 'Guardó el último paso.',
      detalle: 'Revise cada paso: lo que falta por contestar se ve en rojo.',
      pasos: [],
    };
  }
  if (global.faltan <= 0) {
    return {
      tono: pendiente ? 'pendiente' : 'ok',
      titulo: 'Terminó: su formulario de inscripción está completo.',
      detalle: pendiente ? enRevision : 'Contestó todas las preguntas del formulario.',
      pasos: [],
    };
  }
  const pasos = grupos
    .filter((g) => (g.faltan ?? 0) > 0)
    .map((g) => ({ slug: g.slug, menu: g.menu, faltan: g.faltan ?? 0 }));
  const cuantas = global.faltan === 1 ? 'falta 1 respuesta' : `faltan ${global.faltan} respuestas`;
  return {
    tono: pendiente ? 'pendiente' : 'falta',
    titulo: `${pendiente ? 'Envió' : 'Guardó'} el último paso, pero todavía ${cuantas}.`,
    detalle: [pendiente ? enRevision : '', pasos.length ? 'Faltan en estos pasos:' : 'Con «Continuar» va a lo que falta.']
      .filter(Boolean)
      .join(' '),
    pasos,
  };
}

// ── Ir al campo ──────────────────────────────────────────────────────────────

let cancelarPendiente: (() => void) | null = null;

/**
 * Después de navegar a una vista, espera a que aparezca en el DOM el primero de `destinos` que
 * exista y lo lleva a la vista (y le da el foco si es un campo). La página General ya no existe
 * para entonces, así que esto no depende de su ciclo de vida: es un sondeo corto con tope.
 *
 * Prefiere el campo: si aparece la subsección o el título pero no el campo, espera un momento
 * más antes de conformarse con el respaldo. Una llamada nueva cancela la anterior. El tope (8 s)
 * cubre la primera carga del chunk de la vista en una conexión lenta.
 */
export function enfocarAlAparecer(destinos: readonly string[], esperaMaxMs = 8000): () => void {
  cancelarPendiente?.();
  if (typeof document === 'undefined' || !destinos.length) return () => undefined;
  let activo = true;
  let temporizador: ReturnType<typeof setTimeout> | null = null;
  const inicio = Date.now();
  let vistoRespaldoEn: number | null = null;

  const cancelar = () => {
    activo = false;
    if (temporizador !== null) clearTimeout(temporizador);
    if (cancelarPendiente === cancelar) cancelarPendiente = null;
  };

  const llevar = (el: HTMLElement, esCampo: boolean) => {
    cancelar();
    el.scrollIntoView({ block: esCampo ? 'center' : 'start', behavior: 'smooth' });
    // Un campo, o un título con tabindex (el bloque «Documentos»), recibe el foco.
    if (esCampo || el.hasAttribute('tabindex')) el.focus({ preventScroll: true });
  };

  const intentar = () => {
    temporizador = null;
    if (!activo) return;
    const ahora = Date.now();
    for (let i = 0; i < destinos.length; i++) {
      const el = document.getElementById(destinos[i]);
      if (!el) continue;
      if (i === 0 || destinos.length === 1) return llevar(el, esCampoDom(el));
      vistoRespaldoEn ??= ahora;
      // Campo y subsección se pintan casi juntos; si el campo no llegó en 400 ms, no va a llegar (oculto).
      if (ahora - vistoRespaldoEn >= 400) return llevar(el, false);
      break;
    }
    if (ahora - inicio >= esperaMaxMs) return cancelar();
    temporizador = setTimeout(intentar, 60);
  };

  cancelarPendiente = cancelar;
  temporizador = setTimeout(intentar, 0);
  return cancelar;
}

function esCampoDom(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'mat-select' || el.getAttribute('role') === 'combobox';
}
