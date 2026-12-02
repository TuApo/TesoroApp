import { resolverAreasExperiencia, resolverTipoFlores, TIPOS_FLORES } from './experiencia-legado.util';

const MANT = 'SECTOR FLORICULTOR (ÁREA DE MANTENIMIENTO- ORNATOS, TRABAJO EN ALTURAS, MECÁNICOS, ELECTRICISTAS)';
const POS = 'SECTOR FLORICULTOR (POSCOSECHA- CLASIFICACIÓN, BONCHEO, EMPAQUE, CUARTO FRÍO)';
const MIPE = 'SECTOR FLORICULTOR (CALIDAD- MIPE)';
const CATALOGO = [MANT, POS, MIPE, 'SECTOR FINANCIERO', 'SIN EXPERIENCIA', 'JEFATURAS Y SUPERVISIÓN'];

describe('experiencia-legado.util · áreas', () => {
  it('no parte un código que trae comas dentro (caso 1004279922)', () => {
    expect(resolverAreasExperiencia(MANT, CATALOGO)).toEqual({ codigos: [MANT], sinEquivalente: [] });
  });

  it('lee varias áreas unidas con ", " en su orden', () => {
    expect(resolverAreasExperiencia(`${POS}, ${MIPE}, SECTOR FINANCIERO`, CATALOGO).codigos)
      .toEqual([POS, MIPE, 'SECTOR FINANCIERO']);
  });

  it('casa sin tildes ni signos, descarta tipos de flores y devuelve lo desconocido aparte', () => {
    expect(resolverAreasExperiencia('jefaturas y supervision, CULTIVO, FUMIGACION', CATALOGO, [...TIPOS_FLORES]))
      .toEqual({ codigos: ['JEFATURAS Y SUPERVISIÓN'], sinEquivalente: ['FUMIGACION'] });
  });
});

describe('experiencia-legado.util · tipo de experiencia en flores', () => {
  it('respeta los cuatro valores del select', () => {
    for (const t of TIPOS_FLORES) expect(resolverTipoFlores(t, null)).toEqual({ tipo: t, cual: '' });
  });

  it('un área de poscosecha o cultivo es ese tipo; las dos, AMBAS', () => {
    expect(resolverTipoFlores(POS, null).tipo).toEqual('POSCOSECHA');
    expect(resolverTipoFlores('CULTIVO Y POSCOSECHA', null).tipo).toEqual('AMBAS');
  });

  it('otro texto es OTROS con el texto en «¿Cuál?» (caso 1004279922)', () => {
    expect(resolverTipoFlores(MANT, null)).toEqual({ tipo: 'OTROS', cual: MANT });
    expect(resolverTipoFlores(`${MIPE}, SIN EXPERIENCIA`, null)).toEqual({ tipo: 'OTROS', cual: MIPE });
  });

  it('vacío o basura: usa el área solo si dice cultivo/poscosecha', () => {
    expect(resolverTipoFlores('', POS).tipo).toEqual('POSCOSECHA');
    expect(resolverTipoFlores('-', MANT)).toEqual({ tipo: '', cual: '' });
    expect(resolverTipoFlores('SIN EXPERIENCIA', null)).toEqual({ tipo: '', cual: '' });
  });
});
