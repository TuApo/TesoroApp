import { Injector, provideZonelessChangeDetection, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of } from 'rxjs';
import { DynamicFormDialogComponent } from '@/app/shared/components/dynamic-form-dialog/dynamic-form-dialog.component';
import { AyudanteParametrizacion, textoError } from './ayudante-parametrizacion';

/** El plumbing ÚNICO de diálogos/avisos de los 17 nietos: mismos textos y tiempos que la pantalla vieja. */
describe('AyudanteParametrizacion', () => {
  let dialog: { open: jasmine.Spy };
  let snack: { open: jasmine.Spy };
  let ay: AyudanteParametrizacion;
  let respuesta: unknown;

  beforeEach(() => {
    respuesta = undefined;
    dialog = { open: jasmine.createSpy('open').and.callFake(() => ({ afterClosed: () => of(respuesta) })) };
    snack = { open: jasmine.createSpy('open') };
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialog, useValue: dialog },
        { provide: MatSnackBar, useValue: snack },
      ],
    });
    ay = runInInjectionContext(TestBed.inject(Injector), () => new AyudanteParametrizacion());
  });

  it('textoError: detalle del backend + [codigo], o el texto por defecto', () => {
    expect(textoError('Falló', { error: { error: 'Ya existe', codigo: 'DUPLICADO' } })).toBe('Ya existe [DUPLICADO]');
    expect(textoError('Falló', { error: { detail: 'Sin permiso' } })).toBe('Sin permiso');
    expect(textoError('Falló', { status: 0 })).toBe('Falló');
    expect(textoError('Falló', null)).toBe('Falló');
  });

  it('ok: aviso de 2,5 s y recarga; error: 6 s con «Cerrar»', () => {
    const recargar = jasmine.createSpy('recargar');
    ay.ok('Guardado', recargar);
    expect(snack.open).toHaveBeenCalledWith('Guardado', 'OK', { duration: 2500 });
    expect(recargar).toHaveBeenCalledTimes(1);
    ay.error('No se pudo', { error: { error: 'X', codigo: 'Y' } });
    expect(snack.open).toHaveBeenCalledWith('X [Y]', 'Cerrar', { duration: 6000 });
  });

  it('abrirDialogo: DynamicFormDialog con «Guardar»; solo llama onSubmit si se envía', () => {
    const onSubmit = jasmine.createSpy('onSubmit');
    ay.abrirDialogo('Nuevo', [], { a: 1 }, onSubmit);
    const [comp, cfg] = dialog.open.calls.mostRecent().args;
    expect(comp).toBe(DynamicFormDialogComponent);
    expect(cfg.width).toBe('min(640px, 95vw)');
    expect(cfg.data).toEqual({ title: 'Nuevo', submitText: 'Guardar', fields: [], value: { a: 1 } });
    expect(onSubmit).not.toHaveBeenCalled();
    respuesta = { a: 2 };
    ay.abrirDialogo('Nuevo', [], {}, onSubmit);
    expect(onSubmit).toHaveBeenCalledOnceWith({ a: 2 });
  });

  it('confirmar: solo true confirma; cualquier otra respuesta cancela', () => {
    const si = jasmine.createSpy('si');
    const no = jasmine.createSpy('no');
    respuesta = true;
    ay.confirmar('warning', 'T', 'H', 'Seguir', si, no);
    respuesta = undefined;
    ay.confirmar('warning', 'T', 'H', 'Seguir', si, no);
    expect(si).toHaveBeenCalledTimes(1);
    expect(no).toHaveBeenCalledTimes(1);
  });

  it('html escapa los datos', () => {
    expect(ay.html('<b>"A&B"</b>')).toBe('&lt;b&gt;&quot;A&amp;B&quot;&lt;/b&gt;');
    expect(ay.html(null)).toBe('');
  });
});
