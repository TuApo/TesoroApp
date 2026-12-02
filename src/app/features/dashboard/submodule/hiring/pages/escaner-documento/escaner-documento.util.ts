/**
 * Reglas puras del "Escáner de documento" de Contratación (2026-11-04).
 */

/** Mayúsculas, sin tildes ni Ñ (la MRZ no las trae), solo letras y espacios. */
export function normalizarNombre(s: string | null | undefined): string {
  return String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/[^A-Z ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Nombre completo del candidato de ms-hr (snake_case). */
export function nombreCandidato(c: any): string {
  return [c?.primer_nombre, c?.segundo_nombre, c?.primer_apellido, c?.segundo_apellido]
    .map(x => String(x ?? '').trim()).filter(Boolean).join(' ');
}

/**
 * ¿El nombre leído en el documento es el de la persona inscrita? Cuenta cuántas palabras del
 * nombre inscrito aparecen en lo leído: con al menos 2 (o todas, si el inscrito tiene menos) se
 * da por la misma persona. Tolerante a segundos nombres que falten o sobren en uno de los dos.
 * `null` si no hay con qué comparar.
 */
export function nombreCoincide(leido: string | null | undefined, inscrito: string | null | undefined): boolean | null {
  const a = new Set(normalizarNombre(leido).split(' ').filter(w => w.length > 1));
  const b = normalizarNombre(inscrito).split(' ').filter(w => w.length > 1);
  if (!a.size || !b.length) return null;
  const comunes = b.filter(w => a.has(w)).length;
  return comunes >= Math.min(2, b.length);
}

/** Solo dígitos, o con X para documentos que no son cédula (como se guardan). */
export function limpiarNumero(s: string | null | undefined): string {
  return String(s ?? '').toUpperCase().replace(/[^0-9X]/g, '');
}

/**
 * ¿Son las mismas palabras? Las de la parte más corta deben estar todas en la otra (así un
 * segundo nombre que falte en uno de los dos no da falso "no coincide"). `null` si falta alguno.
 */
export function mismasPalabras(a: string | null | undefined, b: string | null | undefined): boolean | null {
  const pa = normalizarNombre(a).split(' ').filter(w => w.length > 1);
  const pb = normalizarNombre(b).split(' ').filter(w => w.length > 1);
  if (!pa.length || !pb.length) return null;
  const [corta, larga] = pa.length <= pb.length ? [pa, new Set(pb)] : [pb, new Set(pa)];
  return corta.every(w => larga.has(w));
}

/** Mismo número sin importar puntos, espacios ni la X de los no-CC. `null` si falta alguno. */
export function mismoNumero(a: string | null | undefined, b: string | null | undefined): boolean | null {
  const x = limpiarNumero(a).replace(/X/g, ''), y = limpiarNumero(b).replace(/X/g, '');
  if (!x || !y) return null;
  return x === y;
}

export interface FilaComparacion { campo: string; leido: string; inscrito: string; coincide: boolean | null; }

/** Filas "en la cédula" vs "inscrito" para confirmar antes de cargar. */
export function compararDatos(
  leido: { nombres?: string | null; apellidos?: string | null; numero?: string | null },
  c: any,
): FilaComparacion[] {
  const nombresIns = [c?.primer_nombre, c?.segundo_nombre].map(x => String(x ?? '').trim()).filter(Boolean).join(' ');
  const apellidosIns = [c?.primer_apellido, c?.segundo_apellido].map(x => String(x ?? '').trim()).filter(Boolean).join(' ');
  const numeroIns = String(c?.numero_documento ?? '').trim();
  return [
    { campo: 'Nombres', leido: leido.nombres ?? '', inscrito: nombresIns, coincide: mismasPalabras(leido.nombres, nombresIns) },
    { campo: 'Apellidos', leido: leido.apellidos ?? '', inscrito: apellidosIns, coincide: mismasPalabras(leido.apellidos, apellidosIns) },
    { campo: 'Número de documento', leido: leido.numero ?? '', inscrito: numeroIns, coincide: mismoNumero(leido.numero, numeroIns) },
  ];
}
