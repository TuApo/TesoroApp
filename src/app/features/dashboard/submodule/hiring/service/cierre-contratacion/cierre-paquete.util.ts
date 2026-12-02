import type { DocumentosResueltos } from '../documentos-parametrizados/documentos-parametrizados.service';

/**
 * Reglas puras del paquete del cierre de contratación (pedido 2026-11-23): el ZIP del día con el
 * reporte de contratación y, por persona, un ZIP «CC1234567.zip» con sus documentos de «Documentos
 * para la finca» en el orden del parametrizador, sueltos y además unidos en «CC1234567SEVENET.pdf». Aparte del servicio para poder probarse sin red.
 */

/**
 * Destino de la matriz documental que la Organización de empalme titula «Documentos para la
 * finca» (empalme-documentos.component.ts): lo que se le manda escaneado a la finca.
 */
export const DESTINO_FINCA = 'ESCANER_USUARIA';

/** Tipos documentales de los que entran TODOS los archivos del contrato (exámenes), como el empalme. */
export const TIPOS_TODOS_LOS_ARCHIVOS: ReadonlySet<number> = new Set([32]);

export interface ItemFinca {
  codigo: string;
  nombre: string;
  /** Tipo de gestión documental (tipo_documento_ref); null = el documento no está enlazado. */
  typeId: number | null;
}

/**
 * Documentos del destino «finca» en el orden del parametrizador: el orden del destino; si no tiene,
 * el General (orden de archivo); por último el código. El MISMO criterio que la Organización de
 * empalme y que Parametrización de vacantes (`compararFilasDestino`, `DocumentosMapper.paquetes`).
 *
 * @param seccion tipos que la requisición deja ver a esta persona (ms-templates `permitidos`);
 *                null = sin regla, no se recorta.
 */
export function itemsParaFinca(datos: DocumentosResueltos, seccion: ReadonlySet<number> | null): ItemFinca[] {
  const tipoPorCodigo = new Map<string, number | null>(
    datos.documentos.map((d) => [d.tipo.codigo, d.tipo.tipo_documento_ref ?? null]));
  const ordenGeneral = new Map<string, number | null>(
    datos.documentos.map((d) => [d.tipo.codigo, d.orden_archivo ?? null]));
  const resuelto = datos.paquetes.find((p) => p.destino === DESTINO_FINCA);
  const ordenDestino = new Map<string, number | null>();
  for (const it of resuelto?.items ?? []) ordenDestino.set(it.codigo, it.orden ?? null);
  const items: ItemFinca[] = [];
  for (const it of resuelto?.items ?? []) {
    const typeId = tipoPorCodigo.get(it.codigo) ?? null;
    if (seccion && (typeId == null || !seccion.has(typeId))) continue;
    items.push({ codigo: it.codigo, nombre: it.nombre, typeId });
  }
  const pos = (c: string) => ordenDestino.get(c) ?? ordenGeneral.get(c) ?? Number.MAX_SAFE_INTEGER;
  return items.sort((a, b) => {
    const d = pos(a.codigo) - pos(b.codigo);
    if (d !== 0) return d;
    return a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0;
  });
}

/** Sin tildes ni ñ: el explorador de Windows no siempre lee nombres UTF-8 dentro de un ZIP. */
export function sinTildes(s: string): string {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ñ/g, 'n').replace(/Ñ/g, 'N');
}

/** Tipo de documento abreviado como lo escribe la operación: «C.C» → CC, «P.P.T» → PPT; sin tipo, CC. */
export function tipoDocCorto(tipoDoc: string | null | undefined): string {
  const t = sinTildes(String(tipoDoc ?? '')).toUpperCase().replace(/[^A-Z]/g, '');
  return t || 'CC';
}

/** «CC1073788848.zip»: tipo de documento + número, sin separadores. */
export function nombreZipPersona(tipoDoc: string | null | undefined, cedula: string): string {
  const num = sinTildes(String(cedula ?? '')).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return `${tipoDocCorto(tipoDoc)}${num}.zip`;
}

/**
 * «CC1073788848SEVENET.pdf» (pedido 2026-11-24): tipo de documento + número + SEVENET, el PDF único
 * con todos los documentos de la persona pegados en orden.
 */
export function nombrePdfSevenet(tipoDoc: string | null | undefined, cedula: string): string {
  return nombreZipPersona(tipoDoc, cedula).replace(/\.zip$/, 'SEVENET.pdf');
}

/** Texto apto para nombre de archivo: sin tildes, sin / \ : * ? " < > |, máximo 80 caracteres. */
export function limpiarNombre(s: string): string {
  const t = sinTildes(String(s ?? '')).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (t || 'Documento').slice(0, 80).trim();
}

/**
 * «01_Contrato de obra o labor.pdf». La posición va con ceros para que el explorador los liste en
 * orden; un tipo con varios archivos (exámenes) lleva «_1», «_2»…
 */
export function nombreArchivo(posicion: number, total: number, nombre: string, ext: string, parte?: number): string {
  const ancho = Math.max(2, String(total).length);
  const n = String(posicion).padStart(ancho, '0');
  const sufijo = parte != null ? `_${parte}` : '';
  const e = (ext || 'pdf').replace(/^\./, '').toLowerCase();
  return `${n}_${limpiarNombre(nombre)}${sufijo}.${e}`;
}

const EXT_POR_MIME: Readonly<Record<string, string>> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};

/** Extensión del archivo: la del nombre original y, si no tiene, la del tipo MIME; por defecto pdf. */
export function extension(nombreOriginal: string | null | undefined, mime: string | null | undefined): string {
  const m = /\.([A-Za-z0-9]{2,5})$/.exec(String(nombreOriginal ?? '').trim());
  if (m) return m[1].toLowerCase();
  const tipo = String(mime ?? '').split(';')[0].trim().toLowerCase();
  return EXT_POR_MIME[tipo] ?? 'pdf';
}

export interface FilaResumen {
  zip: string;
  cedula: string;
  nombre: string;
  codigo: string;
  incluidos: number;
  faltan: string[];
  /** Documentos que no entraron al PDF SEVENET (Word, Excel, dañados); sí van sueltos. */
  noUnidos?: string[];
  error: string | null;
}

/** RESUMEN.csv del paquete: «;» y BOM para que Excel en español lo abra con tildes y en columnas. */
export function csvResumen(filas: readonly FilaResumen[]): string {
  const celda = (v: unknown) => {
    const s = String(v ?? '');
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const cab = ['ZIP', 'Documento', 'Nombre', 'Código de contrato', 'Documentos incluidos', 'No están en el expediente',
    'No entraron al PDF SEVENET', 'Error'];
  const lineas = [cab.join(';')];
  for (const f of filas) {
    lineas.push([f.zip, f.cedula, f.nombre, f.codigo, f.incluidos, f.faltan.join(', '), (f.noUnidos ?? []).join(', '),
      f.error ?? ''].map(celda).join(';'));
  }
  return '﻿' + lineas.join('\r\n') + '\r\n';
}

/** «Cierre_SUBA_2026-11-23.zip». */
export function nombrePaquete(oficina: string, fecha: string): string {
  const o = sinTildes(String(oficina ?? '')).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'OFICINA';
  return `Cierre_${o}_${fecha}.zip`;
}
