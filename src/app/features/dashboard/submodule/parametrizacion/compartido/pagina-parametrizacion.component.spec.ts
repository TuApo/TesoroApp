import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PaginaParametrizacionComponent } from './pagina-parametrizacion.component';

@Component({
  standalone: true,
  imports: [PaginaParametrizacionComponent],
  template: `
    <app-pagina-parametrizacion [titulo]="titulo()" [descripcion]="descripcion()" [icono]="icono()">
      <button acciones class="btn-recargar">Recargar</button>
      <p class="contenido">Contenido del nieto</p>
    </app-pagina-parametrizacion>
  `,
})
class AnfitrionComponent {
  readonly titulo = signal('Temporales');
  readonly descripcion = signal('Empresas temporales que contratan.');
  readonly icono = signal('domain');
}

describe('PaginaParametrizacionComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({
    imports: [AnfitrionComponent],
    providers: [provideZonelessChangeDetection()],
  }));

  async function montar() {
    const fixture = TestBed.createComponent(AnfitrionComponent);
    await fixture.whenStable();
    return fixture;
  }

  it('pinta título, descripción e icono', async () => {
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.pp-titulo')?.textContent?.trim()).toBe('Temporales');
    expect(el.querySelector('.pp-descripcion')?.textContent?.trim()).toBe('Empresas temporales que contratan.');
    expect(el.querySelector('.pp-icono mat-icon')?.textContent?.trim()).toBe('domain');
  });

  it('proyecta las acciones en la cabecera y el resto en el cuerpo', async () => {
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.pp-acciones .btn-recargar')).not.toBeNull();
    expect(el.querySelector('.pp-cuerpo .contenido')?.textContent).toContain('Contenido del nieto');
    expect(el.querySelector('.pp-cuerpo .btn-recargar')).toBeNull();
  });

  it('sin icono ni descripción no pinta sus contenedores', async () => {
    const fixture = await montar();
    fixture.componentInstance.icono.set('');
    fixture.componentInstance.descripcion.set('');
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.pp-icono')).toBeNull();
    expect(el.querySelector('.pp-descripcion')).toBeNull();
    expect(el.querySelector('.pp-titulo')?.textContent?.trim()).toBe('Temporales');
  });
});
