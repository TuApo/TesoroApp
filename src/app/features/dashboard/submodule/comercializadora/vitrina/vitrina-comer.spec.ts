import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { VitrinaComer, claveNombre, leerCategoria } from './vitrina-comer';

const BASE = '/gestion_tesoreria/v2/comercializadora';

const producto = (id: number, nombre: string, categoria: string, precio: number, activo = true) => ({
  id, codigo: `TS-${id}`, nombre, categoria, unidad: 'und', precio, descripcion: '43 pulgadas · Wi-Fi', activo, imagen_version: null,
});

describe('Vitrina de la comercializadora', () => {
  let fixture: ComponentFixture<VitrinaComer>;
  let vitrina: VitrinaComer;
  let http: HttpTestingController;
  const esperar = () => new Promise(r => setTimeout(r, 0));

  it('lee la categoría «X · prueba» como pasillo X marcado de prueba, y cruza nombres sin tildes', () => {
    expect(leerCategoria('Aseo · prueba')).toEqual({ pasillo: 'Aseo', deprueba: true });
    expect(leerCategoria('Tecnología')).toEqual({ pasillo: 'Tecnología', deprueba: false });
    expect(leerCategoria(null)).toEqual({ pasillo: 'Sin categoría', deprueba: false });
    expect(claveNombre('  Cámara de  seguridad ')).toBe(claveNombre('camara de seguridad'));
  });

  describe('con el catálogo cargado', () => {
    beforeEach(async () => {
      await TestBed.configureTestingModule({
        imports: [VitrinaComer],
        providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations()],
      }).compileComponents();
      http = TestBed.inject(HttpTestingController);
      fixture = TestBed.createComponent(VitrinaComer);
      vitrina = fixture.componentInstance;
      http.expectOne(r => r.url.endsWith(`${BASE}/catalogo/productos`)).flush({
        items: [
          producto(1, 'Trapero algodón 250 g con palo', 'Aseo · prueba', 5100),
          producto(2, 'Televisor 43" 4K Wi-Fi', 'Tecnología · prueba', 899990),
          producto(3, 'Escoba plástica 28 cm', 'Aseo · prueba', 8600),
          producto(4, 'Producto viejo', 'Aseo', 1000, false),
        ],
        categorias: ['Aseo · prueba', 'Tecnología · prueba'],
      });
      http.expectOne(r => r.url.endsWith(`${BASE}/catalogo/combos`)).flush([]);
      await esperar();
      http.expectOne(r => r.url.endsWith(`${BASE}/mercados/tablero`)).flush({
        dia: '2026-11-24', minimo_por_defecto: 3, es_comercializadora: true, columnas: [], alertas: [],
        oficinas: [{ id: 1, nombre: 'Soacha', destino: 'SOACHA', encargado_nombre: null, minimo_general: null, stock_total: 2, en_camino: 0, por_reponer: 0,
          articulos: [{ articulo_tipo: 'PRODUCTO', articulo_id: 2, nombre: 'Televisor', precio: 899990, activo: true, imagen_version: null, categoria: null,
            stock: 2, en_camino: 0, minimo: 1, nivel: 'OK', vendidas_hoy: 0, vendidas_7d: 0 }] }],
        resumen: { oficinas: 1, oficinas_por_reponer: 0, oficinas_con_agotados: 0, unidades_en_camino: 0, vendidas_hoy: 0, valor_hoy: 0, vendidas_7d: 0, valor_7d: 0 },
      });
      http.expectOne(r => r.url.endsWith('/gestion_tesoreria/v2/productos-especiales')).flush({
        disponible: true, parametros: { cuotas_maximas: 12, tope: 1500000, dias_minimos: 61 },
        productos: [{ id: 9, nombre: 'Televisor 43" 4K WI-FI', categoria: null, valor_referencia: 899990, activo: true }],
      });
      await esperar();
      fixture.detectChanges();
    });

    afterEach(() => http.verify());

    it('agrupa por pasillos (lo grande primero), oculta lo desactivado y marca el producto especial del bono', () => {
      expect(vitrina.pasillos().map(p => p.nombre)).toEqual(['Tecnología', 'Aseo']);
      expect(vitrina.pasillos()[1].articulos.map(a => a.producto.id)).toEqual([3, 1]);
      expect(vitrina.cuentaTodo()).toBe(3);
      const tv = vitrina.articulos().find(a => a.producto.id === 2)!;
      expect(tv.especial).toBeTrue();
      expect(tv.enOficinas).toEqual([{ oficina: 'Soacha', stock: 2 }]);
      const texto = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(texto).toContain('Bono · hasta 12 cuotas');
      expect(texto).toContain('Modo prueba');
      expect(texto).toContain('899.990');
    });

    it('busca sin importar tildes y filtra por pasillo', () => {
      vitrina.buscar.set('telev');
      expect(vitrina.filtrados().map(a => a.producto.id)).toEqual([2]);
      vitrina.buscar.set('');
      vitrina.elegirPasillo('Aseo');
      expect(vitrina.pasillos().length).toBe(1);
      expect(vitrina.filtrados().every(a => a.pasillo === 'Aseo')).toBeTrue();
    });
  });
});
