import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';

import { environment } from '@/environments/environment';
import { CODIGOS_CATALOGO_V2, CatalogoCampo, ClaveCatalogo, EstadoCatalogos, OpcionCatalogo } from '../models/catalogo.model';
import {
  ValorMeta, aniosV2, gradosV2, normalizarCatalogoV2, ocupacionesHijoV2, oficinasV2, tallasV2,
} from '../utils/catalogos-v2';
import { edadCumplida, normalizarComparable } from '../utils/ruta-ficha';
import { TITULOS_COLOMBIA, esGradoOtros, tituloFijoDelGrado } from '../../hiring/components/form-entrevista/grado-escolaridad.util';

/**
 * Catálogos del módulo Aspirante: se cargan UNA vez por sesión de la app y quedan en memoria.
 *
 * Por qué así: el gateway limita los catálogos en lote a 10 req/s por IP, y en una oficina
 * varias personas comparten IP. Todo sale en dos peticiones:
 *   1. GET /gestion_catalogos/meta/valores/bulk/?tablas=A,B,... (todas las tablas de una vez);
 *   2. GET /gestion_admin/sedes/public/?seleccion=1 (oficinas; respaldo fijo si falla).
 * Departamentos y municipios salen de colombia.json empaquetado (import dinámico, sin HTTP).
 * El offline interceptor guarda las dos respuestas, así que sin conexión también hay listas.
 *
 * Dos formas de pedir un catálogo en `CampoFicha.catalogo` / `opcionesPara(clave, padres)`:
 *   · por CÓDIGO del esquema v2 (MAYÚSCULAS): 'OCUPACIONES', 'BILLETERA', 'TIPO_VIA', 'OFICINAS',
 *     '@GRADOS', '@TALLA_CAMISA', '@ANIOS', '@OCUPACION_HIJO'… Se arman como en el formulario
 *     general v2 (utils/catalogos-v2.ts): el valor que se guarda es el mismo de allá. Los códigos de
 *     CODIGOS_CATALOGO_V2 van en la carga inicial; uno que no esté se pide aparte la primera vez que
 *     se usa (todas las que falten en UNA petición) y queda en caché. `asegurar([...])` lo adelanta.
 *   · por clave del módulo (minúsculas, ClaveCatalogo): las listas del registro viejo
 *     (Tu-Apo-Web forms-test-contratation CATALOG_CONFIG), más 'departamentos' y 'municipios'.
 * Departamentos y municipios son los mismos en los dos casos (colombia.json).
 */

interface DepartamentoColombia {
  departamento: string;
  ciudades: string[];
}

interface Talla {
  sexo: string;
  prenda: string;
  talla: string;
  orden: number;
}

interface OcupacionHijo extends OpcionCatalogo {
  edadMin: number | null;
  edadMax: number | null;
  orden: number;
}

