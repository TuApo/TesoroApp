import type { BadgeCelda } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import type { NodoSevenet, Origen } from './sevenet.modelos';

/** Chip de procedencia: mismo color en toda la plataforma (violeta = Sevenet, azul = TuApo). */
export const CHIP_ORIGEN: Record<Origen, BadgeCelda> = {
  SEVENET: { texto: 'Sevenet', tono: 'violet', icono: 'cloud_sync' },
  TUAPO: { texto: 'TuApo', tono: 'info', icono: 'verified' },
};

export const FASES: { valor: string; texto: string }[] = [
  { valor: 'gestion', texto: 'Gestión' },
  { valor: 'central', texto: 'Central' },
  { valor: 'historico', texto: 'Histórico' },
];

export function textoFase(f: string | null | undefined): string {
  if (!f) return '';
  return FASES.find(x => x.valor === f.toLowerCase())?.texto ?? f;
}

export function numero(n: number | null | undefined): string {
  return n == null ? '—' : n.toLocaleString('es-CO');
}

// ---------------------------------------------------------------------------------------------
// Celda de la matriz de Auditoría con el filtro Origen
// ---------------------------------------------------------------------------------------------

export type FiltroOrigen = 'TUAPO' | 'SEVENET' | 'AMBOS';
export type EstadoCeldaTuapo = 'OK' | 'SIN_ASIGNAR' | 'FALTA';
export type ClaveCelda = 'OK_TUAPO' | 'OK_SEVENET' | 'SIN_ASIGNAR' | 'FALTA';

export const BADGE_CELDA: Record<ClaveCelda, BadgeCelda> = {
  OK_TUAPO: { texto: 'Sí · TuApo', tono: 'info', icono: 'verified' },
  OK_SEVENET: { texto: 'Solo Sevenet', tono: 'violet', icono: 'cloud_sync' },
  SIN_ASIGNAR: { texto: 'Sin asignar', tono: 'warn' },
  FALTA: { texto: 'Falta', tono: 'danger' },
};
/** Tooltip de lo que Sevenet cubre con un mapeo de tipos que nadie ha aprobado todavía. */
export const AYUDA_PROVISIONAL = 'Mapeo sin aprobar: el tipo de Sevenet todavía no está confirmado como este tipo de TuApo.';
const FALTA_AMBOS: BadgeCelda = { texto: 'Falta en ambos', tono: 'danger' };
const FALTA_SEVENET: BadgeCelda = { texto: 'No está en Sevenet', tono: 'danger' };

/**
 * Qué muestra una celda según el origen elegido.
 * - TUAPO: lo de siempre (lo calcula ms-documents).
 * - SEVENET: solo si Sevenet tiene documentos de ese tipo para la cédula.
 * - AMBOS: TuApo manda; si TuApo no lo tiene asignado y Sevenet sí, «Solo Sevenet».
 */
export function claveCelda(origen: FiltroOrigen, tuapo: EstadoCeldaTuapo | undefined, nSevenet: number): ClaveCelda {
  if (origen === 'SEVENET') return nSevenet > 0 ? 'OK_SEVENET' : 'FALTA';
  if (tuapo === 'OK') return 'OK_TUAPO';
  if (origen === 'AMBOS' && nSevenet > 0) return 'OK_SEVENET';
  if (tuapo === 'SIN_ASIGNAR') return 'SIN_ASIGNAR';
  return 'FALTA';
}

export function badgeCelda(origen: FiltroOrigen, clave: ClaveCelda, nSevenet: number, provisional = false): BadgeCelda {
  if (origen === 'TUAPO') {
    return clave === 'OK_TUAPO' ? { texto: 'Sí', tono: 'ok' } : BADGE_CELDA[clave];
  }
  if (clave === 'FALTA') return origen === 'AMBOS' ? FALTA_AMBOS : FALTA_SEVENET;
  if (clave === 'OK_SEVENET') {
    const base = origen === 'SEVENET' ? 'Sevenet' : BADGE_CELDA.OK_SEVENET.texto;
    const texto = nSevenet > 1 ? `${base} (${nSevenet})` : base;
    // Provisional: mismo color de origen, otro icono y el porqué al pasar el puntero.
    return provisional ? { ...BADGE_CELDA.OK_SEVENET, texto, icono: 'pending', ayuda: AYUDA_PROVISIONAL } : { ...BADGE_CELDA.OK_SEVENET, texto };
  }
  return BADGE_CELDA[clave];
}

