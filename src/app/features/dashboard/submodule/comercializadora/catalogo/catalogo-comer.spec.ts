import { provideZonelessChangeDetection } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { MENSAJE_IMAGEN_ILEGIBLE } from '../../tesoreria/feria/combos/reducir-imagen';
import { microtareas } from '../pruebas/datos-de-prueba';
import { MercadosApi, ProductoCatalogo } from '../servicios/mercados-api';
import { CatalogoComer } from './catalogo-comer';

const producto = (id: number, nombre: string, cambios: Partial<ProductoCatalogo> = {}): ProductoCatalogo => ({
  id, codigo: `TS-${id}`, nombre, categoria: 'Aseo', unidad: 'und', precio: 5000, descripcion: null, activo: true,
  imagen_version: null, ...cambios,
});

/** Una foto PNG de verdad (la dibuja el Chrome de las pruebas) para pasarla por `reducirImagen`. */
function fotoDePrueba(): Promise<File> {
  const lienzo = document.createElement('canvas');
  lienzo.width = 24;
  lienzo.height = 16;
  const ctx = lienzo.getContext('2d')!;
  ctx.fillStyle = '#1f7a4d';
  ctx.fillRect(0, 0, 24, 16);
  return new Promise(resolver => lienzo.toBlob(b => resolver(new File([b!], 'Bici roja.png', { type: 'image/png' })), 'image/png'));
}

/** El `change` de un `<input type=file>` con ese archivo. */
const eventoArchivo = (archivo: File): Event => ({ target: { files: [archivo], value: 'C:\\fakepath\\x' } }) as unknown as Event;