/** Tabla meta → cómo se arma cada opción. `valor` es lo que se guarda (igual que el formulario público). */
const TABLAS_META: Partial<Record<ClaveCatalogo, { tabla: string; valor: string[]; etiqueta: string[] }>> = {
  tipos_documento: { tabla: 'TIPOS_IDENTIFICACION', valor: ['codigo'], etiqueta: ['descripcion', 'codigo'] },
  sexo: { tabla: 'SEXO', valor: ['codigo'], etiqueta: ['descripcion', 'codigo'] },
  rh: { tabla: 'RH', valor: ['nombre'], etiqueta: ['nombre'] },
  estado_civil: { tabla: 'ESTADOS_CIVILES', valor: ['codigo'], etiqueta: ['descripcion', 'codigo'] },
  mano_dominante: { tabla: 'DOMINANCIA_MANUAL', valor: ['codigo'], etiqueta: ['descripcion', 'codigo'] },
  parentesco: { tabla: 'PARENTESCOS_FAMILIARES', valor: ['codigo'], etiqueta: ['descripcion', 'nombre', 'codigo'] },
  tipos_doc_dependiente: { tabla: 'TIPOS_DOC_DEPENDIENTE', valor: ['codigo'], etiqueta: ['descripcion', 'nombre', 'codigo'] },
  ocupacion: { tabla: 'OCUPACIONES', valor: ['codigo'], etiqueta: ['descripcion', 'codigo'] },
  estudios: { tabla: 'ESTUDIOS', valor: ['codigo'], etiqueta: ['descripcion', 'codigo'] },
  servicios: { tabla: 'CATALOGO_SERVICIOS', valor: ['codigo'], etiqueta: ['descripcion', 'codigo'] },
  como_se_entero: { tabla: 'CATALOGO_MARKETING', valor: ['codigo'], etiqueta: ['descripcion', 'codigo'] },
  con_quien_vive: { tabla: 'CATALOGO_CON_QUIEN_VIVE', valor: ['codigo'], etiqueta: ['descripcion', 'codigo'] },
  personas_a_cargo: { tabla: 'CATALOGO_PERSONAS_ACARGO', valor: ['codigo'], etiqueta: ['descripcion', 'codigo'] },
  tipos_vivienda: { tabla: 'CATALOGO_TIPOS_VIVIENDA', valor: ['codigo'], etiqueta: ['descripcion', 'codigo'] },
  caracteristicas_vivienda: { tabla: 'CATALOGO_CARACTERISTICAS_VIVIENDA', valor: ['codigo'], etiqueta: ['descripcion', 'codigo'] },
  areas_experiencia: { tabla: 'AREAS_EXPERIENCIA', valor: ['codigo'], etiqueta: ['descripcion', 'codigo'] },
  tiempo_experiencia: { tabla: 'TIEMPO_EXPERIENCIA', valor: ['nombre'], etiqueta: ['nombre'] },
  expectativas_vida: { tabla: 'EXPECTATIVAS_VIDA', valor: ['codigo'], etiqueta: ['descripcion', 'codigo'] },
  tiempo_en_zona: { tabla: 'HACE_CUENTO_ZONA', valor: ['nombre'], etiqueta: ['nombre'] },
  cuidador_hijos: { tabla: 'CUIDADOR_HIJOS', valor: ['nombre'], etiqueta: ['nombre'] },
};

/** Tablas que se piden aparte de TABLAS_META (catálogos con lógica propia). */
const TABLA_ESCOLARIDAD = 'CATALOGO_NIVELES_ESCOLARIDAD';
const TABLA_TALLAS = 'DOTACION_TALLA';
const TABLA_OCUPACIONES = 'OCUPACIONES';

const TODAS_LAS_TABLAS = Array.from(
  new Set([
    ...Object.values(TABLAS_META).map((t) => t!.tabla), TABLA_ESCOLARIDAD, TABLA_TALLAS, TABLA_OCUPACIONES,
    ...CODIGOS_CATALOGO_V2,
  ]),
);

/** Un código del esquema v2 (MAYÚSCULAS, dígitos, '_' o '@'); las claves del módulo van en minúsculas. */
export function esCodigoV2(clave: unknown): clave is Uppercase<string> {
  return typeof clave === 'string' && /^@?[A-Z0-9_]+$/.test(clave);
}

/** Respaldo de las tallas cuando DOTACION_TALLA no trae nada (como el v2). */
const RESPALDO_TALLA: Readonly<Record<string, string>> = { CALZADO: 'TALLAS_CALZADO' };
const RESPALDO_TALLA_ROPA = 'TALLA_ROPA';

