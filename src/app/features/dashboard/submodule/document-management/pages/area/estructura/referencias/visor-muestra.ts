import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

import { EstructuraService, Muestra } from '../estructura.service';
import { guardarComo } from './formatos-archivo';

/** Visor de una muestra: el PDF (`contenido`) o sus hojas en imagen (`hojas/{n}`), siempre con el token de la sesión. */
@Component({
  selector: 'app-visor-muestra',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, MatIconModule, MatProgressSpinnerModule],
  template: `
    <section class="visor">
      <header class="visor__cab">
        <mat-icon aria-hidden="true">picture_as_pdf</mat-icon>
        <div class="visor__titulo"><h2>{{ d.muestra.etiqueta || d.muestra.nombre }}</h2><p>Referencia de «{{ d.tipo }}» · {{ d.muestra.paginas }} {{ d.muestra.paginas === 1 ? 'hoja' : 'hojas' }}</p></div>
        <button mat-stroked-button type="button" (click)="descargar()"><mat-icon>download</mat-icon> Descargar</button>
        <button mat-icon-button type="button" mat-dialog-close aria-label="Cerrar el visor"><mat-icon>close</mat-icon></button>
      </header>
      <nav class="visor__pest" aria-label="Qué ver">
        <button type="button" [class.activa]="vista() === 'pdf'" (click)="vista.set('pdf')">Documento</button>
        <button type="button" [class.activa]="vista() === 'hojas'" (click)="verHojas()">Hojas</button>
      </nav>
      <div class="visor__cuerpo">
        @if (error()) { <p class="visor__vacio" role="alert">{{ error() }}</p> }
        @else if (vista() === 'pdf') {
          @if (pdf(); as url) { <iframe [src]="url" [title]="'Documento: ' + d.muestra.nombre"></iframe> }
          @else { <div class="visor__vacio"><mat-spinner diameter="28"></mat-spinner></div> }
        } @else {
          <div class="visor__hoja">
            @if (hoja(); as src) { <img [src]="src" [alt]="'Hoja ' + n()" /> }
            @else { <mat-spinner diameter="28"></mat-spinner> }
          </div>
          <div class="visor__pager">
            <button mat-icon-button type="button" (click)="ir(n() - 1)" [disabled]="n() <= 1" aria-label="Hoja anterior"><mat-icon>chevron_left</mat-icon></button>
            <span>Hoja {{ n() }} de {{ d.muestra.paginas }}</span>
            <button mat-icon-button type="button" (click)="ir(n() + 1)" [disabled]="n() >= d.muestra.paginas" aria-label="Hoja siguiente"><mat-icon>chevron_right</mat-icon></button>
          </div>
        }
      </div>
    </section>`,
  styles: [`
    :host { display: block; height: 100%; color: var(--text); background: var(--surface); }
    .visor { display: flex; flex-direction: column; height: 100%; min-width: 0; }
    .visor__cab { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem; padding: 0.8rem 1rem; border-bottom: 1px solid var(--border); }
    .visor__titulo { flex: 1 1 160px; min-width: 0; }
    h2 { margin: 0; font-size: 1rem; font-weight: 700; overflow-wrap: anywhere; }
    p { margin: 0; font-size: 12px; color: var(--muted); }
    .visor__pest { display: flex; gap: 0.25rem; padding: 0.4rem 1rem 0; border-bottom: 1px solid var(--border); }
    .visor__pest button { border: 0; border-bottom: 2px solid transparent; background: none; color: var(--muted); font: inherit; font-size: 13.5px; font-weight: 600; padding: 0.4rem 0.7rem; cursor: pointer; }
    .visor__pest .activa { color: var(--primary); border-bottom-color: var(--primary); }
    .visor__cuerpo { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--surface-2); }
    iframe { flex: 1; width: 100%; border: 0; }
    .visor__vacio { flex: 1; display: grid; place-items: center; padding: 2rem; font-size: 14px; color: var(--muted); text-align: center; }
    .visor__hoja { flex: 1; min-height: 0; overflow: auto; display: flex; justify-content: center; align-items: flex-start; padding: 0.75rem; }
    img { max-width: 100%; box-shadow: var(--shadow-sm); background: #fff; }
    .visor__pager { display: flex; justify-content: center; align-items: center; gap: 0.5rem; padding: 0.2rem; font-size: 13px; border-top: 1px solid var(--border); }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VisorMuestra implements OnInit {
  private readonly api = inject(EstructuraService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly destroyRef = inject(DestroyRef);
  readonly d = inject<{ muestra: Muestra; tipo: string }>(MAT_DIALOG_DATA);

  readonly vista = signal<'pdf' | 'hojas'>('pdf');
  readonly pdf = signal<SafeResourceUrl | null>(null);
  readonly hoja = signal<string | null>(null);
  readonly n = signal(1);
  readonly error = signal<string | null>(null);
  private blobPdf: Blob | null = null;
  private readonly urls: string[] = [];

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.urls.forEach(u => URL.revokeObjectURL(u)));
    this.api.contenidoMuestra(this.d.muestra.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: b => {
        this.blobPdf = b;
        const url = URL.createObjectURL(new Blob([b], { type: 'application/pdf' }));
        this.urls.push(url);
        this.pdf.set(this.sanitizer.bypassSecurityTrustResourceUrl(url));
      },
      error: () => this.error.set('No se pudo abrir el documento.'),
    });
  }

  verHojas(): void {
    this.vista.set('hojas');
    if (!this.hoja()) this.ir(this.n());
  }

  ir(n: number): void {
    if (n < 1 || n > this.d.muestra.paginas) return;
    this.n.set(n);
    this.hoja.set(null);
    this.api.hojaMuestra(this.d.muestra.id, n).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: b => { const u = URL.createObjectURL(b); this.urls.push(u); this.hoja.set(u); },
      error: () => this.error.set('No se pudo traer la hoja.'),
    });
  }

  descargar(): void {
    if (this.blobPdf) guardarComo(this.blobPdf, this.d.muestra.nombre.replace(/\.[^.]+$/, '') + '.pdf');
  }
}
