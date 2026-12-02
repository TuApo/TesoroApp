import { controlarHuella, estimarMinucias, porcentajeColor } from './calidad-huella';

/** Imagen RGBA desde una función de gris. */
const imagen = (w: number, h: number, f: (x: number, y: number) => number | [number, number, number]) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = f(x, y);
      const [r, g, b] = Array.isArray(v) ? v : [v, v, v];
      d.set([r, g, b, 255], (y * w + x) * 4);
    }
  }
  return d;
};

/** Crestas onduladas cortadas por vórtices: produce terminaciones y bifurcaciones como una huella. */
function crestas(x: number, y: number): number {
  const fase = (x + 12 * Math.sin(y / 17) + 9 * Math.cos(x / 23)) / 3.2;
  const rota = Math.sin(x / 19) * Math.cos(y / 13) > 0.72 ? Math.PI : 0;
  return Math.sin(fase + rota) > 0 ? 40 : 215;
}

describe('calidad local de huella', () => {
  const W = 200, H = 240;

  it('rechaza blanco y negro: 0 minucias, igual que el servidor', () => {
    for (const v of [255, 0]) {
      const r = controlarHuella(imagen(W, H, () => v), W, H);
      expect(r.minuciasEstimadas).toBe(0);
      expect(r.aceptable).toBeFalse();
      expect(r.motivo).toBe('sin-crestas');
    }
  });

  it('rayas limpias no pasan: tienen crestas pero no minucias', () => {
    expect(estimarMinucias(imagen(W, H, (x) => (x % 8 < 4 ? 30 : 220)), W, H)).toBeLessThan(10);
  });

  it('una imagen en color se rechaza por color, con el umbral del servidor', () => {
    const d = imagen(W, H, () => [200, 40, 40]);
    expect(porcentajeColor(d, W, H)).toBeGreaterThan(5);
    expect(controlarHuella(d, W, H).motivo).toBe('color');
  });

  it('crestas con cortes pasan', () => {
    const r = controlarHuella(imagen(W, H, crestas), W, H);
    expect(r.minuciasEstimadas).toBeGreaterThanOrEqual(10);
    expect(r.aceptable).toBeTrue();
  });
});
