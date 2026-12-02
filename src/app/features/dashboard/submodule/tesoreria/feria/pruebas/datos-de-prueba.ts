import { signal } from '@angular/core';

import type {
  ComboFeria, CondicionesFeria, ImagenCombo, ResumenFeria, VentaFeria, VentaRealizada,
} from '../servicios/feria-api';

/** Datos de ejemplo de las pruebas del bono feria, con la forma exacta que manda el servidor. */

export function comboDeEjemplo(cambios: Partial<ComboFeria> = {}): ComboFeria {
  return {
    id: 3, nombre: 'Combo aseo', categoria: 'Aseo', precio: 35000, descripcion: 'Jabón, crema y papel',
    activo: true, orden: 1, actualizado_por: 'comer@tuapo.co', actualizado_en: '2026-11-10T15:00:00Z',
    ...cambios,
  };
}

export function combosDeEjemplo(): ComboFeria[] {
  return [
    comboDeEjemplo(),
    comboDeEjemplo({ id: 4, nombre: 'Combo mercado', categoria: 'Mercado', precio: 120000, descripcion: null, orden: 2 }),
    comboDeEjemplo({ id: 5, nombre: 'Combo útiles', categoria: 'Útiles', precio: 48500, descripcion: null, orden: 3 }),
  ];
}

export function condicionesDeEjemplo(cambios: Partial<CondicionesFeria> = {}): CondicionesFeria {
  return {
    cuotas_por_defecto: 2, cuotas_maximas: 2, monto_maximo: 5000000, cantidad_maxima: 10,
    nombre_maximo: 35, categoria_maxima: 40, descripcion_maxima: 255, feria_maxima: 120,
    ejecutado_sin_reflejar_resta_cupo: false, puede_administrar: true,
    ...cambios,
  };
}

export function ventaRealizada(cambios: Partial<VentaRealizada> = {}): VentaRealizada {
  return {
    ok: true, reintento: false, venta_id: 41, transaccion_id: 10000700, codigo: 'FER-261111-0001',
    codigo_ejecucion: 'EJE-261111-0001', estado: 'ACTIVA',
    persona: { nombre: 'ANA MARIA PEREZ GOMEZ', numero_documento: '1099999001' },
    combo: { id: 3, nombre: 'Combo aseo', categoria: 'Aseo', precio: 35000 },
    cantidad: 1, monto: 35000, cuotas: 2, cupo_restante: 565000, feria: 'Feria Madrid', sede: 'SOACHA',
    vendido_por: 'cajera@tuapo.co', vendido_en: '2026-11-11T20:30:00Z', con_excepcion_de_rol: false, advertencias: [],
    ...cambios,
  };
}

export function ventaDeEjemplo(cambios: Partial<VentaFeria> = {}): VentaFeria {
  return {
    id: 41, codigo: 'FER-261111-0001', codigo_ejecucion: 'EJE-261111-0001', numero_documento: '1099999001',
    nombre: 'ANA MARIA PEREZ GOMEZ', combo_id: 3, combo: 'Combo aseo', categoria: 'Aseo', cantidad: 1,
    precio_unitario: 35000, monto: 35000, cuotas: 2, feria: 'Feria Madrid', sede: 'SOACHA', estado: 'ACTIVA',
    vendido_por: 'cajera@tuapo.co', vendido_en: '2026-11-11T20:30:00Z', dia: '2026-11-11',
    anulada_por: null, anulada_en: null, motivo_anulacion: null, transaccion_id: 10000700,
    ...cambios,
  };
}

