import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';

import { routes } from '../../../document-management.routes';

describe('rutas de Estructura Documental', () => {
  beforeEach(() => TestBed.configureTestingModule({
    imports: [NoopAnimationsModule],
    providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: 'dashboard/document-management', children: routes }])],
  }));

  it('withholding-table lleva a la pestaña Retención', async () => {
    const r = TestBed.inject(Router);
    await r.navigateByUrl('/dashboard/document-management/withholding-table');
    expect(r.url).toBe('/dashboard/document-management/create-doc-structure?tab=retencion');
  });

  it('la pantalla anterior sigue en create-doc-structure-clasico', () => {
    expect(routes.some(x => x.path === 'create-doc-structure-clasico' && !!x.component)).toBeTrue();
    expect(routes.some(x => x.path === 'create-doc-structure' && !!x.loadComponent)).toBeTrue();
  });
});
