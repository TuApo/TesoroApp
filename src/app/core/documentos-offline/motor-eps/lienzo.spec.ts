import oro from './oro-eps.json';
import { ajustarLetra, medidasImagen, partirLineas, pintar, planificar, proporcionMayuscula, resolverMetricas } from './lienzo';
import { CampoRender, PaginaEps } from './modelo';
import { PDFDocument } from 'pdf-lib';

/**
 * Referencia producida por el `PdfCanvasService` real (scripts/oro-eps/comparar.mjs --actualizar),
 * con plantilla sintética. Aquí se reproducen los casos sin fuentes personalizadas ni imágenes,
 * que necesitan el arnés completo en Node.
 */
const c = (o: Record<string, unknown>): CampoRender => ({
  texto: o['texto'] as string,
  campo: { placeholder: String(o['placeholder']), fuente: 'LITERAL', posX: 10, posY: 20, ancho: 80, alto: 6, fontSize: 10, textAlign: 'LEFT', pagina: 1, tipoRender: 'TEXTO', ...o },
});

describe('motor-eps: lienzo', () => {
  const helv = resolverMetricas(null);

  it('usa las métricas de OpenPDF por familia', () => {
    expect(proporcionMayuscula(helv)).toBeCloseTo(0.718, 3);
    expect(proporcionMayuscula(resolverMetricas('Times New Roman'))).toBeCloseTo(0.662, 3);
    expect(proporcionMayuscula(resolverMetricas('Courier'))).toBeCloseTo(0.562, 3);
    expect(resolverMetricas('custom:99').clave).toBe(helv.clave);
  });

  it('ajustarLetra reduce a lo ancho, a lo alto y topa en 4 pt', () => {
    expect(ajustarLetra(helv, 10, 2, 1000, 1000)).toBe(10);
    expect(ajustarLetra(helv, 10, 20, 100, 1000)).toBe(5);
    expect(ajustarLetra(helv, 10, 1, 1000, 8)).toBeCloseTo((8 * 0.72) / 0.718, 5);
    expect(ajustarLetra(helv, 10, 100, 1, 1)).toBe(4);
  });

  it('el espacio final no empuja la última palabra a la línea siguiente', () => {
    const t = 'Texto centrado con negrilla simulada, que también parte en varias líneas dentro de su caja.';
    expect(partirLineas(t, helv, 10, 224.5)).toEqual([
      'Texto centrado con negrilla simulada, que también', 'parte en varias líneas dentro de su caja.',
    ]);
  });

  it('coincide con el servidor en texto corrido, alineación, casillas y estilo', () => {
    const pagina1 = (oro as any[])[0].textos as { s: string; x: number; y: number; fs: number }[];
    const buscar = (s: string) => pagina1.find((t) => t.s === s)!;
    const pag: PaginaEps[] = [{ numero: 1, tamano: 'A4' }];

    const casos: [Record<string, unknown>, string][] = [
      [{ placeholder: 'izq', texto: 'GARCÍA LÓPEZ ÑÚÑEZ', posY: 12 }, 'GARCÍA LÓPEZ ÑÚÑEZ'],
      [{ placeholder: 'centro', texto: 'Nueva EPS', textAlign: 'CENTER', posY: 21 }, 'Nueva EPS'],
      [{ placeholder: 'der', texto: 'Cra 10 # 20-30', textAlign: 'RIGHT', posY: 30 }, 'Cra 10 # 20-30'],
    ];
    for (const [campo, s] of casos) {
      const [op] = planificar(pag, [c(campo)])[0].ops as any[];
      const r = buscar(s);
      expect(op.x).withContext(s).toBeCloseTo(r.x, 1);
      expect(op.y).withContext(s).toBeCloseTo(r.y, 1);
      expect(op.fs).withContext(s).toBeCloseTo(r.fs, 1);
    }
  });

  it('párrafos: interlineado fijo de 16 pt y las líneas que no caben se pierden', () => {
    const [l] = planificar([{ numero: 1, tamano: 'OFICIO' }], [c({
      placeholder: 'p', posY: 140, alto: 10, fontSize: 4, ancho: 30,
      texto: 'Texto que no cabe completo: las líneas que se salen por abajo de la caja se pierden igual',
    })]);
    expect(l.ops.length).toBe(1);
    const referencia = (oro as any[])[1].textos.find((t: any) => t.fs === 4);
    expect((l.ops[0] as any).y).toBeCloseTo(referencia.y, 1);
    expect((l.ops[0] as any).texto).toBe(referencia.s);
  });

  it('casillas: un carácter por cuadro', () => {
    const { ops } = planificar([{ numero: 1, tamano: 'A4' }], [c({ placeholder: 'd', texto: '123', pasoCasilla: 5 })])[0];
    expect(ops.map((o: any) => o.texto)).toEqual(['1', '2', '3']);
    const paso = 5 * 72 / 25.4;
    expect((ops[1] as any).x - (ops[0] as any).x).toBeCloseTo(paso, 5);
  });

  it('descarta lo que WinAnsi no puede escribir, sin lanzar', async () => {
    const lam = planificar([{ numero: 1 }], [c({ placeholder: 'x', texto: 'Ana €uro — 日本 ok' })]);
    expect((lam[0].ops[0] as any).texto).toBe('Ana €uro —  ok');
    expect((await pintar(lam)).length).toBeGreaterThan(100);
  });

  it('no emite hojas vacías y conserva el tamaño de cada una', async () => {
    const lam = planificar(
      [{ numero: 1, tamano: 'A4' }, { numero: 2, tamano: 'CARTA' }],
      [c({ placeholder: 'x', texto: 'hola' }), c({ placeholder: 'y', texto: 'hoja', pagina: 3 })],
    );
    const doc = await PDFDocument.load(await pintar(lam, { palabrasClave: ['tuapo-offline'] }), { updateMetadata: false });
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getPage(0).getWidth()).toBeCloseTo(595.28, 2);
    expect(doc.getPage(1).getHeight()).toBe(792);
    expect(doc.getKeywords()).toContain('tuapo-offline');
  });

  it('firma: se apoya en la línea y crece hasta 12 mm conservando proporción', () => {
    const png = new Uint8Array(32);
    png.set([0x89, 0x50, 0x4e, 0x47]);
    new DataView(png.buffer).setUint32(16, 200);
    new DataView(png.buffer).setUint32(20, 100);
    expect(medidasImagen(png)).toEqual({ w: 200, h: 100, tipo: 'png' });
    const campo = { placeholder: 'f', fuente: 'BIOMETRIA', tipoRender: 'FIRMA', posX: 0, posY: 100, ancho: 100, alto: 5, pagina: 1 };
    const [op] = planificar([{ numero: 1, tamano: 'CARTA' }], [{ campo, imagen: png }])[0].ops as any[];
    const mm = 72 / 25.4;
    expect(op.h).toBeCloseTo(12 * mm, 5);
    expect(op.w).toBeCloseTo(24 * mm, 5);
    expect(op.y).toBeCloseTo(792 - 105 * mm, 5);
  });
});
