import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { FincoreContexto } from '../../core/fincore-contexto.service';
import { EstadoApi, UltimaPeticion, aniosRecientes } from '../../core/estado-api.service';
import { fechaCorta, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import { IndicadoresRegulatorios } from './indicadores-regulatorios';

/** Tablero de cumplimiento por obligación (frente «estado»): semáforo, borrador, definición oficial y siguiente paso. */
@Component({
  selector: 'app-fin-cumplimiento-fiscal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, IndicadoresRegulatorios],
  templateUrl: './cumplimiento-fiscal.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css'],
})
export class CumplimientoFiscal {
  private api = inject(EstadoApi);
  private router = inject(Router);
  readonly ctx = inject(FincoreContexto);
  readonly anios = aniosRecientes(4);
  readonly anio = signal(new Date().getFullYear());
  readonly datos = signal<Record<string, any> | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly obligaciones = computed(() => (this.datos()?.['obligaciones'] ?? []) as Record<string, any>[]);
  readonly definiciones = computed(() => (this.datos()?.['definiciones'] ?? []) as Record<string, any>[]);
  readonly pendientes = computed(() => this.definiciones().filter(d => d['estado'] !== 'VIGENTE').length);
  readonly semaforos = computed(() => (this.datos()?.['semaforos'] ?? {}) as Record<string, number | undefined>);
  readonly pesos = pesos;
  readonly fecha = fechaCorta;
  private turno = new UltimaPeticion();

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId(), anio = this.anio();
      untracked(() => { if (empresa) this.cargar(anio); });
    });
  }

  cargar(anio: number): void {
    const vale = this.turno.nueva();
    this.cargando.set(true);
    this.error.set(null);
    this.datos.set(null);
    this.api.cumplimiento(anio).subscribe({
      next: d => { if (vale()) { this.datos.set(d); this.cargando.set(false); } },
      error: e => { if (vale()) { this.error.set(mensajeError(e)); this.cargando.set(false); } },
    });
  }

  textoSemaforo(s: string): string {
    return ({ VERDE: 'Presentada', AMARILLO: 'Atención', ROJO: 'Urgente', AZUL: 'A tiempo', GRIS: 'No aplica' } as Record<string, string>)[s] ?? s;
  }

  abrir(o: Record<string, any>): void {
    const f = o['formulario'] as string | null;
    if (!f) {
      void this.router.navigate(['/dashboard/contabilidad', o['obligacion'] === 'EXOGENA' ? 'exogena' : 'exportes-fiscales'], { queryParams: { anio: o['obligacion'] === 'SUPERSOCIEDADES_EEFF' ? this.anio() - 1 : this.anio() } });   // vence en N, es el corte N−1
      return;
    }
    if (f === '300' || f === '350') {
      void this.router.navigate(['/dashboard/contabilidad/declaraciones'], { queryParams: { formulario: f, anio: this.anio(), periodo: o['periodo'] } });
      return;
    }
    void this.router.navigate(['/dashboard/contabilidad/borradores-fiscales'], { queryParams: { formulario: f, anio: this.anio(), periodo: o['periodo'] === 0 ? 1 : o['periodo'] } });
  }

  /** Los formatos oficiales son plantillas (`plantilla:…`) y no tienen pantalla en Parámetros. */
  esParametro(clave: string): boolean { return !clave.startsWith('plantilla:'); }

  irParametro(clave: string): void {
    void this.router.navigate(['/dashboard/contabilidad/parametros'], { queryParams: { clave } });
  }
}
