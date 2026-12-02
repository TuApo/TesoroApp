import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';

import { catalogosDePrueba, formularioDePrueba, respuestaDePrueba, sesionDePrueba } from '../../pruebas/datos-de-prueba';
import { AspiranteStore } from '../../services/aspirante-store.service';
import { CatalogosAspiranteService } from '../../services/catalogos-aspirante.service';
import { GeneralPage } from './general.page';

describe('GeneralPage — aviso al volver del último paso', () => {
  let fixture: ComponentFixture<GeneralPage>;
  let http: HttpTestingController;
  let restaurarSesion: () => void;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;

  async function crear(respuesta = respuestaDePrueba()): Promise<AspiranteStore> {
    restaurarSesion = sesionDePrueba('ASPIRANTE');
    await TestBed.configureTestingModule({
      imports: [GeneralPage],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
        AspiranteStore,
        { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap({})).asObservable(), snapshot: { data: {} } } },
        { provide: CatalogosAspiranteService, useValue: catalogosDePrueba() },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(GeneralPage);
    fixture.detectChanges();
    http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/aspirante/mi-ficha/')).flush(respuesta);
    await fixture.whenStable();
    fixture.detectChanges();
    return TestBed.inject(AspiranteStore);
  }

  afterEach(() => {
    http?.verify();
    fixture?.destroy();
    restaurarSesion?.();
  });

  it('sin venir del último paso no hay aviso; el título recibe foco (tabindex -1)', async () => {
    await crear();
    expect(raiz().querySelector('.gen__final')).toBeNull();
    expect(raiz().querySelector('h2#asp-general-titulo')?.getAttribute('tabindex')).toBe('-1');
  });

  it('tras «Guardar» en el último paso con faltantes: cuántas faltan y enlaces a esos pasos', async () => {
    const store = await crear();
    store.dejarAviso({ para: 'general', desde: 'billetera', menu: 'Billetera', pendiente: false, mensaje: 'Cambios guardados.', faltan: 0 });
    fixture.detectChanges();
    const aviso = raiz().querySelector('.gen__final')!;
    expect(aviso.getAttribute('data-tono')).toBe('falta');
    expect(aviso.getAttribute('role')).toBe('status');
    expect(aviso.querySelector('.gen__final-titulo')?.textContent?.trim()).toBe('Guardó el último paso, pero todavía faltan 3 respuestas.');
    const pasos = Array.from(aviso.querySelectorAll<HTMLAnchorElement>('a.gen__final-paso'));
    expect(pasos.map((a) => a.getAttribute('href'))).toEqual(['/dashboard/aspirante/residencia']);
    expect(pasos[0].textContent).toContain('Residencia');
    // Es de esta visita: al salir de General se va.
    fixture.destroy();
    expect(store.aviso()).toBeNull();
  });

  it('formulario completo: dice que terminó', async () => {
    const store = await crear(respuestaDePrueba({ formulario: formularioDePrueba({}) }));
    store.dejarAviso({ para: 'general', desde: 'billetera', menu: 'Billetera', pendiente: false, mensaje: 'Cambios guardados.', faltan: 0 });
    fixture.detectChanges();
    const aviso = raiz().querySelector('.gen__final')!;
    expect(aviso.getAttribute('data-tono')).toBe('ok');
    expect(aviso.textContent).toContain('Terminó: su formulario de inscripción está completo.');
    expect(aviso.querySelectorAll('a.gen__final-paso').length).toBe(0);
  });

  it('un aviso para otra vista no se pinta aquí', async () => {
    const store = await crear();
    store.dejarAviso({ para: 'pareja', desde: 'residencia', menu: 'Residencia', pendiente: false, mensaje: 'Cambios guardados.', faltan: 3 });
    fixture.detectChanges();
    expect(raiz().querySelector('.gen__final')).toBeNull();
  });
});
