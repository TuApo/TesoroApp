import type {
  MovimientoHistorial, OpcionesFiltroHistorial, PaginaHistorial, TotalesHistorial,
} from '../../historial/servicios/historial-api';
import type {
  CargaSaldos, DetalleCarga, FilaCruce, Previsualizacion, RetiradoConSaldo,
} from '../../consulta/servicios/saldos-api';
import type { FilaSimulada, Simulacion } from '../../personal-activo/servicios/activos-api';
import type { MiniTablero, TableroTesoreria } from '../servicios/informes-api';

/**
 * Respuestas de ejemplo de la API v2 de historial e informes, tal como las describe el contrato
 * (§3.5 y §3.8), para las pruebas de las pantallas de consulta. Solo las importan los `*.spec.ts`.
 */

export function movimientoDeEjemplo(cambios: Partial<MovimientoHistorial> = {}): MovimientoHistorial {
  return {
    id: 10000611,
    numero_documento: '1099999001',
    nombre: 'ANA MARIA PEREZ GOMEZ',
    autorizado_en: '2026-11-11T23:05:00Z',
    tipo_operacion: 'MERCADO',
    concepto: 'Mercado',
    monto_autorizado: 150000,
    monto_ejecutado: 142500,
    estado: 'EJECUTADA',
    autorizado_por: 'NATHALIA OVALLE',
    ejecutado_por: 'CAJERA SOACHA',
    ejecutado_en: '2026-11-12T00:10:00Z',
    cuotas: 2,
    observacion: null,
    temporal: 'APOYO LABORAL',
    finca: 'FLORES LA ESPERANZA',
    sede_autorizacion: 'SOACHA',
    sede_ejecucion: 'SOACHA',
    codigo_autorizacion: 'MER-261111-0007',
    codigo_ejecucion: 'EJE-261111-0003',
    origen: 'MOSTRADOR',
    forma_pago: null,
    giro_estado: null,
    vence_en: '2026-11-26T23:05:00Z',
    atipica: false,
    ...cambios,
  };
}

export function paginaHistorial(
  items: MovimientoHistorial[], total = items.length,
  totales: TotalesHistorial | null = { monto_autorizado: 0, monto_ejecutado: 0, atipicas: 0 },
  pagina = 0, porPagina = 50,
): PaginaHistorial {
  return { items, total, pagina, por_pagina: porPagina, totales };
}

export function opcionesDeFiltro(cambios: Partial<OpcionesFiltroHistorial> = {}): OpcionesFiltroHistorial {
  return {
    temporales: ['APOYO LABORAL', 'TU ALIANZA'],
    sedes: ['FONTIBON', 'SOACHA', 'ZIPAQUIRA_CENTRO'],
    autorizadores: ['HEIDY TORRES', 'NATHALIA OVALLE'],
    origenes: ['ESCRITORIO', 'MOSTRADOR', 'FERIA'],
    estados: ['PENDIENTE', 'EJECUTADA', 'ANULADA'],
    tipos_operacion: ['MERCADO', 'FERIA', 'CALAMIDAD', 'PROGRAMADO', 'OTRO'],
    ejecutores: ['CAJERA SOACHA'],
    ...cambios,
  };
}

export function miniDeEjemplo(cambios: Partial<MiniTablero> = {}): MiniTablero {
  return {
    hoy: { cantidad: 12, monto_autorizado: 1250000, monto_ejecutado: 900000 },
    pendientes: { cantidad: 34, monto: 3400000 },
    mes: { cantidad: 420, monto_autorizado: 52345000, monto_ejecutado: 48100000 },
    ultimos_7_dias: [],
    ...cambios,
  };
}

