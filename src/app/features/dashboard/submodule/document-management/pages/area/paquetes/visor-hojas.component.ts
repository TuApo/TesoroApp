import { ChangeDetectionStrategy, Component, OnDestroy, effect, inject, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';

import { PaquetesService } from './paquetes.service';

/** Ve las hojas de un archivo una a una; se pide solo la hoja que se mira, no el PDF entero. */
@Component({
  selector: 'app-area-visor-hojas',
  standalone: true,
  imports: [MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="vh">
      <div class="vh__barra">
        <button mat-icon-button type="button" aria-label="Hoja anterior" [disabled]="hoja() <= 1" (click)="ir(hoja() - 1)"><mat-icon>chevron_left</mat-icon></button>
        <span>Hoja {{ hoja() }} de {{ paginas() }}</span>
        <button mat-icon-button type="button" aria-label="Hoja siguiente" [disabled]="hoja() >= paginas()" (click)="ir(hoja() + 1)"><mat-icon>chevron_right</mat-icon></button>
        <button mat-stroked-button type="button" [disabled]="hoja() <= 1" (click)="cortar.emit(hoja())"><mat-icon>content_cut</mat-icon>Empieza otro documento aquí</button>
      </div>
      @if (error()) { <p class="vh__aviso" role="alert">No se pudo dibujar esta hoja.</p> }
      @else if (url(); as u) { <img class="vh__img" [src]="u" [alt]="'Hoja ' + hoja()" /> }
      @else { <p class="vh__aviso">Cargando hoja…</p> }
    </div>`,
  styles: [`
    .vh { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .vh__barra { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; color: var(--text); }
    .vh__img { display: block; width: 100%; height: auto; border: 1px solid var(--border); border-radius: 4px; background: #fff; }
    .vh__aviso { margin: 0; padding: 40px 8px; text-align: center; color: var(--muted); }
  `],
})
export class VisorHojasComponent implements OnDestroy {
  private readonly api = inject(PaquetesService);

  readonly archivoId = input.required<number>();
  readonly paginas = input.required<number>();
  /** Hoja a la que debe saltar desde fuera. */
  readonly irA = input<number | null>(null);
  readonly cortar = output<number>();

  readonly hoja = signal(1);
  readonly url = signal<string | null>(null);
  readonly error = signal(false);
  private peticion?: Subscription;

  constructor() {
    effect(() => { const n = this.irA(); if (n != null) this.hoja.set(n); }, { allowSignalWrites: true });
    effect(() => this.pintar(this.archivoId(), this.hoja()), { allowSignalWrites: true });
  }

  ir(n: number): void { this.hoja.set(Math.min(Math.max(n, 1), this.paginas())); }

  private pintar(archivo: number, n: number): void {
    this.peticion?.unsubscribe();
    this.liberar();
    this.error.set(false);
    this.peticion = this.api.hoja(archivo, n, 110).subscribe({
      next: b => this.url.set(URL.createObjectURL(b)),
      error: () => this.error.set(true),
    });
  }

  private liberar(): void {
    const u = this.url();
    if (u) URL.revokeObjectURL(u);
    this.url.set(null);
  }

  ngOnDestroy(): void {
    this.peticion?.unsubscribe();
    this.liberar();
  }
}
