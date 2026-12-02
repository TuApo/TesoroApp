import { claveTiempoZona, etiquetaTiempoZonaAnterior, opcionesTiempoZona, resolverTiempoZona } from './tiempo-zona.util';

/** Filas activas de HACE_CUENTO_ZONA tal como están en db_admin (2026-11-04). */
const FILAS = [
  { codigo: 'MENOS DE 3 MESES', nombre: 'MENOS DE 3 MESES', descripcion: 'Menos de 3 meses', orden: 2 },
  { codigo: 'MENOS DE 6 MESES', nombre: 'MENOS DE 6 MESES', descripcion: 'Menos de 6 meses', orden: 3 },
  { codigo: 'MENOS DE 1 ANIO', nombre: 'MENOS DE 1 ANIO', descripcion: 'Menos de 1 año', orden: 4 },
  { codigo: 'MAS DE 1 ANIO', nombre: 'MAS DE 1 ANIO', descripcion: 'Más de 1 año', orden: 5 },
  // Estas dos no traen `codigo` en el catálogo: el servicio las entrega con codigo ''.
  { codigo: '', nombre: 'MENOS DE UN MES', descripcion: 'Menos de un mes', orden: 1 },
  { codigo: '', nombre: 'TODO LA VIDA', descripcion: 'Toda la vida', orden: 6 },
] as any[];
const OPS = opcionesTiempoZona(FILAS);
const r = (v: unknown) => resolverTiempoZona(v, OPS);

describe('tiempo-zona.util', () => {
  it('ordena el catálogo y usa el nombre cuando no hay código', () => {
    expect(OPS.map((o) => o['codigo'])).toEqual([
      'MENOS DE UN MES', 'MENOS DE 3 MESES', 'MENOS DE 6 MESES', 'MENOS DE 1 ANIO', 'MAS DE 1 ANIO', 'TODO LA VIDA',
    ]);
    expect(OPS[5]['descripcion']).toBe('Toda la vida');
  });

  it('respeta el valor del formulario público (antes «Más de 1 año» salía como «Un mes»)', () => {
    expect(r('MAS DE 1 ANIO')).toEqual({ valor: 'MAS DE 1 ANIO', enCatalogo: true });
    expect(r('MENOS DE 1 ANIO')).toEqual({ valor: 'MENOS DE 1 ANIO', enCatalogo: true });
    expect(r('MENOS DE 3 MESES')).toEqual({ valor: 'MENOS DE 3 MESES', enCatalogo: true });
    expect(r('MENOS DE 6 MESES')).toEqual({ valor: 'MENOS DE 6 MESES', enCatalogo: true });
  });

  it('casa variantes de escritura con la misma opción', () => {
    expect(r('Más de 1 año').valor).toBe('MAS DE 1 ANIO');
    expect(r('TODA LA VIDA').valor).toBe('TODO LA VIDA');
    expect(r('MENOS_DE_UN_MES').valor).toBe('MENOS DE UN MES');
    expect(r('LIFETIME').valor).toBe('TODO LA VIDA');
  });

  it('conserva sin traducir lo que no tiene equivalente exacto', () => {
    expect(r('UN_MES')).toEqual({ valor: 'UN_MES', enCatalogo: false });
    expect(r('MAS_DE_2_MESES')).toEqual({ valor: 'MAS_DE_2_MESES', enCatalogo: false });
    expect(r('DE 1 A 5 AÑOS')).toEqual({ valor: 'DE 1 A 5 AÑOS', enCatalogo: false });
    expect(etiquetaTiempoZonaAnterior('UN_MES')).toBe('Un mes (respuesta anterior)');
    expect(etiquetaTiempoZonaAnterior('DE 1 A 5 AÑOS')).toBe('DE 1 A 5 AÑOS (respuesta anterior)');
  });

  it('vacío sigue vacío', () => {
    expect(r('')).toEqual({ valor: '', enCatalogo: true });
    expect(r(null)).toEqual({ valor: '', enCatalogo: true });
    expect(claveTiempoZona('  más de 1 año ')).toBe('MAS DE 1 ANIO');
  });
});
