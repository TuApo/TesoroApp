import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { routes as rutasFarms } from '../farms/farms.routes';
import { routes as rutasPositions } from '../positions/positions.routes';
import { routes as rutasHiring } from '../hiring/hiring.routes';

/**
 * URLs viejas de las pantallas que ahora viven EMBEBIDAS en Parametrización (INTEGRADOR, 27-nov-2026).
 * V189 retira sus módulos del menú; redirigidas, el guard decide con el permiso del nieto nuevo.
 */
@Component({ standalone: true, template: '' })
class DestinoFalsoComponent {}

describe('Redirecciones de pantallas embebidas en Parametrización', () => {
  beforeEach(() => TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([
        { path: 'dashboard/farms', children: rutasFarms },
        { path: 'dashboard/positions', children: rutasPositions },
        // Solo la redirección de hiring: los demás hijos no se instancian en esta prueba.
        { path: 'dashboard/hiring', children: rutasHiring.filter(r => r.path === 'medios-difusion') },
        { path: 'dashboard/parametrizacion/:grupo/:nieto', component: DestinoFalsoComponent },
      ]),
    ],
  }));

  const casos: Array<[string, string]> = [
    ['/dashboard/farms/management-farms', '/dashboard/parametrizacion/organizacion/centros'],
    ['/dashboard/farms', '/dashboard/parametrizacion/organizacion/centros'],
    ['/dashboard/positions/manage-positions', '/dashboard/parametrizacion/cargos/catalogo'],
    ['/dashboard/positions', '/dashboard/parametrizacion/cargos/catalogo'],
    ['/dashboard/hiring/medios-difusion', '/dashboard/parametrizacion/organizacion/oficinas?pestana=medios'],
  ];

  for (const [desde, hacia] of casos) {
    it(`${desde} → ${hacia}`, async () => {
      const router = TestBed.inject(Router);
      await router.navigateByUrl(desde);
      expect(router.url).toBe(hacia);
    });
  }

  it('las demás pantallas de hiring siguen con su componente', () => {
    for (const p of ['absences', 'hiring-report', 'tarjetas', 'recruitment-pipeline']) {
      const r = rutasHiring.find(x => x.path === p);
      expect(r?.component ?? r?.loadComponent).withContext(p).toBeDefined();
      expect(r?.redirectTo).withContext(p).toBeUndefined();
    }
  });
});
