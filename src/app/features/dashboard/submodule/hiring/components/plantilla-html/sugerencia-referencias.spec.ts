import {
  comentariosPendientes, conDatosDeReferencias, concordarParentesco, correccionesParentesco, esFichaTecnica, sugerenciasReferencias,
} from './sugerencia-referencias';
import { generoPorTerminacion } from './genero-nombres';

describe('sugerenciasReferencias', () => {
  const ficha: Record<string, string> = {
    'Nombre Referencia Personal 1': 'MAIKOL VERGARA',
    'Parentesco Referencia Personal 1': 'vecino',
    'Tiempo Conoce Referencia Personal 1': '5',
    'Nombre Referencia Personal 2': 'DANIEL ORJUELA',
    'Nombre Referencia Familiar 1': 'LINA BERMUDEZ',
    'Parentesco Referencia Familiar 1': 'HERMANA',
    'Tiempo Conoce Referencia Familiar 1': 'toda la vida',
    'Nombre Empresa Experiencia Laboral 1': 'FONDO NACIONAL',
  };
  const dato = (p: string) => ficha[p] ?? '';
  const vacios = [
    'Referenciación Personal 1', 'Referenciación Personal 2', 'Referenciación Familiar 1',
    'Referenciación Familiar 2', 'Referenciación Empresa Experiencia Laboral 1',
    'Referenciación Empresa Experiencia Laboral 2', 'Primer Apellido',
  ];

  it('arma la frase con parentesco y tiempo reales, y omite referencias sin nombre', () => {
    const r = Object.fromEntries(sugerenciasReferencias(vacios, dato, '1122415324').map((s) => [s.expr, s.texto]));
    expect(Object.keys(r).sort()).toEqual([
      'Referenciación Empresa Experiencia Laboral 1', 'Referenciación Familiar 1',
      'Referenciación Personal 1', 'Referenciación Personal 2',
    ]);
    expect(r['Referenciación Personal 1']).toMatch(/^VECINO, LO CONOCE HACE 5 AÑOS, LO REFIERE COMO UNA PERSONA [A-Z]+$/);
    expect(r['Referenciación Personal 2']).toMatch(/^AMIGO, LO REFIERE COMO UNA PERSONA /);
    expect(r['Referenciación Familiar 1']).toMatch(/^HERMANA, LO CONOCE DE TODA LA VIDA, LO REFIERE COMO UNA PERSONA /);
    expect(r['Referenciación Empresa Experiencia Laboral 1']).toBe('CONFIRMA LA VINCULACIÓN LABORAL');
  });

  it('es estable para la misma persona', () => {
    expect(sugerenciasReferencias(vacios, dato, '1')).toEqual(sugerenciasReferencias(vacios, dato, '1'));
  });

  it('quita la @ del parentesco con el género de la referencia y usa LA con trabajadora', () => {
    const f: Record<string, string> = {
      'Sexo (F - M) | texto_sexo': 'Femenino',
      'Nombre Referencia Personal 1': 'LUZ MARINA PEREZ',
      'Nombre Referencia Familiar 1': 'LINA MARCELA BERMUDEZ',
      'Parentesco Referencia Familiar 1': 'HERMAN@',
      'Nombre Referencia Familiar 2': 'JUAN CARLOS BERMUDEZ',
      'Parentesco Referencia Familiar 2': 'TI?@',
    };
    const r = Object.fromEntries(sugerenciasReferencias(vacios, (p) => f[p] ?? '', '1').map((s) => [s.expr, s.texto]));
    expect(r['Referenciación Personal 1']).toMatch(/^AMIGA, LA REFIERE COMO UNA PERSONA /);
    expect(r['Referenciación Familiar 1']).toMatch(/^HERMANA, LA REFIERE COMO UNA PERSONA /);
    expect(r['Referenciación Familiar 2']).toMatch(/^TIO, LA REFIERE COMO UNA PERSONA /);
    expect(Object.values(r).join(' ')).not.toContain('@');
  });
});

