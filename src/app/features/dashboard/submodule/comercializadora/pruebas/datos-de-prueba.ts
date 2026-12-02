import {
  Acta, Comprobante, CorreoDeEnvio, Envio, EnvioDetalle, EnvioRegistrado, FilaInventario, ItemEnvio, Oficina,
  PaginaDeEnvios, RecepcionRegistrada, ResumenInventario,
} from '../servicios/comercializadora-api';

/**
 * Respuestas de ejemplo de la API de comercializadora, tal como las arma el servidor (contrato
 * §3.12), para las pruebas de las pantallas. Solo las importan los `*.spec.ts`.
 */

/** Deja correr las promesas pendientes (los `await` de una acción) antes de seguir con la prueba. */
export async function microtareas(veces = 6): Promise<void> {
  for (let i = 0; i < veces; i++) await Promise.resolve();
}

export function oficinaDeEjemplo(cambios: Partial<Oficina> = {}): Oficina {
  return {
    id: 1, nombre: 'Soacha', destino: 'SOACHA', encargado_nombre: 'Karen Vargas',
    encargado_correo: 'soacha.encargada@tuapo.co', activa: true, tiene_correo: true,
    actualizado_por: null, actualizado_en: null, ...cambios,
  };
}

export function oficinasDeEjemplo(): Oficina[] {
  return [
    oficinaDeEjemplo(),
    oficinaDeEjemplo({ id: 3, nombre: 'Suba', destino: 'SUBA', encargado_nombre: null, encargado_correo: null, tiene_correo: false }),
    oficinaDeEjemplo({ id: 7, nombre: 'Zipaquirá', destino: 'ZIPAQUIRÁ', encargado_nombre: 'Luis Rojas', encargado_correo: 'zipa@tuapo.co' }),
  ];
}

export function correoDeEjemplo(cambios: Partial<CorreoDeEnvio> = {}): CorreoDeEnvio {
  return {
    enviado: true, estado: 'ENVIADO', destinatario: 'soacha.encargada@tuapo.co', error: null,
    enviado_en: '2026-11-12T15:00:02Z', intentos: 1, ...cambios,
  };
}

export function itemsDeEjemplo(recibidos = false): ItemEnvio[] {
  return [
    {
      id: 401, linea: 1, sku: 'PRD-261112-0001', nombre: 'Mercado', cantidad: 50, valor_unitario: 230000, subtotal: 11500000,
      cantidad_recibida: recibidos ? 48 : null, averias: recibidos ? 1 : null, faltantes: recibidos ? 2 : null,
      en_buen_estado: recibidos ? 47 : null, observacion_recepcion: recibidos ? 'Una caja rota' : null,
      lote_id: recibidos ? 10000001 : null,
    },
    {
      id: 402, linea: 2, sku: '741064', nombre: 'Kit aseo', cantidad: 10, valor_unitario: 48000, subtotal: 480000,
      cantidad_recibida: recibidos ? 10 : null, averias: recibidos ? 0 : null, faltantes: recibidos ? 0 : null,
      en_buen_estado: recibidos ? 10 : null, observacion_recepcion: null, lote_id: recibidos ? 10000002 : null,
    },
  ];
}

export function envioDeEjemplo(cambios: Partial<Envio> = {}): Envio {
  return {
    id: 40, numero: 'ENV-261112-0003', estado: 'ENVIADO', oficina_id: 1, oficina: 'Soacha', destino: 'SOACHA',
    observacion: 'Va en el camión de las 2', total: 11980000, total_unidades: 60, renglones: 2,
    productos: 'Mercado ×50 · Kit aseo ×10', items: itemsDeEjemplo(),
    enviado_por: 'comercializadora@tuapo.co', enviado_en: '2026-11-12T15:00:00Z', fecha_envio: '2026-11-12',
    correo: correoDeEjemplo(),
    acta_numero: null, recibido_por: null, recibido_en: null, fecha_recepcion: null, observacion_recepcion: null,
    con_novedad: false, acta_correo: null, anulado_por: null, anulado_en: null, motivo_anulacion: null,
    ...cambios,
  };
}

