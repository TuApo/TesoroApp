/**
 * Modo aspirante (18-nov-2026): el aspirante nunca cae en el Inicio de empleado y ninguna guarda lo
 * rebota en bucle. Personal y OPERARIO, igual que antes.
 */
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, Routes, UrlTree, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import Swal from 'sweetalert2';

import { RUTA_ASPIRANTE } from '../utils/modo-aspirante';
import {
  aspiranteFueraDeSuFormulario, destinoSiNiegaAspirante, estaBajoRutaAspirante, inicioAspiranteGuard,
} from './inicio-aspirante.guard';
import { permisosLecturaGuard } from './permisos-lectura.guard';
import { accesoContratacionGuard, RUTA_ESCANER_DOCUMENTO, RUTA_PROCESO_CONTRATACION } from './acceso-contratacion.guard';
import { CLAVE_CAMBIO_PENDIENTE, RUTA_CAMBIO_PASSWORD, cambioPasswordGuard } from './cambio-password.guard';

/** Nodo del árbol de permisos. `leer` = con VER; sin él el módulo existe pero no se lee. */
const nodo = (ruta: string, leer: boolean, hijos: unknown[] = []) =>
  ({ id: ruta, nombre: ruta, ruta, acciones: leer ? ['VER'] : [], hijos });

/** Árbol completo como lo manda ms-auth-admin: todos los módulos, legibles o no. */
function arbol({ aspirante = true, nomina = false, contratacion = false } = {}) {
  return [
    nodo('/dashboard/aspirante', aspirante),
    nodo('/dashboard/nomina', nomina),
    nodo('/dashboard/users/manage-users', false),
    nodo('/dashboard/seleccion-y-contratacion', contratacion, [nodo(RUTA_PROCESO_CONTRATACION, contratacion)]),
  ];
}

function sesion(rol: string, roles: string[] = [rol], tree: unknown = arbol()): void {
  localStorage.setItem('token', 't');
  localStorage.setItem('user', JSON.stringify({
    id: 'u', rol: { nombre: rol }, roles: roles.map((nombre) => ({ nombre })), permisos_tree: tree,
  }));
}

function limpiar(): void {
  for (const k of ['token', 'user', CLAVE_CAMBIO_PENDIENTE]) localStorage.removeItem(k);
}

const estado = (url: string) => ({ url } as RouterStateSnapshot);
const ruta = {} as ActivatedRouteSnapshot;
const texto = (r: unknown) => (r instanceof UrlTree ? TestBed.inject(Router).serializeUrl(r) : r);

describe('estaBajoRutaAspirante', () => {
  it('su formulario y sus pantallas, con o sin query, fragmento o barra final', () => {
    for (const url of [
      RUTA_ASPIRANTE, `${RUTA_ASPIRANTE}/`, `${RUTA_ASPIRANTE}/general`, `${RUTA_ASPIRANTE}/familia?candidato=9`,
      `${RUTA_ASPIRANTE}#x`, `${RUTA_ASPIRANTE}?candidato=1`,
    ]) {
      expect(estaBajoRutaAspirante(url)).withContext(url).toBeTrue();
    }
  });

  it('nada más (tampoco rutas que solo empiezan igual)', () => {
    for (const url of ['/dashboard', '/dashboard/aspirantes', '/dashboard/aspirante-x', '/dashboard/nomina',
      '/aspirante', '', '/dashboard/hiring/aspirante']) {
      expect(estaBajoRutaAspirante(url)).withContext(url).toBeFalse();
    }
  });
});

