import { Injectable, Provider } from '@angular/core';
import { DateAdapter, MAT_DATE_FORMATS, MAT_DATE_LOCALE, MatDateFormats, NativeDateAdapter } from '@angular/material/core';

/**
 * Fechas de tesorería como las escriben en Colombia: DD/MM/AAAA, calendario en español.
 *
 * El adaptador nativo de Material usa `Date.parse`, que lee 05/11/2026 como 11 de mayo y 21/10/2026 como
 * inválida; y el `<input type="date">` del navegador pinta el formato del equipo (en un equipo en inglés,
 * 11/01/2026 = 1 de noviembre), lo que confunde en los mostradores y en la app de escritorio.
 * Misma lógica que `hiring/pages/estado-candidatos/fecha-dmy.adapter.ts` (de otro equipo; aquí una copia
 * propia para no depender de su carpeta). Acepta 5/11/2026, 05-11-2026, 05.11.26 y 2026-11-05.
 */

const DMY = 'DD/MM/AAAA';

@Injectable()
export class FechaDmyTesoreria extends NativeDateAdapter {
  override parse(value: unknown, parseFormat?: unknown): Date | null {
    if (typeof value !== 'string') return super.parse(value, parseFormat);
    const t = value.trim();
    if (!t) return null;
    let d: number, m: number, y: number;
    const dmy = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$/.exec(t);
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
    if (dmy) [d, m, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
    else if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    else return this.invalid();
    if (y < 100) y += 2000;
    const f = new Date(y, m - 1, d);
    // 31/02 → 3 de marzo en JS: se rechaza en vez de mover la fecha.
    return f.getFullYear() === y && f.getMonth() === m - 1 && f.getDate() === d ? f : this.invalid();
  }

  override format(date: Date, displayFormat: object): string {
    if ((displayFormat as unknown) !== DMY) return super.format(date, displayFormat);
    const p2 = (n: number) => String(n).padStart(2, '0');
    return `${p2(date.getDate())}/${p2(date.getMonth() + 1)}/${date.getFullYear()}`;
  }
}

const FORMATOS: MatDateFormats = {
  parse: { dateInput: DMY },
  display: {
    dateInput: DMY,
    monthYearLabel: { year: 'numeric', month: 'short' },
    dateA11yLabel: { year: 'numeric', month: 'long', day: 'numeric' },
    monthYearA11yLabel: { year: 'numeric', month: 'long' },
  },
};

/** Calendario en español y casilla DD/MM/AAAA. */
export function provideFechaTesoreria(): Provider[] {
  return [
    { provide: MAT_DATE_LOCALE, useValue: 'es-CO' },
    { provide: DateAdapter, useClass: FechaDmyTesoreria },
    { provide: MAT_DATE_FORMATS, useValue: FORMATOS },
  ];
}

/** `2026-11-05` → fecha local (medianoche). Vacío o inválido → `null`. */
export function aFecha(dia: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dia ?? ''));
  if (!m) return null;
  const f = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(f.getTime()) ? null : f;
}

/** Fecha local → `2026-11-05` (lo que esperan los filtros `desde`/`hasta` de la API v2). */
export function aDia(fecha: Date | null | undefined): string {
  if (!fecha || Number.isNaN(fecha.getTime())) return '';
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${fecha.getFullYear()}-${p2(fecha.getMonth() + 1)}-${p2(fecha.getDate())}`;
}
