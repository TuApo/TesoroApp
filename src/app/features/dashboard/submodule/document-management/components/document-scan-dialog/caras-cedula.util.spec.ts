import { esCarasCedula, medidasAcotadas, motivoEncuadreCedula, nombreArchivoCara } from './caras-cedula.util';

describe('caras-cedula.util', () => {

  describe('medidasAcotadas', () => {
    it('no toca una imagen que ya cabe', () => {
      expect(medidasAcotadas(1200, 760, 1800)).toEqual({ ancho: 1200, alto: 760 });
    });

    it('reduce por el lado mayor sin deformar (horizontal)', () => {
      const m = medidasAcotadas(2400, 1514, 1800);
      expect(m.ancho).toBe(1800);
      expect(m.alto).toBe(Math.round(1514 * 1800 / 2400));
    });

    it('reduce por el lado mayor sin deformar (vertical)', () => {
      const m = medidasAcotadas(1080, 1920, 1800);
      expect(m.alto).toBe(1800);
      expect(m.ancho).toBe(Math.round(1080 * 1800 / 1920));
    });

    it('nunca agranda ni devuelve cero', () => {
      expect(medidasAcotadas(1, 1, 1800)).toEqual({ ancho: 1, alto: 1 });
      expect(medidasAcotadas(0, 0, 1800)).toEqual({ ancho: 1, alto: 1 });
      expect(medidasAcotadas(5000, 2, 1800)).toEqual({ ancho: 1800, alto: 1 });
    });
  });

  describe('nombreArchivoCara', () => {
    it('quita tildes y símbolos', () => {
      expect(nombreArchivoCara('Cédula de extranjería', 'frente')).toBe('cedula_de_extranjeria_frente.jpg');
    });

    it('sin nombre usa "documento"', () => {
      expect(nombreArchivoCara('', 'reverso')).toBe('documento_reverso.jpg');
      expect(nombreArchivoCara(null, 'reverso')).toBe('documento_reverso.jpg');
      expect(nombreArchivoCara('***', 'frente')).toBe('documento_frente.jpg');
    });

    it('se queda por debajo de los 100 caracteres del backend', () => {
      expect(nombreArchivoCara('x'.repeat(300), 'reverso').length).toBeLessThan(100);
    });
  });

  describe('esCarasCedula', () => {
    const jpg = () => new File([new Uint8Array([0xff, 0xd8, 0xff])], 'c.jpg', { type: 'image/jpeg' });

    it('acepta las dos caras', () => {
      expect(esCarasCedula({ frente: jpg(), reverso: jpg() })).toBeTrue();
    });

    it('rechaza lo que devuelve el modo PDF, el cierre sin nada y caras vacías', () => {
      expect(esCarasCedula([jpg()])).toBeFalse();
      expect(esCarasCedula(undefined)).toBeFalse();
      expect(esCarasCedula({ frente: jpg() })).toBeFalse();
      expect(esCarasCedula({ frente: jpg(), reverso: new File([], 'v.jpg') })).toBeFalse();
    });
  });

  describe('motivoEncuadreCedula', () => {
    const tarjeta = (cx: number, cy: number, largo: number, prop = 85.6 / 54) => {
      const w = largo / 2, h = largo / prop / 2;
      return [{ x: cx - w, y: cy - h }, { x: cx + w, y: cy - h }, { x: cx + w, y: cy + h }, { x: cx - w, y: cy + h }];
    };
    it('acepta una cédula de buen tamaño, entera y con su forma', () => {
      expect(motivoEncuadreCedula(tarjeta(540, 960, 900), 1080, 1920)).toBe('');      // celular vertical
      expect(motivoEncuadreCedula(tarjeta(960, 540, 1000), 1920, 1080)).toBe('');     // PC
    });
    it('muy lejos, cortada por el borde o sin forma de cédula: no deja disparar', () => {
      expect(motivoEncuadreCedula(tarjeta(540, 960, 500), 1080, 1920)).toContain('lejos');
      expect(motivoEncuadreCedula(tarjeta(540, 960, 1080), 1080, 1920)).toContain('Se sale');
      expect(motivoEncuadreCedula(tarjeta(960, 540, 900, 1.0), 1920, 1080)).toContain('forma');
      expect(motivoEncuadreCedula([], 1920, 1080)).not.toBe('');
    });
  });
});
