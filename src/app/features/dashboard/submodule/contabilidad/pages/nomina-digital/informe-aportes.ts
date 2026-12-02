import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';

import { CierreApi, Fila, MOTIVO_SOLO_LECTURA, errorConCodigo, soloLecturaEmpresa } from '../../core/cierre-api.service';
import { UltimaPeticion, descargarComo } from '../../core/estado-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { fechaCorta, pesos } from '../../core/formato';

/**
 * Informe de aportes a salud, pensión y riesgos por usuaria [CUM-05], sobre la planilla PILA vigente del mes. El rótulo viene del
 * servidor y nunca se reinterpreta: solo una planilla realmente pagada dice PAGADO. El prorrateo entre usuarias va marcado PROPUESTA.
 */
@Component({
  selector: 'app-fin-informe-aportes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './informe-aportes.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css', './nomina-digital.css'],
})
export class InformeAportes {
  private api = inject(CierreApi);
  readonly ctx = inject(FincoreContexto);

  /** Mes laborado, AAAA-MM. */
  readonly mes = input.required<string>();

  readonly soloLectura = soloLecturaEmpresa();
  readonly motivoSoloLectura = MOTIVO_SOLO_LECTURA;
  readonly pesos = pesos;
  readonly fecha = fechaCorta;

  readonly datos = signal<Fila | null>(null);
  readonly cargando = signal(false);
  readonly ocupado = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly sellos = signal<Fila[]>([]);
  private turno = new UltimaPeticion();

  readonly usuarias = computed(() => (this.datos()?.['usuarias'] ?? []) as Fila[]);

  private partes(): { anio: number; mes: number } { const [a, m] = this.mes().split('-').map(Number); return { anio: a, mes: m }; }

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      this.mes();
      untracked(() => { if (empresa) this.cargar(); });
    });
  }

  cargar(): void {
    const vale = this.turno.nueva(), p = this.partes();
    this.cargando.set(true);
    this.error.set(null);
    this.sellos.set([]);
    this.api.informeAportes(p.anio, p.mes).subscribe({
      next: d => { if (vale()) { this.datos.set(d); this.cargando.set(false); } },
      error: e => { if (vale()) { this.datos.set(null); this.error.set(errorConCodigo(e, 'No se pudo leer el informe de aportes')); this.cargando.set(false); } },
    });
  }

  async csv(usuaria: string): Promise<void> {
    if (this.ocupado()) return;
    const p = this.partes();
    this.ocupado.set(`csv-${usuaria}`);
    this.error.set(null);
    try {
      await descargarComo(this.api.informeAportesCsv(p.anio, p.mes, usuaria), `informe-aportes-${this.mes()}-${usuaria}.csv`);
    } catch (e) {
      this.error.set(errorConCodigo(e, 'No se pudo descargar el CSV'));
    } finally {
      this.ocupado.set(null);
    }
  }

  async sellar(): Promise<void> {
    if (this.ocupado()) return;
    const p = this.partes(), rotulo = this.datos()?.['rotulo'];
    const r = await Swal.fire({ icon: 'question', titleText: `Sellar el informe de ${this.mes()}`, text: `Guarda la huella de cada usuaria con el rótulo ${rotulo}. Si ya está sellado igual, no lo repite.`,
      showCancelButton: true, confirmButtonText: 'Sellar', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    this.ocupado.set('sellar');
    this.error.set(null);
    this.api.sellarInformeAportes(p.anio, p.mes).subscribe({
      next: s => { this.ocupado.set(null); this.sellos.set((s['sellos'] ?? []) as Fila[]); },
      error: e => { this.ocupado.set(null); this.error.set(errorConCodigo(e, 'No se pudo sellar el informe')); },
    });
  }

  chipRotulo(r: string): string { return r === 'PAGADO' ? 'fin-chip--ok' : r === 'SIMULADO' ? 'fin-chip--warn' : 'fin-chip--info'; }
  usuariaTexto(u: string): string { return u === 'PROPIO' ? 'Personal propio' : u; }
  selloDe(u: string): string | null { return this.sellos().find(s => s['usuaria'] === u)?.['sha256'] ?? null; }
}