export function comprobanteDeEjemplo(cambios: Partial<Comprobante> = {}): Comprobante {
  return {
    numero: 'ENV-261112-0003', titulo: 'Comprobante de egreso de inventario', estado: 'ENVIADO', fecha: '2026-11-12',
    enviado_en: '2026-11-12T15:00:00Z', enviado_por: 'comercializadora@tuapo.co',
    empresa: { razon_social: 'COMERCIALIZADORA TS', nit: '901602948' }, origen: 'Comercializadora',
    destino: { id: 1, nombre: 'Soacha', destino: 'SOACHA', encargado_nombre: 'Karen Vargas', encargado_correo: 'soacha.encargada@tuapo.co' },
    items: [
      { linea: 1, sku: 'PRD-261112-0001', nombre: 'Mercado', cantidad: 50, valor_unitario: 230000, subtotal: 11500000 },
      { linea: 2, sku: '741064', nombre: 'Kit aseo', cantidad: 10, valor_unitario: 48000, subtotal: 480000 },
    ],
    total_unidades: 60, total: 11980000, observacion: 'Va en el camión de las 2',
    ...cambios,
  };
}

export function actaDeEjemplo(cambios: Partial<Acta> = {}): Acta {
  return {
    numero: 'ACT-261113-0001', titulo: 'Acta de recibido de mercancía', estado: 'RECIBIDO_CON_NOVEDAD', con_novedad: true,
    fecha: '2026-11-13', recibido_en: '2026-11-13T14:00:00Z', recibido_por: 'soacha@tuapo.co',
    empresa: { razon_social: 'COMERCIALIZADORA TS', nit: '901602948' },
    oficina: { id: 1, nombre: 'Soacha', destino: 'SOACHA', encargado_nombre: 'Karen Vargas', encargado_correo: 'soacha.encargada@tuapo.co' },
    envio: { id: 40, numero: 'ENV-261112-0003', fecha: '2026-11-12', enviado_por: 'comercializadora@tuapo.co', enviado_en: '2026-11-12T15:00:00Z', observacion: null },
    items: [
      { item_id: 401, linea: 1, sku: 'PRD-261112-0001', nombre: 'Mercado', cantidad_enviada: 50, cantidad_recibida: 48, averias: 1, faltantes: 2, en_buen_estado: 47, valor_unitario: 230000, observacion: 'Una caja rota', lote_id: 10000001 },
      { item_id: 402, linea: 2, sku: '741064', nombre: 'Kit aseo', cantidad_enviada: 10, cantidad_recibida: 10, averias: 0, faltantes: 0, en_buen_estado: 10, valor_unitario: 48000, observacion: null, lote_id: 10000002 },
    ],
    totales: { enviadas: 60, recibidas: 58, averias: 1, faltantes: 2, en_buen_estado: 57, valor_recibido: 11290000 },
    observacion: 'Llegó una caja rota',
    ...cambios,
  };
}

export function detalleDeEjemplo(cambios: Partial<EnvioDetalle> = {}): EnvioDetalle {
  return {
    ...envioDeEjemplo(),
    oficina_detalle: { id: 1, nombre: 'Soacha', destino: 'SOACHA', encargado_nombre: 'Karen Vargas', encargado_correo: 'soacha.encargada@tuapo.co', activa: true },
    comprobante: comprobanteDeEjemplo(),
    acta: null,
    ...cambios,
  };
}

/** Un envío ya recibido con novedad, con su acta. */
export function detalleRecibido(cambios: Partial<EnvioDetalle> = {}): EnvioDetalle {
  return detalleDeEjemplo({
    estado: 'RECIBIDO_CON_NOVEDAD', items: itemsDeEjemplo(true), acta_numero: 'ACT-261113-0001',
    recibido_por: 'soacha@tuapo.co', recibido_en: '2026-11-13T14:00:00Z', fecha_recepcion: '2026-11-13',
    observacion_recepcion: 'Llegó una caja rota', con_novedad: true,
    acta_correo: correoDeEjemplo({ destinatario: 'comercializadora.cs96@gmail.com' }), acta: actaDeEjemplo(),
    ...cambios,
  });
}

export function envioRegistrado(cambios: Partial<EnvioRegistrado> = {}): EnvioRegistrado {
  return { ok: true, repetido: false, ...detalleDeEjemplo(), ...cambios };
}

