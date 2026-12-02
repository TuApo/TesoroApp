/**
 * «Actividad del personal» (18-nov-2026): con un aspirante en sesión no se anota ni se envía nada.
 */
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '@/environments/environment';

import { RegistroActividadService } from './registro-actividad.service';
import { NavegacionService } from '@/app/core/services/navegacion.service';

const API = environment.apiUrl.replace(/\/+$/, '');
const URL_FICHA = `${API}/gestion_contratacion/aspirante/mi-ficha/`;

describe('RegistroActividadService: modo aspirante', () => {
  let svc: RegistroActividadService;
  let fetchSpy: jasmine.Spy;

  const conRol = (rol: string, roles: string[] = [rol]) =>
    localStorage.setItem('user', JSON.stringify({ id: 'u', rol: { nombre: rol }, roles: roles.map((nombre) => ({ nombre })) }));
  /** Lo que tiene pendiente por enviar (privado: se mira para no depender del temporizador). */
  const pendientes = () => (svc as any).peticiones.length + (svc as any).paginas.length;
  const vaciar = () => (svc as any).vaciar(false);

  beforeEach(() => {
    localStorage.setItem('token', 't');
    fetchSpy = spyOn(window, 'fetch').and.resolveTo(new Response('{}'));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: NavegacionService, useValue: { titulo: () => null, modulo: () => null } },
      ],
    });
    svc = TestBed.inject(RegistroActividadService);
    // Sin iniciar(): no se cuelgan del documento ni del reloj escuchas que sobrevivan a la prueba.
    (svc as any).iniciado = true;
  });

  afterEach(() => {
    for (const k of ['token', 'user']) localStorage.removeItem(k);
  });

  for (const rol of ['ASPIRANTE', 'SIN-ASIGNAR']) {
    it(`${rol}: el interceptor no anota sus llamadas, no se guardan y no se envía nada`, () => {
      conRol(rol);
      expect(svc.debeRegistrar(URL_FICHA)).toBeFalse();
      svc.peticion('GET', URL_FICHA, 200, 12);
      (svc as any).alNavegar('/dashboard/aspirante/general');
      expect(pendientes()).toBe(0);
      vaciar();
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  }

  it('lo que quedó pendiente de quien estaba antes no se envía con el token del aspirante', () => {
    conRol('CONTRATACION');
    svc.peticion('GET', `${API}/gestion_contratacion/procesos/`, 200, 30);
    expect(pendientes()).toBe(1);

    conRol('ASPIRANTE');
    vaciar();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(pendientes()).toBe(0);
  });

  it('personal y OPERARIO: se anota y se envía como siempre', () => {
    for (const rol of ['CONTRATACION', 'OPERARIO']) {
      fetchSpy.calls.reset();
      conRol(rol);
      expect(svc.debeRegistrar(URL_FICHA)).withContext(rol).toBeTrue();
      svc.peticion('GET', URL_FICHA, 200, 12);
      expect(pendientes()).withContext(rol).toBe(1);
      vaciar();
      expect(fetchSpy).withContext(rol).toHaveBeenCalledTimes(1);
      expect(String(fetchSpy.calls.mostRecent().args[0])).toContain('/api/v1/seguimiento/actividad/eventos');
    }
  });

  it('las rutas ignoradas siguen ignoradas para todos', () => {
    conRol('CONTRATACION');
    expect(svc.debeRegistrar(`${API}/api/v1/seguimiento/actividad/eventos`)).toBeFalse();
    expect(svc.debeRegistrar('https://otro.example/x')).toBeFalse();
  });
});
