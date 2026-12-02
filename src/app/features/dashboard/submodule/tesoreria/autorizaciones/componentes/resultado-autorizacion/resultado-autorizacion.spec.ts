import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ImpresionLibranza } from '../../servicios/impresion-libranza';
import { autorizacionCreada, panelDeEjemplo } from '../../pruebas/datos-de-prueba';
import { ResultadoAutorizacion } from './resultado-autorizacion';

describe('ResultadoAutorizacion (código y libranza tras autorizar)', () => {
  let fixture: ComponentFixture<ResultadoAutorizacion>;
  let componente: ResultadoAutorizacion;
  let impresion: { imprimir: jasmine.Spy };

  const texto = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';

  beforeEach(async () => {
    impresion = { imprimir: jasmine.createSpy('imprimir').and.resolveTo({ conDatosDePantalla: false }) };
    await TestBed.configureTestingModule({
      imports: [ResultadoAutorizacion],
      providers: [provideZonelessChangeDetection(), { provide: ImpresionLibranza, useValue: impresion }],
    }).compileComponents();
    fixture = TestBed.createComponent(ResultadoAutorizacion);
    componente = fixture.componentInstance;
    fixture.componentRef.setInput('creada', autorizacionCreada({ cuotas: 3, observacion: 'Bicicleta' }));
    fixture.componentRef.setInput('panel', panelDeEjemplo());
    fixture.componentRef.setInput('sede', 'SOACHA');
    fixture.componentRef.setInput('titulo', 'Bono de mercado');
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  it('muestra el código, el valor, las cuotas, el vencimiento y el cupo que queda', () => {
    const t = texto();
    expect(t).toContain('Bono de mercado: autorizado');
    expect(t).toContain('MER-261111-0007');
    expect(t).toContain('$ 150.000');
    expect(t).toContain('3 cuotas');
    expect(t).toContain('26/11/2026');
    expect(t).toContain('$ 450.000');
    expect(t).toContain('Bicicleta');
  });

  it('el foco queda en «Imprimir libranza» para sacarla con Enter', () => {
    expect(document.activeElement?.textContent).toContain('Imprimir libranza');
  });

  it('imprime original y copia por defecto, con los datos de pantalla como respaldo', async () => {
    await componente.libranza('imprimir');
    expect(impresion.imprimir).toHaveBeenCalledTimes(1);
    const [id, opciones, respaldo] = impresion.imprimir.calls.mostRecent().args;
    expect(id).toBe(10000700);
    expect(opciones).toEqual({ salida: 'imprimir', copias: 'original-y-copia' });
    expect(respaldo.codigo).toBe('MER-261111-0007');
    expect(respaldo.persona.nombre).toBe('ANA MARIA PEREZ GOMEZ');
    expect(respaldo.sede).toBe('SOACHA');
  });

  it('desmarcando la opción sale una sola mitad', async () => {
    componente.conCopia.set(false);
    await componente.libranza('descargar');
    expect(impresion.imprimir.calls.mostRecent().args[1]).toEqual({ salida: 'descargar', copias: 'una' });
  });

  it('avisa si la libranza salió con los datos de pantalla o si no se pudo generar', async () => {
    impresion.imprimir.and.resolveTo({ conDatosDePantalla: true });
    await componente.libranza('imprimir');
    fixture.detectChanges();
    expect(texto()).toContain('salió con los datos que había en pantalla');

    impresion.imprimir.and.rejectWith(new Error('fallo'));
    await componente.libranza('imprimir');
    fixture.detectChanges();
    expect(texto()).toContain('La autorización quedó hecha, pero no se pudo generar la libranza');
    expect(componente.generando()).toBeFalse();
  });

  it('«Atender a otra persona» avisa a la pantalla', () => {
    let avisos = 0;
    componente.siguiente.subscribe(() => avisos++);
    const botones = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'));
    botones.find(b => b.textContent?.includes('Atender a otra persona'))?.click();
    expect(avisos).toBe(1);
  });

  it('R4-T5: lista todos los productos de la respuesta; si no vienen, los del carrito; sin nada, ninguno', () => {
    const raiz = fixture.nativeElement as HTMLElement;
    expect(raiz.querySelector('.autz-producto-elegido')).toBeNull();

    fixture.componentRef.setInput('productos', [{
      id: 12, nombre: 'Kit spa belleza', categoria: 'Belleza', tiene_imagen: false, imagen_version: 0,
      cantidad: 1, unitario: 80000, subtotal: 80000, supera_tope: false,
    }]);
    fixture.detectChanges();
    expect(raiz.querySelectorAll('.autz-producto-elegido').length).toBe(1);
    expect(texto()).toContain('Producto especial');
    expect(texto()).toContain('Kit spa belleza');

    fixture.componentRef.setInput('creada', autorizacionCreada({
      monto: 120000,
      productos: [
        { id: 12, nombre: 'Kit spa belleza', categoria: 'Belleza', tiene_imagen: false, imagen_version: 0, precio: 78900,
          precio_redondeado: 80000, cantidad: 1, valor: 80000, supera_tope: false },
        { id: 15, nombre: 'Set de 5 brochas', categoria: 'Belleza', tiene_imagen: false, imagen_version: 0, precio: 12000,
          precio_redondeado: 20000, cantidad: 2, valor: 40000, supera_tope: false },
      ],
    }));
    fixture.detectChanges();
    expect(raiz.querySelectorAll('.autz-producto-elegido').length).toBe(2);
    expect(texto()).toContain('Productos especiales');
    expect(texto()).toContain('Set de 5 brochas ×2');
    expect(texto()).toContain('$ 20.000 c/u = $ 40.000');
  });
});
