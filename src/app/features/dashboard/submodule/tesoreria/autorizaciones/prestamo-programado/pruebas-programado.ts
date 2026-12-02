import { ProgramadoCreado, PrestamoProgramado, QuincenaProgramados } from '../servicios/autorizaciones-api';

/**
 * Respuestas de ejemplo de `/gestion_tesoreria/v2/programados/**` (contrato §3.7) para las
 * pruebas del préstamo programado. Solo las importan los `*.spec.ts` de esta carpeta.
 */

export function quincenasDeEjemplo(): QuincenaProgramados[] {
  return [
    { quincena: '2026-11-15', en_estudio: 3, aprobados: 2, monto_aprobado: 450000 },
    { quincena: '2026-11-30', en_estudio: 1, aprobados: 0, monto_aprobado: 0 },
    { quincena: '2026-12-15', en_estudio: 0, aprobados: 0, monto_aprobado: 0 },
  ];
}

export function programadoDeEjemplo(cambios: Partial<PrestamoProgramado> = {}): PrestamoProgramado {
  return {
    id: 7, codigo: 'PRO-261111-0001', numero_documento: '1099999001', nombre: 'ANA MARIA PEREZ GOMEZ',
    temporal: 'APOYO LABORAL', finca: 'FLORES LA ESPERANZA', monto: 200000, cuotas: 4, valor_cuota: 50000,
    estado: 'EN_ESTUDIO', quincena_pago: '2026-11-15', solicitado_por: 'Laura Gómez',
    solicitado_en: '2026-11-11T15:30:00Z', estudiado_por: null, estudiado_en: null, motivo: null,
    observacion: null, transaccion_id: null, codigo_autorizacion: null,
    ...cambios,
  };
}

export function programadoCreado(cambios: Partial<ProgramadoCreado> = {}): ProgramadoCreado {
  return {
    ok: true, id: 7, codigo: 'PRO-261111-0001', estado: 'EN_ESTUDIO', monto: 200000, cuotas: 4,
    quincena_pago: '2026-11-15', solicitado_por: 'Laura Gómez', solicitado_en: '2026-11-11T15:30:00Z',
    evaluacion: { aprobado: true, motivo: null, cupo_disponible: 250000, reglas: [] },
    ...cambios,
  };
}

export function paginaDe<T>(items: T[], total = items.length, pagina = 0, porPagina = 50) {
  return { items, total, pagina, por_pagina: porPagina };
}
