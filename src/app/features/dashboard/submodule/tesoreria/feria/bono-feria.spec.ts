import { ChangeDetectionStrategy, Component, provideZonelessChangeDetection } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { BonoFeria } from './bono-feria';
import { CombosFeria } from './combos/combos-feria';
import { ExternosFeria } from './externos/externos-feria';
import { routes } from './feria.routes';
import { VentaFeria } from './venta/venta-feria';


@Component({ changeDetection: ChangeDetectionStrategy.OnPush, selector: 'app-tes-feria-venta', standalone: true, template: 'PESTAÑA VENTA' })
class VentaDePrueba { }

@Component({ changeDetection: ChangeDetectionStrategy.OnPush, selector: 'app-tes-feria-combos', standalone: true, template: 'PESTAÑA COMBOS' })
class CombosDePrueba { }

describe('BonoFeria (una pantalla, dos pestañas con su URL)', () => {

  /** Las mismas rutas del árbol, con las dos pestañas cambiadas por dobles (cada una tiene su propia prueba). */
  const rutasDePrueba = [{
    path: 'feria',
    component: BonoFeria,
    children: [
      { path: '', pathMatch: 'full' as const, component: VentaDePrueba },
      { path: 'venta', pathMatch: 'full' as const, redirectTo: '' },
      { path: 'combos', component: CombosDePrueba },
      { path: 'externos', component: CombosDePrueba },
    ],
  }];

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideRouter(rutasDePrueba), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
  });

  const enlaces = (raiz: HTMLElement) => Array.from(raiz.querySelectorAll<HTMLAnchorElement>('a.autz-pestana'));

  it('/feria abre la pestaña Venta, marcada como la actual', async () => {
    const arnes = await RouterTestingHarness.create('/feria');
    const raiz = arnes.routeNativeElement as HTMLElement;
    expect(raiz.textContent).toContain('Bono feria');
    expect(raiz.textContent).toContain('PESTAÑA VENTA');
    const [venta, combos] = enlaces(raiz);
    expect(venta.textContent).toContain('Venta');
    expect(combos.textContent).toContain('Combos');
    expect(venta.classList.contains('activa')).toBeTrue();
    expect(venta.getAttribute('aria-current')).toBe('page');
    expect(combos.classList.contains('activa')).toBeFalse();
    expect(combos.getAttribute('href')).toBe('/feria/combos');
    expect(venta.getAttribute('href')).toBe('/feria');
  });

  it('/feria/combos abre la pestaña Combos y la URL lo refleja; tocar «Venta» vuelve a /feria', async () => {
    const arnes = await RouterTestingHarness.create('/feria/combos');
    const raiz = arnes.routeNativeElement as HTMLElement;
    expect(raiz.textContent).toContain('PESTAÑA COMBOS');
    const [venta, combos] = enlaces(raiz);
    expect(combos.classList.contains('activa')).toBeTrue();
    expect(venta.classList.contains('activa')).toBeFalse();

    venta.click();
    await arnes.fixture.whenStable();
    arnes.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/feria');
    expect(raiz.textContent).toContain('PESTAÑA VENTA');
  });

  it('/feria/venta lleva a la misma pestaña Venta (redirige a /feria)', async () => {
    const arnes = await RouterTestingHarness.create('/feria/venta');
    expect(TestBed.inject(Router).url).toBe('/feria');
    expect((arnes.routeNativeElement as HTMLElement).textContent).toContain('PESTAÑA VENTA');
  });

  it('las rutas del árbol registran exactamente eso: el marco, Venta por defecto, el atajo /venta y Combos', async () => {
    expect(routes.length).toBe(1);
    const marco = routes[0];
    expect(marco.path).toBe('');
    expect(await (marco.loadComponent as () => Promise<unknown>)()).toBe(BonoFeria);
    const hijas = marco.children ?? [];
    expect(hijas.map(h => h.path)).toEqual(['', 'venta', 'combos', 'externos']);
    expect(await (hijas[0].loadComponent as () => Promise<unknown>)()).toBe(VentaFeria);
    expect(hijas[0].pathMatch).toBe('full');
    expect(hijas[1].redirectTo).toBe('');
    expect(await (hijas[2].loadComponent as () => Promise<unknown>)()).toBe(CombosFeria);
    expect(await (hijas[3].loadComponent as () => Promise<unknown>)()).toBe(ExternosFeria);
  });

  it('R4-C4: sin permiso (403) o con un servidor viejo, la pestaña «Proveedores externos» no aparece', async () => {
    const arnes = await RouterTestingHarness.create('/feria');
    TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('/gestion_tesoreria/v2/feria/externos/condiciones'))
      .flush({ mensaje: 'no' }, { status: 403, statusText: 'Forbidden' });
    arnes.detectChanges();
    await arnes.fixture.whenStable();
    const lista = enlaces(arnes.routeNativeElement as HTMLElement);
    expect(lista.length).toBe(2);
    expect(lista.some(a => (a.textContent ?? '').includes('Proveedores externos'))).toBeFalse();
  });

  it('R4-C4: si el servidor la ofrece, la pestaña «Proveedores externos» lleva a /feria/externos', async () => {
    const arnes = await RouterTestingHarness.create('/feria');
    TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('/externos/condiciones')).flush({ activo: true, proveedores: [] });
    arnes.detectChanges();
    await arnes.fixture.whenStable();
    const lista = enlaces(arnes.routeNativeElement as HTMLElement);
    expect(lista.length).toBe(3);
    expect(lista[2].textContent).toContain('Proveedores externos');
    expect(lista[2].getAttribute('href')).toBe('/feria/externos');
  });

  it('no hay mini tablero (16-nov: las cifras del mes no les competen a quienes venden) y el marco no consulta cifras', async () => {
    const arnes = await RouterTestingHarness.create('/feria');
    for (const url of ['/feria', '/feria/combos']) {
      await arnes.navigateByUrl(url);
      const raiz = arnes.routeNativeElement as HTMLElement;
      expect(raiz.textContent).withContext(url).toContain(url === '/feria' ? 'PESTAÑA VENTA' : 'PESTAÑA COMBOS');
      expect(raiz.querySelector('app-tes-mini-tablero')).withContext(url).toBeNull();
      expect(raiz.querySelector('.bf-mini')).withContext(url).toBeNull();
      expect(raiz.querySelector('h1')?.textContent).withContext(url).toContain('Bono feria');
    }
    // El marco (con las pestañas dobles) solo pregunta si ofrece «Proveedores externos» (R4-C4); nada de cifras del mes.
    const http = TestBed.inject(HttpTestingController);
    for (const r of http.match(() => true)) {
      expect(r.request.url).toContain('/gestion_tesoreria/v2/feria/externos/condiciones');
      r.flush({ activo: true, proveedores: [] });
    }
    http.verify();
  });
});
