import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { BreakpointObserver, BreakpointState } from '@angular/cdk/layout';
import { ActivatedRoute, ParamMap, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';

import { catalogosDePrueba, respuestaDePrueba, sesionDePrueba } from '../../pruebas/datos-de-prueba';
import { CatalogosAspiranteService } from '../../services/catalogos-aspirante.service';
import { AspiranteShellComponent, MEDIA_SELECTOR_PASO } from './aspirante-shell.component';

/** BreakpointObserver con el ancho fijado por la prueba (Karma no cambia el ancho de la ventana). */
function anchoDePrueba(movil: boolean): Pick<BreakpointObserver, 'observe' | 'isMatched'> {
  const estado: BreakpointState = { matches: movil, breakpoints: { [MEDIA_SELECTOR_PASO]: movil } };
  return {
    observe: () => new BehaviorSubject(estado).asObservable(),
    isMatched: () => movil,
  };
}

describe('AspiranteShellComponent (pestañas en escritorio, selector de paso en celular)', () => {
  let fixture: ComponentFixture<AspiranteShellComponent>;
  let http: HttpTestingController;
  let restaurarSesion: () => void;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;

  async function crear(opciones: { movil: boolean; rol: string; candidato?: number }): Promise<void> {
    restaurarSesion = sesionDePrueba(opciones.rol);
    const query = new BehaviorSubject<ParamMap>(
      convertToParamMap(opciones.candidato ? { candidato: String(opciones.candidato) } : {}),
    );
    await TestBed.configureTestingModule({
      imports: [AspiranteShellComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParamMap: query.asObservable(), snapshot: { data: {} } } },
        { provide: BreakpointObserver, useValue: anchoDePrueba(opciones.movil) },
        { provide: CatalogosAspiranteService, useValue: catalogosDePrueba() },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AspiranteShellComponent);
    fixture.detectChanges();
    const url = opciones.candidato ? `/aspirante/fichas/${opciones.candidato}/` : '/aspirante/mi-ficha/';
    http.expectOne((r) => r.method === 'GET' && r.url.endsWith(url)).flush(respuestaDePrueba());
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => {
    http?.verify();
    fixture?.destroy();
    restaurarSesion?.();
  });

  it('escritorio (> 900 px): conserva la tira de 18 pestañas y no pinta el selector', async () => {
    await crear({ movil: false, rol: 'ASPIRANTE' });
    const pestanas = Array.from(raiz().querySelectorAll<HTMLElement>('nav.asp__tabs .asp__tab'));
    expect(pestanas.length).toBe(18);
    expect(pestanas[0].textContent).toContain('General');
    // Modo aspirante (24-nov-2026): con «Autorización» sin terminar, lo que sigue sale apagado y sin enlace.
    expect(pestanas[5].getAttribute('aria-label')).toContain('Residencia, faltan 3 respuestas');
    expect(pestanas[5].getAttribute('aria-label')).toContain('Primero complete «Autorización»');
    expect(pestanas[5].tagName).toBe('SPAN');
    expect(raiz().querySelectorAll('nav.asp__tabs a.asp__tab').length).toBe(2);
    expect(raiz().querySelector('app-aspirante-selector-paso')).toBeNull();
  });

  it('celular (≤ 900 px): el selector de paso reemplaza las pestañas', async () => {
    await crear({ movil: true, rol: 'ASPIRANTE' });
    expect(raiz().querySelector('nav.asp__tabs')).toBeNull();
    const selector = raiz().querySelector('app-aspirante-selector-paso');
    expect(selector).not.toBeNull();
    // Fuera de un paso (la URL de la prueba no es de un paso) marca General.
    expect(selector?.querySelector('.sp__etiqueta')?.textContent?.trim()).toBe('General · Resumen del formulario');
    expect(selector?.querySelectorAll('.sp__item').length).toBe(18);
    expect(selector?.querySelectorAll('.sp__item--bloqueada').length).toBe(16);
    expect(raiz().querySelector('.asp__cuerpo')?.classList).toContain('asp__cuerpo--movil');

    // A 320 px (el teléfono más angosto del esquema) no hay scroll horizontal.
    raiz().style.display = 'block';
    raiz().style.width = '320px';
    fixture.detectChanges();
    // Si falla, el mensaje dice qué se sale (etiqueta.clase y borde derecho).
    const izq = raiz().getBoundingClientRect().left;
    const desbordados = Array.from(raiz().querySelectorAll<HTMLElement>('*'))
      .filter((e) => e.getBoundingClientRect().right - izq > 320)
      .map((e) => `${e.tagName.toLowerCase()}.${e.className} → ${Math.round(e.getBoundingClientRect().right - izq)}`);
    expect(raiz().scrollWidth).withContext(desbordados.join(' | ')).toBeLessThanOrEqual(320);
  });

  it('modo aspirante: el h1 queda solo para lectores de pantalla (la cabecera del marco dice «Mi formulario»)', async () => {
    await crear({ movil: true, rol: 'ASPIRANTE' });
    const h1 = raiz().querySelector('h1.asp__titulo')!;
    expect(h1.textContent?.trim()).toBe('Mi formulario de contratación');
    expect(h1.classList).toContain('asp__sr');
    expect(h1.querySelector('mat-icon')).toBeNull();
    // La línea de la persona y recargar siguen.
    expect(raiz().querySelector('.asp__nombre')?.textContent?.trim()).toBe('ANA PRUEBA');
    expect(raiz().querySelector('button[aria-label="Volver a cargar la ficha"]')).not.toBeNull();
    expect(raiz().querySelector('.asp')?.classList).toContain('asp--aspirante');
  });

  it('modo personal en escritorio: título visible, «Cambiar aspirante» y pestañas como siempre', async () => {
    await crear({ movil: false, rol: 'ADMIN', candidato: 7 });
    const h1 = raiz().querySelector('h1.asp__titulo')!;
    expect(h1.textContent?.trim()).toContain('Formulario contratación');
    expect(h1.classList).not.toContain('asp__sr');
    expect(raiz().querySelector('.asp')?.classList).not.toContain('asp--aspirante');
    expect(raiz().querySelector('button.asp__cambiar')?.textContent).toContain('Cambiar aspirante');
    const pestanas = Array.from(raiz().querySelectorAll<HTMLAnchorElement>('nav.asp__tabs a.asp__tab'));
    expect(pestanas.length).toBe(18);
    // Los enlaces conservan el aspirante abierto.
    expect(pestanas[5].getAttribute('href')).toBe('/dashboard/aspirante/residencia?candidato=7');
  });

  it('personal (ADMIN): no se bloquea ninguna pestaña aunque falten respuestas (24-nov-2026)', async () => {
    await crear({ movil: false, rol: 'ADMIN', candidato: 7 });
    expect(raiz().querySelectorAll('nav.asp__tabs a.asp__tab').length).toBe(18);
    expect(raiz().querySelector('.asp__tab--bloqueada')).toBeNull();
  });
});
