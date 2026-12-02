import { ChangeDetectionStrategy, Component, OnDestroy, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { NgxExtendedPdfViewerModule } from 'ngx-extended-pdf-viewer';
import { Observable, Subscription } from 'rxjs';

export interface VisorDocumentoDialogData {
  titulo: string;
  subtitulo?: string | null;
  /** Nombre con el que se guarda si el usuario pulsa «Descargar». */
  nombreArchivo?: string | null;
  /**
   * El binario. Es un Observable para que el visor se abra en el acto (con su indicador) y
   * el error —documento inexistente, archivo perdido en disco, sin sesión— se muestre dentro.
   */
  fuente: Observable<Blob>;
}

type Clase = 'pdf' | 'imagen' | 'otro';

/**
 * Visor de documentos de Confirmación de ingresos (cédula, ADRES, Documento EPS).
 *
 * <h3>Por qué no `window.open(blob:)`</h3>
 * Antes cada acción descargaba el binario y hacía `window.open(URL.createObjectURL(blob))`.
 * Eso fallaba en las tres plataformas: en el navegador, la ventana se abre DESPUÉS de una
 * petición asíncrona, ya sin el gesto del usuario, y el bloqueador de ventanas emergentes la
 * descarta sin aviso; en Electron, `setWindowOpenHandler` niega toda ventana nueva y `blob:` no
 * es una URL externa que pueda abrirse; en Android (Capacitor) el WebView no abre ventanas ni
 * pinta PDF en un iframe. Aquí el PDF se pinta con pdf.js (ngx-extended-pdf-viewer, el mismo
 * de la Mesa de ingesta), que funciona igual en los tres.
 *
 * Ojo: ngx-extended-pdf-viewer admite UN visor vivo a la vez. Quien abra este diálogo encima
 * de otro visor debe ocultar el suyo mientras tanto.
 */
@Component({
  selector: 'app-visor-documento-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatButtonModule, MatIconModule, MatProgressSpinnerModule, NgxExtendedPdfViewerModule],
  template: `
    <div class="vd-cab">
      <div class="vd-titulo">
        <mat-icon>description</mat-icon>
        <div>
          <strong>{{ data.titulo }}</strong>
          @if (data.subtitulo) { <span class="vd-sub">{{ data.subtitulo }}</span> }
        </div>
      </div>
      <div class="vd-acciones">
        <button mat-stroked-button type="button" (click)="descargar()" [disabled]="!blob()">
          <mat-icon>download</mat-icon> Descargar
        </button>
        <button mat-icon-button type="button" mat-dialog-close aria-label="Cerrar"><mat-icon>close</mat-icon></button>
      </div>
    </div>
    <div class="vd-cuerpo">
      @if (cargando()) {
        <div class="vd-estado"><mat-spinner diameter="36"></mat-spinner><span>Abriendo documento…</span></div>
      } @else if (error()) {
        <div class="vd-estado vd-error"><mat-icon>error_outline</mat-icon><span>{{ error() }}</span></div>
      } @else if (blob(); as b) {
        @if (clase() === 'pdf') {
          <ngx-extended-pdf-viewer [src]="b" [height]="'100%'" [zoom]="'page-width'" [language]="'es'"
            [showOpenFileButton]="false" [showDownloadButton]="false" [showPrintButton]="true"
            [showPresentationModeButton]="false" [showSidebarButton]="false" [showPropertiesButton]="false"
            [showTextEditor]="false" [showDrawEditor]="false" [showStampEditor]="false"
            [showHighlightEditor]="false" [showSpreadButton]="false" [showScrollingButtons]="false"
            [showHandToolButton]="false" [theme]="'light'" [backgroundColor]="'#f1f3f8'"
            (pdfLoadingFailed)="alFallarPdf()">
          </ngx-extended-pdf-viewer>
        } @else if (clase() === 'imagen' && urlImagen) {
          <img class="vd-imagen" [src]="urlImagen" [alt]="data.titulo">
        } @else {
          <div class="vd-estado"><mat-icon>insert_drive_file</mat-icon>
            <span>Este formato ({{ b.type || 'desconocido' }}) no se puede previsualizar. Usa «Descargar».</span></div>
        }
      }
    </div>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; height: min(90vh, 1000px); background: var(--surface); color: var(--text); }
    .vd-cab { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 10px 16px; border-bottom: 1px solid var(--border); }
    .vd-titulo { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .vd-titulo strong { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .vd-sub { display: block; font-size: 12px; color: var(--text-faint); }
    .vd-acciones { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .vd-cuerpo { flex: 1; min-height: 0; background: var(--surface-3); overflow: auto; }
    .vd-imagen { display: block; max-width: 100%; max-height: 100%; margin: 0 auto; object-fit: contain; }
    .vd-estado { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: var(--text-faint); padding: 24px; text-align: center; }
    .vd-error { color: var(--danger); }
    @media (max-width: 640px) { .vd-acciones button[mat-stroked-button] { padding: 0 8px; } }
  `],
})
export class VisorDocumentoDialogComponent implements OnDestroy {
  readonly data = inject<VisorDocumentoDialogData>(MAT_DIALOG_DATA);

  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly blob = signal<Blob | null>(null);
  readonly clase = signal<Clase>('otro');
  /** Solo para imágenes; el PDF se le pasa a pdf.js como Blob, sin URL intermedia. */
  urlImagen: string | null = null;
  private sub: Subscription;

