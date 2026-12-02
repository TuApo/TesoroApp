import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';

import { FincoreContexto } from '../../core/fincore-contexto.service';
import { EstadoApi, UltimaPeticion, aniosRecientes, descargarComo, leerTextoArchivo } from '../../core/estado-api.service';
import { cifra } from '../../core/formato';
import { escapar, mensajeError } from '../comprobantes/comprobante-util';

const DESTINOS: [string, string, string][] = [
  ['EXOGENA', 'Exógena', 'Formato DIAN (1001, 1007…) · concepto · columna'],
  ['F2516', 'Conciliación fiscal', 'Formato 2516 o 2517 · renglón · hoja'],
  ['XBRL', 'Taxonomía XBRL', 'Taxonomía (G2-IND…) · concepto'],
  ['ICA', 'ICA por actividad', 'Municipio DANE o * · actividad CIIU · gravado/excluido/exento/no sujeto/devolución'],
];
/** Cada destino usa sus formatos: una regla guardada con el formato de otro destino no aplicaría nunca. */
const FORMATO_INICIAL: Record<string, string> = { EXOGENA: '1001', F2516: '2516', XBRL: 'G2-IND', ICA: '*' };
const TAXONOMIAS = ['G1-IND', 'G1-SEP', 'G1-CON', 'G1-COM', 'G2-IND', 'G2-SEP', 'G2-CON', 'G2-COM', 'G3'];

/**
 * Homologación fiscal por empresa: prefijo de cuenta → destino fiscal, con vigencia por año gravable. Cobertura (qué
 * queda sin homologar), sedes por municipio para ICA y validación previa de terceros.
 */
@Component({
  selector: 'app-fin-homologacion-fiscal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './homologacion-fiscal.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css'],
})
export class HomologacionFiscal {
  private api = inject(EstadoApi);
  readonly ctx = inject(FincoreContexto);
  readonly anios = aniosRecientes(4);
  readonly destinos = DESTINOS;
  readonly taxonomias = TAXONOMIAS;
  readonly cifra = cifra;
  private turno = new UltimaPeticion();
  private turnoDetalle = new UltimaPeticion();

  readonly destino = signal('EXOGENA');
  readonly formato = signal('1001');
  readonly anio = signal(new Date().getFullYear());
  readonly reglas = signal<Record<string, any>[]>([]);
  readonly vacioReglas = signal('Cargando…');
  readonly cobertura = signal<Record<string, any> | null>(null);
  readonly sedes = signal<Record<string, any>[]>([]);
  readonly terceros = signal<Record<string, any> | null>(null);
  readonly error = signal<string | null>(null);
  readonly soloSinHomologar = signal(true);
  readonly filasCobertura = computed(() => {
    const f = (this.cobertura()?.['filas'] ?? []) as Record<string, any>[];
    return this.soloSinHomologar() ? f.filter(x => !x['homologada']) : f;
  });
  readonly ayuda = computed(() => DESTINOS.find(d => d[0] === this.destino())?.[2] ?? '');

