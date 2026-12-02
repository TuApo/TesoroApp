import { Directive, ElementRef, EventEmitter, HostBinding, HostListener, Input, OnDestroy, Output, inject } from '@angular/core';

/**
 * Convierte un elemento en zona de archivos: además del clic en su «Subir», acepta
 *  - ARRASTRAR Y SOLTAR archivos encima (con la clase `zona-archivos--sobre` mientras se arrastra), y
 *  - PEGAR con Ctrl+V (pantallazos, imágenes o archivos copiados) cuando la zona tiene el foco o
 *    el ratón está encima.
 *
 * El pegado se escucha en `document` porque una tarjeta sin campo de texto nunca recibe el evento
 * `paste` por sí sola. Si hay varias zonas, gana la que está bajo el ratón; si ninguna, la que
 * tiene el foco. Un pegado de solo texto no se toca (sigue llegando al campo donde se escribe).
 *
 * Uso: `<div appZonaArchivos tabindex="0" (archivos)="subir($event)" [zonaDeshabilitada]="ocupado">`.
 */
@Directive({
  selector: '[appZonaArchivos]',
  standalone: true,
})
export class ZonaArchivosDirective implements OnDestroy {
  /** La zona bajo el ratón (solo una a la vez en toda la app). */
  private static bajoRaton: ZonaArchivosDirective | null = null;

  @Input() zonaDeshabilitada = false;
  /** Archivos soltados o pegados (los pantallazos ya renombrados con fecha y hora). */
  @Output() archivos = new EventEmitter<File[]>();
  /** true mientras se arrastran archivos encima (para pintar un aviso propio). */
  @Output() arrastrando = new EventEmitter<boolean>();

  private el = inject<ElementRef<HTMLElement>>(ElementRef);
  private profundidad = 0;

  @HostBinding('class.zona-archivos') readonly base = true;
  @HostBinding('class.zona-archivos--sobre') sobre = false;

  ngOnDestroy() {
    if (ZonaArchivosDirective.bajoRaton === this) ZonaArchivosDirective.bajoRaton = null;
  }

  @HostListener('mouseenter') entrar() { ZonaArchivosDirective.bajoRaton = this; }
  @HostListener('mouseleave') salir() { if (ZonaArchivosDirective.bajoRaton === this) ZonaArchivosDirective.bajoRaton = null; }

  @HostListener('dragenter', ['$event'])
  dragEnter(ev: DragEvent) {
    if (!this.traeArchivos(ev)) return;
    ev.preventDefault();
    this.profundidad++;
    this.marcar(true);
  }

  @HostListener('dragover', ['$event'])
  dragOver(ev: DragEvent) {
    if (!this.traeArchivos(ev)) return;
    ev.preventDefault();   // sin esto el navegador no deja soltar
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = this.zonaDeshabilitada ? 'none' : 'copy';
    this.marcar(true);
  }

  @HostListener('dragleave', ['$event'])
  dragLeave(ev: DragEvent) {
    if (!this.traeArchivos(ev)) return;
    this.profundidad = Math.max(0, this.profundidad - 1);
    if (this.profundidad === 0) this.marcar(false);
  }

  @HostListener('drop', ['$event'])
  drop(ev: DragEvent) {
    if (!this.traeArchivos(ev)) return;
    ev.preventDefault();
    ev.stopPropagation();   // que una zona dentro de otra no la dispare dos veces
    this.profundidad = 0;
    this.marcar(false);
    if (this.zonaDeshabilitada) return;
    const files = Array.from(ev.dataTransfer?.files ?? []);
    if (files.length) this.archivos.emit(files);
  }

  @HostListener('document:paste', ['$event'])
  pegar(ev: ClipboardEvent) {
    if (ev.defaultPrevented || this.zonaDeshabilitada || !this.activa()) return;
    const files = ZonaArchivosDirective.delPortapapeles(ev);
    if (!files.length) return;   // texto: que siga su camino
    ev.preventDefault();
    this.archivos.emit(files);
  }

  /** Bajo el ratón, o con el foco dentro si el ratón no está sobre otra zona. */
  private activa(): boolean {
    const bajo = ZonaArchivosDirective.bajoRaton;
    if (bajo) return bajo === this;
    const foco = document.activeElement;
    return !!foco && this.el.nativeElement.contains(foco);
  }

  private marcar(v: boolean) {
    if (this.sobre === v) return;
    this.sobre = v;
    this.arrastrando.emit(v);
  }

  private traeArchivos(ev: DragEvent): boolean {
    return !!ev.dataTransfer && Array.from(ev.dataTransfer.types ?? []).includes('Files');
  }

  /** Archivos del portapapeles; «image.png» pasa a «pantallazo-AAAAMMDD-HHMMSS.png». */
  static delPortapapeles(ev: ClipboardEvent): File[] {
    return Array.from(ev.clipboardData?.items ?? [])
      .filter(i => i.kind === 'file').map(i => i.getAsFile()).filter((f): f is File => !!f)
      .map(f => ZonaArchivosDirective.renombrarPantallazo(f));
  }

  static renombrarPantallazo(f: File): File {
    if (f.name && !/^image\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name)) return f;
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    const ext = (f.name?.split('.').pop() || f.type.split('/')[1] || 'png').toLowerCase();
    return new File([f], `pantallazo-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`, { type: f.type });
  }
}
