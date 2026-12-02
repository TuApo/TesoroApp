/**
 * Cómo se nombran en pantalla los tipos de operación y los estados que manda la API v2.
 * Un solo sitio para que «PENDIENTE» no sea «Pendiente» en una tabla y «Sin recoger» en otra.
 */

const TIPOS: Record<string, string> = {
  MERCADO: 'Mercado',
  FERIA: 'Feria',
  CALAMIDAD: 'Calamidad',
  PROGRAMADO: 'Programado',
  OTRO: 'Otro',
};

/** `MERCADO` → `Mercado`. Para los históricos sin tipo se muestra el concepto guardado. */
export function etiquetaTipo(tipo: string | null | undefined, concepto?: string | null): string {
  const clave = String(tipo ?? '').toUpperCase();
  if (clave && clave !== 'OTRO' && TIPOS[clave]) return TIPOS[clave];
  return (concepto && concepto.trim()) || TIPOS[clave] || '—';
}

const ESTADOS: Record<string, { texto: string; clase: string }> = {
  PENDIENTE: { texto: 'Pendiente', clase: 'ambar' },
  EJECUTADA: { texto: 'Ejecutada', clase: 'verde' },
  ANULADA: { texto: 'Anulada', clase: 'gris' },
  VENCIDA: { texto: 'Vencida', clase: 'gris' },
  GIRADO: { texto: 'Girado', clase: 'verde' },
  EN_ESTUDIO: { texto: 'En estudio', clase: 'azul' },
  APROBADO: { texto: 'Aprobado', clase: 'verde' },
  PAGADO: { texto: 'Pagado', clase: 'verde' },
  NEGADO: { texto: 'Negado', clase: 'rojo' },
  ANULADO: { texto: 'Anulado', clase: 'gris' },
};

export function etiquetaEstado(estado: string | null | undefined): string {
  const clave = String(estado ?? '').toUpperCase();
  return ESTADOS[clave]?.texto ?? (estado ? String(estado) : '—');
}

/** Clase de color del chip (`tsr-chip verde|ambar|rojo|azul|gris`). */
export function claseEstado(estado: string | null | undefined): string {
  return ESTADOS[String(estado ?? '').toUpperCase()]?.clase ?? 'gris';
}

/** Tono del badge de `tabla-estandar` para el mismo estado. */
export function tonoEstado(estado: string | null | undefined): 'ok' | 'warn' | 'danger' | 'info' | 'neutro' {
  switch (claseEstado(estado)) {
    case 'verde': return 'ok';
    case 'ambar': return 'warn';
    case 'rojo': return 'danger';
    case 'azul': return 'info';
    default: return 'neutro';
  }
}

const FORMAS_PAGO: Record<string, string> = {
  EFECTIVO: 'Efectivo / caja menor',
  TRANSFERENCIA: 'Transferencia',
};

export function etiquetaFormaPago(forma: string | null | undefined): string {
  const clave = String(forma ?? '').toUpperCase();
  return FORMAS_PAGO[clave] ?? (forma ? String(forma) : '—');
}

/** Nombre de sede legible: `SOACHA_CENTRO` → `SOACHA CENTRO`. */
export function etiquetaSede(sede: string | null | undefined): string {
  return String(sede ?? '').replace(/_/g, ' ').trim();
}