/** RF-014/016 del formulario público: el grado se ve con nombre y «Sin estudio» va primero. */
const ETIQUETA_GRADO: Record<string, string> = {
  'SIN ESTUDIOS': 'Sin estudio', '1': 'Primero', '2': 'Segundo', '3': 'Tercero', '4': 'Cuarto', '5': 'Quinto',
  '6': 'Sexto', '7': 'Séptimo', '8': 'Octavo', '9': 'Noveno', '10': 'Décimo', '11': 'Undécimo', OTROS: 'Otros',
};
const ORDEN_GRADO = ['SIN ESTUDIOS', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', 'OTROS'];

const PRENDA_POR_CLAVE: Partial<Record<ClaveCatalogo, string>> = {
  talla_camisa: 'CAMISA',
  talla_pantalon: 'PANTALON',
  talla_chaqueta: 'CHAQUETA',
  talla_calzado: 'CALZADO',
};

/**
 * Sedes que no se ofrecen al aspirante (mismo criterio que el portal: OficinasSeleccionService
 * de Tu-Apo-Web): ANDES y MONTE_VERDE no operan selección; PRINCIPAL no tiene numeración de contratos.
 */
const OFICINAS_EXCLUIDAS = new Set(['ANDES', 'MONTEVERDE', 'PRINCIPAL']);
/** Respaldo si el endpoint de sedes falla (la lista fija del portal). */
const OFICINAS_RESPALDO: readonly string[] = [
  'ADMINISTRATIVOS', 'BOSA', 'CARTAGENITA', 'FACA_PRIMERA', 'FACA_PRINCIPAL', 'FONTIBÓN', 'FORANEOS', 'FUNZA',
  'MADRID', 'ROSAL', 'SOACHA', 'SOTAQUIRA', 'SUBA', 'TOCANCIPÁ', 'USME', 'VIRTUAL', 'ZIPAQUIRÁ',
];

function op(valor: string, etiqueta = valor): OpcionCatalogo {
  return { valor, etiqueta };
}

const ESTATICOS: Partial<Record<ClaveCatalogo, readonly OpcionCatalogo[]>> = {
  si_no: [op('SI', 'Sí'), op('NO', 'No')],
  estado_padre: [op('VIVE'), op('NO VIVE'), op('NO LO CONOCE')],
  motivo_retiro: [op('VOLUNTARIO'), op('TERMINACION DE CONTRATO', 'TERMINACIÓN DE CONTRATO'), op('ABANDONO DE CARGO')],
  nivel_superior: [
    op('TÉCNICO', 'Técnico'), op('TECNÓLOGO', 'Tecnólogo'), op('PROFESIONAL', 'Profesional'),
    op('ESPECIALIZACIÓN', 'Especialización'), op('MAESTRÍA', 'Maestría'), op('DOCTORADO', 'Doctorado'),
    op('CURSO / DIPLOMADO', 'Curso / Diplomado'), op('CERTIFICACIÓN', 'Certificación'), op('OTRO', 'Otro'),
  ],
  dominios_correo: [
    'GMAIL.COM', 'HOTMAIL.COM', 'YAHOO.COM', 'ICLOUD.COM', 'OUTLOOK.COM', 'OUTLOOK.ES', 'MAIL.COM', 'YAHOO.COM.CO',
    'UNICARTAGENA.EDU.CO', 'CUN.EDU.CO', 'MISENA.EDU.CO', 'UNIGUAJIRA.EDU.CO', 'UNILLANOS.EDU.CO',
    'UCUNDINAMARCA.EDU.CO', 'UNCUNDINAMARCA.EDU.CO', 'USANTOTOMAS.EDU.CO', 'UNAL.EDU.CO', 'UNICAUCA.EDU.CO',
    'UNIMILITAR.EDU.CO', 'HOTMAIL.COM.CO', 'HOTMAIL.COM.AR', 'LASVILLAS.EMAIL', 'YAHOO.ES',
  ].sort().map((d) => op(d)),
  numero_1_8: ['1', '2', '3', '4', '5', '6', '7', '8'].map((n) => op(n)),
};

const COLLATOR = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
const ESPERA_MS = 15_000;

function primerTexto(datos: Record<string, unknown>, claves: string[]): string {
  for (const k of claves) {
    const v = datos[k];
    if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
  }
  return '';
}

function numeroONulo(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function claveOficina(v: unknown): string {
  return normalizarComparable(v).replace(/[^A-Z0-9]+/g, '');
}

@Injectable({ providedIn: 'root' })
export class CatalogosAspiranteService {
  private readonly http = inject(HttpClient);
  private readonly api = String(environment.apiUrl || '').replace(/\/+$/, '');

  private readonly _estado = signal<EstadoCatalogos>('inicial');
  /** 'inicial' | 'cargando' | 'listo' | 'error' (error = no llegaron los catálogos meta; hay reintento). */
  readonly estado = this._estado.asReadonly();
  readonly listo = computed(() => this._estado() === 'listo');

  private readonly _meta = signal<Record<string, ValorMeta[]>>({});
  private readonly _oficinas = signal<string[]>([...OFICINAS_RESPALDO]);
  private readonly _territorio = signal<DepartamentoColombia[]>([]);
  private carga: Promise<void> | null = null;

  /** Códigos v2 ya pedidos (o en camino) fuera de la carga inicial. */
  private readonly pedidosV2 = new Set<string>();
  private colaV2: Set<string> | null = null;
  /** Listas v2 ya armadas; se vacía cuando llega algo nuevo de meta u oficinas. */
  private cacheV2 = new Map<string, readonly OpcionCatalogo[]>();
  private cacheV2Fuentes: [unknown, unknown] = [null, null];

  /** Listas ya armadas a partir de lo cargado (se recalculan solo cuando llega algo nuevo). */
  private readonly listas = computed(() => {
    const meta = this._meta();
    const out: Partial<Record<ClaveCatalogo, OpcionCatalogo[]>> = {};
    for (const [clave, def] of Object.entries(TABLAS_META) as [ClaveCatalogo, NonNullable<(typeof TABLAS_META)[ClaveCatalogo]>][]) {
      out[clave] = this.armarLista(meta[def.tabla] ?? [], def.valor, def.etiqueta);
    }
    // Escolaridad: valor = código del catálogo, etiqueta legible, orden fijo.
    const grados = this.armarLista(meta[TABLA_ESCOLARIDAD] ?? [], ['codigo'], ['codigo']);
    const rank = (c: string) => {
      const i = ORDEN_GRADO.indexOf(normalizarComparable(c));
      return i === -1 ? ORDEN_GRADO.length : i;
    };
    out.escolaridad = grados
      .sort((a, b) => rank(a.valor) - rank(b.valor) || COLLATOR.compare(a.valor, b.valor))
      .map((o) => op(o.valor, ETIQUETA_GRADO[normalizarComparable(o.valor)] ?? o.etiqueta));
    out.oficinas = this._oficinas().map((o) => op(o));
    out.departamentos = this._territorio()
      .map((d) => op(d.departamento))
      .sort((a, b) => COLLATOR.compare(a.etiqueta, b.etiqueta));
    return out;
  });

  private readonly tallas = computed<Talla[]>(() =>
    (this._meta()[TABLA_TALLAS] ?? [])
      .filter((i) => i?.activo !== false)
      .map((i) => i?.datos ?? {})
      .map((d) => ({
        sexo: normalizarComparable(d['sexo']),
        prenda: normalizarComparable(d['tipo_prenda']),
        talla: String(d['talla'] ?? '').trim(),
        orden: Number(d['orden'] ?? 0) || 0,
      }))
      .filter((t) => t.talla),
  );

  private readonly ocupacionesHijo = computed<OcupacionHijo[]>(() => {
    const vistos = new Set<string>();
    return (this._meta()[TABLA_OCUPACIONES] ?? [])
      .filter((i) => i?.activo !== false)
      .map((i) => i?.datos ?? {})
      .map((d) => ({
        valor: String(d['codigo'] ?? '').trim(),
        etiqueta: primerTexto(d, ['descripcion', 'codigo']),
        edadMin: numeroONulo(d['edad_minima']),
        edadMax: numeroONulo(d['edad_maxima']),
        orden: Number(d['orden'] ?? 0) || 0,
      }))
      .filter((o) => o.valor && !vistos.has(o.valor) && !!vistos.add(o.valor))
      .sort((a, b) => a.orden - b.orden || COLLATOR.compare(a.etiqueta, b.etiqueta));
  });

  private readonly municipiosPorDepto = computed(() => {
    const m = new Map<string, OpcionCatalogo[]>();
    for (const d of this._territorio()) {
      m.set(
        normalizarComparable(d.departamento),
        [...(d.ciudades ?? [])].sort((a, b) => COLLATOR.compare(a, b)).map((c) => op(c)),
      );
    }
    return m;
  });

  /**
   * Carga todo una sola vez. Idempotente: varias vistas pueden llamarla a la vez. Nunca lanza;
   * si los catálogos meta no llegan queda en 'error' y `cargar()` vuelve a intentar.
   */
  cargar(): Promise<void> {
    if (this._estado() === 'listo') return Promise.resolve();
    if (!this.carga) {
      this._estado.set('cargando');
      this.carga = Promise.all([this.cargarMeta(), this.cargarOficinas(), this.cargarTerritorio()]).then(([metaOk]) => {
        this._estado.set(metaOk ? 'listo' : 'error');
        if (!metaOk) this.carga = null;
      });
    }
    return this.carga;
  }

  /**
   * Opciones de un catálogo. `padres` = valores de `CampoFicha.dependeDe`, en orden:
   *   municipios → [departamento] · talla_* → [sexo] · ocupacion_hijo → [fecha de nacimiento].
   * Lee señales: dentro de un computed se actualiza solo cuando llegan los datos.
   */
  opcionesPara(clave: CatalogoCampo, padres: readonly unknown[] = []): readonly OpcionCatalogo[] {
    if (esCodigoV2(clave)) return this.opcionesV2(clave, padres);
    return this.opcionesModulo(clave as ClaveCatalogo, padres);
  }

  /**
   * Pide ya (una sola petición) los códigos v2 que aún no estén cargados ni pedidos. Nunca lanza.
   * No hace falta llamarlo para los de CODIGOS_CATALOGO_V2 (van en `cargar()`).
   */
  asegurar(codigos: readonly string[]): Promise<void> {
    const meta = this._meta();
    const faltan = codigos.filter((c) => esCodigoV2(c) && !c.startsWith('@') && !(c in meta) && !this.pedidosV2.has(c));
    if (!faltan.length) return Promise.resolve();
    faltan.forEach((c) => this.pedidosV2.add(c));
    return this.cargarMeta(faltan).then(() => undefined);
  }

  /** Etiqueta legible de un valor guardado (para vistas de resumen). Devuelve el valor si no lo encuentra. */
  etiquetaDe(clave: CatalogoCampo, valor: unknown, padres: readonly unknown[] = []): string {
    const v = normalizarComparable(valor);
    if (!v) return '';
    const o = this.opcionesPara(clave, padres).find((x) => normalizarComparable(x.valor) === v);
    return o?.etiqueta ?? String(valor ?? '');
  }

  // ───────────────────────────── Códigos del esquema v2 ─────────────────────────────

  private opcionesV2(codigo: string, padres: readonly unknown[]): readonly OpcionCatalogo[] {
    const meta = this._meta();
    const oficinas = this._oficinas();
    if (this.cacheV2Fuentes[0] !== meta || this.cacheV2Fuentes[1] !== oficinas) {
      this.cacheV2 = new Map();
      this.cacheV2Fuentes = [meta, oficinas];
    }
    const lista = (tabla: string) => this.enCache(`meta:${tabla}`, () => normalizarCatalogoV2(meta[tabla]));

    if (codigo === '@ANIOS' || codigo === '@ANIOS_ADELANTE') {
      const anio = new Date().getFullYear();
      return this.enCache(`${codigo}:${anio}`, () => aniosV2(codigo === '@ANIOS_ADELANTE'));
    }
    if (codigo === '@GRADOS') return this.enCache(codigo, () => gradosV2(lista(TABLA_ESCOLARIDAD)));
    if (codigo === '@TITULOS') {
      // Título obtenido (11-28): con un grado de colegio, solo el que impone el grado; con «Otros»,
      // los títulos de Colombia; con «Sin estudio» o sin grado, nada. padres[0] = grado.
      const fijo = tituloFijoDelGrado(padres[0]);
      if (fijo) return this.enCache(`${codigo}:${fijo.valor}`, () => [{ valor: fijo.valor, etiqueta: fijo.etiqueta }]);
      return esGradoOtros(padres[0]) ? TITULOS_COLOMBIA : [];
    }
    if (codigo.startsWith('@TALLA_')) {
      const prenda = codigo.slice('@TALLA_'.length);
      const sexo = String(padres[0] ?? '').toUpperCase().charAt(0);
      const respaldo = RESPALDO_TALLA[prenda] ?? RESPALDO_TALLA_ROPA;
      return this.enCache(`${codigo}:${sexo}`, () => tallasV2(meta[TABLA_TALLAS], prenda, sexo, lista(respaldo)));
    }
    if (codigo === '@OCUPACION_HIJO') {
      const edad = edadCumplida(padres[0]);
      return this.enCache(`${codigo}:${edad ?? ''}`, () => ocupacionesHijoV2(lista(TABLA_OCUPACIONES), meta[TABLA_OCUPACIONES], edad));
    }
    if (codigo.startsWith('@')) return [];
    if (!(codigo in meta)) this.pedirDespues(codigo);
    if (codigo === 'OFICINAS') return this.enCache(codigo, () => oficinasV2(lista('OFICINAS'), oficinas));
    return lista(codigo);
  }

  private enCache(clave: string, armar: () => readonly OpcionCatalogo[]): readonly OpcionCatalogo[] {
    let l = this.cacheV2.get(clave);
    if (!l) {
      l = armar();
      this.cacheV2.set(clave, l);
    }
    return l;
  }

  /**
   * Un código v2 que no vino en la carga inicial: se junta con los demás que se pidan en el mismo
   * ciclo y se piden en UNA petición, fuera del contexto reactivo (lo llama un computed).
   */
  private pedirDespues(codigo: string): void {
    // Solo con la carga inicial lista: antes, el código puede venir en ella; tras un error, el
    // reintento lo hace la persona («Reintentar»), no cada pulsación.
    if (this.pedidosV2.has(codigo) || this._estado() !== 'listo') return;
    this.pedidosV2.add(codigo);
    if (!this.colaV2) {
      this.colaV2 = new Set();
      queueMicrotask(() => {
        const codigos = [...(this.colaV2 ?? [])];
        this.colaV2 = null;
        if (codigos.length) void this.cargarMeta(codigos);
      });
    }
    this.colaV2.add(codigo);
  }

  // ───────────────────────────── Claves del módulo ─────────────────────────────

  private opcionesModulo(clave: ClaveCatalogo, padres: readonly unknown[]): readonly OpcionCatalogo[] {
    const estatico = ESTATICOS[clave];
    if (estatico) return estatico;
    if (clave === 'municipios') {
      const depto = normalizarComparable(padres[0]);
      return depto ? (this.municipiosPorDepto().get(depto) ?? []) : [];
    }
    const prenda = PRENDA_POR_CLAVE[clave];
    if (prenda) {
      const sexo = normalizarComparable(padres[0]);
      if (!sexo) return [];
      return this.tallas()
        .filter((t) => t.prenda === prenda && (t.sexo === sexo || t.sexo === ''))
        .sort((a, b) => a.orden - b.orden)
        .map((t) => op(t.talla))
        .filter((o, i, arr) => arr.findIndex((x) => x.valor === o.valor) === i);
    }
    if (clave === 'ocupacion_hijo') {
      const edad = edadCumplida(padres[0]);
      const todas = this.ocupacionesHijo();
      const filtradas = edad === null ? todas : todas.filter((o) => (o.edadMin === null || edad >= o.edadMin) && (o.edadMax === null || edad <= o.edadMax));
      return filtradas.map((o) => op(o.valor, o.etiqueta));
    }
    return this.listas()[clave] ?? [];
  }

  // ───────────────────────────── Carga ─────────────────────────────

  /**
   * Una petición en lote. Lo que llega se SUMA a lo ya cargado; un código pedido que no vuelve
   * queda como lista vacía (no se vuelve a pedir en esta sesión).
   */
  private async cargarMeta(tablas: readonly string[] = TODAS_LAS_TABLAS): Promise<boolean> {
    try {
      const params = new HttpParams().set('tablas', tablas.join(',')).set('activo', 'true');
      const resp = await firstValueFrom(
        this.http
          .get<{ results?: Record<string, ValorMeta[]> }>(`${this.api}/gestion_catalogos/meta/valores/bulk/`, { params })
          .pipe(timeout(ESPERA_MS)),
      );
      const results = resp?.results && typeof resp.results === 'object' ? resp.results : {};
      const nuevo: Record<string, ValorMeta[]> = { ...this._meta() };
      for (const t of tablas) nuevo[t] = Array.isArray(results[t]) ? results[t] : (nuevo[t] ?? []);
      for (const [t, v] of Object.entries(results)) if (Array.isArray(v)) nuevo[t] = v;
      this._meta.set(nuevo);
      return Object.keys(results).length > 0;
    } catch (e) {
      // Un código pedido aparte que falló se puede volver a pedir más tarde.
      if (tablas !== TODAS_LAS_TABLAS) tablas.forEach((t) => this.pedidosV2.delete(t));
      console.warn('[aspirante] no se pudieron cargar los catálogos:', (e as { status?: number })?.status ?? e);
      return false;
    }
  }

  private async cargarOficinas(): Promise<void> {
    try {
      const data = await firstValueFrom(
        this.http.get<unknown>(`${this.api}/gestion_admin/sedes/public/`, { params: { seleccion: '1' } }).pipe(timeout(ESPERA_MS)),
      );
      const lista = Array.isArray(data) ? data : Array.isArray((data as { results?: unknown })?.results) ? (data as { results: unknown[] }).results : [];
      const vistos = new Set<string>();
      const nombres: string[] = [];
      for (const s of lista as { nombre?: unknown; activa?: unknown; opera_seleccion?: unknown }[]) {
        const nombre = String(s?.nombre ?? '').trim();
        const k = claveOficina(nombre);
        const falso = (v: unknown) => v === false || v === 0 || v === '0' || v === 'false';
        if (!k || vistos.has(k) || OFICINAS_EXCLUIDAS.has(k) || falso(s?.activa) || falso(s?.opera_seleccion)) continue;
        vistos.add(k);
        nombres.push(nombre);
      }
      if (nombres.length) this._oficinas.set(nombres.sort((a, b) => COLLATOR.compare(a, b)));
    } catch {
      /* se queda el respaldo */
    }
  }

  private async cargarTerritorio(): Promise<void> {
    try {
      const mod = await import('../../../../../data/colombia.json');
      const datos = ((mod as { default?: unknown }).default ?? mod) as unknown;
      if (Array.isArray(datos)) this._territorio.set(datos as DepartamentoColombia[]);
    } catch (e) {
      console.warn('[aspirante] no se pudo cargar colombia.json:', e);
    }
  }

  private armarLista(items: ValorMeta[], clavesValor: string[], clavesEtiqueta: string[]): OpcionCatalogo[] {
    const vistos = new Set<string>();
    const out: OpcionCatalogo[] = [];
    for (const i of items ?? []) {
      if (!i || i.activo === false) continue;
      const d = i.datos ?? {};
      const valor = primerTexto(d, clavesValor);
      if (!valor) continue;
      const k = normalizarComparable(valor);
      if (vistos.has(k)) continue;
      vistos.add(k);
      out.push(op(valor, primerTexto(d, clavesEtiqueta) || valor));
    }
    return out.sort((a, b) => COLLATOR.compare(a.etiqueta, b.etiqueta));
  }
}