describe('destinoSiNiegaAspirante', () => {
  afterEach(limpiar);

  it('aspirante: a su formulario; si lo negado ya es su formulario, deja pasar (sin bucle)', () => {
    sesion('ASPIRANTE');
    expect(destinoSiNiegaAspirante('/dashboard/nomina')).toBe(RUTA_ASPIRANTE);
    expect(destinoSiNiegaAspirante('/dashboard')).toBe(RUTA_ASPIRANTE);
    expect(destinoSiNiegaAspirante(`${RUTA_ASPIRANTE}/general`)).toBeTrue();
  });

  it('SIN-ASIGNAR a secas también es aspirante', () => {
    sesion('SIN-ASIGNAR');
    expect(destinoSiNiegaAspirante('/dashboard/nomina')).toBe(RUTA_ASPIRANTE);
  });

  it('personal, OPERARIO, OPERARIO + SIN-ASIGNAR, OPERARIO + ASPIRANTE y sin sesión: null (cada guarda sigue igual)', () => {
    for (const [rol, roles] of [
      ['ADMIN', ['ADMIN']], ['CONTRATACION', ['CONTRATACION']], ['OPERARIO', ['OPERARIO']],
      ['SIN-ASIGNAR', ['SIN-ASIGNAR', 'OPERARIO']], ['ASPIRANTE', ['ASPIRANTE', 'CONTRATACION']],
      // Corrector 18-nov: con OPERARIO al lado no hay modo aspirante (el gateway le deja todo lo de OPERARIO).
      ['ASPIRANTE', ['ASPIRANTE', 'OPERARIO']], ['OPERARIO', ['OPERARIO', 'ASPIRANTE']],
    ] as const) {
      sesion(rol, [...roles]);
      expect(destinoSiNiegaAspirante('/dashboard/nomina')).withContext(roles.join('+')).toBeNull();
      expect(destinoSiNiegaAspirante(RUTA_ASPIRANTE)).withContext(roles.join('+')).toBeNull();
    }
    limpiar();
    expect(destinoSiNiegaAspirante('/dashboard/nomina')).toBeNull();
  });
});

describe('aspiranteFueraDeSuFormulario', () => {
  afterEach(limpiar);

  it('aspirante: todo lo que no sea su formulario ni Cambiar contraseña, modelado o no en el árbol', () => {
    sesion('ASPIRANTE');
    for (const url of ['/dashboard', '/dashboard/hiring', '/dashboard/hiring/absences', '/dashboard/no-existe',
      '/dashboard/cumpleanos/aporte/abc', '/dashboard/users/perfil', '/dashboard/aspirantes', '/dashboard/users/change-passwordx']) {
      expect(aspiranteFueraDeSuFormulario(url)).withContext(url).toBeTrue();
    }
    for (const url of [RUTA_ASPIRANTE, `${RUTA_ASPIRANTE}/familia?candidato=3`, RUTA_CAMBIO_PASSWORD,
      `${RUTA_CAMBIO_PASSWORD}?x=1`, `${RUTA_CAMBIO_PASSWORD}/`]) {
      expect(aspiranteFueraDeSuFormulario(url)).withContext(url).toBeFalse();
    }
  });

  it('fuera del modo aspirante (personal, OPERARIO, ASPIRANTE + OPERARIO, sin sesión): false', () => {
    for (const [rol, roles] of [
      ['CONTRATACION', ['CONTRATACION']], ['OPERARIO', ['OPERARIO']], ['ASPIRANTE', ['ASPIRANTE', 'OPERARIO']],
    ] as const) {
      sesion(rol, [...roles]);
      expect(aspiranteFueraDeSuFormulario('/dashboard/hiring/absences')).withContext(roles.join('+')).toBeFalse();
    }
    limpiar();
    expect(aspiranteFueraDeSuFormulario('/dashboard/hiring/absences')).toBeFalse();
  });
});

