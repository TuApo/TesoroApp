import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { CierreApi, Fila, MOTIVO_SOLO_LECTURA, errorConCodigo, soloLecturaEmpresa } from '../../core/cierre-api.service';
import { UltimaPeticion, aniosRecientes } from '../../core/estado-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { MESES } from '../../core/fincore.models';
import { cifra, fechaCorta, fechaHora, hoyIso, leerMonto, pesos } from '../../core/formato';

interface FormTrm { fecha: string; tasa: string; fuente: string; url: string; soporte_sha256: string; motivo: string }

/**
 * TRM con soporte y diferencia en cambio [CON-07]: carga de la tasa con fuente, URL y hash; previa y generación de la reexpresión
 * de las partidas en moneda extranjera; auxiliar fiscal de lo no realizado. Solo USD (otras monedas siguen sin fuente).
 */
@Component({
  selector: 'app-fin-diferencia-cambio',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, ...TABLA_ESTANDAR],
  templateUrl: './diferencia-cambio.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css'],
})
export class DiferenciaCambio {
  private api = inject(CierreApi);
  private router = inject(Router);
  readonly ctx = inject(FincoreContexto);

  readonly soloLectura = soloLecturaEmpresa();
  readonly motivoSoloLectura = MOTIVO_SOLO_LECTURA;
  readonly cifra = cifra;
  readonly pesos = pesos;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly anios = aniosRecientes(4);
  readonly meses = MESES.slice(0, 12);
  readonly moneda = 'USD';

  // TRM
  readonly desde = signal(`${new Date().getFullYear()}-01-01`);
  readonly hasta = signal(hoyIso());
  readonly tasas = signal<Fila[]>([]);
  readonly cargandoTasas = signal(false);
  readonly errorTasas = signal<string | null>(null);
  readonly form = signal<FormTrm>({ fecha: hoyIso(), tasa: '', fuente: '', url: '', soporte_sha256: '', motivo: '' });
  readonly errorForm = signal<string | null>(null);
  readonly ocupado = signal<string | null>(null);

  readonly columnas: ColumnaTabla<Fila>[] = [
    { id: 'fecha', header: 'Fecha', valor: t => t['fecha'], formato: t => fechaCorta(t['fecha']) },
    { id: 'tasa', header: 'TRM', valor: t => Number(t['tasa']), formato: t => cifra(t['tasa']), align: 'right' },
    { id: 'fuente', header: 'Fuente', valor: t => t['fuente'] ?? '' },
    { id: 'url', header: 'URL', valor: t => t['url'] ?? '', interactiva: true },
    { id: 'sha', header: 'Huella sha256 del soporte', valor: t => t['soporte_sha256'] ?? '' },
    { id: 'creo', header: 'Cargó', valor: t => t['creado_por'] ?? '' },
    { id: 'cuando', header: 'Cuándo', valor: t => t['creado_en'] ?? '', formato: t => fechaHora(t['creado_en']) },
  ];
  readonly idTasa = (t: Fila) => `${t['moneda']}-${t['fecha']}`;

  // Corrida
  readonly anio = signal(new Date().getFullYear());
  readonly periodo = signal(new Date().getMonth() === 0 ? 12 : new Date().getMonth());
  readonly previa = signal<Fila | null>(null);
  readonly errorPrevia = signal<string | null>(null);
  readonly resultado = signal<Fila | null>(null);
  private turnoPrevia = new UltimaPeticion();

  readonly ajustes = computed(() => (this.previa()?.['ajustes'] ?? []) as Fila[]);
  readonly noMonetarias = computed(() => (this.previa()?.['no_monetarias'] ?? []) as Fila[]);
  readonly hallazgos = computed(() => (this.previa()?.['hallazgos'] ?? []) as Fila[]);

