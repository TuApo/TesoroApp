import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { ColumnaGrilla, GrillaVirtual } from './grilla-virtual';

interface Fila { id: number; nombre: string; valor: number }

const N = 100_000;
const FILAS: Fila[] = Array.from({ length: N }, (_, i) => ({ id: i, nombre: i === 73_210 ? 'aguja' : `fila ${i}`, valor: 1 }));

@Component({
  imports: [GrillaVirtual],
  template: `<app-fin-grilla-virtual [columnas]="columnas" [filas]="filas()" [claveFila]="clave" [total]="total()" altura="400px" (pedirMas)="pedidos = pedidos + 1" />`,
})
class Anfitrion {
  readonly filas = signal(FILAS);
  readonly total = signal<number | null>(null);
  pedidos = 0;
  readonly clave = (f: Fila) => String(f.id);
  readonly columnas: ColumnaGrilla<Fila>[] = [
    { id: 'nombre', titulo: 'Nombre', ancho: 200, flexible: true, valor: f => f.nombre },
    { id: 'valor', titulo: 'Valor', ancho: 120, cifra: true, total: true, valor: f => f.valor },
  ];
}

const esperar = (ms = 120) => new Promise(r => setTimeout(r, ms));

describe('GrillaVirtual', () => {
  let fixture: ComponentFixture<Anfitrion>;
  let raiz: HTMLElement;
  const filasPintadas = () => raiz.querySelectorAll('cdk-virtual-scroll-viewport [role=row]');
  const pie = () => raiz.querySelector('.gv-fila--pie')!.textContent!;

  async function asentar(): Promise<void> {
    for (let i = 0; i < 4; i++) { fixture.detectChanges(); await fixture.whenStable(); await esperar(); }
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Anfitrion],
      providers: [
        { provide: FincoreApi, useValue: { vistasGuardadas: () => of([]) } },
        { provide: FincoreContexto, useValue: { empresaId: signal('e1') } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(Anfitrion);
    raiz = fixture.nativeElement;
    raiz.style.display = 'block';
    raiz.style.width = '800px';
    await asentar();
  });

  it('con 100 000 filas renderiza menos de 100 en el DOM', () => {
    const n = filasPintadas().length;
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(100);
  });

  it('declara role=grid con aria-rowcount y aria-rowindex absolutos', async () => {
    const grid = raiz.querySelector('[role=grid]')!;
    expect(grid.getAttribute('aria-rowcount')).toBe(String(N + 2));
    expect(filasPintadas()[0].getAttribute('aria-rowindex')).toBe('2');

    raiz.querySelector('cdk-virtual-scroll-viewport')!.scrollTop = 34 * 50_000;
    await asentar();
    const primera = Number(filasPintadas()[0].getAttribute('aria-rowindex'));
    expect(primera).toBeGreaterThan(49_000);
    expect(filasPintadas().length).toBeLessThan(100);
  });

  it('totaliza en vivo lo que queda tras filtrar', async () => {
    expect(pie().replace(/\D/g, '')).toContain('100000');
    const caja = raiz.querySelector('.gv-buscar input') as HTMLInputElement;
    caja.value = 'aguja';
    caja.dispatchEvent(new Event('input'));
    await asentar();
    expect(filasPintadas().length).toBe(1);
    expect(filasPintadas()[0].textContent).toContain('aguja');
    expect(pie()).toContain('· 1');
  });

  it('pide el siguiente bloque al acercarse al final de lo cargado', async () => {
    fixture.componentInstance.filas.set(FILAS.slice(0, 500));
    fixture.componentInstance.total.set(1200);
    await asentar();
    fixture.componentInstance.pedidos = 0;
    raiz.querySelector('cdk-virtual-scroll-viewport')!.scrollTop = 34 * 480;
    await asentar();
    expect(fixture.componentInstance.pedidos).toBeGreaterThan(0);
  });
});
