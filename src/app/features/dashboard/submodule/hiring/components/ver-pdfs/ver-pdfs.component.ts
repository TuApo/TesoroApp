import {
  Component,
  Inject,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  OnDestroy,
  OnInit,
} from '@angular/core';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Subscription } from 'rxjs';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatDividerModule } from '@angular/material/divider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DomSanitizer, SafeResourceUrl, SafeUrl } from '@angular/platform-browser';
import { trigger, style, transition, animate } from '@angular/animations';

import { environment } from '@/environments/environment';

export interface ViewerDocument {
  id: number;
  title: string;
  type_name?: string;
  file_url: string;
  /**
   * Tipo MIME real, cuando quien abre el visor lo sabe.
   *
   * Es lo unico fiable: `file_url` puede ser un `blob:` (sin extension) o una
   * ruta de la API como `/api/v1/documents/123/download?versionId=456`, que
   * tampoco termina en `.pdf`. Sin esto, esos documentos —que son casi todos—
   * caian en "Vista previa no disponible" aunque fueran PDF.
   */
  mime?: string;
  /**
   * Nombre original del archivo (`original_filename` de ms-documents). Se usa
   * para descargar con su nombre y como pista de extension cuando no hay MIME.
   */
  filename?: string;
}

export interface VerPdfsData {
  title: string;
  documents: ViewerDocument[];
}

/** Ruta de descarga de ms-documents detras del gateway: exige el JWT. */
const RUTA_DOCUMENTOS_API = '/api/v1/documents/';

/** Tipos que no dicen nada: con ellos se decide por la extension. */
const MIMES_GENERICOS = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

/** Extension para el nombre de descarga cuando el titulo no la trae. */
const EXT_POR_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-excel': 'xls',
  'text/csv': 'csv',
  'application/zip': 'zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/msword': 'doc',
};

const API_BASE = (environment.apiUrl || '').replace(/\/+$/, '');

/**
 * URL absoluta de la API para un `file_url`, o `null` si NO es de la API.
 *
 * `/api/v1/documents/{id}/download` exige el JWT en la cabecera y el gateway
 * responde 401 sin el: un `<iframe>`, un `<img>`, `window.open` o un `fetch`
 * no lo mandan. Esas se bajan con HttpClient (el interceptor pone el token).
 * Los `blob:`/`data:` (los arma quien abre el visor, p. ej. el pipeline) y el
 * `/media` publico heredado siguen yendo directo, como siempre.
 */
export function urlDocumentoApi(fileUrl: string | null | undefined): string | null {
  const u = (fileUrl ?? '').trim();
  if (!u || /^(blob:|data:)/i.test(u)) return null;

  if (API_BASE && u.startsWith(`${API_BASE}/`)) {
    // El /media de Django era publico (sin CORS para XHR): se deja directo.
    return u.slice(API_BASE.length).startsWith('/media/') ? null : u;
  }

  // Relativa (`/api/v1/documents/..`) o con otro host: va por el gateway.
  const i = u.indexOf(RUTA_DOCUMENTOS_API);
  if (i >= 0 && API_BASE) return `${API_BASE}${u.slice(i)}`;
  return null;
}

/** Lo descargado de la API para el documento seleccionado. */
interface DocumentoCargado {
  doc: ViewerDocument;
  /** Blob ya con el tipo efectivo (un PDF servido como octet-stream se re-tipa). */
  blob: Blob;
  /** `blob:` que pinta el iframe / la imagen. Se libera al cambiar o cerrar. */
  url: string;
}

@Component({
  selector: 'app-ver-pdfs',
  standalone: true,
  imports: [
    MatDialogModule,
    MatButtonModule,
    MatIconModule,
    MatListModule,
    MatDividerModule,
    MatTooltipModule
],
  templateUrl: './ver-pdfs.component.html',
  styleUrls: ['./ver-pdfs.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('dialogFade', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(8px)' }),
        animate(
          '180ms ease-out',
          style({ opacity: 1, transform: 'translateY(0)' }),
        ),
      ]),
      transition(':leave', [
        animate(
          '150ms ease-in',
          style({ opacity: 0, transform: 'translateY(6px)' }),
        ),
      ]),
    ]),
  ],
})
export class VerPdfsComponent implements OnInit, OnDestroy {
  selectedIndex = 0;

  /** URL segura que se bindea al iframe */
  currentSafeUrl: SafeResourceUrl | null = null;

  /** `blob:` de la imagen seleccionada cuando viene de la API (con token). */
  currentImageUrl: SafeUrl | null = null;

  /** Estado de carga para mostrar el loader */
  loading = false;

