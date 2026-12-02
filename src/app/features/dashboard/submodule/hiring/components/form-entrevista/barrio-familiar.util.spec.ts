import { BARRIOS_FAMILIARES, barrioFamiliarRequerido, CAMPOS_REGLA_BARRIO, viveEnPareja } from './barrio-familiar.util';

describe('barrio-familiar.util', () => {
  const regla = (barrio: string) => BARRIOS_FAMILIARES.find((b) => b.barrio === barrio)!;
  const con = (valores: Record<string, unknown>) => (c: string) => valores[c];

  it('cubre pareja, papá, mamá y contacto de emergencia', () => {
    expect(BARRIOS_FAMILIARES.map((b) => b.barrio))
      .toEqual(['barrioConyuge', 'barrioPadre', 'barrioMadre', 'barrioFamiliarEmergencia']);
    expect(CAMPOS_REGLA_BARRIO).toContain('estado_civil');
    expect(CAMPOS_REGLA_BARRIO).toContain('elPadreVive');
    expect(CAMPOS_REGLA_BARRIO).not.toContain('barrioPadre');
  });

  it('vive en pareja: casado o unión libre, código o palabra', () => {
    for (const v of ['CA', 'UL', 'casado', 'Unión libre', 'UNION_LIBRE']) expect(viveEnPareja(v)).withContext(v).toBeTrue();
    for (const v of ['SO', 'SE', 'VI', '', null]) expect(viveEnPareja(v)).withContext(String(v)).toBeFalse();
  });

  describe('pareja', () => {
    const b = regla('barrioConyuge');
    it('casado(a) o unión libre con datos de la pareja: obligatorio', () => {
      expect(barrioFamiliarRequerido(b, con({ estado_civil: 'CA', nombresConyuge: 'ANA' }))).toBeTrue();
      expect(barrioFamiliarRequerido(b, con({ estado_civil: 'UL', telefonoConyuge: '3001234567' }))).toBeTrue();
    });
    it('soltero(a) no lo pide aunque haya datos viejos de pareja', () => {
      expect(barrioFamiliarRequerido(b, con({ estado_civil: 'SO', nombresConyuge: 'ANA' }))).toBeFalse();
    });
    it('casado(a) sin NINGÚN dato de la pareja: la sección no aplica y no bloquea', () => {
      expect(barrioFamiliarRequerido(b, con({ estado_civil: 'CA' }))).toBeFalse();
      expect(barrioFamiliarRequerido(b, con({ estado_civil: 'CA', nombresConyuge: '-', telefonoConyuge: '0' }))).toBeFalse();
    });
  });

  describe('papá y mamá', () => {
    it('solo si lo conoce o vive («Sí», o VIVE como lo guarda ms-hr) y hay datos', () => {
      const p = regla('barrioPadre');
      expect(barrioFamiliarRequerido(p, con({ elPadreVive: 'SI', nombresPadre: 'LUIS' }))).toBeTrue();
      expect(barrioFamiliarRequerido(p, con({ elPadreVive: 'VIVE', telefonoPadre: '3001234567' }))).toBeTrue();
      expect(barrioFamiliarRequerido(p, con({ elPadreVive: 'NO', nombresPadre: 'LUIS' }))).toBeFalse();
      expect(barrioFamiliarRequerido(p, con({ elPadreVive: '', nombresPadre: 'LUIS' }))).toBeFalse();
      expect(barrioFamiliarRequerido(p, con({ elPadreVive: 'SI' }))).toBeFalse();
      const m = regla('barrioMadre');
      expect(barrioFamiliarRequerido(m, con({ madreVive: 'SI', apellidosMadre: 'GOMEZ' }))).toBeTrue();
      expect(barrioFamiliarRequerido(m, con({ madreVive: 'SI', nombresPadre: 'LUIS' }))).toBeFalse();
    });
  });

  describe('contacto de emergencia', () => {
    const b = regla('barrioFamiliarEmergencia');
    it('obligatorio en cuanto hay contacto; sin contacto no aplica', () => {
      expect(barrioFamiliarRequerido(b, con({ nombresFamiliarEmergencia: 'ROSA' }))).toBeTrue();
      expect(barrioFamiliarRequerido(b, con({}))).toBeFalse();
    });
  });
});
