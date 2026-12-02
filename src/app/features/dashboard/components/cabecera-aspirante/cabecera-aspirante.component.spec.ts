import { WritableSignal, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { HarnessLoader } from '@angular/cdk/testing';
import { MatMenuHarness } from '@angular/material/menu/testing';
import { MatDialogHarness } from '@angular/material/dialog/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { BehaviorSubject } from 'rxjs';

import { CabeceraAspiranteComponent } from './cabecera-aspirante.component';
import { ThemeService } from '../../../../core/services/theme.service';
import { SesionService } from '../../../../core/services/sesion.service';
import { NetworkStatusService } from '../../../../core/services/network-status.service';
import { OfflineSyncService } from '../../../../core/services/offline-sync.service';
import { RUTA_ASPIRANTE } from '../../../../core/utils/modo-aspirante';
import { RUTA_CAMBIO_PASSWORD } from '../../../../core/guards/cambio-password.guard';

describe('CabeceraAspiranteComponent', () => {
  let usuarioPrevio: string | null;
  let enLinea: WritableSignal<boolean>;
  let oscuro: WritableSignal<boolean>;
  let pendientes: BehaviorSubject<number>;
  let tema: { esOscuro: () => boolean; alternar: jasmine.Spy };
  let sesion: jasmine.SpyObj<Pick<SesionService, 'cerrarSesion'>>;

  beforeEach(() => {
    usuarioPrevio = localStorage.getItem('user');
    localStorage.setItem('user', JSON.stringify({
      id: 'u-1',
      nombres: 'ANA MARÍA',
      apellidos: 'PÉREZ GÓMEZ',
      numero_de_documento: '1020304050',
      rol: { nombre: 'ASPIRANTE' },
    }));

    enLinea = signal(true);
    oscuro = signal(false);
    pendientes = new BehaviorSubject(0);
    tema = { esOscuro: oscuro.asReadonly(), alternar: jasmine.createSpy('alternar').and.callFake(() => oscuro.update((v) => !v)) };
    sesion = jasmine.createSpyObj('SesionService', ['cerrarSesion']);
    sesion.cerrarSesion.and.resolveTo();

    TestBed.configureTestingModule({
      imports: [CabeceraAspiranteComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        // Sin animaciones: el diálogo y el menú se cierran en el acto.
        { provide: MATERIAL_ANIMATIONS, useValue: { animationsDisabled: true } },
        { provide: ThemeService, useValue: tema },
        { provide: SesionService, useValue: sesion },
        { provide: NetworkStatusService, useValue: { onlineStatus: enLinea } },
        { provide: OfflineSyncService, useValue: { pendingCount$: pendientes } },
      ],
    });
  });

  afterEach(() => {
    if (usuarioPrevio === null) localStorage.removeItem('user');
    else localStorage.setItem('user', usuarioPrevio);
  });

  async function crear() {
    const fixture = TestBed.createComponent(CabeceraAspiranteComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const loader: HarnessLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);
    return { fixture, el: fixture.nativeElement as HTMLElement, loader };
  }

  it('muestra el logo y «Mi formulario» como enlace al formulario (la vuelta desde otras pantallas)', async () => {
    const { el } = await crear();
    const marca = el.querySelector<HTMLAnchorElement>('a.cab__marca')!;
    expect(marca).not.toBeNull();
    expect(marca.getAttribute('href')).toBe(RUTA_ASPIRANTE);
    expect(marca.querySelector('img')!.getAttribute('src')).toBe('logos/logo_alianza.svg');
    expect(marca.textContent).toContain('Mi formulario');
    // No es un <h1>: el encabezado lo pone cada pantalla.
    expect(el.querySelector('h1')).toBeNull();
  });

  it('nada del marco de empleado: ni buscador, ni versión, ni bug, ni campana', async () => {
    const { el } = await crear();
    for (const selector of ['app-smart-menu', 'app-notification-bell', 'app-loading-orb', '.version-chip', '.icon-bug']) {
      expect(el.querySelector(selector)).withContext(selector).toBeNull();
    }
  });

  it('«Sin conexión» solo cuando no hay red, dentro de una región viva', async () => {
    const { fixture, el } = await crear();
    const region = el.querySelector('.cab__red')!;
    expect(region.getAttribute('role')).toBe('status');
    expect(region.textContent!.trim()).toBe('');

    enLinea.set(false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(region.textContent).toContain('Sin conexión');
    expect(el.querySelector('.cab')!.classList).toContain('cab--sin-red');

    enLinea.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(region.textContent!.trim()).toBe('');
  });

  it('el menú de la cuenta trae el nombre y SOLO tres acciones', async () => {
    const { loader } = await crear();
    const menu = await loader.getHarness(MatMenuHarness.with({ selector: '.cab__cuenta' }));
    await menu.open();
    const items = await menu.getItems();
    // El texto trae también la ligadura del icono (vpn_key…): se compara por contenido.
    const textos = await Promise.all(items.map((i) => i.getText()));
    expect(textos.length).toBe(3);
    expect(textos[0]).toContain('Cambiar contraseña');
    expect(textos[1]).toContain('Modo oscuro');
    expect(textos[2]).toContain('Cerrar sesión');
    const panel = document.querySelector('.cabecera-aspirante-menu')!;
    expect(panel.querySelector('.cab-menu__nombre')!.textContent).toContain('ANA MARÍA PÉREZ GÓMEZ');
    // Nada de carné, configuración ni descarga de la app.
    expect(panel.textContent).not.toMatch(/carn[eé]|Configuraci[oó]n|Descargar/i);
  });

  it('el botón de la cuenta dice de quién es la sesión y es táctil (≥ 44 px)', async () => {
    const { el } = await crear();
    const boton = el.querySelector<HTMLButtonElement>('.cab__cuenta')!;
    expect(boton.getAttribute('aria-label')).toBe('Mi cuenta: ANA MARÍA PÉREZ GÓMEZ');
    expect(boton.querySelector('.cab__iniciales')!.textContent!.trim()).toBe('AG');
    const caja = boton.getBoundingClientRect();
    expect(caja.width).toBeGreaterThanOrEqual(44);
    expect(caja.height).toBeGreaterThanOrEqual(44);
  });

  it('Cambiar contraseña lleva a la pantalla de cambio', async () => {
    const { loader } = await crear();
    const navegar = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    const menu = await loader.getHarness(MatMenuHarness.with({ selector: '.cab__cuenta' }));
    await menu.clickItem({ text: /Cambiar contraseña/ });
    expect(navegar).toHaveBeenCalledWith(RUTA_CAMBIO_PASSWORD);
  });

  it('Modo oscuro alterna el tema sin cerrar el menú y marca el estado (menuitemcheckbox)', async () => {
    const { fixture, loader } = await crear();
    const menu = await loader.getHarness(MatMenuHarness.with({ selector: '.cab__cuenta' }));
    await menu.open();
    const item = document.querySelector<HTMLButtonElement>('.cab-menu__tema')!;
    expect(item.getAttribute('role')).toBe('menuitemcheckbox');
    expect(item.getAttribute('aria-checked')).toBe('false');

    item.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(tema.alternar).toHaveBeenCalledTimes(1);
    expect(await menu.isOpen()).toBeTrue();
    expect(item.getAttribute('aria-checked')).toBe('true');
  });

  it('Cerrar sesión usa el servicio de sesión con los envíos pendientes (avisa antes de salir)', async () => {
    pendientes.next(3);
    const { loader } = await crear();
    const menu = await loader.getHarness(MatMenuHarness.with({ selector: '.cab__cuenta' }));
    await menu.clickItem({ text: /Cerrar sesión/ });
    expect(sesion.cerrarSesion).toHaveBeenCalledOnceWith(3);
  });

  it('«¿Necesitas ayuda?» abre un diálogo de texto: oficina o entrevistador, sin teléfonos ni correos', async () => {
    const { el, loader } = await crear();
    const boton = el.querySelector<HTMLButtonElement>('.cab__ayuda')!;
    expect(boton.getAttribute('aria-label')).toBe('¿Necesitas ayuda?');
    expect(boton.getAttribute('aria-haspopup')).toBe('dialog');

    boton.click();
    const dialogo = await loader.getHarness(MatDialogHarness);
    expect(await dialogo.getTitleText()).toContain('¿Necesitas ayuda?');
    const texto = await dialogo.getContentText();
    expect(texto).toContain('oficina donde hiciste tu proceso');
    expect(texto).toContain('persona que te entrevistó');
    // El documento de la sesión, para tenerlo a mano al llamar.
    expect(texto).toContain('1020304050');
    // Ni correos ni teléfonos inventados (el documento es lo único numérico).
    expect(texto).not.toMatch(/@|tel:|\+57|\b3\d{9}\b|\(\d{1,3}\)\s?\d/);
    await dialogo.close();
    expect((await loader.getAllHarnesses(MatDialogHarness)).length).toBe(0);
  });
});
