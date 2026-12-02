import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';
import { FinEscrituraDirective } from '../../components/escritura/fin-escritura.directive';

import { FincoreApi } from '../../core/fincore-api.service';
import { fechaCorta, hoyIso, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import { InformeAportes } from './informe-aportes';
import { ESTADO_PLANILLA, LineaPila, Observacion, Planilla, TipoCotizante, ValidacionPila, mesAnterior, num } from './nomina-digital.models';

/**
 * PILA del mes laborado: validación previa (sin guardar, con otra fecha de pago o con "lo que se sabía" otro
 * día), generación de la planilla E y carga en el operador simulado. Cada observación dice su campo del
 * registro tipo 2. Con parámetros pendientes la planilla es vista previa marcada, nunca un archivo.
 */
@Component({
  selector: 'app-fin-pila',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FinEscrituraDirective, RouterLink, RouterLinkActive, MatIconModule, MatTooltipModule, InformeAportes],
  templateUrl: './pila.html',
  styleUrls: ['../../styles/fin-comun.css', './nomina-digital.css'],
})
export class Pila {
  private api = inject(FincoreApi);

  readonly mes = signal(mesAnterior());
  readonly fechaPago = signal(hoyIso());
  readonly conocidoAl = signal(hoyIso());
  readonly planilla = signal<Planilla | null>(null);
  readonly validacion = signal<ValidacionPila | null>(null);
  readonly tipos = signal<TipoCotizante[]>([]);
  readonly cargando = signal(false);
  readonly ocupado = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly abierta = signal<number | null>(null);
  readonly soloObservaciones = signal(false);
  /** Mensaje de la última carga o consulta: un rechazo del operador no cambia el estado y debe verse. */
  readonly resultado = signal<{ nivel: 'ok' | 'warn' | 'error'; texto: string } | null>(null);
  /** La fecha de pago se toma de la planilla al abrir un mes; «Actualizar» no pisa lo que se editó. */
  private fechaPorCargar = true;

  readonly ESTADO = ESTADO_PLANILLA;
  readonly pesos = pesos;
  readonly fecha = fechaCorta;

  readonly lineas = computed(() => {
    const ls = this.planilla()?.lineas ?? [];
    return this.soloObservaciones() ? ls.filter(l => (l.errores ?? []).length) : ls;
  });
  readonly totales = computed(() => Object.entries(this.planilla()?.totales ?? this.validacion()?.totales ?? {}).filter(([k]) => k !== 'total_aportes'));
  readonly pendientes = computed(() => (this.planilla()?.parametros ?? this.validacion()?.parametros ?? []).filter(p => p.estado !== 'VIGENTE'));
  /**
   * Cómo llegó cada valor que no está confirmado: falta, propuesto pendiente de validación, o vigente sin las firmas que exige la nómina
   * (el SMLMV de normativa-co-2026 llegó vigente de un paquete, sin personas).
   */
  etiquetaPendiente(estado: string): string {
    return estado === 'FALTA' ? 'falta' : estado.startsWith('VIGENTE SIN') ? 'vigente sin firmas' : 'propuesto';
  }

  /** Lo cargado o pagado solo en el simulador, sin importar qué parámetros estén vigentes. */
  readonly simulada = computed(() => ['CARGADA_SIMULADA', 'PAGADA_SIMULADA'].includes(this.planilla()?.estado ?? ''));

  constructor() {
    this.cargar();
  }

  cambiarMes(v: string): void {
    if (!/^\d{4}-\d{2}$/.test(v)) return;
    this.mes.set(v);
    this.planilla.set(null);
    this.validacion.set(null);
    this.resultado.set(null);
    this.abierta.set(null);
    this.fechaPorCargar = true;
    this.cargar();
  }

  /** Cambiar una fecha invalida la validación mostrada: se hizo con las anteriores. */
  cambiarFecha(campo: 'pago' | 'conocido', v: string): void {
    (campo === 'pago' ? this.fechaPago : this.conocidoAl).set(v);
    this.validacion.set(null);
  }

  cargar(): void {
    const m = this.mes();
    this.cargando.set(true);
    this.error.set(null);
    this.api.get<{ planilla: Planilla | null; tipos_cotizante: TipoCotizante[] }>('/nomina/pila', { mes: m }).subscribe({
      next: r => {
        if (m !== this.mes()) return;
        this.planilla.set(r.planilla);
        this.tipos.set(r.tipos_cotizante ?? []);
        // La planilla guardada manda: volver a generarla sin cambiar el campo no debe mover su fecha de pago.
        if (this.fechaPorCargar) {
          this.fechaPago.set(r.planilla?.fecha_pago ?? hoyIso());
          this.fechaPorCargar = false;
        }
        this.cargando.set(false);
      },
      error: e => { if (m === this.mes()) { this.error.set(mensajeError(e, 'No se pudo leer la PILA del mes')); this.cargando.set(false); } },
    });
  }

