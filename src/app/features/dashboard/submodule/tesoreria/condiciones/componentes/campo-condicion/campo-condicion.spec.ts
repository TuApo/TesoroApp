import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import type { CampoCondicion, ValorCampo } from '../../servicios/condiciones-api';
import { CampoCondicionComponente } from './campo-condicion';

describe('CampoCondicionComponente (un campo de condiciones según su tipo)', () => {
  let fixture: ComponentFixture<CampoCondicionComponente>;
  let campo: CampoCondicionComponente;
  let emitidos: ValorCampo[];

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');

  const montar = (c: CampoCondicion, opciones: { original?: CampoCondicion; editar?: boolean; aviso?: string } = {}) => {
    fixture = TestBed.createComponent(CampoCondicionComponente);
    campo = fixture.componentInstance;
    emitidos = [];
    campo.cambio.subscribe(v => emitidos.push(v));
    fixture.componentRef.setInput('campo', c);
    fixture.componentRef.setInput('original', opciones.original ?? c);
    fixture.componentRef.setInput('puedeEditar', opciones.editar ?? true);
    fixture.componentRef.setInput('aviso', opciones.aviso ?? null);
    fixture.detectChanges();
  };

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [CampoCondicionComponente], providers: [provideZonelessChangeDetection()] });
  });

  afterEach(() => fixture?.destroy());

  it('ENTERO: emite el número escrito y muestra el rango permitido', () => {
    montar({ codigo: 'MERCADO_CUOTAS_MAXIMAS', etiqueta: 'Máximo de cuotas', tipo: 'ENTERO', valor: 2, min: 1, max: 6 });
    expect(texto()).toContain('Permitido: de 1 a 6.');
    const entrada = raiz().querySelector('input') as HTMLInputElement;
    entrada.value = '6';
    entrada.dispatchEvent(new Event('change'));
    expect(emitidos).toEqual([6]);
  });

  it('DINERO: al entrar deja solo dígitos y al salir emite el entero con puntos de miles', () => {
    montar({ codigo: 'PRESTAMO_MONTO_MAXIMO', etiqueta: 'Monto máximo', tipo: 'DINERO', valor: 250000, multiplo: 10000 });
    const entrada = raiz().querySelector('input') as HTMLInputElement;
    expect(entrada.value).toBe('250.000');
    entrada.dispatchEvent(new Event('focus'));
    expect(entrada.value).toBe('250000');
    entrada.value = '300.000';
    entrada.dispatchEvent(new Event('blur'));
    expect(emitidos).toEqual([300000]);
    expect(entrada.value).toBe('300.000');
    expect(texto()).toContain('múltiplos de $ 10.000');
  });

  it('SI_NO, MESES y LISTA_SI_NO emiten el valor completo nuevo', () => {
    montar({ codigo: 'PRESTAMO_NO_FONDO', etiqueta: 'No fondo', tipo: 'SI_NO', valor: true });
    (raiz().querySelector('[role="switch"]') as HTMLButtonElement).click();
    expect(emitidos).toEqual([false]);

    montar({ codigo: 'PRESTAMO_BLOQUEO_ESTACIONAL', etiqueta: 'Meses', tipo: 'MESES', valor: [12, 1] });
    (raiz().querySelectorAll('.cc-mes')[5] as HTMLButtonElement).click(); // junio
    expect(emitidos).toEqual([[1, 6, 12]]);

    montar({ codigo: 'ROLES_EXCEPCION', etiqueta: 'Roles', tipo: 'LISTA_SI_NO',
      valor: [{ clave: 'GERENCIA', etiqueta: 'GERENCIA', cuenta: true }, { clave: 'ADMIN', etiqueta: 'ADMIN', cuenta: false }] });
    (raiz().querySelectorAll('input[type="checkbox"]')[1] as HTMLInputElement).dispatchEvent(new Event('change'));
    expect(emitidos).toEqual([[{ clave: 'GERENCIA', etiqueta: 'GERENCIA', cuenta: true }, { clave: 'ADMIN', etiqueta: 'ADMIN', cuenta: true }]]);
  });

  it('sin permiso o con `editable:false` no deja cambiar y lo marca como fijo', () => {
    montar({ codigo: 'DEUDA_COLUMNAS', etiqueta: 'Columnas', tipo: 'SI_NO', valor: true, editable: false });
    expect(texto()).toContain('Fijo');
    expect((raiz().querySelector('[role="switch"]') as HTMLButtonElement).disabled).toBeTrue();

    montar({ codigo: 'MERCADO_CUOTAS_MAXIMAS', etiqueta: 'Cuotas', tipo: 'ENTERO', valor: 2 }, { editar: false });
    expect((raiz().querySelector('input') as HTMLInputElement).disabled).toBeTrue();
  });

  it('si cambió dice el «antes», y pinta el aviso del servidor', () => {
    const original: CampoCondicion = { codigo: 'MERCADO_CUOTAS_MAXIMAS', etiqueta: 'Cuotas', tipo: 'ENTERO', valor: 2 };
    montar({ ...original, valor: 6 }, { original, aviso: 'Con más de 2 cuotas la observación es obligatoria.' });
    expect(texto()).toContain('Antes: 2');
    expect((fixture.nativeElement as HTMLElement).classList.contains('cambiado')).toBeTrue();
    expect(texto()).toContain('Con más de 2 cuotas la observación es obligatoria.');
  });

  it('un tipo desconocido se muestra como texto y no se puede editar', () => {
    montar({ codigo: 'X', etiqueta: 'Otro', tipo: 'RARO', valor: 'algo' });
    expect(raiz().querySelector('input')).toBeNull();
    expect(texto()).toContain('algo');
    expect(campo.editable()).toBeFalse();
  });
});