describe('conDatosDeReferencias (ficha sin celdas de parentesco ni tiempo, como la de Tu Alianza)', () => {
  // La ficha solo muestra el nombre; el parentesco y el tiempo vienen de la persona en ms-hr.
  const ficha: Record<string, string> = {
    'Nombre Referencia Personal 1': 'MAIKOL VERGARA',
    'Nombre Referencia Personal 2': 'DANIEL ORJUELA',
    'Nombre Referencia Familiar 1': 'LINA BERMÚDEZ',
    'Nombre Referencia Familiar 2': 'JUAN BERMUDEZ',
  };
  const refs = [
    { id: 1, tipo: 'PERSONAL', nombre: 'MAIKOL VERGARA' },
    { id: 9, tipo: 'PERSONAL1', nombre: 'maikol  vergara', parentesco: 'VECINO', tiempo_conoce: '3 AÑOS' },
    { id: 2, tipo: 'PERSONAL2', nombre: 'OTRA PERSONA', parentesco: 'PRIMO', tiempo_conoce: '8' },
    { id: 3, tipo: 'FAMILIAR1', nombre: 'LINA BERMUDEZ', parentesco: 'HERMANA', tiempo_conoce: '' },
    { id: 4, tipo: 'FAMILIAR2', nombre: 'JUAN BERMUDEZ', parentesco: 'TIO', tiempo_conoce: '10' },
  ];
  const vacios = ['Referenciación Personal 1', 'Referenciación Personal 2', 'Referenciación Familiar 1', 'Referenciación Familiar 2'];

  it('arma "{parentesco}, lo conoce {tiempo}, lo refiere como una persona {cualidad}" con los datos de la persona', () => {
    const dato = conDatosDeReferencias((p) => ficha[p] ?? '', { referencias: refs });
    const r = Object.fromEntries(sugerenciasReferencias(vacios, dato, '1').map((s) => [s.expr, s.texto]));
    expect(r['Referenciación Personal 1']).toMatch(/^VECINO, LO CONOCE HACE 3 AÑOS, LO REFIERE COMO UNA PERSONA [A-Z]+$/);
    // Familiar sin tiempo: de toda la vida, como en el documento (V48).
    expect(r['Referenciación Familiar 1']).toMatch(/^HERMANA, LO CONOCE DE TODA LA VIDA, LO REFIERE COMO UNA PERSONA /);
    expect(r['Referenciación Familiar 2']).toMatch(/^TIO, LO CONOCE HACE 10 AÑOS, LO REFIERE COMO UNA PERSONA /);
  });

  it('no toma el parentesco de otra persona: sin nombre que case, queda como antes', () => {
    const dato = conDatosDeReferencias((p) => ficha[p] ?? '', { referencias: refs });
    const r = Object.fromEntries(sugerenciasReferencias(vacios, dato, '1').map((s) => [s.expr, s.texto]));
    expect(r['Referenciación Personal 2']).toMatch(/^AMIGO, LO REFIERE COMO UNA PERSONA /);
  });

  it('lo que la ficha muestra manda sobre ms-hr', () => {
    const f = { ...ficha, 'Parentesco Referencia Personal 1': 'COMPAÑERO', 'Tiempo Conoce Referencia Personal 1': '2' };
    const r = sugerenciasReferencias(['Referenciación Personal 1'], conDatosDeReferencias((p) => f[p as keyof typeof f] ?? '', { referencias: refs }), '1');
    expect(r[0].texto).toMatch(/^COMPAÑERO, LO CONOCE HACE 2 AÑOS, /);
  });

  it('comentariosPendientes usa las referencias de la persona', () => {
    const html = '<span class="ph-edit" data-expr="Nombre Referencia Familiar 2">JUAN BERMUDEZ</span>'
      + '<span class="ph-edit" data-expr="Referenciación Familiar 2"></span>';
    const [p] = comentariosPendientes(html, {}, '1', { referencias: refs });
    expect(p.texto).toMatch(/^TIO, LO CONOCE HACE 10 AÑOS, LO REFIERE COMO UNA PERSONA /);
  });
});

