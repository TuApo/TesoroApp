import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { panelDeEjemplo } from '../../pruebas/datos-de-prueba';
import { PanelPersonaAutz } from './panel-persona';

describe('PanelPersonaAutz (cupo y condiciones de la persona)', () => {
  let fixture: ComponentFixture<PanelPersonaAutz>;

  const texto = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const pintar = (cambios: Parameters<typeof panelDeEjemplo>[0] = {}, entradas: Record<string, unknown> = {}) => {
    fixture = TestBed.createComponent(PanelPersonaAutz);
    fixture.componentRef.setInput('panel', panelDeEjemplo(cambios));
    for (const [clave, valor] of Object.entries(entradas)) fixture.componentRef.setInput(clave, valor);
    fixture.detectChanges();
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PanelPersonaAutz],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
  });

  afterEach(() => fixture?.destroy());

  it('muestra quién es y el desglose del cupo tal como lo dio el servidor', () => {
    pintar();
    const t = texto();
    expect(t).toContain('ANA MARIA PEREZ GOMEZ');
    expect(t).toContain('1099999001');
    expect(t).toContain('Apoyo Laboral TS SAS');
    expect(t).toContain('Cupo disponible para mercado');
    expect(t).toContain('$ 600.000');
    expect(t).toContain('$ 800.000');
    expect(t).toContain('$ 120.000');
    expect(t).toContain('$ 50.000');
    expect(t).toContain('$ 30.000');
    expect(t).toContain('02/03/2026');
    expect(t).toContain('254 días');
    expect((fixture.nativeElement as HTMLElement).querySelector('.cupo.sin-cupo')).toBeNull();
  });

  it('avisa en grande cuando HOY ya tuvo movimientos, con las sedes', () => {
    pintar({ hoy: { cantidad: 2, monto: 250000, sedes: ['SOACHA', 'FONTIBON_CENTRO'] } });
    const aviso = (fixture.nativeElement as HTMLElement).querySelector('.hoy')?.textContent ?? '';
    expect(aviso).toContain('Hoy ya tiene 2 movimientos');
    expect(aviso).toContain('$ 250.000');
    expect(aviso).toContain('SOACHA, FONTIBON CENTRO');
  });

  it('sin movimientos hoy no pinta el aviso', () => {
    pintar();
    expect((fixture.nativeElement as HTMLElement).querySelector('.hoy')).toBeNull();
  });

  it('explica las reglas que no cumple y el motivo del rechazo', () => {
    pintar({
      cupo: {
        aprobado: false, motivo: 'Ingresó hace menos de 7 días.', cupo_disponible: 0,
        reglas: [
          { codigo: 'A', nombre: 'Tope por antigüedad', estado: 'CUMPLE', bloquea: false, mensaje: 'Aplica 100.000' },
          { codigo: 'B', nombre: 'Ventana de ingreso', estado: 'NO_CUMPLE', bloquea: true, mensaje: 'Debe esperar 7 días desde el ingreso.' },
        ],
        advertencias: ['Tiene un mercado sin recoger desde hace 10 días.'],
      },
    });
    const t = texto();
    expect(t).toContain('No se le puede autorizar');
    expect(t).toContain('Ingresó hace menos de 7 días.');
    expect(t).toContain('Ventana de ingreso');
    expect(t).toContain('Debe esperar 7 días desde el ingreso.');
    expect(t).not.toContain('Tope por antigüedad');          // las que sí cumple no hacen ruido aquí
    expect(t).toContain('Tiene un mercado sin recoger desde hace 10 días.');
    expect((fixture.nativeElement as HTMLElement).querySelector('.cupo.sin-cupo')).not.toBeNull();
  });

  it('dice si pertenece al fondo; en préstamo aclara que no aplica', () => {
    pintar({ fondo: { pertenece: true, descuento: 40000 } });
    expect(texto()).toContain('Pertenece al fondo de empleados');
    expect(texto()).toContain('$ 40.000');
    expect(texto()).toContain('ya está restado del cupo');

    pintar({ fondo: { pertenece: true, descuento: 40000 } }, { tipo: 'CALAMIDAD' });
    expect(texto()).toContain('Cupo disponible para préstamo');
    expect(texto()).toContain('no puede recibir préstamo en efectivo');
    expect(fixture.nativeElement.querySelector('.fondo-sin-prestamo')).toBeNull();
  });

  it('préstamo a quien ahorra en el fondo y el SERVIDOR dice que no: aviso rojo arriba con su motivo', () => {
    pintar({
      fondo: { pertenece: true, descuento: 40000 },
      cupo: { aprobado: false, motivo: 'Pertenece a un fondo de empleados', cupo_disponible: 0 },
    }, { tipo: 'CALAMIDAD' });
    const aviso = fixture.nativeElement.querySelector('.fondo-sin-prestamo') as HTMLElement;
    expect(aviso).not.toBeNull();
    expect(aviso.getAttribute('role')).toBe('alert');
    expect(aviso.textContent).toContain('No aplica el préstamo en efectivo: ahorra en el fondo de empleados');
    expect(aviso.textContent).toContain('Pertenece a un fondo de empleados');
    expect(aviso.textContent).toContain('$ 40.000');

    // En mercado nunca se pinta: allí el fondo solo resta del cupo.
    pintar({
      fondo: { pertenece: true, descuento: 40000 },
      cupo: { aprobado: false, motivo: 'Sin cupo', cupo_disponible: 0 },
    });
    expect(fixture.nativeElement.querySelector('.fondo-sin-prestamo')).toBeNull();
  });

  it('con el valor digitado dice cuánto le quedaría o cuánto se pasa', () => {
    pintar({}, { montoSolicitado: 150000 });
    expect(texto()).toContain('Con este valor le quedarían $ 450.000');

    pintar({}, { montoSolicitado: 700000 });
    expect(texto()).toContain('Este valor supera el cupo en $ 100.000');

    pintar({}, { montoSolicitado: 150000, recalculando: true });
    expect(texto()).toContain('Actualizando…');
  });

  it('en préstamo programado el «no» de las reglas se presenta como dictamen, no como bloqueo', () => {
    pintar({ cupo: { aprobado: false, motivo: 'Tiene menos de 2 meses de antigüedad.' } }, { tipo: 'PROGRAMADO' });
    const t = texto();
    expect(t).toContain('No cumple las condiciones de préstamo');
    expect(t).toContain('queda como dictamen para quien la estudia');
    expect(t).not.toContain('No se le puede autorizar');
  });

  it('dice si lo comprado sin reflejar ya resta del cupo o es solo un aviso', () => {
    pintar({ cupo: { ejecutado_sin_reflejar: 30000, ejecutado_sin_reflejar_resta_cupo: false } });
    expect(texto()).toContain('Todavía no resta del cupo.');
    pintar({ cupo: { ejecutado_sin_reflejar: 30000, ejecutado_sin_reflejar_resta_cupo: true } });
    expect(texto()).toContain('Ya está restado del cupo.');
    pintar({ cupo: { ejecutado_sin_reflejar: 0 } });
    expect(texto()).not.toContain('resta del cupo');
    expect(texto()).not.toContain('restado del cupo');
  });

  it('franja destacada: lo que ya se llevó en la web sin reflejar y cuánto le quedaría descontándolo', () => {
    // Sin la clave del servidor: cupo 600.000 − 30.000 = 570.000.
    pintar();
    let franja = (fixture.nativeElement as HTMLElement).querySelector('.sin-reflejar')?.textContent ?? '';
    expect(franja).toContain('Ya se llevó $ 30.000 en compras hechas en la web que todavía no están en su saldo.');
    expect(franja).toContain('Descontándolas le quedarían $ 570.000');

    // Con la clave del servidor manda ella.
    pintar({ cupo: { ejecutado_sin_reflejar: 80000, cupo_descontando_ejecutado: 500000 } });
    franja = (fixture.nativeElement as HTMLElement).querySelector('.sin-reflejar')?.textContent ?? '';
    expect(franja).toContain('Ya se llevó $ 80.000');
    expect(franja).toContain('le quedarían $ 500.000');

    // Nunca negativo, aunque lo comprado supere el cupo.
    pintar({ cupo: { ejecutado_sin_reflejar: 700000 } });
    expect((fixture.nativeElement as HTMLElement).querySelector('.sin-reflejar')?.textContent).toContain('le quedarían $ 0');

    // Si ya resta del cupo, o no hay nada comprado, no hay franja.
    pintar({ cupo: { ejecutado_sin_reflejar: 30000, ejecutado_sin_reflejar_resta_cupo: true } });
    expect((fixture.nativeElement as HTMLElement).querySelector('.sin-reflejar')).toBeNull();
    pintar({ cupo: { ejecutado_sin_reflejar: 0 } });
    expect((fixture.nativeElement as HTMLElement).querySelector('.sin-reflejar')).toBeNull();
  });

  it('con «sí resta» encendido dice en grande que lo comprado en la web ya está descontado del cupo', () => {
    pintar({ cupo: { ejecutado_sin_reflejar: 30000, ejecutado_sin_reflejar_resta_cupo: true, cupo_disponible: 570000 } });
    const restado = (fixture.nativeElement as HTMLElement).querySelector('.sin-reflejar-restado')?.textContent ?? '';
    expect(restado).toContain('El cupo ya descuenta $ 30.000 en compras hechas en la web.');
    expect(restado).toContain('ya restan del cupo disponible');
    expect((fixture.nativeElement as HTMLElement).querySelector('.sin-reflejar')).toBeNull();   // no es el aviso de «solo aviso»
    pintar({ cupo: { ejecutado_sin_reflejar: 0, ejecutado_sin_reflejar_resta_cupo: true } });
    expect((fixture.nativeElement as HTMLElement).querySelector('.sin-reflejar-restado')).toBeNull();
  });

  it('marca a la persona bloqueada con su motivo', () => {
    pintar({ persona: { bloqueado: true, observacion_bloqueo: 'Embargo judicial' } });
    expect(texto()).toContain('Bloqueado');
    expect(texto()).toContain('Embargo judicial');
  });

  // ── R4-T1 (reunión 27-nov): de dónde sale la deuda que calcula el cupo ──
  const deudaVigente = (cambios: Record<string, unknown> = {}) => ({
    fuente: 'DESPRENDIBLE', fuente_parametro: 'DESPRENDIBLE', respaldo_escritorio: false, motivo_respaldo: null,
    desprendible: {
      concepto: 'Nom. 01 al 15 de noviembre de 2026', periodo: '1–15 nov 2026', generado_en: '2026-11-13T16:46:04-05:00',
      generado_texto: '13/11/2026', fecha_subida: '2026-11-14', corte_origen: 'GENERACION', saldo_total_final: 40400,
      enlace: 'https://drive.google.com/file/d/x/view',
    },
    ingreso_contrato: '2026-10-05', corte: '2026-11-13T21:46:04Z', corte_texto: '13/11/2026 16:46',
    posteriores: [{ id: 101397, fecha: '2026-11-21T15:00:00Z', fecha_texto: '21/11/2026', codigo: 'MER-261121-0003',
      tipo: 'MERCADO', origen: 'WEB', valor: 230000 }],
    total_posteriores: 230000, deuda_liquidacion_anterior: null, deuda: 270400, deuda_escritorio: 922700,
    resumen: 'Saldo del desprendible 1–15 nov 2026 (generado 13/11): $40.400 + sacado después: $230.000 = deuda $270.400',
    ...cambios,
  });

  it('R4-T1: pinta el resumen de la deuda con el cupo y, plegado, lo sacado después', () => {
    pintar({ cupo: { deuda_total: 270400, ejecutado_sin_reflejar: 0, cupo_disponible: 479600, deuda_vigente: deudaVigente() } });
    const raiz = fixture.nativeElement as HTMLElement;
    const bloque = raiz.querySelector('.deuda-vigente')?.textContent ?? '';
    expect(bloque).toContain('Modo prueba');
    expect(bloque).toContain('= deuda $270.400');
    expect(bloque).toContain('→ cupo $ 479.600');
    expect(raiz.querySelector('.dv-respaldo')).toBeNull();
    const detalle = raiz.querySelector('details.dv-posteriores') as HTMLDetailsElement;
    expect(detalle.open).toBeFalse();
    expect(detalle.querySelector('summary')?.textContent).toContain('Ver lo sacado después');
    const tabla = detalle.querySelector('table')?.textContent ?? '';
    expect(tabla).toContain('21/11/2026');
    expect(tabla).toContain('MER-261121-0003');
    expect(tabla).toContain('Mercado');
    expect(tabla).toContain('Web');
    expect(tabla).toContain('$ 230.000');
    // La deuda dice de dónde sale y lo comprado sin reflejar ya está dentro: esa cifra sobra.
    expect(texto()).toContain('Desprendible + lo sacado después');
    expect(texto()).not.toContain('Comprado, aún sin reflejar');
  });

  it('R4-T1: si se cayó al escritorio lo avisa en ámbar con el motivo', () => {
    pintar({ cupo: { deuda_vigente: deudaVigente({
      fuente: 'ESCRITORIO', respaldo_escritorio: true, motivo_respaldo: 'Drive no respondió al leer el desprendible.',
      desprendible: null, posteriores: [], total_posteriores: 0, deuda: 922700, resumen: 'Deuda del escritorio $922.700',
    }) } });
    const aviso = (fixture.nativeElement as HTMLElement).querySelector('.dv-respaldo');
    expect(aviso?.classList.contains('aviso')).toBeTrue();
    expect(aviso?.textContent).toContain('Se usó el saldo del escritorio porque Drive no respondió al leer el desprendible.');
    expect(texto()).toContain('Del escritorio (respaldo)');
    expect((fixture.nativeElement as HTMLElement).querySelector('details.dv-posteriores')).toBeNull();
  });

  it('R4-T1: sin desprendible del contrato vigente dice lo sacado desde el ingreso; suma la liquidación anterior', () => {
    pintar({ cupo: { deuda_vigente: deudaVigente({
      fuente: 'DESDE_INGRESO', desprendible: null, total_posteriores: 230000, deuda: 230000, deuda_liquidacion_anterior: 150000,
    }) } });
    const bloque = (fixture.nativeElement as HTMLElement).querySelector('.deuda-vigente')?.textContent ?? '';
    expect(bloque).toContain('Sin desprendible del contrato vigente (ingreso 05/10/2026): sacado desde el ingreso $ 230.000 = deuda $ 230.000');
    expect(bloque).toContain('+ saldo negativo de una liquidación anterior $ 150.000');
  });

  it('R4-T1: con un servidor anterior (sin deuda_vigente) se ve como antes', () => {
    pintar();
    expect((fixture.nativeElement as HTMLElement).querySelector('.deuda-vigente')).toBeNull();
    expect(texto()).toContain('Comprado, aún sin reflejar');
    expect(texto()).not.toContain('Desprendible + lo sacado después');
  });
});
