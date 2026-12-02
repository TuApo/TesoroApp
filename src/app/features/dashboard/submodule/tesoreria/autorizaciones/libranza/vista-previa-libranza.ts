import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, inject, signal, viewChild,
} from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import type { jsPDF } from 'jspdf';

import { LetreroModoPrueba } from '../../modo-prueba/letrero-modo-prueba';
import { ProductoEspecialLibranza, descargarLibranza, detalleDelProducto, imprimirLibranza } from './libranza-pdf';

/** Lo que recibe la vista previa: la libranza YA generada (la misma que se imprimirá) y su contexto. */
export interface DatosVistaPrevia {
  doc: jsPDF;
  nombreArchivo: string;
  titulo: string;
  persona: string | null;
  conDatosDePantalla: boolean;
  producto: ProductoEspecialLibranza | null;
  productoImagen: string | null;
}

/**
 * T-A2 (reunión de tesorería del 24-nov): la vista previa de la libranza — el «ojito», como en incapacidades —
 * antes de imprimirla o descargarla. Se pinta el MISMO PDF que sale de la impresora (pdf.js en un lienzo; sirve
 * también en el escritorio y el celular, donde un `<iframe>` con PDF no siempre se ve). Si el lienzo no se puede
 * pintar, se dice y se deja imprimir o descargar igual.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-vista-previa-libranza',
  standalone: true,
  imports: [MatDialogModule, MatIconModule, LetreroModoPrueba],
  template: `
    <header class="vp-cabecera">
      <div>
        <h2 mat-dialog-title class="vp-titulo"><mat-icon>visibility</mat-icon> Vista previa · {{ d.titulo }}</h2>
        @if (d.persona) { <p class="vp-persona">{{ d.persona }}</p> }
      </div>
      <button type="button" class="vp-cerrar" (click)="cerrar()" aria-label="Cerrar la vista previa"><mat-icon>close</mat-icon></button>
    </header>
    <mat-dialog-content class="vp-contenido">
      <app-tes-modo-prueba [compacto]="true"
        detalle="Vista previa de la libranza (reunión del 24-nov): revisa los datos antes de imprimir o descargar." />
      @if (d.conDatosDePantalla) {
        <p class="vp-aviso" role="note"><mat-icon>info</mat-icon>
          El servidor no entregó los datos en este momento: la libranza se armó con lo que había en pantalla.</p>
      }
      @if (d.producto; as p) {
        <div class="vp-producto" aria-label="Producto especial del bono">
          @if (d.productoImagen) { <img [src]="d.productoImagen" [alt]="p.nombre" /> }
          @else { <span class="vp-producto-sin"><mat-icon aria-hidden="true">inventory_2</mat-icon></span> }
          <div>
            <span class="vp-producto-rotulo">Producto especial</span>
            <strong>{{ p.nombre }}</strong>
            @if (detalle(p)) { <span class="vp-producto-detalle">{{ detalle(p) }}</span> }
          </div>
        </div>
      }
      @if (estado() === 'cargando') { <p class="vp-cargando" role="status">Preparando la vista previa…</p> }
      @if (estado() === 'error') {
        <p class="vp-aviso" role="alert"><mat-icon>error_outline</mat-icon>
          No se pudo mostrar la vista previa en este equipo. Puedes imprimirla o descargarla igual.</p>
      }
      <div #paginas class="vp-paginas" [attr.aria-busy]="estado() === 'cargando'"></div>
    </mat-dialog-content>
    <mat-dialog-actions align="end" class="vp-acciones">
      <button type="button" class="vp-boton" (click)="cerrar()">Cerrar</button>
      <button type="button" class="vp-boton" (click)="descargar()"><mat-icon>download</mat-icon> Descargar</button>
      <button type="button" class="vp-boton principal" (click)="imprimir()"><mat-icon>print</mat-icon> Imprimir</button>
    </mat-dialog-actions>
  `,
  styles: [`
    :host { display: block; color: var(--text); }
    .vp-cabecera { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; padding: 16px 20px 0; }
    .vp-titulo { display: flex; align-items: center; gap: 8px; margin: 0; padding: 0; font-size: 17px; font-weight: 600; }
    .vp-titulo::before { display: none; }
    .vp-persona { margin: 2px 0 0 32px; color: var(--muted); font-size: 13px; }
    .vp-cerrar { border: 0; background: transparent; color: var(--muted); cursor: pointer; border-radius: 50%; padding: 6px; }
    .vp-cerrar:hover { background: var(--surface-3); color: var(--text); }
    .vp-contenido { display: flex; flex-direction: column; gap: 12px; max-height: 72vh; }
    .vp-aviso { display: flex; gap: 8px; align-items: flex-start; margin: 0; padding: 10px 12px; border-radius: 8px;
      background: var(--warn-bg); color: var(--warn-fg); border: 1px solid var(--warn-border); font-size: 13.5px; }
    .vp-cargando { margin: 0; color: var(--muted); font-size: 14px; }
    .vp-producto { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 10px;
      border: 1px solid var(--info-border); background: var(--info-bg); }
    .vp-producto img, .vp-producto-sin { width: 64px; height: 64px; flex: none; border-radius: 8px; background: #fff; object-fit: contain; }
    .vp-producto-sin { display: inline-flex; align-items: center; justify-content: center; color: #94a3b8; }
    .vp-producto div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .vp-producto-rotulo { font-size: 11.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: var(--info-fg); }
    .vp-producto-detalle { font-size: 13px; color: var(--text-2); }
    /* La hoja va sobre gris y en blanco, también en modo oscuro: es papel. */
    .vp-paginas { display: flex; flex-direction: column; gap: 12px; align-items: center; padding: 12px; border-radius: 10px;
      background: #6b7280; min-height: 120px; }
    .vp-paginas canvas { width: 100%; max-width: 820px; height: auto; background: #fff; box-shadow: 0 2px 10px rgb(0 0 0 / .35); }
    .vp-acciones { gap: 8px; padding: 12px 20px 16px; flex-wrap: wrap; }
    .vp-boton { display: inline-flex; align-items: center; gap: 6px; font: inherit; font-weight: 600; font-size: 14px;
      padding: 8px 14px; border-radius: 8px; border: 1px solid var(--border-strong); background: var(--surface);
      color: var(--text); cursor: pointer; }
    .vp-boton:hover { background: var(--surface-3); }
    .vp-boton:focus-visible { outline: 2px solid var(--ok-fg); outline-offset: 2px; }
    .vp-boton.principal { background: #0b6b58; border-color: #0b6b58; color: #fff; }
    .vp-boton.principal:hover { background: #095546; }
    .vp-boton mat-icon { font-size: 18px; width: 18px; height: 18px; }
  `],
})
export class VistaPreviaLibranza implements AfterViewInit, OnDestroy {

  readonly d = inject<DatosVistaPrevia>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<VistaPreviaLibranza>);
  private readonly paginas = viewChild<ElementRef<HTMLDivElement>>('paginas');

  readonly estado = signal<'cargando' | 'listo' | 'error'>('cargando');
  private destruida = false;
  private tarea: { destroy(): Promise<void> } | null = null;

  readonly detalle = detalleDelProducto;

  ngAfterViewInit(): void {
    void this.pintar();
  }

  ngOnDestroy(): void {
    this.destruida = true;
    void this.tarea?.destroy();
  }

  imprimir(): void {
    imprimirLibranza(this.d.doc, this.d.nombreArchivo);
  }

  descargar(): void {
    descargarLibranza(this.d.doc, this.d.nombreArchivo);
  }

  cerrar(): void {
    this.ref.close();
  }

  private async pintar(): Promise<void> {
    const destino = this.paginas()?.nativeElement;
    if (!destino) return;
    try {
      const pdfjs = await import('pdfjs-dist');
      if (!pdfjs.GlobalWorkerOptions.workerPort) {
        pdfjs.GlobalWorkerOptions.workerPort = new Worker(
          // Ruta relativa: el bundler de workers no resuelve especificadores de paquete.
          new URL('../../../../../../../../node_modules/pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url),
          { type: 'module' },
        );
      }
      const datos = new Uint8Array(this.d.doc.output('arraybuffer'));
      const tarea = pdfjs.getDocument({ data: datos });
      this.tarea = tarea;
      const pdf = await tarea.promise;
      const escala = Math.min(2, Math.max(1, (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1) * 1.4));
      for (let n = 1; n <= pdf.numPages && !this.destruida; n++) {
        const pagina = await pdf.getPage(n);
        const viewport = pagina.getViewport({ scale: escala });
        const lienzo = document.createElement('canvas');
        lienzo.width = Math.ceil(viewport.width);
        lienzo.height = Math.ceil(viewport.height);
        lienzo.setAttribute('role', 'img');
        lienzo.setAttribute('aria-label', `Página ${n} de la libranza`);
        await pagina.render({ canvas: lienzo, viewport }).promise;
        destino.appendChild(lienzo);
      }
      if (!this.destruida) this.estado.set('listo');
    } catch {
      if (!this.destruida) this.estado.set('error');
    }
  }
}
