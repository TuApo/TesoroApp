import {
  avisoCcostosOtraTemporal, codigoTemporal, elegirFilaCentroCosto,
} from './centro-costo-temporal.util';

describe('centro-costo-temporal.util', () => {
  // Claves "tal cual el Excel", como responde GET /gestion_centros_costos/.
  const apoyo = { Ccostos: '8301', Temporal: 'Apoyo Laboral TS', 'Empresa ': 'THE ELITE FLOWER S.A.S. C.I.' };
  const alianza = { Ccostos: '8301', Temporal: 'TU ALIANZA S.A.S', 'Empresa ': 'FLORES IPANEMA S.A.S' };
  const parecida = { Ccostos: '83010', Temporal: 'TU ALIANZA S.A.S' };

  it('reconoce la temporal en sus variantes', () => {
    expect(codigoTemporal('Apoyo Laboral TS')).toBe('AL');
    expect(codigoTemporal('APOYO LABORAL TS S.A.S')).toBe('AL');
    expect(codigoTemporal('AL')).toBe('AL');
    expect(codigoTemporal('TU ALIANZA S.A.S')).toBe('TA');
    expect(codigoTemporal('Tu Alianza')).toBe('TA');
    expect(codigoTemporal('ta')).toBe('TA');
    expect(codigoTemporal('')).toBeNull();
    expect(codigoTemporal('OTRA')).toBeNull();
  });

  it('entre las exactas prefiere la de la temporal del proceso', () => {
    const r = elegirFilaCentroCosto([apoyo, alianza], '8301', 'TU ALIANZA SAS');
    expect(r.fila).toBe(alianza);
    expect(r.otraTemporal).toBeNull();
    expect(elegirFilaCentroCosto([alianza, apoyo], '8301', 'AL').fila).toBe(apoyo);
  });

  it('el caso de la novedad: solo existe en Apoyo y el proceso es de Tu Alianza', () => {
    const r = elegirFilaCentroCosto([apoyo, parecida], ' 8301 ', 'TU ALIANZA S.A.S');
    expect(r.fila).toBeNull();
    expect(r.otraTemporal).toBe('AL');
    expect(avisoCcostosOtraTemporal('8301', 'AL', 'TA'))
      .toBe('El Ccostos 8301 es de APOYO LABORAL en el maestro: el proceso sigue en TU ALIANZA y no se tomaron datos de ese centro.');
  });

  it('una fila sin temporal en el maestro no contradice la del proceso', () => {
    const sin = { Ccostos: '8301' };
    expect(elegirFilaCentroCosto([apoyo, sin], '8301', 'TA').fila).toBe(sin);
  });

  it('sin temporal conocida en el proceso, la primera exacta (como antes)', () => {
    expect(elegirFilaCentroCosto([apoyo, alianza], '8301', null).fila).toBe(apoyo);
    expect(elegirFilaCentroCosto([apoyo, alianza], '8301', '').otraTemporal).toBeNull();
  });

  it('sin coincidencia exacta no hay fila ni aviso', () => {
    const r = elegirFilaCentroCosto([parecida], '8301', 'TA');
    expect(r.fila).toBeNull();
    expect(r.otraTemporal).toBeNull();
    expect(elegirFilaCentroCosto(null, '8301', 'TA').fila).toBeNull();
  });

  it('acepta las claves en snake_case', () => {
    const snake = { ccostos: 'cc8190', temporal: 'TU ALIANZA S.A.S' };
    expect(elegirFilaCentroCosto([snake], 'CC8190', 'TA').fila).toBe(snake);
  });
});
