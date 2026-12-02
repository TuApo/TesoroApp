/**
 * Modo aspirante en el login (18-nov-2026): una cuenta de aspirante (ASPIRANTE, o SIN-ASIGNAR a
 * secas) entra directo a su formulario, sin precargar la parametrización de empleado. Personal,
 * OPERARIO (también con ASPIRANTE al lado) y un SIN-ASIGNAR con otro rol al lado siguen
 * exactamente como antes.
 */
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import Swal from 'sweetalert2';

import { LoginComponent } from './login.component';
import { LoginService } from '../service/login.service';
import { OfflineSyncService } from '../../../core/services/offline-sync.service';
import { CatalogPreloadService } from '../../../core/services/catalog-preload.service';
import { QuickAccessService } from '../../../core/security/quick-access.service';
import { RUTA_CAMBIO_PASSWORD } from '../../../core/guards/cambio-password.guard';
import { CLAVE_VOLVER_A } from '../../../core/guards/acceso-contratacion.guard';
import { RUTA_ASPIRANTE } from '../../../core/utils/modo-aspirante';

describe('LoginComponent · modo aspirante', () => {
  let comp: LoginComponent;
  let loginS: jasmine.SpyObj<LoginService>;
  let preload: jasmine.Spy;
  let navigateByUrl: jasmine.Spy;
  let navigate: jasmine.Spy;
  let fire: jasmine.Spy;

  /** Entra con un usuario cuyo rol principal es `rol` y cuyos roles efectivos son `roles`. */
  async function entrarCon(rol: string, roles: string[] = [rol], extra: Record<string, unknown> = {}): Promise<void> {
    loginS.login.and.resolveTo({
      token: 't',
      user: { id: 'u-' + rol, rol: { nombre: rol }, roles: roles.map((nombre) => ({ nombre })) },
      ...extra,
    } as any);
    comp.loginForm.patchValue({ login: '1005851505', password: 'Mi.Clave-2026' });
    await comp.onSubmit();
  }

  const titulosAvisos = () => fire.calls.allArgs().map((a) => (a[0] as { title?: string })?.title);

  beforeEach(() => {
    // Un «volver a» pendiente de otra prueba cambiaría el destino tras el login.
    sessionStorage.removeItem(CLAVE_VOLVER_A);
    loginS = jasmine.createSpyObj<LoginService>('LoginService', ['login', 'olvidarCredencialSinRed']);
    const qa = jasmine.createSpyObj<QuickAccessService>('QuickAccessService', ['disponible', 'debeOfrecer']);
    qa.disponible.and.resolveTo(false);
    qa.debeOfrecer.and.resolveTo(false);
    preload = jasmine.createSpy('preload').and.resolveTo({ ok: 0, fallidos: 0, total: 0, omitido: null });

    TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: LoginService, useValue: loginS },
        { provide: QuickAccessService, useValue: qa },
        { provide: MatDialog, useValue: jasmine.createSpyObj('MatDialog', ['open']) },
        { provide: OfflineSyncService, useValue: { syncNow: () => Promise.resolve() } },
        { provide: CatalogPreloadService, useValue: { preload } },
      ],
    });
    TestBed.overrideComponent(LoginComponent, { set: { template: '', imports: [] } });

    comp = TestBed.createComponent(LoginComponent).componentInstance;
    comp.ngOnInit();
    fire = spyOn(Swal, 'fire').and.resolveTo({ isConfirmed: true } as any);
    const router = TestBed.inject(Router);
    navigateByUrl = spyOn(router, 'navigateByUrl').and.resolveTo(true);
    navigate = spyOn(router, 'navigate').and.resolveTo(true);
  });

  afterEach(() => {
    for (const k of ['token', 'user', 'debe_cambiar_password']) localStorage.removeItem(k);
  });

  it('ASPIRANTE: va a su formulario y no precarga catálogos', async () => {
    await entrarCon('ASPIRANTE');
    expect(preload).not.toHaveBeenCalled();
    expect(navigateByUrl).toHaveBeenCalledOnceWith(RUTA_ASPIRANTE);
    expect(titulosAvisos()).not.toContain('Sin asignar');
  });

  it('SIN-ASIGNAR a secas: ya no lo saca con «Sin asignar», entra a su formulario sin precarga', async () => {
    await entrarCon('SIN-ASIGNAR');
    expect(preload).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalledWith(['']);
    expect(navigateByUrl).toHaveBeenCalledOnceWith(RUTA_ASPIRANTE);
    expect(titulosAvisos()).not.toContain('Sin asignar');
  });

  it('SIN-ASIGNAR con ASPIRANTE al lado: también entra como aspirante', async () => {
    await entrarCon('SIN-ASIGNAR', ['SIN-ASIGNAR', 'ASPIRANTE']);
    expect(preload).not.toHaveBeenCalled();
    expect(navigateByUrl).toHaveBeenCalledOnceWith(RUTA_ASPIRANTE);
  });

  it('SIN-ASIGNAR con OPERARIO al lado: igual que antes (precarga y «Sin asignar»)', async () => {
    await entrarCon('SIN-ASIGNAR', ['SIN-ASIGNAR', 'OPERARIO']);
    expect(preload).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledOnceWith(['']);
    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(titulosAvisos()).toContain('Sin asignar');
  });

  it('SIN-ASIGNAR con un rol de personal al lado: igual que antes', async () => {
    await entrarCon('SIN-ASIGNAR', ['SIN-ASIGNAR', 'CONTRATACION']);
    expect(preload).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledOnceWith(['']);
    expect(titulosAvisos()).toContain('Sin asignar');
  });

  it('OPERARIO: igual que antes (precarga y al dashboard)', async () => {
    await entrarCon('OPERARIO');
    expect(preload).toHaveBeenCalledTimes(1);
    expect(navigateByUrl).toHaveBeenCalledOnceWith('/dashboard');
  });

  it('personal (ADMIN, CONTRATACION): igual que antes (precarga y al dashboard)', async () => {
    for (const rol of ['ADMIN', 'CONTRATACION']) {
      preload.calls.reset();
      navigateByUrl.calls.reset();
      await entrarCon(rol);
      expect(preload).withContext(rol).toHaveBeenCalledTimes(1);
      expect(navigateByUrl).withContext(rol).toHaveBeenCalledOnceWith('/dashboard');
    }
  });

  it('ASPIRANTE y OPERARIO a la vez: va a su formulario (como desde el 12-nov) pero NO en modo aspirante: precarga como OPERARIO', async () => {
    // El gateway le conserva todo lo de OPERARIO (roles, empresas…): la precarga no es en vano.
    await entrarCon('ASPIRANTE', ['ASPIRANTE', 'OPERARIO']);
    expect(preload).toHaveBeenCalledTimes(1);
    expect(navigateByUrl).toHaveBeenCalledOnceWith(RUTA_ASPIRANTE);
    expect(titulosAvisos()).not.toContain('Sin asignar');
  });

  it('aspirante con clave temporal: primero a cambiarla, sin precarga (como antes)', async () => {
    await entrarCon('ASPIRANTE', ['ASPIRANTE'], { debe_cambiar_password: true });
    expect(preload).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledOnceWith([RUTA_CAMBIO_PASSWORD]);
    expect(navigateByUrl).not.toHaveBeenCalled();
  });
});
