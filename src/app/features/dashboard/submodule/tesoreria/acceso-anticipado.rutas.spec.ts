import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, Routes, provideRouter } from '@angular/router';
import {
  CLAVE_ACCESO_ANTICIPADO,
  TESORERIA_NUEVA_PUBLICADA,
  tesoreriaNuevaVisible,
} from './acceso-anticipado';

/**
 * Spec de la sesión de pruebas (nov-2026). Fija el interruptor de las pantallas NUEVAS de tesorería
 * y comercializadora: mientras no se publiquen, sus URL no existen para nadie que no lo haya
 * activado en su navegador, y las URL de siempre (`/dashboard/tesoreria`, `/dashboard/comercializadora`
 * a secas) siguen redirigiendo a donde redirigían.
 *
 * Vale igual cuando se publique (`TESORERIA_NUEVA_PUBLICADA = true`): entonces solo exige que las
 * pantallas se vean siempre.
 *
 * A propósito NO importa `features/dashboard/routes.ts`: arrastra todas las rutas perezosas de la
 * aplicación al paquete de pruebas y agota la memoria del compilador. El dibujo de rutas de abajo
 * copia el del dashboard y usa el guard real; que `routes.ts` lo siga cumpliendo (redirección exacta
 * antes, `canMatch` después) se comprueba leyendo el archivo en la verificación de cada despliegue.
 */

@Component({ template: 'pantalla de siempre' })
class PantallaDeSiempre {}
@Component({ template: 'pantalla nueva' })
class PantallaNueva {}
@Component({ template: 'inicio' })
class Inicio {}

/** El mismo dibujo que `features/dashboard/routes.ts`, con el guard REAL. */
const RUTAS_COMO_LAS_DEL_DASHBOARD: Routes = [
  { path: '', component: Inicio, pathMatch: 'full' },
  { path: 'treasury/manage-workers', component: PantallaDeSiempre },
  { path: 'tesoreria', redirectTo: 'treasury/manage-workers', pathMatch: 'full' },
  {
    path: 'tesoreria',
    canMatch: [tesoreriaNuevaVisible],
    loadChildren: () => Promise.resolve([{ path: 'historial', component: PantallaNueva }] as Routes),
  },
  { path: '**', redirectTo: '' },
];

describe('Interruptor de la tesorería nueva (acceso anticipado)', () => {
  let guardado: string | null;

  beforeEach(() => {
    guardado = localStorage.getItem(CLAVE_ACCESO_ANTICIPADO);
    localStorage.removeItem(CLAVE_ACCESO_ANTICIPADO);
  });

  afterEach(() => {
    if (guardado === null) localStorage.removeItem(CLAVE_ACCESO_ANTICIPADO);
    else localStorage.setItem(CLAVE_ACCESO_ANTICIPADO, guardado);
  });

  describe('tesoreriaNuevaVisible()', () => {
    it('sin la clave en el navegador solo se ve si ya está publicada', () => {
      expect(tesoreriaNuevaVisible()).toBe(TESORERIA_NUEVA_PUBLICADA);
    });

    it('con la clave en «1» se ve', () => {
      localStorage.setItem(CLAVE_ACCESO_ANTICIPADO, '1');
      expect(tesoreriaNuevaVisible()).toBeTrue();
    });

    it('cualquier otro valor de la clave NO la enciende', () => {
      for (const valor of ['', '0', 'true', 'TRUE', ' 1', '1 ', 'si', 'null']) {
        localStorage.setItem(CLAVE_ACCESO_ANTICIPADO, valor);
        expect(tesoreriaNuevaVisible()).withContext(`valor «${valor}»`).toBe(TESORERIA_NUEVA_PUBLICADA);
      }
    });

    it('si el almacenamiento falla se comporta como apagado, sin lanzar', () => {
      spyOn(Storage.prototype, 'getItem').and.throwError('almacenamiento bloqueado');
      expect(() => tesoreriaNuevaVisible()).not.toThrow();
      expect(tesoreriaNuevaVisible()).toBe(TESORERIA_NUEVA_PUBLICADA);
    });
  });

  describe('comportamiento del enrutador con ese dibujo de rutas', () => {
    let router: Router;

    beforeEach(() => {
      TestBed.configureTestingModule({ providers: [provideRouter(RUTAS_COMO_LAS_DEL_DASHBOARD)] });
      router = TestBed.inject(Router);
    });

    it('«/tesoreria» a secas redirige a la pantalla de siempre, encendido o apagado', async () => {
      await router.navigateByUrl('/tesoreria');
      expect(router.url).toBe('/treasury/manage-workers');

      localStorage.setItem(CLAVE_ACCESO_ANTICIPADO, '1');
      await router.navigateByUrl('/');
      await router.navigateByUrl('/tesoreria');
      expect(router.url).toBe('/treasury/manage-workers');
    });

    it('apagado: «/tesoreria/historial» no existe (cae en la ruta comodín, como antes de crearse)', async () => {
      if (TESORERIA_NUEVA_PUBLICADA) {
        pending('Las pantallas ya están publicadas: el interruptor no aplica.');
        return;
      }
      await router.navigateByUrl('/tesoreria/historial');
      expect(router.url).toBe('/');
    });

    it('encendido en este navegador: «/tesoreria/historial» abre la pantalla nueva', async () => {
      localStorage.setItem(CLAVE_ACCESO_ANTICIPADO, '1');
      await router.navigateByUrl('/tesoreria/historial');
      expect(router.url).toBe('/tesoreria/historial');
    });

    it('al apagarlo de nuevo, la URL vuelve a no existir', async () => {
      if (TESORERIA_NUEVA_PUBLICADA) {
        pending('Las pantallas ya están publicadas: el interruptor no aplica.');
        return;
      }
      localStorage.setItem(CLAVE_ACCESO_ANTICIPADO, '1');
      await router.navigateByUrl('/tesoreria/historial');
      expect(router.url).toBe('/tesoreria/historial');

      localStorage.removeItem(CLAVE_ACCESO_ANTICIPADO);
      await router.navigateByUrl('/');
      await router.navigateByUrl('/tesoreria/historial');
      expect(router.url).toBe('/');
    });
  });
});
