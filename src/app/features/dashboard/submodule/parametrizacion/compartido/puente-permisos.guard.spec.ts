import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Route, Router, provideRouter } from '@angular/router';
import { permisosLecturaGuard } from '@/app/core/guards/permisos-lectura.guard';
import { routes as rutasParametrizacion } from '../parametrizacion.routes';
import { routes as rutasUsers } from '../../users/users.routes';
import { routes as rutasFarms } from '../../farms/farms.routes';
import { ORIGEN, RUTA_RAIZ_PARAMETRIZACION } from './puente-permisos.guard';

/**
 * Guard puente (CORRECTOR, 27-nov-2026): sin V189 en el árbol, cada nieto exige el permiso del módulo
 * viejo del que hereda (misma tabla de orígenes que V189); con V189 decide `permisosLecturaGuard`.
 * Navegación real: `permisosLecturaGuard` en /dashboard (como en la app) + las rutas reales del módulo
 * con un componente vacío en lugar de cada pantalla (solo se prueba quién entra).
 */
@Component({ standalone: true, template: '' })
class VacioComponent {}

const P = '/dashboard/parametrizacion';
const NIETOS = [
  'organizacion/temporales', 'organizacion/empresas', 'organizacion/centros', 'organizacion/oficinas',
  'cargos/catalogo',
  'vacantes/resumen', 'vacantes/centros', 'vacantes/labor', 'vacantes/pago-casino', 'vacantes/beneficios',
  'documentos/tipos', 'documentos/perfiles', 'documentos/empresas', 'documentos/activacion', 'documentos/plantillas',
  'valores-legales/salario-minimo',
  'catalogos/generales',
];

/** Lo que cada nieto hereda (V189 §4). */
const ORIGENES: Record<string, string[]> = {
  'organizacion/centros': [ORIGEN.PV, ORIGEN.CC],
  'organizacion/oficinas': [ORIGEN.PV, ORIGEN.MD],
  'cargos/catalogo': [ORIGEN.PV, ORIGEN.CG],
  'documentos/plantillas': [ORIGEN.DP],
  'catalogos/generales': [ORIGEN.PA],
};
const origenesDe = (n: string) => ORIGENES[n] ?? [ORIGEN.PV];

function sinPantallas(rs: Route[]): Route[] {
  return rs.map(r => (r.loadComponent ? { ...r, loadComponent: undefined, component: VacioComponent } : r));
}

/** Árbol viejo (antes de V189): Administracion con los módulos dados y sus acciones. */
function arbolViejo(modulos: Record<string, string[]>) {
  return [{
    id: 'adm', nombre: 'Administracion', ruta: null, acciones: [],
    hijos: Object.entries(modulos).map(([ruta, acciones], i) => ({ id: `m${i}`, nombre: ruta, ruta, acciones })),
  }];
}

/** Árbol con V189: la raíz nueva y sus nietos, cada uno con sus acciones. */
function arbolV189(acciones: Record<string, string[]>) {
  return [{
    id: 'raiz', nombre: 'Parametrizacion', ruta: RUTA_RAIZ_PARAMETRIZACION, acciones: [],
    hijos: NIETOS.map(n => ({ id: n, nombre: n, ruta: `${P}/${n}`, acciones: acciones[n] ?? [] })),
  }];
}

function conArbol(tree: unknown): void {
  localStorage.setItem('user', JSON.stringify({ rol: { nombre: 'CONTRATACION' }, permisos_tree: tree }));
}

describe('Parametrización: guard puente de permisos', () => {
  let router: Router;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([
          {
            path: 'dashboard', canActivateChild: [permisosLecturaGuard], children: [
              { path: '', pathMatch: 'full', component: VacioComponent },
              { path: 'parametrizacion', children: sinPantallas(rutasParametrizacion) },
              { path: 'users', children: rutasUsers.filter(r => !!r.redirectTo) },
              { path: 'farms', children: rutasFarms.filter(r => !!r.redirectTo) },
            ],
          },
        ]),
      ],
    });
    router = TestBed.inject(Router);
  });
  afterEach(() => localStorage.removeItem('user'));

  async function ir(url: string): Promise<string> {
    await router.navigateByUrl(url);
    return router.url;
  }

  it('los 17 nietos llevan el guard puente', () => {
    for (const n of NIETOS) {
      const r = rutasParametrizacion.find(x => x.path === n);
      expect(r?.canActivate?.length).withContext(n).toBe(1);
    }
  });

  it('sin V189: quien no lee ningún módulo viejo no entra a ningún nieto (antes: fail-open)', async () => {
    conArbol(arbolViejo({ '/dashboard/nomina': ['VER'] }));
    for (const n of NIETOS) expect(await ir(`${P}/${n}`)).withContext(n).toBe('/dashboard');
  });

  it('sin V189: cada nieto deja entrar a quien lee alguno de SUS orígenes, y a nadie más', async () => {
    const todos = Object.values(ORIGEN);
    for (const origen of todos) {
      conArbol(arbolViejo({ [origen]: ['LEER'] }));
      for (const n of NIETOS) {
        const esperado = origenesDe(n).includes(origen) ? `${P}/${n}` : '/dashboard';
        expect(await ir(`${P}/${n}`)).withContext(`${origen} → ${n}`).toBe(esperado);
      }
    }
  });

  it('sin V189: un módulo viejo SIN lectura no cuenta', async () => {
    conArbol(arbolViejo({ [ORIGEN.PV]: ['CREAR'] }));
    expect(await ir(`${P}/vacantes/resumen`)).toBe('/dashboard');
  });

  it('sin V189: las URLs viejas redirigidas siguen exigiendo el permiso del módulo viejo', async () => {
    conArbol(arbolViejo({ '/dashboard/nomina': ['VER'] }));
    expect(await ir('/dashboard/users/manage-vacancy-parameterization')).toBe('/dashboard');
    expect(await ir('/dashboard/users/manage-parameterization')).toBe('/dashboard');
    expect(await ir('/dashboard/farms/management-farms')).toBe('/dashboard');

    conArbol(arbolViejo({ [ORIGEN.PV]: ['LEER'], [ORIGEN.CC]: ['VER'] }));
    expect(await ir('/dashboard/users/manage-vacancy-parameterization')).toBe(`${P}/vacantes/resumen`);
    expect(await ir('/dashboard/farms/management-farms')).toBe(`${P}/organizacion/centros`);
    expect(await ir('/dashboard/users/manage-parameterization')).toBe('/dashboard');
  });

  it('sin sesión / sin árbol: niega (fail-closed)', async () => {
    localStorage.removeItem('user');
    expect(await ir(`${P}/vacantes/resumen`)).toBe('/dashboard');
  });

  it('con V189: decide el nieto nuevo (el puente no estorba ni abre)', async () => {
    conArbol(arbolV189({ 'vacantes/resumen': ['LEER'], 'organizacion/centros': ['LEER'] }));
    expect(await ir(`${P}/vacantes/resumen`)).toBe(`${P}/vacantes/resumen`);
    expect(await ir(`${P}/organizacion/centros`)).toBe(`${P}/organizacion/centros`);
    // Sin lectura en el nieto: lo saca permisosLecturaGuard aunque lea la raíz.
    expect(await ir(`${P}/catalogos/generales`)).toBe('/dashboard');
    expect(await ir(`${P}/documentos/plantillas`)).toBe('/dashboard');
  });

  it('con V189 y sin ningún nieto legible: no entra a ninguno', async () => {
    conArbol(arbolV189({}));
    for (const n of NIETOS) expect(await ir(`${P}/${n}`)).withContext(n).toBe('/dashboard');
  });
});
