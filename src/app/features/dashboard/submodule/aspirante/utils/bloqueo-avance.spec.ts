import { CampoFicha, Faltante, SeccionAspirante } from '../models/seccion.model';
import { faltantesQueBloquean, indicePrimeraIncompleta, seccionAlcanzable } from './bloqueo-avance';

const falta = (clave: string): Faltante => ({ clave, etiqueta: clave, pregunta: clave, subseccion: 's', indice: null });

function seccion(campos: Partial<CampoFicha>[], faltantes: Faltante[]): SeccionAspirante {
  return {
    campos: campos as CampoFicha[],
    completitud: () => ({ completos: 0, total: faltantes.length, faltantes }),
  } as unknown as SeccionAspirante;
}

describe('bloqueo de avance (modo aspirante, 24-nov-2026)', () => {
  it('no bloquean los adjuntos ni lo de solo lectura; sí las preguntas que se contestan aquí', () => {
    const s = seccion(
      [{ clave: 'contacto.email', tipo: 'solo-lectura' }, { clave: 'residencia.barrio', tipo: 'texto' }],
      [],
    );
    const r = faltantesQueBloquean(s, [falta('adjunto:foto'), falta('contacto.email'), falta('residencia.barrio')]);
    expect(r.map((x) => x.clave)).toEqual(['residencia.barrio']);
  });

  it('la primera sección incompleta, sin contar las que solo esperan una foto', () => {
    const completa = seccion([], []);
    const soloFoto = seccion([], [falta('adjunto:foto')]);
    const incompleta = seccion([{ clave: 'x', tipo: 'texto' }], [falta('x')]);
    expect(indicePrimeraIncompleta([completa, soloFoto, incompleta, incompleta], null, null)).toBe(2);
    expect(indicePrimeraIncompleta([completa, soloFoto], null, null)).toBe(-1);
  });

  it('hacia atrás y hasta la primera incompleta sí; más allá no; General siempre', () => {
    expect(seccionAlcanzable(-1, 2)).toBeTrue();
    expect(seccionAlcanzable(0, 2)).toBeTrue();
    expect(seccionAlcanzable(2, 2)).toBeTrue();
    expect(seccionAlcanzable(3, 2)).toBeFalse();
    expect(seccionAlcanzable(9, -1)).toBeTrue();
  });
});
