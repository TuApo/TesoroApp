import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, UrlTree, provideRouter } from '@angular/router';

import { formularioDePrueba } from '../../pruebas/datos-de-prueba';
import { SECCIONES_ASPIRANTE } from '../../secciones/secciones.registry';
import { avanceDeGrupos, avanceGlobal } from '../../utils/avance';
import { ItemNavegacion, itemGeneral, itemVista } from '../../utils/navegacion';
import { SelectorPasoComponent } from './selector-paso.component';

/** General + los 17 pasos con el avance del backend: Residencia con 3 por contestar, lo demás completo. */
function itemsDePrueba(): ItemNavegacion[] {
  const f = formularioDePrueba({ RESIDENCIA: 3 });
  return [itemGeneral(avanceGlobal(f)), ...avanceDeGrupos(SECCIONES_ASPIRANTE, f).map(itemVista)];
}

const esperarTarea = () => new Promise<void>((r) => setTimeout(r));

describe('SelectorPasoComponent (pasos del formulario en celular)', () => {
  let fixture: ComponentFixture<SelectorPasoComponent>;
  let navegar: jasmine.Spy;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const boton = () => raiz().querySelector<HTMLButtonElement>('button.sp__boton')!;
  const hoja = () => raiz().querySelector<HTMLDialogElement>('dialog.sp__hoja')!;
  const enlaces = () => Array.from(raiz().querySelectorAll<HTMLAnchorElement>('a.sp__item'));

  const crear = (actual: string, queryParams: Record<string, unknown> = {}) => {
    fixture = TestBed.createComponent(SelectorPasoComponent);
    fixture.componentRef.setInput('items', itemsDePrueba());
    fixture.componentRef.setInput('actual', actual);
    fixture.componentRef.setInput('queryParams', queryParams);
    fixture.detectChanges();
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SelectorPasoComponent],
      providers: [provideZonelessChangeDetection(), provideRouter([])],
    }).compileComponents();
    navegar = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
  });

  afterEach(() => {
    if (hoja()?.open) hoja().close();
    fixture?.destroy();
  });

  it('dice «Paso X de 17 · Nombre», el estado del paso y el avance del formulario', () => {
    crear('residencia');
    expect(raiz().querySelector('.sp__etiqueta')?.textContent?.trim()).toBe('Paso 5 de 17 · Residencia');
    expect(raiz().querySelector('.sp__chip')?.textContent?.trim()).toBe('Faltan 3');
    expect(raiz().querySelector('.sp__pct')?.textContent?.trim()).toBe('97 % del formulario');
    expect((raiz().querySelector('.sp__relleno') as HTMLElement).style.width).toBe('97%');
    expect(boton().getAttribute('aria-haspopup')).toBe('dialog');
    expect(boton().getAttribute('aria-expanded')).toBe('false');
    expect(hoja().open).toBeFalse();
  });

  it('en General dice «General · Resumen del formulario» (no es un paso)', () => {
    crear('general');
    expect(raiz().querySelector('.sp__etiqueta')?.textContent?.trim()).toBe('General · Resumen del formulario');
    expect(raiz().querySelector('.sp__chip')).toBeNull();
  });

  it('sin avance del backend no dibuja barra ni números', () => {
    fixture = TestBed.createComponent(SelectorPasoComponent);
    fixture.componentRef.setInput('items', [itemGeneral(null), ...avanceDeGrupos(SECCIONES_ASPIRANTE, null).map(itemVista)]);
    fixture.componentRef.setInput('actual', 'hijos');
    fixture.detectChanges();
    expect(raiz().querySelector('.sp__etiqueta')?.textContent?.trim()).toBe('Paso 7 de 17 · Hijos');
    expect(raiz().querySelector('.sp__avance')).toBeNull();
    expect(raiz().querySelector('.sp__chip')).toBeNull();
  });

  it('al tocarlo abre la lista: General arriba, los 17 pasos con su estado y el actual marcado', async () => {
    crear('residencia');
    boton().click();
    fixture.detectChanges();
    expect(hoja().open).toBeTrue();
    expect(boton().getAttribute('aria-expanded')).toBe('true');

    const items = enlaces();
    expect(items.length).toBe(18);
    expect(items[0].querySelector('.sp__nombre')?.textContent?.trim()).toBe('General');
    expect(items[0].getAttribute('aria-label')).toBe('General, formulario al 97 %');
    expect(items[1].getAttribute('aria-label')).toBe('Paso 1 de 17: Autorización, completa');
    expect(items[1].getAttribute('data-estado')).toBe('completa');

    const actual = items[5];
    expect(actual.getAttribute('aria-current')).toBe('page');
    expect(actual.getAttribute('aria-label')).toBe('Paso 5 de 17: Residencia, faltan 3 respuestas');
    expect(actual.getAttribute('data-estado')).toBe('falta');
    expect(actual.querySelector('.sp__marca')?.textContent?.trim()).toBe('Actual');
    expect(actual.querySelector('.sp__estado')?.textContent?.trim()).toBe('Faltan 3');
    expect(items.filter((a) => a.hasAttribute('aria-current')).length).toBe(1);
    expect(items[17].getAttribute('href')).toBe('/dashboard/aspirante/billetera');

    // El foco arranca en el paso abierto.
    await esperarTarea();
    expect(document.activeElement).toBe(actual);
  });

  it('teclado: flechas, Inicio y Fin recorren la lista; Escape cierra y devuelve el foco al botón', async () => {
    crear('residencia');
    boton().click();
    fixture.detectChanges();
    await esperarTarea();
    const items = enlaces();
    const lista = raiz().querySelector<HTMLElement>('ol.sp__lista')!;
    const tecla = (key: string) => lista.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

    tecla('ArrowDown');
    expect(document.activeElement).toBe(items[6]);
    tecla('ArrowUp');
    tecla('ArrowUp');
    expect(document.activeElement).toBe(items[4]);
    tecla('End');
    expect(document.activeElement).toBe(items[17]);
    tecla('Home');
    expect(document.activeElement).toBe(items[0]);

    // Escape llega al <dialog> como «cancel».
    hoja().dispatchEvent(new Event('cancel', { cancelable: true }));
    fixture.detectChanges();
    expect(hoja().open).toBeFalse();
    expect(boton().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(boton());
  });

  it('al elegir un paso cierra la lista, avisa cuál y navega conservando ?candidato=', () => {
    crear('residencia', { candidato: 7 });
    const elegidos: string[] = [];
    fixture.componentInstance.elegido.subscribe((s) => elegidos.push(s));
    boton().click();
    fixture.detectChanges();

    enlaces()[6].click();
    fixture.detectChanges();
    expect(hoja().open).toBeFalse();
    expect(elegidos).toEqual(['pareja']);
    expect(navegar).toHaveBeenCalled();
    const destino = navegar.calls.mostRecent().args[0] as UrlTree;
    expect(TestBed.inject(Router).serializeUrl(destino)).toBe('/dashboard/aspirante/pareja?candidato=7');
  });

  it('a 320 px no se sale de ancho: el nombre se corta con «…» y el estado sigue a la vista', () => {
    crear('ref-familiares');
    raiz().style.display = 'block';
    raiz().style.width = '320px';
    fixture.detectChanges();
    expect(boton().scrollWidth).toBeLessThanOrEqual(boton().clientWidth);
    expect(raiz().scrollWidth).toBeLessThanOrEqual(320);
    const chip = raiz().querySelector<HTMLElement>('.sp__chip, .sp__abrir')!;
    expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(boton().getBoundingClientRect().right);
  });

  it('tocar el fondo oscuro cierra la lista', () => {
    crear('general');
    boton().click();
    fixture.detectChanges();
    hoja().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();
    expect(hoja().open).toBeFalse();
  });

  it('modo aspirante: los pasos bloqueados (después de la primera incompleta) salen apagados y sin enlace', () => {
    fixture = TestBed.createComponent(SelectorPasoComponent);
    const items = itemsDePrueba().map((it, i) => (i > 5 ? { ...it, bloqueado: true } : it));
    fixture.componentRef.setInput('items', items);
    fixture.componentRef.setInput('actual', 'residencia');
    fixture.detectChanges();
    expect(enlaces().length).toBe(6);
    const bloqueados = raiz().querySelectorAll('.sp__item--bloqueada[aria-disabled="true"]');
    expect(bloqueados.length).toBe(12);
    expect(bloqueados[0].getAttribute('href')).toBeNull();
  });
});
