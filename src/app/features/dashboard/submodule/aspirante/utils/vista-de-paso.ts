/**
 * Vista de UN paso del formulario general v2 (17-nov-2026) recortada de una de las seis vistas
 * agrupadas (secciones/<slug>/<slug>.config.ts), que siguen siendo la fuente de los campos, las
 * reglas y el PATCH.
 *
 *   · campos y subsecciones: solo los de `subsecciones` (por su clave), en el orden de la base;
 *   · adjuntos: solo los de `adjuntos` (por su clave); sin la lista, ninguno;
 *   · completitud: la de siempre, sobre los campos de esta vista (definirSeccion);
 *   · aDatos: el de la base. Recibe solo lo que cambió en ESTA vista, así que el PATCH no lleva
 *     nada de las otras; el `aDatos` de la base ya sabe armar listas y claves compuestas.
 *   · seccionApi: el slug de la base (lo que ms-hr acepta en `seccion`).
 */
import { ClaveAdjunto, ClaveSeccionIC, SeccionApi, SlugVista } from '../models/ficha.model';
import { SeccionAspirante } from '../models/seccion.model';
import { definirSeccion } from './definir-seccion';

export interface DefinicionPaso {
  slug: SlugVista;
  menu: string;
  titulo: string;
  descripcion?: string;
  seccionesIC: readonly ClaveSeccionIC[];
  subsecciones: readonly string[];
  adjuntos?: readonly ClaveAdjunto[];
}

export function vistaDePaso(base: SeccionAspirante, orden: number, def: DefinicionPaso): SeccionAspirante {
  const subs = new Set(def.subsecciones);
  const faltan = def.subsecciones.filter((c) => !base.subsecciones.some((s) => s.clave === c));
  if (faltan.length) throw new Error(`[aspirante] ${def.slug}: la vista ${base.slug} no tiene las subsecciones ${faltan.join(', ')}`);
  const adj = new Set<string>(def.adjuntos ?? []);
  return definirSeccion({
    slug: def.slug,
    menu: def.menu,
    titulo: def.titulo,
    orden,
    descripcion: def.descripcion,
    seccionesIC: def.seccionesIC,
    seccionApi: base.slug as SeccionApi,
    subsecciones: base.subsecciones.filter((s) => subs.has(s.clave)),
    campos: base.campos.filter((c) => subs.has(c.subseccion)),
    adjuntos: (base.adjuntos ?? []).filter((a) => adj.has(a.clave)),
    aDatos: (valores, ficha) => base.aDatos(valores, ficha),
  });
}
