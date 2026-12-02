import {
  AutorizacionCreada, AutorizacionPendiente, DetalleEjecucion, PanelPersona,
} from '../servicios/autorizaciones-api';

/**
 * Respuestas de ejemplo de la API v2, tal como las describe el contrato (§3.2–§3.4), para las
 * pruebas de las pantallas de autorizaciones. Solo las importan los `*.spec.ts`.
 */

/** Cambios parciales sobre un panel: se mezclan con el de ejemplo, bloque a bloque. */
export type CambiosDePanel = { [K in keyof PanelPersona]?: any };

export function panelDeEjemplo(cambios: CambiosDePanel = {}): PanelPersona {
  const base: PanelPersona = {
    existe: true,
    numero_documento: '1099999001',
    persona: {
      nombre: 'ANA MARIA PEREZ GOMEZ', codigo: 'C-4521', temporal: 'APOYO LABORAL', finca: 'FLORES LA ESPERANZA',
      centro_costo: 'FLORES LA ESPERANZA', ingreso: '2026-03-02', ingreso_texto: '2/03/2026', dias_trabajados: 254,
      activo: true, bloqueado: false, observacion_bloqueo: null,
      empresa: { clave: 'APOYO', razon_social: 'Apoyo Laboral TS SAS', nit: '900814587' },
    },
    cupo: {
      aprobado: true, motivo: null, tope_aplicado: 800000, deuda_total: 120000, comprometido_pendiente: 50000,
      ejecutado_sin_reflejar: 30000, cupo_disponible: 600000, con_excepcion_de_rol: false, reglas: [], advertencias: [],
    },
    fondo: { pertenece: false, descuento: 0 },
    condiciones: {
      multiplo: 10000, cuotas_por_defecto: 2, cuotas_maximas: 6, cuotas_sin_observacion: 2, monto_maximo: 0,
      formas_pago: null,
    },
    historial_reciente: [],
    hoy: { cantidad: 0, monto: 0, sedes: [] },
  };
  const salida: any = { ...base };
  for (const [clave, valor] of Object.entries(cambios)) {
    const actual = (base as any)[clave];
    salida[clave] = valor && typeof valor === 'object' && !Array.isArray(valor) && actual && typeof actual === 'object'
      ? { ...actual, ...valor }
      : valor;
  }
  return salida as PanelPersona;
}

export function autorizacionCreada(cambios: Partial<AutorizacionCreada> = {}): AutorizacionCreada {
  return {
    ok: true, id: 10000700, codigo_autorizacion: 'MER-261111-0007', tipo_operacion: 'MERCADO', estado: 'PENDIENTE',
    monto: 150000, cuotas: 2, observacion: null, forma_pago: null, autorizado_por: 'Laura Gómez',
    autorizado_en: '2026-11-11T15:30:00Z', vence_en: '2026-11-26T15:30:00Z', cupo_restante: 450000,
    con_excepcion_de_rol: false, advertencias: [],
    ...cambios,
  };
}

export function pendienteDeEjemplo(cambios: Partial<AutorizacionPendiente> = {}): AutorizacionPendiente {
  return {
    id: 10000700, codigo_autorizacion: 'MER-261111-0007', numero_documento: '1099999001', nombre: 'ANA MARIA PEREZ GOMEZ',
    monto_autorizado: 150000, cuotas: 2, autorizado_en: '2026-11-11T15:30:00Z', autorizado_por: 'Laura Gómez',
    sede_autorizacion: 'SOACHA', vence_en: '2026-11-26T15:30:00Z', dias_para_vencer: 15, observacion: null,
    ...cambios,
  };
}

export function detalleDeEjecucion(cambios: Partial<DetalleEjecucion> = {}): DetalleEjecucion {
  return {
    autorizacion: { ...pendienteDeEjemplo(), estado: 'PENDIENTE' },
    persona: { nombre: 'ANA MARIA PEREZ GOMEZ', numero_documento: '1099999001', temporal: 'APOYO LABORAL' },
    cupo_disponible: 450000,
    permite_exceso: false,
    maximo_ejecutable: 150000,
    puede_exceder_cupo: false,
    ...cambios,
  };
}

/**
 * Escribe en un `<app-tes-campo-fecha>` como lo haría una persona (DD/MM/AAAA o AAAA-MM-DD) y lo confirma:
 * la casilla lee con `input` y avisa el cambio con `change`.
 */
export function escribirFecha(campo: HTMLInputElement, texto: string): void {
  campo.value = texto;
  campo.dispatchEvent(new Event('input'));
  campo.dispatchEvent(new Event('change'));
}

/** `AAAA-MM-DD` → `DD/MM/AAAA`, como lo muestra el campo de fecha común. */
export function comoDmy(dia: string): string {
  const [a, m, d] = dia.split('-');
  return `${d}/${m}/${a}`;
}

/** Deja correr las promesas encadenadas (confirmaciones, `firstValueFrom`) entre un paso y el siguiente. */
export async function microtareas(vueltas = 12): Promise<void> {
  for (let i = 0; i < vueltas; i++) await Promise.resolve();
}

/** Sustituto de `SedeScopeService` para una cajera de una oficina normal. */
export function sedeDePrueba(oficina = 'SOACHA', transversal = false) {
  return {
    trabajaDesdeTransversal: () => transversal,
    activa: () => oficina,
    tieneRol: (_rol: string) => false,
    oficinaParaRegistrar: jasmine.createSpy('oficinaParaRegistrar').and.callFake(async () => oficina),
  };
}

