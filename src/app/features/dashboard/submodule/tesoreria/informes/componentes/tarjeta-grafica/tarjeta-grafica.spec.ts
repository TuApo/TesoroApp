import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideEchartsCore } from 'ngx-echarts';

import { tableroDeEjemplo } from '../../../compartido/pruebas/datos-de-prueba';
import { Grafica, graficaPorSede, graficaPorTipo } from '../../graficas';
import { TarjetaGrafica } from './tarjeta-grafica';

describe('TarjetaGrafica (una gráfica del tablero con su tabla de datos)', () => {
  let fixture: ComponentFixture<TarjetaGrafica>;
  let lienzo: { setOption: jasmine.Spy; resize: jasmine.Spy; dispose: jasmine.Spy; isDisposed: () => boolean; on: jasmine.Spy; off: jasmine.Spy };

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const espera = (ms = 30) => new Promise<void>(resolver => setTimeout(resolver, ms));

  const crear = (grafica: Grafica, titulo = 'Por sede', nota = 'Valor autorizado por sede') => {
    fixture = TestBed.createComponent(TarjetaGrafica);
    fixture.componentRef.setInput('titulo', titulo);
    fixture.componentRef.setInput('nota', nota);
    fixture.componentRef.setInput('grafica', grafica);
    fixture.detectChanges();
  };

  beforeEach(() => {
    // ECharts de mentira: aquí se prueba la tarjeta, no el motor de dibujo (eso va en graficas.spec.ts).
    lienzo = {
      setOption: jasmine.createSpy('setOption'), resize: jasmine.createSpy('resize'), dispose: jasmine.createSpy('dispose'),
      isDisposed: () => false, on: jasmine.createSpy('on'), off: jasmine.createSpy('off'),
    };
    TestBed.configureTestingModule({
      imports: [TarjetaGrafica],
      providers: [provideZonelessChangeDetection()],
    });
    TestBed.overrideComponent(TarjetaGrafica, {
      set: { providers: [provideEchartsCore({ echarts: { init: () => lienzo } as any })] },
    });
  });

  afterEach(() => fixture?.destroy());

  it('dibuja la gráfica con sus opciones, a la altura que pide, y ofrece «Ver datos»', async () => {
    const grafica = graficaPorSede(tableroDeEjemplo().por_sede, { oscuro: false, angosto: false });
    crear(grafica);
    await espera();

    expect(texto()).toContain('Por sede');
    expect(texto()).toContain('Valor autorizado por sede');
    const dibujo = raiz().querySelector('.tg-lienzo') as HTMLElement;
    expect(dibujo).not.toBeNull();
    expect(dibujo.style.height).toBe(`${grafica.alto}px`);
    expect(dibujo.getAttribute('role')).toBe('img');
    expect(lienzo.setOption).toHaveBeenCalledWith(grafica.opciones, true);
    expect(raiz().querySelector('button.tes-chip')?.getAttribute('aria-pressed')).toBe('false');
    expect(raiz().querySelector('table')).toBeNull();
  });

  it('«Ver datos» cambia el dibujo por la tabla con las mismas cifras, y vuelve', () => {
    crear(graficaPorTipo(tableroDeEjemplo().por_tipo, { oscuro: false, angosto: false }), 'Por concepto', '');
    const boton = raiz().querySelector('button.tes-chip') as HTMLButtonElement;
    boton.click();
    fixture.detectChanges();

    expect(raiz().querySelector('.tg-lienzo')).toBeNull();
    expect(boton.getAttribute('aria-pressed')).toBe('true');
    const encabezados = Array.from(raiz().querySelectorAll('th')).map(th => th.textContent?.trim());
    expect(encabezados).toEqual(['Concepto', 'Autorizaciones', 'Autorizado', 'Ejecutado']);
    const primera = Array.from(raiz().querySelectorAll('tbody tr:first-child td'));
    expect(primera.map(td => td.textContent?.trim())).toEqual(['Mercado', '350', '$ 41.000.000', '$ 38.500.000']);
    expect(primera.map(td => td.classList.contains('num'))).toEqual([false, true, true, true]);
    expect(raiz().querySelectorAll('tbody tr').length).toBe(3);

    boton.click();
    fixture.detectChanges();
    expect(raiz().querySelector('table')).toBeNull();
    expect(raiz().querySelector('.tg-lienzo')).not.toBeNull();
  });

  it('sin datos lo dice y no ofrece ni dibujo ni tabla', () => {
    crear(graficaPorSede([], { oscuro: false, angosto: false }));
    expect(texto()).toContain('No hay datos para esta gráfica en el rango elegido.');
    expect(raiz().querySelector('.tg-lienzo')).toBeNull();
    expect(raiz().querySelector('button.tes-chip')).toBeNull();
  });
});
