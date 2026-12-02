// Plantilla sintética que recorre cada rama de PdfCanvasService. Sin datos de personas.
import { readFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';

function png(w, h, rgb) {
  const chunk = (t, d) => {
    const b = Buffer.alloc(12 + d.length);
    b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + d.length)), 8 + d.length);
    return b;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const fila = Buffer.concat([Buffer.from([0]), Buffer.concat(Array(w).fill(Buffer.from(rgb)))]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(Array(h).fill(fila)))), chunk('IEND', Buffer.alloc(0))]);
}

const fondo = (rgb) => 'data:image/png;base64,' + png(40, 50, rgb).toString('base64');
const b = (o) => ({ posX: 10, posY: 20, ancho: 80, alto: 6, fontSize: 10, textAlign: 'LEFT', pagina: 1, tipoRender: 'TEXTO', ...o });

export function fixture(raiz) {
  const roboto = readFileSync(raiz + '/public/fonts/Roboto-Regular.ttf').toString('base64');
  let i = 0;
  const y = () => 12 + 9 * i++;
  return {
    fuentes: { 7: 'data:font/ttf;base64,' + roboto },
    paginas: [
      { numero: 1, tamano: 'A4', fondo: fondo([240, 240, 230]) },
      { numero: 2, tamano: 'OFICIO', fondo: fondo([230, 240, 240]) },
      { numero: 3, tamano: 'CARTA' },
    ],
    campos: [
      b({ placeholder: 'izq', texto: 'GARCÍA LÓPEZ ÑÚÑEZ', posY: y() }),
      b({ placeholder: 'centro', texto: 'Nueva EPS', textAlign: 'CENTER', posY: y() }),
      b({ placeholder: 'der', texto: 'Cra 10 # 20-30', textAlign: 'RIGHT', posY: y() }),
      b({ placeholder: 'reduce-ancho', texto: 'UN NOMBRE MUY LARGO QUE OBLIGA A BAJAR LA LETRA PARA CABER EN LA CASILLA', ancho: 40, posY: y() }),
      b({ placeholder: 'reduce-alto', texto: 'ALTO', fontSize: 11, alto: 2.2, posY: y() }),
      b({ placeholder: 'minimo-4pt', texto: 'TEXTO EXAGERADAMENTE LARGO PARA UNA CAJA MINUSCULA QUE TOPA CON EL MINIMO', ancho: 10, alto: 2, posY: y() }),
      b({ placeholder: 'fuera-winansi', texto: 'Ana €uro — 日本 ok', posY: y() }),
      b({ placeholder: 'times', texto: 'Times New Roman', fontFamily: 'Times New Roman', posY: y() }),
      b({ placeholder: 'courier', texto: 'Courier mono', fontFamily: 'Courier', posY: y() }),
      b({ placeholder: 'custom', texto: 'Roboto personalizada', fontFamily: 'custom:7', posY: y() }),
      b({ placeholder: 'custom-falta', texto: 'Sin archivo', fontFamily: 'custom:99', posY: y() }),
      b({ placeholder: 'color', texto: 'Azul', fontColor: '#1144AA', posY: y() }),
      b({ placeholder: 'casillas-doc', texto: '1016083370', pasoCasilla: 5, ancho: 50, posY: y() }),
      b({ placeholder: 'casillas-fecha', texto: '15061990', pasoCasilla: 4.2, alto: 4, fontFamily: 'Courier', posY: y() }),
      b({ placeholder: 'casillas-custom', texto: 'ABC', pasoCasilla: 6, fontFamily: 'custom:7', posY: y() }),
      b({ placeholder: 'marca', texto: 'X', ancho: 4, alto: 4, textAlign: 'CENTER', posY: y() }),
      b({ placeholder: 'firma', tipoRender: 'FIRMA', imagen: png(200, 60, [20, 20, 90]).toString('base64'), posY: y(), alto: 5, ancho: 50 }),
      b({ placeholder: 'huella', tipoRender: 'HUELLA', imagen: png(100, 120, [70, 70, 70]).toString('base64'), posX: 120, posY: 20, ancho: 25, alto: 30 }),
      // Página 2: párrafos (varias líneas), con estilo simulado.
      b({ pagina: 2, placeholder: 'parrafo', posY: 20, alto: 30, texto: 'Observaciones de la afiliación que ocupan varias líneas y deben partir por palabras como lo hace ColumnText sin salirse de la caja.' }),
      b({ pagina: 2, placeholder: 'parrafo-negrilla', posY: 60, alto: 30, fontBold: true, textAlign: 'CENTER', texto: 'Texto centrado con negrilla simulada, que también parte en varias líneas dentro de su caja.' }),
      b({ pagina: 2, placeholder: 'parrafo-cursiva', posY: 100, alto: 30, fontItalic: true, textAlign: 'RIGHT', texto: 'Cursiva simulada y alineada a la derecha, en varias líneas.' }),
      b({ pagina: 2, placeholder: 'parrafo-corta', posY: 140, alto: 10, fontSize: 4, ancho: 30, texto: 'Texto que no cabe completo: las líneas que se salen por abajo de la caja se pierden igual que en el servidor del motor actual, sin aviso y sin reducir letra ni nada.' }),
      b({ pagina: 2, placeholder: 'palabra-larga', posY: 170, alto: 20, ancho: 20, texto: 'Supercalifragilisticoespialidoso-con-guiones final' }),
      // Campo en una hoja sin página definida: el servidor la crea en CARTA.
      b({ pagina: 4, placeholder: 'hoja-sin-pagina', texto: 'Hoja extra', posY: 30 }),
    ],
  };
}
