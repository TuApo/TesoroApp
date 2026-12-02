import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { FincoreApi } from '../../core/fincore-api.service';
import { fechaCorta, fechaHora } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';
import { DiaCivicoPropuesta, DiasCivicosVista, Identidad, fechaDia } from './calendario-util';

/** La fuente tiene que ser un documento https de la DIAN; el servidor lo exige igual. */
function urlDian(url: string): boolean {
  try {
    const u = new URL(url.trim());
    const host = u.hostname.toLowerCase();
    return u.protocol === 'https:' && (host === 'dian.gov.co' || host.endsWith('.dian.gov.co'));
  } catch {
    return false;
  }
}

/**
 * Día cívico del año [CAL-03], solo para administradores: lo confirmado, el candidato y las propuestas
 * abiertas. Proponer no cambia ningún plazo; lo confirma otra persona y solo entonces se recalculan.
 */
@Component({
  selector: 'app-fin-dia-civico',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './dia-civico.html',
  styleUrls: ['../../styles/fin-comun.css', './cargar-fechas.css', './dia-civico.css'],
  host: { '(document:keydown.escape)': 'cerrar.emit()' },
})
export class DiaCivicoPanel {
  private api = inject(FincoreApi);

  readonly anio = input.required<number>();
  readonly identidad = input<Identidad | null>(null);

  readonly cerrar = output<void>();
  /** Se confirmó o rechazó algo: la pantalla actualiza rótulos y plazos. */
  readonly cambio = output<void>();

  readonly vista = signal<DiasCivicosVista | null>(null);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly errorAccion = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly ocupada = signal<string | null>(null);
  readonly rechazando = signal<string | null>(null);
  readonly motivo = signal('');

  readonly accion = signal<'ALTA' | 'BAJA'>('ALTA');
  readonly fecha = signal('');
  readonly fuente = signal('');
  readonly url = signal('');
  readonly sha256 = signal('');

  readonly fechaCorta = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly fechaDia = fechaDia;

  readonly urlValida = computed(() => urlDian(this.url()));
  readonly shaValido = computed(() => /^[0-9a-fA-F]{64}$/.test(this.sha256().trim()));
  readonly puedeProponer = computed(() => !!this.fecha() && !!this.fuente().trim() && this.urlValida() && this.shaValido() && !this.ocupada());

  constructor() {
    effect(() => {
      const a = this.anio();
      untracked(() => { this.fecha.set(''); this.cargar(a); });
    });
  }

  private cargar(anio = this.anio()): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.diasCivicos(anio).subscribe({
      next: v => {
        // El año pudo cambiar mientras tanto.
        if (anio !== this.anio()) return;
        this.vista.set(v as unknown as DiasCivicosVista);
        this.cargando.set(false);
      },
      error: e => { this.cargando.set(false); this.error.set(mensajeError(e, 'No se pudo cargar el día cívico')); },
    });
  }

  usarCandidato(fecha: string): void {
    this.accion.set('ALTA');
    this.fecha.set(fecha.substring(0, 10));
  }

  /** Retirar un día confirmado sigue el mismo camino: propuesta con su soporte y confirmación de otra persona. */
  pedirRetiro(fecha: string): void {
    this.accion.set('BAJA');
    this.fecha.set(fecha.substring(0, 10));
    this.aviso.set(null);
  }

  cancelarRetiro(): void {
    this.accion.set('ALTA');
    this.fecha.set('');
  }

  proponer(): void {
    if (!this.puedeProponer()) return;
    this.ocupada.set('proponer');
    this.errorAccion.set(null);
    this.aviso.set(null);
    this.api.proponerDiaCivico({ fecha: this.fecha(), accion: this.accion(), fuente: this.fuente().trim(), url: this.url().trim(), sha256: this.sha256().trim() }).subscribe({
      next: () => {
        this.ocupada.set(null);
        this.aviso.set('Quedó propuesta, la confirma otra persona. Ningún plazo cambió.');
        this.accion.set('ALTA');
        this.fecha.set('');
        this.fuente.set('');
        this.url.set('');
        this.sha256.set('');
        this.cargar();
      },
      error: e => { this.ocupada.set(null); this.errorAccion.set(mensajeError(e, 'No se pudo registrar la propuesta')); },
    });
  }

  /** Quien propone no confirma; el servidor lo exige igual. */
  esMia(p: DiaCivicoPropuesta): boolean {
    return !!p.propuesto_ref && p.propuesto_ref === this.identidad()?.ref;
  }

  confirmar(p: DiaCivicoPropuesta): void {
    this.ocupada.set(p.id);
    this.errorAccion.set(null);
    this.aviso.set(null);
    this.api.confirmarDiaCivico(p.id).subscribe({
      next: () => {
        this.ocupada.set(null);
        this.aviso.set('Quedó confirmada y se recalcularon los plazos de las empresas.');
        this.cargar();
        this.cambio.emit();
      },
      error: e => { this.ocupada.set(null); this.errorAccion.set(mensajeError(e, 'No se pudo confirmar la propuesta')); },
    });
  }

  pedirRechazo(p: DiaCivicoPropuesta): void {
    this.rechazando.set(p.id);
    this.motivo.set('');
  }

  rechazar(p: DiaCivicoPropuesta): void {
    const motivo = this.motivo().trim();
    if (!motivo) return;
    this.ocupada.set(p.id);
    this.errorAccion.set(null);
    this.aviso.set(null);
    this.api.rechazarDiaCivico(p.id, motivo).subscribe({
      next: () => {
        this.ocupada.set(null);
        this.rechazando.set(null);
        this.aviso.set('Propuesta rechazada. Ningún plazo cambió.');
        this.cargar();
        this.cambio.emit();
      },
      error: e => { this.ocupada.set(null); this.errorAccion.set(mensajeError(e, 'No se pudo rechazar la propuesta')); },
    });
  }
}
