import type { ArchivoMesa, PiezaEntradaMesa, PiezaMesa } from './mesa.service';

/** Una pieza con el archivo al que pertenece, para listarlas por persona. */
export interface PiezaEnArchivo { pieza: PiezaMesa; archivo: ArchivoMesa; }

export interface GrupoPersona { cedula: string | null; nombre: string | null; piezas: PiezaEnArchivo[]; porRevisar: number; }

export type FiltroPieza = 'todas' | 'revisar' | 'confirmadas' | 'publicadas';

export function pasaFiltro(p: PiezaMesa, filtro: FiltroPieza): boolean {
  if (filtro === 'revisar') return p.estado === 'PROPUESTA';
  if (filtro === 'confirmadas') return p.estado === 'CONFIRMADA';
  if (filtro === 'publicadas') return p.estado === 'PUBLICADA';
  return true;
}

/** Todas las piezas del lote en orden de archivo y hoja. */
export function piezasDe(archivos: ArchivoMesa[]): PiezaEnArchivo[] {
  return archivos.flatMap(a => a.piezas.map(pieza => ({ pieza, archivo: a })));
}

/**
 * Varios archivos pueden ser de una persona y un archivo puede traer a varias: se agrupa por pieza, no por
 * archivo. Lo que no tiene persona va primero, porque es lo que hay que resolver.
 */
export function agruparPorPersona(archivos: ArchivoMesa[], filtro: FiltroPieza = 'todas'): GrupoPersona[] {
  const grupos = new Map<string, GrupoPersona>();
  for (const x of piezasDe(archivos)) {
    if (!pasaFiltro(x.pieza, filtro)) continue;
    const clave = x.pieza.cedula ?? '';
    let g = grupos.get(clave);
    if (!g) {
      g = { cedula: x.pieza.cedula, nombre: x.pieza.nombrePersona, piezas: [], porRevisar: 0 };
      grupos.set(clave, g);
    }
    g.nombre = g.nombre ?? x.pieza.nombrePersona;
    g.piezas.push(x);
    if (x.pieza.estado === 'PROPUESTA') g.porRevisar++;
  }
  return [...grupos.values()].sort((a, b) => {
    if (!a.cedula !== !b.cedula) return a.cedula ? 1 : -1;
    return (a.nombre ?? a.cedula ?? '').localeCompare(b.nombre ?? b.cedula ?? '');
  });
}

/** La pieza que contiene una hoja. */
export function piezaDeHoja(piezas: PiezaMesa[], hoja: number): PiezaMesa | null {
  return piezas.find(p => p.desde <= hoja && hoja <= p.hasta) ?? null;
}

export function aEntrada(p: PiezaMesa): PiezaEntradaMesa {
  return { id: p.id, desde: p.desde, hasta: p.hasta, typeId: p.typeId, cedula: p.cedula, anio: p.anio, contrato: p.contrato, confirmada: p.estado === 'CONFIRMADA' };
}

const editable = (p: PiezaMesa) => p.estado !== 'PUBLICADA';

/**
 * Un documento nuevo empieza en la hoja `n`. La parte nueva hereda persona pero no tipo (es otro documento) y
 * ambas vuelven a «por revisar». null si la hoja ya empieza un documento o está publicada.
 */
export function partirEn(piezas: PiezaMesa[], n: number): PiezaEntradaMesa[] | null {
  const i = piezas.findIndex(p => p.desde < n && n <= p.hasta);
  if (i < 0 || !editable(piezas[i])) return null;
  const p = piezas[i];
  const fuera = piezas.filter(editable).map(aEntrada);
  const j = fuera.findIndex(x => x.id === p.id);
  fuera.splice(j, 1,
    { ...aEntrada(p), hasta: n - 1, confirmada: false },
    { id: null, desde: n, hasta: p.hasta, typeId: null, cedula: p.cedula, anio: null, contrato: null, confirmada: false });
  return fuera;
}

/** Junta una pieza con la anterior si son seguidas y ninguna está publicada. Se queda con lo de la primera. */
export function unirConAnterior(piezas: PiezaMesa[], id: number): PiezaEntradaMesa[] | null {
  const i = piezas.findIndex(p => p.id === id);
  if (i < 1) return null;
  const a = piezas[i - 1], b = piezas[i];
  if (!editable(a) || !editable(b) || a.hasta + 1 !== b.desde) return null;
  return piezas.filter(editable).filter(p => p.id !== b.id).map(p => p.id === a.id ? { ...aEntrada(a), hasta: b.hasta, confirmada: false } : aEntrada(p));
}

/** La siguiente pieza por revisar después de la actual; da la vuelta. */
export function siguientePorRevisar(lista: PiezaMesa[], actual: number | null): PiezaMesa | null {
  const pend = lista.filter(p => p.estado === 'PROPUESTA');
  if (!pend.length) return null;
  const i = lista.findIndex(p => p.id === actual);
  return lista.slice(i + 1).find(p => p.estado === 'PROPUESTA') ?? pend[0];
}

export function porcentaje(x: number | null | undefined): string {
  return x == null ? '' : `${Math.round(x * 100)} %`;
}

/** Palabra para la confianza; se apoya en los umbrales medidos que manda el servidor. */
export function nivelConfianza(x: number | null, alta: number, propuesta: number): 'alta' | 'media' | 'baja' {
  if (x == null || x < propuesta) return 'baja';
  return x >= alta ? 'alta' : 'media';
}

export const FUENTE_PERSONA: Record<string, string> = {
  'archivo+texto': 'Nombre del archivo y texto',
  archivo: 'Nombre del archivo',
  texto: 'Texto del documento',
  heredada: 'Única persona del archivo',
  defecto: 'Cédula por defecto del lote',
};

/** Ejecuta `trabajo` sobre los elementos, con un máximo a la vez. Un fallo no detiene a los demás. */
export async function conLimite<T>(items: T[], limite: number, trabajo: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  const hilo = async () => {
    while (i < items.length) {
      const x = items[i++];
      try { await trabajo(x); } catch { /* quien trabaja marca su propio error */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limite, items.length) }, hilo));
}

export const FORMATOS = /\.(pdf|jpe?g|png)$/i;
export const ES_ZIP = /\.zip$/i;

/** Saca del ZIP lo que la mesa recibe, con su ruta: la carpeta puede traer la cédula. */
export async function abrirZip(zip: File): Promise<{ archivo: File; ruta: string }[]> {
  const JSZip = (await import('jszip')).default;
  const contenido = await JSZip.loadAsync(zip);
  const out: { archivo: File; ruta: string }[] = [];
  for (const e of Object.values(contenido.files) as any[]) {
    if (e.dir || !FORMATOS.test(e.name) || /(^|\/)(__MACOSX|\.)/.test(e.name)) continue;
    const blob: Blob = await e.async('blob');
    const nombre = e.name.split('/').pop() || e.name;
    const tipo = /\.pdf$/i.test(nombre) ? 'application/pdf' : /\.png$/i.test(nombre) ? 'image/png' : 'image/jpeg';
    out.push({ archivo: new File([blob], nombre, { type: tipo }), ruta: `${zip.name}/${e.name}` });
  }
  return out;
}
