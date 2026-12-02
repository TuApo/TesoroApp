import { Component, DestroyRef, input, provideZonelessChangeDetection } from '@angular/core';
import { DeferBlockBehavior, TestBed } from '@angular/core/testing';
import { RouterOutlet, provideRouter } from '@angular/router';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { MatIconModule } from '@angular/material/icon';

import { APP_EMBEBIDA, DashboardComponent, marcarModoAspirante } from './dashboard.component';
import { AccionesPaginaService } from '../../../../core/services/acciones-pagina.service';
import { SedeScopeService } from '../../../../shared/services/sede-scope/sede-scope.service';
import { ATRIBUTO_MODO_ASPIRANTE } from '../../../../core/utils/modo-aspirante';

/*
 * El marco se prueba con sustitutos de cada pieza (mismo selector, sin lógica): lo que importa
 * aquí es QUÉ pinta el marco en cada modo, no lo que hace cada pieza por dentro (cada una trae
 * HTTP, sockets o IA que no vienen al caso).
 */
@Component({ selector: 'app-navbar', template: '' }) class NavbarFalso {}
@Component({ selector: 'app-sidebar', template: '' }) class BarraFalsa {}
@Component({ selector: 'app-panel-atencion', template: '' }) class PanelAtencionFalso {}
@Component({ selector: 'app-ai-tutor', template: '' }) class TutorFalso {}
@Component({ selector: 'app-operador', template: '' }) class OperadorFalso { readonly app = input<string>(); }
@Component({ selector: 'app-chat-dock', template: '' }) class ChatDockFalso {}
@Component({ selector: 'app-celebracion-lanzador', template: '' }) class CelebracionFalsa {}
@Component({ selector: 'app-cabecera-aspirante', template: '' }) class CabeceraAspiranteFalsa {}

const MARCO_EMPLEADO = [
  'app-navbar', 'app-sidebar', 'app-panel-atencion', 'app-ai-tutor', 'app-operador',
];

function sesion(roles: string[]): void {
  localStorage.setItem('user', JSON.stringify({
    id: 'u-1',
    nombres: 'ANA',
    apellidos: 'PÉREZ',
    rol: { nombre: roles[0] },
    roles: roles.map((nombre) => ({ nombre })),
  }));
}

