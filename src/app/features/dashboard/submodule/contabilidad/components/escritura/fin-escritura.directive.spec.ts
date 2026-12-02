import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { FincoreSesionRol, MOTIVO_SOLO_LECTURA } from '../../core/sesion-rol.service';
import { FinEscrituraDirective } from './fin-escritura.directive';

@Component({
  imports: [FinEscrituraDirective],
  template: `<button finEscritura (click)="clics = clics + 1">Guardar</button>`,
})
class Anfitrion { clics = 0; }

describe('FinEscrituraDirective', () => {
  const soloLectura = signal(false);

  beforeEach(() => {
    soloLectura.set(false);
    TestBed.configureTestingModule({ providers: [{ provide: FincoreSesionRol, useValue: { soloLectura } }] });
  });

  function montar() {
    const f = TestBed.createComponent(Anfitrion);
    f.detectChanges();
    return { f, boton: f.nativeElement.querySelector('button') as HTMLButtonElement };
  }

  it('con permiso de escritura el botón funciona y no lleva marca', () => {
    const { f, boton } = montar();
    boton.click();
    expect(f.componentInstance.clics).toBe(1);
    expect(boton.getAttribute('aria-disabled')).toBeNull();
    expect(boton.getAttribute('title')).toBeNull();
  });

  it('con rol de solo lectura no llega el clic y explica el motivo', () => {
    soloLectura.set(true);
    const { f, boton } = montar();
    boton.click();
    expect(f.componentInstance.clics).toBe(0);
    expect(boton.getAttribute('aria-disabled')).toBe('true');
    expect(boton.getAttribute('title')).toBe(MOTIVO_SOLO_LECTURA);
  });

  it('al cambiar a una empresa con escritura el botón vuelve a funcionar', () => {
    soloLectura.set(true);
    const { f, boton } = montar();
    soloLectura.set(false);
    f.detectChanges();
    boton.click();
    expect(f.componentInstance.clics).toBe(1);
    expect(boton.getAttribute('aria-disabled')).toBeNull();
  });
});
