/**
 * `datos` del PATCH de la vista «Familia y referencias», con las mismas claves que manda el
 * formulario general v2 a by-document-upsert (Tu-Apo-Web form-vacancies-v2.ts, payloadUpsert):
 *
 *   · estado_civil y vivienda.{num_hijos_dependen_economicamente, responsable_hijos}: solo lo que
 *     cambió (el upsert escribe campo a campo y no toca lo que no llega).
 *   · conyuge, padre, madre (una fila por tipo): solo lo que cambió. Si cambió alguna parte del
 *     nombre, además `nombre` = nombres + apellidos y `apellido` = apellidos, como `conNombre` del v2
 *     (si no, el nombre completo que leen TesoroApp y los reportes queda viejo).
 *   · hijos: la lista COMPLETA (el upsert la reemplaza). Cada hijo lleva su `nombre` armado con sus
 *     partes cuando estas cambiaron. Los hijos registrados que la vista no mostró (hay más registros
 *     que hijos declarados) se devuelven tal cual: el módulo nunca borra lo que no muestra. Los que
 *     la persona quitó al bajar el número sí se van, como en el v2.
 *   · referencias_personales / referencias_familiares: la lista completa, posición por posición (la
 *     de la ficha con lo cambiado encima). Cada referencia con su `nombre` (el upsert se salta la que
 *     no lo trae); las posiciones vacías van como {} para que un error del servidor en
 *     `referencias_personales[1]` siga cayendo en la referencia 2 de la pantalla (nunca al final: no
 *     se mandan filas vacías). Una fila de la ficha sin nombre que no se tocó (el sync del v2 deja
 *     filas con solo `tiempo_conoce`) también va como {}: devuelta tal cual sería un 422. Las que sobran de
 *     dos (la entrevista de TesoroApp puede guardar más) se devuelven tal cual. Un familiar con nombre
 *     y sin «¿hace cuánto lo conoce?» se guarda con «Toda la vida», como en el v2.
 *
 * Solo viajan claves que acepta el PATCH (DatosFichaValidador: FAMILIAR, REFERENCIA, LISTAS.hijos);
 * lo de solo lectura que trae el GET (soporte_cargado, soporte_nombre) se deja fuera.
 */
import { DatosPatch, FichaAspirante } from '../../models/ficha.model';
import { SeccionAspirante, SubseccionAspirante, ValoresSeccion } from '../../models/seccion.model';
import { cantidadItems } from '../../utils/completitud';
import { construirDatosPorDefecto } from '../../utils/definir-seccion';
import { clonarProfundo, leerRuta, partesRuta } from '../../utils/ruta-ficha';
import {
  FAMILIARES, LISTAS_REFERENCIAS, ListaReferencias, PARTES_NOMBRE, REFERENCIAS_POR_LISTA, TIEMPO_FAMILIAR_DEFECTO,
  componerApellidos, componerNombre, conPartesNombre, mismasPartes, tieneNombre,
} from './familia.reglas';

/** Claves de una referencia que acepta el PATCH (DatosFichaValidador.REFERENCIA). */
export const CLAVES_REFERENCIA = [
  'nombre', 'primer_nombre', 'segundo_nombre', 'primer_apellido', 'segundo_apellido',
  'telefono', 'ocupacion', 'parentesco', 'direccion', 'departamento', 'municipio', 'tiempo_conoce',
] as const;

/** Claves de un hijo que acepta el PATCH (DatosFichaValidador.LISTAS.hijos). */
export const CLAVES_HIJO = [
  'nombre', 'primer_nombre', 'segundo_nombre', 'primer_apellido', 'segundo_apellido', 'sexo', 'fecha_nac',
  'numero_de_documento', 'tipo_documento', 'ocupacion', 'curso', 'vive_con_trabajador', 'tiene_discapacidad',
  'cual_discapacidad', 'es_hijastro', 'custodia_legal', 'otro_padre_nombre', 'otro_padre_documento',
  'otro_padre_en_compania', 'estudia_fundacion', 'nivel_educativo',
] as const;

/** Tope de filas de hijos del PATCH (DatosFichaValidador.MAX_FILAS): pasarlo es 422. */
const MAX_FILAS_HIJOS = 15;

type Objeto = Record<string, unknown>;

function objeto(v: unknown): Objeto {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Objeto) : {};
}

function listaDe(v: unknown): Objeto[] {
  return Array.isArray(v) ? v.map(objeto) : [];
}

function hayTexto(v: unknown): boolean {
  return v !== null && v !== undefined && String(v).trim() !== '';
}

/** Copia de `origen` con solo las `claves` dadas. `conNulos`: conserva los null (lo que la persona dejó vacío). */
function soloClaves(origen: unknown, claves: readonly string[], conNulos: boolean): Objeto {
  const o = objeto(origen);
  const out: Objeto = {};
  for (const k of claves) {
    if (!(k in o) || o[k] === undefined) continue;
    if (o[k] === null && !conNulos) continue;
    out[k] = clonarProfundo(o[k]);
  }
  return out;
}

function esListaReferencias(tope: string): tope is ListaReferencias {
  return (LISTAS_REFERENCIAS as readonly string[]).includes(tope);
}

/** Piezas de la sección que necesita el armado (la config se las pasa). */
export type PiezasFamilia = Pick<SeccionAspirante, 'campos' | 'subsecciones'>;

