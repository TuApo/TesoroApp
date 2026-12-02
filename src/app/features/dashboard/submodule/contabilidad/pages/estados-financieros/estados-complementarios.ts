import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { cifra, pesos, sumar } from '../../core/formato';

export type VistaComplementaria = 'flujo' | 'patrimonio' | 'indicadores';

interface FilaFlujo { cuenta: string; nombre: string; flujo: number; regla: string | null }
interface Flujo {
  naturaleza: string; utilidad_neta: number; ajustes_no_monetarios: FilaFlujo[]; capital_trabajo: FilaFlujo[]; total_operacion: number;
  inversion: FilaFlujo[]; total_inversion: number; financiacion: FilaFlujo[]; total_financiacion: number; sin_clasificar: FilaFlujo[]; total_sin_clasificar: number;
  efectivo_inicial: number; efectivo_final: number; efectivo_calculado: number; cuadra: boolean; completo: boolean; aviso: string | null;
}
type PorColumna = Record<string, number>;
interface Patrimonio {
  naturaleza: string; columnas: string[]; saldo_inicial: PorColumna; resultado_del_periodo: PorColumna; cierre_del_ejercicio: PorColumna; aportes: PorColumna;
  sin_clasificar: PorColumna; saldo_final: PorColumna; total_final: number; patrimonio_esf: number; cuadra: boolean; completo: boolean;
}
interface Indicador { clave: string; nombre: string; valor: number | null; motivo: string | null }
interface Indicadores { indicadores: Indicador[]; parcial: boolean }
interface Regla { prefijo: string; rubro: string; etiqueta: string }

const NATURALEZAS: Record<string, string> = { PROPUESTA_TECNICA_NO_FIRMADA: 'Propuesta técnica sin firma del contador' };
const RUBROS: Record<string, string> = {
  AJUSTE_NO_MONETARIO: 'Ajuste no monetario', CAPITAL_TRABAJO: 'Capital de trabajo', INVERSION: 'Inversión', FINANCIACION: 'Financiación', SIN_CLASIFICAR: 'Sin clasificar',
};
const COLUMNAS_PATRIMONIO: Record<string, string> = {
  '31': 'Capital social', '33': 'Reservas', '36': 'Resultado del ejercicio', '37': 'Resultados de ejercicios anteriores', '38': 'Superávit', OTRAS: 'Otras', RESULTADOS: 'Resultados en curso',
};
const FILAS_PATRIMONIO: { clave: keyof Patrimonio; titulo: string }[] = [
  { clave: 'saldo_inicial', titulo: 'Saldo inicial' }, { clave: 'resultado_del_periodo', titulo: 'Resultado del período' },
  { clave: 'cierre_del_ejercicio', titulo: 'Cierre del ejercicio' }, { clave: 'aportes', titulo: 'Aportes' },
];
/** Se leen como porcentaje; los demás, como veces. */
const PORCENTAJES = new Set(['endeudamiento', 'margen_bruto', 'margen_operacional', 'margen_neto', 'roa', 'roe']);

/**
 * Flujo de efectivo, cambios en el patrimonio e indicadores [REP-03]. Son propuestas técnicas: la pantalla lo
 * dice siempre, deja «Sin clasificar» a la vista y muestra el descuadre como error. Un indicador sin valor muestra su motivo, nunca cero.
 */
@Component({
  selector: 'app-fin-estados-complementarios',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, NgTemplateOutlet],
  templateUrl: './estados-complementarios.html',
  styleUrls: ['../../styles/fin-comun.css', './estados-complementarios.css'],
})
export class EstadosComplementarios {
  private api = inject(FincoreApi);
  private ctx = inject(FincoreContexto);

  readonly vista = input.required<VistaComplementaria>();
  readonly anio = input.required<number>();
  readonly desde = input.required<number>();
  readonly hasta = input.required<number>();
  readonly recarga = input(0);

  readonly cifra = cifra;
  readonly pesos = pesos;
  readonly filasPatrimonio = FILAS_PATRIMONIO;
  readonly textoRubro = (r: string): string => RUBROS[r] ?? r;
  readonly textoColumna = (c: string): string => COLUMNAS_PATRIMONIO[c] ?? c;

  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly flujo = signal<Flujo | null>(null);
  readonly patrimonio = signal<Patrimonio | null>(null);
  readonly indicadores = signal<Indicadores | null>(null);
  readonly reglas = signal<Regla[]>([]);
  readonly rubros = signal<string[]>([]);

  readonly clasificando = signal<string | null>(null);
  readonly prefijo = signal('');
  readonly rubro = signal('');
  readonly motivo = signal('');
  readonly guardando = signal(false);
  readonly errorClasificar = signal<string | null>(null);

