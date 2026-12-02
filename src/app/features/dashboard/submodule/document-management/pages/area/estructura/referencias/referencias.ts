import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { HttpEventType, HttpResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { from, of } from 'rxjs';
import { catchError, concatMap, filter, map, tap } from 'rxjs/operators';
import Swal from 'sweetalert2';

import { mensajeDeError } from '@/app/shared/utils/mensaje-error';
import { DocumentTypeNode, EstructuraService, Muestra } from '../estructura.service';
import { ACCEPT_ARCHIVOS, TEXTO_FORMATOS, guardarComo, iconoArchivo, problemaDeArchivo, tamanoLegible } from './formatos-archivo';
import { VisorMuestra } from './visor-muestra';

export interface ReferenciasData { node: DocumentTypeNode; puede: boolean; }

interface Resultado { nombre: string; ref?: Muestra; error?: string; }

/** GERENCIA consulta la estructura pero no gestiona muestras: se le dice, sin error crudo. */
function textoError(err: unknown, respaldo: string): string {
  return (err as { status?: number })?.status === 403
    ? 'Las referencias las administra jefe de área o administración.'
    : mensajeDeError(err, respaldo);
}

/**
 * Referencias de un tipo: documentos reales que el clasificador de paquetes usa para reconocerlo.
 * Son las muestras de ms-documents: leen el texto al subirlas, y quitarlas no borra la fila ni el archivo.
 */
@Component({
  selector: 'app-referencias-tipo',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatTooltipModule],
  templateUrl: './referencias.html',
  styleUrl: './referencias.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Referencias implements OnInit {
  private readonly api = inject(EstructuraService);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);
  readonly dialogRef = inject<MatDialogRef<Referencias, boolean>>(MatDialogRef);
  readonly data = inject<ReferenciasData>(MAT_DIALOG_DATA);

  readonly accept = ACCEPT_ARCHIVOS;
  readonly textoFormatos = TEXTO_FORMATOS;
  readonly icono = iconoArchivo;
  readonly tamano = tamanoLegible;

  readonly cargando = signal(false);
  readonly subiendoAhora = signal(false);
  readonly lista = signal<Muestra[]>([]);
  readonly error = signal<string | null>(null);
  readonly cola = signal<File[]>([]);
  readonly rechazados = signal<{ nombre: string; motivo: string }[]>([]);
  readonly arrastrando = signal(false);
  readonly avance = signal(0);
  readonly subiendo = signal<string | null>(null);
  readonly resultados = signal<Resultado[]>([]);
  readonly anuncio = signal('');

  readonly pesoCola = computed(() => this.cola().reduce((n, f) => n + f.size, 0));
  readonly subidas = computed(() => this.resultados().filter(r => r.ref));
  readonly fallidas = computed(() => this.resultados().filter(r => r.error));
  private cambio = false;

  ngOnInit(): void {
    if (this.data.puede) this.cargar();
  }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.api.muestras(this.data.node.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: l => { this.lista.set(l); this.cargando.set(false); },
      error: e => { this.cargando.set(false); this.error.set(textoError(e, 'No se pudieron traer las referencias.')); },
    });
  }

  alElegir(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    if (input.files?.length) this.agregar(Array.from(input.files));
    input.value = '';
  }

  soltar(ev: DragEvent): void {
    ev.preventDefault();
    this.arrastrando.set(false);
    if (ev.dataTransfer?.files?.length) this.agregar(Array.from(ev.dataTransfer.files));
  }

  sobreZona(ev: DragEvent): void {
    ev.preventDefault();
    this.arrastrando.set(true);
  }

  private agregar(archivos: File[]): void {
    this.rechazados.set(archivos.filter(problemaDeArchivo).map(f => ({ nombre: f.name, motivo: problemaDeArchivo(f)! })));
    const buenos = archivos.filter(f => !problemaDeArchivo(f));
    this.cola.update(c => [...c, ...buenos.filter(f => !c.some(x => x.name === f.name && x.size === f.size))]);
    this.resultados.set([]);
  }

  quitarDeCola(i: number): void { this.cola.update(c => c.filter((_, j) => j !== i)); }
  vaciarCola(): void { this.cola.set([]); this.rechazados.set([]); }

  subir(): void {
    const archivos = [...this.cola()];
    if (!archivos.length || this.subiendoAhora()) return;
    const total = archivos.reduce((n, f) => n + f.size, 0) || 1;
    let enviados = 0;
    this.subiendoAhora.set(true);
    this.avance.set(0);
    this.resultados.set([]);
    from(archivos).pipe(
      concatMap(f => {
        this.subiendo.set(f.name);
        return this.api.subirMuestra(this.data.node.id, f).pipe(
          tap(ev => {
            if (ev.type === HttpEventType.UploadProgress) this.avance.set(Math.min(99, Math.round(100 * (enviados + (ev.loaded ?? 0)) / total)));
          }),
          filter((ev): ev is HttpResponse<Muestra> => ev.type === HttpEventType.Response),
          map(ev => ({ nombre: f.name, ref: ev.body ?? undefined }) as Resultado),
          catchError(err => of({ nombre: f.name, error: textoError(err, 'no se pudo subir') } as Resultado)),
          tap(() => { enviados += f.size; }),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: r => {
        this.resultados.update(l => [...l, r]);
        if (r.ref) {
          const ref = r.ref;
          this.cambio = true;
          this.lista.update(l => l.some(x => x.id === ref.id) ? l.map(x => x.id === ref.id ? ref : x) : [ref, ...l]);
          this.cola.update(c => c.filter(x => x.name !== r.nombre));
        }
      },
      complete: () => {
        this.subiendoAhora.set(false);
        this.subiendo.set(null);
        this.avance.set(100);
        this.anuncio.set(`${this.subidas().length} subida(s), ${this.fallidas().length} con problema.`);
      },
    });
  }

  ver(m: Muestra): void {
    this.dialog.open(VisorMuestra, { data: { muestra: m, tipo: this.data.node.name }, width: '1000px', maxWidth: '96vw', height: '88vh', maxHeight: '96vh' });
  }

  descargar(m: Muestra): void {
    this.api.contenidoMuestra(m.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: b => guardarComo(b, m.nombre.replace(/\.[^.]+$/, '') + '.pdf'),
      error: e => void Swal.fire('No se pudo descargar', textoError(e, 'Intenta de nuevo.'), 'error'),
    });
  }

  async quitar(m: Muestra): Promise<void> {
    const r = await Swal.fire({
      title: '¿Quitar esta referencia?',
      text: `«${m.etiqueta || m.nombre}» deja de usarse para reconocer el tipo. El archivo no se borra.`,
      icon: 'warning', showCancelButton: true, confirmButtonText: 'Sí, quitar', cancelButtonText: 'Cancelar',
    });
    if (!r.isConfirmed) return;
    this.api.quitarMuestra(m.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => { this.cambio = true; this.lista.update(l => l.filter(x => x.id !== m.id)); },
      error: e => void Swal.fire('No se pudo quitar', textoError(e, 'Intenta de nuevo.'), 'error'),
    });
  }

  cerrar(): void { this.dialogRef.close(this.cambio); }
}