  // Nueva regla
  readonly concepto = signal('');
  readonly columna = signal('');
  readonly cuenta = signal('');
  readonly lado = signal('DEBITO');
  readonly soloLado = signal(false);
  readonly desde = signal(new Date().getFullYear());
  readonly hasta = signal<number | null>(null);
  readonly nota = signal('');
  readonly nuevaSede = signal('');
  readonly nuevoMunicipio = signal('');

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId(), destino = this.destino(), formato = this.formato(), anio = this.anio();
      untracked(() => { if (empresa) this.cargar(destino, formato, anio); });
    });
    effect(() => {
      const empresa = this.ctx.empresaId(), destino = this.destino();
      untracked(() => { if (empresa && destino === 'ICA') this.api.sedes().subscribe({ next: s => this.sedes.set(s), error: () => this.sedes.set([]) }); });
    });
  }

  cambiarDestino(d: string): void {
    this.destino.set(d);
    this.formato.set(FORMATO_INICIAL[d] ?? '');
    this.concepto.set('');
    this.columna.set(d === 'ICA' ? 'GRAVADO' : '');
  }

  cargar(destino = this.destino(), formato = this.formato(), anio = this.anio()): void {
    const vale = this.turno.nueva();
    this.turnoDetalle.nueva();
    this.error.set(null);
    this.reglas.set([]);
    this.vacioReglas.set('Cargando…');
    this.cobertura.set(null);
    this.terceros.set(null);
    this.api.homologaciones({ destino, formato, anio }).subscribe({
      next: r => { if (vale()) { this.reglas.set(r); this.vacioReglas.set('Sin reglas para este destino, formato y año.'); } },
      error: e => { if (vale()) { this.error.set(mensajeError(e)); this.vacioReglas.set('No se pudieron leer las reglas.'); } },
    });
  }

  verCobertura(): void {
    const vale = this.turnoDetalle.nueva();
    this.cobertura.set(null);
    this.api.cobertura(this.destino(), this.formato(), this.anio()).subscribe({
      next: c => { if (vale()) this.cobertura.set(c); }, error: e => { if (vale()) this.error.set(mensajeError(e)); },
    });
  }

  validarTerceros(): void {
    const vale = this.turnoDetalle.nueva();
    this.terceros.set(null);
    this.api.validarTerceros(this.anio(), this.destino() === 'EXOGENA' ? this.formato() : undefined).subscribe({
      next: t => { if (vale()) this.terceros.set(t); }, error: e => { if (vale()) this.error.set(mensajeError(e)); },
    });
  }

  crear(): void {
    this.api.crearHomologacion({ destino: this.destino(), formato: this.formato(), concepto: this.concepto(), columna: this.columna(), cuenta: this.cuenta(),
      lado: this.lado(), solo_lado: this.soloLado(), anio_desde: this.desde(), anio_hasta: this.hasta(), nota: this.nota() || null }).subscribe({
      next: () => { this.cuenta.set(''); this.concepto.set(''); this.cargar(); },
      error: e => void Swal.fire({ icon: 'error', title: 'No se guardó la homologación', text: mensajeError(e) }),
    });
  }

  async retirar(r: Record<string, any>): Promise<void> {
    const x = await Swal.fire({ titleText: `Retirar ${r['cuenta']} → ${r['concepto']}`, input: 'text', inputLabel: 'Motivo', showCancelButton: true, confirmButtonText: 'Seguir',
      inputValidator: v => (v?.trim() ? null : 'Diga por qué se retira') });
    if (!x.isConfirmed) return;
    // Cerrar la vigencia conserva la regla en los años ya presentados; retirarla la quita de todos.
    const h = await Swal.fire({ title: '¿Hasta qué año sigue vigente?', text: 'Vacío = retirarla de todos los años', input: 'number',
      inputValue: '', showCancelButton: true, confirmButtonText: 'Aplicar' });
    if (!h.isConfirmed) return;
    this.api.retirarHomologacion(r['id'], x.value, h.value ? Number(h.value) : null).subscribe({ next: () => this.cargar(), error: e => this.error.set(mensajeError(e)) });
  }

  async importar(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';   // elegir el mismo archivo otra vez debe volver a leerlo
    if (!f) return;
    if (f.size > 19 * 1024 * 1024) { void Swal.fire({ icon: 'error', title: 'El archivo supera 19 MB' }); return; }
    let csv: string;
    try { csv = await leerTextoArchivo(f); } catch { void Swal.fire({ icon: 'error', title: 'No se pudo leer el archivo' }); return; }
    this.api.importarHomologacion(csv).subscribe({
      next: r => {
        if ((r['errores'] ?? []).length) {
          void Swal.fire({ icon: 'warning', title: 'No se importó nada', html: (r['errores'] as any[]).slice(0, 15).map(x => `Fila ${escapar(String(x.fila))}: ${escapar(String(x.error))}`).join('<br>') });
        } else {
          void Swal.fire({ icon: 'success', title: `${r['importadas']} regla(s) importadas` });
          this.cargar();
        }
      },
      error: e => void Swal.fire({ icon: 'error', title: 'No se pudo importar', text: mensajeError(e) }),
    });
  }

  exportar(): void {
    descargarComo(this.api.homologacionCsv(this.destino(), this.formato()), `homologacion-${this.destino()}-${this.formato()}.csv`).catch(e => this.error.set(mensajeError(e)));
  }

  homologarCuenta(c: Record<string, any>): void {
    this.cuenta.set(c['cuenta']);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  fijarSede(): void {
    this.api.fijarSede(this.nuevaSede(), this.nuevoMunicipio() || null).subscribe({
      next: s => { this.sedes.set(s); this.nuevaSede.set(''); this.nuevoMunicipio.set(''); },
      error: e => void Swal.fire({ icon: 'error', title: 'No se guardó la sede', text: mensajeError(e) }),
    });
  }
}
