import { parametros } from './parametros';
import {
  atajoDelRango, diasDelRango, esDia, marcaDeArchivo, rangoInvertido, rangoRapido, relojDeBogota,
} from './rangos';

describe('rangos de fechas de tesorería (días de Bogotá)', () => {
  // Miércoles 11 de noviembre de 2026.
  const HOY = '2026-11-11';

  it('cada atajo da su rango contado desde hoy', () => {
    expect(rangoRapido('hoy', HOY)).toEqual({ desde: '2026-11-11', hasta: '2026-11-11' });
    expect(rangoRapido('ayer', HOY)).toEqual({ desde: '2026-11-10', hasta: '2026-11-10' });
    expect(rangoRapido('semana', HOY)).toEqual({ desde: '2026-11-09', hasta: '2026-11-11' });
    expect(rangoRapido('mes', HOY)).toEqual({ desde: '2026-11-01', hasta: '2026-11-11' });
    expect(rangoRapido('mes_pasado', HOY)).toEqual({ desde: '2026-10-01', hasta: '2026-10-31' });
    expect(rangoRapido('ultimos_30', HOY)).toEqual({ desde: '2026-10-13', hasta: '2026-11-11' });
    expect(rangoRapido('anio', HOY)).toEqual({ desde: '2026-01-01', hasta: '2026-11-11' });
  });

  it('la semana empieza el lunes, también cuando hoy es domingo o lunes', () => {
    expect(rangoRapido('semana', '2026-11-15')).toEqual({ desde: '2026-11-09', hasta: '2026-11-15' });
    expect(rangoRapido('semana', '2026-11-09')).toEqual({ desde: '2026-11-09', hasta: '2026-11-09' });
  });

  it('el mes pasado cruza bien el cambio de año', () => {
    expect(rangoRapido('mes_pasado', '2027-01-05')).toEqual({ desde: '2026-12-01', hasta: '2026-12-31' });
    expect(rangoRapido('mes_pasado', '2028-03-10')).toEqual({ desde: '2028-02-01', hasta: '2028-02-29' });
  });

  it('reconoce qué atajo corresponde a un rango puesto a mano', () => {
    expect(atajoDelRango('2026-11-01', '2026-11-11', HOY)).toBe('mes');
    expect(atajoDelRango('2026-11-11', '2026-11-11', HOY)).toBe('hoy');
    expect(atajoDelRango('2026-11-02', '2026-11-11', HOY)).toBeNull();
    expect(atajoDelRango('', '2026-11-11', HOY)).toBeNull();
  });

  it('cuenta los días del rango con los dos extremos', () => {
    expect(diasDelRango('2026-11-11', '2026-11-11')).toBe(1);
    expect(diasDelRango('2026-01-01', '2026-12-31')).toBe(365);
    expect(diasDelRango('2026-11-01', '')).toBeNull();
    expect(diasDelRango('ayer', '2026-11-11')).toBeNull();
  });

  it('valida días de calendario y detecta el rango al revés', () => {
    expect(esDia('2026-02-28')).toBeTrue();
    expect(esDia('2026-02-30')).toBeFalse();
    expect(esDia('11/11/2026')).toBeFalse();
    expect(esDia(null)).toBeFalse();
    expect(rangoInvertido('2026-11-12', '2026-11-11')).toBeTrue();
    expect(rangoInvertido('2026-11-11', '2026-11-11')).toBeFalse();
    expect(rangoInvertido('2026-11-12', '')).toBeFalse();
  });

  it('la marca de archivo usa la hora de Bogotá (a las 02:00 UTC todavía es el día anterior)', () => {
    expect(marcaDeArchivo(new Date('2026-11-12T02:07:00Z'))).toBe('20261111-2107');
    expect(marcaDeArchivo(new Date('2026-11-11T13:05:00Z'))).toBe('20261111-0805');
  });

  it('pasa un instante UTC a hora de reloj de Bogotá, sin zona', () => {
    expect(relojDeBogota('2026-11-11T23:05:09Z')).toBe('2026-11-11T18:05:09');
    expect(relojDeBogota('2026-11-12T04:30:00Z')).toBe('2026-11-11T23:30:00');
    expect(relojDeBogota('2026-11-11T05:00:00Z')).toBe('2026-11-11T00:00:00');
    expect(relojDeBogota(null)).toBe('');
    expect(relojDeBogota('no es fecha')).toBe('');
  });
});

describe('parametros de consulta de la API v2', () => {
  it('omite lo vacío, recorta espacios y une los arreglos con comas', () => {
    const p = parametros({
      q: '  perez ', estado: ['PENDIENTE', ' EJECUTADA ', ''], temporal: '', sede: null, origen: undefined,
      pagina: 0, con_observacion: false, tipo_operacion: [],
    });
    expect(p.get('q')).toBe('perez');
    expect(p.get('estado')).toBe('PENDIENTE,EJECUTADA');
    expect(p.get('pagina')).toBe('0');
    expect(p.get('con_observacion')).toBe('false');
    expect(p.keys().sort()).toEqual(['con_observacion', 'estado', 'pagina', 'q']);
  });
});
