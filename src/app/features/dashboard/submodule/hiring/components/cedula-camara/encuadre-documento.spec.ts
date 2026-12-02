import { evaluarEncuadre, mensajeEncuadre } from './encuadre-documento';

/** Escena: mesa + tarjeta (escala, giro, corrimiento) con texto y foto, y ruido de sensor. */
function escena(W: number, H: number, guia: { x: number; y: number; w: number; h: number },
                escala: number, grados: number, dx: number, mesa: number, tarjeta: number): Float32Array {
  const img = new Float32Array(W * H);
  const cx = guia.x + guia.w / 2 + dx * guia.w, cy = guia.y + guia.h / 2;
  const cw = guia.w * escala, ch = guia.h * escala, r = grados * Math.PI / 180;
  const co = Math.cos(r), si = Math.sin(r);
  let semilla = 7;
  const azar = () => (semilla = (semilla * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x - cx) * co + (y - cy) * si, v = -(x - cx) * si + (y - cy) * co;
      let val = mesa;
      if (Math.abs(u) < cw / 2 && Math.abs(v) < ch / 2) {
        val = tarjeta;
        const fy = (v + ch / 2) / ch, fx = (u + cw / 2) / cw;
        if (fx > 0.36 && fx < 0.95 && (fy * 10) % 1 < 0.35 && Math.floor(fx * 60) % 3 !== 0) val = 50;
        if (fx > 0.04 && fx < 0.3 && fy > 0.2 && fy < 0.8) val = 110;
      }
      img[y * W + x] = val + (azar() - 0.5) * 18;
    }
  }
  return img;
}

describe('encuadre-documento', () => {
  const W = 360, H = 640, gw = 300, gh = gw / (85.6 / 54);
  const guia = { x: (W - gw) / 2, y: (H - gh) / 2, w: gw, h: gh };
  const ok = (escala: number, grados = 0, dx = 0, mesa = 40, tarjeta = 230) =>
    evaluarEncuadre(escena(W, H, guia, escala, grados, dx, mesa, tarjeta), W, H, guia).ok;

  it('acepta la cédula bien puesta, aunque no sea perfecta', () => {
    expect(ok(1)).toBeTrue();
    expect(ok(0.85)).toBeTrue();
    expect(ok(1.08)).toBeTrue();
    expect(ok(0.95, 4)).toBeTrue();
    expect(ok(0.95, 0, 0, 150, 235)).toBeTrue();
  });

  it('no deja disparar si está muy lejos, muy cerca, corrida o no hay tarjeta', () => {
    expect(ok(0.6)).toBeFalse();
    expect(ok(1.3)).toBeFalse();
    expect(ok(0.95, 0, 0.2)).toBeFalse();
    expect(ok(0)).toBeFalse();
  });

  it('el mensaje orienta a la persona', () => {
    expect(mensajeEncuadre(null, 0)).toContain('Acerque');
    expect(mensajeEncuadre({ ok: false, lados: [true, true, false, false], apoyo: [1, 1, 0, 0] }, 0)).toContain('cuatro bordes');
    expect(mensajeEncuadre(null, 9)).toContain('mesa oscura');
    expect(mensajeEncuadre({ ok: true, lados: [true, true, true, true], apoyo: [1, 1, 1, 1] }, 0)).toContain('Bien');
  });
});
