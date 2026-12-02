import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { CameraDialogComponent, CameraDialogData } from './camera-dialog.component';
import { DeteccionRostroService } from '../../service/rostro/deteccion-rostro.service';
import { FotoDocumentoService } from '../../service/rostro/foto-documento.service';
import { ValidacionFotoIaService } from '../../service/rostro/validacion-foto-ia.service';

/**
 * Disparo a voluntad (2026-11-04, Escáner de documento): como el formulario, el obturador no
 * depende de estar quieto ni de parpadear. El pipeline (sin la opción) sigue exigiéndolo.
 */
describe('CameraDialogComponent · disparo libre', () => {
  const crear = (data: CameraDialogData) => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [CameraDialogComponent],
      providers: [
        { provide: MatDialogRef, useValue: { close: () => { } } },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: DeteccionRostroService, useValue: {} },
        { provide: FotoDocumentoService, useValue: {} },
        { provide: ValidacionFotoIaService, useValue: {} },
      ],
    });
    // Sin detectChanges: no se abre la cámara de verdad.
    const c = TestBed.createComponent(CameraDialogComponent).componentInstance as any;
    c.stream = { getTracks: () => [] } as unknown as MediaStream;
    return c;
  };

  it('con disparo libre se puede tomar la foto aunque la cara no esté encuadrada', () => {
    const c = crear({ disparoLibre: true });
    c.pasoRostro = 'buscando';
    expect(c.puedeCapturar).toBeTrue();
    c.pasoRostro = 'acercate';
    expect(c.puedeCapturar).toBeTrue();
  });

  it('sin la opción (pipeline) sigue exigiendo el encuadre y el parpadeo', () => {
    const c = crear({});
    c.pasoRostro = 'parpadea';
    expect(c.puedeCapturar).toBeFalse();
    c.pasoRostro = 'listo';
    expect(c.puedeCapturar).toBeTrue();
  });
});