  constructor() {
    this.sub = this.data.fuente.subscribe({
      next: b => {
        const clase = VisorDocumentoDialogComponent.claseDe(b.type, this.data.nombreArchivo);
        if (clase === 'imagen') this.urlImagen = URL.createObjectURL(b);
        this.clase.set(clase);
        this.blob.set(b);
        this.cargando.set(false);
      },
      error: async e => {
        this.error.set(await VisorDocumentoDialogComponent.mensajeError(e));
        this.cargando.set(false);
      },
    });
  }

  alFallarPdf(): void {
    this.error.set('El archivo llegó, pero no es un PDF válido. Usa «Descargar» para revisarlo.');
  }

  descargar(): void {
    const b = this.blob();
    if (!b) return;
    const u = URL.createObjectURL(b);
    const a = document.createElement('a');
    a.href = u;
    a.download = this.data.nombreArchivo || 'documento';
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  }

  ngOnDestroy(): void {
    this.sub.unsubscribe();
    if (this.urlImagen) URL.revokeObjectURL(this.urlImagen);
  }

  /** PDF / imagen según el mime real del blob (el de la metadata a veces viene vacío). */
  static claseDe(mime: string | null | undefined, nombre?: string | null): Clase {
    const m = (mime || '').toLowerCase();
    const n = (nombre || '').toLowerCase();
    if (m.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp)$/.test(n)) return 'imagen';
    if (m.includes('pdf') || n.endsWith('.pdf')) return 'pdf';
    return 'otro';
  }

  /**
   * Mensaje legible del error. Las peticiones piden blob, así que el JSON del cuerpo llega
   * como Blob; se lee para no tapar la causa (p. ej. ms-documents responde 500
   * «archivo en disco no existe» cuando el registro está pero el binario se perdió).
   */
  static async mensajeError(e: unknown): Promise<string> {
    if (e instanceof Error && !(e as { status?: number }).status) return e.message;
    const err = e as { status?: number; error?: unknown };
    let detalle = '';
    try {
      const cuerpo = err?.error;
      const texto = cuerpo instanceof Blob ? await cuerpo.text() : typeof cuerpo === 'string' ? cuerpo : '';
      if (texto) detalle = String(JSON.parse(texto)?.error ?? '');
    } catch { /* cuerpo no JSON: se queda el mensaje por código */ }
    if (/archivo en disco no existe/i.test(detalle)) {
      return 'El documento está registrado, pero su archivo no está en el servidor. Hay que volver a cargarlo.';
    }
    switch (err?.status) {
      case 0: return 'Sin conexión con el servidor.';
      case 401: return 'Tu sesión venció: vuelve a ingresar.';
      case 403: return 'No tienes permiso para ver este documento.';
      case 404: return 'El documento no existe en el servidor.';
      default: return `No se pudo abrir el documento (HTTP ${err?.status ?? '?'})${detalle ? ': ' + detalle : ''}.`;
    }
  }
}
