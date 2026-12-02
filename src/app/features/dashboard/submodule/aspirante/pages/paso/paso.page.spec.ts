import { EnvironmentInjector, provideZonelessChangeDetection, runInInjectionContext } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, ActivatedRouteSnapshot, ParamMap, Router, RouterStateSnapshot, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { signal } from '@angular/core';

import { RUTA_ASPIRANTE } from '../../aspirante-acceso';
import { ESPERA_AUTOGUARDADO_MS, VistaSeccionComponent } from '../../components/vista-seccion/vista-seccion.component';
import { PasosSeccionComponent } from '../../components/pasos-seccion/pasos-seccion.component';
import { cambiosSinGuardarGuard } from '../../guards/cambios-sin-guardar.guard';
import { catalogosDePrueba, fichaDePrueba, respuestaDePrueba, sesionDePrueba } from '../../pruebas/datos-de-prueba';
import { AspiranteStore } from '../../services/aspirante-store.service';
import { CatalogosAspiranteService } from '../../services/catalogos-aspirante.service';
import { idControl } from '../../utils/ids-dom';
import { PasoPage } from './paso.page';

describe('PasoPage — autoguardado, Anterior/Siguiente y no avanzar incompleto (24-nov-2026)', () => {
  let fixture: ComponentFixture<PasoPage>;
  let paso: PasoPage;
  let http: HttpTestingController;
  let navegar: jasmine.Spy;
  let restaurarSesion: () => void;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const vista = (): VistaSeccionComponent => fixture.debugElement.query(By.directive(VistaSeccionComponent)).componentInstance;
  const pasos = (): PasosSeccionComponent => fixture.debugElement.query(By.directive(PasosSeccionComponent)).componentInstance;
  const esPatch = (url: string) => (r: { method: string; url: string }) => r.method === 'PATCH' && r.url.endsWith(url);
  const store = () => TestBed.inject(AspiranteStore);
  const siguienteBtn = () => raiz().querySelector<HTMLButtonElement>('app-aspirante-pasos-seccion button.ps__siguiente')!;
  const anteriorBtn = () => raiz().querySelector<HTMLAnchorElement>('app-aspirante-pasos-seccion a.ps__anterior')!;

  /**
   * `limite`: índice de la primera sección incompleta que verá el store (-1 = ninguna). Se fija para
   * que la prueba no dependa de lo que falte en las demás secciones de la ficha de prueba.
   */
  async function crear(opciones: { slug: string; rol: string; candidato?: number; limite?: number }): Promise<void> {
    restaurarSesion = sesionDePrueba(opciones.rol);
    const query = new BehaviorSubject<ParamMap>(
      convertToParamMap(opciones.candidato ? { candidato: String(opciones.candidato) } : {}),
    );
    await TestBed.configureTestingModule({
      imports: [PasoPage],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
        AspiranteStore,
        { provide: ActivatedRoute, useValue: { queryParamMap: query.asObservable(), snapshot: { data: { slug: opciones.slug } } } },
        { provide: CatalogosAspiranteService, useValue: catalogosDePrueba() },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    navegar = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    (store() as unknown as { primeraIncompleta: unknown }).primeraIncompleta = signal(opciones.limite ?? -1).asReadonly();
    fixture = TestBed.createComponent(PasoPage);
    paso = fixture.componentInstance;
    fixture.detectChanges();
    const url = opciones.candidato ? `/aspirante/fichas/${opciones.candidato}/` : '/aspirante/mi-ficha/';
    http.expectOne((r) => r.method === 'GET' && r.url.endsWith(url)).flush(respuestaDePrueba());
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /** Escribe el barrio en Residencia (deja la vista con cambios sin guardar). */
  function escribirBarrio(valor: string): void {
    const control = vista().formulario()!.form.get(idControl('residencia.barrio'));
    expect(control).withContext('el campo «barrio» de Residencia').not.toBeNull();
    control!.setValue(valor);
    fixture.detectChanges();
  }

  function respuestaPatch(pendiente: boolean, barrio = 'LA ESPERANZA') {
    return {
      ...respuestaDePrueba({ ficha: fichaDePrueba({ residencia: { barrio: pendiente ? 'CENTRO' : barrio } }) }),
      pendiente,
      mensaje: pendiente ? 'Enviado a revisión.' : 'Cambios guardados.',
    };
  }

  /** Lo que diría el guard de la ruta al salir (true = sale sin preguntar). */
  function guardDejaSalir(): Promise<unknown> {
    return Promise.resolve(runInInjectionContext(TestBed.inject(EnvironmentInjector), () =>
      cambiosSinGuardarGuard(paso, {} as ActivatedRouteSnapshot, {} as RouterStateSnapshot, {} as RouterStateSnapshot),
    ) as unknown);
  }

  afterEach(() => {
    jasmine.clock().uninstall();
    http?.verify();
    fixture?.destroy();
    restaurarSesion?.();
  });

  it('ya no hay barra de guardar: ni «Descartar» ni «Guardar», solo Anterior y Siguiente al pie', async () => {
    await crear({ slug: 'residencia', rol: 'ASPIRANTE' });
    expect(raiz().querySelector('.vs__barra')).toBeNull();
    expect(raiz().textContent).not.toContain('Descartar');
    expect(anteriorBtn().textContent).toContain('Anterior: Nacimiento');
    expect(siguienteBtn().textContent).toContain('Siguiente: Estado civil');
  });

  it('Anterior y Siguiente van en la MISMA fila, también a 320 px (texto corto)', async () => {
    await crear({ slug: 'residencia', rol: 'ASPIRANTE' });
    raiz().style.display = 'block';
    raiz().style.width = '320px';
    const a = anteriorBtn().getBoundingClientRect();
    const s = siguienteBtn().getBoundingClientRect();
    expect(Math.abs(a.top - s.top)).toBeLessThan(2);
    expect(a.right).toBeLessThanOrEqual(s.left);
    const nav = raiz().querySelector<HTMLElement>('.ps')!;
    expect(nav.scrollWidth).toBeLessThanOrEqual(nav.clientWidth + 1);
  });

  it('autoguardado: guarda solo ~800 ms después del último cambio, con el PATCH de siempre, y dice «Guardado»', async () => {
    await crear({ slug: 'residencia', rol: 'ASPIRANTE' });
    jasmine.clock().install();
    escribirBarrio('LA ESPER');
    jasmine.clock().tick(ESPERA_AUTOGUARDADO_MS - 100);
    escribirBarrio('LA ESPERANZA');
    jasmine.clock().tick(ESPERA_AUTOGUARDADO_MS - 1);
    http.expectNone(esPatch('/aspirante/mi-ficha/'));
    expect(raiz().querySelector('.vs__guardado')?.textContent).toContain('Guardando');
    jasmine.clock().tick(1);
    const req = http.expectOne(esPatch('/aspirante/mi-ficha/'));
    expect(req.request.body.seccion).toBe('residencia');
    expect(req.request.body.datos.residencia?.barrio ?? req.request.body.datos['residencia.barrio']).toBeDefined();
    jasmine.clock().uninstall();
    req.flush(respuestaPatch(false));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(vista().estadoGuardado()).toBe('guardado');
    expect(raiz().querySelector('.vs__guardado')?.textContent?.trim()).toBe('Guardado');
    expect(paso.tieneCambiosSinGuardar()).toBeFalse();
    expect(navegar).not.toHaveBeenCalled();
  });

  it('sin conexión: «Sin conexión — no cierre esta página», lo escrito se queda y se reintenta al volver la red', async () => {
    await crear({ slug: 'residencia', rol: 'ASPIRANTE' });
    escribirBarrio('LA ESPERANZA');
    const guardado = vista().guardarAhora();
    http.expectOne(esPatch('/aspirante/mi-ficha/')).error(new ProgressEvent('error'), { status: 0 });
    expect(await guardado).toBeFalse();
    fixture.detectChanges();
    expect(vista().estadoGuardado()).toBe('sin-conexion');
    expect(raiz().querySelector('.vs__guardado')?.textContent).toContain('Sin conexión — no cierre esta página');
    expect(paso.tieneCambiosSinGuardar()).toBeTrue();
    expect(vista().formulario()!.form.get(idControl('residencia.barrio'))!.value).toBe('LA ESPERANZA');

    window.dispatchEvent(new Event('online'));
    http.expectOne(esPatch('/aspirante/mi-ficha/')).flush(respuestaPatch(false));
    await fixture.whenStable();
    expect(vista().estadoGuardado()).toBe('guardado');
  });

  it('ficha en revisión (CambioPendiente): «Enviado a revisión» y lo escrito NO se borra de la pantalla', async () => {
    await crear({ slug: 'residencia', rol: 'ASPIRANTE' });
    escribirBarrio('LA ESPERANZA');
    const guardado = vista().guardarAhora();
    http.expectOne(esPatch('/aspirante/mi-ficha/')).flush(respuestaPatch(true));
    expect(await guardado).toBeTrue();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(vista().estadoGuardado()).toBe('enviado');
    expect(vista().formulario()!.form.get(idControl('residencia.barrio'))!.value).toBe('LA ESPERANZA');
    expect(paso.tieneCambiosSinGuardar()).toBeFalse();
    expect((store().fichaVista() as { residencia?: { barrio?: string } }).residencia?.barrio).toBe('LA ESPERANZA');
  });

  it('el guard guarda lo pendiente y deja salir sin preguntar', async () => {
    await crear({ slug: 'residencia', rol: 'ASPIRANTE' });
    escribirBarrio('LA ESPERANZA');
    const sale = guardDejaSalir();
    await Promise.resolve();
    http.expectOne(esPatch('/aspirante/mi-ficha/')).flush(respuestaPatch(false));
    expect(await sale).toBeTrue();
  });

  it('modo aspirante: «Siguiente» NO avanza con preguntas sin responder; resume arriba lo que falta', async () => {
    await crear({ slug: 'residencia', rol: 'ASPIRANTE' });
    const faltan = vista().formulario()!.faltantesVivos(null, store().formulario()).length;
    expect(faltan).withContext('la ficha de prueba deja preguntas sin responder en Residencia').toBeGreaterThan(0);
    await pasos().alSiguiente('pareja');
    fixture.detectChanges();
    expect(navegar).not.toHaveBeenCalled();
    expect(vista().mensaje()?.tono).toBe('error');
    expect(vista().mensaje()?.detalles?.length).toBeGreaterThan(0);
    expect(raiz().querySelector('.vs__msg-caja')?.textContent).toContain('Para seguir');
  });

  it('modo aspirante: con la sección completa, «Siguiente» avanza', async () => {
    await crear({ slug: 'residencia', rol: 'ASPIRANTE' });
    spyOn(vista().formulario()!, 'faltantesVivos').and.returnValue([]);
    await pasos().alSiguiente('pareja');
    expect(navegar).toHaveBeenCalledOnceWith([RUTA_ASPIRANTE, 'pareja'], { queryParams: {} });
    expect(store().tomarLlegada('pareja')).toBeTrue();
  });

  it('personal (ADMIN): «Siguiente» avanza aunque falten respuestas (solo se marcan)', async () => {
    await crear({ slug: 'residencia', rol: 'ADMIN', candidato: 7 });
    await pasos().alSiguiente('pareja');
    expect(navegar).toHaveBeenCalledOnceWith([RUTA_ASPIRANTE, 'pareja'], { queryParams: { candidato: 7 } });
  });

  it('modo aspirante: abrir un paso posterior a la primera sección incompleta lleva a esa sección', async () => {
    await crear({ slug: 'residencia', rol: 'ASPIRANTE', limite: 1 });
    expect(navegar).toHaveBeenCalledWith([RUTA_ASPIRANTE, 'documento'], { queryParams: {} });
  });

  it('el aviso del paso anterior se ve bajo el título y se va al salir', async () => {
    await crear({ slug: 'pareja', rol: 'ASPIRANTE' });
    store().dejarAviso({ para: 'pareja', desde: 'residencia', menu: 'Residencia', pendiente: false, mensaje: 'Cambios guardados.', faltan: 3 });
    fixture.detectChanges();
    const aviso = raiz().querySelector('.tb-aviso');
    expect(aviso?.getAttribute('role')).toBe('status');
    expect(aviso?.textContent).toContain('«Residencia»: Cambios guardados. Faltan 3 respuestas allí; puede completarlas después.');
    fixture.destroy();
    expect(store().aviso()).toBeNull();
  });
});