describe('guardas sueltas en modo aspirante', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));
  afterEach(limpiar);

  const correr = (fn: () => unknown) => texto(TestBed.runInInjectionContext(fn));

  it('inicioAspiranteGuard: aspirante → su formulario; personal y OPERARIO pasan', () => {
    sesion('ASPIRANTE');
    expect(correr(() => inicioAspiranteGuard(ruta, estado('/dashboard')))).toBe(RUTA_ASPIRANTE);
    sesion('SIN-ASIGNAR');
    expect(correr(() => inicioAspiranteGuard(ruta, estado('/dashboard')))).toBe(RUTA_ASPIRANTE);
    for (const rol of ['ADMIN', 'CONTRATACION', 'OPERARIO']) {
      sesion(rol);
      expect(correr(() => inicioAspiranteGuard(ruta, estado('/dashboard')))).withContext(rol).toBeTrue();
    }
    limpiar();
    expect(correr(() => inicioAspiranteGuard(ruta, estado('/dashboard')))).withContext('sin sesión').toBeTrue();
  });

  it('permisosLecturaGuard: al aspirante lo negado lo lleva a su formulario, no al Inicio', () => {
    sesion('ASPIRANTE');
    expect(correr(() => permisosLecturaGuard(ruta, estado('/dashboard/nomina/novedades')))).toBe(RUTA_ASPIRANTE);
    expect(correr(() => permisosLecturaGuard(ruta, estado(`${RUTA_ASPIRANTE}/general`)))).toBeTrue();
    // Cambiar contraseña pasa (no está negada en el árbol)…
    expect(correr(() => permisosLecturaGuard(ruta, estado(RUTA_CAMBIO_PASSWORD)))).toBeTrue();
    // …pero lo demás que el árbol NO modela ya no: antes /dashboard/hiring abría Ausentismos.
    for (const url of ['/dashboard/hiring/absences', '/dashboard/cumpleanos/aporte/abc', '/dashboard/no-existe']) {
      expect(correr(() => permisosLecturaGuard(ruta, estado(url)))).withContext(url).toBe(RUTA_ASPIRANTE);
    }
  });

  it('permisosLecturaGuard: personal, OPERARIO y ASPIRANTE + OPERARIO siguen pasando lo no modelado', () => {
    for (const [rol, roles] of [
      ['CONTRATACION', ['CONTRATACION']], ['OPERARIO', ['OPERARIO']], ['ASPIRANTE', ['ASPIRANTE', 'OPERARIO']],
    ] as const) {
      sesion(rol, [...roles]);
      expect(correr(() => permisosLecturaGuard(ruta, estado('/dashboard/hiring/absences')))).withContext(roles.join('+')).toBeTrue();
    }
  });

  it('permisosLecturaGuard: árbol viejo sin lectura de Aspirante → deja entrar a su formulario (no se rebota a sí mismo)', () => {
    sesion('ASPIRANTE', ['ASPIRANTE'], arbol({ aspirante: false }));
    expect(correr(() => permisosLecturaGuard(ruta, estado(RUTA_ASPIRANTE)))).toBeTrue();
    expect(correr(() => permisosLecturaGuard(ruta, estado(`${RUTA_ASPIRANTE}/familia?candidato=3`)))).toBeTrue();
    // Lo demás sigue negado y va a su formulario.
    expect(correr(() => permisosLecturaGuard(ruta, estado('/dashboard/nomina')))).toBe(RUTA_ASPIRANTE);
  });

  it('permisosLecturaGuard: personal y OPERARIO, igual que antes (al Inicio, también desde Aspirante)', () => {
    for (const rol of ['CONTRATACION', 'OPERARIO']) {
      sesion(rol, [rol], arbol({ aspirante: false }));
      expect(correr(() => permisosLecturaGuard(ruta, estado('/dashboard/nomina')))).withContext(rol).toBe('/dashboard');
      expect(correr(() => permisosLecturaGuard(ruta, estado(RUTA_ASPIRANTE)))).withContext(rol).toBe('/dashboard');
    }
    sesion('CONTRATACION', ['CONTRATACION'], arbol({ nomina: true }));
    expect(correr(() => permisosLecturaGuard(ruta, estado('/dashboard/nomina')))).toBeTrue();
  });

  it('accesoContratacionGuard: aspirante → su formulario y sin aviso; personal sin acceso → Inicio con aviso', async () => {
    const fire = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: true } as any);
    const esperarAviso = () => new Promise((r) => setTimeout(r, 450));

    sesion('ASPIRANTE');
    expect(correr(() => accesoContratacionGuard(ruta, estado(RUTA_ESCANER_DOCUMENTO)))).toBe(RUTA_ASPIRANTE);
    await esperarAviso();
    expect(fire).not.toHaveBeenCalled();

    sesion('NOMINA');
    expect(correr(() => accesoContratacionGuard(ruta, estado(RUTA_ESCANER_DOCUMENTO)))).toBe('/dashboard');
    await esperarAviso();
    expect(fire).toHaveBeenCalledTimes(1);

    sesion('CONTRATACION', ['CONTRATACION'], arbol({ contratacion: true }));
    expect(correr(() => accesoContratacionGuard(ruta, estado(RUTA_ESCANER_DOCUMENTO)))).toBeTrue();
  });
});

