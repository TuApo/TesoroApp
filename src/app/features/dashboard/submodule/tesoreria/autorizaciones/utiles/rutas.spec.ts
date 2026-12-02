import { UrlSegment, UrlSegmentGroup, Route } from '@angular/router';

import { conPestanas } from './rutas';
import { avisarAntesDeSalir, sinEnviosEnVuelo } from './guardas';

describe('utiles/rutas y guardas (pestañas en la URL)', () => {
  const casar = (url: string) => {
    const segmentos = url.split('/').filter(Boolean).map(p => new UrlSegment(p, {}));
    return conPestanas('bono-mercado', ['ejecucion'])(segmentos, new UrlSegmentGroup(segmentos, {}), {} as Route);
  };

  it('la URL de la pantalla abre la pestaña principal (sin parámetro)', () => {
    const r = casar('bono-mercado');
    expect(r?.consumed.length).toBe(1);
    expect(r?.posParams).toBeUndefined();
  });

  it('la URL de una pestaña la entrega como parámetro `pestana`', () => {
    const r = casar('bono-mercado/ejecucion');
    expect(r?.consumed.length).toBe(2);
    expect(r?.posParams?.['pestana'].path).toBe('ejecucion');
  });

  it('no casa otra pantalla, ni una pestaña que no existe, ni rutas más largas', () => {
    expect(casar('prestamo-calamidad')).toBeNull();
    expect(casar('bono-mercado/otra')).toBeNull();
    expect(casar('bono-mercado/ejecucion/extra')).toBeNull();
    expect(casar('')).toBeNull();
  });

  it('la guarda no deja salir con un envío en vuelo, y sí cuando terminó', () => {
    const guarda = sinEnviosEnVuelo as unknown as (c: unknown) => boolean;
    expect(guarda({ enVuelo: () => true })).toBeFalse();
    expect(guarda({ enVuelo: () => false })).toBeTrue();
    expect(guarda({})).toBeTrue();
  });

  it('avisarAntesDeSalir: con envío en vuelo cancela el evento (el navegador pregunta); sin envío, no lo toca', () => {
    const con = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    avisarAntesDeSalir(con, true);
    expect(con.defaultPrevented).toBeTrue();
    const sin = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    avisarAntesDeSalir(sin, false);
    expect(sin.defaultPrevented).toBeFalse();
  });
});
