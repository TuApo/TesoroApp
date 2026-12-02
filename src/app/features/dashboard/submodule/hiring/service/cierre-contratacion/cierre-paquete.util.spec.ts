import type { DocumentosResueltos } from '../documentos-parametrizados/documentos-parametrizados.service';
import {
  csvResumen, extension, itemsParaFinca, nombreArchivo, nombrePaquete, nombrePdfSevenet, nombreZipPersona, tipoDocCorto,
} from './cierre-paquete.util';

/** Matriz mínima: documentos con su tipo y los paquetes por destino. */
function matriz(docs: { codigo: string; tipo: number | null; general: number | null }[],
                finca: { codigo: string; orden: number | null }[]): DocumentosResueltos {
  return {
    centro_costo_id: 1, centro_canonico_id: 1, finca: 'LA PRIMAVERA', empresa_vacante_id: 47,
    temporal_config_ref: 1, modo: 'ON',
    documentos: docs.map((d) => ({
      tipo: {
        id: 1, codigo: d.codigo, nombre: d.codigo, naturaleza: 'GENERADO', plantilla_codigo: null, etapa: 'CONTRATACION',
        vigencia_dias: null, condicion: 'SIEMPRE', observacion: null, tipo_documento_ref: d.tipo,
      },
      obligatorio: true, orden_archivo: d.general, destinos: [], copias_fisicas: 0, copias_digitales: 1, origen: 'EMPRESA',
    })),
    paquetes: [
      { destino: 'TRABAJADOR', items: [], ejemplares_fisicos: 0, ejemplares_digitales: 0 },
      {
        destino: 'ESCANER_USUARIA', ejemplares_fisicos: 0, ejemplares_digitales: finca.length,
        items: finca.map((f) => ({
          codigo: f.codigo, nombre: `Nombre ${f.codigo}`, naturaleza: 'GENERADO', plantilla_codigo: null, forma: 'DIGITAL' as const,
          copias: 1, orden: f.orden, obligatorio: true, condicion: null, vigencia_dias: null,
        })),
      },
    ],
    totales: { documentos: docs.length, copias_fisicas: 0, copias_digitales: finca.length },
  };
}

describe('cierre-paquete.util', () => {
  it('el ZIP de la persona es tipo de documento + número, sin separadores', () => {
    expect(nombreZipPersona('CC', '11133212')).toBe('CC11133212.zip');
    expect(nombreZipPersona('C.C', '1.073.788.848')).toBe('CC1073788848.zip');
    expect(nombreZipPersona('P.P.T', 'x6512463')).toBe('PPTX6512463.zip');
    expect(nombreZipPersona(null, '123')).toBe('CC123.zip');
    expect(tipoDocCorto('c.e.')).toBe('CE');
  });

  it('«Documentos para la finca» sale en el orden del destino; sin orden, el General; luego el código', () => {
    const m = matriz(
      [
        { codigo: 'CONTRATO', tipo: 25, general: 1 },
        { codigo: 'FICHA', tipo: 34, general: 2 },
        { codigo: 'ARL', tipo: 30, general: 3 },
        { codigo: 'EXAMEN', tipo: 32, general: 0 },
      ],
      [
        { codigo: 'CONTRATO', orden: 3 },
        { codigo: 'FICHA', orden: 1 },
        { codigo: 'ARL', orden: null },   // sin orden en el destino → General (3): empata con CONTRATO
        { codigo: 'EXAMEN', orden: null }, // General 0 → primero
      ]);
    expect(itemsParaFinca(m, null).map((i) => i.codigo)).toEqual(['EXAMEN', 'FICHA', 'ARL', 'CONTRATO']);
  });

  it('solo entra lo que la requisición deja ver a esta persona (sección de permitidos)', () => {
    const m = matriz(
      [{ codigo: 'A', tipo: 25, general: 1 }, { codigo: 'B', tipo: 34, general: 2 }, { codigo: 'C', tipo: null, general: 3 }],
      [{ codigo: 'A', orden: 1 }, { codigo: 'B', orden: 2 }, { codigo: 'C', orden: 3 }]);
    expect(itemsParaFinca(m, new Set([34])).map((i) => i.codigo)).toEqual(['B']);
    expect(itemsParaFinca(m, null).map((i) => i.typeId)).toEqual([25, 34, null]);
  });

  it('los archivos van numerados con ceros, sin tildes ni caracteres prohibidos', () => {
    expect(nombreArchivo(1, 9, 'Contrato de obra o labor', 'pdf')).toBe('01_Contrato de obra o labor.pdf');
    expect(nombreArchivo(3, 120, 'Ficha técnica / social: Ñandú', '.PDF')).toBe('003_Ficha tecnica social Nandu.pdf');
    expect(nombreArchivo(5, 9, 'Exámenes médicos', 'pdf', 2)).toBe('05_Examenes medicos_2.pdf');
  });

  it('la extensión sale del nombre original y, si no, del tipo MIME', () => {
    expect(extension('contrato-alianza-firmado.pdf', 'application/octet-stream')).toBe('pdf');
    expect(extension('foto', 'image/jpeg')).toBe('jpg');
    expect(extension('', '')).toBe('pdf');
  });

  it('RESUMEN.csv lleva BOM, «;» y escapa comillas', () => {
    const csv = csvResumen([{
      zip: 'CC1.zip', cedula: '1', nombre: 'ANA "LA" PEREZ', codigo: '726812', incluidos: 2, faltan: ['ARL', 'Ficha'], error: null,
    }]);
    expect(csv.startsWith('﻿')).toBeTrue();
    expect(csv).toContain('CC1.zip;1;"ANA ""LA"" PEREZ";726812;2;ARL, Ficha;');
  });

  it('el PDF único es tipo de documento + número + SEVENET', () => {
    expect(nombrePdfSevenet('CC', '11133212')).toBe('CC11133212SEVENET.pdf');
    expect(nombrePdfSevenet('P.P.T', 'x6512463')).toBe('PPTX6512463SEVENET.pdf');
    expect(nombrePdfSevenet(null, '123')).toBe('CC123SEVENET.pdf');
  });

  it('el paquete del día lleva la oficina y la fecha', () => {
    expect(nombrePaquete('Tocancipá', '2026-11-23')).toBe('Cierre_TOCANCIPA_2026-11-23.zip');
    expect(nombrePaquete('FACA PRINCIPAL', '2026-11-23')).toBe('Cierre_FACA_PRINCIPAL_2026-11-23.zip');
  });
});
