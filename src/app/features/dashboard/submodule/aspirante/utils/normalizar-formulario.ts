/**
 * Lectura defensiva del bloque `formulario` que agrega ms-hr a GET/PATCH mi-ficha y fichas/{id}
 * (InscripcionCampos.evaluar). Pura: la usa AspiranteApiService y se prueba en Node.
 */
import { ClaveSeccionIC, FaltanteFormulario, FormularioInscripcion, SECCIONES_IC, SeccionFormulario } from '../models/ficha.model';

const CLAVES_IC: ReadonlySet<string> = new Set(SECCIONES_IC.map((s) => s.clave));

function enteroNoNegativo(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : null;
}

function claveSeccionIC(v: unknown): ClaveSeccionIC | '' {
  const k = String(v ?? '').trim().toUpperCase();
  return CLAVES_IC.has(k) ? (k as ClaveSeccionIC) : '';
}

/**
 * Bloque `formulario` (InscripcionCampos.evaluar en ms-hr). null si no vino o no tiene forma de
 * avance (sin `porcentaje` numérico): entonces el módulo no muestra ningún número.
 * Las secciones con clave desconocida se descartan; un faltante puede venir como texto suelto.
 */
export function normalizarFormulario(raw: unknown): FormularioInscripcion | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const porcentaje = enteroNoNegativo(r['porcentaje']);
  if (porcentaje === null) return null;
  const aplican = enteroNoNegativo(r['aplican']) ?? 0;
  const llenos = Math.min(aplican, enteroNoNegativo(r['llenos']) ?? 0);
  const secciones: SeccionFormulario[] = [];
  for (const x of Array.isArray(r['secciones']) ? (r['secciones'] as unknown[]) : []) {
    const s = (x ?? {}) as Record<string, unknown>;
    const clave = claveSeccionIC(s['clave']);
    if (!clave) continue;
    const etiqueta = typeof s['etiqueta'] === 'string' && s['etiqueta'].trim()
      ? s['etiqueta'].trim()
      : (SECCIONES_IC.find((i) => i.clave === clave)?.etiqueta ?? clave);
    const pct = enteroNoNegativo(s['porcentaje']);
    const sec: SeccionFormulario = {
      clave,
      etiqueta,
      porcentaje: pct === null ? null : Math.min(100, pct),
      faltan: enteroNoNegativo(s['faltan']) ?? 0,
    };
    const ap = enteroNoNegativo(s['aplican']);
    const ll = enteroNoNegativo(s['llenos']);
    if (ap !== null && ll !== null) {
      sec.aplican = ap;
      sec.llenos = Math.min(ap, ll);
    }
    secciones.push(sec);
  }
  const faltantes: FaltanteFormulario[] = [];
  for (const x of Array.isArray(r['faltantes']) ? (r['faltantes'] as unknown[]) : []) {
    if (typeof x === 'string') {
      if (x.trim()) faltantes.push({ etiqueta: x, seccion: '' });
      continue;
    }
    const f = (x ?? {}) as Record<string, unknown>;
    const etiqueta = typeof f['etiqueta'] === 'string' ? f['etiqueta'] : '';
    if (etiqueta.trim()) faltantes.push({ etiqueta, seccion: claveSeccionIC(f['seccion']) });
  }
  return {
    porcentaje: Math.min(100, porcentaje),
    tramo: typeof r['tramo'] === 'string' ? r['tramo'] : '',
    aplican,
    llenos,
    secciones,
    faltantes,
  };
}