  /** Mensaje de error de la descarga del documento seleccionado. */
  loadError: string | null = null;

  /** Documento de la API ya bajado (solo el seleccionado: carga perezosa). */
  private cargado: DocumentoCargado | null = null;

  /** Descarga en vuelo del seleccionado; se cancela al cambiar de documento. */
  private descarga: Subscription | null = null;

  constructor(
    @Inject(MAT_DIALOG_DATA) public data: VerPdfsData,
    private readonly dialogRef: MatDialogRef<VerPdfsComponent>,
    private readonly sanitizer: DomSanitizer,
    private readonly http: HttpClient,
    private readonly cdr: ChangeDetectorRef,
  ) {}

  // ---------------------------------------------------------------------------
  // LIFECYCLE
  // ---------------------------------------------------------------------------

  ngOnInit(): void {
    if (this.hasDocuments) this.mostrarSeleccionado();
  }

  /** Cubre tambien el cierre por Escape o clic fuera, no solo `close()`. */
  ngOnDestroy(): void {
    this.liberarActual();
  }

  // ---------------------------------------------------------------------------
  // GETTERS
  // ---------------------------------------------------------------------------

  get hasDocuments(): boolean {
    return Array.isArray(this.data?.documents) && this.data.documents.length > 0;
  }

  get selectedDoc(): ViewerDocument | null {
    if (!this.hasDocuments) return null;
    return this.data.documents[this.selectedIndex] ?? null;
  }

  // ---------------------------------------------------------------------------
  // SELECCIÓN / CIERRE
  // ---------------------------------------------------------------------------

  selectDoc(index: number): void {
    if (index === this.selectedIndex) return;

    this.selectedIndex = index;
    this.mostrarSeleccionado();
  }

  close(): void {
    this.dialogRef.close();
  }

  /** Vuelve a pedir el documento seleccionado tras un error. */
  retry(): void {
    this.mostrarSeleccionado();
  }

  // ---------------------------------------------------------------------------
  // HELPERS DE TIPO
  // ---------------------------------------------------------------------------

  /**
   * Texto sobre el que se adivina la extension.
   *
   * Se mira el TITULO y el nombre original ademas de la URL: el titulo del
   * expediente suele traer el nombre real del archivo
   * ("EXAMENES_MEDICOS_....pdf"), mientras que la URL de descarga y los
   * `blob:` no tienen extension ninguna.
   */
  private nombreParaTipo(doc: ViewerDocument | null): string {
    return `${doc?.title ?? ''} ${doc?.filename ?? ''} ${doc?.file_url ?? ''}`.toLowerCase();
  }

  private tieneExtension(doc: ViewerDocument | null, exts: string[]): boolean {
    const s = this.nombreParaTipo(doc);
    return exts.some((e) => s.includes(e));
  }

  /**
   * MIME util del documento: el que mando quien abrio el visor o, si no lo
   * mando, el `Content-Type` con que llego de la API. `''` si ninguno dice nada
   * (vacio u octet-stream): entonces se decide por la extension.
   *
   * El "octet-stream ⇒ mirar la extension" es solo para los de la API, porque
   * ahi el blob se re-tipa y el iframe lo muestra. A un `blob:` ajeno no se le
   * puede cambiar el tipo: se deja como estaba (octet-stream ⇒ sin vista previa).
   */
  private mimeDe(doc: ViewerDocument | null): string {
    const declarado = (doc?.mime ?? '').toLowerCase().split(';')[0].trim();
    if (!MIMES_GENERICOS.has(declarado)) return declarado;
    if (!this.urlApi(doc)) return declarado;
    if (doc && this.cargado?.doc === doc) {
      const llegado = (this.cargado.blob.type || '').toLowerCase().split(';')[0].trim();
      if (!MIMES_GENERICOS.has(llegado)) return llegado;
    }
    return '';
  }

  isPdf(doc: ViewerDocument | null): boolean {
    if (!doc?.file_url) return false;
    const m = this.mimeDe(doc);
    if (m) return m.includes('pdf');
    return this.tieneExtension(doc, ['.pdf']);
  }

  isExcel(doc: ViewerDocument | null): boolean {
    if (!doc?.file_url) return false;
    const m = this.mimeDe(doc);
    if (m) return m.includes('spreadsheet') || m.includes('excel');
    return this.tieneExtension(doc, ['.xlsx', '.xls']);
  }

  isImage(doc: ViewerDocument | null): boolean {
    if (!doc?.file_url) return false;
    const m = this.mimeDe(doc);
    if (m) return m.startsWith('image/');
    return this.tieneExtension(doc, ['.png', '.jpg', '.jpeg', '.gif', '.webp']);
  }

