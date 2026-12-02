import {
  diasEntre, fechaCorta, fechaDeLosPdf, isoDia, temporalDe, validarFecha, validarTemporal, validarVigencia,
} from './examen-validacion.rules';

describe('examen-validacion.rules (datos del examen médico, 2026-11-11)', () => {
  it('fechas', () => {
    expect(isoDia('2026-11-10T05:00:00Z')).toBe('2026-11-10');
    expect(isoDia('2026-02-31')).toBeNull();
    expect(isoDia('')).toBeNull();
    expect(fechaCorta('2026-11-10')).toBe('10/11/2026');
    expect(diasEntre('2026-11-10', '2026-11-24')).toBe(14);
    expect(diasEntre('2026-11-24', '2026-11-10')).toBe(-14);
    expect(diasEntre(null, '2026-11-10')).toBeNull();
  });

  it('temporalDe entiende el código del contrato y el nombre de la vacante', () => {
    expect(temporalDe('AL')).toBe('APOYO_LABORAL');
    expect(temporalDe('APOYO LABORAL SAS')).toBe('APOYO_LABORAL');
    expect(temporalDe('ta')).toBe('TU_ALIANZA');
    expect(temporalDe('TU ALIANZA SAS')).toBe('TU_ALIANZA');
    expect(temporalDe('')).toBeNull();
    expect(temporalDe('FLORES DE LOS ANDES')).toBeNull();
  });

  describe('validarVigencia (±14 días del ingreso)', () => {
    const ingreso = { fecha: '2026-11-24', origen: 'CONTRATO' as const };

    it('14 días exactos, antes o después, no es alarma', () => {
      expect(validarVigencia('2026-11-10', ingreso).nivel).toBe('OK');
      expect(validarVigencia('2026-12-08', ingreso).nivel).toBe('OK');
      expect(validarVigencia('2026-11-24', ingreso).texto).toContain('el mismo día del ingreso');
    });

    it('más de 14 días antes del ingreso: alarma', () => {
      const v = validarVigencia('2026-11-09', ingreso);
      expect(v.nivel).toBe('ALERTA');
      expect(v.texto).toContain('15 días antes del ingreso');
      expect(v.texto).toContain('del contrato');
    });

    it('más de 14 días después del ingreso: alarma', () => {
      const v = validarVigencia('2026-12-09', ingreso);
      expect(v.nivel).toBe('ALERTA');
      expect(v.texto).toContain('15 días después del ingreso');
    });

    it('sin ingreso o sin fecha del examen solo avisa', () => {
      expect(validarVigencia('2026-11-10', null).nivel).toBe('INFO');
      expect(validarVigencia('2026-11-10', { fecha: null, origen: null }).nivel).toBe('INFO');
      expect(validarVigencia(null, ingreso).nivel).toBe('INFO');
    });

    it('dice si el ingreso es el propuesto por la vacante', () => {
      expect(validarVigencia('2026-11-10', { fecha: '2026-11-12', origen: 'VACANTE' }).texto).toContain('propuesta por la vacante');
    });
  });

  describe('validarTemporal', () => {
    const al = { temporal: 'APOYO_LABORAL' as const, origen: 'VACANTE' as const };

    it('la misma temporal: ok', () => {
      expect(validarTemporal(['APOYO_LABORAL'], al).nivel).toBe('OK');
    });

    it('la otra temporal: alerta', () => {
      const v = validarTemporal(['TU_ALIANZA'], al);
      expect(v.nivel).toBe('ALERTA');
      expect(v.texto).toContain('TU ALIANZA');
      expect(v.texto).toContain('APOYO LABORAL');
    });

    it('no aparece o el proceso no tiene temporal: solo aviso', () => {
      expect(validarTemporal([], al).nivel).toBe('INFO');
      expect(validarTemporal(['TU_ALIANZA'], null).nivel).toBe('INFO');
    });
  });

  describe('fecha del examen', () => {
    it('manda la más reciente con rótulo del examen; la de impresión solo si no hay otra', () => {
      expect(fechaDeLosPdf([
        { fecha: '2026-11-08', origen: 'EXAMEN' },
        { fecha: '2026-11-11', origen: 'IMPRESION' },
        { fecha: '2026-11-10', origen: 'EXAMEN' },
      ])).toEqual({ fecha: '2026-11-10', origen: 'EXAMEN' });
      expect(fechaDeLosPdf([{ fecha: '2026-11-11', origen: 'IMPRESION' }])).toEqual({ fecha: '2026-11-11', origen: 'IMPRESION' });
      expect(fechaDeLosPdf([null])).toBeNull();
    });

    it('distinta a la escrita: alerta', () => {
      const v = validarFecha([{ fecha: '2026-11-10', origen: 'EXAMEN' }], '2026-11-08', '2026-11-11');
      expect(v.nivel).toBe('ALERTA');
      expect(v.texto).toContain('10/11/2026');
      expect(v.texto).toContain('08/11/2026');
    });

    it('futura: alerta', () => {
      expect(validarFecha([{ fecha: '2026-11-20', origen: 'EXAMEN' }], null, '2026-11-11').nivel).toBe('ALERTA');
    });

    it('igual a la escrita o sin escribir: ok, y avisa que se va a poner', () => {
      expect(validarFecha([{ fecha: '2026-11-10', origen: 'EXAMEN' }], '2026-11-10', '2026-11-11').nivel).toBe('OK');
      expect(validarFecha([{ fecha: '2026-11-10', origen: 'EXAMEN' }], '', '2026-11-11').texto).toContain('Se pondrá');
    });

    it('sin leer: solo aviso', () => {
      expect(validarFecha([], null, '2026-11-11').nivel).toBe('INFO');
    });
  });
});