  private peticion?: Subscription;

  readonly naturaleza = computed(() => {
    const n = this.flujo()?.naturaleza ?? this.patrimonio()?.naturaleza ?? 'PROPUESTA_TECNICA_NO_FIRMADA';
    return NATURALEZAS[n] ?? n;
  });
  readonly seccionesFlujo = computed(() => {
    const f = this.flujo();
    if (!f) return [];
    return [
      { titulo: 'Ajustes no monetarios', filas: f.ajustes_no_monetarios, total: null as number | null, rotulo: '' },
      { titulo: 'Cambios en el capital de trabajo', filas: f.capital_trabajo, total: f.total_operacion, rotulo: 'Total actividades de operación' },
      { titulo: 'Actividades de inversión', filas: f.inversion, total: f.total_inversion, rotulo: 'Total inversión' },
      { titulo: 'Actividades de financiación', filas: f.financiacion, total: f.total_financiacion, rotulo: 'Total financiación' },
    ];
  });
  readonly diferenciaFlujo = computed(() => { const f = this.flujo(); return f ? sumar([f.efectivo_calculado, -f.efectivo_final]) : 0; });
  readonly diferenciaPatrimonio = computed(() => { const p = this.patrimonio(); return p ? sumar([p.total_final, -p.patrimonio_esf]) : 0; });

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      this.vista(); this.anio(); this.desde(); this.hasta(); this.recarga();
      untracked(() => { if (empresa) this.cargar(); });
    });
    inject(DestroyRef).onDestroy(() => this.peticion?.unsubscribe());
  }

  private cargar(): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.flujo.set(null);
    this.patrimonio.set(null);
    this.indicadores.set(null);
    const fallo = (e: any) => { this.error.set(e?.error?.message ?? 'No se pudo generar el reporte'); this.cargando.set(false); };
    const a = this.anio(), d = Math.min(this.desde(), this.hasta()), h = this.hasta();
    if (this.vista() === 'flujo') {
      this.peticion = this.api.flujoEfectivo(a, d, h).subscribe({ next: r => { this.flujo.set(r as unknown as Flujo); this.cargando.set(false); }, error: fallo });
      this.cargarClasificacion();
    } else if (this.vista() === 'patrimonio') {
      this.peticion = this.api.cambiosPatrimonio(a, d, h).subscribe({ next: r => { this.patrimonio.set(r as unknown as Patrimonio); this.cargando.set(false); }, error: fallo });
    } else {
      this.peticion = this.api.indicadoresFinancieros(a, h).subscribe({ next: r => { this.indicadores.set(r as unknown as Indicadores); this.cargando.set(false); }, error: fallo });
    }
  }

  private cargarClasificacion(): void {
    this.api.clasificacionFlujo().subscribe({
      next: c => this.ponerClasificacion(c),
      error: () => { /* sin reglas se sigue viendo el flujo; el servidor valida al clasificar */ },
    });
  }

  private ponerClasificacion(c: Record<string, any>): void {
    this.reglas.set((c['reglas'] ?? []) as Regla[]);
    this.rubros.set((c['rubros'] ?? []) as string[]);
  }

  celda(p: Patrimonio, fila: keyof Patrimonio, col: string): number {
    return Number((p[fila] as PorColumna)[col] ?? 0);
  }

  totalFila(p: Patrimonio, fila: keyof Patrimonio): number {
    return sumar(p.columnas.map(c => this.celda(p, fila, c)));
  }

  textoIndicador(i: Indicador): string {
    if (i.valor === null || i.valor === undefined) return '';
    const v = Number(i.valor);
    return PORCENTAJES.has(i.clave) ? `${(v * 100).toFixed(2).replace('.', ',')} %` : `${v.toFixed(2).replace('.', ',')} veces`;
  }

  abrirClasificar(f: FilaFlujo): void {
    this.clasificando.set(f.cuenta);
    this.prefijo.set(f.cuenta);
    this.rubro.set('');
    this.motivo.set('');
    this.errorClasificar.set(null);
  }

  clasificar(): void {
    const prefijo = this.prefijo().trim(), rubro = this.rubro(), motivo = this.motivo().trim();
    if (!/^\d{1,20}$/.test(prefijo) || !rubro || !motivo) return;
    this.guardando.set(true);
    this.errorClasificar.set(null);
    this.api.clasificarCuentaFlujo(prefijo, rubro, motivo).subscribe({
      next: c => { this.guardando.set(false); this.clasificando.set(null); this.ponerClasificacion(c); this.cargar(); },
      error: e => { this.guardando.set(false); this.errorClasificar.set(e?.error?.message ?? 'No se pudo clasificar la cuenta'); },
    });
  }
}