  validar(): void {
    const m = this.mes();
    this.ocupado.set('validar');
    this.api.get<ValidacionPila>('/nomina/pila/validar', { mes: m, fechaPago: this.fechaPago(), conocidoAl: this.conocidoAl() }).subscribe({
      next: v => { this.ocupado.set(null); if (m === this.mes()) this.validacion.set(v); },
      error: e => { this.ocupado.set(null); this.avisar(e); },
    });
  }

  generar(): void {
    const m = this.mes();
    this.ocupado.set('generar');
    this.api.post<Planilla>('/nomina/pila/generar', null, { mes: m, fechaPago: this.fechaPago(), conocidoAl: this.conocidoAl() }).subscribe({
      next: p => { this.ocupado.set(null); if (m === this.mes()) { this.planilla.set(p); this.validacion.set(null); this.resultado.set(null); } },
      error: e => { this.ocupado.set(null); this.avisar(e); },
    });
  }

  async cargarOperador(): Promise<void> {
    const p = this.planilla();
    if (!p) return;
    const r = await Swal.fire({
      title: 'Cargar al operador simulado',
      text: 'No hay operador PILA real conectado (decisión pendiente). La carga va al simulador, sin valor legal.',
      showCancelButton: true, confirmButtonText: 'Cargar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    const m = this.mes();
    this.ocupado.set('cargar');
    this.api.post<Planilla>(`/nomina/pila/planillas/${p.id}/cargar`, null, { operador: 'SIMULADO' }).subscribe({
      next: x => { this.ocupado.set(null); if (m === this.mes()) { this.planilla.set(x); this.mostrarRespuesta(x); } },
      error: e => { this.ocupado.set(null); this.avisar(e); },
    });
  }

  private mostrarRespuesta(p: Planilla): void {
    const r = p.respuesta;
    if (!r) return;
    // Lo simulado o sin confirmar nunca sale en verde.
    const nivel = r.estado === 'RECHAZADA' ? 'error' : r.simulado || ['NO_DISPONIBLE', 'NO_ENCONTRADA'].includes(r.estado) ? 'warn' : 'ok';
    this.resultado.set({ nivel, texto: `${r.simulado ? 'Simulador' : 'Operador'}: ${r.mensajes.join(' · ')}` });
  }

  consultar(): void {
    const p = this.planilla();
    if (!p) return;
    const m = this.mes();
    this.ocupado.set('consultar');
    this.api.post<Planilla>(`/nomina/pila/planillas/${p.id}/consultar`, null).subscribe({
      next: x => { this.ocupado.set(null); if (m === this.mes()) { this.planilla.set(x); this.mostrarRespuesta(x); } },
      error: e => { this.ocupado.set(null); this.avisar(e); },
    });
  }

  private avisar(e: unknown): void {
    Swal.fire({ icon: 'warning', title: 'No se pudo', text: mensajeError(e) });
  }

  alternar(l: LineaPila): void {
    this.abierta.set(this.abierta() === l.id ? null : l.id);
  }

  errores(l: LineaPila, nivel: Observacion['nivel']): number {
    return (l.errores ?? []).filter(x => x.nivel === nivel).length;
  }

  linea(l: LineaPila): string {
    return l.tipo_linea === 'PRINCIPAL' ? 'Principal' : `Novedad ${l.novedad}`;
  }

  nombreTotal(k: string): string {
    return ({ pension: 'Pensión', fsp: 'Fondo de solidaridad', salud: 'Salud', arl: 'Riesgos laborales', ccf: 'Caja de compensación', sena: 'SENA', icbf: 'ICBF' } as Record<string, string>)[k] ?? k;
  }

  campos(l: LineaPila): [string, string][] {
    return Object.entries(l.campos ?? {}).filter(([, v]) => v !== null && v !== '').map(([k, v]) => [k, String(v)]);
  }

  vigencia(t: TipoCotizante): string {
    return `pagos desde ${this.fecha(t.valid_from)}${t.valid_to ? ' hasta ' + this.fecha(t.valid_to) : ''}`;
  }

  conocimiento(t: TipoCotizante): string {
    return `${this.fecha(t.conocido_desde)}${t.conocido_hasta ? ' → reemplazada el ' + this.fecha(t.conocido_hasta) : ' → vigente'}`;
  }

  n(v: unknown): number { return num(v); }
}
