import { PaginaCalamidad, PrestamoCalamidad as Calamidad } from '../servicios/autorizaciones-api';

/**
 * Respuestas de ejemplo de calamidad y giros (contrato §3.6) para las pruebas de
 * `prestamo-calamidad` y `giros`. Solo las importan los `*.spec.ts`.
 */

export function prestamoDeEjemplo(cambios: Partial<Calamidad> = {}): Calamidad {
  return {
    id: 10000801,
    codigo_autorizacion: 'CAL-261111-0001',
    numero_documento: '1099999001',
    nombre: 'ANA MARIA PEREZ GOMEZ',
    temporal: 'APOYO LABORAL',
    ingreso: '2026-03-02',
    monto: 200000,
    cuotas: 4,
    forma_pago: 'TRANSFERENCIA',
    estado: 'PENDIENTE',
    autorizado_en: '2026-11-11T15:30:00Z',
    autorizado_por: 'Laura Gómez',
    observacion: 'Calamidad doméstica',
    giro: { estado: 'PENDIENTE', fecha_giro: null, girado_por: null, girado_en: null, referencia: null },
    ...cambios,
  };
}

export function prestamoGirado(cambios: Partial<Calamidad> = {}): Calamidad {
  return prestamoDeEjemplo({
    id: 10000802,
    codigo_autorizacion: 'CAL-261110-0004',
    estado: 'EJECUTADA',
    giro: {
      estado: 'GIRADO', fecha_giro: '2026-11-10', girado_por: 'Marta Contadora',
      girado_en: '2026-11-10T20:15:00Z', referencia: 'TRF-55021',
    },
    ...cambios,
  });
}

export function paginaDeCalamidad(
  items: Calamidad[], total = items.length, pagina = 0, totales?: Record<string, number | null>,
): PaginaCalamidad {
  return { items, total, pagina, por_pagina: 50, ...(totales ? { totales } : {}) };
}