  getChipLabel(doc: ViewerDocument): string {
    if (this.isPdf(doc)) return 'PDF';
    if (this.isExcel(doc)) return 'Excel';
    if (this.isImage(doc)) return 'Imagen';
    return doc.type_name || 'Documento';
  }

  getIcon(doc: ViewerDocument): string {
    if (this.isPdf(doc)) return 'picture_as_pdf';
    if (this.isExcel(doc)) return 'table_chart';
    if (this.isImage(doc)) return 'image';
    return 'description';
  }

  /** `src` del `<img>`: el `blob:` descargado si es de la API, si no la URL tal cual. */
  imageSrc(doc: ViewerDocument): SafeUrl | string | null {
    if (this.urlApi(doc)) return this.cargado?.doc === doc ? this.currentImageUrl : null;
    return doc.file_url;
  }

  // ---------------------------------------------------------------------------
  // URLs DE LA API (protegidas con JWT)
  // ---------------------------------------------------------------------------

  /** Ver `urlDocumentoApi`. */
  private urlApi(doc: ViewerDocument | null): string | null {
    return urlDocumentoApi(doc?.file_url);
  }

  // ---------------------------------------------------------------------------
  // CARGA DEL DOCUMENTO SELECCIONADO
  // ---------------------------------------------------------------------------

  private resetCurrentPreviewState(): void {
    this.currentSafeUrl = null;
    this.currentImageUrl = null;
    this.loadError = null;
    this.loading = false;
  }

  /** Cancela la descarga en vuelo y suelta el `blob:` del documento anterior. */
  private liberarActual(): void {
    this.descarga?.unsubscribe();
    this.descarga = null;
    if (this.cargado) {
      URL.revokeObjectURL(this.cargado.url);
      this.cargado = null;
    }
  }

  private mostrarSeleccionado(): void {
    this.liberarActual();
    this.resetCurrentPreviewState();

    const doc = this.selectedDoc;
    if (!doc) return;

    if (this.urlApi(doc)) {
      this.cargarDesdeApi(doc);
    } else if (this.isPdf(doc)) {
      this.loadPdfPreview(doc);
    }
    this.cdr.markForCheck();
  }

  /** Documento fuera de la API (`blob:`, media heredado): directo al iframe. */
  private loadPdfPreview(doc: ViewerDocument | null): void {
    if (!doc || !this.isPdf(doc)) return;

    // mostramos loader mientras el iframe termina de cargar
    this.loading = true;
    this.currentSafeUrl =
      this.sanitizer.bypassSecurityTrustResourceUrl(doc.file_url);
  }

