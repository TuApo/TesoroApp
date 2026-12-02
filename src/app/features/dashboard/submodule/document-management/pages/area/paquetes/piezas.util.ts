import type { Pieza, PiezaEntrada } from './paquetes.service';

/** Una pieza editable: lo publicado se muestra pero no se toca. */
export interface PiezaEdit extends PiezaEntrada { id: number | null; estado: string; tipo: string | null; documentId: number | null; }

export function aEdit(p: Pieza): PiezaEdit {
  return { id: p.id, desde: p.desde, hasta: p.hasta, typeId: p.typeId, anio: p.anio, contrato: p.contrato, datos: p.datos,
    grupoHojas: p.grupoHojas, estado: p.estado, tipo: p.tipo, documentId: p.documentId };
}

/** Empieza otro documento en la hoja `n`: parte la pieza no publicada que la contiene. Devuelve null si no se puede. */
export function cortarEn(piezas: PiezaEdit[], n: number): PiezaEdit[] | null {
  const i = piezas.findIndex(p => p.desde < n && n <= p.hasta);
  if (i < 0 || piezas[i].estado === 'PUBLICADA') return null;
  const p = piezas[i];
  const nueva: PiezaEdit = { ...p, id: null, desde: n, typeId: null, tipo: null, anio: null, contrato: null, datos: null, grupoHojas: null };
  return [...piezas.slice(0, i), { ...p, hasta: n - 1 }, nueva, ...piezas.slice(i + 1)];
}

/** Junta una pieza con la anterior si son contiguas y ninguna está publicada. */
export function unirConAnterior(piezas: PiezaEdit[], i: number): PiezaEdit[] | null {
  if (i < 1) return null;
  const a = piezas[i - 1], b = piezas[i];
  if (a.estado === 'PUBLICADA' || b.estado === 'PUBLICADA' || a.hasta + 1 !== b.desde) return null;
  return [...piezas.slice(0, i - 1), { ...a, hasta: b.hasta }, ...piezas.slice(i + 1)];
}

export function aEntrada(p: PiezaEdit): PiezaEntrada {
  return { desde: p.desde, hasta: p.hasta, typeId: p.typeId, anio: p.anio || null, contrato: p.contrato || null, datos: p.datos, grupoHojas: p.grupoHojas };
}

export function hayCambios(originales: Pieza[], edit: PiezaEdit[]): boolean {
  const clave = (x: { desde: number; hasta: number; typeId: number | null; anio: number | null; contrato: string | null }) =>
    `${x.desde}|${x.hasta}|${x.typeId}|${x.anio || ''}|${x.contrato || ''}`;
  return originales.map(clave).join(';') !== edit.map(clave).join(';');
}