export function resumenDeEjemplo(cambios: Partial<ResumenFeria> = {}): ResumenFeria {
  return {
    fecha: '2026-11-11', feria: null,
    totales: { ventas: 2, unidades: 3, monto: 155000, personas: 2, anuladas: 1, monto_anulado: 35000 },
    por_combo: [
      { combo_id: 4, combo: 'Combo mercado', categoria: 'Mercado', ventas: 1, unidades: 1, monto: 120000 },
      { combo_id: 3, combo: 'Combo aseo', categoria: 'Aseo', ventas: 1, unidades: 1, monto: 35000 },
    ],
    ferias: ['Feria Madrid'],
    ultimas: [
      ventaDeEjemplo({ id: 42, codigo: 'FER-261111-0002', numero_documento: '52000111', nombre: 'LUIS ROJAS', combo_id: 4, combo: 'Combo mercado', monto: 120000, precio_unitario: 120000 }),
      ventaDeEjemplo(),
      ventaDeEjemplo({ id: 40, codigo: 'FER-261111-0000', estado: 'ANULADA', anulada_por: 'comer@tuapo.co', anulada_en: '2026-11-11T20:40:00Z', motivo_anulacion: 'Cédula equivocada' }),
    ],
    ...cambios,
  };
}

/** Cuerpo de un rechazo del motor tal como lo devuelve `POST /feria/ventas` (409). */
export function rechazoDelMotor(motivo: string, cambios: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ok: false, codigo: 'RECHAZADA_POR_REGLAS',
    error: 'El monto solicitado ($35.000) supera el cupo disponible ($20.000). Tope $100.000 menos saldo pendiente $80.000.',
    reglas_incumplidas: [{ codigo: 'CUPO_DISPONIBLE', nombre: 'Cupo disponible', mensaje: 'No alcanza.' }],
    cupo_disponible: 20000, tope_aplicado: 100000, deuda_total: 80000, evaluacion_id: 88, motivo,
    persona: { nombre: 'ANA MARIA PEREZ GOMEZ', numero_documento: '1099999001', activo: true, bloqueado: false },
    combo: { id: 3, nombre: 'Combo aseo', precio: 35000 }, monto: 35000,
    ...cambios,
  };
}

/** Deja correr las promesas encadenadas (`firstValueFrom`, confirmaciones) entre un paso y el siguiente. */
export async function microtareas(vueltas = 12): Promise<void> {
  for (let i = 0; i < vueltas; i++) await Promise.resolve();
}

/** Sustituto de `SedeScopeService` para una cajera de una oficina normal (o transversal). */
export function sedeDePrueba(oficina = 'SOACHA', transversal = false) {
  return {
    trabajaDesdeTransversal: () => transversal,
    activa: () => (transversal ? 'ADMINISTRATIVOS' : oficina),
    tieneRol: (_rol: string) => false,
    oficinaParaRegistrar: jasmine.createSpy('oficinaParaRegistrar').and.callFake(async () => oficina),
  };
}

/** Una fila de `GET /combos/imagenes` (sin el contenido). */
export function imagenDeEjemplo(cambios: Partial<ImagenCombo> = {}): ImagenCombo {
  return { combo_id: 3, version: 1, tipo: 'image/jpeg', tamano: 48211, subida_en: '2026-11-20T15:00:00Z', ...cambios };
}

/**
 * Sustituto de `ImagenesCombos` para las pantallas que solo muestran las imágenes (la venta): sin HTTP.
 * `poner(id, url)` hace que ese combo «tenga» imagen; `poner(id, null)`, que no.
 */
export function imagenesDePrueba(urls: Record<number, string> = {}) {
  const mapa = signal<Record<number, string>>({ ...urls });
  return {
    disponible: signal<boolean | null>(true),
    url: (comboId: number): string | null => mapa()[comboId] ?? null,
    tiene: (comboId: number): boolean => comboId in mapa(),
    refrescar: jasmine.createSpy('refrescar'),
    recordar: jasmine.createSpy('recordar'),
    olvidar: jasmine.createSpy('olvidar'),
    poner: (comboId: number, url: string | null) => mapa.update(m => {
      const nuevo = { ...m };
      if (url === null) delete nuevo[comboId];
      else nuevo[comboId] = url;
      return nuevo;
    }),
  };
}