  /**
   * Baja con token SOLO el documento seleccionado y lo sirve como `blob:`.
   *
   * El blob se re-tipa con el tipo efectivo: si el servidor lo manda como
   * octet-stream, el iframe lo descargaria en vez de mostrarlo.
   */
  private cargarDesdeApi(doc: ViewerDocument): void {
    const url = this.urlApi(doc);
    if (!url) return;

    this.loading = true;
    let llego = false;

    this.descarga = this.http.get(url, { responseType: 'blob' }).subscribe({
      next: (blob) => {
        llego = true;
        if (this.selectedDoc !== doc) return;

        if (!blob || blob.size === 0) {
          this.loading = false;
          this.loadError = 'El documento está vacío en el almacenamiento.';
          this.cdr.markForCheck();
          return;
        }

        // Se guarda primero con el tipo del servidor para que `mimeDe` lo vea.
        this.cargado = { doc, blob, url: '' };
        const tipo = this.tipoParaBlob(doc);
        const tipado = tipo && tipo !== blob.type ? new Blob([blob], { type: tipo }) : blob;
        const objectUrl = URL.createObjectURL(tipado);
        this.cargado = { doc, blob: tipado, url: objectUrl };

        if (this.isPdf(doc)) {
          this.currentSafeUrl = this.sanitizer.bypassSecurityTrustResourceUrl(objectUrl);
        } else if (this.isImage(doc)) {
          this.currentImageUrl = this.sanitizer.bypassSecurityTrustUrl(objectUrl);
        }
        // Lo lento (la red) ya paso; el iframe de un blob pinta enseguida.
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: (err: unknown) => {
        if (this.selectedDoc !== doc) return;
        this.loading = false;
        this.loadError = this.mensajeError(err);
        this.cdr.markForCheck();
      },
      // El interceptor corta sin emitir (EMPTY) cuando no hay sesion.
      complete: () => {
        if (llego || this.selectedDoc !== doc) return;
        this.loading = false;
        this.loadError = 'No hay sesión activa. Vuelve a iniciar sesión para ver el documento.';
        this.cdr.markForCheck();
      },
    });
  }

  /**
   * Tipo con que se crea el `blob:`; `''` = dejar el que trajo. Un PDF va
   * siempre como `application/pdf` (no `x-pdf` ni octet-stream): es lo que hace
   * que el iframe lo muestre con el visor en vez de descargarlo.
   */
  private tipoParaBlob(doc: ViewerDocument): string {
    if (this.isPdf(doc)) return 'application/pdf';
    return this.mimeDe(doc);
  }

  private mensajeError(err: unknown): string {
    const status = err instanceof HttpErrorResponse ? err.status : (err as any)?.status;
    switch (status) {
      case 401:
        return 'La sesión no autorizó la descarga (401). Vuelve a iniciar sesión.';
      case 403:
        return 'No tienes permiso para ver este documento.';
      case 404:
        return 'El archivo ya no existe en el almacenamiento.';
      case 0:
        return 'No se pudo conectar con el servidor para bajar el documento.';
      default:
        return 'No se pudo cargar el documento.';
    }
  }

  /** Se llama cuando el iframe termina de cargar el PDF */
  onIframeLoaded(): void {
    this.loading = false;
  }

  // ---------------------------------------------------------------------------
  // ACCIONES (ABRIR / DESCARGAR)
  // ---------------------------------------------------------------------------

  async openInNewTab(doc: ViewerDocument | null): Promise<void> {
    if (!doc?.file_url) return;
    if (!this.urlApi(doc)) {
      window.open(doc.file_url, '_blank', 'noreferrer');
      return;
    }

    // Si ya esta bajado se abre en la misma vuelta del clic (sin `await`), para
    // que el bloqueador de ventanas emergentes no lo frene.
    const blob = this.cargado?.doc === doc ? this.cargado.blob : await this.blobDe(doc);
    if (!blob) return;

    // Solo se abren en pestaña los tipos que el navegador muestra sin ejecutar
    // nada (PDF e imagenes raster). Un `blob:` hereda el origen de la app: un
    // HTML o un SVG abierto asi correria con nuestra sesion. Lo demas (Excel,
    // Word…) se descarga con su nombre, que es lo que haria la pestaña.
    const tipo = (blob.type || '').toLowerCase();
    const mostrable =
      tipo === 'application/pdf' || (tipo.startsWith('image/') && !tipo.includes('svg'));
    if (!mostrable) {
      this.guardarBlob(blob, this.nombreDescarga(doc, blob));
      return;
    }
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noreferrer');
    // La pestaña ya leyo el blob; se suelta despues para no retenerlo en memoria.
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  }

  async download(doc: ViewerDocument | null): Promise<void> {
    if (!doc?.file_url) return;
    if (!this.urlApi(doc)) {
      window.open(doc.file_url, '_blank', 'noreferrer');
      return;
    }

    const blob = await this.blobDe(doc);
    if (!blob) return;
    this.guardarBlob(blob, this.nombreDescarga(doc, blob));
  }

  /**
   * Blob del documento de la API: el ya cargado si es el seleccionado o, si
   * aun no llego (o fallo), se pide de nuevo con token.
   */
  private async blobDe(doc: ViewerDocument): Promise<Blob | null> {
    if (this.cargado?.doc === doc) return this.cargado.blob;

    const url = this.urlApi(doc);
    if (!url) return null;
    return new Promise<Blob | null>((resolve) => {
      let llego = false;
      this.http.get(url, { responseType: 'blob' }).subscribe({
        next: (blob) => {
          llego = true;
          const tipo = this.tipoParaBlob(doc);
          resolve(tipo && tipo !== blob.type ? new Blob([blob], { type: tipo }) : blob);
        },
        error: (err: unknown) => {
          this.loadError = this.mensajeError(err);
          this.cdr.markForCheck();
          resolve(null);
        },
        complete: () => {
          if (!llego) resolve(null);
        },
      });
    });
  }

  /** Descarga con `<a download>`: el nombre original si lo hay. */
  private guardarBlob(blob: Blob, nombre: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    // Revocar en la misma vuelta puede cancelar la descarga.
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  private nombreDescarga(doc: ViewerDocument, blob: Blob): string {
    const base = String(doc.filename || doc.title || 'documento')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .trim() || 'documento';
    if (/\.[a-z0-9]{2,5}$/i.test(base)) return base;
    const tipo = (blob.type || '').toLowerCase().split(';')[0].trim();
    const ext = EXT_POR_MIME[tipo];
    return ext ? `${base}.${ext}` : base;
  }
}
