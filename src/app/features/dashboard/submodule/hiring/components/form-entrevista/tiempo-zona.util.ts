/**
 * «¿Hace cuánto vive en la zona?» guardado → opción del catálogo HACE_CUENTO_ZONA.
 *
 * El formulario público guarda la opción del catálogo tal cual («MAS DE 1 ANIO»,
 * «MENOS DE 3 MESES», «TODO LA VIDA»...). La entrevista tenía su propia lista fija
 * (UN_MES, MAS_DE_2_MESES, MAS_DE_6_MESES, LIFETIME) y traducía por el primer número
 * del texto: «Más de 1 año» y «Menos de 1 año» salían como «Un mes» y «Menos de 3
 * meses» como «Más de 2 meses», y el guardado escribía eso encima (caso 2026-11-04:
 * 42 de 142 fichas del formulario nuevo).
 *
 * Aquí NO se reinterpreta nada: el valor se casa con una opción por clave (sin tildes,
 * guiones bajos ni signos) y, si no casa, se conserva tal cual y se ofrece como opción
 * propia para que no se pierda al guardar.
 */
import type { CatalogValue } from '../../../users/services/gestion-parametrizacion/gestion-parametrizacion.service';

/** Sin tildes, en mayúscula, signos y guiones bajos como espacio; «toda» = «todo». */
export const claveTiempoZona = (v: unknown): string =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .replace(/^TODA LA VIDA$/, 'TODO LA VIDA')
    .replace(/\bANO\b/g, 'ANIO');

/**
 * Códigos que dejó la lista fija vieja de la entrevista. Solo `LIFETIME` tiene una
 * opción con el MISMO significado en el catálogo; los demás no tienen equivalente
 * exacto («un mes» no es «menos de 3 meses») y se muestran como respuesta anterior.
 */
const EQUIVALENTE_LEGADO: Record<string, string> = { LIFETIME: 'TODO LA VIDA' };

const ETIQUETA_LEGADO: Record<string, string> = {
  UN_MES: 'Un mes',
  MAS_DE_2_MESES: 'Más de 2 meses',
  MAS_DE_6_MESES: 'Más de 6 meses',
};

/**
 * Opciones del catálogo listas para el mat-select. Dos filas del catálogo no traen
 * `codigo` (solo `nombre`): el valor que guarda el formulario público es ese nombre.
 */
export function opcionesTiempoZona(filas: readonly CatalogValue[] | null | undefined): CatalogValue[] {
  const vistos = new Set<string>();
  return [...(filas ?? [])]
    .map((f) => {
      const valor = String(f?.['codigo'] || f?.['nombre'] || '').trim();
      const texto = String(f?.['descripcion'] || f?.['nombre'] || valor).trim();
      return { codigo: valor, descripcion: texto, orden: Number(f?.['orden'] ?? 999) } as CatalogValue;
    })
    .filter((o) => {
      const k = claveTiempoZona(o['codigo']);
      if (!k || vistos.has(k)) return false;
      vistos.add(k);
      return true;
    })
    .sort((a, b) => Number(a['orden']) - Number(b['orden']));
}

export interface TiempoZonaResuelto {
  /** Lo que va al control: el código del catálogo o el texto guardado tal cual. */
  valor: string;
  /** `false` = no es una opción del catálogo; hay que pintarlo como opción propia. */
  enCatalogo: boolean;
}

export function resolverTiempoZona(raw: unknown, opciones: readonly CatalogValue[]): TiempoZonaResuelto {
  const guardado = String(raw ?? '').trim();
  if (!guardado) return { valor: '', enCatalogo: true };
  const buscada = claveTiempoZona(EQUIVALENTE_LEGADO[guardado.toUpperCase()] ?? guardado);
  const op = opciones.find(
    (o) => claveTiempoZona(o['codigo']) === buscada || claveTiempoZona(o['descripcion']) === buscada,
  );
  return op ? { valor: String(op['codigo']), enCatalogo: true } : { valor: guardado, enCatalogo: false };
}

/** Texto de la opción propia para un valor que no está en el catálogo. */
export function etiquetaTiempoZonaAnterior(valor: string): string {
  return `${ETIQUETA_LEGADO[valor.toUpperCase()] ?? valor} (respuesta anterior)`;
}