export function paginaDeEnvios(items: Envio[] = [envioDeEjemplo()], total?: number): PaginaDeEnvios {
  return {
    items, total: total ?? items.length, pagina: 0, por_pagina: 50,
    totales: {
      envios: total ?? items.length,
      unidades: items.reduce((s, e) => s + e.total_unidades, 0),
      valor: items.reduce((s, e) => s + e.total, 0),
    },
    por_estado: { ENVIADO: 3, RECIBIDO: 12, RECIBIDO_CON_NOVEDAD: 2, ANULADO: 1 },
  };
}

export function recepcionRegistrada(cambios: Partial<RecepcionRegistrada> = {}): RecepcionRegistrada {
  return {
    ok: true, repetido: false, id: 40, numero: 'ENV-261112-0003', estado: 'RECIBIDO_CON_NOVEDAD', acta: actaDeEjemplo(),
    lotes: [{ item_id: 401, lote_id: 10000001, sku: 'PRD-261112-0001', cantidad: 47 }, { item_id: 402, lote_id: 10000002, sku: '741064', cantidad: 10 }],
    correo: correoDeEjemplo({ destinatario: 'comercializadora.cs96@gmail.com' }),
    ...cambios,
  };
}

export function filaDeInventario(cambios: Partial<FilaInventario> = {}): FilaInventario {
  return {
    oficina: 'Soacha', oficina_id: 1, destino: 'SOACHA', sin_oficina: false, sku: '910833', producto: 'Mercado',
    recibido: 20, vendido: 17, disponible: 3, valor_unitario: 230000, valor_disponible: 690000, lotes: 1,
    en_transito: 50, por_reponer: true, ultima_recepcion: '2026-11-10T15:00:00Z', ...cambios,
  };
}

export function inventarioDeEjemplo(): FilaInventario[] {
  return [
    filaDeInventario(),
    filaDeInventario({ sku: '741064', producto: 'Kit aseo', recibido: 30, vendido: 4, disponible: 26, valor_unitario: 48000, valor_disponible: 1248000, en_transito: 0, por_reponer: false }),
    filaDeInventario({ oficina: 'Zipaquirá', oficina_id: 7, destino: 'ZIPAQUIRÁ', sku: '773194', recibido: 7, vendido: 7, disponible: 0, valor_unitario: 60000, valor_disponible: 0, en_transito: 0 }),
    filaDeInventario({ oficina: 'TOCANCIPÁ', oficina_id: null, destino: 'TOCANCIPÁ', sin_oficina: true, sku: '956048', recibido: 21, vendido: 1, disponible: 20, valor_unitario: 60000, valor_disponible: 1200000, en_transito: 0, por_reponer: false }),
  ];
}

export function resumenDeEjemplo(): ResumenInventario {
  const filas = inventarioDeEjemplo();
  const tarjeta = (oficina: string, oficina_id: number | null, destino: string, extra: Record<string, any> = {}) => ({
    oficina_id, oficina, destino, sin_oficina: oficina_id === null, activa: true, encargado_nombre: null,
    productos: 0, recibido: 0, vendido: 0, disponible: 0, valor_disponible: 0, agotados: 0, por_reponer: 0,
    en_transito_unidades: 0, en_transito_valor: 0, ultima_recepcion: null, ...extra,
  });
  return {
    generado_en: '2026-11-12T15:00:00Z', stock_minimo: 5,
    oficinas: [
      tarjeta('Soacha', 1, 'SOACHA', { productos: 2, recibido: 50, vendido: 21, disponible: 29, valor_disponible: 1938000, por_reponer: 1, en_transito_unidades: 50, en_transito_valor: 11500000 }),
      tarjeta('Suba', 3, 'SUBA', { en_transito_unidades: 12, en_transito_valor: 420000 }),
      tarjeta('Zipaquirá', 7, 'ZIPAQUIRÁ', { productos: 1, recibido: 7, vendido: 7, agotados: 1, por_reponer: 1 }),
      tarjeta('TOCANCIPÁ', null, 'TOCANCIPÁ', { productos: 1, recibido: 21, vendido: 1, disponible: 20, valor_disponible: 1200000 }),
    ],
    totales: {
      productos: 4, recibido: 78, vendido: 29, disponible: 49, agotados: 1, por_reponer: 2, en_transito_unidades: 62,
      valor_disponible: 3138000, en_transito_valor: 11920000,
    },
    por_reponer: [filas[2], filas[0]],
  };
}
