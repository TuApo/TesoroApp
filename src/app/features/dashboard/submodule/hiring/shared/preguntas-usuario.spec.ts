/**
 * "Preguntas al usuario" de la Remisión: forma de pago, cuenta y seguro funerario.
 *
 * Vivían en Contratación › Pago y Transporte; las pruebas del seguro y de la tarjeta
 * vinieron de allá. Lo nuevo: son obligatorias (cuentan en el avance que abre los
 * Exámenes de ingreso) y viajan en el guardado de la Remisión.
 */
import { DestroyRef } from '@angular/core';
import { TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { FormBuilder } from '@angular/forms';
import { of, throwError } from 'rxjs';

import { FORMA_DAVIVIENDA, FuentesPreguntasUsuario, PreguntasUsuario } from './preguntas-usuario';

const ORDINARIO = { seguro_funerario_id: 1, nombre: 'Seguro funerario ordinario', valor: 4750, periodicidad: 'QUINCENAL', asignada: true };
const ESPECIAL = { seguro_funerario_id: 2, nombre: 'Seguro funerario especial', valor: 13169, periodicidad: 'QUINCENAL', asignada: true };
/** El endpoint devuelve TODOS los activos; `asignada:false` NO aplica al centro. */
const NO_ASIGNADO = { ...ESPECIAL, asignada: false };

const VACANTE = { id: 10, finca: 'EL CLAVEL', empresa_usuaria_solicita: 'FLORES SAS' };
const OTRA_VACANTE = { id: 20, finca: 'SAN CARLOS', empresa_usuaria_solicita: 'FLORES SAS' };

describe('PreguntasUsuario', () => {
  let p: PreguntasUsuario;
  let fuentes: jasmine.SpyObj<FuentesPreguntasUsuario>;
  /** Seguros que tiene el centro de cada finca. */
  let segurosPorFinca: Record<string, any[]>;

  beforeEach(() => {
    segurosPorFinca = { 'EL CLAVEL': [ORDINARIO], 'SAN CARLOS': [ORDINARIO] };
    const centroDe: Record<string, number> = { 'EL CLAVEL': 100, 'SAN CARLOS': 200 };
    const fincaDe: Record<number, string> = { 100: 'EL CLAVEL', 200: 'SAN CARLOS' };
    fuentes = jasmine.createSpyObj('FuentesPreguntasUsuario',
      ['resolverCentro', 'segurosDeCentro', 'resolverTarjeta', 'documento']);
    fuentes.resolverCentro.and.callFake((finca: string) =>
      of({ opciones: centroDe[finca] ? [{ id: centroDe[finca] }] : [] }));
    fuentes.segurosDeCentro.and.callFake((id: number) => of(segurosPorFinca[fincaDe[id]] ?? []));
    fuentes.documento.and.returnValue('1082490391');

    p = new PreguntasUsuario(new FormBuilder(), fuentes, TestBed.inject(DestroyRef));
  });

  const ctrl = (nombre: string) => p.form.get(nombre)!;
  const conVacante = (v: any = VACANTE) => { p.usarVacante(v); flushMicrotasks(); };

  // ───────────────────────────────────────────────────────────
  describe('obligatorias', () => {

    it('el seguro arranca SIN responder: un NO de antemano la daría por contestada', () => {
      expect(ctrl('seguroFunerario').value).toBeNull();
      expect(ctrl('seguroFunerario').hasError('required')).toBeTrue();
    });

    it('sin responder nada, las tres casillas faltan', () => {
      expect(p.casillas()).toEqual([false, false, false]);
      expect(p.faltantes()).toEqual(['Forma de pago', 'Seguro funerario']);
    });

    it('respondidas las tres, la remisión ya no espera por ellas', () => {
      p.form.patchValue({ formaPago: 'Daviplata', numeroPagos: '3001234567', seguroFunerario: false });

      expect(p.casillas().every(Boolean)).toBeTrue();
      expect(p.faltantes()).toEqual([]);
    });

    it('"Otra" pide escribir cuál, y eso suma una casilla', () => {
      p.form.patchValue({ formaPago: 'Otra', numeroPagos: '123', seguroFunerario: false });

      expect(ctrl('otraFormaPago').hasError('required')).toBeTrue();
      expect(p.casillas()).toEqual([true, true, true, false]);
      expect(p.faltantes()).toEqual(['Otra forma de pago']);
    });

    it('el número de la cuenta acepta texto, no solo 16-18 dígitos', () => {
      p.form.patchValue({ formaPago: 'Bancolombia', numeroPagos: 'CTA-AHORROS 123-456' });

      expect(ctrl('numeroPagos').valid).toBeTrue();
    });

    it('con forma de pago el número es obligatorio', () => {
      p.form.patchValue({ formaPago: 'Bancolombia', numeroPagos: '' });

      expect(ctrl('numeroPagos').hasError('required')).toBeTrue();
      expect(p.faltantes()).toContain('Número de tarjeta');
    });
  });

  // ───────────────────────────────────────────────────────────
  describe('cargar lo guardado en el contrato', () => {

    it('una forma de pago libre reabre "Otra" con su texto', () => {
      p.cargar({ forma_de_pago: 'NEQUI', numero_para_pagos: '300', seguro_funerario: true },
        { vacante: 10, contratado: false });

      expect(ctrl('formaPago').value).toBe('Otra');
      expect(ctrl('otraFormaPago').value).toBe('NEQUI');
      expect(ctrl('seguroFunerario').value).toBeTrue();
    });

    it('sin contrato todo queda sin responder', () => {
      p.form.patchValue({ formaPago: 'Daviplata', seguroFunerario: true });
      p.cargar(null, { vacante: null, contratado: false });

      expect(ctrl('formaPago').value).toBe('');
      expect(ctrl('seguroFunerario').value).toBeNull();
      expect(p.form.pristine).toBeTrue();
    });
  });

  // ───────────────────────────────────────────────────────────
  describe('lo que viaja en el guardado de la Remisión', () => {

    it('sin nada respondido no manda contrato (no crea una fila vacía)', () => {
      expect(p.detalleContrato()).toBeNull();
    });

    it('"Otra" guarda el TEXTO escrito', () => {
      p.form.patchValue({ formaPago: 'Otra', otraFormaPago: 'NEQUI', numeroPagos: '300' });

      expect(p.detalleContrato()!['forma_de_pago']).toBe('NEQUI');
      expect(p.detalleContrato()!['numero_para_pagos']).toBe('300');
    });

    it('con el seguro en NO manda id e importe en null', fakeAsync(() => {
      conVacante();
      p.form.patchValue({ seguroFunerario: false });

      const d = p.detalleContrato()!;
      expect(d['seguro_funerario']).toBeFalse();
      expect(d['seguro_funerario_id']).toBeNull();
      expect(d['seguro_funerario_valor']).toBeNull();
    }));

    it('con SI manda el id y el importe del centro de la vacante', fakeAsync(() => {
      segurosPorFinca['EL CLAVEL'] = [ORDINARIO, ESPECIAL];
      conVacante();
      p.form.patchValue({ seguroFunerario: true, seguroFunerarioId: 2 });

      const d = p.detalleContrato()!;
      expect(d['seguro_funerario']).toBeTrue();
      expect(d['seguro_funerario_id']).toBe(2);
      expect(d['seguro_funerario_valor']).toBe(13169);
    }));

    it('mientras no se conocen los seguros de la vacante, el importe NO viaja', () => {
      fuentes.resolverCentro.and.returnValue(throwError(() => new Error('caído')));
      p.usarVacante(VACANTE);
      p.form.patchValue({ seguroFunerario: true });

      const d = p.detalleContrato()!;
      expect(d['seguro_funerario']).toBeTrue();
      expect('seguro_funerario_id' in d).toBeFalse();
      expect('seguro_funerario_valor' in d).toBeFalse();
    });
  });

  // ───────────────────────────────────────────────────────────
  // El importe sale de la parametrización del CENTRO DE COSTO de la vacante. Con un
  // seguro se resuelve solo; con dos hay que elegir: se le descuenta a la persona.
  describe('valor del seguro funerario', () => {

    it('el valor no se muestra si el seguro es NO', fakeAsync(() => {
      conVacante();
      p.form.patchValue({ seguroFunerario: false });

      expect(p.mostrarValorSeguro).toBeFalse();
    }));

    it('con un solo seguro se resuelve solo, sin pedir que se elija', fakeAsync(() => {
      conVacante();
      p.form.patchValue({ seguroFunerario: true });

      expect(p.seguroRequiereEleccion).toBeFalse();
      expect(ctrl('seguroFunerarioId').value).toBe(1);
      expect(ctrl('seguroFunerarioId').valid).toBeTrue();
      expect(p.valorSeguro).toBe(4750);
    }));

    it('con dos seguros hay que elegir: sin elegir falta una casilla', fakeAsync(() => {
      segurosPorFinca['EL CLAVEL'] = [ORDINARIO, ESPECIAL];
      conVacante();
      p.form.patchValue({ formaPago: 'Daviplata', numeroPagos: '300', seguroFunerario: true });

      expect(p.seguroRequiereEleccion).toBeTrue();
      expect(ctrl('seguroFunerarioId').valid).toBeFalse();
      expect(p.valorSeguro).toBeNull();
      expect(p.casillas()).toEqual([true, true, true, false]);
      expect(p.faltantes()).toEqual(['Valor del seguro funerario']);

      ctrl('seguroFunerarioId').setValue(2);
      expect(p.valorSeguro).toBe(13169);
      expect(p.casillas().every(Boolean)).toBeTrue();
    }));

    it('solo ofrece los seguros ASIGNADOS al centro', fakeAsync(() => {
      segurosPorFinca['EL CLAVEL'] = [ORDINARIO, NO_ASIGNADO];
      conVacante();
      p.form.patchValue({ seguroFunerario: true });

      expect(p.segurosDelCentro().length).toBe(1);
      expect(p.seguroRequiereEleccion).toBeFalse();
    }));

    it('con dos seguros, pasar a NO deja de exigir la elección', fakeAsync(() => {
      segurosPorFinca['EL CLAVEL'] = [ORDINARIO, ESPECIAL];
      conVacante();
      p.form.patchValue({ seguroFunerario: true });
      expect(ctrl('seguroFunerarioId').valid).toBeFalse();

      ctrl('seguroFunerario').setValue(false);
      expect(ctrl('seguroFunerarioId').valid).toBeTrue();
    }));

    it('cambiar de vacante descarta un seguro que el centro nuevo no tiene', fakeAsync(() => {
      segurosPorFinca['EL CLAVEL'] = [ORDINARIO, ESPECIAL];
      conVacante();
      p.form.patchValue({ seguroFunerario: true, seguroFunerarioId: 2 });

      conVacante(OTRA_VACANTE);   // solo el ordinario

      expect(ctrl('seguroFunerarioId').value).toBe(1);
      expect(p.valorSeguro).toBe(4750);
    }));

    it('una respuesta tardía de la vacante anterior no pisa la nueva', fakeAsync(() => {
      p.usarVacante(VACANTE);
      p.usarVacante(OTRA_VACANTE);
      flushMicrotasks();

      expect(p.segurosListos()).toBeTrue();
      expect(fuentes.segurosDeCentro.calls.mostRecent().args[0]).toBe(200);
    }));

    it('un centro sin seguro parametrizado muestra el importe guardado solo si es de esta vacante', fakeAsync(() => {
      segurosPorFinca['EL CLAVEL'] = [];
      p.cargar({ seguro_funerario: true, seguro_funerario_valor: 4000 }, { vacante: 10, contratado: true });
      conVacante();
      expect(p.valorSeguro).toBe(4000);

      segurosPorFinca['SAN CARLOS'] = [];
      conVacante(OTRA_VACANTE);
      expect(p.valorSeguro).toBeNull();
    }));
  });

  // ───────────────────────────────────────────────────────────
  // Al cambiar de vacante ms-hr suelta el importe del contrato sin firmar: en cuanto se
  // conoce el del centro nuevo, se marca para que el guardado automático lo escriba.
  describe('reescribir el importe cuando el centro responde', () => {

    it('contrato sin firmar con SI y sin importe: queda pendiente de guardar', fakeAsync(() => {
      p.cargar({ seguro_funerario: true, seguro_funerario_id: 1 }, { vacante: 10, contratado: false });
      expect(p.form.dirty).toBeFalse();

      conVacante();

      expect(p.form.dirty).toBeTrue();
      expect(p.detalleContrato()!['seguro_funerario_valor']).toBe(4750);
    }));

    it('si ya tiene el importe del catálogo no se reescribe', fakeAsync(() => {
      p.cargar({ seguro_funerario: true, seguro_funerario_id: 1, seguro_funerario_valor: 4750 },
        { vacante: 10, contratado: false });
      conVacante();

      expect(p.form.dirty).toBeFalse();
    }));

    it('un contrato firmado no se toca: su importe es el que se firmó', fakeAsync(() => {
      p.cargar({ seguro_funerario: true, seguro_funerario_id: 1, seguro_funerario_valor: 4000 },
        { vacante: 10, contratado: true });
      conVacante();

      expect(p.form.dirty).toBeFalse();
    }));
  });

  // ───────────────────────────────────────────────────────────
  describe('Davivienda: la cuenta sale de la tarjeta', () => {

    const resolucion = (estado: string, extra: any = {}) => ({
      estado, identificacion: '900', numero_cuenta: null, cuentas_disponibles: [], ocupadas: [],
      mensaje: `veredicto ${estado}`, valido: estado === 'DISPONIBLE' || estado === 'YA_ES_SUYA', ...extra,
    } as any);

    it('pide la identificación y con ella rellena el número de cuenta', fakeAsync(() => {
      fuentes.resolverTarjeta.and.returnValue(of(resolucion('DISPONIBLE', { numero_cuenta: '0550123' })));
      p.form.patchValue({ formaPago: FORMA_DAVIVIENDA, seguroFunerario: false });
      expect(ctrl('numeroIdentificacion').hasError('required')).toBeTrue();

      ctrl('numeroIdentificacion').setValue('900');
      tick(400);

      expect(fuentes.resolverTarjeta).toHaveBeenCalledWith('900', '1082490391');
      expect(ctrl('numeroPagos').value).toBe('0550123');
      expect(p.casillas().every(Boolean)).toBeTrue();
      expect(p.detalleContrato()!['identification_number_tarjeta']).toBe('900');
    }));

    it('una tarjeta de otra persona no viaja y la casilla sigue pendiente', fakeAsync(() => {
      fuentes.resolverTarjeta.and.returnValue(of(resolucion('ASIGNADA_A_OTRO')));
      p.form.patchValue({ formaPago: FORMA_DAVIVIENDA, seguroFunerario: false });
      ctrl('numeroIdentificacion').setValue('900');
      tick(400);

      expect(p.errorAsignacionTarjeta()).toBe('veredicto ASIGNADA_A_OTRO');
      expect(ctrl('numeroIdentificacion').hasError('tarjetaAsignada')).toBeTrue();
      expect(p.casillas()[1]).toBeFalse();
      // ms-hr rechazaría la remisión entera: los datos de pago se quedan fuera.
      expect('forma_de_pago' in p.detalleContrato()!).toBeFalse();
    }));

    it('con varias tarjetas libres se elige una y deja de bloquear', fakeAsync(() => {
      fuentes.resolverTarjeta.and.returnValue(of(resolucion('VARIAS_DISPONIBLES', { cuentas_disponibles: ['A1', 'B2'] })));
      p.form.patchValue({ formaPago: FORMA_DAVIVIENDA });
      ctrl('numeroIdentificacion').setValue('900');
      tick(400);
      expect(p.errorAsignacionTarjeta()).not.toBeNull();

      p.elegirCuentaTarjeta('B2');

      expect(p.errorAsignacionTarjeta()).toBeNull();
      expect(ctrl('numeroPagos').value).toBe('B2');
      expect(p.form.dirty).toBeTrue();
    }));

    it('la misma identificación escrita para otra persona se vuelve a comprobar', fakeAsync(() => {
      fuentes.resolverTarjeta.and.returnValue(of(resolucion('DISPONIBLE', { numero_cuenta: '1' })));
      p.form.patchValue({ formaPago: FORMA_DAVIVIENDA });
      ctrl('numeroIdentificacion').setValue('900');
      tick(400);
      p.cargar({ forma_de_pago: FORMA_DAVIVIENDA }, { vacante: null, contratado: false });
      ctrl('numeroIdentificacion').setValue('900');
      tick(400);

      expect(fuentes.resolverTarjeta).toHaveBeenCalledTimes(2);
    }));
  });
});
