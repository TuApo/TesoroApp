/**
 * Cómo arma el formulario general v2 (Tu-Apo-Web form-vacancies-v2.ts: `normalizar`, `grados`,
 * `tallas`, `ocupacionesHijo`, `opciones('@ANIOS…')`, `opcionesOficina`) las opciones de un catálogo
 * de Parametrización. Funciones puras: las usa CatalogosAspiranteService y se prueban en Node.
 * Mismo valor guardado que el v2: un dato que se llenó allá casa aquí.
 */
import { OpcionCatalogo } from '../models/catalogo.model';
import { GRADO_LABEL, GRADO_ORDEN } from './esquema-v2';
import { normalizarComparable } from './ruta-ficha';

/** Un valor de meta tabla tal como llega de /gestion_catalogos/meta/valores/bulk/. */
export interface ValorMeta {
  activo?: boolean;
  datos?: Record<string, unknown>;
}

interface OpcionOrdenada extends OpcionCatalogo {
  orden: number;
}

function textoDe(v: unknown): string {
  return String(v ?? '').trim();
}

/**
 * `normalizar` del v2: los catálogos no guardan sus opciones con la misma llave (codigo, talla,
 * nombre o valor; descripcion, etiqueta o nombre). Valor = codigo ?? talla ?? nombre ?? valor;
 * etiqueta = descripcion ?? etiqueta ?? nombre ?? valor. Orden: `orden` y luego etiqueta.
 * Sin repetidos (el primero gana), sin vacíos y sin inactivos.
 */
export function normalizarCatalogoV2(items: readonly ValorMeta[] | null | undefined): OpcionCatalogo[] {
  const out: OpcionOrdenada[] = [];
  const vistos = new Set<string>();
  for (const i of items ?? []) {
    if (!i || i.activo === false) continue;
    const d = (i.datos ?? {}) as Record<string, unknown>;
    const valor = textoDe(d['codigo'] ?? d['talla'] ?? d['nombre'] ?? d['valor']);
    if (!valor || vistos.has(valor)) continue;
    vistos.add(valor);
    const etiqueta = textoDe(d['descripcion'] ?? d['etiqueta'] ?? d['nombre'] ?? valor) || valor;
    const n = Number(d['orden'] ?? 9999);
    out.push({ valor, etiqueta, orden: Number.isFinite(n) ? n : 9999 });
  }
  return out
    .sort((a, b) => a.orden - b.orden || a.etiqueta.localeCompare(b.etiqueta, 'es'))
    .map(({ valor, etiqueta }) => ({ valor, etiqueta }));
}

/** '@GRADOS': CATALOGO_NIVELES_ESCOLARIDAD con el nombre que usa la gente; «Sin estudio» primero y «Otros» al final. */
export function gradosV2(escolaridad: readonly OpcionCatalogo[]): OpcionCatalogo[] {
  const rango = (c: string) => {
    const i = GRADO_ORDEN.indexOf(c);
    return i === -1 ? GRADO_ORDEN.length : i;
  };
  return [...escolaridad]
    .sort((a, b) => rango(a.valor) - rango(b.valor) || a.valor.localeCompare(b.valor, 'es'))
    .map((o) => ({ valor: o.valor, etiqueta: GRADO_LABEL[o.valor] ?? o.etiqueta }));
}

/** '@ANIOS' (año actual hacia atrás hasta 1960) y '@ANIOS_ADELANTE' (año actual y los 8 siguientes). */
export function aniosV2(adelante: boolean, hoy: Date = new Date()): OpcionCatalogo[] {
  const anio = hoy.getFullYear();
  const lista = adelante
    ? Array.from({ length: 9 }, (_, i) => String(anio + i))
    : Array.from({ length: anio - 1959 }, (_, i) => String(anio - i));
  return lista.map((a) => ({ valor: a, etiqueta: a }));
}

/**
 * '@TALLA_<PRENDA>': las tallas de DOTACION_TALLA de esa prenda para el sexo (primera letra, M/F);
 * sin sexo, las de los dos sin repetir. Si DOTACION_TALLA no trae nada, `respaldo` (TALLAS_CALZADO
 * para el calzado, TALLA_ROPA para lo demás).
 */
export function tallasV2(
  dotacion: readonly ValorMeta[] | null | undefined,
  prenda: string,
  sexo: unknown,
  respaldo: readonly OpcionCatalogo[],
): OpcionCatalogo[] {
  const s = String(sexo ?? '').toUpperCase().charAt(0);
  const vistas = new Set<string>();
  const propias = (dotacion ?? [])
    .filter((i) => i?.activo !== false)
    .map((i) => (i?.datos ?? {}) as Record<string, unknown>)
    .filter((d) => (!s || d['sexo'] === s) && d['tipo_prenda'] === prenda)
    .sort((a, b) => (Number(a['orden']) || 0) - (Number(b['orden']) || 0))
    .map((d) => ({ valor: String(d['talla']), etiqueta: String(d['talla']) }))
    .filter((o) => !vistas.has(o.valor) && !!vistas.add(o.valor));
  return propias.length ? propias : [...respaldo];
}

/**
 * '@OCUPACION_HIJO': OCUPACIONES válidas para un hijo según su edad (edad_minima / edad_maxima del
 * JSON). Sin edad (aún sin fecha de nacimiento) o sin cota declarada, sin restricción.
 */
export function ocupacionesHijoV2(
  base: readonly OpcionCatalogo[],
  crudo: readonly ValorMeta[] | null | undefined,
  edad: number | null,
): OpcionCatalogo[] {
  if (edad === null) return [...base];
  const num = (x: unknown) => {
    if (x === null || x === undefined || x === '') return null;
    const n = Number(x);
    return Number.isFinite(n) ? n : null;
  };
  const cota = new Map<string, { min: number | null; max: number | null }>();
  for (const i of crudo ?? []) {
    if (i?.activo === false) continue;
    const d = (i?.datos ?? {}) as Record<string, unknown>;
    const cod = textoDe(d['codigo']);
    if (cod) cota.set(cod, { min: num(d['edad_minima']), max: num(d['edad_maxima']) });
  }
  return base.filter((o) => {
    const c = cota.get(o.valor);
    if (!c) return true;
    if (c.min !== null && edad < c.min) return false;
    if (c.max !== null && edad > c.max) return false;
    return true;
  });
}

/** claveOficina del v2 (shared/services/oficinas-seleccion): sin tildes, sin espacios ni símbolos. */
export function claveOficina(v: unknown): string {
  return normalizarComparable(v).replace(/[^A-Z0-9]+/g, '');
}

/**
 * 'OFICINAS': las del catálogo OFICINAS que Selección ofrece (`seleccion` = nombres de las sedes que
 * operan selección). El valor que ya tenga la ficha lo conserva campo-ficha («(registrado)»).
 * Si el catálogo no trae nada, las sedes tal cual.
 */
export function oficinasV2(catalogo: readonly OpcionCatalogo[], seleccion: readonly string[]): OpcionCatalogo[] {
  if (!catalogo.length) return seleccion.map((s) => ({ valor: s, etiqueta: s }));
  const claves = new Set(seleccion.map(claveOficina));
  return catalogo.filter((o) => claves.has(claveOficina(o.valor)));
}
