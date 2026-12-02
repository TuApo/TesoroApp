import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { microtareas } from '../pruebas/datos-de-prueba';
import { ComboOficina, MercadosApi, ProductoCatalogo, Tablero } from '../servicios/mercados-api';
import { EnviarMercados } from './enviar-mercados';

const combo = (id: number, nombre: string, precio: number): ComboOficina => ({
  id, nombre, precio, descripcion: null, activo: true, orden: id, imagen_version: null,
});

const producto = (id: number, nombre: string, precio: number, categoria: string): ProductoCatalogo => ({
  id, codigo: `TS-${id}`, nombre, categoria, unidad: 'und', precio, descripcion: null, activo: true, imagen_version: null,
});

const tablero = (): Tablero => ({
  dia: '2026-11-30', minimo_por_defecto: 3, es_comercializadora: true, columnas: [], alertas: [],
  oficinas: [{ id: 1, nombre: 'Soacha', destino: 'SOACHA', encargado_nombre: null, minimo_general: null, stock_total: 2, en_camino: 0,
    por_reponer: 0, articulos: [] }],
  resumen: { oficinas: 1, oficinas_por_reponer: 0, oficinas_con_agotados: 0, unidades_en_camino: 0, vendidas_hoy: 0, valor_hoy: 0,
    vendidas_7d: 0, valor_7d: 0 },
});