export function tableroDeEjemplo(cambios: Partial<TableroTesoreria> = {}): TableroTesoreria {
  return {
    rango: { desde: '2026-11-01', hasta: '2026-11-11' },
    kpis: {
      autorizado: { cantidad: 420, monto: 52345000 },
      ejecutado: { cantidad: 380, monto: 48100000 },
      pendiente: { cantidad: 34, monto: 3400000 },
      anulado: { cantidad: 6, monto: 845000 },
      personas: 395,
      ticket_promedio: 126579,
      diferencia_ejecucion: -1245000,
      atipicas: 0,
    },
    por_tipo: [
      { tipo_operacion: 'MERCADO', cantidad: 350, monto_autorizado: 41000000, monto_ejecutado: 38500000 },
      { tipo_operacion: 'CALAMIDAD', cantidad: 40, monto_autorizado: 8000000, monto_ejecutado: 7600000 },
      { tipo_operacion: 'FERIA', cantidad: 30, monto_autorizado: 3345000, monto_ejecutado: 2000000 },
    ],
    serie_diaria: [
      { fecha: '2026-11-09', cantidad: 120, monto_autorizado: 15000000, monto_ejecutado: 14000000 },
      { fecha: '2026-11-10', cantidad: 140, monto_autorizado: 17345000, monto_ejecutado: 16100000 },
      { fecha: '2026-11-11', cantidad: 160, monto_autorizado: 20000000, monto_ejecutado: 18000000 },
    ],
    por_sede: [
      { sede: 'SOACHA', cantidad: 200, monto: 26000000 },
      { sede: 'ZIPAQUIRA_CENTRO', cantidad: 120, monto: 15345000 },
      { sede: 'SIN DATO', cantidad: 100, monto: 11000000 },
    ],
    por_autorizador: [
      { autorizado_por: 'NATHALIA OVALLE', cantidad: 300, monto: 40000000 },
      { autorizado_por: 'HEIDY TORRES', cantidad: 120, monto: 12345000 },
    ],
    por_temporal: [
      { temporal: 'APOYO LABORAL', cantidad: 260, monto: 33000000 },
      { temporal: 'TU ALIANZA', cantidad: 160, monto: 19345000 },
    ],
    por_cuotas: [
      { cuotas: 1, cantidad: 100, monto: 9000000 },
      { cuotas: 2, cantidad: 290, monto: 38345000 },
      { cuotas: 4, cantidad: 30, monto: 5000000 },
    ],
    top_personas: [
      { numero_documento: '1099999001', nombre: 'ANA MARIA PEREZ GOMEZ', cantidad: 3, monto: 800000 },
      { numero_documento: '1099999002', nombre: 'LUIS ROJAS', cantidad: 2, monto: 400000 },
      { numero_documento: 'X1234567', nombre: null, cantidad: 1, monto: 250000 },
    ],
    ...cambios,
  };
}

// ── Saldos (contrato §3.9; claves reales del lote L-T-B4) ──────────────────────────────────────────

export function filaCruce(cambios: Partial<FilaCruce> = {}): FilaCruce {
  return {
    fila: 2, cedula: '1099999001', nombre: 'ANA MARIA PEREZ GOMEZ', temporal: 'APOYO LABORAL', activo: true,
    saldo_actual: 200000, saldo_nuevo: 100000, diferencia: -100000, fondo_actual: 25000, fondo_nuevo: 30000,
    estado: 'OK', mensaje: null,
    ...cambios,
  };
}

/** Un cruce de siete filas con un caso de cada tipo. */
export function previsualizacionDeEjemplo(cambios: Partial<Previsualizacion> = {}): Previsualizacion {
  return {
    huella: 'a'.repeat(64),
    fecha_corte: '2026-11-15',
    resumen: {
      filas: 7, validas: 4, no_encontradas: 1, invalidas: 1, duplicadas: 1, sin_cambio: 1, suben: 1, bajan: 2,
      total_saldo_actual: 650000, total_saldo_nuevo: 520000,
    },
    filas: [
      filaCruce(),
      filaCruce({ fila: 3, cedula: '1099999002', nombre: 'LUIS ROJAS', saldo_actual: 150000, saldo_nuevo: 70000, diferencia: -80000, fondo_actual: 0, fondo_nuevo: 0 }),
      filaCruce({ fila: 4, cedula: '1099999003', nombre: 'DIANA CUBILLOS', saldo_actual: 100000, saldo_nuevo: 150000, diferencia: 50000, fondo_actual: 0, fondo_nuevo: 0, mensaje: 'La persona esta inactiva en tesoreria', activo: false }),
      filaCruce({ fila: 5, cedula: '1099999004', nombre: 'PEDRO LEON', saldo_actual: 200000, saldo_nuevo: 200000, diferencia: 0, estado: 'SIN_CAMBIO', fondo_actual: 0, fondo_nuevo: 0 }),
      filaCruce({ fila: 6, cedula: '99999999', nombre: null, temporal: null, activo: null, saldo_actual: null, saldo_nuevo: 1000, diferencia: null, fondo_actual: null, fondo_nuevo: null, estado: 'NO_EXISTE', mensaje: 'La cedula no esta en tesoreria' }),
      filaCruce({ fila: 7, cedula: 'ABC', nombre: null, temporal: null, activo: null, saldo_actual: null, saldo_nuevo: null, diferencia: null, fondo_actual: null, fondo_nuevo: null, estado: 'INVALIDA', mensaje: 'La cedula no es valida' }),
      filaCruce({ fila: 8, cedula: '1099999001', saldo_actual: null, saldo_nuevo: 5, diferencia: null, fondo_actual: null, fondo_nuevo: null, estado: 'DUPLICADA', mensaje: 'Cedula repetida con valores distintos (filas 2, 8): no se toma ninguna' }),
    ],
    carga_id: 12,
    aplicar_habilitado: false,
    ...cambios,
  };
}

