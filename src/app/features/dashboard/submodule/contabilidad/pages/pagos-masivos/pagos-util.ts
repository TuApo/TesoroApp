/**
 * Estado de pago de una liquidación de nómina a partir de sus lotes (lo usan Pagos masivos y Nómina).
 * Regla del backend: un lote en curso (en aprobación, aprobado o enviado) bloquea otro; con los anteriores
 * cerrados (pagado, pagado parcial o anulado) se arma un lote COMPLEMENTARIO con quienes aún no cobraron.
 */
export interface LoteResumen {
  id: string;
  numero: string;
  estado: string;
  origen_ref: string | null;
  creado_en: string;
  rechazadas?: number | null;
  excluidos?: number | null;
  pendientes?: number | null;
}

export type SituacionPago = 'LIBRE' | 'EN_CURSO' | 'PENDIENTES' | 'PAGADA';

export interface EstadoPagoLiquidacion {
  situacion: SituacionPago;
  /** Lote más reciente no anulado (el que se muestra con «Ver pago»). */
  lote: LoteResumen | null;
  /** Rechazados + excluidos del último lote cerrado (lo que un complementario intentaría pagar). */
  porPagar: number;
}

const EN_CURSO = new Set(['BORRADOR', 'EN_APROBACION', 'APROBADO', 'ENVIADO']);

export function estadoPagoLiquidacion(lotes: LoteResumen[], runPk: string): EstadoPagoLiquidacion {
  const propios = lotes.filter(l => l.origen_ref === runPk && l.estado !== 'ANULADO')
    .sort((a, b) => (a.creado_en < b.creado_en ? 1 : a.creado_en > b.creado_en ? -1 : 0));
  if (!propios.length) return { situacion: 'LIBRE', lote: null, porPagar: 0 };
  // Un pagado parcial con pagos aún sin respuesta del banco tampoco está cerrado: se termina con otra entrega.
  const enCurso = propios.find(l => EN_CURSO.has(l.estado) || (l.estado === 'PAGADO_PARCIAL' && Number(l.pendientes ?? 0) > 0));
  if (enCurso) return { situacion: 'EN_CURSO', lote: enCurso, porPagar: 0 };
  const ultimo = propios[0];
  const porPagar = Number(ultimo.rechazadas ?? 0) + Number(ultimo.excluidos ?? 0);
  return { situacion: porPagar > 0 ? 'PENDIENTES' : 'PAGADA', lote: ultimo, porPagar };
}

export function estadosPagoPorLiquidacion(lotes: LoteResumen[]): Map<string, EstadoPagoLiquidacion> {
  const m = new Map<string, EstadoPagoLiquidacion>();
  for (const ref of new Set(lotes.map(l => l.origen_ref).filter((x): x is string => !!x))) m.set(ref, estadoPagoLiquidacion(lotes, ref));
  return m;
}
