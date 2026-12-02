import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import Swal from 'sweetalert2';

import { CierreApi, Fila, MOTIVO_SOLO_LECTURA, errorConCodigo, soloLecturaEmpresa } from '../../core/cierre-api.service';
import { UltimaPeticion, aniosRecientes, descargarComo } from '../../core/estado-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { cifra, fechaHora } from '../../core/formato';

/**
 * Libros oficiales [CON-09]: una emisión por libro y período cerrado, con folios continuos, totales del mes, hash y verificación
 * de reproducción. Sin PDF/A ni firma: esa política sigue pendiente de decisión de Jurídica.
 */
@Component({
  selector: 'app-fin-libros-oficiales',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './libros-oficiales.html',
  styleUrls: ['../../styles/fin-comun.css', '../estado-comun.css'],
})
export class LibrosOficiales {
  private api = inject(CierreApi);
  readonly ctx = inject(FincoreContexto);

  readonly soloLectura = soloLecturaEmpresa();
  readonly motivoSoloLectura = MOTIVO_SOLO_LECTURA;
  readonly cifra = cifra;
  readonly fechaHora = fechaHora;
  readonly anios = aniosRecientes(4);
  readonly periodos = Array.from({ length: 13 }, (_, i) => i + 1);

  readonly tipo = signal('DIARIO');
  readonly anio = signal(new Date().getFullYear());
  readonly periodo = signal(new Date().getMonth() === 0 ? 12 : new Date().getMonth());
  readonly filas = signal<Fila[]>([]);
  readonly ocupado = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly verificacion = signal<Fila | null>(null);
  private turno = new UltimaPeticion();

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId(), anio = this.anio();
      untracked(() => { this.verificacion.set(null); if (empresa) this.cargar(anio); });
    });
  }

  cargar(anio = this.anio()): void {
    const vale = this.turno.nueva();
    this.error.set(null);
    this.api.librosOficiales(anio).subscribe({
      next: r => { if (vale()) this.filas.set(r); },
      error: e => { if (vale()) { this.filas.set([]); this.error.set(errorConCodigo(e, 'No se pudieron leer las emisiones')); } },
    });
  }

  async emitir(): Promise<void> {
    if (this.ocupado()) return;
    const r = await Swal.fire({ icon: 'question', titleText: `Emitir libro ${this.tipo().toLowerCase()} · período ${this.periodo()} de ${this.anio()}`,
      text: 'El período debe estar cerrado. Una emisión por libro y período: los folios siguen la numeración del año y no se vuelven a emitir.',
      showCancelButton: true, confirmButtonText: 'Emitir', cancelButtonText: 'Cancelar' });
    if (!r.isConfirmed) return;
    this.ocupado.set('emitir');
    this.error.set(null);
    this.api.emitirLibro(this.tipo(), this.anio(), this.periodo()).subscribe({
      next: () => { this.ocupado.set(null); this.cargar(); void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2600, showConfirmButton: false, titleText: 'Libro emitido' }); },
      error: e => { this.ocupado.set(null); this.error.set(errorConCodigo(e, 'No se pudo emitir el libro')); },
    });
  }

  async bajar(f: Fila): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(`archivo-${f['id']}`);
    this.error.set(null);
    try {
      await descargarComo(this.api.archivoLibro(f['id']), `libro-oficial-${String(f['tipo']).toLowerCase()}-${f['anio']}-${String(f['periodo']).padStart(2, '0')}.csv`);
    } catch (e) {
      this.error.set(errorConCodigo(e, 'No se pudo descargar el archivo'));
    } finally {
      this.ocupado.set(null);
    }
  }

  verificar(f: Fila): void {
    if (this.ocupado()) return;
    this.ocupado.set(`verif-${f['id']}`);
    this.error.set(null);
    this.api.verificarLibro(f['id']).subscribe({
      next: v => { this.ocupado.set(null); this.verificacion.set(v); },
      error: e => { this.ocupado.set(null); this.error.set(errorConCodigo(e, 'No se pudo verificar la emisión')); },
    });
  }
}