@Component({ template: 'pantalla' })
class Pantalla {}

/**
 * Con el router de verdad y las mismas guardas, en el mismo orden, que features/dashboard/routes.ts:
 * aquí se vería un bucle (la navegación no terminaría y la prueba se colgaría).
 */
describe('navegación del dashboard en modo aspirante (router real)', () => {
  const rutas: Routes = [
    {
      path: 'dashboard',
      canActivateChild: [cambioPasswordGuard, permisosLecturaGuard],
      children: [
        { path: '', canActivate: [inicioAspiranteGuard], component: Pantalla },
        { path: 'nomina', component: Pantalla },
        // Sin nodo en el árbol de prueba (como /dashboard/hiring/absences en db_admin).
        { path: 'hiring', children: [
          { path: '', redirectTo: 'absences', pathMatch: 'full' },
          { path: 'absences', component: Pantalla },
        ] },
        { path: 'aspirante', children: [
          { path: '', redirectTo: 'general', pathMatch: 'full' },
          { path: 'general', component: Pantalla },
        ] },
        { path: 'users/change-password', component: Pantalla },
        { path: '**', redirectTo: '' },
      ],
    },
  ];

  let harness: RouterTestingHarness;
  const ir = async (url: string) => {
    await harness.navigateByUrl(url);
    return TestBed.inject(Router).url;
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideRouter(rutas)] });
    harness = await RouterTestingHarness.create();
  });
  afterEach(limpiar);

  it('aspirante: Inicio, comodín y pantallas negadas terminan en su formulario', async () => {
    sesion('ASPIRANTE');
    expect(await ir('/dashboard')).toBe(`${RUTA_ASPIRANTE}/general`);
    expect(await ir('/dashboard/no-existe')).toBe(`${RUTA_ASPIRANTE}/general`);
    expect(await ir('/dashboard/nomina')).toBe(`${RUTA_ASPIRANTE}/general`);
    // Lo que el árbol no modela tampoco (antes se quedaba en Ausentismos).
    expect(await ir('/dashboard/hiring')).toBe(`${RUTA_ASPIRANTE}/general`);
    expect(await ir(RUTA_CAMBIO_PASSWORD)).toBe(RUTA_CAMBIO_PASSWORD);
  });

  it('aspirante con árbol viejo (Aspirante sin lectura): entra a su formulario, sin bucle', async () => {
    sesion('ASPIRANTE', ['ASPIRANTE'], arbol({ aspirante: false }));
    expect(await ir('/dashboard')).toBe(`${RUTA_ASPIRANTE}/general`);
    expect(await ir('/dashboard/nomina')).toBe(`${RUTA_ASPIRANTE}/general`);
  });

  it('aspirante con clave temporal: primero a cambiarla, también desde el Inicio', async () => {
    sesion('ASPIRANTE');
    localStorage.setItem(CLAVE_CAMBIO_PENDIENTE, '1');
    expect(await ir('/dashboard')).toBe(RUTA_CAMBIO_PASSWORD);
    expect(await ir(RUTA_ASPIRANTE)).toBe(RUTA_CAMBIO_PASSWORD);
  });

  it('personal y OPERARIO: Inicio como siempre; lo negado vuelve al Inicio', async () => {
    for (const rol of ['CONTRATACION', 'OPERARIO']) {
      sesion(rol);
      expect(await ir('/dashboard')).withContext(rol).toBe('/dashboard');
      expect(await ir('/dashboard/nomina')).withContext(rol).toBe('/dashboard');
      expect(await ir('/dashboard/no-existe')).withContext(rol).toBe('/dashboard');
      expect(await ir('/dashboard/hiring')).withContext(rol).toBe('/dashboard/hiring/absences');
    }
  });
});
