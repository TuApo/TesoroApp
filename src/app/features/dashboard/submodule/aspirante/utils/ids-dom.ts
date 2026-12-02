/**
 * Ids del DOM que pintan los componentes del módulo (para enfocar un campo o llevar a la persona
 * a lo que falta desde General). Una sola fuente: los componentes y quien enlaza usan estas.
 *
 *   título de la vista       vista-seccion   idTituloSeccion(slug)          'asp-<slug>-titulo'
 *   bloque de documentos     vista-seccion   idAdjuntosSeccion(slug)        'asp-<slug>-titulo-adjuntos'
 *   título de subsección     grupo-campos    idSubseccionDom(slug, clave)   'asp-<slug>-sub-<clave>'
 *   campo                    campo-ficha     idDomCampo(slug, clave, i?)    'asp-<slug>-<clave con __>[-i]'
 */

/** Id del FormControl de un campo (sin puntos: `FormGroup.get('a.b')` los toma como ruta). */
export function idControl(clave: string): string {
  return String(clave).replace(/\./g, '__');
}

/** Id del elemento HTML del campo (campo-ficha); en un ítem repetible lleva el índice. */
export function idDomCampo(slug: string, clave: string, indice?: number | null): string {
  const base = `asp-${slug}-${idControl(clave)}`.replace(/[^A-Za-z0-9_-]/g, '-');
  return indice === null || indice === undefined ? base : `${base}-${indice}`;
}

function idSeguro(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, '-');
}

export function idTituloSeccion(slug: string): string {
  return idSeguro(`asp-${slug}-titulo`);
}

export function idAdjuntosSeccion(slug: string): string {
  return `${idTituloSeccion(slug)}-adjuntos`;
}

export function idSubseccionDom(slug: string, clave: string): string {
  return idSeguro(`asp-${slug}-sub-${clave}`);
}
