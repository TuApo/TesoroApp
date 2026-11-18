import { type Genero, generoDe } from './genero-nombres';

/** Clave de la ficha técnica de APOYO en ms-templates. */
export const CLAVE_FICHA_TECNICA = 'ficha-tecnica-trabajador';

/**
 * Fichas técnicas con comentarios de referencias sugeridos y obligatorios: la de APOYO y la de
 * TU ALIANZA (2026-11-11: "que se llene como en APOYO"). Usan los mismos placeholders.
 */
export const CLAVES_FICHA_TECNICA: ReadonlySet<string> = new Set([CLAVE_FICHA_TECNICA, 'ficha-tecnica-alianza']);

export function esFichaTecnica(clave: string | null | undefined): boolean {
  return !!clave && CLAVES_FICHA_TECNICA.has(clave);
}

/**
 * Comentarios de las referencias de la ficha técnica, SUGERIDOS para confirmar al llamar.
 *
 * El generador viejo ponía al azar una frase de REFERENCIAS_A/F (tiempo inventado, género
 * mezclado) y salía impresa sin que nadie la viera. Aquí la frase se arma con lo que la ficha
 * ya trae de cada referencia (parentesco, tiempo que lo conoce, empresa) y una cualidad, pero
 * NO entra al documento hasta que quien llama la confirma (✓) o la corrige: sin confirmar,
 * el comentario se consolida en blanco como antes.
 *
 * Son OBLIGATORIOS (2026-11-03): la ficha no se consolida ni se envía a firmar mientras una
 * referencia con nombre tenga el comentario vacío.
 */

/** Comentario de una referencia en la ficha: `Referenciación Personal 1`, `… Empresa Experiencia Laboral 2`. */
const COMENTARIO = /^Referenciación (Personal|Familiar|Empresa Experiencia Laboral) ([12])$/;

/** Concuerdan con "PERSONA" (femenino) sea quien sea el trabajador. */
const CUALIDADES = [
  'RESPONSABLE', 'HONESTA', 'PUNTUAL', 'TRABAJADORA', 'COLABORADORA', 'CUMPLIDA',
  'RESPETUOSA', 'DEDICADA', 'COMPROMETIDA', 'AMABLE', 'HONRADA', 'TRANQUILA',
] as const;

export interface SugerenciaReferencia {
  /** Expresión del comentario en la ficha (`data-expr`). */
  expr: string;
  /** A quién hay que llamar: nombre de la referencia o de la empresa. */
  nombre: string;
  texto: string;
}

/** Sexo del trabajador en la ficha (`data-expr` de la vista: "Femenino" / "Masculino"). */
export const SEXO_TRABAJADOR = 'Sexo (F - M) | texto_sexo';

/** Parentescos irregulares: raíz -> [masculino, femenino]. */
const IRREGULARES: Record<string, [string, string]> = { PADR: ['PADRE', 'MADRE'], MADR: ['PADRE', 'MADRE'] };

/**
 * Parentesco concordado con el género de la referencia. El Excel viejo lo guardaba con "@"
 * ("HERMAN@", "PRIM@", "ABUELO/ABUEL@", "TI?@" con la tilde perdida): cada palabra con "@" toma
 * la terminación del género; lo que ya viene escrito sin "@" se respeta.
 */
export function concordarParentesco(parentesco: string, genero: Genero): string {
  let p = (parentesco ?? '').trim().toUpperCase()
    .replace(/CUN\?AD/g, 'CUÑAD').replace(/\?/g, '');
  if (!p.includes('@')) return p;
  // "ABUELO/ABUEL@": se queda la variante con "@" (la otra ya trae un género fijo).
  if (p.includes('/')) p = p.split('/').find((x) => x.includes('@'))!.trim();
  return p.replace(/([A-ZÁÉÍÓÚÑ]+?)[AO]?@/g, (_, raiz: string) => {
    const irr = IRREGULARES[raiz];
    if (irr) return genero === 'F' ? irr[1] : irr[0];
    return raiz + (genero === 'F' ? 'A' : 'O');
  }).replace(/@/g, '');
}

/** Referencias con parentesco en las plantillas: ficha técnica y documento de Referenciación. */
const REFERENCIAS_CON_PARENTESCO = ['Personal 1', 'Personal 2', 'Familiar 1', 'Familiar 2'];

