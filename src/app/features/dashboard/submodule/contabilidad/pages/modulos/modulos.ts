import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import Swal from 'sweetalert2';

import { FincoreApi, ModuloFincore } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';

function mensaje(e: unknown, defecto: string): string {
  const x = e as { status?: number; error?: { message?: string } | string | null };
  if (x?.status === 0) return 'No hay conexión con el servicio de contabilidad';
  if (x?.error && typeof x.error === 'object' && x.error.message) return x.error.message;
  return defecto;
}

/** Módulos de la empresa [PAR-18]: el núcleo siempre está activo; el servidor valida dependencias y permisos. */
@Component({
  selector: 'app-fin-modulos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule],
  templateUrl: './modulos.html',
  styleUrls: ['../../styles/fin-comun.css', './modulos.css'],
})
export class Modulos {
  private api = inject(FincoreApi);
  private ctx = inject(FincoreContexto);

  readonly modulos = signal<ModuloFincore[]>([]);
  readonly cargando = signal(false);
  readonly error = signal<string | null>(null);
  readonly guardando = signal<string | null>(null);
  readonly nucleo = computed(() => this.modulos().filter(m => !m.opcional));
  readonly opcionales = computed(() => this.modulos().filter(m => m.opcional));

  constructor() {
    effect(() => {
      const id = this.ctx.empresaId();
      untracked(() => { if (id) this.cargar(); });
    });
  }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.modulos().subscribe({
      next: r => { this.modulos.set(r); this.cargando.set(false); },
      error: e => { this.error.set(mensaje(e, 'No se pudieron cargar los módulos')); this.cargando.set(false); },
    });
  }

  nombres(codigos: string[]): string {
    return codigos.map(c => this.modulos().find(m => m.codigo === c)?.nombre ?? c).join(', ');
  }

  cambiar(m: ModuloFincore, ev: Event): void {
    const interruptor = ev.target as HTMLInputElement;
    const activo = interruptor.checked;
    this.guardando.set(m.codigo);
    this.api.cambiarModulo(m.codigo, activo).subscribe({
      next: r => {
        this.modulos.update(xs => xs.map(x => (x.codigo === r.codigo ? r : x)));
        this.guardando.set(null);
        void Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', timer: 2200, showConfirmButton: false, title: `${r.nombre} ${r.activo ? 'activado' : 'desactivado'}` });
      },
      error: e => {
        // El control no se devuelve solo: el dato no cambió y la vista no se vuelve a pintar.
        interruptor.checked = m.activo;
        this.guardando.set(null);
        void Swal.fire({ icon: 'warning', title: 'No se pudo cambiar el módulo', text: mensaje(e, 'Inténtelo de nuevo') });
      },
    });
  }
}
