import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { CampoFicha, SeccionAspirante } from '../../models/seccion.model';
import { SlugSeccion } from '../../models/ficha.model';
import { catalogosDePrueba } from '../../pruebas/datos-de-prueba';
import { CatalogosAspiranteService } from '../../services/catalogos-aspirante.service';
import { definirSeccion } from '../../utils/definir-seccion';
import { FormularioSeccion } from '../../utils/formulario-seccion';
import { CampoFichaComponent, aniosFecha, fechaDePartes, partesDeFecha } from './campo-ficha.component';

/** Campos con la forma del formulario público v2 (24-nov-2026). */
const NOMBRE: CampoFicha = {
  clave: 'primer_nombre', etiqueta: 'Primer nombre', tipo: 'texto', subseccion: 's', pregunta: 'Nombres',
  validaciones: { validar: (v) => (/^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ' -]+$/.test(String(v)) ? null : 'Escriba solo letras. No use números ni símbolos.') },
};
const SEGUNDO: CampoFicha = { clave: 'segundo_nombre', etiqueta: 'Segundo nombre', tipo: 'texto', subseccion: 's' };
const SEXO: CampoFicha = {
  clave: 'sexo', etiqueta: 'Sexo', tipo: 'seleccion', subseccion: 's', pregunta: 'Sexo',
  opciones: [{ valor: 'F', etiqueta: 'Femenino' }, { valor: 'M', etiqueta: 'Masculino' }],
};
const IDIOMAS: CampoFicha = {
  clave: 'idiomas', etiqueta: 'Idiomas', tipo: 'seleccion-multiple', subseccion: 's',
  opciones: [{ valor: 'ES', etiqueta: 'Español' }, { valor: 'EN', etiqueta: 'Inglés' }],
};
const NACIMIENTO: CampoFicha = { clave: 'fecha_nacimiento', etiqueta: 'Fecha de nacimiento', tipo: 'fecha', subseccion: 's', pregunta: 'Fecha de nacimiento' };

const SECCION: SeccionAspirante = definirSeccion({
  slug: 'datos-personales' as SlugSeccion,
  menu: 'Prueba',
  titulo: 'Prueba',
  orden: 1,
  seccionesIC: [],
  subsecciones: [{ clave: 's', titulo: 'S' }],
  campos: [NOMBRE, SEGUNDO, SEXO, IDIOMAS, NACIMIENTO],
} as unknown as Parameters<typeof definirSeccion>[0]);

describe('CampoFichaComponent — look y reglas del v2', () => {
  let formulario: FormularioSeccion;
  let fixture: ComponentFixture<CampoFichaComponent>;

  const raiz = () => fixture.nativeElement as HTMLElement;

  async function pintar(campo: CampoFicha, ficha: Record<string, unknown> = {}): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [CampoFichaComponent],
      providers: [provideZonelessChangeDetection(), { provide: CatalogosAspiranteService, useValue: catalogosDePrueba() }],
    }).compileComponents();
    formulario = new FormularioSeccion(SECCION, ficha as never);
    fixture = TestBed.createComponent(CampoFichaComponent);
    fixture.componentRef.setInput('formulario', formulario);
    fixture.componentRef.setInput('campo', campo);
    fixture.detectChanges();
    await fixture.whenStable();
  }

  afterEach(() => formulario?.destruir());

  it('etiqueta arriba con * si la pregunta cuenta, sin * si no; caja .v2-control sin Material', async () => {
    await pintar(NOMBRE, { primer_nombre: 'ANA' });
    expect(raiz().querySelector('label.v2-etiqueta')?.textContent).toContain('Primer nombre');
    expect(raiz().querySelector('.v2-req')).not.toBeNull();
    expect(raiz().querySelector('input.v2-control')).not.toBeNull();
    expect(raiz().querySelector('mat-form-field')).toBeNull();
    fixture.componentRef.setInput('campo', SEGUNDO);
    fixture.detectChanges();
    expect(raiz().querySelector('.v2-req')).toBeNull();
  });

  it('lo que falta sale en rojo debajo del campo desde que se abre', async () => {
    await pintar(NOMBRE);
    expect(raiz().querySelector('input.v2-control')?.classList).toContain('malo');
    expect(raiz().querySelector('.v2-error-campo')?.textContent).toContain('Falta responder esta pregunta.');
  });

  it('regla «nombre» del v2: mensaje del v2 bajo el campo al escribir un número', async () => {
    await pintar(NOMBRE, { primer_nombre: 'ANA' });
    const input = raiz().querySelector<HTMLInputElement>('input.v2-control')!;
    input.value = 'ANA2';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(raiz().querySelector('.v2-error-campo')?.textContent).toContain('Escriba solo letras');
  });

  it('lista con búsqueda: filtra por lo escrito y elige con el ratón', async () => {
    await pintar(SEXO);
    const input = raiz().querySelector<HTMLInputElement>('input.v2-combo-inp')!;
    input.dispatchEvent(new Event('focus'));
    input.value = 'masc';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const items = Array.from(raiz().querySelectorAll<HTMLElement>('.v2-combo-item:not(.vaciar)'));
    expect(items.map((i) => i.textContent?.trim())).toEqual(['Masculino']);
    items[0].dispatchEvent(new MouseEvent('mousedown'));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(formulario.control('sexo')?.value).toBe('M');
    expect(raiz().querySelector<HTMLInputElement>('input.v2-combo-inp')!.value).toBe('Masculino');
    expect(raiz().querySelector('.v2-combo-lista')).toBeNull();
  });

  it('al salir con el nombre exacto escrito, toma esa opción (v2: cerrar)', async () => {
    await pintar(SEXO);
    const input = raiz().querySelector<HTMLInputElement>('input.v2-combo-inp')!;
    input.dispatchEvent(new Event('focus'));
    input.value = 'femenino';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(formulario.control('sexo')?.value).toBe('F');
  });

  it('varias respuestas son casillas que se marcan y desmarcan', async () => {
    await pintar(IDIOMAS);
    const chips = () => Array.from(raiz().querySelectorAll<HTMLButtonElement>('button.v2-chip'));
    expect(chips().length).toBe(2);
    chips()[1].click();
    fixture.detectChanges();
    expect(formulario.control('idiomas')?.value).toEqual(['EN']);
    expect(chips()[1].classList).toContain('on');
    chips()[1].click();
    fixture.detectChanges();
    expect(formulario.control('idiomas')?.value).toEqual([]);
  });

  it('fecha en tres listas: arma la fecha, muestra la edad y avisa del día que no existe', async () => {
    await pintar(NACIMIENTO, { fecha_nacimiento: '2000-05-30' });
    const selects = () => Array.from(raiz().querySelectorAll<HTMLSelectElement>('.v2-trio select'));
    expect(selects().length).toBe(3);
    expect(selects().map((s) => s.value)).toEqual(['30', '5', '2000']);
    expect(raiz().querySelector('.v2-edad')?.textContent).toContain('años');
    const mes = selects()[1];
    mes.value = '2';
    mes.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(formulario.control('fecha_nacimiento')?.value).toBe('');
    expect(raiz().querySelector('.v2-error-campo')?.textContent).toContain('Febrero de 2000 no tiene 30 días.');
    const dia = selects()[0];
    dia.value = '29';
    dia.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(formulario.control('fecha_nacimiento')?.value).toBe('2000-02-29');
  });
});

describe('fechas de tres listas (utilidades)', () => {
  it('fechaDePartes / partesDeFecha', () => {
    expect(fechaDePartes({ d: '5', m: '3', a: '2001' })).toBe('2001-03-05');
    expect(fechaDePartes({ d: '31', m: '2', a: '2001' })).toBe('');
    expect(fechaDePartes({ d: '', m: '3', a: '2001' })).toBe('');
    expect(partesDeFecha('2001-03-05')).toEqual({ a: '2001', m: '3', d: '5' });
  });

  it('años como el v2: nacimiento de 1940 a hace 14 años; otras de 1960 a hoy; conserva el guardado', () => {
    const hoy = new Date(2026, 10, 24);
    const nac = aniosFecha(NACIMIENTO, '', hoy);
    expect(nac[0]).toBe('2012');
    expect(nac[nac.length - 1]).toBe('1940');
    const otra = aniosFecha({ ...NACIMIENTO, clave: 'info_cc.fecha_expedicion' }, '1955-01-01', hoy);
    expect(otra[0]).toBe('2026');
    expect(otra).toContain('1955');
  });
});
