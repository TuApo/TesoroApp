import jsPDF from 'jspdf';

import { codigoEjecucion, codigoEjecucionDe } from '../utiles/codigos';
import { conMiles } from '../utiles/formato';

/**
 * Carta de autorización a un tercero (R4-T8, reunión del 27-nov, MODO PRUEBA).
 *
 * Por qué: en la auditoría de la fiduciaria un bono a nombre de la trabajadora apareció firmado en la planilla de entrega
 * por el esposo. Cuando otra persona reclama el bono, queda la carta del trabajador que la autoriza, con los datos de los
 * dos y el código único del bono (autorización y su ejecución canónica, autorización + «-EJ»).
 *
 * Sirve de dos formas:
 *   - llenada en pantalla: con el nombre y la cédula del tercero y la firma del trabajador hecha en el recuadro; el PDF
 *     se guarda con la entrega (`carta_clase = PANTALLA`);
 *   - en blanco para imprimir: sin tercero ni firma, para que el trabajador la llene y la firme en papel; luego se carga
 *     el escaneo al entregar (`ESCANEO`).
 */
export interface DatosCartaAutorizacion {
  trabajador: { nombre: string | null; numero_documento: string | null };
  tercero?: { nombre: string | null; numero_documento: string | null } | null;
  bono: {
    /** «Bono de mercado», «Bono de feria»… */
    tipo?: string | null;
    codigo_autorizacion: string | null;
    /** Si no viene, se calcula la canónica: autorización + «-EJ». */
    codigo_ejecucion?: string | null;
    valor?: number | null;
    cuotas?: number | null;
  };
  /** PNG `data:` de la firma del trabajador (recuadro de la pantalla); sin ella queda la línea para firmar a mano. */
  firmaTrabajador?: { imagen: string; ancho: number; alto: number } | null;
  /** Cuándo se firma (por defecto, ahora). */
  fecha?: Date;
  /** Quién la generó en el sistema (pie de página). */
  generadaPor?: string | null;
}

/**
 * El código de ejecución de la misma línea (regla única R4-T6, `utiles/codigos`): el guardado pasado por
 * `codigoEjecucion`, o la autorización + «-EJ» si todavía no hay ejecución guardada.
 */
export function ejecucionCanonica(autorizacion: string | null | undefined, ejecucion?: string | null): string {
  return codigoEjecucion(autorizacion, ejecucion) ?? codigoEjecucionDe(autorizacion) ?? '';
}

/** Texto de la carta (también lo usan las pruebas para comprobar que lleva todo). */
export function textoCarta(d: DatosCartaAutorizacion): string {
  const t = d.trabajador;
  const x = d.tercero;
  const nombreTercero = String(x?.nombre ?? '').trim() || '______________________________________';
  const cedulaTercero = String(x?.numero_documento ?? '').trim() || '__________________';
  const tipo = String(d.bono.tipo ?? '').trim() || 'bono';
  const aut = String(d.bono.codigo_autorizacion ?? '').trim();
  const eje = ejecucionCanonica(aut, d.bono.codigo_ejecucion);
  const valor = Number(d.bono.valor);
  const cuotas = Math.floor(Number(d.bono.cuotas) || 0);
  return `Yo, ${String(t.nombre ?? '').trim() || '______________________________'}, identificado(a) con cédula de ciudadanía `
    + `${String(t.numero_documento ?? '').trim() || '______________'}, autorizo a ${nombreTercero}, identificado(a) con cédula `
    + `de ciudadanía ${cedulaTercero}, para que reclame en mi nombre el ${tipo.toLowerCase()} con código de autorización `
    + `${aut || '______________'}${eje ? ` (código de ejecución ${eje})` : ''}`
    + (Number.isFinite(valor) && valor > 0 ? ` por valor de $${conMiles(valor)}` : '')
    + (cuotas > 0 ? `, que se me descontará por nómina en ${cuotas} ${cuotas === 1 ? 'cuota' : 'cuotas'}` : '')
    + '. Declaro que conozco y acepto este descuento como si lo hubiera recibido personalmente.';
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function fechaLarga(f: Date): string {
  const partes = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'numeric', year: 'numeric' })
    .formatToParts(f);
  const parte = (t: string) => Number(partes.find(p => p.type === t)?.value ?? 0);
  return `${parte('day')} de ${MESES[(parte('month') || 1) - 1]} de ${parte('year')}`;
}

function horaBogota(f: Date): string {
  return new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false }).format(f);
}

