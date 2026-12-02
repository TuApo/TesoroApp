import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';

import { CierreApi, Fila, MOTIVO_SOLO_LECTURA, errorConCodigo, soloLecturaEmpresa } from '../../core/cierre-api.service';
import { UltimaPeticion } from '../../core/estado-api.service';
import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { cifra, fechaCorta, pesos } from '../../core/formato';

/**
 * Cierre anual en período 13 [CON-06]: verificaciones del tablero, previa de las líneas (no guarda nada), constancia cuando
 * el año no tiene impuesto de renta registrado, y generación. Todo lo decide el servidor; la pantalla solo lo muestra.
 */
@Component({
  selector: 'app-fin-cierre-anual',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, RouterLink],
  templateUrl: './cierre-anual.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css', './cierre.css'],
})
export class CierreAnual {
  private api = inject(CierreApi);
  private fincore = inject(FincoreApi);
  private router = inject(Router);
  readonly ctx = inject(FincoreContexto);

  readonly anio = input.required<number>();

  readonly soloLectura = soloLecturaEmpresa();
  readonly motivoSoloLectura = MOTIVO_SOLO_LECTURA;
  readonly cifra = cifra;
  readonly pesos = pesos;
  readonly fecha = fechaCorta;

  readonly tablero = signal<Fila | null>(null);
  readonly previa = signal<Fila | null>(null);
  readonly cargando = signal(false);
  readonly generando = signal(false);
  readonly errorTablero = signal<string | null>(null);
  readonly errorPrevia = signal<string | null>(null);
  readonly constancia = signal(false);
  readonly motivo = signal('');
  private turno = new UltimaPeticion();

  readonly verificaciones = computed(() => (this.tablero()?.['verificaciones'] ?? []) as Fila[]);
  readonly lineas = computed(() => (this.previa()?.['lineas'] ?? []) as Fila[]);
  readonly errores = computed(() => (this.previa()?.['errores'] ?? []) as Fila[]);
  readonly totalDebito = computed(() => this.lineas().reduce((s, l) => s + Number(l['debito'] ?? 0), 0));
  readonly totalCredito = computed(() => this.lineas().reduce((s, l) => s + Number(l['credito'] ?? 0), 0));
  readonly pideConstancia = computed(() => !!this.previa() && !this.previa()!['impuesto_registrado']);

  /** Por qué no se puede generar todavía; null si se puede. */
  readonly bloqueo = computed<string | null>(() => {
    const p = this.previa();
    if (!p) return 'Primero debe cargar la previa';
    if (this.soloLectura()) return MOTIVO_SOLO_LECTURA;
    if (p['cierre_existente']) return 'El año ya tiene un cierre contabilizado: reverse ese comprobante antes de generar otro';
    if (!this.lineas().length) return 'No hay saldos que cerrar';
    if (this.errores().length) return 'La previa tiene errores de validación';
    if (this.pideConstancia() && !this.constancia()) return 'No hay impuesto registrado: regístrelo o deje constancia de que no aplica';
    if (this.pideConstancia() && !this.motivo().trim()) return 'La constancia exige un motivo';
    return null;
  });

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId(), anio = this.anio();
      untracked(() => { if (empresa && anio) this.cargar(); });
    });
  }

  cargar(): void {
    const anio = this.anio();
    const vale = this.turno.nueva();
    this.cargando.set(true);
    this.errorTablero.set(null);
    this.errorPrevia.set(null);
    this.previa.set(null);
    this.constancia.set(false);
    this.motivo.set('');
    let faltan = 2;
    const fin = () => { if (--faltan === 0 && vale()) this.cargando.set(false); };
    this.fincore.cierreMes(anio, 13).subscribe({
      next: r => { if (vale()) this.tablero.set(r); fin(); },
      error: e => { if (vale()) { this.tablero.set(null); this.errorTablero.set(errorConCodigo(e, 'No se pudo revisar el período 13')); } fin(); },
    });
    this.api.cierreAnualPrevia(anio).subscribe({
      next: r => { if (vale()) this.previa.set(r); fin(); },
      error: e => { if (vale()) this.errorPrevia.set(errorConCodigo(e, 'No se pudo calcular la previa del cierre')); fin(); },
    });
  }

  async generar(): Promise<void> {
    if (this.bloqueo() || this.generando()) return;
    const anio = this.anio(), p = this.previa()!;
    const r = await Swal.fire({
      icon: 'warning', titleText: `Generar el cierre anual de ${anio}`,
      text: `Se contabiliza en período 13, al 31 de diciembre, con ${this.lineas().length} línea(s) y resultado ${pesos(p['resultado'])}. No calcula renta ni toca acumuladas, reservas o dividendos.`,
      showCancelButton: true, confirmButtonText: 'Generar el cierre', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    const constancia = this.pideConstancia() && this.constancia();
    this.generando.set(true);
    this.api.cierreAnualGenerar(anio, constancia, constancia ? this.motivo().trim() : null).subscribe({
      next: async s => {
        this.generando.set(false);
        this.ctx.avisarCambios();
        this.cargar();
        const id = s['entry_id'] as string | undefined;
        const v = await Swal.fire({ icon: 'success', titleText: `Cierre ${anio} generado (versión ${s['version']})`,
          text: `Comprobante ${s['comprobante']?.['numero'] ?? ''}`, showCancelButton: !!id, confirmButtonText: id ? 'Ver el comprobante' : 'Listo', cancelButtonText: 'Quedarme aquí' });
        if (v.isConfirmed && id) void this.router.navigate(['/dashboard/contabilidad/comprobantes', id]);
      },
      error: e => { this.generando.set(false); void Swal.fire({ icon: 'warning', titleText: 'No se pudo generar el cierre', text: errorConCodigo(e) }); },
    });
  }

  resolver(v: Fila): void {
    if (!v['ruta']) return;
    const query = Object.fromEntries(Object.entries((v['query'] ?? {}) as Fila).filter(([, x]) => x !== null && x !== undefined && x !== '').map(([k, x]) => [k, String(x)]));
    void this.router.navigate(['/dashboard/contabilidad', ...String(v['ruta']).split('/')], { queryParams: query });
  }

  icono(e: string): string { return e === 'OK' ? 'check_circle' : e === 'PENDIENTE' ? 'warning' : e === 'BLOQUEA' ? 'block' : 'info'; }
  textoVerif(e: string): string { return e === 'OK' ? 'Listo' : e === 'PENDIENTE' ? 'Pendiente' : e === 'BLOQUEA' ? 'Bloquea' : 'Información'; }
}
