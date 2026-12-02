import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';

import { generarCartaAutorizacion } from '../../autorizaciones/libranza/carta-autorizacion-pdf';
import { FirmasLibranza } from '../firmas-libranza';
import { EntregaBono } from '../entrega/entrega-bono';
import { BonoParaCarta, abrirPdf } from '../entrega/entrega-formulario';

export interface DatosDialogoFirma {
  transaccionId: number;
  /** PENDIENTE | EJECUTADA | ANULADA. */
  estado: string | null;
  bono: BonoParaCarta;
}

/** Lo que dice el diálogo al cerrarse: si se guardó una firma o una entrega (quien lo abrió refresca). */
export interface ResultadoDialogoFirma {
  firmaGuardada: boolean;
  entregaGuardada: boolean;
}

/**
 * «Firmar después» (R4-T7 b) y carta de autorización (R4-T8) fuera de la ventana de autorizar: desde el historial reciente
 * del Bono mercado y desde Ejecución (un bono ya ejecutado). Firmas en pantalla, la de contratación, el escaneo de la
 * libranza firmada en papel y, si el bono ya se entregó, quién lo recibió con su carta. MODO PRUEBA.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tes-dialogo-firma-libranza',
  standalone: true,
  imports: [MatDialogModule, MatIconModule, FirmasLibranza, EntregaBono],
  template: `
    <h2 mat-dialog-title class="tdf-titulo">
      <span>Libranza {{ d.bono.codigo_autorizacion || '' }}</span>
      <span class="tdf-sub">{{ d.bono.trabajador_nombre || 'Sin nombre' }} · C.C. {{ d.bono.trabajador_documento || '—' }}</span>
    </h2>
    <mat-dialog-content class="tdf-contenido">
      <section class="tdf-bloque" aria-labelledby="tdf-firma">
        <h3 id="tdf-firma"><mat-icon>draw</mat-icon> Firma de la libranza</h3>
        <app-tes-firmas-libranza [transaccionId]="d.transaccionId" momento="DESPUES" [soloLectura]="anulada"
                                 (guardada)="firma.set(true)" />
      </section>
      @if (ejecutada) {
        <section class="tdf-bloque" aria-labelledby="tdf-entrega">
          <h3 id="tdf-entrega"><mat-icon>how_to_reg</mat-icon> Quién recibió el bono</h3>
          <app-tes-entrega-bono [transaccionId]="d.transaccionId" [bono]="d.bono" (registrada)="entrega.set(true)" />
        </section>
      } @else if (!anulada) {
        <section class="tdf-bloque" aria-labelledby="tdf-carta">
          <h3 id="tdf-carta"><mat-icon>description</mat-icon> Carta de autorización a un tercero</h3>
          <p class="tdf-nota">
            Si otra persona va a reclamar el bono, imprime la carta para que el trabajador la llene y la firme. Al entregar
            el bono se carga el escaneo de la carta (o se llena en pantalla) en «Lo reclama otra persona».
          </p>
          <button type="button" class="tsr-boton pequeno" (click)="imprimirCarta()"><mat-icon>print</mat-icon> Carta para imprimir</button>
        </section>
      }
    </mat-dialog-content>
    <mat-dialog-actions class="tdf-acciones">
      <button type="button" class="tsr-boton principal" (click)="cerrar()">Cerrar</button>
    </mat-dialog-actions>
  `,
  styleUrls: ['../../../treasury/styles/tesoreria-comun.css'],
  styles: [`
    .tdf-titulo { display: flex; flex-direction: column; gap: 2px; }
    .tdf-sub { font-size: 0.85rem; font-weight: 400; color: var(--muted, #64748B); }
    .tdf-contenido { display: grid; gap: 14px; }
    .tdf-bloque h3 { display: flex; gap: 6px; align-items: center; font-size: 0.95rem; margin: 0 0 8px; }
    .tdf-nota { margin: 0 0 8px; font-size: 0.85rem; color: var(--text-2, inherit); }
    .tdf-acciones { justify-content: flex-end; }
  `],
})
export class DialogoFirmaLibranza {

  private readonly ref = inject<MatDialogRef<DialogoFirmaLibranza, ResultadoDialogoFirma>>(MatDialogRef);
  readonly d = inject<DatosDialogoFirma>(MAT_DIALOG_DATA);

  readonly estado = String(this.d.estado ?? '').toUpperCase();
  readonly ejecutada = this.estado === 'EJECUTADA';
  readonly anulada = this.estado === 'ANULADA';
  readonly firma = signal(false);
  readonly entrega = signal(false);
  private readonly urls: string[] = [];

  imprimirCarta(): void {
    const b = this.d.bono;
    const pdf = generarCartaAutorizacion({
      trabajador: { nombre: b.trabajador_nombre, numero_documento: b.trabajador_documento },
      bono: { tipo: b.tipo, codigo_autorizacion: b.codigo_autorizacion, codigo_ejecucion: b.codigo_ejecucion,
        valor: b.valor, cuotas: b.cuotas },
    });
    abrirPdf(pdf, `carta-autorizacion-${String(b.codigo_autorizacion ?? 'bono').replace(/[^A-Za-z0-9-]/g, '')}.pdf`, this.urls);
  }

  cerrar(): void {
    this.urls.forEach(u => setTimeout(() => URL.revokeObjectURL(u), 60_000));
    this.ref.close({ firmaGuardada: this.firma(), entregaGuardada: this.entrega() });
  }
}

/** Abre el diálogo con un ancho que sirve en el celular y en el escritorio. */
export function abrirDialogoFirma(dialogo: MatDialog, datos: DatosDialogoFirma) {
  return dialogo.open<DialogoFirmaLibranza, DatosDialogoFirma, ResultadoDialogoFirma>(DialogoFirmaLibranza, {
    data: datos, width: 'min(720px, 96vw)', maxWidth: '96vw', maxHeight: '92vh', autoFocus: 'dialog', restoreFocus: true,
  });
}
