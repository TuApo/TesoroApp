import { TestBed } from '@angular/core/testing';
import { PermissionsService } from '../services/permissions.service';
import { CLAVE_VOLVER_A, RUTA_ESCANER_DOCUMENTO, RUTA_PROCESO_CONTRATACION, destinoTrasLogin } from './acceso-contratacion.guard';

/** Escáner de documento: solo quien puede LEER "Proceso de Contratación" (fail-closed). */
describe('acceso a Contratación (canReadExactRoute)', () => {
  let svc: PermissionsService;
  const conArbol = (tree: unknown) => localStorage.setItem('user', JSON.stringify({ rol: { nombre: 'CONTRATACION' }, permisos_tree: tree }));
  const proceso = (acciones: string[]) => [{
    id: 'sc', nombre: 'Selección y Contratación', ruta: '/dashboard/seleccion-y-contratacion', acciones: [],
    hijos: [{ id: 'pc', nombre: 'Proceso de Contratación', ruta: RUTA_PROCESO_CONTRATACION, acciones }],
  }];

  beforeEach(() => {
    TestBed.configureTestingModule({});
    svc = TestBed.inject(PermissionsService);
  });
  afterEach(() => localStorage.removeItem('user'));

  it('entra quien puede leer Proceso de Contratación', () => {
    conArbol(proceso(['VER']));
    expect(svc.canReadExactRoute(RUTA_PROCESO_CONTRATACION)).toBeTrue();
  });

  it('no entra quien tiene el módulo sin lectura, ni quien no lo tiene, ni sin sesión', () => {
    conArbol(proceso([]));
    expect(svc.canReadExactRoute(RUTA_PROCESO_CONTRATACION)).toBeFalse();
    conArbol([{ id: 'n', nombre: 'Nómina', ruta: '/dashboard/nomina', acciones: ['VER'] }]);
    expect(svc.canReadExactRoute(RUTA_PROCESO_CONTRATACION)).toBeFalse();
    localStorage.removeItem('user');
    expect(svc.canReadExactRoute(RUTA_PROCESO_CONTRATACION)).toBeFalse();
  });
});

describe('vuelta tras el login (destinoTrasLogin)', () => {
  afterEach(() => sessionStorage.removeItem(CLAVE_VOLVER_A));

  it('vuelve al Escáner de documento si se pidió antes del login, una sola vez', () => {
    sessionStorage.setItem(CLAVE_VOLVER_A, RUTA_ESCANER_DOCUMENTO);
    expect(destinoTrasLogin()).toBe(RUTA_ESCANER_DOCUMENTO);
    expect(destinoTrasLogin()).toBe('/dashboard');
  });

  it('vuelve a «Validar comprobante» con un número de autorización (QR de la libranza), una sola vez', () => {
    for (const destino of [
      '/dashboard/tesoreria/autorizaciones/validar/MER-261111-0007',
      '/dashboard/tesoreria/autorizaciones/validar/M940112',
      '/dashboard/tesoreria/autorizaciones/validar/MER1QOCT26-0042',
      `/dashboard/tesoreria/autorizaciones/validar/${'A'.repeat(30)}`,
    ]) {
      sessionStorage.setItem(CLAVE_VOLVER_A, destino);
      expect(destinoTrasLogin()).withContext(destino).toBe(destino);
      expect(destinoTrasLogin()).withContext(destino + ' (segunda vez)').toBe('/dashboard');
    }
  });

  it('«Validar comprobante»: cualquier variación del patrón va al dashboard (ni query, ni fragmento, ni rutas raras)', () => {
    const base = '/dashboard/tesoreria/autorizaciones/validar';
    for (const destino of [
      `${base}/mer-261111-0007`,                      // minúsculas: los números se imprimen en mayúsculas
      `${base}/MER-1?x=1`, `${base}/MER-1?codigo=MER-2`, `${base}/MER-1#a`,
      `${base}/MER%2F1`, `${base}/MER%2f..%2fusers`, `${base}/MER-1/otra`, `${base}/../../users`, `${base}/..`,
      `${base}//evil.example`, `${base}/MER_1`, `${base}/MER 1`, `${base}/MER:1`, `${base}/`, base,
      `${base}/${'A'.repeat(31)}`,
      `//evil.example${base}/MER-1`, `http://evil.example/#${base}/MER-1`, `https:${base}/MER-1`,
      `/dashboard/tesoreria/autorizaciones/bono-mercado`, `/dashboard/users/validar/MER-1`,
      ` ${base}/MER-1`, `${base}/MER-1 `, `${base}/MER-1\n/dashboard/users`,
    ]) {
      sessionStorage.setItem(CLAVE_VOLVER_A, destino);
      expect(destinoTrasLogin()).withContext(JSON.stringify(destino)).toBe('/dashboard');
    }
  });

  it('cualquier otro destino va al dashboard (no hay redirecciones abiertas)', () => {
    sessionStorage.setItem(CLAVE_VOLVER_A, 'https://evil.example/escaner-documento');
    expect(destinoTrasLogin()).toBe('/dashboard');
    sessionStorage.setItem(CLAVE_VOLVER_A, '/dashboard/users');
    expect(destinoTrasLogin()).toBe('/dashboard');
  });
});