/**
 * Parentescos de la vista que vienen con "@" del Excel viejo ("HERMAN@"), ya concordados con el
 * género de cada referencia: expresión -> texto corregido. Vale para la ficha técnica
 * (`Parentesco Referencia Familiar 1`) y para la Referenciación (`REFERENCIACION.Familiar 1
 * Vinculo o Parentesco`). Lo que no trae "@" no se toca.
 */
export function correccionesParentesco(dato: (placeholder: string) => string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of REFERENCIAS_CON_PARENTESCO) {
    const nombre = dato(`Nombre Referencia ${r}`).trim();
    for (const expr of [`Parentesco Referencia ${r}`, `REFERENCIACION.${r} Vinculo o Parentesco`]) {
      const v = dato(expr);
      if (!v.includes('@')) continue;
      const corregido = concordarParentesco(v, generoDe(nombre || v));
      if (corregido && corregido !== v.trim().toUpperCase()) out[expr] = corregido;
    }
  }
  return out;
}

/** "LO CONOCE" / "LA CONOCE" según el sexo del trabajador (por omisión, masculino). */
function pronombre(dato: (placeholder: string) => string): 'LO' | 'LA' {
  const sexo = dato(SEXO_TRABAJADOR).trim().toUpperCase();
  if (sexo.startsWith('F')) return 'LA';
  if (sexo.startsWith('M')) return 'LO';
  const nombre = dato('Primer Nombre').trim();
  return nombre && generoDe(nombre) === 'F' ? 'LA' : 'LO';
}

/** Hash estable: la misma persona ve la misma sugerencia cada vez que abre la ficha. */
function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** "5" -> "5 AÑOS"; "TODA LA VIDA" -> "DE TODA LA VIDA"; lo demás tal cual. */
function tiempoConoce(t: string): string {
  const v = t.replace(/_/g, ' ').trim().toUpperCase();
  if (!v) return '';
  if (/^\d+$/.test(v)) return `HACE ${v} ${v === '1' ? 'AÑO' : 'AÑOS'}`;
  if (/TODA LA VIDA/.test(v)) return 'DE TODA LA VIDA';
  return /^(HACE|DESDE|DE )/.test(v) ? v : `HACE ${v}`;
}

/** Tiempo trabajado de la entrevista ("6 MESES", "1 ANO", "2"): "2" -> "2 AÑOS", ANO -> AÑO. */
function tiempoTrabajado(t: string): string {
  const v = t.replace(/_/g, ' ').trim().toUpperCase().replace(/\bANO(S?)\b/g, 'AÑO$1');
  if (!v || /^0+$/.test(v)) return '';
  if (/^\d+$/.test(v)) return `${v} ${v === '1' ? 'AÑO' : 'AÑOS'}`;
  return v.replace(/^DURANTE\s+/, '');
}

/**
 * Sugerencias para los comentarios VACÍOS cuya referencia tiene nombre (sin referencia no
 * hay a quién llamar). `dato(placeholder)` devuelve lo que la ficha muestra en ese campo.
 */