/** Genera la carta en una hoja carta. Devuelve el PDF como Blob (no lo descarga). */
export function generarCartaAutorizacion(d: DatosCartaAutorizacion, opciones: { comprimir?: boolean } = {}): Blob {
  const doc = new jsPDF({ format: 'letter', unit: 'mm', orientation: 'portrait', compress: opciones.comprimir ?? true });
  const M = 22;
  const ancho = 215.9 - 2 * M;
  const fecha = d.fecha ?? new Date();
  doc.setTextColor(33, 38, 60);

  doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5);
  doc.text(`Fecha: ${fechaLarga(fecha)}`, M, 30);

  doc.setFont('helvetica', 'bold'); doc.setFontSize(15);
  doc.text('CARTA DE AUTORIZACIÓN', 215.9 / 2, 46, { align: 'center' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  doc.text('para reclamar un bono a nombre del trabajador', 215.9 / 2, 52, { align: 'center' });

  doc.setFontSize(11.5);
  doc.setLineHeightFactor(1.6);
  const cuerpo = textoCarta(d);
  doc.text(cuerpo, M, 68, { maxWidth: ancho, align: 'justify' });
  const lineas = doc.splitTextToSize(cuerpo, ancho) as string[];
  let y = 68 + lineas.length * 11.5 * 1.6 * 0.352778 + 10;
  doc.setLineHeightFactor(1.15);

  // Datos del bono en recuadro, para leerlos de un vistazo en la auditoría.
  const aut = String(d.bono.codigo_autorizacion ?? '').trim();
  const filas: [string, string][] = [
    ['Código de autorización', aut || '—'],
    ['Código de ejecución', ejecucionCanonica(aut, d.bono.codigo_ejecucion) || '—'],
  ];
  const valor = Number(d.bono.valor);
  if (Number.isFinite(valor) && valor > 0) filas.push(['Valor', `$${conMiles(valor)}`]);
  doc.setDrawColor(207, 215, 227); doc.setLineWidth(0.3);
  doc.roundedRect(M, y - 5, ancho, filas.length * 7 + 4, 2, 2, 'S');
  filas.forEach(([k, v], i) => {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(90, 98, 120);
    doc.text(k, M + 4, y + i * 7);
    doc.setFont('helvetica', 'bold'); doc.setTextColor(33, 38, 60);
    doc.text(v, M + 58, y + i * 7);
  });
  y += filas.length * 7 + 22;

  // Firmas: trabajador (con la del recuadro si la hay) y tercero.
  const col = ancho / 2 - 6;
  const firma = d.firmaTrabajador;
  if (firma?.imagen?.startsWith('data:image/png')) {
    const alto = Math.min(18, (col - 4) * firma.alto / Math.max(1, firma.ancho));
    const anchoF = alto * firma.ancho / Math.max(1, firma.alto);
    try {
      doc.addImage(firma.imagen, 'PNG', M + 2, y - alto - 1, anchoF, alto);
    } catch {
      // Una imagen dañada no frena la carta: queda la línea para firmar a mano.
    }
  }
  doc.setDrawColor(33, 38, 60); doc.setLineWidth(0.4);
  doc.line(M, y, M + col, y);
  doc.line(M + col + 12, y, M + ancho, y);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(33, 38, 60);
  doc.text('Firma del trabajador (autoriza)', M, y + 5);
  doc.text('Firma de quien recibe', M + col + 12, y + 5);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
  doc.text(String(d.trabajador.nombre ?? '').trim() || 'Nombre: ______________________', M, y + 10, { maxWidth: col });
  doc.text(`C.C. ${String(d.trabajador.numero_documento ?? '').trim() || '______________'}`, M, y + 15);
  doc.text(String(d.tercero?.nombre ?? '').trim() || 'Nombre: ______________________', M + col + 12, y + 10, { maxWidth: col });
  doc.text(`C.C. ${String(d.tercero?.numero_documento ?? '').trim() || '______________'}`, M + col + 12, y + 15);

  // Pie: de dónde salió el papel.
  doc.setFontSize(7.5); doc.setTextColor(110, 116, 128);
  const pie = firma
    ? `Carta llenada y firmada en pantalla en Tesorería el ${fechaLarga(fecha)} a las ${horaBogota(fecha)}`
      + (d.generadaPor ? ` · registró ${d.generadaPor}` : '') + ' · modo prueba'
    : 'Carta para imprimir, llenar y firmar en papel. Al entregar el bono se carga el escaneo con la entrega · modo prueba';
  doc.text(pie, M, 262, { maxWidth: ancho });
  doc.text(`Bono ${aut || ''}`, 215.9 - M, 268, { align: 'right' });

  return doc.output('blob');
}
