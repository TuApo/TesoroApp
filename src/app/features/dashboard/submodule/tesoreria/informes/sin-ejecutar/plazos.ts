import type { CantidadMonto, CorteSinEjecutar, FilaSinEjecutar } from '../../compartido/servicios/informes-api';

/**
 * Cómo se parte un bono sin marcar como ejecutado según su plazo (L-T-F11corte, 13-nov):
 *
 *  - **Vigente**: dentro del plazo (`AUTORIZACION_DIAS_VIGENCIA`).
 *  - **Fuera de plazo**: de más de N días, pero NO vence (F11 apagado, o autorizado antes de su corte). Sigue
 *    restando cupo y hay que perseguirlo igual.
 *  - **Vencida**: fuera de plazo Y vencida de verdad (F11 encendido y autorizada desde su corte). Ya no resta cupo.
 *
 * Las tres partes suman el total. Todo sale del servidor: aquí solo se reparte lo que manda.
 *
 * Compatibilidad con el servidor anterior (sin `fuera_de_plazo`): allí «vencidas» contaba la antigüedad sin
 * mirar si el vencimiento estaba encendido; con el vencimiento apagado esas son «fuera de plazo», no vencidas.
 */
export interface PartesPlazo {
  vigentes: CantidadMonto;
  fueraDePlazo: CantidadMonto;
  vencidas: CantidadMonto;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function par(cantidad: unknown, monto: unknown): CantidadMonto {
  return { cantidad: num(cantidad), monto: num(monto) };
}

const resta = (a: CantidadMonto, b: CantidadMonto): CantidadMonto =>
  ({ cantidad: Math.max(0, a.cantidad - b.cantidad), monto: Math.max(0, a.monto - b.monto) });

const CERO: CantidadMonto = { cantidad: 0, monto: 0 };

/**
 * Reparte un total en vigentes / fuera de plazo (sin vencer) / vencidas.
 * `fuera` = lo que manda el servidor en `fuera_de_plazo` (incluye las vencidas), o `null` si es el servidor anterior.
 */
export function partir(total: CantidadMonto, vigentes: CantidadMonto | null, vencidas: CantidadMonto,
                       fuera: CantidadMonto | null, vencimientoActivo: boolean): PartesPlazo {
  if (fuera) {
    return {
      vigentes: vigentes ?? resta(total, fuera),
      fueraDePlazo: resta(fuera, vencidas),
      vencidas,
    };
  }
  // Servidor anterior: «vencidas» = de más de N días. Solo son vencidas de verdad con el vencimiento encendido.
  return {
    vigentes: vigentes ?? resta(total, vencidas),
    fueraDePlazo: vencimientoActivo ? CERO : vencidas,
    vencidas: vencimientoActivo ? vencidas : CERO,
  };
}

/** Las tres partes del resumen del informe. */
export function partesDelResumen(r: {
  cantidad: number; monto: number; vigentes: CantidadMonto; vencidas: CantidadMonto; fuera_de_plazo?: CantidadMonto | null;
}, vencimientoActivo: boolean): PartesPlazo {
  return partir(par(r.cantidad, r.monto), par(r.vigentes?.cantidad, r.vigentes?.monto), par(r.vencidas?.cantidad, r.vencidas?.monto),
    r.fuera_de_plazo ? par(r.fuera_de_plazo.cantidad, r.fuera_de_plazo.monto) : null, vencimientoActivo);
}

/** Las tres partes de un grupo (por cajera o por punto). */
export function partesDelCorte(c: CorteSinEjecutar, vencimientoActivo: boolean): PartesPlazo {
  const hayVigentes = c.vigentes !== null && c.vigentes !== undefined;
  const hayFuera = c.fuera_de_plazo !== null && c.fuera_de_plazo !== undefined;
  return partir(par(c.cantidad, c.monto), hayVigentes ? par(c.vigentes, c.monto_vigentes) : null, par(c.vencidas, c.monto_vencidas),
    hayFuera ? par(c.fuera_de_plazo, c.monto_fuera_de_plazo) : null, vencimientoActivo);
}

/** ¿Este bono venció de verdad? (con el servidor anterior, solo si el vencimiento está encendido). */
export function filaVencida(f: FilaSinEjecutar, vencimientoActivo: boolean): boolean {
  if (f.puede_vencer === null || f.puede_vencer === undefined) return !!f.vencida && vencimientoActivo;
  return !!f.vencida;
}

/** ¿Este bono puede vencer? (F11 encendido y autorizado desde su corte). */
export function filaPuedeVencer(f: FilaSinEjecutar, vencimientoActivo: boolean): boolean {
  if (f.puede_vencer === null || f.puede_vencer === undefined) return vencimientoActivo;
  return !!f.puede_vencer;
}

/** Texto de la columna «Plazo»: «Vencida», «No vence», «Vence hoy», «Vence mañana», «Vence en N días». */
export function textoPlazo(f: FilaSinEjecutar, vencimientoActivo: boolean): string {
  if (filaVencida(f, vencimientoActivo)) return 'Vencida';
  if (!filaPuedeVencer(f, vencimientoActivo)) return 'No vence';
  const d = f.dias_para_vencer;
  if (d === null || d === undefined) return 'No vence';
  return d <= 0 ? 'Vence hoy' : d === 1 ? 'Vence mañana' : `Vence en ${d} días`;
}
