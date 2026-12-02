import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import Swal from 'sweetalert2';

import { SonidoObservadoresService } from './sonido-observadores.service';
import { SonidoService } from './sonido.service';

@Component({ standalone: true, template: 'x' })
class Vacia {}

const espera = (ms = 30) => new Promise((r) => setTimeout(r, ms));

describe('SonidoObservadoresService', () => {
  let tocar: jasmine.Spy;

  function preparar(habilitado = true): void {
    tocar = jasmine.createSpy('tocar');
    TestBed.configureTestingModule({
      providers: [
        provideNoopAnimations(),
        provideRouter([{ path: '**', component: Vacia }]),
        { provide: SonidoService, useValue: { habilitado, iniciar: jasmine.createSpy('iniciar'), tocar } },
      ],
    });
    TestBed.inject(SonidoObservadoresService).iniciar();
  }

  afterEach(async () => {
    Swal.close();
    await espera();
    TestBed.resetTestingModule();
  });

  it('apagado no observa nada', async () => {
    preparar(false);
    void Swal.fire({ icon: 'error', title: 'x', timer: 1 });
    await espera();
    expect(tocar).not.toHaveBeenCalled();
  });

  for (const [icon, evento] of [['success', 'exito'], ['error', 'error'], ['warning', 'advertencia']] as const) {
    it(`SweetAlert2 ${icon} toca ${evento}`, async () => {
      preparar();
      void Swal.fire({ icon, title: 'x' });
      await espera();
      expect(tocar).toHaveBeenCalledOnceWith(evento);
    });
  }

  it('SweetAlert2 info y question no suenan', async () => {
    preparar();
    void Swal.fire({ icon: 'info', title: 'x' });
    await espera();
    expect(tocar).not.toHaveBeenCalled();
  });

  it('un snackbar toca confirmar', async () => {
    preparar();
    TestBed.inject(MatSnackBar).open('hola', undefined, { duration: 50 });
    await espera();
    expect(tocar).toHaveBeenCalledWith('confirmar');
  });

  it('un diálogo toca abrir', () => {
    preparar();
    const ref = TestBed.inject(MatDialog).open(Vacia);
    expect(tocar).toHaveBeenCalledWith('abrir');
    ref.close();
  });

  it('el cambio de pantalla en dashboard toca navegar, la primera carga no', async () => {
    preparar();
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/dashboard/a');
    expect(tocar).not.toHaveBeenCalled();
    await router.navigateByUrl('/dashboard/b');
    expect(tocar).toHaveBeenCalledOnceWith('navegar');
    tocar.calls.reset();
    await router.navigateByUrl('/dashboard/b?x=1');
    expect(tocar).not.toHaveBeenCalled();
  });

  it('un clic en un control primario toca tap; deshabilitado no', () => {
    preparar();
    const boton = document.createElement('button');
    boton.type = 'submit';
    boton.addEventListener('click', (e) => e.preventDefault());
    document.body.appendChild(boton);
    boton.click();
    expect(tocar).toHaveBeenCalledOnceWith('tap');
    tocar.calls.reset();
    boton.disabled = true;
    boton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(tocar).not.toHaveBeenCalled();
    boton.remove();
  });
});
