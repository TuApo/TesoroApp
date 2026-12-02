/**
 * `definirSeccion` arma una SeccionAspirante a partir de su declaración, completando con el
 * comportamiento por defecto lo que no se dé:
 *   · completitud → calcularCompletitud (conteo LOCAL con la regla de InscripcionCampos: campos y
 *                   adjuntos con `pregunta`, visibles y que cuentan)
 *   · aDatos      → construirDatosPorDefecto (abajo)
 *
 *   export const SECCION_RESIDENCIA = definirSeccion({
 *     slug: 'residencia', menu: 'Residencia y contacto', titulo: 'Residencia y contacto', orden: 2,
 *     seccionesIC: ['RESIDENCIA', 'EMERGENCIA'],
 *     subsecciones: [...], campos: [...],
 *   });
 */
import { DatosPatch, FichaAspirante } from '../models/ficha.model';
import { CampoFicha, SeccionAspirante, ValoresSeccion } from '../models/seccion.model';
import { calcularCompletitud } from './completitud';
import { clonarProfundo, escribirRuta, leerRuta, partesRuta } from './ruta-ficha';

export type DefinicionSeccion = Omit<SeccionAspirante, 'completitud' | 'aDatos'> & {
  completitud?: SeccionAspirante['completitud'];
  aDatos?: SeccionAspirante['aDatos'];
};

export function definirSeccion(def: DefinicionSeccion): SeccionAspirante {
  const seccion: SeccionAspirante = {
    ...def,
    completitud: (ficha, adjuntos, formulario) => calcularCompletitud(seccion, ficha, adjuntos, formulario),
    aDatos: (valores, ficha) => construirDatosPorDefecto(seccion, valores, ficha),
  };
  if (def.completitud) seccion.completitud = def.completitud;
  if (def.aDatos) seccion.aDatos = def.aDatos;
  return Object.freeze(seccion);
}

/**
 * Rutas que se LEEN en un sitio y se ESCRIBEN en otro. La proyección devuelve la entrevista
 * como objeto (`entrevista`) y el upsert la recibe como lista (`entrevistas: [ {...} ]`).
 */
const RUTAS_ESCRITURA: readonly { lectura: string; escritura: string }[] = [
  { lectura: 'entrevista', escritura: 'entrevistas.0' },
];

/** Ruta de escritura de una ruta de lectura (ver RUTAS_ESCRITURA y CampoFicha.claveDatos). */
export function rutaEscritura(ruta: string, campo?: CampoFicha): string {
  if (campo?.claveDatos) return campo.claveDatos;
  for (const r of RUTAS_ESCRITURA) {
    if (ruta === r.lectura) return r.escritura;
    if (ruta.startsWith(r.lectura + '.')) return r.escritura + ruta.slice(r.lectura.length);
  }
  return ruta;
}

/** Lista de partida para una lista del PATCH: la que ya tiene la ficha (el upsert la reemplaza ENTERA). */
function listaDePartida(tope: string, ficha: FichaAspirante | null): unknown[] {
  const f = ficha ?? {};
  const regla = RUTAS_ESCRITURA.find((r) => partesRuta(r.escritura)[0] === tope);
  if (regla) {
    const original = leerRuta(f, regla.lectura);
    return original && typeof original === 'object' && !Array.isArray(original) ? [clonarProfundo(original)] : [{}];
  }
  const original = leerRuta(f, tope);
  return Array.isArray(original) ? clonarProfundo(original) : [];
}

/**
 * `datos` del PATCH por defecto:
 *   · Bloques 1:1 (contacto, residencia, vivienda, info_cc, conyuge...): solo las claves que
 *     cambiaron. El upsert escribe campo a campo y deja intacto lo que no llega.
 *   · Listas (formaciones, experiencias, referencias_*, entrevistas): el upsert las REEMPLAZA,
 *     así que se manda la lista completa: la de la ficha con lo cambiado encima. Ojo: el upsert
 *     ignora una lista de referencias sin ningún `nombre` y una de experiencias sin `empresa`;
 *     una sección que cree ítems nuevos debe componer esas claves en su `aDatos`.
 *   · Subsecciones repetibles: llegan ya como lista completa en `valores[ruta]`.
 */
export function construirDatosPorDefecto(
  seccion: Pick<SeccionAspirante, 'campos'>,
  valores: ValoresSeccion,
  ficha: FichaAspirante | null,
): DatosPatch {
  const datos: DatosPatch = {};
  const porClave = new Map(seccion.campos.map((c) => [c.clave, c] as const));
  for (const [ruta, valor] of Object.entries(valores)) {
    const destino = rutaEscritura(ruta, porClave.get(ruta));
    const partes = partesRuta(destino);
    if (!partes.length) continue;
    const tope = String(partes[0]);
    if (partes.length === 1) {
      datos[tope] = clonarProfundo(valor);
      continue;
    }
    if (typeof partes[1] === 'number' && !Array.isArray(datos[tope])) {
      datos[tope] = listaDePartida(tope, ficha);
    }
    escribirRuta(datos, destino, clonarProfundo(valor));
  }
  return datos;
}
