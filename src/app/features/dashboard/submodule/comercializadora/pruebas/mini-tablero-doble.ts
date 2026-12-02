import { ChangeDetectionStrategy, Component, Type, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { MiniTableroComercializadora } from '../mini-tablero/mini-tablero-comer';

/** Mini tablero hueco para las pruebas de cada pantalla (el de verdad tiene las suyas y consulta el servidor). */
@Component({ changeDetection: ChangeDetectionStrategy.OnPush, selector: 'app-com-mini-tablero', standalone: true, template: '' })
export class MiniTableroDePrueba {
  readonly sedes = input<string[] | null>(null);
  readonly alcance = input('Comercializadora');
}

/** Cambia el mini tablero de una pantalla por el hueco. Llamarlo antes de `compileComponents`. */
export function sinMiniTablero(pantalla: Type<unknown>): void {
  TestBed.overrideComponent(pantalla, {
    remove: { imports: [MiniTableroComercializadora] },
    add: { imports: [MiniTableroDePrueba] },
  });
}
