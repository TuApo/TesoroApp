import { Component, provideZonelessChangeDetection, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { PLANTILLA_ESTADOS, PLANTILLA_SALDOS } from './catalogo';
import { CambioCaptura, CapturaPlantilla } from './captura-plantilla';
import type { DefinicionPlantilla } from './definicion';

@Component({
  standalone: true,
  imports: [CapturaPlantilla],
  template: `<app-tes-captura-plantilla [definicion]="def()" (cambio)="cambios.push($event)" />`,
})
class Anfitrion {
  readonly def = signal<DefinicionPlantilla>(PLANTILLA_SALDOS);
  readonly tabla = viewChild.required(CapturaPlantilla);
  cambios: CambioCaptura[] = [];
}

describe('CapturaPlantilla (tabla editable de plantillas)', () => {
  let fixture: ComponentFixture<Anfitrion>;
  let anfitrion: Anfitrion;
  let tabla: CapturaPlantilla;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const celda = (fila: number, col: number) => raiz().querySelector<HTMLInputElement>(`[data-celda="${fila}-${col}"]`);
  /** El scroll virtual dibuja sus filas en el cuadro siguiente: se espera un cuadro de animación. */
  const cuadro = () => new Promise<void>(r => requestAnimationFrame(() => setTimeout(r, 0)));
  const pintar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await cuadro();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Anfitrion],
      providers: [provideZonelessChangeDetection(), provideNoopAnimations()],
    }).compileComponents();
    fixture = TestBed.createComponent(Anfitrion);
    anfitrion = fixture.componentInstance;
    await pintar();
    tabla = anfitrion.tabla();
  });

  afterEach(() => fixture?.destroy());

  it('nace con filas vacías, las columnas de la plantilla y sin errores', async () => {
    expect(tabla.filas().length).toBe(8);
    expect(texto()).toContain('Cédula');
    expect(texto()).toContain('Descuento de fondo');
    expect(texto()).toContain('informativa');
    expect(tabla.analisis().conDatos).toBe(0);
    expect(celda(0, 0)).not.toBeNull();
    expect(celda(0, 0)!.placeholder).toContain('1099999001');
  });

  it('escribir valida en vivo la casilla y avisa a la pantalla', async () => {
    const entrada = celda(0, 0)!;
    entrada.value = 'AB123';
    entrada.dispatchEvent(new Event('input'));
    await pintar();
    expect(celda(0, 0)!.classList).toContain('con-error');
    expect(celda(0, 0)!.getAttribute('aria-invalid')).toBe('true');
    expect(texto()).toContain('Por corregir');
    expect(anfitrion.cambios.at(-1)!.analisis.conError).toBe(1);

    const corregida = celda(0, 0)!;
    corregida.value = '1099999001';
    corregida.dispatchEvent(new Event('input'));
    const saldo = celda(0, 1)!;
    saldo.value = '150.000';
    saldo.dispatchEvent(new Event('input'));
    await pintar();
    expect(celda(0, 0)!.classList).not.toContain('con-error');
    expect(tabla.analisis().listas).toBe(1);
    expect(anfitrion.cambios.at(-1)!.filas[0]).toEqual(jasmine.objectContaining({ cedula: '1099999001', saldo: '150.000' }));
  });

  it('pegar un bloque en una casilla lo reparte (y en la primera, reemplaza la tabla)', async () => {
    const evento = new ClipboardEvent('paste', { clipboardData: new DataTransfer(), cancelable: true });
    evento.clipboardData!.setData('text', '1099999001\t150000\t20000\n1099999002\t70000');
    celda(0, 0)!.dispatchEvent(evento);
    await pintar();
    expect(evento.defaultPrevented).toBeTrue();
    expect(tabla.analisis().conDatos).toBe(2);
    expect(tabla.filas()[1]['descuento_fondo']).toBe('');
    expect(texto()).toContain('La tabla se reemplazó con las 2 filas pegadas');
  });

  it('un valor suelto se pega como en cualquier casilla', () => {
    const evento = new ClipboardEvent('paste', { clipboardData: new DataTransfer(), cancelable: true });
    evento.clipboardData!.setData('text', '150000');
    celda(0, 1)!.dispatchEvent(evento);
    expect(evento.defaultPrevented).toBeFalse();
  });

  it('con la fila de títulos, ordena las columnas aunque vengan en otro orden', async () => {
    tabla.pegar('SALDO\tCEDULA\tCOLUMNA RARA\n150000\t1099999001\tx', 3, 2);
    await pintar();
    expect(tabla.filas()[3]).toEqual(jasmine.objectContaining({ cedula: '1099999001', saldo: '150000' }));
    expect(texto()).toContain('ordenaron por sus títulos');
    expect(texto()).toContain('COLUMNA RARA');
  });

  it('un bloque sin títulos fuera de la primera columna no se pega', async () => {
    tabla.pegar('1\t2\n3\t4', 0, 2);
    await pintar();
    expect(tabla.analisis().conDatos).toBe(0);
    expect(texto()).toContain('No se pegó nada');
  });

  it('agregar, quitar y quitar vacías', async () => {
    tabla.agregar(10);
    expect(tabla.filas().length).toBe(18);
    tabla.pegar('1\t1\n2\t2\n3\t3');
    tabla.quitar(1);
    expect(tabla.filas().map(f => f['cedula']).filter(Boolean)).toEqual(['1', '3']);
    tabla.compactar();
    expect(tabla.filas().length).toBe(2);
    tabla.vaciar();
    expect(tabla.analisis().conDatos).toBe(0);
  });

  it('con miles de filas solo dibuja las visibles (scroll virtual)', async () => {
    const bloque = Array.from({ length: 5000 }, (_, i) => `${1000000 + i}\t${i}`).join('\n');
    tabla.pegar(bloque);
    await pintar();
    await new Promise(r => setTimeout(r, 50));
    await pintar();
    expect(tabla.analisis().conDatos).toBe(5000);
    const dibujadas = raiz().querySelectorAll('.cp-vista .cp-fila').length;
    expect(dibujadas).toBeGreaterThan(0);
    expect(dibujadas).toBeLessThan(80);
    expect(texto()).toContain('5.000');
  });

  it('el filtro «con error» deja ver solo esas filas, con su número real', async () => {
    tabla.pegar('1099999001\t1\nMALA\t2\n1099999003\t3');
    await pintar();
    tabla.cambiarFiltro('error');
    await pintar();
    expect(tabla.vista().map(v => v.indice)).toEqual([1]);
    expect(raiz().querySelector('[data-celda="1-0"]')).not.toBeNull();
    expect(raiz().querySelector('[data-celda="0-0"]')).toBeNull();
  });

  it('abre un Excel en la tabla (con su hoja y sus títulos)', async () => {
    spyOn(tabla, 'leerArchivo').and.resolveTo({
      hoja: 'Saldos', hojas: ['Saldos', 'Instrucciones'],
      matriz: [['CEDULA', 'SALDO', 'DESCUENTO_FONDO'], ['1099999001', '150000', ''], ['X55', '0', '1000']],
    });
    const entrada = document.createElement('input');
    Object.defineProperty(entrada, 'files', { value: [new File(['x'], 'saldos.xlsx')] });
    await tabla.abrirExcel({ target: entrada } as unknown as Event);
    await pintar();
    expect(tabla.analisis().conDatos).toBe(2);
    expect(texto()).toContain('Se abrieron 2 filas de «saldos.xlsx»');
  });

  it('un Excel sin la fila de títulos no se carga y se explica', async () => {
    spyOn(tabla, 'leerArchivo').and.resolveTo({ hoja: 'Hoja1', hojas: ['Hoja1'], matriz: [['1099999001', '150000']] });
    const entrada = document.createElement('input');
    Object.defineProperty(entrada, 'files', { value: [new File(['x'], 'otro.xlsx')] });
    await tabla.abrirExcel({ target: entrada } as unknown as Event);
    await pintar();
    expect(tabla.analisis().conDatos).toBe(0);
    expect(texto()).toContain('no trae la fila de títulos');
  });

  it('descarga la plantilla y lo digitado con el nombre de la plantilla', async () => {
    const guardar = spyOn(tabla, 'guardarArchivo');
    await tabla.descargarPlantilla();
    expect(guardar).toHaveBeenCalledWith(jasmine.any(Blob), jasmine.stringMatching(/^plantilla_saldos_\d{4}-\d{2}-\d{2}\.xlsx$/));
    tabla.pegar('1\t1');
    await tabla.descargarDigitado();
    expect(guardar.calls.mostRecent().args[1]).toMatch(/^plantilla_saldos_digitado_/);
  });

  it('al cambiar de plantilla empieza de cero', async () => {
    tabla.pegar('1\t1');
    anfitrion.def.set(PLANTILLA_ESTADOS);
    await pintar();
    expect(tabla.analisis().conDatos).toBe(0);
    expect(tabla.columnas().map(c => c.clave)).toEqual(['cedula']);
  });

  it('cargarFilas desde la pantalla no se pisa en el primer cuadro', async () => {
    tabla.cargarFilas([{ cedula: '55', saldo: '10' }]);
    await pintar();
    expect(tabla.filas()[0]['cedula']).toBe('55');
  });
});
