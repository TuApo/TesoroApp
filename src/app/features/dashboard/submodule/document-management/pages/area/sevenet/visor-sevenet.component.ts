import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Subscription } from 'rxjs';

import { DocViewerService } from '@/app/shared/services/doc-viewer/doc-viewer.service';
import { SevenetService } from './sevenet.service';

/** Teléfonos y tabletas no pintan un PDF dentro de un iframe (Android WebView, Chrome móvil): allí se dibujan las hojas. */
function prefiereHojas(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

/**
 * PDF de Sevenet en vivo: se lee del servidor de Sevenet en el momento (ms-sevenet lo toma de
 * /mnt/sevenet y deja la apertura en `sv_acceso`). TuApo no guarda copia.
 */
@Component({
  selector: 'app-visor-sevenet',
  standalone: true,
  imports: [MatButtonModule, MatIconModule, MatProgressSpinnerModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="vs">
      <div class="vs__vivo" role="note">
        <mat-icon fontSet="material-symbols-outlined" aria-hidden="true">cloud_sync</mat-icon>
        <span><strong>En vivo desde Sevenet.</strong> El archivo se lee ahora del servidor de Sevenet; TuApo no guarda copia y la consulta queda registrada.</span>
      </div>
      <div class="vs__barra">
        <span class="vs__nombre" [attr.title]="nombre()">{{ nombre() || 'Documento' }}</span>
        @if (blob()) {
          <button mat-button type="button" (click)="alternarVista()">
            <mat-icon>{{ vista() === 'pdf' ? 'view_agenda' : 'picture_as_pdf' }}</mat-icon>{{ vista() === 'pdf' ? 'Ver por hojas' : 'Ver PDF' }}</button>
        }
        <button mat-button type="button" [disabled]="idArchivo() == null" (click)="pestana()"><mat-icon>open_in_new</mat-icon>Pestaña nueva</button>
      </div>
      <div class="vs__cuerpo">
        @if (idArchivo() == null) {
          <p class="vs__vacio">Elige un documento para verlo.</p>
        } @else if (error(); as e) {
          <div class="vs__vacio" role="alert">
            <p>{{ e }}</p>
            <button mat-stroked-button type="button" (click)="recargar()"><mat-icon>refresh</mat-icon>Reintentar</button>
          </div>
        } @else if (!blob()) {
          <div class="vs__vacio"><mat-spinner diameter="28" /><p>Trayendo el documento desde Sevenet…</p></div>
        } @else if (vista() === 'pdf') {
          @if (pdf(); as u) { <iframe [src]="u" [title]="'Documento de Sevenet: ' + (nombre() || '')"></iframe> }
        } @else {
          <div class="vs__hojas">
            @if (hojaUrl(); as src) { <img [src]="src" [alt]="'Hoja ' + hoja()" /> }
            @else if (errorHoja()) { <p class="vs__vacio">No se pudo dibujar esta hoja. Prueba «Pestaña nueva».</p> }
            @else { <div class="vs__vacio"><mat-spinner diameter="28" /></div> }
          </div>
          <div class="vs__pager">
            <button mat-icon-button type="button" aria-label="Hoja anterior" [disabled]="hoja() <= 1" (click)="irHoja(hoja() - 1)"><mat-icon>chevron_left</mat-icon></button>
            <span>Hoja {{ hoja() }} de {{ paginas() || '…' }}</span>
            <button mat-icon-button type="button" aria-label="Hoja siguiente" [disabled]="hoja() >= paginas()" (click)="irHoja(hoja() + 1)"><mat-icon>chevron_right</mat-icon></button>
          </div>
        }
      </div>
    </section>`,
  styles: [`
    :host { display: block; min-width: 0; }
    .vs { display: flex; flex-direction: column; height: 100%; min-height: 0; border: 1px solid var(--border); border-radius: var(--r-md, 14px);
      background: var(--surface); overflow: hidden; }
    .vs__vivo { display: flex; gap: 8px; align-items: flex-start; padding: 8px 12px; font-size: 12.5px; line-height: 1.35;
      background: var(--violet-bg); color: var(--violet-fg); border-bottom: 1px solid var(--violet-border); }
    .vs__vivo mat-icon { flex: none; width: 18px; height: 18px; font-size: 18px; }
    .vs__barra { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 4px 8px 4px 12px; border-bottom: 1px solid var(--border); }
    .vs__barra button { min-height: 36px !important; }
    .vs__nombre { flex: 1 1 160px; min-width: 0; font-size: 13px; font-weight: 700; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .vs__cuerpo { flex: 1; min-height: 360px; display: flex; flex-direction: column; background: var(--surface-2); }
    iframe { flex: 1; width: 100%; min-height: 360px; border: 0; background: #fff; }
    .vs__vacio { flex: 1; display: flex; flex-direction: column; gap: 10px; align-items: center; justify-content: center; padding: 2rem 1rem;
      margin: 0; color: var(--muted); font-size: 13.5px; text-align: center; }
    .vs__vacio p { margin: 0; }
    .vs__hojas { flex: 1; min-height: 0; overflow: auto; display: flex; justify-content: center; align-items: flex-start; padding: 10px; }
    .vs__hojas img { display: block; max-width: 100%; height: auto; background: #fff; box-shadow: var(--shadow-sm); }
    .vs__pager { display: flex; justify-content: center; align-items: center; gap: 6px; padding: 2px; font-size: 13px; color: var(--text);
      border-top: 1px solid var(--border); }
  `],
})
export class VisorSevenetComponent {
  private readonly http = inject(HttpClient);
  private readonly api = inject(SevenetService);
  private readonly viewer = inject(DocViewerService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly idArchivo = input<number | null>(null);
  readonly nombre = input<string | null>(null);

  readonly blob = signal<Blob | null>(null);
  readonly error = signal<string | null>(null);
  readonly vista = signal<'pdf' | 'hojas'>(prefiereHojas() ? 'hojas' : 'pdf');
  readonly hoja = signal(1);
  readonly paginas = signal(0);
  readonly hojaUrl = signal<string | null>(null);
  readonly errorHoja = signal(false);
  private readonly urlPdf = signal<string | null>(null);
  readonly pdf = computed<SafeResourceUrl | null>(() => {
    const u = this.urlPdf();
    return u ? this.sanitizer.bypassSecurityTrustResourceUrl(u) : null;
  });

  private peticion?: Subscription;
  private documentoPdf: { numPages: number; getPage(n: number): Promise<any>; destroy(): Promise<void> } | null = null;
  private dibujo = 0;

  constructor() {
    effect(() => {
      const id = this.idArchivo();
      untracked(() => this.cargar(id));
    });
    inject(DestroyRef).onDestroy(() => { this.peticion?.unsubscribe(); this.liberar(); });
  }

  recargar(): void { this.cargar(this.idArchivo()); }

  pestana(): void {
    const id = this.idArchivo();
    if (id != null) void this.viewer.openInNewTab(this.api.urlArchivo(id));
  }

  alternarVista(): void {
    this.vista.update(v => (v === 'pdf' ? 'hojas' : 'pdf'));
    if (this.vista() === 'hojas') void this.irHoja(this.hoja());
  }

  async irHoja(n: number): Promise<void> {
    const b = this.blob();
    if (!b) return;
    const turno = ++this.dibujo;
    this.errorHoja.set(false);
    this.soltarHoja();
    try {
      const doc = await this.abrirPdf(b);
      if (turno !== this.dibujo) return;
      const k = Math.min(Math.max(n, 1), doc.numPages);
      this.paginas.set(doc.numPages);
      this.hoja.set(k);
      const pagina = await doc.getPage(k);
      const ancho = pagina.getViewport({ scale: 1 }).width;
      const viewport = pagina.getViewport({ scale: Math.min(2, 1100 / ancho) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await pagina.render({ canvas, viewport }).promise;
      if (turno !== this.dibujo) return;
      this.hojaUrl.set(canvas.toDataURL('image/jpeg', 0.85));
    } catch {
      if (turno === this.dibujo) this.errorHoja.set(true);
    }
  }

  private cargar(id: number | null): void {
    this.peticion?.unsubscribe();
    this.liberar();
    this.error.set(null);
    if (id == null) return;
    this.peticion = this.http.get(this.api.urlArchivo(id), { responseType: 'blob' }).subscribe({
      next: b => {
        const pdf = new Blob([b], { type: 'application/pdf' });
        this.blob.set(pdf);
        this.urlPdf.set(URL.createObjectURL(pdf));
        if (this.vista() === 'hojas') void this.irHoja(1);
      },
      error: e => this.error.set(
        e?.status === 403 ? 'No tienes permiso para abrir documentos de Sevenet.'
          : e?.status === 404 ? 'Sevenet no encontró el archivo de este documento.'
            : 'No se pudo leer el documento en Sevenet. Puede que el servidor de Sevenet no esté respondiendo.'),
    });
  }

  private async abrirPdf(b: Blob): Promise<NonNullable<VisorSevenetComponent['documentoPdf']>> {
    if (this.documentoPdf) return this.documentoPdf;
    const pdfjs = await import('pdfjs-dist');
    if (!pdfjs.GlobalWorkerOptions.workerPort) {
      pdfjs.GlobalWorkerOptions.workerPort = new Worker(
        // Ruta relativa: el bundler de workers no resuelve especificadores de paquete.
        new URL('../../../../../../../../../node_modules/pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url),
        { type: 'module' },
      );
    }
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await b.arrayBuffer()) }).promise;
    this.documentoPdf = doc as unknown as NonNullable<VisorSevenetComponent['documentoPdf']>;
    return this.documentoPdf;
  }

  private soltarHoja(): void { this.hojaUrl.set(null); }

  private liberar(): void {
    this.dibujo++;
    const u = this.urlPdf();
    if (u) URL.revokeObjectURL(u);
    this.urlPdf.set(null);
    this.blob.set(null);
    this.soltarHoja();
    this.hoja.set(1);
    this.paginas.set(0);
    void this.documentoPdf?.destroy();
    this.documentoPdf = null;
  }
}