describe('Combos y productos · R4-C1 (foto y campos en «Nuevo producto»)', () => {
  let fixture: ComponentFixture<CatalogoComer>;
  let pantalla: CatalogoComer;
  let api: jasmine.SpyObj<MercadosApi>;

  const texto = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';

  const crear = async (url: string): Promise<void> => {
    await TestBed.inject(Router).navigateByUrl(url);
    fixture = TestBed.createComponent(CatalogoComer);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    await microtareas();
    fixture.detectChanges();
    await fixture.whenStable();
  };

  beforeEach(async () => {
    api = jasmine.createSpyObj<MercadosApi>('MercadosApi', [
      'combos', 'productos', 'misOficinas', 'crearProducto', 'actualizarProducto', 'subirImagen', 'quitarImagen', 'imagen',
      'combo', 'crearCombo', 'actualizarCombo', 'plantillaProductos', 'previsualizarCarga', 'aplicarCarga',
    ]);
    api.combos.and.returnValue(of([]));
    api.productos.and.returnValue(of({
      items: [producto(1, 'Escoba plástica'), producto(2, 'Trapero algodón', { imagen_version: 3, descripcion: 'Con palo', unidad: 'paquete' })],
      categorias: ['Aseo'],
    }));
    api.misOficinas.and.returnValue(of({ todas: true, es_comercializadora: true, sedes: [], oficinas: [] }));
    api.imagen.and.returnValue(of(new Blob(['foto'], { type: 'image/jpeg' })));

    await TestBed.configureTestingModule({
      imports: [CatalogoComer],
      providers: [
        provideZonelessChangeDetection(), provideNoopAnimations(), provideRouter([]),
        { provide: MercadosApi, useValue: api },
      ],
    }).compileComponents();
  });

  afterEach(() => fixture?.destroy());

  it('«?pestana=productos&nuevo=producto» abre «Nuevo producto» con el bloque de la foto y los campos nuevos', async () => {
    await crear('/?pestana=productos&nuevo=producto');
    expect(pantalla.pestana()).toBe('productos');
    expect(pantalla.pEditando()).toBe('nuevo');
    expect(pantalla.pUnidad()).toBe('und');
    const t = texto();
    expect(t).toContain('Nuevo producto');
    expect(t).toContain('Elegir foto');
    expect(t).toContain('La foto se guarda tal cual (se achica a 800 px)');
    expect(t).toContain('Unidad');
    expect(t).toContain('Descripción');
    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.ct-pf-foto input[type=file]');
    expect(input?.accept).toBe('image/jpeg,image/png,image/webp,image/*');
    expect(input?.hasAttribute('capture')).toBeFalse();
  });

  it('guarda el producto nuevo con foto: primero crearProducto y después subirImagen con el id que devolvió', async () => {
    await crear('/?pestana=productos&nuevo=producto');
    api.crearProducto.and.returnValue(of(producto(77, 'Bicicleta rin 26', { codigo: 'CM-0077', precio: 450000 })));
    api.subirImagen.and.returnValue(of({ ok: true, imagen_version: 1 }));
    pantalla.pNombre.set('Bicicleta rin 26');
    pantalla.pPrecio.set('450000');
    pantalla.pDescripcion.set(' Roja, con canasta ');

    await pantalla.elegirFotoProducto(eventoArchivo(await fotoDePrueba()));
    expect(pantalla.errorFoto()).toBeNull();
    expect(pantalla.pFoto()).not.toBeNull();
    expect(pantalla.fotoProductoVista()).toMatch(/^blob:/);

    await pantalla.guardarProducto();
    fixture.detectChanges();

    expect(api.crearProducto).toHaveBeenCalledOnceWith(jasmine.objectContaining({
      nombre: 'Bicicleta rin 26', precio: '450000', unidad: 'und', descripcion: 'Roja, con canasta', activo: true,
    }));
    expect(api.crearProducto).toHaveBeenCalledBefore(api.subirImagen);
    expect(api.subirImagen).toHaveBeenCalledTimes(1);
    const [tipo, id, blob, nombre] = api.subirImagen.calls.mostRecent().args;
    expect(tipo).toBe('PRODUCTO');
    expect(id).toBe(77);
    expect(blob.size).toBeGreaterThan(0);
    expect(['image/jpeg', 'image/webp']).toContain(blob.type);
    expect(nombre).toMatch(/^Bici-roja\.(jpg|webp)$/);
    expect(pantalla.pEditando()).toBeNull();
    expect(pantalla.pFoto()).toBeNull();
    expect(pantalla.okProducto()).toContain('Bicicleta rin 26');
    expect(pantalla.okProducto()).toContain('con su foto');
    expect(texto()).toContain('guardado con su foto');
    expect(api.productos).toHaveBeenCalledTimes(2);
  });

  it('una foto inválida muestra el error en texto sencillo y no se sube nada', async () => {
    await crear('/?pestana=productos&nuevo=producto');
    api.crearProducto.and.returnValue(of(producto(78, 'Jabón Rey')));
    pantalla.pNombre.set('Jabón Rey');

    await pantalla.elegirFotoProducto(eventoArchivo(new File(['no soy una foto'], 'lista.txt', { type: 'text/plain' })));
    fixture.detectChanges();
    expect(pantalla.errorFoto()).toBe(MENSAJE_IMAGEN_ILEGIBLE);
    expect(pantalla.pFoto()).toBeNull();
    expect(texto()).toContain(MENSAJE_IMAGEN_ILEGIBLE);

    await pantalla.guardarProducto();
    expect(api.crearProducto).toHaveBeenCalledTimes(1);
    expect(api.subirImagen).not.toHaveBeenCalled();
    expect(api.quitarImagen).not.toHaveBeenCalled();
  });

  it('quitar la foto de un producto que la tiene llama quitarImagen al guardar', async () => {
    await crear('/?editar=2');
    expect(pantalla.pestana()).toBe('productos');
    const p = pantalla.pEditando();
    expect(p !== 'nuevo' && p?.id).toBe(2);
    expect(pantalla.pUnidad()).toBe('paquete');
    expect(pantalla.pDescripcion()).toBe('Con palo');
    api.actualizarProducto.and.returnValue(of(producto(2, 'Trapero algodón', { imagen_version: 3 })));
    api.quitarImagen.and.returnValue(of({ ok: true }));

    pantalla.quitarFotoProducto();
    fixture.detectChanges();
    expect(pantalla.pQuitarFoto()).toBeTrue();
    expect(pantalla.fotoProductoVista()).toBeNull();
    expect(texto()).toContain('La foto se quitará al guardar');

    await pantalla.guardarProducto();
    expect(api.actualizarProducto).toHaveBeenCalledOnceWith(2, jasmine.objectContaining({ unidad: 'paquete', descripcion: 'Con palo' }));
    expect(api.quitarImagen).toHaveBeenCalledOnceWith('PRODUCTO', 2);
    expect(api.subirImagen).not.toHaveBeenCalled();
    expect(pantalla.okProducto()).toContain('sin foto');
  });

  it('si el producto se guardó pero la foto no, lo dice y el reintento edita ese producto (no crea otro)', async () => {
    await crear('/?pestana=productos&nuevo=producto');
    api.crearProducto.and.returnValue(of(producto(80, 'Televisor 43"', { codigo: 'CM-0080' })));
    api.subirImagen.and.returnValue(throwError(() => new HttpErrorResponse({
      status: 400, error: { codigo: 'IMAGEN_MUY_GRANDE', error: 'La imagen pesa más de 2 MB. Usa una foto más liviana.' },
    })));
    pantalla.pNombre.set('Televisor 43"');
    await pantalla.elegirFotoProducto(eventoArchivo(await fotoDePrueba()));

    await pantalla.guardarProducto();
    fixture.detectChanges();
    expect(pantalla.errorProducto()).toBe('El producto quedó guardado, pero la foto no: La imagen pesa más de 2 MB. Usa una foto más liviana.');
    const editando = pantalla.pEditando();
    expect(editando !== 'nuevo' && editando?.id).toBe(80);
    expect(pantalla.pCodigo()).toBe('CM-0080');
    expect(pantalla.pFoto()).not.toBeNull();
    expect(texto()).toContain('Editar Televisor 43"');

    api.actualizarProducto.and.returnValue(of(producto(80, 'Televisor 43"', { codigo: 'CM-0080' })));
    api.subirImagen.and.returnValue(of({ ok: true, imagen_version: 1 }));
    await pantalla.guardarProducto();
    expect(api.crearProducto).toHaveBeenCalledTimes(1);
    expect(api.actualizarProducto).toHaveBeenCalledOnceWith(80, jasmine.anything());
    expect(api.subirImagen).toHaveBeenCalledTimes(2);
    expect(api.subirImagen.calls.mostRecent().args[1]).toBe(80);
    expect(pantalla.pEditando()).toBeNull();
    expect(pantalla.errorProducto()).toBeNull();
  });
});
