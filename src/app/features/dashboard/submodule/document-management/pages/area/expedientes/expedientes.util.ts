import type { Exportacion, PersonaMasiva, TipoMasivo } from './expedientes.service';

/** Lógica pura de Expedientes masivos. Sin Angular, para probarla sola. */

export const MAX_CEDULAS = 500;
const CEDULA = /^(?:CC|CE|TI|NIT|PA|PPT)?(\d{5,15})$/i;
const DECIMAL_EXCEL = /^(\d+)\.0+$/;

function cedulaDe(pieza: string): string | null {
  const decimal = DECIMAL_EXCEL.exec(pieza);
  return CEDULA.exec(decimal ? decimal[1] : pieza.replace(/\./g, ''))?.[1] ?? null;
}

/** Contador en vivo de lo pegado. El servidor es el que manda; aplica las mismas reglas. */
export function contarCedulas(texto: string): { validas: number; repetidas: number } {
  const vistas = new Set<string>();
  let repetidas = 0;
  for (const pieza of (texto ?? '').split(/[\s,;|/]+/)) {
    const c = cedulaDe(pieza);
    if (!c) continue;
    if (vistas.has(c)) repetidas++;
    else vistas.add(c);
  }
  return { validas: vistas.size, repetidas };
}

/** Las celdas de un Excel o CSV que parecen cédula, una por línea. */
export function cedulasDeFilas(filas: readonly (readonly unknown[])[]): string {
  const vistas = new Set<string>();
  for (const fila of filas) {
    for (const celda of fila ?? []) {
      const c = cedulaDe(String(celda ?? '').trim());
      if (c) vistas.add(c);
    }
  }
  return [...vistas].join('\n');
}

export type FiltroPersonas = 'TODAS' | 'CON' | 'SIN' | 'INCOMPLETAS';

/** A una persona le falta algo si tiene documentos pero no de todos los tipos que se ven. */
export function faltantes(p: PersonaMasiva, tipos: readonly TipoMasivo[]): number {
  return tipos.filter(t => !p.tipos[String(t.id)]).length;
}

export function filtrarPersonas(personas: readonly PersonaMasiva[], tipos: readonly TipoMasivo[], filtro: FiltroPersonas): PersonaMasiva[] {
  return personas.filter(p => filtro === 'TODAS'
    || (filtro === 'CON' && p.total > 0)
    || (filtro === 'SIN' && p.total === 0)
    || (filtro === 'INCOMPLETAS' && p.total > 0 && faltantes(p, tipos) > 0));
}

/** Aproximado: el servidor descuenta lo que no pueda leer. Las secciones pueden repetir un archivo. */
export function estimarArchivos(personas: readonly PersonaMasiva[], tipos: readonly number[], soloVigentes: boolean, aMano: number): number {
  if (aMano > 0) return aMano;
  let n = 0;
  for (const p of personas) {
    for (const [id, celda] of Object.entries(p.tipos)) {
      if (tipos.length && !tipos.includes(Number(id))) continue;
      n += soloVigentes ? Math.min(1, celda.n) : celda.n;
    }
  }
  return n;
}

export function textoExportacion(e: Exportacion): string {
  switch (e.estado) {
    case 'PENDIENTE': return 'En cola…';
    case 'ARMANDO': return e.total ? `Armando ${e.avance} de ${e.total}…` : 'Buscando los documentos…';
    case 'LISTA': return `${e.incluidos} documento(s) · ${tamano(e.bytes)}` + (e.omitidos ? ` · ${e.omitidos} sin incluir` : '');
    case 'ERROR': return e.error || 'No se pudo armar';
    case 'VENCIDA': return 'Venció (se guarda 24 horas): vuelve a armarlo';
    case 'CANCELADA': return 'Detenido';
  }
}

export function porcentaje(e: Exportacion): number {
  if (e.estado === 'LISTA') return 100;
  return e.total ? Math.min(99, Math.round((e.avance / e.total) * 100)) : 0;
}

export function tamano(bytes: number): string {
  if (!bytes) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1).replace('.0', '')} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function nombreZip(nombre: string, fecha = new Date()): string {
  const f = `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`;
  return `${nombre.replace(/[<>:"/\\|?*]/g, '_').trim() || 'paquete'} ${f}.zip`;
}

/** «Para mañana», «Venció hace 2 días». */
export function paraCuandoCaso(fecha: string | null, hoy = new Date()): { texto: string; tarde: boolean } | null {
  if (!fecha) return null;
  const [y, m, d] = fecha.split('-').map(Number);
  const f = new Date(y, m - 1, d);
  const h = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  const dias = Math.round((f.getTime() - h.getTime()) / 864e5);
  if (dias < 0) return { texto: `Venció hace ${-dias} día${dias === -1 ? '' : 's'}`, tarde: true };
  if (dias === 0) return { texto: 'Para hoy', tarde: true };
  if (dias === 1) return { texto: 'Para mañana', tarde: false };
  return { texto: 'Para el ' + f.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }), tarde: false };
}

export function mensajeError(e: unknown, porDefecto: string): string {
  const cuerpo = (e as { error?: { message?: string; error?: string } })?.error;
  return cuerpo?.message ?? (typeof cuerpo?.error === 'string' ? cuerpo.error : porDefecto);
}

export function fechaCorta(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
}

export function fechaHora(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString('es-CO') : '—';
}