  // Auxiliar
  readonly corteAux = signal(hoyIso());
  readonly auxiliar = signal<Fila | null>(null);
  readonly errorAux = signal<string | null>(null);
  readonly partidas = computed(() => (this.auxiliar()?.['partidas'] ?? []) as Fila[]);
  readonly hallazgosAux = computed(() => (this.auxiliar()?.['hallazgos'] ?? []) as Fila[]);
  private turnoAux = new UltimaPeticion();

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId();
      untracked(() => {
        this.previa.set(null);
        this.resultado.set(null);
        this.auxiliar.set(null);
        this.turnoPrevia.nueva();
        this.turnoAux.nueva();
        if (empresa) this.cargarTasas();
      });
    });
  }

  cargarTasas(): void {
    this.cargandoTasas.set(true);
    this.errorTasas.set(null);
    this.api.trm({ moneda: this.moneda, desde: this.desde(), hasta: this.hasta() }).subscribe({
      next: r => { this.tasas.set(r); this.cargandoTasas.set(false); },
      error: e => { this.tasas.set([]); this.errorTasas.set(errorConCodigo(e, 'No se pudieron leer las TRM')); this.cargandoTasas.set(false); },
    });
  }

  cambiarForm(c: Partial<FormTrm>): void { this.form.update(f => ({ ...f, ...c })); }

  registrar(): void {
    const f = this.form();
    if (this.ocupado()) return;
    this.ocupado.set('trm');
    this.errorForm.set(null);
    this.api.registrarTrm({ moneda: this.moneda, fecha: f.fecha, tasa: leerMonto(f.tasa), fuente: f.fuente.trim(), url: f.url.trim(), soporte_sha256: f.soporte_sha256.trim(), motivo: f.motivo.trim() || null }).subscribe({
      next: () => {
        this.ocupado.set(null);
        this.form.set({ fecha: f.fecha, tasa: '', fuente: f.fuente, url: '', soporte_sha256: '', motivo: '' });
        this.cargarTasas();
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2400, showConfirmButton: false, titleText: 'TRM registrada' });
      },
      error: e => { this.ocupado.set(null); this.errorForm.set(errorConCodigo(e, 'No se pudo registrar la TRM')); },
    });
  }

  /** La previa y el comprobante son de un período: al cambiarlo deja de valer lo mostrado. */
  cambiarPeriodo(a: number, p: number): void {
    this.anio.set(a);
    this.periodo.set(p);
    this.turnoPrevia.nueva();
    this.previa.set(null);
    this.resultado.set(null);
    this.errorPrevia.set(null);
    if (this.ocupado() === 'previa') this.ocupado.set(null);
  }

  calcularPrevia(): void {
    const vale = this.turnoPrevia.nueva();
    this.ocupado.set('previa');
    this.errorPrevia.set(null);
    this.resultado.set(null);
    this.api.difCambioPrevia({ anio: this.anio(), periodo: this.periodo(), moneda: this.moneda }).subscribe({
      next: r => { if (vale()) { this.previa.set(r); this.ocupado.set(null); } },
      error: e => { if (vale()) { this.previa.set(null); this.errorPrevia.set(errorConCodigo(e, 'No se pudo calcular la previa')); this.ocupado.set(null); } },
    });
  }

  async generar(): Promise<void> {
    const p = this.previa();
    if (!p || this.ocupado() || this.hallazgos().length) return;
    const r = await Swal.fire({ icon: 'warning', titleText: `Generar diferencia en cambio ${this.meses[this.periodo() - 1]} ${this.anio()}`,
      text: `TRM ${cifra(p['trm'])} al ${fechaCorta(p['corte'])}: ingreso ${pesos(p['total_ingreso'])} y gasto ${pesos(p['total_gasto'])}. Se contabiliza un comprobante.`,
      showCancelButton: true, confirmButtonText: 'Generar', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    const vale = this.turnoPrevia.nueva();
    this.ocupado.set('generar');
    this.api.difCambioGenerar({ anio: this.anio(), periodo: this.periodo(), moneda: this.moneda }).subscribe({
      next: s => { this.ocupado.set(null); if (vale()) { this.resultado.set(s); this.ctx.avisarCambios(); } },
      error: e => { this.ocupado.set(null); void Swal.fire({ icon: 'warning', titleText: 'No se pudo generar', text: errorConCodigo(e) }); },
    });
  }

  verComprobante(id: string): void { void this.router.navigate(['/dashboard/contabilidad/comprobantes', id]); }

  cargarAuxiliar(): void {
    const vale = this.turnoAux.nueva();
    this.ocupado.set('auxiliar');
    this.errorAux.set(null);
    this.api.auxiliarFiscal(this.corteAux()).subscribe({
      next: r => { if (vale()) { this.auxiliar.set(r); this.ocupado.set(null); } },
      error: e => { if (vale()) { this.auxiliar.set(null); this.errorAux.set(errorConCodigo(e, 'No se pudo leer el auxiliar fiscal')); this.ocupado.set(null); } },
    });
  }
}