describe('DashboardComponent — marco y modo aspirante', () => {
  let usuarioPrevio: string | null;
  let sedes: jasmine.SpyObj<Pick<SedeScopeService, 'sincronizar'>>;
  let acciones: jasmine.SpyObj<Pick<AccionesPaginaService, 'iniciar' | 'revisarAhora'>>;

  beforeEach(() => {
    usuarioPrevio = localStorage.getItem('user');
    sedes = jasmine.createSpyObj('SedeScopeService', ['sincronizar']);
    sedes.sincronizar.and.resolveTo();
    acciones = jasmine.createSpyObj('AccionesPaginaService', ['iniciar', 'revisarAhora']);

    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      // Manual: los @defer (on idle) no se resuelven solos; se cuentan los bloques.
      deferBlockBehavior: DeferBlockBehavior.Manual,
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        // Karma corre dentro de un iframe: sin esto el marco siempre se cree embebido.
        { provide: APP_EMBEBIDA, useValue: false },
        { provide: SedeScopeService, useValue: sedes },
        { provide: AccionesPaginaService, useValue: acciones },
      ],
    });
    TestBed.overrideComponent(DashboardComponent, {
      set: {
        imports: [
          RouterOutlet, CdkScrollable, MatIconModule,
          NavbarFalso, BarraFalsa, PanelAtencionFalso, TutorFalso, OperadorFalso,
          ChatDockFalso, CelebracionFalsa, CabeceraAspiranteFalsa,
        ],
      },
    });
  });

  afterEach(() => {
    if (usuarioPrevio === null) localStorage.removeItem('user');
    else localStorage.setItem('user', usuarioPrevio);
    // Por si una prueba falló antes de destruir el marco.
    delete document.documentElement.dataset[ATRIBUTO_MODO_ASPIRANTE];
    document.documentElement.style.removeProperty('--app-menu-w');
  });

  async function crear() {
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('personal: pinta el marco de empleado completo, sin cabecera de aspirante ni atributo', async () => {
    sesion(['ADMIN']);
    const fixture = await crear();
    const el: HTMLElement = fixture.nativeElement;

    for (const selector of MARCO_EMPLEADO) {
      expect(el.querySelector(selector)).withContext(selector).not.toBeNull();
    }
    expect(el.querySelector('app-cabecera-aspirante')).toBeNull();
    // Chat y celebración siguen diferidos como hoy.
    expect((await fixture.getDeferBlocks()).length).toBe(2);
    expect(el.querySelector('.dashboard-page-wrapper router-outlet')).not.toBeNull();
    expect(document.documentElement.dataset[ATRIBUTO_MODO_ASPIRANTE]).toBeUndefined();
    // El resto del marco de empleado sigue igual: alcance de sedes y «Acciones».
    expect(sedes.sincronizar).toHaveBeenCalled();
    expect(acciones.iniciar).toHaveBeenCalled();
  });

  it('OPERARIO no entra en modo aspirante: ve el marco de siempre', async () => {
    sesion(['OPERARIO']);
    const fixture = await crear();
    expect(fixture.componentInstance.modoAspirante).toBeFalse();
    expect(fixture.nativeElement.querySelector('app-navbar')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('app-cabecera-aspirante')).toBeNull();
  });

  it('aspirante: solo la cabecera nueva y la página; ninguna pieza del marco de empleado', async () => {
    sesion(['ASPIRANTE']);
    const fixture = await crear();
    const el: HTMLElement = fixture.nativeElement;

    expect(fixture.componentInstance.modoAspirante).toBeTrue();
    expect(el.querySelector('app-cabecera-aspirante')).not.toBeNull();
    for (const selector of [...MARCO_EMPLEADO, 'app-chat-dock', 'app-celebracion-lanzador']) {
      expect(el.querySelector(selector)).withContext(selector).toBeNull();
    }
    expect((await fixture.getDeferBlocks()).length).toBe(0);
    expect(el.querySelector('.dashboard-page-wrapper router-outlet')).not.toBeNull();
    // La cabecera va encima del área que desplaza, no dentro.
    const contenido = el.querySelector('.dashboard-content')!;
    expect(contenido.firstElementChild?.tagName.toLowerCase()).toBe('app-cabecera-aspirante');
    // Ni alcance de sedes ni «Acciones»: son del marco de empleado.
    expect(sedes.sincronizar).not.toHaveBeenCalled();
    expect(acciones.iniciar).not.toHaveBeenCalled();
  });

  it('SIN-ASIGNAR solo (autorregistro viejo) también entra en modo aspirante', async () => {
    sesion(['SIN-ASIGNAR']);
    const fixture = await crear();
    expect(fixture.nativeElement.querySelector('app-cabecera-aspirante')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('app-navbar')).toBeNull();
  });

  it('aspirante: pone data-modo-aspirante y --app-menu-w: 0px, y los quita al destruirse', async () => {
    sesion(['ASPIRANTE']);
    const html = document.documentElement;
    const fixture = await crear();

    expect(html.dataset[ATRIBUTO_MODO_ASPIRANTE]).toBe('1');
    expect(html.hasAttribute('data-modo-aspirante')).toBeTrue();
    expect(html.style.getPropertyValue('--app-menu-w')).toBe('0px');

    // Cerrar sesión destruye el marco: quien entre después en la pestaña no hereda el modo.
    fixture.destroy();
    expect(html.hasAttribute('data-modo-aspirante')).toBeFalse();
    expect(html.style.getPropertyValue('--app-menu-w')).toBe('');
  });

  it('dentro de un marco (embebido) manda el modo embebido aunque la sesión sea de aspirante', async () => {
    sesion(['ASPIRANTE']);
    TestBed.overrideProvider(APP_EMBEBIDA, { useValue: true });
    const fixture = await crear();
    expect(fixture.componentInstance.modoAspirante).toBeFalse();
    expect(fixture.nativeElement.querySelector('app-cabecera-aspirante')).toBeNull();
    expect(fixture.nativeElement.querySelector('app-navbar')).toBeNull();
    expect(document.documentElement.hasAttribute('data-modo-aspirante')).toBeFalse();
    fixture.destroy();
    delete document.documentElement.dataset['embebido'];
  });
});

describe('marcarModoAspirante', () => {
  it('sin document (SSR) no hace nada ni registra limpieza', () => {
    const destroyRef = jasmine.createSpyObj<Pick<DestroyRef, 'onDestroy'>>('DestroyRef', ['onDestroy']);
    expect(() => marcarModoAspirante(destroyRef, null)).not.toThrow();
    expect(destroyRef.onDestroy).not.toHaveBeenCalled();
    expect(document.documentElement.hasAttribute('data-modo-aspirante')).toBeFalse();
  });

  it('marca y limpia el documento que recibe', () => {
    const doc = document.implementation.createHTMLDocument('prueba');
    let limpiar: () => void = () => {};
    const destroyRef = { onDestroy: (fn: () => void) => { limpiar = fn; return () => {}; } };

    marcarModoAspirante(destroyRef, doc);
    expect(doc.documentElement.getAttribute('data-modo-aspirante')).toBe('1');
    expect(doc.documentElement.style.getPropertyValue('--app-menu-w')).toBe('0px');

    limpiar();
    expect(doc.documentElement.hasAttribute('data-modo-aspirante')).toBeFalse();
    expect(doc.documentElement.style.getPropertyValue('--app-menu-w')).toBe('');
  });
});