export function sugerenciasReferencias(
  vacios: Iterable<string>,
  dato: (placeholder: string) => string,
  semilla: string,
): SugerenciaReferencia[] {
  const out: SugerenciaReferencia[] = [];
  for (const expr of vacios) {
    const m = COMENTARIO.exec(expr);
    if (!m) continue;
    const [, bloque, n] = m;
    const cualidad = CUALIDADES[hash(`${semilla}|${expr}`) % CUALIDADES.length];
    if (bloque === 'Empresa Experiencia Laboral') {
      const empresa = dato(`Nombre Empresa Experiencia Laboral ${n}`).trim();
      if (!empresa) continue;
      // Estructura pedida (2026-11-12, 2.ª vuelta): "{CARGO}, TRABAJÓ {TIEMPO}, MOTIVO DE RETIRO: {MOTIVO}".
      // Sin la empresa (la ficha ya la imprime en el rótulo del comentario) ni cualidades. Sin dato,
      // la parte se omite; sin ninguno, queda la confirmación de la vinculación para llamar igual.
      const cargo = dato(`Cargo del Trabajador #${n}`).trim().toUpperCase();
      const tiempo = tiempoTrabajado(dato(`Tiempo Laborado #${n}`));
      const motivo = dato(`Motivo Retiro #${n}`).trim().toUpperCase();
      const partes = [cargo, tiempo && `TRABAJÓ ${tiempo}`, motivo && `MOTIVO DE RETIRO: ${motivo}`].filter(Boolean);
      out.push({ expr, nombre: empresa, texto: partes.length ? partes.join(', ') : 'CONFIRMA LA VINCULACIÓN LABORAL' });
      continue;
    }
    const nombre = dato(`Nombre Referencia ${bloque} ${n}`).trim();
    if (!nombre) continue;
    // Género de la referencia por su nombre (IA, ver genero-nombres.ts) y del trabajador por su sexo.
    const genero = generoDe(nombre);
    const parentesco = concordarParentesco(dato(`Parentesco Referencia ${bloque} ${n}`), genero)
      || (bloque === 'Personal' ? (genero === 'F' ? 'AMIGA' : 'AMIGO') : '');
    const tiempo = tiempoConoce(dato(`Tiempo Conoce Referencia ${bloque} ${n}`));
    const lo = pronombre(dato);
    // Estructura pedida (2026-11-12), igual en Apoyo y Tu Alianza:
    // "{PARENTESCO}, LO CONOCE {TIEMPO}, LO REFIERE COMO UNA PERSONA {CUALIDAD}".
    const partes = [parentesco, tiempo && `${lo} CONOCE ${tiempo}`, `${lo} REFIERE COMO UNA PERSONA ${cualidad}`];
    out.push({ expr, nombre, texto: partes.filter(Boolean).join(', ') });
  }
  return out;
}

/** Referencia como la guarda ms-hr (`candidatos/by-document/{doc}?full=1` → `referencias[]`). */
export interface ReferenciaPersona {
  id?: number | null;
  tipo?: string | null;
  nombre?: string | null;
  parentesco?: string | null;
  tiempo_conoce?: string | null;
}

/** Experiencia laboral como la guarda ms-hr (mismo endpoint → `experiencias[]`). */
export interface ExperienciaPersona {
  id?: number | null;
  empresa?: string | null;
  cargo?: string | null;
  tiempo_trabajado?: string | null;
  motivo_retiro?: string | null;
}

/** Lo de la persona en ms-hr que completa los comentarios de las referencias. */
export interface DatosPersonaReferencias {
  referencias?: readonly ReferenciaPersona[] | null;
  experiencias?: readonly ExperienciaPersona[] | null;
}

const lleno = (v: unknown) => (String(v ?? '').trim() ? 1 : 0);

/**
 * Nombre comparable entre la ficha y ms-hr: sin tildes, mayúsculas y solo letras y números
 * ("Flores La Sabana S.A.S" = "FLORES LA SABANA SAS", "MAIKOL  VERGARA" = "maikol vergara").
 */
function comparable(s: string | null | undefined): string {
  return (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9Ñ]/g, '');
}

/**
 * La referencia de la persona que la ficha muestra en ese bloque, por su NOMBRE (el de la ficha
 * sale de esa misma fila de ms-hr). Sin nombre que case no se adivina por posición: el
 * parentesco de otra persona sería peor que ninguno. Con duplicados (filas del Excel viejo y del
 * formulario con el mismo nombre) gana la que trae más datos.
 */
function referenciaDe(refs: readonly ReferenciaPersona[], bloque: string, nombre: string): ReferenciaPersona | null {
  const clave = comparable(nombre);
  if (!clave) return null;
  const base = bloque.toUpperCase();
  return refs
    .filter((r) => String(r?.tipo ?? '').trim().toUpperCase().startsWith(base) && comparable(r?.nombre) === clave)
    .sort((a, b) => (lleno(b.parentesco) + lleno(b.tiempo_conoce)) - (lleno(a.parentesco) + lleno(a.tiempo_conoce)))[0] ?? null;
}

/** La experiencia de la persona con el nombre de empresa que muestra la ficha (mismo criterio). */
function experienciaDe(exps: readonly ExperienciaPersona[], empresa: string): ExperienciaPersona | null {
  const clave = comparable(empresa);
  if (!clave) return null;
  return exps
    .filter((e) => comparable(e?.empresa) === clave)
    .sort((a, b) => (lleno(b.tiempo_trabajado) + lleno(b.motivo_retiro)) - (lleno(a.tiempo_trabajado) + lleno(a.motivo_retiro)))[0] ?? null;
}

