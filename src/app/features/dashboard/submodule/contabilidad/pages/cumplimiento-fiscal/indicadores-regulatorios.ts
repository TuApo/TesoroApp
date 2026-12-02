import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { CierreApi, Fila, errorConCodigo } from '../../core/cierre-api.service';
import { UltimaPeticion } from '../../core/estado-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { fechaCorta, pesos } from '../../core/formato';

const MOTIVOS: Record<string, string> = {
  SIN_CLASIFICACION: 'La empresa no tiene su clasificación cargada',
  LA_EMPRESA_NO_APLICA: 'La empresa no está obligada a este indicador',
  UMBRAL_PENDIENTE: 'Umbral pendiente de firma: no se evalúa',
  SMMLV_PENDIENTE: 'Salario mínimo pendiente de firma: no se evalúa',
  SIN_UMBRAL: 'Sin umbral publicado',
  UMBRAL_INCOMPLETO: 'El umbral publicado está incompleto',
  SIN_DATOS: 'Sin comprobantes contabilizados',
  CORRIENTE_SIN_MARCAR: 'Hay una cuenta con saldo sin marcar como corriente o no corriente',
  SIN_CONSTITUCION: 'Falta la fecha y el capital de constitución',
  SIN_SMMLV: 'Sin salario mínimo de esa fecha',
  SIN_PARAMETRO: 'Sin parámetro definido',
  SIN_REGLA_DE_CALCULO: 'Con parámetro, pero sin regla de cálculo',
};

const INDICADORES: Record<string, string> = { PATRIMONIO_TOTAL: 'Patrimonio total', RESULTADO_NEGATIVO: 'Resultado negativo en ejercicios consecutivos', RAZON_CORRIENTE: 'Razón corriente' };

/**
 * Indicadores regulatorios [CUM-04]: alertas de monitoreo por parámetro. Los estados se muestran exactamente como los devuelve el
 * servidor (NO_EVALUABLE incluido) con su motivo; la pantalla no calcula umbrales ni saca conclusiones jurídicas.
 */
@Component({
  selector: 'app-fin-indicadores-regulatorios',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './indicadores-regulatorios.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css'],
})
export class IndicadoresRegulatorios {
  private api = inject(CierreApi);
  readonly ctx = inject(FincoreContexto);

  readonly anio = input.required<number>();
  readonly pesos = pesos;
  readonly fecha = fechaCorta;

  readonly datos = signal<Fila | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  private turno = new UltimaPeticion();

  readonly negocio = computed(() => (this.datos()?.['negocio_en_marcha'] ?? null) as Fila | null);
  readonly indicadores = computed(() => (this.negocio()?.['indicadores'] ?? []) as Fila[]);
  readonly razones = computed(() => (this.datos()?.['razones'] ?? null) as Fila | null);
  readonly filasRazones = computed(() => (this.razones()?.['filas'] ?? []) as Fila[]);
  readonly est = computed(() => (this.datos()?.['est'] ?? null) as Fila | null);
  /** Evaluaciones donde el umbral espera firmas: se avisa arriba para que no se lea como «sin alerta». */
  readonly hayPendientes = computed(() => {
    const est = this.est();
    return [this.negocio(), est?.['capital_constitucion'], est?.['poliza'], est?.['eventos_iliquidez']].some(x => x?.['motivo'] === 'UMBRAL_PENDIENTE');
  });

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId(), anio = this.anio();
      untracked(() => { if (empresa) this.cargar(anio); });
    });
  }

  cargar(anio = this.anio()): void {
    const vale = this.turno.nueva();
    this.cargando.set(true);
    this.error.set(null);
    this.datos.set(null);
    this.api.indicadores(anio).subscribe({
      next: d => { if (vale()) { this.datos.set(d); this.cargando.set(false); } },
      error: e => { if (vale()) { this.error.set(errorConCodigo(e, 'No se pudieron calcular los indicadores')); this.cargando.set(false); } },
    });
  }

  nombre(c: string): string { return INDICADORES[c] ?? c; }

  chip(e: string): string {
    return e === 'ALERTA' ? 'fin-chip--danger' : e === 'SIN_ALERTA' || e === 'CALCULADO' || e === 'OK' ? 'fin-chip--ok' : e === 'NO_APLICA' ? 'fin-chip--info' : 'fin-chip--warn';
  }

  /** Código del servidor con su explicación; los códigos con año (SIN_EJERCICIO_2024) se explican con ese año. */
  motivo(m: string | null | undefined): string {
    if (!m) return '';
    const anio = /^(SIN_EJERCICIO|SIN_PASIVO_CORRIENTE)_(\d{4})$/.exec(m);
    if (anio) return `${m} · ${anio[1] === 'SIN_EJERCICIO' ? 'Sin comprobantes del ejercicio' : 'Sin pasivo corriente en'} ${anio[2]}`;
    return MOTIVOS[m] ? `${m} · ${MOTIVOS[m]}` : m;
  }

  valores(i: Fila): { anio: string; valor: number }[] { return Object.entries((i['valores'] ?? {}) as Record<string, number>).map(([anio, valor]) => ({ anio, valor })); }
}
