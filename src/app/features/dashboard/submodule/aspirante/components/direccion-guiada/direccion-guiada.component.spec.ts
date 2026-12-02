import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { FormControl } from '@angular/forms';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { DireccionGuiadaComponent } from './direccion-guiada.component';

describe('DireccionGuiadaComponent', () => {
  let fixture: ComponentFixture<DireccionGuiadaComponent>;
  let comp: DireccionGuiadaComponent;
  let control: FormControl<string>;

  async function crear(valor: string): Promise<void> {
    control = new FormControl(valor, { nonNullable: true });
    fixture = TestBed.createComponent(DireccionGuiadaComponent);
    comp = fixture.componentInstance;
    fixture.componentRef.setInput('control', control);
    fixture.componentRef.setInput('etiqueta', 'Dirección de residencia');
    fixture.componentRef.setInput('idDom', 'asp-residencia-direccion');
    fixture.detectChanges();
    await fixture.whenStable();
  }

  const texto = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DireccionGuiadaComponent],
      providers: [provideZonelessChangeDetection(), provideNoopAnimations()],
    }).compileComponents();
  });

  it('reparte lo guardado sin reescribirlo y muestra «Queda así»', async () => {
    await crear('CALLE 5 # 12-30 CASA 2');
    expect(comp.partes.via.value).toBe('CALLE');
    expect(comp.partes.num1.value).toBe('5');
    expect(comp.partes.num2.value).toBe('12');
    expect(comp.partes.num3.value).toBe('30');
    expect(comp.partes.comp.value).toBe('CASA 2');
    expect(control.value).toBe('CALLE 5 # 12-30 CASA 2');
    expect(control.dirty).toBeFalse();
    expect(texto()).toContain('Queda así: CALLE 5 # 12-30 CASA 2');
    expect((fixture.nativeElement as HTMLElement).querySelector('#asp-residencia-direccion')).not.toBeNull();
  });

  it('arma la dirección parte por parte; a medias el campo queda vacío', async () => {
    await crear('');
    comp.partes.via.setValue('CARRERA');
    comp.partes.num1.setValue('35b');
    comp.partes.num2.setValue('25');
    expect(control.value).toBe('');
    comp.partes.num3.setValue('53');
    expect(control.value).toBe('CARRERA 35B # 25-53');
    expect(control.dirty).toBeTrue();
    comp.partes.comp.setValue('apto 201');
    expect(control.value).toBe('CARRERA 35B # 25-53 APTO 201');
  });

  it('vereda pide una sola descripción', async () => {
    await crear('');
    comp.partes.via.setValue('VEREDA');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(comp.sinNumero()).toBeTrue();
    comp.partes.libre.setValue('el rosal');
    expect(control.value).toBe('VEREDA EL ROSAL');
  });

  it('si el valor cambia desde fuera (descartar / refrescar), vuelve a repartirlo', async () => {
    await crear('CALLE 5 # 12-30');
    control.setValue('DIAGONAL 45A # 3-10');
    expect(comp.partes.via.value).toBe('DIAGONAL');
    expect(comp.partes.num1.value).toBe('45A');
    control.setValue('');
    expect(comp.partes.via.value).toBe('');
  });

  it('con el control deshabilitado (solo consulta) las partes también lo están', async () => {
    await crear('CALLE 5 # 12-30');
    control.disable();
    expect(comp.partes.via.disabled).toBeTrue();
    expect(comp.partes.num1.disabled).toBeTrue();
    control.enable();
    expect(comp.partes.via.enabled).toBeTrue();
  });

  it('en rojo cuando falta: el mensaje se muestra y la vía vacía va marcada', async () => {
    await crear('');
    fixture.componentRef.setInput('faltante', true);
    fixture.componentRef.setInput('mensaje', 'Falta esta respuesta.');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(texto()).toContain('Falta esta respuesta.');
    expect(comp.rojoVia.isErrorState()).toBeTrue();
  });

  it('24-nov: números con letra y BIS; teclado de texto; al salir quedan canónicos', async () => {
    await crear('');
    comp.partes.via.setValue('CALLE');
    fixture.detectChanges();
    await fixture.whenStable();
    const inputs = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('.dg__placa input');
    expect(inputs.length).toBe(3);
    inputs.forEach((i) => expect(i.getAttribute('inputmode')).toBe('text'));
    comp.partes.num1.setValue('12bisa');
    comp.partes.num2.setValue('5b');
    comp.partes.num3.setValue('30');
    expect(control.value).toBe('CALLE 12 BIS A # 5B-30');
    comp.alSalirNumero('num1', 'via');
    expect(comp.partes.num1.value).toBe('12 BIS A');
    expect(control.value).toBe('CALLE 12 BIS A # 5B-30');
  });

  it('24-nov: un número que no vale deja el campo vacío, en rojo y con aviso', async () => {
    await crear('CALLE 5 # 12-30');
    comp.partes.num1.setValue('abc');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(control.value).toBe('');
    expect(comp.rojoNum1.isErrorState()).toBeTrue();
    expect(comp.rojoNum2.isErrorState()).toBeFalse();
    expect(texto()).toContain('Revise los números');
    comp.partes.num1.setValue('5 sur');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(control.value).toBe('CALLE 5 SUR # 12-30');
    expect(texto()).not.toContain('Revise los números');
  });

  it('24-nov: reparte lo guardado antes sin espacio («12BIS») y no lo reescribe', async () => {
    await crear('CALLE 12BIS # 5-30');
    expect(comp.partes.num1.value).toBe('12 BIS');
    expect(control.value).toBe('CALLE 12BIS # 5-30');
    expect(control.dirty).toBeFalse();
  });

  it('controles nativos del look v2: id en la vía, «*» si es obligatoria, ayuda arriba, .malo en rojo', async () => {
    await crear('');
    fixture.componentRef.setInput('obligatorio', true);
    fixture.componentRef.setInput('ayuda', 'Como aparece en un recibo.');
    fixture.componentRef.setInput('faltante', true);
    fixture.detectChanges();
    await fixture.whenStable();
    const raiz = fixture.nativeElement as HTMLElement;
    const via = raiz.querySelector('#asp-residencia-direccion')!;
    expect(via.tagName).toBe('SELECT');
    expect(via.classList).toContain('v2-control');
    expect(via.classList).toContain('malo');
    expect(raiz.querySelector('legend .v2-req')).not.toBeNull();
    const ayuda = raiz.querySelector('.v2-ayuda')!;
    expect(ayuda.compareDocumentPosition(via) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(raiz.querySelector('mat-form-field')).toBeNull();
  });
});