const DATO_REFERENCIA = /^(Parentesco|Tiempo Conoce) Referencia (Personal|Familiar) ([12])$/;
const DATO_EXPERIENCIA = /^(Cargo del Trabajador|Tiempo Laborado|Motivo Retiro) #([12])$/;

/**
 * `dato` de la ficha con lo que el comentario de cada referencia necesita y la ficha no muestra,
 * tomado de la persona (ms-hr): parentesco y tiempo de conocerlo (personales y familiares), y
 * cargo, tiempo trabajado y motivo de retiro (empresas). La frase no puede depender de esas celdas: la
 * ficha de Tu Alianza nunca tuvo las de parentesco/tiempo y la de Apoyo las quitó el 2026-11-10
 * ("que solo se apegue a lo que posee la imagen"), y sin ellas el comentario salía incompleto. Lo
 * que la ficha sí muestra (o se escribió a mano) manda. Como en el documento (V48), un familiar
 * sin tiempo se conoce "DE TODA LA VIDA".
 */
export function conDatosDeReferencias(
  dato: (placeholder: string) => string,
  persona: DatosPersonaReferencias | null | undefined,
): (placeholder: string) => string {
  const refs = Array.isArray(persona?.referencias) ? persona!.referencias! : [];
  const exps = Array.isArray(persona?.experiencias) ? persona!.experiencias! : [];
  if (!refs.length && !exps.length) return dato;
  return (p) => {
    const v = dato(p);
    if (v.trim()) return v;
    const e = DATO_EXPERIENCIA.exec(p);
    if (e) {
      const x = experienciaDe(exps, dato(`Nombre Empresa Experiencia Laboral ${e[2]}`));
      if (!x) return v;
      const campo = { 'Cargo del Trabajador': x.cargo, 'Tiempo Laborado': x.tiempo_trabajado, 'Motivo Retiro': x.motivo_retiro }[e[1]];
      return String(campo ?? '').trim();
    }
    const m = DATO_REFERENCIA.exec(p);
    if (!m) return v;
    const [, campo, bloque, n] = m;
    const r = referenciaDe(refs, bloque, dato(`Nombre Referencia ${bloque} ${n}`));
    if (!r) return v;
    if (campo === 'Parentesco') return String(r.parentesco ?? '').trim();
    const t = String(r.tiempo_conoce ?? '').trim();
    if (bloque === 'Familiar' && (!t || /TODA/i.test(t))) return 'TODA LA VIDA';
    return t;
  };
}

/**
 * Comentarios obligatorios que faltan en la ficha, leídos del HTML de su vista
 * (`span.ph-edit[data-expr]`) más lo diligenciado en el borrador, con su sugerencia.
 */
export function comentariosPendientes(
  html: string,
  borrador: Record<string, string>,
  semilla: string,
  persona?: DatosPersonaReferencias | null,
): SugerenciaReferencia[] {
  const datos = datosDeVista(html, borrador);
  const vacios = [...datos].filter(([, v]) => !v).map(([e]) => e);
  return sugerenciasReferencias(vacios, conDatosDeReferencias((p) => datos.get(p) ?? '', persona), semilla);
}

/**
 * Nombres cuyo género necesita la sugerencia: las referencias personales y familiares y, si la
 * ficha no trae el sexo, el trabajador. Se le piden a la IA antes de sugerir (genero-nombres.ts).
 */
export function nombresParaGenero(dato: (placeholder: string) => string): string[] {
  const refs = REFERENCIAS_CON_PARENTESCO.map((r) => dato(`Nombre Referencia ${r}`));
  if (!dato(SEXO_TRABAJADOR).trim()) refs.push(dato('Primer Nombre'));
  return refs.map((n) => n.trim()).filter(Boolean);
}

/** Lo que muestra la vista en cada `span.ph-edit[data-expr]`, con lo diligenciado en el borrador encima. */
export function datosDeVista(html: string, borrador: Record<string, string>): Map<string, string> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const datos = new Map<string, string>();
  for (const s of Array.from(doc.querySelectorAll<HTMLElement>('span.ph-edit[data-expr]'))) {
    const expr = s.dataset['expr'] ?? '';
    const v = (s.textContent ?? '').replace(/\u00a0/g, ' ').trim();
    if (!datos.get(expr)) datos.set(expr, v);
  }
  for (const [expr, v] of Object.entries(borrador)) if (datos.has(expr) && v?.trim()) datos.set(expr, v.trim());
  return datos;
}