export function aDatosFamilia(seccion: PiezasFamilia, valores: ValoresSeccion, ficha: FichaAspirante | null): DatosPatch {
  const f: FichaAspirante = ficha ?? {};
  const subHijos = seccion.subsecciones.find((s) => s.repetible?.ruta === 'hijos');
  const otros: ValoresSeccion = {};
  const cambiosReferencias = new Map<ListaReferencias, Map<number, Objeto>>();
  let hijos: unknown;

  for (const [ruta, valor] of Object.entries(valores ?? {})) {
    if (subHijos && ruta === subHijos.repetible!.ruta) {
      hijos = valor;
      continue;
    }
    const partes = partesRuta(ruta);
    const tope = String(partes[0] ?? '');
    if (esListaReferencias(tope)) {
      if (partes.length === 3 && typeof partes[1] === 'number' && typeof partes[2] === 'string') {
        const porIndice = cambiosReferencias.get(tope) ?? new Map<number, Objeto>();
        const item = porIndice.get(partes[1]) ?? {};
        item[partes[2]] = clonarProfundo(valor);
        porIndice.set(partes[1], item);
        cambiosReferencias.set(tope, porIndice);
      }
      continue;
    }
    otros[ruta] = valor;
  }

  // estado_civil, vivienda.*, conyuge.*, padre.*, madre.*: solo lo cambiado.
  const datos = construirDatosPorDefecto(seccion, otros, ficha);

  for (const quien of FAMILIARES) {
    const bloque = datos[quien];
    if (!bloque || typeof bloque !== 'object' || Array.isArray(bloque)) continue;
    const b = bloque as Objeto;
    if (!PARTES_NOMBRE.some((p) => p in b)) continue;
    const unido = { ...objeto(leerRuta(f, quien)), ...b };
    // Si se borraron todas las partes, el nombre guardado se conserva (como soloLlenas del v2).
    const nombre = componerNombre(unido);
    if (nombre) b['nombre'] = nombre;
    const apellido = componerApellidos(unido);
    if (apellido) b['apellido'] = apellido;
  }

  if (subHijos && Array.isArray(hijos)) datos['hijos'] = listaHijos(hijos, f, subHijos);

  for (const [lista, porIndice] of cambiosReferencias) {
    const items = listaReferencias(lista, porIndice, f);
    if (items.length > 0) datos[lista] = items;
  }

  return datos;
}

/**
 * Lista de hijos del PATCH. `items` llega en el orden de la vista: los primeros son los registros
 * de la ficha en su posición (los que la vista cargó) y, al final, los bloques nuevos.
 */
function listaHijos(items: readonly unknown[], ficha: FichaAspirante, sub: SubseccionAspirante): Objeto[] {
  const originales = listaDe(leerRuta(ficha, 'hijos'));
  // Bloques que la vista cargó de la ficha (los declarados; sin declarar, los registrados).
  const mostrados = Math.min(cantidadItems(sub, ficha), originales.length);
  const out = items.map((item, i) => {
    const h = soloClaves(item, CLAVES_HIJO, true);
    const original = i < mostrados ? originales[i] : undefined;
    if (conPartesNombre(h) && (!original || !mismasPartes(h, original) || !hayTexto(h['nombre']))) {
      h['nombre'] = componerNombre(h);
    }
    return h;
  });
  // Los que la vista no mostró, tal cual (sin pasar el tope del PATCH).
  for (let i = mostrados; i < originales.length && out.length < MAX_FILAS_HIJOS; i++) {
    out.push(soloClaves(originales[i], CLAVES_HIJO, true));
  }
  return out;
}

/** Lista completa de referencias de un tipo: la de la ficha con lo cambiado encima. */
function listaReferencias(lista: ListaReferencias, porIndice: ReadonlyMap<number, Objeto>, ficha: FichaAspirante): Objeto[] {
  const originales = listaDe(leerRuta(ficha, lista));
  const ultimoCambiado = Math.max(-1, ...porIndice.keys());
  const total = Math.max(REFERENCIAS_POR_LISTA, originales.length, ultimoCambiado + 1);
  const items: Objeto[] = [];
  for (let i = 0; i < total; i++) {
    const item = soloClaves(originales[i], CLAVES_REFERENCIA, false);
    const cambios = porIndice.get(i);
    if (cambios) {
      Object.assign(item, soloClaves(cambios, CLAVES_REFERENCIA, true));
      if (PARTES_NOMBRE.some((p) => p in cambios)) {
        const nombre = componerNombre(item);
        if (nombre) item['nombre'] = nombre;
      }
    }
    if (lista === 'referencias_familiares' && i < REFERENCIAS_POR_LISTA && tieneNombre(item) && !hayTexto(item['tiempo_conoce'])) {
      item['tiempo_conoce'] = TIEMPO_FAMILIAR_DEFECTO;
    }
    // Una fila de la ficha SIN nombre que la persona no tocó (el sync del v2 deja filas con solo
    // `tiempo_conoce`) viaja vacía: devuelta tal cual, el validador la rechazaría («Escriba el nombre
    // de la referencia») y el guardado de OTRA referencia fallaría por ella.
    items.push(!cambios && !tieneNombre(item) ? {} : item);
  }
  // Sin filas vacías al final: las de en medio ({}) solo guardan la posición para que un 422 en
  // `referencias_personales[1]` caiga en la referencia 2 de la pantalla (el validador las salta).
  while (items.length > 0 && Object.keys(items[items.length - 1]).length === 0) items.pop();
  return items;
}
