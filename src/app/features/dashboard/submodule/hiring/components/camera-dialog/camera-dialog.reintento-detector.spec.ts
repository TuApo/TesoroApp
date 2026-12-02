import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { CameraDialogComponent } from './camera-dialog.component';
import { DeteccionRostroService } from '../../service/rostro/deteccion-rostro.service';
import { FotoDocumentoService } from '../../service/rostro/foto-documento.service';
import { ValidacionFotoIaService } from '../../service/rostro/validacion-foto-ia.service';

/**
 * 26-nov-2026: en el Escáner de documento el óvalo desaparecía cuando el detector de rostro no
 * cargaba (un fallo bastaba para el resto de la sesión). Ahora el óvalo sale siempre y el
 * detector se vuelve a intentar.
 */
describe('CameraDialogComponent · reintento del detector', () => {
  const crear = (respuestas: boolean[]) => {
    const iniciar = jasmine.createSpy('iniciar').and.callFake(async () => respuestas.shift() ?? false);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [CameraDialogComponent],
      providers: [
        { provide: MatDialogRef, useValue: { close: () => { } } },
        { provide: MAT_DIALOG_DATA, useValue: { disparoLibre: true } },
        { provide: DeteccionRostroService, useValue: { iniciar } },
        { provide: FotoDocumentoService, useValue: { precargar: () => { } } },
        { provide: ValidacionFotoIaService, useValue: {} },
      ],
    });
    // Sin detectChanges: no se abre la cámara de verdad.
    const c = TestBed.createComponent(CameraDialogComponent).componentInstance as any;
    c.bucle = jasmine.createSpy('bucle');
    return { c, iniciar };
  };

  it('si la primera carga falla, reintenta y arranca la guía', fakeAsync(() => {
    const { c, iniciar } = crear([false, true]);
    void c.iniciarValidacion();
    tick();
    expect(c.pasoRostro).toBe('sin-validador');
    tick(CameraDialogComponent.REINTENTO_DETECTOR_MS);
    tick();
    expect(iniciar).toHaveBeenCalledTimes(2);
    expect(c.pasoRostro).toBe('buscando');
    expect(c.bucle).toHaveBeenCalled();
  }));

  it('si falla dos veces queda sin detector, y «Repetir» lo vuelve a intentar', fakeAsync(() => {
    const { c, iniciar } = crear([false, false, true]);
    c.asegurarValidacion();
    tick(CameraDialogComponent.REINTENTO_DETECTOR_MS);
    tick();
    expect(c.pasoRostro).toBe('sin-validador');
    expect(c.bucle).not.toHaveBeenCalled();

    c.asegurarValidacion();
    tick();
    expect(iniciar).toHaveBeenCalledTimes(3);
    expect(c.pasoRostro).toBe('buscando');
    expect(c.bucle).toHaveBeenCalledTimes(1);
  }));

  it('cerrado el diálogo no reintenta', fakeAsync(() => {
    const { c, iniciar } = crear([false, true]);
    void c.iniciarValidacion();
    tick();
    c.cerrado = true;
    tick(CameraDialogComponent.REINTENTO_DETECTOR_MS);
    tick();
    expect(iniciar).toHaveBeenCalledTimes(1);
    expect(c.bucle).not.toHaveBeenCalled();
  }));
});

describe('CameraDialogComponent · el óvalo sale sin detector', () => {
  it('con pasoRostro sin-validador se pinta el óvalo y la instrucción, sin el rótulo', async () => {
    spyOn(CameraDialogComponent.prototype, 'startCamera').and.resolveTo();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [CameraDialogComponent],
      providers: [
        { provide: MatDialogRef, useValue: { close: () => { } } },
        { provide: MAT_DIALOG_DATA, useValue: { disparoLibre: true } },
        { provide: DeteccionRostroService, useValue: { iniciar: async () => false } },
        { provide: FotoDocumentoService, useValue: { precargar: () => { } } },
        { provide: ValidacionFotoIaService, useValue: {} },
      ],
    });
    const f = TestBed.createComponent(CameraDialogComponent);
    const c = f.componentInstance as any;
    await c.ngOnInit();
    c.cameraError = null;
    c.previewUrl = null;
    c.isUploadMode = false;
    c.pasoRostro = 'sin-validador';
    f.changeDetectorRef.markForCheck();
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('.rostro-ovalo')).withContext('óvalo').not.toBeNull();
    expect(el.querySelector('.rostro-instruccion')).withContext('instrucción').not.toBeNull();
    expect(el.querySelector('.rostro-msg')).withContext('rótulo').toBeNull();
    c.ngOnDestroy();
  });
});