describe('Enviar mercados · R4-C3 (cuántas unidades van y productos sueltos)', () => {
  let fixture: ComponentFixture<EnviarMercados>;
  let pantalla: EnviarMercados;
  let api: jasmine.SpyObj<MercadosApi>;

  const elemento = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (elemento().textContent ?? '').replace(/\s+/g, ' ');
  const pintar = async () => { fixture.detectChanges(); await fixture.whenStable(); };

  const crear = async (url = '/?oficina=1'): Promise<void> => {
    await TestBed.inject(Router).navigateByUrl(url);
    fixture = TestBed.createComponent(EnviarMercados);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    await microtareas();
    await pintar();
  };

  const opcion = (id: number) => pantalla.opciones().find(o => o.id === id)!;

  beforeEach(async () => {
    api = jasmine.createSpyObj<MercadosApi>('MercadosApi', ['tablero', 'combos', 'productos', 'imagen', 'crearEnvio', 'envios', 'kardex', 'remision']);
    api.tablero.and.returnValue(of(tablero()));
    api.combos.and.returnValue(of([combo(5, 'Combo aseo', 75000), combo(6, 'Combo 120', 120000)]));
    api.productos.and.returnValue(of({
      items: [
        producto(12, 'Bicicleta rin 26', 450000, 'Tecnología'),
        producto(13, 'Televisor 43"', 899990, 'Tecnología'),
        producto(14, 'Jabón Rey x3', 3500, 'Aseo'),
      ],
      categorias: ['Aseo', 'Tecnología'],
    }));
    api.imagen.and.returnValue(of(new Blob(['foto'], { type: 'image/jpeg' })));

    await TestBed.configureTestingModule({
      imports: [EnviarMercados],
      providers: [
        provideZonelessChangeDetection(), provideNoopAnimations(), provideRouter([]),
        { provide: MercadosApi, useValue: api },
      ],
    }).compileComponents();
  });

  afterEach(() => fixture?.destroy());

  it('con la oficina elegida, el paso 2 dice que todavía no va nada y rotula «Unidades a enviar» en cada combo', async () => {
    await crear();
    expect(pantalla.paso()).toBe(2);
    expect(texto()).toContain('Todavía no has agregado nada: pon las unidades en cada combo o busca un producto abajo.');
    expect(elemento().querySelectorAll('.mc-caja .en-cant-rotulo').length).toBe(2);
    expect(elemento().querySelector('.mc-caja .en-cant-rotulo')?.textContent?.trim()).toBe('Unidades a enviar');
    // El rótulo es la etiqueta del campo (se lee al enfocarlo).
    const rotulo = elemento().querySelector<HTMLLabelElement>('.mc-caja .en-cant-rotulo')!;
    expect(elemento().querySelector(`#${rotulo.htmlFor}`)?.tagName).toBe('INPUT');
    expect(texto()).toContain('¿No es un combo? Agrega productos del catálogo');
  });

  it('el resumen de arriba suma las unidades y el valor, lista los renglones y se vacía', async () => {
    await crear();
    pantalla.poner(opcion(5), 3);
    pantalla.sumar(opcion(6), 2);
    await pintar();

    expect(pantalla.totalUnidades()).toBe(5);
    expect(pantalla.totalValor()).toBe(3 * 75000 + 2 * 120000);
    const resumen = (elemento().querySelector('.en-resumen')?.textContent ?? '').replace(/\s+/g, ' ');
    expect(resumen).toContain('En este envío: 5 unidades');
    expect(resumen).toContain('465.000');
    expect(resumen).toContain('3 × Combo aseo');
    expect(resumen).toContain('2 × Combo 120');
    // Subtotal bajo el contador de cada combo con unidades.
    const subtotales = [...elemento().querySelectorAll('.mc-caja .en-cant-subtotal')].map(e => e.textContent ?? '');
    expect(subtotales.length).toBe(2);
    expect(subtotales[0]).toContain('225.000');
    expect(subtotales[1]).toContain('240.000');

    const vaciar = [...elemento().querySelectorAll<HTMLButtonElement>('.en-resumen button')].find(b => b.textContent?.includes('Vaciar'))!;
    vaciar.click();
    await pintar();
    expect(pantalla.totalUnidades()).toBe(0);
    expect(pantalla.oficinaId()).toBe(1);
    expect(texto()).toContain('Todavía no has agregado nada');
  });

  it('«Ver todos» lista los productos activos y «Agregar» los pone en el envío con su rótulo, contador y subtotal', async () => {
    await crear();
    const verTodos = [...elemento().querySelectorAll<HTMLButtonElement>('.en-buscador button')].find(b => b.textContent?.includes('Ver todos'))!;
    verTodos.click();
    await pintar();
    expect(pantalla.verTodos()).toBeTrue();
    expect(elemento().querySelectorAll('.en-catalogo .en-cat-item').length).toBe(3);
    expect(texto()).toContain('TS-12');

    elemento().querySelector<HTMLButtonElement>('button[aria-label="Agregar Bicicleta rin 26"]')!.click();
    await pintar();
    expect(pantalla.productosElegidos().map(p => p.id)).toEqual([12]);
    expect(pantalla.totalUnidades()).toBe(1);
    expect(pantalla.verTodos()).toBeTrue();
    expect(elemento().querySelectorAll('.en-catalogo .en-cat-item').length).toBe(2);
    const fila = elemento().querySelector('.en-elegidos .en-producto')!;
    expect(fila.querySelector('.en-cant-rotulo')?.textContent?.trim()).toBe('Unidades');
    expect(fila.querySelector('.en-cant-subtotal')?.textContent).toContain('450.000');

    pantalla.sumar(pantalla.productosElegidos()[0], 1);
    await pintar();
    expect(pantalla.totalUnidades()).toBe(2);
    expect(fila.querySelector('.en-cant-subtotal')?.textContent).toContain('900.000');
    expect(texto()).toContain('En este envío: 2 unidades');
  });

  it('el buscador sugiere desde una letra, sin tildes, y la ayuda lleva a «Nuevo producto» y a la plantilla', async () => {
    await crear();
    pantalla.buscarProducto.set('j');
    await pintar();
    expect(pantalla.sugerenciasProducto().map(p => p.id)).toEqual([14]);
    pantalla.buscarProducto.set('tecnologia');
    expect(pantalla.sugerenciasProducto().map(p => p.id)).toEqual([12, 13]);

    const enlaces = [...elemento().querySelectorAll<HTMLAnchorElement>('.en-ayuda a')].map(a => a.getAttribute('href'));
    expect(enlaces).toEqual([
      '/dashboard/comercializadora/catalogo?pestana=productos&nuevo=producto',
      '/dashboard/comercializadora/catalogo?pestana=productos',
    ]);
  });

  it('el paso 3 dice cuántas unidades van en el título y la columna se llama «Unidades»', async () => {
    await crear();
    pantalla.poner(opcion(5), 3);
    pantalla.agregarProducto(producto(14, 'Jabón Rey x3', 3500, 'Aseo'));
    await pintar();
    pantalla.irA(3);
    await pintar();
    expect(pantalla.paso()).toBe(3);
    const titulo = (elemento().querySelector('.tsr-tarjeta h2')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    expect(titulo).toContain('Envío para Soacha · 4 unidades');
    const cabeceras = [...elemento().querySelectorAll('.tsr-tarjeta thead th')].map(th => th.textContent?.trim());
    expect(cabeceras).toContain('Unidades');
    expect(cabeceras).not.toContain('Cantidad');
  });
});