export function cargaDeEjemplo(cambios: Partial<CargaSaldos> = {}): CargaSaldos {
  return {
    id: 12, estado: 'PREVISUALIZADA', origen: 'EXCEL', nombre_archivo: 'saldos_nov.xlsx', fecha_corte: '2026-11-15',
    huella: 'a'.repeat(64), resumen: previsualizacionDeEjemplo().resumen, actualizadas: null, omitidas: null,
    ejecuciones_marcadas: null, observacion: null, creado_por: 'NATHALIA OVALLE', creado_en: '2026-11-15T15:30:00Z', aplicado_en: null,
    ...cambios,
  };
}

export function detalleDeCarga(cambios: Partial<DetalleCarga> = {}): DetalleCarga {
  const filas = previsualizacionDeEjemplo().filas.map(f => ({ ...f, aplicada: false }));
  return { ...cargaDeEjemplo(), filas: { items: filas, total: filas.length, pagina: 0, por_pagina: 50 }, ...cambios };
}

export function retiradoDeEjemplo(cambios: Partial<RetiradoConSaldo> = {}): RetiradoConSaldo {
  return {
    numero_documento: '1099999001', nombre: 'ANA MARIA PEREZ GOMEZ', temporal: 'APOYO LABORAL', finca: 'FLORES LA ESPERANZA',
    deuda_total: 200000, desglose: { saldos: 120000, mercados: 80000 }, actualizado_en: '2026-10-30T15:00:00Z',
    ...cambios,
  };
}

// ── Personal activo (contrato §3.10) ────────────────────────────────────────────────────────────

/** Las cifras del 11-nov-2026 con los datos de producción (lote L-T-B4). */
export function simulacionDeEjemplo(cambios: Partial<Simulacion> = {}): Simulacion {
  return {
    id: 3, generado_en: '2026-11-12T01:40:00Z', generado_por: 'NATHALIA OVALLE', fuente: 'db_hr.tabla_contratacion_ContratoCandidato',
    resumen: {
      activar: 41216, inactivar: 97, crear: 24378, sin_cambio: 6703, activos_contratacion: 72297, activos_tesoreria: 6800,
      inactivar_con_deuda: 23, activos_sin_contrato: 40, activar_ingreso_reciente: 1855, crear_ingreso_reciente: 3724, dias_ingreso_reciente: 90,
    },
    fecha_referencia: '2026-11-11', duracion_ms: 5200, detalle_disponible: true,
    ...cambios,
  };
}

export function filaSimulada(cambios: Partial<FilaSimulada> = {}): FilaSimulada {
  return {
    numero_documento: '1099999001', nombre: 'ANA MARIA PEREZ GOMEZ', accion: 'INACTIVAR',
    motivo: 'Su contrato mas reciente tiene fecha de retiro', motivo_codigo: 'CONTRATO_RETIRADO',
    contrato: { fecha_ingreso: '2025-03-02', fecha_retiro: '2026-10-15', temporal: 'APOYO LABORAL', empresa_usuaria: 'FLORES LA ESPERANZA', centro_costo: 'POSCOSECHA', activo: false },
    tesoreria: { existe: true, activo: true, ingreso: '2/03/2025', temporal: 'APOYO LABORAL', deuda_total: 120000 },
    ...cambios,
  };
}

/** Deja correr las promesas pendientes (descargas y libranzas se resuelven con `await`). */
export async function microtareas(vueltas = 6): Promise<void> {
  for (let i = 0; i < vueltas; i++) await Promise.resolve();
}
