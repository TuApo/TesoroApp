import { HttpParams } from '@angular/common/http';

/**
 * Arma los parámetros de una consulta omitiendo lo vacío: para la API v2 «sin filtro» es que el
 * parámetro no venga, no que venga en blanco. Los arreglos viajan como lista separada por comas
 * (`tipo_operacion=MERCADO,FERIA`), que es como los lee el servidor.
 */
export function parametros(valores: object): HttpParams {
  let params = new HttpParams();
  for (const [clave, valor] of Object.entries(valores)) {
    if (valor === null || valor === undefined) continue;
    const texto = Array.isArray(valor)
      ? valor.map(v => String(v ?? '').trim()).filter(Boolean).join(',')
      : String(valor).trim();
    if (texto === '') continue;
    params = params.set(clave, texto);
  }
  return params;
}
