import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Observable } from 'rxjs';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';

import { CierreApi, Fila, MOTIVO_SOLO_LECTURA, errorConCodigo, soloLecturaEmpresa } from '../../core/cierre-api.service';
import { UltimaPeticion } from '../../core/estado-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { cifra, fechaHora, pesos } from '../../core/formato';

export type VistaEeff = 'flujo' | 'patrimonio' | 'notas';

const ACTIVIDADES: { codigo: string; nombre: string }[] = [
  { codigo: 'OPERACION', nombre: 'Actividades de operación' }, { codigo: 'INVERSION', nombre: 'Actividades de inversión' }, { codigo: 'FINANCIACION', nombre: 'Actividades de financiación' },
];

/**
 * Flujo de efectivo (indirecto), cambios en el patrimonio y notas [CUM-01]. Clasificación parametrizada por la empresa y método
 * sin validar por el contador: el servidor lo dice en el estado y la nota, y esta pantalla lo muestra tal cual.
 */
@Component({
  selector: 'app-fin-estados-eeff',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './estados-eeff.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css'],
})
export class EstadosEeff {
  private api = inject(CierreApi);
  readonly ctx = inject(FincoreContexto);

  readonly vista = input.required<VistaEeff>();
  readonly anio = input.required<number>();

  readonly soloLectura = soloLecturaEmpresa();
  readonly motivoSoloLectura = MOTIVO_SOLO_LECTURA;
  readonly cifra = cifra;
  readonly pesos = pesos;
  readonly fechaHora = fechaHora;
  readonly actividades = ACTIVIDADES;

  readonly datos = signal<Fila | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly guardando = signal<string | null>(null);
  /** Texto en edición por código de nota; lo que no está aquí sigue como lo devolvió el servidor. */
  readonly textos = signal<Record<string, string>>({});
  private turno = new UltimaPeticion();

  readonly hallazgos = computed(() => (this.datos()?.['hallazgos'] ?? []) as Fila[]);
  readonly notas = computed(() => (this.datos()?.['notas'] ?? []) as Fila[]);
  readonly filas = computed(() => (this.datos()?.['filas'] ?? []) as Fila[]);

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId(), vista = this.vista(), anio = this.anio();
      untracked(() => { if (empresa) this.cargar(vista, anio); });
    });
  }

  cargar(vista = this.vista(), anio = this.anio()): void {
    const vale = this.turno.nueva();
    const pedido: Observable<Fila> = vista === 'flujo' ? this.api.flujoEfectivo(anio) : vista === 'patrimonio' ? this.api.cambiosPatrimonio(anio) : this.api.notasEeff(anio);
    this.cargando.set(true);
    this.error.set(null);
    this.datos.set(null);
    this.textos.set({});
    pedido.subscribe({
      next: r => { if (vale()) { this.datos.set(r); this.cargando.set(false); } },
      error: e => { if (vale()) { this.error.set(errorConCodigo(e, 'No se pudo generar el estado')); this.cargando.set(false); } },
    });
  }

  lineas(a: string): Fila[] { return (this.datos()?.['actividades']?.[a]?.['lineas'] ?? []) as Fila[]; }
  total(a: string): number { return this.datos()?.['actividades']?.[a]?.['total'] ?? 0; }

  textoDe(n: Fila): string { return this.textos()[n['codigo']] ?? n['texto'] ?? ''; }
  escribir(codigo: string, v: string): void { this.textos.update(t => ({ ...t, [codigo]: v })); }

  guardarNota(n: Fila): void {
    if (this.guardando()) return;
    const codigo = n['codigo'] as string;
    this.guardando.set(codigo);
    this.api.guardarNotaEeff(this.anio(), codigo, this.textoDe(n)).subscribe({
      next: () => { this.guardando.set(null); void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2200, showConfirmButton: false, titleText: 'Nota guardada' }); },
      error: e => { this.guardando.set(null); void Swal.fire({ icon: 'warning', titleText: 'No se pudo guardar la nota', text: errorConCodigo(e) }); },
    });
  }

  chipEstado(e: string): string { return e === 'COMPLETO' || e === 'OK' ? 'fin-chip--ok' : 'fin-chip--warn'; }
}
