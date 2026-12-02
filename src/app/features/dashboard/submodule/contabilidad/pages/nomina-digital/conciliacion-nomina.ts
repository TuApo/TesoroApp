import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';
import { FinEscrituraDirective } from '../../components/escritura/fin-escritura.directive';

import { FincoreApi } from '../../core/fincore-api.service';
import { fechaHora, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import { CONTROLES, Conciliacion, ControlConciliacion, ESTADO_CONCILIACION, ESTADO_PLANILLA, PRODUCTOS, TrabajadorConciliado, mesAnterior, num } from './nomina-digital.models';

/**
 * Conciliación de la misma liquidación en sus cuatro productos (asiento, dispersión, nómina electrónica y
 * PILA) contra la liquidación, por trabajador y en pesos. Cada producto se lee de su propia tabla.
 */
@Component({
  selector: 'app-fin-conciliacion-nomina',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FinEscrituraDirective, RouterLink, RouterLinkActive, MatIconModule, MatTooltipModule],
  templateUrl: './conciliacion-nomina.html',
  styleUrls: ['../../styles/fin-comun.css', './nomina-digital.css'],
})
export class ConciliacionNomina {
  private api = inject(FincoreApi);

  readonly mes = signal(mesAnterior());
  readonly datos = signal<Conciliacion | null>(null);
  readonly cargando = signal(false);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly abierto = signal<string | null>(null);
  readonly filtro = signal<'TODOS' | 'PROBLEMAS'>('PROBLEMAS');

  readonly ESTADO = ESTADO_CONCILIACION;
  readonly PRODUCTOS = PRODUCTOS;
  readonly CONTROLES = CONTROLES;
  readonly pesos = pesos;
  readonly fechaHora = fechaHora;

  /** Algún control cuadra contra un producto que no es definitivo, aunque el mes tenga otras diferencias. */
  readonly hayPreliminar = computed(() => (this.datos()?.detalle ?? []).some(t => t.controles.some(c => c.preliminar.length > 0)));

  /** Trabajadores con algún control en preliminar, aunque tengan además diferencias (el conteo del servidor no los incluye). */
  readonly conPreliminar = computed(() => (this.datos()?.detalle ?? []).filter(t => t.controles.some(c => c.preliminar.length > 0)).length);

  readonly trabajadores = computed(() => {
    const t = this.datos()?.detalle ?? [];
    return this.filtro() === 'PROBLEMAS' ? t.filter(x => x.estado !== 'CUADRA') : t;
  });

  readonly productos = computed(() => {
    const t = this.datos()?.totales ?? {};
    return [
      { nombre: 'Liquidación (neto)', valor: t['neto_liquidacion'], base: t['neto_liquidacion'] },
      { nombre: 'Asiento (neto)', valor: t['neto_asiento'], base: t['neto_liquidacion'] },
      { nombre: 'Dispersión', valor: t['neto_dispersion'], base: t['neto_liquidacion'] },
      { nombre: 'Nómina electrónica', valor: t['neto_nomina_electronica'], base: t['neto_liquidacion'] },
      { nombre: 'Cotización trabajador · liquidación', valor: t['cotizacion_trabajador_liquidacion'], base: t['cotizacion_trabajador_liquidacion'] },
      { nombre: 'Cotización trabajador · PILA', valor: t['cotizacion_trabajador_pila'], base: t['cotizacion_trabajador_liquidacion'] },
      { nombre: 'Aportes empleador · liquidación', valor: t['aportes_empleador_liquidacion'], base: t['aportes_empleador_liquidacion'] },
      { nombre: 'Aportes empleador · PILA', valor: t['aportes_empleador_pila'], base: t['aportes_empleador_liquidacion'] },
    ];
  });

  readonly controles = computed(() => Object.entries(this.datos()?.por_control ?? {}).map(([k, v]) => {
    const [c, e] = k.split(':');
    // A la liquidación le falta la fecha: no es un producto que falte.
    return { control: CONTROLES[c] ?? c, estado: c === 'FECHA_PAGO' ? 'INCOMPLETA' : e, n: v };
  }));

  constructor() {
    this.cargar();
  }

  cambiarMes(v: string): void {
    if (!/^\d{4}-\d{2}$/.test(v)) return;
    this.mes.set(v);
    this.datos.set(null);
    this.abierto.set(null);
    this.cargar();
  }

  cargar(): void {
    const m = this.mes();
    this.cargando.set(true);
    this.error.set(null);
    this.api.get<Conciliacion>('/nomina/conciliacion', { mes: m }).subscribe({
      next: d => { if (m === this.mes()) { this.datos.set(d); this.cargando.set(false); } },
      error: e => { if (m === this.mes()) { this.error.set(mensajeError(e, 'No se pudo leer la conciliación')); this.cargando.set(false); } },
    });
  }

  conciliar(): void {
    const m = this.mes();
    this.ocupado.set(true);
    this.api.post<Conciliacion>('/nomina/conciliacion', null, { mes: m }).subscribe({
      next: d => { this.ocupado.set(false); if (m === this.mes()) this.datos.set(d); },
      error: e => { this.ocupado.set(false); Swal.fire({ icon: 'warning', title: 'No se pudo', text: mensajeError(e) }); },
    });
  }

  alternar(t: TrabajadorConciliado): void {
    const k = t.empleado_tipo + ':' + t.empleado_numero;
    this.abierto.set(this.abierto() === k ? null : k);
  }

  clave(t: TrabajadorConciliado): string { return t.empleado_tipo + ':' + t.empleado_numero; }

  diferencia(valor: number | null | undefined, base: number | null | undefined): number {
    return this.difiere(valor, base) ? num(valor) - num(base) : 0;
  }

  difiere(valor: number | null | undefined, base: number | null | undefined): boolean {
    return valor !== null && valor !== undefined && base !== null && base !== undefined && num(valor) !== num(base);
  }

  valores(v: Record<string, string | null>): [string, string | null][] { return Object.entries(v); }

  producto(k: string): string { return (PRODUCTOS as Record<string, string | undefined>)[k] ?? k; }

  planillaTexto(d: Conciliacion): string {
    const p = d.planilla_pila;
    return p ? `${ESTADO_PLANILLA[p.estado]?.texto ?? p.estado} · v${p.version}` : 'Sin planilla';
  }

  /** Estado del control: lo que cuadra con un producto no definitivo se muestra como preliminar. */
  estadoControl(c: ControlConciliacion): string {
    if (c.control === 'FECHA_PAGO') return 'INCOMPLETA'; // no falta un producto: a la liquidación le falta el dato
    return c.estado === 'CUADRA' && c.preliminar.length ? 'CUADRA_PRELIMINAR' : c.estado;
  }

  chip(estado: string): string { return (ESTADO_CONCILIACION as Record<string, { chip: string } | undefined>)[estado]?.chip ?? 'fin-chip'; }

  textoEstado(estado: string): string { return (ESTADO_CONCILIACION as Record<string, { texto: string } | undefined>)[estado]?.texto ?? estado; }

  n(v: unknown): number { return num(v); }
}
