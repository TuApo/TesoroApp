import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import Swal from 'sweetalert2';

import { Corrida, InformeTipo, MesaService } from './mesa.service';

/** «Preparar referencias» (solo ADMIN): primero simula, con informe por tipo; aplicar repite lo mismo y lo guarda. */
@Component({
  selector: 'app-mesa-referencias',
  standalone: true,
  imports: [FormsModule, MatButtonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './mesa-referencias.component.html',
  styleUrl: './mesa-referencias.component.css',
})
export class MesaReferenciasComponent implements OnInit {
  private readonly api = inject(MesaService);
  private readonly destruir = inject(DestroyRef);

  readonly corrida = signal<Corrida | null>(null);
  readonly error = signal<string | null>(null);
  readonly filtro = signal<'todos' | 'sin' | 'listos'>('todos');
  porTipo = 10;
  private espera?: ReturnType<typeof setTimeout>;

  readonly enCurso = computed(() => this.corrida()?.estado === 'EN_CURSO');
  readonly simulada = computed(() => { const c = this.corrida(); return c?.estado === 'LISTA' && c.modo === 'SIMULAR'; });
  readonly tipos = computed<InformeTipo[]>(() => {
    const l = this.corrida()?.informe?.tipos ?? [];
    const f = this.filtro();
    const orden = [...l].sort((a, b) => b.documentos - a.documentos);
    return f === 'sin' ? orden.filter(t => t.estado !== 'LISTO') : f === 'listos' ? orden.filter(t => t.estado === 'LISTO') : orden;
  });
  /** Lo que se propondría leer con docai para los tipos que importan. No se ejecuta desde aquí. */
  readonly conPropuesta = computed(() => (this.corrida()?.informe?.tipos ?? []).filter(t => (t.propuestaOcr?.aEncolar ?? 0) > 0));

  ngOnInit(): void {
    this.destruir.onDestroy(() => clearTimeout(this.espera));
    this.api.ultima().subscribe({ next: c => { this.corrida.set(c); this.seguir(); }, error: () => undefined });
  }

  simular(): void { this.lanzar(this.api.simular(this.porTipo)); }

  async aplicar(): Promise<void> {
    const i = this.corrida()?.informe;
    const ok = await Swal.fire({
      icon: 'question', title: `¿Aplicar a ${i?.listos ?? 0} tipos?`,
      text: 'Cambia cómo la mesa reconoce los documentos. Los documentos no se tocan y no se copia ningún archivo.',
      showCancelButton: true, confirmButtonText: 'Aplicar', cancelButtonText: 'Cancelar',
    });
    if (ok.isConfirmed) this.lanzar(this.api.aplicar(this.porTipo));
  }

  private lanzar(o: ReturnType<MesaService['simular']>): void {
    this.error.set(null);
    o.subscribe({ next: c => { this.corrida.set(c); this.seguir(); }, error: e => this.error.set(e?.error?.message ?? 'No se pudo iniciar.') });
  }

  private seguir(): void {
    clearTimeout(this.espera);
    const c = this.corrida();
    if (c?.estado !== 'EN_CURSO') return;
    this.espera = setTimeout(() => this.api.corrida(c.id).subscribe({ next: n => { this.corrida.set(n); this.seguir(); }, error: () => this.seguir() }), 3000);
  }

  etiqueta(e: string): string { return e === 'LISTO' ? 'Con referencia' : e === 'POCOS' ? 'Pocos datos' : 'Sin referencia'; }
}
