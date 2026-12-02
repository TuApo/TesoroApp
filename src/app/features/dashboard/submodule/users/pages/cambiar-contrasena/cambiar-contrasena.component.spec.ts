import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import Swal from 'sweetalert2';

import { CambiarContrasenaComponent } from './cambiar-contrasena.component';
import { AdminService } from '../../services/admin.service';
import { CLAVE_CAMBIO_PENDIENTE } from '../../../../../../core/guards/cambio-password.guard';
import { RUTA_ASPIRANTE } from '../../../../../../core/utils/modo-aspirante';

describe('CambiarContrasenaComponent — modo aspirante', () => {
  let usuarioPrevio: string | null;
  let pendientePrevio: string | null;
  let admin: jasmine.SpyObj<Pick<AdminService, 'cambiarContrasenaMe'>>;
  let fire: jasmine.Spy;

  function sesion(rol: string): void {
    localStorage.setItem('user', JSON.stringify({ id: 'u-1', rol: { nombre: rol }, roles: [{ nombre: rol }] }));
  }

  beforeEach(() => {
    usuarioPrevio = localStorage.getItem('user');
    pendientePrevio = localStorage.getItem(CLAVE_CAMBIO_PENDIENTE);
    localStorage.removeItem(CLAVE_CAMBIO_PENDIENTE);
    admin = jasmine.createSpyObj('AdminService', ['cambiarContrasenaMe']);
    admin.cambiarContrasenaMe.and.returnValue(of({ ok: true, message: '' }));
    fire = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: true } as any);

    TestBed.configureTestingModule({
      imports: [CambiarContrasenaComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: AdminService, useValue: admin },
      ],
    });
  });

  afterEach(() => {
    if (usuarioPrevio === null) localStorage.removeItem('user');
    else localStorage.setItem('user', usuarioPrevio);
    if (pendientePrevio === null) localStorage.removeItem(CLAVE_CAMBIO_PENDIENTE);
    else localStorage.setItem(CLAVE_CAMBIO_PENDIENTE, pendientePrevio);
  });

  async function crear() {
    const fixture = TestBed.createComponent(CambiarContrasenaComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  async function guardar(fixture: Awaited<ReturnType<typeof crear>>['fixture']) {
    const c = fixture.componentInstance;
    c.myForm.setValue({ oldPassword: 'vieja123', newPassword: 'nueva123', confirmNewPassword: 'nueva123' });
    c.onSubmit();
    // Swal.fire().then(...) — dejar que corra la promesa.
    await fixture.whenStable();
    await Promise.resolve();
  }

  it('aspirante: explica para qué es la cuenta y ofrece volver a su formulario', async () => {
    sesion('ASPIRANTE');
    const { el } = await crear();
    const aviso = el.querySelector('.aviso-aspirante');
    expect(aviso).not.toBeNull();
    expect(aviso!.textContent).toContain('formulario de contratación');
    const volver = el.querySelector<HTMLAnchorElement>('a.volver-aspirante');
    expect(volver).not.toBeNull();
    expect(volver!.getAttribute('href')).toBe(RUTA_ASPIRANTE);
  });

  it('aspirante retenido con la clave inicial: sin «Volver» (el guard lo traería de vuelta)', async () => {
    sesion('ASPIRANTE');
    localStorage.setItem(CLAVE_CAMBIO_PENDIENTE, '1');
    const { el } = await crear();
    expect(el.querySelector('.aviso-aspirante')).not.toBeNull();
    expect(el.querySelector('a.volver-aspirante')).toBeNull();
  });

  it('personal: la pantalla queda como hoy (sin aviso ni «Volver»)', async () => {
    sesion('ADMIN');
    const { el } = await crear();
    expect(el.querySelector('.aviso-aspirante')).toBeNull();
    expect(el.querySelector('a.volver-aspirante')).toBeNull();
  });

  it('aspirante: al guardar sigue a su formulario aunque no estuviera retenido', async () => {
    sesion('ASPIRANTE');
    const { fixture } = await crear();
    const navegar = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    await guardar(fixture);
    expect(admin.cambiarContrasenaMe).toHaveBeenCalledWith('vieja123', 'nueva123');
    expect(fire.calls.mostRecent().args[0].confirmButtonText).toBe('Seguir con mi formulario');
    expect(navegar).toHaveBeenCalledOnceWith(RUTA_ASPIRANTE);
  });

  it('aspirante retenido: al guardar también va a su formulario (no al dashboard)', async () => {
    sesion('ASPIRANTE');
    localStorage.setItem(CLAVE_CAMBIO_PENDIENTE, '1');
    const { fixture } = await crear();
    const navegar = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    await guardar(fixture);
    expect(navegar).toHaveBeenCalledOnceWith(RUTA_ASPIRANTE);
    expect(localStorage.getItem(CLAVE_CAMBIO_PENDIENTE)).toBeNull();
  });

  it('personal: sin retención se queda en la pantalla; retenido va al dashboard (como antes)', async () => {
    sesion('ADMIN');
    const { fixture } = await crear();
    const navegar = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    await guardar(fixture);
    expect(navegar).not.toHaveBeenCalled();
    expect(fire.calls.mostRecent().args[0].confirmButtonText).toBeUndefined();

    localStorage.setItem(CLAVE_CAMBIO_PENDIENTE, '1');
    await guardar(fixture);
    expect(navegar).toHaveBeenCalledOnceWith('/dashboard');
  });
});