describe('comentario de las referencias LABORALES', () => {
  const ficha: Record<string, string> = {
    'Nombre Empresa Experiencia Laboral 1': 'Flores La Sabana S.A.S',
    'Cargo del Trabajador #1': 'operario de cultivo',
    'Motivo Retiro #1': 'renuncia voluntaria',
    'Nombre Empresa Experiencia Laboral 2': 'CULTIVOS EL ROSAL',
  };
  const experiencias = [
    { id: 1, empresa: 'FLORES LA SABANA SAS', cargo: 'OTRO CARGO', tiempo_trabajado: '2', motivo_retiro: 'OTRO MOTIVO' },
    { id: 2, empresa: 'cultivos el rosal', cargo: 'AUXILIAR DE BODEGA', tiempo_trabajado: '6 MESES', motivo_retiro: 'TERMINACION DE CONTRATO' },
  ];
  const vacios = ['Referenciación Empresa Experiencia Laboral 1', 'Referenciación Empresa Experiencia Laboral 2'];
  const textos = (persona?: Parameters<typeof conDatosDeReferencias>[1]) => Object.fromEntries(
    sugerenciasReferencias(vacios, conDatosDeReferencias((p) => ficha[p] ?? '', persona), '7').map((s) => [s.expr, s.texto]));

  it('arma "{cargo}, trabajó {tiempo}, motivo de retiro: {motivo}", sin la empresa ni cualidades', () => {
    const r = textos({ experiencias });
    // Lo que muestra la ficha (cargo, motivo) manda sobre ms-hr; el tiempo sale de ms-hr.
    expect(r['Referenciación Empresa Experiencia Laboral 1'])
      .toBe('OPERARIO DE CULTIVO, TRABAJÓ 2 AÑOS, MOTIVO DE RETIRO: RENUNCIA VOLUNTARIA');
    expect(r['Referenciación Empresa Experiencia Laboral 2'])
      .toBe('AUXILIAR DE BODEGA, TRABAJÓ 6 MESES, MOTIVO DE RETIRO: TERMINACION DE CONTRATO');
    expect(Object.values(r).join(' ')).not.toMatch(/FLORES|ROSAL|PERSONA/);
  });

  it('sin datos de la persona omite lo que falta', () => {
    const r = textos();
    expect(r['Referenciación Empresa Experiencia Laboral 1']).toBe('OPERARIO DE CULTIVO, MOTIVO DE RETIRO: RENUNCIA VOLUNTARIA');
    // Sin cargo, tiempo ni motivo el comentario igual se pide (es obligatorio).
    expect(r['Referenciación Empresa Experiencia Laboral 2']).toBe('CONFIRMA LA VINCULACIÓN LABORAL');
  });
});

describe('concordarParentesco', () => {
  it('resuelve las variantes del Excel viejo', () => {
    expect(concordarParentesco('HERMAN@', 'F')).toBe('HERMANA');
    expect(concordarParentesco('PRIM@', 'M')).toBe('PRIMO');
    expect(concordarParentesco('ABUELO/ABUEL@', 'F')).toBe('ABUELA');
    expect(concordarParentesco('HERMANO@', 'F')).toBe('HERMANA');
    expect(concordarParentesco('CUN?AD@', 'M')).toBe('CUÑADO');
    expect(concordarParentesco('MADR@', 'M')).toBe('PADRE');
    expect(concordarParentesco('MADRE', 'M')).toBe('MADRE');
    expect(concordarParentesco('PADRE BIOLO?GICO', 'M')).toBe('PADRE BIOLOGICO');
  });

  it('respaldo por terminación', () => {
    expect(generoPorTerminacion('LINA MARCELA')).toBe('F');
    expect(generoPorTerminacion('MAIKOL VERGARA')).toBe('M');
    expect(generoPorTerminacion('LUZ MARINA')).toBe('F');
    expect(generoPorTerminacion('JOSE MARIA')).toBe('M');
  });
});

describe('correccionesParentesco', () => {
  it('corrige solo los parentescos con @, en la ficha y en la Referenciación', () => {
    const f: Record<string, string> = {
      'Nombre Referencia Familiar 1': 'LINA MARCELA BERMUDEZ',
      'Parentesco Referencia Familiar 1': 'HERMAN@',
      'REFERENCIACION.Familiar 1 Vinculo o Parentesco': 'HERMAN@',
      'Nombre Referencia Familiar 2': 'JUAN BERMUDEZ',
      'Parentesco Referencia Familiar 2': 'PRIMO',
    };
    expect(correccionesParentesco((p) => f[p] ?? '')).toEqual({
      'Parentesco Referencia Familiar 1': 'HERMANA',
      'REFERENCIACION.Familiar 1 Vinculo o Parentesco': 'HERMANA',
    });
  });
});

describe('esFichaTecnica', () => {
  it('sugiere y exige comentarios en la ficha de APOYO y en la de TU ALIANZA, no en otros documentos', () => {
    expect(esFichaTecnica('ficha-tecnica-trabajador')).toBeTrue();
    expect(esFichaTecnica('ficha-tecnica-alianza')).toBeTrue();
    expect(esFichaTecnica('referenciacion-alianza')).toBeFalse();
    expect(esFichaTecnica('contrato-alianza')).toBeFalse();
    expect(esFichaTecnica(null)).toBeFalse();
  });
});
