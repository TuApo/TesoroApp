import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideEchartsCore } from 'ngx-echarts';

import { environment } from '@/environments/environment';
import { EscaleraTopes } from './componentes/escalera/escalera';
import { CondicionesTopes } from './condiciones';
import { cambiarTope } from './edicion';
import { condicionesDeEjemplo, pruebaDeEjemplo, revisionDeEjemplo } from './pruebas/datos-condiciones';
import type { Condiciones, Revision } from './servicios/condiciones-api';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/condiciones`;

describe('CondicionesTopes (§F3: la web manda, con simulador y motivo)', () => {
  let fixture: ComponentFixture<CondicionesTopes>;
  let pantalla: CondicionesTopes;
  let http: HttpTestingController;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const botonGuardar = (): HTMLButtonElement => raiz().querySelector('#cond-guardar') as HTMLButtonElement;

  /** Deja correr las pausas (revisión 700 ms, simulador 300 ms) y responde lo que quedó pendiente. */
  const responderPendientes = (revision: Revision = revisionDeEjemplo()) => {
    fixture.detectChanges();
    jasmine.clock().tick(800);
    http.match(r => r.url === `${BASE}/revisar`).forEach(r => r.flush(revision));
    http.match(r => r.url === `${BASE}/probar`).forEach(r => r.flush(pruebaDeEjemplo()));
    fixture.detectChanges();
  };

  const abrir = (c: Condiciones = condicionesDeEjemplo(), revision: Revision = revisionDeEjemplo()) => {
    fixture = TestBed.createComponent(CondicionesTopes);
    pantalla = fixture.componentInstance;
    fixture.detectChanges();
    const req = http.expectOne(r => r.url === BASE && r.method === 'GET');
    req.flush(c);
    responderPendientes(revision);
  };

  beforeEach(async () => {
    jasmine.clock().install();
    const lienzo = {
      setOption: () => undefined, resize: () => undefined, dispose: () => undefined, isDisposed: () => false,
      on: () => undefined, off: () => undefined,
    };
    TestBed.configureTestingModule({
      imports: [CondicionesTopes],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    TestBed.overrideComponent(EscaleraTopes, {
      set: { providers: [provideEchartsCore({ echarts: { init: () => lienzo } as any })] },
    });
    await TestBed.compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
    jasmine.clock().uninstall();
  });

  it('pinta pasos, pestañas, escalera con sus 7 tramos y el simulador', () => {
    abrir();
    const t = texto();
    expect(t).toContain('Ajusta las reglas');
    expect(t).toContain('Mira qué pasaría');
    expect(t).toContain('Guarda con un motivo');
    expect(t).toContain('Sin cambios todavía');
    expect([...raiz().querySelectorAll('.tes-pestana')].map(b => b.textContent!.replace(/\d+/g, '').trim()))
      // Ronda 2 (24-nov): «Decisiones de la reunión» va primero, solo para quien puede editar.
      .toEqual(['Decisiones de la reunión', 'Mercado', 'Préstamo', 'Qué cuenta como deuda', 'Productos especiales', 'Historial']);
    expect(raiz().querySelectorAll('.esc-fila[data-tramo]').length).toBe(7);
    expect(raiz().querySelector('.esc-fila[data-tramo="6"] .esc-adelante')?.textContent).toContain('en adelante');
    expect(t).toContain('Pruébalo con un trabajador');
    expect(t).toContain('Sí puede');
    expect(t).toContain('Las reglas tienen sentido: no hay errores');
    expect(t).toContain('1 aviso en Préstamo');
    expect(t).toContain('1 aviso en Qué cuenta como deuda');
    // D1 del usuario (16-nov): el mini tablero se queda solo en Inicio e Informes.
    expect(raiz().querySelector('app-tes-mini-tablero')).toBeNull();
  });

  it('modo solo lectura: lo dice, no deja editar ni guardar, pero sí probar en el simulador', () => {
    abrir(condicionesDeEjemplo({ puede_editar: false, motivo_solo_lectura: null }));
    expect(texto()).toContain('Modo solo lectura.');
    expect(texto()).toContain('pídele a gerencia el permiso de edición');
    // Sin permiso de edición no aparece la pestaña de decisiones (el servidor también lo exige).
    expect([...raiz().querySelectorAll('.tes-pestana')].some(b => b.textContent!.includes('Decisiones'))).toBeFalse();
    expect(raiz().querySelector('.esc-tabla input')).toBeNull();
    expect(raiz().querySelector('#cond-motivo')).toBeNull();
    expect(botonGuardar().disabled).toBeTrue();

    pantalla.cambiarCampo('MERCADO_CUOTAS_MAXIMAS', 6);
    expect(pantalla.propuesta()).toBeNull();

    // El simulador sí consulta (con propuesta nula = lo guardado).
    expect(texto()).toContain('Lleva 20 días en la empresa');
  });

  it('editar un tope: se revisa con la propuesta, se ve lo que cambia y a quién afecta, y se guarda con motivo', () => {
    abrir();
    const tramos = pantalla.pestanaActual()!.escalera!.tramos;
    pantalla.cambiarTramos(cambiarTope(tramos, 3, 400000));
    fixture.detectChanges();
    expect(texto()).toContain('1 cambio');

    jasmine.clock().tick(800);
    const rev = http.expectOne(r => r.url === `${BASE}/revisar`);
    expect(rev.request.body.version).toBe('3f9a1c0b7e2d4a51');
    expect(rev.request.body.propuesta.pestanas[0].clave).toBe('MERCADO');
    expect(rev.request.body.propuesta.pestanas[0].escalera.tramos[3].tope).toBe(400000);
    rev.flush(revisionDeEjemplo({
      cambios: [{ pestana: 'MERCADO', campo: 'escalera.tramos[3].tope', etiqueta: 'Del día 16 al 30', antes: 350000, despues: 400000 }],
      afectados: { activos: 6801, suben: 812, bajan: 0, quedan_en_cero: 131, cupo_total_antes: 3120450000, cupo_total_despues: 3161050000, ejemplos: [] },
    }));
    http.match(r => r.url === `${BASE}/probar`).forEach(r => r.flush(pruebaDeEjemplo()));
    fixture.detectChanges();

    expect(texto()).toContain('Del día 16 al 30');
    expect(texto()).toContain('Les sube el cupo');
    expect(texto()).toContain('812');
    expect(botonGuardar().disabled).toBeTrue();
    expect(texto()).toContain('Escribe el motivo del cambio');

    pantalla.ponerMotivo('Ajuste anual por el salario mínimo 2027');
    fixture.detectChanges();
    expect(botonGuardar().disabled).toBeFalse();
    botonGuardar().click();
    fixture.detectChanges();

    const put = http.expectOne(r => r.url === BASE && r.method === 'PUT');
    expect(put.request.body.version).toBe('3f9a1c0b7e2d4a51');
    expect(put.request.body.motivo).toBe('Ajuste anual por el salario mínimo 2027');
    expect(put.request.body.propuesta.pestanas[0].escalera.tramos[3].tope).toBe(400000);
    expect(put.request.body.clave_idempotencia).toMatch(/^[0-9a-f-]{36}$/);
    expect(botonGuardar().disabled).toBeTrue(); // en vuelo
    expect(pantalla.enVuelo()).toBeTrue();

    const nuevas = condicionesDeEjemplo({ version: 'aaaaaaaaaaaaaaaa' });
    nuevas.pestanas[0].escalera!.tramos[3].tope = 400000;
    put.flush({ ok: true, version: 'aaaaaaaaaaaaaaaa', historial_id: 'C-12', condiciones: nuevas });
    fixture.detectChanges();
    expect(texto()).toContain('Guardado.');
    expect(texto()).toContain('C-12');
    expect(pantalla.propuesta()).toBeNull();
    expect(pantalla.motivo()).toBe('');
    responderPendientes();
  });

  it('un error del servidor en la revisión bloquea el guardado y se puede ir a verlo', () => {
    abrir();
    pantalla.cambiarCampo('MERCADO_CUOTAS_MAXIMAS', 9);
    pantalla.ponerMotivo('Prueba de un valor fuera de rango');
    responderPendientes(revisionDeEjemplo({
      validaciones: [{ pestana: 'MERCADO', nivel: 'ERROR', codigo: 'FUERA_DE_RANGO', mensaje: 'Las cuotas van de 1 a 6.', campo: 'MERCADO_CUOTAS_MAXIMAS' }],
    }));
    expect(texto()).toContain('1 error en Mercado: Las cuotas van de 1 a 6.');
    expect(texto()).toContain('Corrige el error marcado antes de guardar.');
    expect(botonGuardar().disabled).toBeTrue();
    expect(raiz().querySelector('app-tes-campo-condicion[data-codigo="MERCADO_CUOTAS_MAXIMAS"] .cc-mensaje')?.textContent)
      .toContain('Las cuotas van de 1 a 6.');
  });

  it('si alguien guardó antes (409 VERSION_DESACTUALIZADA) lo explica y deja traer lo nuevo', () => {
    abrir();
    pantalla.cambiarCampo('PRESTAMO_CUOTAS_MAXIMAS', 5);
    pantalla.ponerMotivo('Subir cuotas de préstamo a cinco');
    responderPendientes(revisionDeEjemplo({ validaciones: [] }));
    botonGuardar().click();
    http.expectOne(r => r.url === BASE && r.method === 'PUT').flush(
      { ok: false, codigo: 'VERSION_DESACTUALIZADA', error: 'Las condiciones cambiaron mientras editabas.' },
      { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(texto()).toContain('Alguien guardó otras condiciones antes que tú');
    expect(texto()).toContain('Las condiciones cambiaron mientras editabas.');

    (raiz().querySelector('.cond-guardar .tsr-alerta .tsr-boton') as HTMLButtonElement).click();
    http.expectOne(r => r.url === BASE && r.method === 'GET').flush(condicionesDeEjemplo({ version: 'bbbbbbbbbbbbbbbb' }));
    responderPendientes();
    expect(pantalla.propuesta()).toBeNull();
    expect(pantalla.original()!.version).toBe('bbbbbbbbbbbbbbbb');
  });

  it('sin respuesta clara al guardar no dice «no se guardó»: pide comprobar', () => {
    abrir();
    pantalla.cambiarCampo('PRESTAMO_CUOTAS_MAXIMAS', 5);
    pantalla.ponerMotivo('Subir cuotas de préstamo a cinco');
    responderPendientes(revisionDeEjemplo({ validaciones: [] }));
    botonGuardar().click();
    http.expectOne(r => r.url === BASE && r.method === 'PUT').flush(null, { status: 504, statusText: 'Gateway Timeout' });
    fixture.detectChanges();
    expect(texto()).toContain('no sabemos si quedó registrado');
  });

  it('el historial se pide al abrir su pestaña y muestra antes → después', () => {
    abrir();
    pantalla.elegirPestana('HISTORIAL');
    fixture.detectChanges();
    const req = http.expectOne(r => r.url === `${BASE}/historial`);
    expect(req.request.params.get('pagina')).toBe('0');
    req.flush({ items: [{ id: 'C-3', guardado_en: '2026-11-12T21:00:00Z', guardado_por: 'NATHALIA OVALLE', motivo: 'Ajuste de prueba',
      origen: 'WEB', cambios: [{ pestana: 'MERCADO', etiqueta: 'Del día 16 al 30', antes: 350000, despues: 400000 }] }], total: 1, pagina: 0, por_pagina: 20 });
    responderPendientes();
    expect(texto()).toContain('NATHALIA OVALLE');
    expect(texto()).toContain('Esta pantalla');
    (raiz().querySelector('.cond-hist-cabeza') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(texto()).toContain('$ 350.000');
    expect(texto()).toContain('$ 400.000');
  });

  it('una versión nueva del escritorio queda como aviso y se puede cargar para revisarla', () => {
    abrir(condicionesDeEjemplo({
      escritorio: { candado: true, version_pendiente: 2, aviso: {
        version: 2, motivo: 'SMLMV 2027', diferencias: [{ pestana: 'PRESTAMO', etiqueta: 'Monto máximo por préstamo', web: 250000, escritorio: 300000 }],
        propuesta: { pestanas: [{ clave: 'PRESTAMO', campos: [{ codigo: 'PRESTAMO_MONTO_MAXIMO', valor: 300000 }] }] },
      } },
    }));
    expect(texto()).toContain('El escritorio publicó la versión 2');
    expect(pantalla.propuesta()).toBeNull(); // nunca se aplica sola
    pantalla.usarEscritorio();
    responderPendientes(revisionDeEjemplo({ validaciones: [] }));
    expect(pantalla.propuesta()!.pestanas[0].campos).toEqual([{ codigo: 'PRESTAMO_MONTO_MAXIMO', valor: 300000 }]);
    expect(pantalla.motivo()).toContain('versión 2');

    // Al guardar se le dice al servidor qué versión del escritorio se adopta.
    botonGuardar().click();
    const put = http.expectOne(r => r.url === BASE && r.method === 'PUT');
    expect(put.request.body.version_escritorio).toBe(2);
    put.flush({ ok: true, version: 'cccccccccccccccc', historial_id: 'C-9', condiciones: condicionesDeEjemplo({ version: 'cccccccccccccccc' }) });
    responderPendientes();
    expect(pantalla.versionEscritorioAdoptada()).toBeNull();
  });

  it('un editor puede descartar la versión del escritorio con un motivo (sin tocar las condiciones)', () => {
    abrir(condicionesDeEjemplo({
      escritorio: { candado: true, version_pendiente: 3, aviso: {
        version: 3, motivo: null, diferencias: [], propuesta: null, notas: ['El tope de 61+ días no se pudo leer.'] } },
    }));
    expect(texto()).toContain('El tope de 61+ días no se pudo leer.');
    (raiz().querySelector('#cond-descartar') as HTMLButtonElement).click();
    fixture.detectChanges();
    const confirmar = raiz().querySelector('#cond-confirmar-descarte') as HTMLButtonElement;
    expect(confirmar.disabled).toBeTrue();               // sin motivo no se puede
    pantalla.motivoDescarte.set('Nathalia confirmó que la web manda');
    fixture.detectChanges();
    confirmar.click();
    const req = http.expectOne(r => r.url === `${BASE}/escritorio/3/descartar`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ motivo: 'Nathalia confirmó que la web manda' });
    req.flush({ ok: true });
    http.expectOne(r => r.url === BASE && r.method === 'GET').flush(condicionesDeEjemplo());
    responderPendientes();
    expect(texto()).toContain('quedó descartada');
    expect(pantalla.propuesta()).toBeNull();
  });

  it('quien no edita ve el aviso del escritorio pero no puede cargarlo ni descartarlo', () => {
    abrir(condicionesDeEjemplo({ puede_editar: false, escritorio: { candado: true, version_pendiente: 3, aviso: {
      version: 3, diferencias: [], propuesta: { pestanas: [] } } } }));
    expect(texto()).toContain('El escritorio publicó la versión 3');
    expect(raiz().querySelector('#cond-descartar')).toBeNull();
  });

  it('pregunta antes de salir con cambios sin guardar', () => {
    abrir();
    expect(pantalla.puedeSalir()).toBeTrue();
    pantalla.cambiarCampo('MERCADO_CUOTAS_MAXIMAS', 3);
    const confirmar = spyOn(window, 'confirm').and.returnValue(false);
    expect(pantalla.puedeSalir()).toBeFalse();
    expect(confirmar).toHaveBeenCalled();
    responderPendientes();
  });
});
