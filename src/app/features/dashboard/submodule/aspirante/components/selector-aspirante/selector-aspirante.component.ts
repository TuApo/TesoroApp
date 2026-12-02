import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Subject, catchError, debounceTime, map, merge, of, switchMap } from 'rxjs';

import { tipoDocLabel } from '../../../../../../shared/utils/tipo-doc.util';
import { confirmarDescartarCambios } from '../../guards/cambios-sin-guardar.guard';
import { ErrorAspirante, FichaResumen, ListaFichas } from '../../models/ficha.model';
import { AspiranteApiService } from '../../services/aspirante-api.service';
import { AspiranteStore } from '../../services/aspirante-store.service';
import { aErrorAspirante } from '../../utils/errores-api';

const TAMANO_PAGINA = 20;
const MINIMO_CARACTERES = 3;

interface Consulta {
  q: string;
  page: number;
}

type Resultado = { ok: true; consulta: Consulta; lista: ListaFichas } | { ok: false; consulta: Consulta; error: ErrorAspirante };

/**
 * Buscador de aspirantes para el PERSONAL: por documento o por nombre (GET fichas/?q=). Al
 * elegir uno fija ?candidato= en la URL y el store abre su ficha.
 *
 *   <app-aspirante-selector />
 *
 * Escribir dispara la búsqueda con espera (350 ms) y cancela la anterior; Enter busca ya.
 */
@Component({
  selector: 'app-aspirante-selector',
  standalone: true,
  imports: [MatButtonModule, MatIconModule, MatProgressSpinnerModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './selector-aspirante.component.html',
  styleUrl: './selector-aspirante.component.css',
})
export class SelectorAspiranteComponent {
  private readonly api = inject(AspiranteApiService);
  private readonly store = inject(AspiranteStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly texto = signal('');
  readonly resultados = signal<FichaResumen[]>([]);
  readonly total = signal(0);
  readonly buscando = signal(false);
  readonly buscado = signal(false);
  readonly error = signal<string | null>(null);
  readonly minimo = MINIMO_CARACTERES;

  private pagina = 0;
  private ultimaQ = '';
  private readonly escritura$ = new Subject<string>();
  private readonly inmediata$ = new Subject<Consulta>();

  constructor() {
    merge(
      this.escritura$.pipe(debounceTime(350), map((q) => ({ q, page: 0 }))),
      this.inmediata$,
    )
      .pipe(
        switchMap((consulta) => {
          // q vacío = «cancelar»: corta la búsqueda en curso sin pedir nada.
          if (!consulta.q) return of<Resultado | null>(null);
          this.buscando.set(true);
          this.error.set(null);
          return this.api.buscarFichas(consulta.q, consulta.page, TAMANO_PAGINA).pipe(
            map((lista): Resultado | null => ({ ok: true, consulta, lista })),
            catchError((e) => of<Resultado | null>({ ok: false, consulta, error: aErrorAspirante(e) })),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((r) => {
        this.buscando.set(false);
        if (!r || r.consulta.q !== this.ultimaQ) return; // cancelada, o llegó tarde una búsqueda vieja
        this.buscado.set(true);
        if (!r.ok) {
          this.error.set(r.error.status === 403 ? 'Su rol no puede consultar fichas de aspirantes.' : r.error.mensaje);
          return;
        }
        this.pagina = r.consulta.page;
        this.total.set(r.lista.count);
        this.resultados.set(r.consulta.page === 0 ? r.lista.results : [...this.resultados(), ...r.lista.results]);
      });
  }

  alEscribir(evento: Event): void {
    const valor = (evento.target as HTMLInputElement | null)?.value ?? '';
    this.texto.set(valor);
    const q = valor.trim();
    if (q.length < MINIMO_CARACTERES) {
      this.ultimaQ = '';
      this.resultados.set([]);
      this.total.set(0);
      this.buscado.set(false);
      this.error.set(null);
      this.escritura$.next(''); // corta una búsqueda en espera
      return;
    }
    this.ultimaQ = q;
    this.escritura$.next(q);
  }

  buscarYa(evento?: Event): void {
    evento?.preventDefault();
    const q = this.texto().trim();
    if (q.length < MINIMO_CARACTERES) return;
    this.ultimaQ = q;
    this.inmediata$.next({ q, page: 0 });
  }

  verMas(): void {
    if (!this.ultimaQ || this.buscando()) return;
    this.inmediata$.next({ q: this.ultimaQ, page: this.pagina + 1 });
  }

  hayMas(): boolean {
    return this.resultados().length < this.total();
  }

  documento(f: FichaResumen): string {
    const n = String(f.numero_documento ?? '').trim();
    return n ? `${f.tipo_doc ? tipoDocLabel(f.tipo_doc) + ' ' : ''}${n}` : '';
  }

  async elegir(f: FichaResumen): Promise<void> {
    if (this.store.hayCambiosSinGuardar() && !(await confirmarDescartarCambios())) return;
    await this.store.seleccionarCandidato(f.candidato_id);
  }
}
