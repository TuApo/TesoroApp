import Swal from 'sweetalert2';

import { UploadTreasuryComponent, cedulasParaInactivar, filasRechazadasDeSaldos } from './upload-treasury.component';

/**
 * Pantalla ANTERIOR de cargas masivas: solo se prueba «Actualizar estados» (inactivar por lista), que
 * desde el 12-nov-2026 lee las cédulas con la función estricta compartida
 * (`tesoreria/compartido/utiles/cedula.ts`). El resto de la pantalla no cambió.
 */
describe('UploadTreasuryComponent · Actualizar estados (lectura estricta de cédulas)', () => {
  type Llamada = { title?: string; html?: string; icon?: string };

  describe('cedulasParaInactivar', () => {
    it('lee bien el «.0» de Excel y nunca junta dígitos de otra cosa', () => {
      const r = cedulasParaInactivar([['12345678.0'], [1099999001], ['AB123456'], ['1234567-8'], ['1.005.851.505'], ['x55'], [''], ['1099999001']], 0);
      expect(r.cedulas).toEqual(['12345678', '1099999001', 'X55']);
      expect(r.rechazadas.map(x => `${x.fila}:${x.valor}`)).toEqual(['4:AB123456', '5:1234567-8', '6:1.005.851.505']);
      expect(r.rechazadas[0].problema).toContain('no se entiende como cédula');
    });

    it('usa la columna indicada y numera las filas como Excel (los datos empiezan en la 2)', () => {
      const r = cedulasParaInactivar([['ANA', 'CC 1'], ['LUIS', '22']], 1);
      expect(r.cedulas).toEqual(['22']);
      expect(r.rechazadas).toEqual([{ fila: 2, valor: 'CC 1', problema: jasmine.stringContaining('no se entiende') }]);
    });
  });

  describe('el flujo de la pantalla', () => {
    let pantalla: UploadTreasuryComponent;
    let tesoreria: { actualizarParcial: jasmine.Spy };
    let fire: jasmine.Spy;
    const procesar = (filas: unknown[][]) => {
      spyOn(pantalla as any, 'leerFilasExcel').and.resolveTo(filas);
      return (pantalla as any).procesarEstadosExcel(new File(['PK'], 'estados.xlsx')) as Promise<void>;
    };
    const llamadas = (): Llamada[] => fire.calls.allArgs().map(a => (typeof a[0] === 'object' ? a[0] : { title: a[0], html: a[1], icon: a[2] }));

    beforeEach(() => {
      tesoreria = { actualizarParcial: jasmine.createSpy('actualizarParcial').and.resolveTo({}) };
      pantalla = new UploadTreasuryComponent(tesoreria as any);
      fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true }) as any);
      spyOn(Swal, 'update');
      spyOn(Swal, 'showLoading');
    });

    it('solo inactiva las cédulas válidas y muestra las filas rechazadas antes de confirmar y en el resumen', async () => {
      await procesar([['CEDULA'], ['12345678.0'], ['AB123456'], [1099999002], ['1234567-8']]);

      expect(tesoreria.actualizarParcial.calls.allArgs()).toEqual([['12345678', { activo: false }], ['1099999002', { activo: false }]]);
      const confirmacion = llamadas().find(l => l.title === '¿Confirmar inactivación?')!;
      expect(confirmacion.html).toContain('Se marcarán <b>2</b> personas');
      expect(confirmacion.html).toContain('2 filas rechazadas (no se envían)');
      expect(confirmacion.html).toContain('Fila 3: «AB123456»');
      expect(confirmacion.html).toContain('Fila 5: «1234567-8»');
      const resumen = llamadas().find(l => l.title === 'Estados actualizados')!;
      expect(resumen.html).toContain('<b>Total procesadas:</b> 4');
      expect(resumen.html).toContain('<b>Actualizadas correctamente:</b> 2');
      expect(resumen.html).toContain('Fila 3 «AB123456»: No se entiende como cédula: no se envió');
    });

    it('si ninguna cédula se puede leer, no envía nada y dice cuáles filas se rechazaron', async () => {
      await procesar([['CEDULA'], ['AB123456'], ['<b>x</b>']]);
      expect(tesoreria.actualizarParcial).not.toHaveBeenCalled();
      const aviso = llamadas().find(l => l.title === 'Ninguna cédula se pudo leer')!;
      expect(aviso.html).toContain('Fila 2: «AB123456»');
      // Lo que viene del archivo no se interpreta como HTML.
      expect(aviso.html).toContain('&lt;b&gt;x&lt;/b&gt;');
      expect(llamadas().some(l => l.title === '¿Confirmar inactivación?')).toBeFalse();
    });

    it('sin filas rechazadas el aviso de confirmación es el de siempre', async () => {
      await procesar([['CEDULA'], ['1099999001']]);
      const confirmacion = llamadas().find(l => l.title === '¿Confirmar inactivación?')!;
      expect(confirmacion.html).toBe('Se marcarán <b>1</b> personas como <b>INACTIVAS</b>.');
      expect(tesoreria.actualizarParcial).toHaveBeenCalledOnceWith('1099999001', { activo: false });
    });

    it('si se cancela la confirmación no envía nada', async () => {
      fire.and.returnValue(Promise.resolve({ isConfirmed: false }) as any);
      await procesar([['CEDULA'], ['1099999001']]);
      expect(tesoreria.actualizarParcial).not.toHaveBeenCalled();
    });
  });

  describe('«Actualizar saldos (masivo)» (L-T-V2: misma lectura estricta; escribe saldos como siempre en las válidas)', () => {
    let pantalla: UploadTreasuryComponent;
    let tesoreria: { actualizarParcial: jasmine.Spy };
    let fire: jasmine.Spy;
    const procesar = (filas: unknown[][]) => {
      spyOn(pantalla as any, 'leerFilasExcel').and.resolveTo(filas);
      return (pantalla as any).procesarSaldosExcel(new File(['PK'], 'saldos.xlsx')) as Promise<void>;
    };
    const llamadas = (): Llamada[] => fire.calls.allArgs().map(a => (typeof a[0] === 'object' ? a[0] : { title: a[0], html: a[1], icon: a[2] }));

    beforeEach(() => {
      tesoreria = { actualizarParcial: jasmine.createSpy('actualizarParcial').and.resolveTo({}) };
      pantalla = new UploadTreasuryComponent(tesoreria as any);
      fire = spyOn(Swal, 'fire').and.returnValue(Promise.resolve({ isConfirmed: true }) as any);
      spyOn(Swal, 'update');
      spyOn(Swal, 'showLoading');
    });

    it('filasRechazadasDeSaldos numera como Excel y deja pasar las válidas', () => {
      const hoja = [['CEDULA', 'SALDOS'], ['12345678.0', 1], ['AB123456', 2], [1099999001, 3], ['1234567-8', 4]];
      expect(filasRechazadasDeSaldos(hoja, hoja.slice(1), 0).map(r => `${r.fila}:${r.valor}`)).toEqual(['3:AB123456', '5:1234567-8']);
    });

    it('con filas que no se entienden: avisa antes con la lista, escribe solo las válidas y las cuenta como error', async () => {
      await procesar([['CEDULA', 'SALDOS', 'SALDO_PENDIENTE'], ['12345678.0', '150,000', '20000'], ['AB123456', '80000', ''], [1099999002, 50000, ''], ['1234567-8', 1, '']]);

      // El saldo se sigue escribiendo como siempre (mismo cálculo y mismo servicio); solo cambia QUIÉN.
      expect(tesoreria.actualizarParcial.calls.allArgs()).toEqual([
        ['12345678', { saldos: 150000, saldo_pendiente: 20000 }],
        ['1099999002', { saldos: 50000 }],
      ]);
      const confirmacion = llamadas().find(l => l.title === '¿Actualizar los saldos de las filas válidas?')!;
      expect(confirmacion.html).toContain('Se actualizarán los saldos de <b>2</b> filas.');
      expect(confirmacion.html).toContain('2 filas rechazadas (no se envían)');
      expect(confirmacion.html).toContain('Fila 3: «AB123456»');
      expect(confirmacion.html).toContain('Fila 5: «1234567-8»');
      const resumen = llamadas().find(l => l.title === 'Saldos actualizados')!;
      expect(resumen.html).toContain('<b>Total procesadas:</b> 4');
      expect(resumen.html).toContain('<b>Actualizadas correctamente:</b> 2');
      expect(resumen.html).toContain('Fila 3 «AB123456»: No se entiende como cédula: no se envió');
      expect(resumen.html).toContain('Fila 5 «1234567-8»: No se entiende como cédula: no se envió');
    });

    it('sin filas rechazadas el flujo es el de siempre: sin confirmación nueva, escribe todas', async () => {
      await procesar([['CEDULA', 'SALDOS'], ['1099999001', 1000], ['X55', 0]]);
      expect(llamadas().some(l => l.title === '¿Actualizar los saldos de las filas válidas?')).toBeFalse();
      expect(tesoreria.actualizarParcial.calls.allArgs()).toEqual([['1099999001', { saldos: 1000 }], ['X55', { saldos: 0 }]]);
      expect(llamadas().find(l => l.title === 'Saldos actualizados')!.html).toContain('<b>Actualizadas correctamente:</b> 2');
    });

    it('si ninguna cédula se puede leer no escribe nada y lista las filas (con el texto escapado)', async () => {
      await procesar([['CEDULA', 'SALDOS'], ['AB123456', 1], ['<i>x</i>', 2]]);
      expect(tesoreria.actualizarParcial).not.toHaveBeenCalled();
      const aviso = llamadas().find(l => l.title === 'Ninguna cédula se pudo leer')!;
      expect(aviso.html).toContain('Fila 2: «AB123456»');
      expect(aviso.html).toContain('&lt;i&gt;x&lt;/i&gt;');
    });

    it('si se cancela la confirmación no escribe nada', async () => {
      fire.and.callFake((opciones: any) => Promise.resolve({ isConfirmed: opciones?.title !== '¿Actualizar los saldos de las filas válidas?' }) as any);
      await procesar([['CEDULA', 'SALDOS'], ['1099999001', 1000], ['AB1', 2]]);
      expect(tesoreria.actualizarParcial).not.toHaveBeenCalled();
    });
  });
});
