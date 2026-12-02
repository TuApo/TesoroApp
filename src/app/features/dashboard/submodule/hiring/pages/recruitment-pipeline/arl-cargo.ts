/**
 * Clase de riesgo y porcentaje ARL que le toca al proceso según el CARGO de la vacante
 * remitida (pedido 2026-11-11: «debe darse acorde al cargo que se tiene en la remisión …
 * en la parametrización de vacantes este debe traer el valor porcentual de la ARL y,
 * acorde a ese porcentaje, llenar la clase de riesgo»).
 *
 * El porcentaje vive en `db_admin.tabla_cargos.porcentaje_arl` (Parametrización de
 * vacantes → cargos, `/gestion_cargos/cargos/`). La clase sale de la tarifa del Decreto
 * 1772 de 1994 (art. 13), la misma tabla que `ArlRequisitos.PORCENTAJE_POR_CLASE` de
 * ms-hr: cambiar una obliga a cambiar la otra.
 *
 * Una vacante de contratación excepcional (ms-automation V19_2) trae su propia clase y su
 * tarifa: esa manda sobre la del cargo.
 */
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { VacantesService } from '../../service/vacantes/vacantes.service';
import { Cargo, PositionsService } from '../../../positions/services/positions/positions.service';

/** Tarifa por clase de riesgo (Decreto 1772 de 1994, art. 13). */
export const PORCENTAJE_POR_CLASE: Readonly<Record<number, number>> = {
  1: 0.522, 2: 1.044, 3: 2.436, 4: 4.35, 5: 6.96,
};

const ROMANOS = ['', 'I', 'II', 'III', 'IV', 'V'];

/** 'III' para 3; '' si no es una clase. */
export function claseRomana(clase: number | null | undefined): string {
  return clase != null && clase >= 1 && clase <= 5 ? ROMANOS[clase] : '';
}

/** Clase cuya tarifa es ese porcentaje (2.436 → 3), o null. Tolera el redondeo de un DOUBLE. */
export function claseDePorcentaje(porcentaje: unknown): number | null {
  const n = Number(String(porcentaje ?? '').replace('%', '').replace(',', '.').trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  for (const [clase, tarifa] of Object.entries(PORCENTAJE_POR_CLASE)) {
    if (Math.abs(tarifa - n) < 0.0005) return Number(clase);
  }
  return null;
}

/** '2,436 %'. */
export function porcentajeTexto(p: number | null | undefined): string {
  return p == null ? '—' : `${p.toFixed(3).replace('.', ',')} %`;
}

export interface ArlDelCargo {
  /** Cargo de la vacante remitida, tal como lo trae la vacante. */
  readonly cargo: string;
  /** Porcentaje del cargo (o de la vacante excepcional); null si no tiene uno usable. */
  readonly porcentaje: number | null;
  /** Clase que corresponde al porcentaje; null si el porcentaje no es de la tarifa. */
  readonly clase: number | null;
  readonly origen: 'CARGO' | 'EXCEPCIONAL';
  /** El cargo de la vacante no está en la parametrización de cargos. */
  readonly cargoNoEncontrado: boolean;
}

const normalizar = (s: unknown) =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

/**
 * Lógica pura: de la vacante y de los cargos que devolvió la búsqueda por nombre, la clase
 * y el porcentaje del proceso. null si la vacante no trae cargo.
 */
export function arlDelCargo(vac: any, cargos: readonly Cargo[] | null | undefined): ArlDelCargo | null {
  const cargo = String(vac?.cargo ?? vac?.cargo_nombre ?? '').trim();

  const pctExcepcional = vac?.contratacion_excepcional === true ? Number(vac?.porcentaje_arl) : NaN;
  if (Number.isFinite(pctExcepcional) && pctExcepcional > 0) {
    return { cargo, porcentaje: pctExcepcional, clase: claseDePorcentaje(pctExcepcional),
      origen: 'EXCEPCIONAL', cargoNoEncontrado: false };
  }
  if (!cargo) return null;

  const objetivo = normalizar(cargo);
  const fila = (cargos ?? []).find((c) => normalizar(c?.nombre) === objetivo);
  const n = Number(fila?.porcentaje_arl);
  // 0 es el DEFAULT de la columna: el cargo no tiene porcentaje cargado.
  const porcentaje = fila && Number.isFinite(n) && n > 0 ? n : null;
  return { cargo, porcentaje, clase: claseDePorcentaje(porcentaje), origen: 'CARGO', cargoNoEncontrado: !fila };
}

/**
 * Trae la vacante de la remisión y el porcentaje de su cargo. La búsqueda va por la lista con
 * `q=` y se cruza exacto aquí: el detalle `/cargos/{nombre}/` se rompe con la «/» de
 * «Y/U OFICIOS VARIOS».
 */
@Injectable({ providedIn: 'root' })
export class ArlCargoService {
  private readonly vacantes = inject(VacantesService);
  private readonly cargos = inject(PositionsService);

  /** Una consulta por publicación cada pocos minutos: el % de un cargo casi nunca cambia. */
  private readonly cache = new Map<string, { at: number; valor: Promise<ArlDelCargo | null> }>();
  private static readonly VIGENCIA_MS = 3 * 60_000;

  resolver(publicacionId: number | string | null | undefined): Promise<ArlDelCargo | null> {
    if (publicacionId == null || publicacionId === '') return Promise.resolve(null);
    const clave = String(publicacionId);
    const previo = this.cache.get(clave);
    if (previo && Date.now() - previo.at < ArlCargoService.VIGENCIA_MS) return previo.valor;
    const valor = this.consultar(clave);
    this.cache.set(clave, { at: Date.now(), valor });
    // Un fallo no se queda en la cache: el siguiente intento vuelve a preguntar.
    valor.catch(() => this.cache.delete(clave));
    return valor;
  }

  private async consultar(publicacionId: string): Promise<ArlDelCargo | null> {
    const vac = await firstValueFrom(this.vacantes.obtenerVacante(publicacionId));
    const cargo = String(vac?.cargo ?? vac?.cargo_nombre ?? '').trim();
    const esExcepcional = vac?.contratacion_excepcional === true && Number(vac?.porcentaje_arl) > 0;
    const lista = cargo && !esExcepcional ? await firstValueFrom(this.cargos.list({ q: cargo })) : [];
    return arlDelCargo(vac, lista);
  }
}
