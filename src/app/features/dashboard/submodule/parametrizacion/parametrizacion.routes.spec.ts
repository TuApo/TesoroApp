import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Route, Router, provideRouter } from '@angular/router';
import { routes } from './parametrizacion.routes';
import { cambiosSinGuardarGuard } from './compartido/cambios-sin-guardar.guard';
import { routes as rutasUsers } from '../users/users.routes';

/** Árbol fijo de _coordinacion/CONTRATO.md §2: los 17 nietos del módulo. */
const NIETOS = [
  'organizacion/temporales', 'organizacion/empresas', 'organizacion/centros', 'organizacion/oficinas',
  'cargos/catalogo',
  'vacantes/resumen', 'vacantes/centros', 'vacantes/labor', 'vacantes/pago-casino', 'vacantes/beneficios',
  'documentos/tipos', 'documentos/perfiles', 'documentos/empresas', 'documentos/activacion', 'documentos/plantillas',
  'valores-legales/salario-minimo',
  'catalogos/generales',
];

@Component({ standalone: true, template: '' })
class DestinoFalsoComponent {}

function ruta(path: string): Route | undefined {
  return routes.find(r => r.path === path);
}

describe('parametrizacion.routes', () => {
  it('declara exactamente los 17 nietos del contrato, todos en lazy', () => {
    const conPantalla = routes.filter(r => !r.redirectTo).map(r => r.path);
    expect(conPantalla.sort()).toEqual([...NIETOS].sort());
    for (const p of NIETOS) {
      expect(typeof ruta(p)?.loadComponent).withContext(p).toBe('function');
    }
  });

  it('cada nieto carga un componente standalone de Angular', async () => {
    for (const p of NIETOS) {
      const cargado = await (ruta(p)!.loadComponent as () => Promise<unknown>)();
      expect(typeof cargado).withContext(p).toBe('function');
      // Los componentes compilados llevan la definición ɵcmp.
      expect((cargado as { ɵcmp?: unknown }).ɵcmp).withContext(p).toBeDefined();
    }
  });

  it('la raíz y cada grupo redirigen a su primer nieto', () => {
    const esperado: Record<string, string> = {
      '': 'vacantes/resumen',
      'organizacion': 'organizacion/temporales',
      'cargos': 'cargos/catalogo',
      'vacantes': 'vacantes/resumen',
      'documentos': 'documentos/tipos',
      'valores-legales': 'valores-legales/salario-minimo',
      'catalogos': 'catalogos/generales',
    };
    for (const [desde, hacia] of Object.entries(esperado)) {
      const r = ruta(desde);
      expect(r?.redirectTo).withContext(desde).toBe(hacia);
      expect(r?.pathMatch).withContext(desde).toBe('full');
      expect(NIETOS).withContext(desde).toContain(hacia);
    }
  });

  it('la matriz de documentos pregunta antes de salir con cambios sin guardar (canDeactivate)', () => {
    expect(ruta('documentos/empresas')?.canDeactivate).toEqual([cambiosSinGuardarGuard]);
    for (const p of NIETOS.filter(n => n !== 'documentos/empresas')) {
      expect(ruta(p)?.canDeactivate).withContext(p).toBeUndefined();
    }
  });

  it('no tiene comodín propio (lo desconocido sigue a formularios dinámicos / Inicio)', () => {
    expect(routes.some(r => r.path === '**')).toBeFalse();
  });
});

describe('users.routes: URLs viejas de parametrización', () => {
  beforeEach(() => TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([
        // Solo las redirecciones de users: los demás hijos no se instancian en esta prueba.
        { path: 'dashboard/users', children: rutasUsers.filter(r => !!r.redirectTo) },
        { path: 'dashboard/parametrizacion/:grupo/:nieto', component: DestinoFalsoComponent },
      ]),
    ],
  }));

  it('manage-vacancy-parameterization lleva a vacantes/resumen', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/dashboard/users/manage-vacancy-parameterization');
    expect(router.url).toBe('/dashboard/parametrizacion/vacantes/resumen');
  });

  it('manage-parameterization lleva a catalogos/generales', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/dashboard/users/manage-parameterization');
    expect(router.url).toBe('/dashboard/parametrizacion/catalogos/generales');
  });

  it('los destinos de las redirecciones existen en el módulo', () => {
    const destinos = rutasUsers
      .map(r => r.redirectTo)
      .filter((d): d is string => typeof d === 'string' && d.startsWith('/dashboard/parametrizacion/'))
      .map(d => d.replace('/dashboard/parametrizacion/', ''));
    expect(destinos.sort()).toEqual(['catalogos/generales', 'vacantes/resumen']);
    for (const d of destinos) expect(NIETOS).toContain(d);
  });

  it('las demás pantallas de users siguen con su componente (no se redirigen)', () => {
    for (const p of ['manage-users', 'manage-roles', 'manage-groups', 'manage-modules', 'change-password', 'create-transfer-user']) {
      const r = rutasUsers.find(x => x.path === p);
      expect(r?.component).withContext(p).toBeDefined();
      expect(r?.redirectTo).withContext(p).toBeUndefined();
    }
  });
});
