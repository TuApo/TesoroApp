import { diferenciaArlContrato, htmlDiferenciaArl, mensajeDiferenciaArl } from './arl-finalizar.rules';

/** `arl` con certificado enlazado (documento_id) salvo que se pase otra cosa. */
const proceso = (arl: any, contrato: any, arlBloqueo: any = { aplica: true }) => ({
  id: 320500, arl: arl ? { documento_id: 77, ...arl } : arl, contrato, arl_bloqueo: arlBloqueo,
});

describe('arl-finalizar.rules', () => {
  describe('diferenciaArlContrato', () => {
    it('misma fecha: nada que avisar (aunque vengan en formatos distintos)', () => {
      expect(diferenciaArlContrato(proceso(
        { fecha_inicio_afiliacion: '2026-11-04' }, { fecha_ingreso: '04/11/2026' }))).toBeNull();
      expect(diferenciaArlContrato(proceso(
        { fecha_inicio_afiliacion: '2026-11-04T00:00:00' }, { fecha_ingreso: '2026-11-04' }))).toBeNull();
    });

    it('fechas distintas: las dos en dd/mm/aaaa', () => {
      expect(diferenciaArlContrato(proceso(
        { fecha_inicio_afiliacion: '2026-11-03' }, { fecha_ingreso: '2026-11-05' })))
        .toEqual({ tipo: 'DISTINTA', inicioArl: '03/11/2026', ingreso: '05/11/2026' });
    });

    it('una ARL registrada se compara aunque el paso no aplique o lo haya saltado un ADMIN', () => {
      expect(diferenciaArlContrato(proceso(
        { fecha_inicio_afiliacion: '2026-11-03' }, { fecha_ingreso: '2026-11-05' }, { aplica: false })))
        .toEqual(jasmine.objectContaining({ tipo: 'DISTINTA' }));
      expect(diferenciaArlContrato(proceso(
        { fecha_inicio_afiliacion: '2026-11-03' }, { fecha_ingreso: '2026-11-05' },
        { aplica: true, salto: { por: 'admin' } })))
        .toEqual(jasmine.objectContaining({ tipo: 'DISTINTA' }));
    });

    it('sin certificado de la ARL no avisa: desde el 2026-11-11 no es obligatorio', () => {
      expect(diferenciaArlContrato(proceso(null, { fecha_ingreso: '2026-11-05' }))).toBeNull();
      expect(diferenciaArlContrato(proceso({ fecha_inicio_afiliacion: '' }, { fecha_ingreso: '2026-11-05' }))).toBeNull();
    });

    it('una fecha que quedó de un certificado quitado no se compara', () => {
      expect(diferenciaArlContrato(proceso(
        { fecha_inicio_afiliacion: '2026-11-03', documento_id: null }, { fecha_ingreso: '2026-11-05' }))).toBeNull();
    });

    it('sin ARL en un proceso de antes del corte o de contratación excepcional: no avisa', () => {
      expect(diferenciaArlContrato(proceso(null, { fecha_ingreso: '2026-11-05' }, { aplica: false }))).toBeNull();
      expect(diferenciaArlContrato(proceso(null, { fecha_ingreso: '2026-11-05' }, null))).toBeNull();
      expect(diferenciaArlContrato(proceso(null, { fecha_ingreso: '2026-11-05' },
        { aplica: true, excepcional: true }))).toBeNull();
    });

    it('sin fecha de ingreso no compara (Finalizar ya lo frena antes)', () => {
      expect(diferenciaArlContrato(proceso({ fecha_inicio_afiliacion: '2026-11-03' }, { fecha_ingreso: null }))).toBeNull();
      expect(diferenciaArlContrato(proceso({ fecha_inicio_afiliacion: '2026-11-03' }, null))).toBeNull();
    });

    it('sin proceso no revienta', () => {
      expect(diferenciaArlContrato(null)).toBeNull();
      expect(diferenciaArlContrato(undefined)).toBeNull();
    });
  });

  it('mensajeDiferenciaArl dice las dos fechas', () => {
    expect(mensajeDiferenciaArl({ tipo: 'DISTINTA', inicioArl: '03/11/2026', ingreso: '05/11/2026' }))
      .toBe('La ARL inicia el 03/11/2026 y el contrato ingresa el 05/11/2026.');
    expect(mensajeDiferenciaArl({ tipo: 'SIN_ARL', ingreso: '05/11/2026' }))
      .toContain('no tiene la ARL registrada');
  });

  it('htmlDiferenciaArl muestra las fechas y dónde corregir', () => {
    const html = htmlDiferenciaArl({ tipo: 'DISTINTA', inicioArl: '03/11/2026', ingreso: '05/11/2026' });
    expect(html).toContain('La ARL inicia el 03/11/2026 y el contrato ingresa el 05/11/2026.');
    expect(html).toContain('Selección → ARL');
    expect(html).toContain('Pago y Transporte');
    expect(htmlDiferenciaArl({ tipo: 'SIN_ARL', ingreso: '05/11/2026' })).toContain('Sin ARL registrada');
  });
});
