import { PDFArray, PDFDocument, PDFPage, PDFRawStream, decodePDFRawStream } from 'pdf-lib';

import { copiarEnUnaHoja, vaEnUnaHoja } from '../../shared/pdf-una-hoja.util';

/**
 * PDF único SEVENET del paquete del cierre (pedido 2026-11-24): todos los documentos de «Documentos
 * para la finca» de la persona pegados en UN solo PDF, en el mismo orden de los archivos sueltos.
 * Mismas reglas que la Organización de empalme (empalme-documentos.component.ts, duplicadas a
 * propósito para no tocar ese componente): sin la hoja de constancia de firma electrónica, Policivos y
 * SISBÉN en una sola hoja, imágenes como una página cada una, formularios aplanados.
 */

export interface ParteSevenet {
  /** Nombre del documento (para decir cuál no se pudo unir). */
  nombre: string;
  typeId: number | null;
  blob: Blob;
  /** Nombre del archivo original (para deducir si es imagen cuando el blob no trae tipo). */
  archivo: string;
}

export interface ResultadoSevenet {
  /** null = ningún archivo se pudo unir. */
  bytes: Uint8Array | null;
  /** Documentos que no entraron al PDF (Word, Excel, PDF dañado…); sí van sueltos en el ZIP. */
  noUnidos: string[];
}

const MARCAS_CONSTANCIA = ['434F4E5354414E434941204445204649524D4120454C454354', 'CONSTANCIA DE FIRMA ELECTR'];

function esConstanciaFirma(page: PDFPage): boolean {
  try {
    const ctx = page.doc.context;
    const contenido = page.node.Contents();
    const partes = contenido instanceof PDFArray ? contenido.asArray().map((r) => ctx.lookup(r)) : [contenido];
    for (const p of partes) {
      if (!(p instanceof PDFRawStream)) continue;
      const texto = new TextDecoder('latin1').decode(decodePDFRawStream(p).decode()).toUpperCase();
      if (MARCAS_CONSTANCIA.some((m) => texto.includes(m))) return true;
    }
  } catch {
    // Un contenido que no se sabe leer no es la constancia.
  }
  return false;
}

/** «PDF», «imagen» o null (no se puede unir: Word, Excel…). */
export function claseDeArchivo(mime: string, archivo: string): 'pdf' | 'png' | 'jpg' | null {
  const t = String(mime ?? '').toLowerCase();
  const n = String(archivo ?? '').toLowerCase();
  if (t.includes('pdf') || /\.pdf$/.test(n)) return 'pdf';
  if (t.includes('png') || /\.png$/.test(n)) return 'png';
  if (t.includes('jpeg') || t.includes('jpg') || /\.jpe?g$/.test(n)) return 'jpg';
  return null;
}

export async function unirSevenet(partes: readonly ParteSevenet[], titulo: string): Promise<ResultadoSevenet> {
  const final = await PDFDocument.create();
  final.setTitle(titulo);
  final.setCreator('TesoroApp');
  const noUnidos: string[] = [];
  let anexados = 0;
  for (const p of partes) {
    const clase = claseDeArchivo(p.blob.type, p.archivo);
    if (!clase) {
      noUnidos.push(p.nombre);
      continue;
    }
    try {
      const buffer = await p.blob.arrayBuffer();
      if (clase === 'png' || clase === 'jpg') {
        const img = clase === 'png' ? await final.embedPng(buffer) : await final.embedJpg(buffer);
        const page = final.addPage([img.width, img.height]);
        page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
      } else {
        const origen = await PDFDocument.load(buffer, { ignoreEncryption: true });
        try {
          origen.getForm().flatten();
        } catch {
          // Sin formulario, o con campos que pdf-lib no sabe aplanar: se copia igual.
        }
        const indices = origen.getPages().map((pg, k) => (esConstanciaFirma(pg) ? -1 : k)).filter((k) => k >= 0);
        if (vaEnUnaHoja(p.typeId)) {
          await copiarEnUnaHoja(final, origen, indices);
        } else {
          const paginas = await final.copyPages(origen, indices);
          for (const pg of paginas) final.addPage(pg);
        }
      }
      anexados++;
    } catch {
      noUnidos.push(p.nombre);
    }
  }
  return { bytes: anexados ? await final.save() : null, noUnidos };
}