/** Pasa la cobertura (cédula → código → n) a cédula → id de tipo → n, con la tabla código → id. */
export function coberturaPorId(porCedula: Record<string, Record<string, number>>, tipos: Record<string, number>): Record<string, Record<number, number>> {
  const r: Record<string, Record<number, number>> = {};
  for (const [cedula, fila] of Object.entries(porCedula)) {
    const m: Record<number, number> = {};
    for (const [codigo, n] of Object.entries(fila)) {
      const id = tipos[codigo] ?? (/^\d+$/.test(codigo) ? Number(codigo) : undefined);
      if (id == null) continue;
      m[id] = (m[id] ?? 0) + n;
    }
    r[cedula] = m;
  }
  return r;
}

/** Porcentaje de exigidos cubiertos con el origen elegido (para la columna «Cumple»). */
export function pctCubierto(claves: ClaveCelda[]): number {
  if (!claves.length) return 100;
  const ok = claves.filter(c => c === 'OK_TUAPO' || c === 'OK_SEVENET').length;
  return Math.round((ok * 100) / claves.length);
}

// ---------------------------------------------------------------------------------------------
// Paginación por cursor sobre la tabla estándar (modo servidor)
// ---------------------------------------------------------------------------------------------

/**
 * La API pagina por cursor; la tabla estándar, por número de página. Se guarda el cursor de cada
 * página ya vista: se puede volver atrás y avanzar de a una. El total que se le da a la tabla solo
 * llega hasta la página siguiente conocida, para que nunca ofrezca una página inalcanzable.
 */
export class PaginadorCursor {
  private cursores: (string | null)[] = [null];
  private hayMas = false;
  private filasUltima = 0;
  pagina = 0;

  reiniciar(): void { this.cursores = [null]; this.hayMas = false; this.filasUltima = 0; this.pagina = 0; }

  /** Página que de verdad se puede pedir (si piden una lejana, la siguiente conocida) y su cursor. */
  pedir(pagina: number): { pagina: number; cursor: string | null } {
    const p = Math.max(0, Math.min(pagina, this.cursores.length - 1));
    return { pagina: p, cursor: this.cursores[p] };
  }

  registrar(pagina: number, filas: number, siguiente: string | null): void {
    this.pagina = pagina;
    this.filasUltima = filas;
    this.cursores.length = pagina + 1;
    this.hayMas = siguiente != null && siguiente !== '';
    if (this.hayMas) this.cursores.push(siguiente);
  }

  /** Total a mostrar en la tabla: lo alcanzable, más una fila si hay página siguiente. */
  totalAlcanzable(limite: number): number {
    return this.pagina * limite + this.filasUltima + (this.hayMas ? 1 : 0);
  }

  get haySiguiente(): boolean { return this.hayMas; }
}

// ---------------------------------------------------------------------------------------------
// Árbol con carga perezosa
// ---------------------------------------------------------------------------------------------

export type ClaveRama = number | 'raiz';
export interface Rama { items: NodoSevenet[]; siguiente: string | null; total: number | null; cargando: boolean; error: string | null; }
export type FilaArbol =
  | { tipo: 'nodo'; nodo: NodoSevenet; nivel: number; abierto: boolean; cargando: boolean }
  | { tipo: 'mas'; padre: ClaveRama; nivel: number; cargando: boolean; cargados: number; total: number | null }
  | { tipo: 'aviso'; padre: ClaveRama; nivel: number; texto: string; error: boolean };

/** Filas visibles del árbol: cada carpeta abierta muestra sus hijos ya cargados y, si hay más, un «Cargar más». */
export function aplanarArbol(ramas: ReadonlyMap<ClaveRama, Rama>, abiertos: ReadonlySet<number>, padre: ClaveRama = 'raiz', nivel = 0): FilaArbol[] {
  const rama = ramas.get(padre);
  if (!rama) return [];
  const filas: FilaArbol[] = [];
  for (const nodo of rama.items) {
    const abierto = !nodo.es_documento && abiertos.has(nodo.id);
    const hija = ramas.get(nodo.id);
    filas.push({ tipo: 'nodo', nodo, nivel, abierto, cargando: abierto && !!hija?.cargando && !hija.items.length });
    if (abierto) filas.push(...aplanarArbol(ramas, abiertos, nodo.id, nivel + 1));
  }
  if (rama.error) filas.push({ tipo: 'aviso', padre, nivel, texto: rama.error, error: true });
  else if (!rama.items.length) {
    if (!rama.cargando) filas.push({ tipo: 'aviso', padre, nivel, texto: padre === 'raiz' ? 'Sevenet no tiene carpetas con este filtro.' : 'Carpeta vacía', error: false });
    else if (padre === 'raiz') filas.push({ tipo: 'aviso', padre, nivel, texto: 'Cargando el árbol de Sevenet…', error: false });
  }
  if (rama.siguiente != null && !rama.error) {
    filas.push({ tipo: 'mas', padre, nivel, cargando: rama.cargando, cargados: rama.items.length, total: rama.total });
  }
  return filas;
}
