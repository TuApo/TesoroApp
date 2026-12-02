import { Injectable } from '@angular/core';

import { AyudanteParametrizacion } from '../compartido/ayudante-parametrizacion';
import {
  CondicionDocumento, DestinoDocumento, EtapaDocumento, FormaDocumento, ModoDocumentos, NaturalezaDocumento,
  TipoDocumentalResumen,
} from '../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';

/*
 * Piezas comunes de los nietos de «Documentos de contratación» (tipos, perfiles, empresas,
 * activación, plantillas). Extraídas TAL CUAL de la pestaña «Documentos» de
 * users/pages/parametrizacion-vacantes (textos, etiquetas y plumbing de diálogos).
 */

/** Apoyo Laboral: la temporal que tiene perfiles documentales hoy. */
export const TEMPORAL_DOCS_DEFECTO = 1;

/** Un destino de un documento, tal como se edita en la matriz. */
export interface CeldaDestino {
  /** false = el documento no va a este destino. Forma y copias se conservan por si se vuelve a marcar. */
  incluido: boolean;
  forma: FormaDocumento;
  /** null = el backend guarda 1. */
  copias: number | null;
  orden: number | null;
}

/** Copia LOCAL de un documento de la empresa. Nada llega al backend hasta «Guardar cambios». */
export interface FilaDocumento {
  tipo: TipoDocumentalResumen;
  obligatorio: boolean;
  requiere_firma_empleado: boolean;
  orden_archivo: number | null;
  bloque_archivo: number | null;
  /** No se edita aquí: viaja tal cual para no perder de qué versión del listado salió. */
  version_listado: string | null;
  /** Una celda por destino del enumerado, incluida o no. */
  destinos: Record<DestinoDocumento, CeldaDestino>;
}

/** Un destino como columna de la matriz. */
export interface DestinoColumna {
  codigo: DestinoDocumento;
  etiqueta: string;
  /** Solo el escáner de la usuaria admite la forma DIGITAL; los demás son papel. */
  admiteDigital: boolean;
}

/** Columnas de la matriz, en el orden del enumerado del backend. */
export const DESTINOS_DOC: readonly DestinoColumna[] = [
  { codigo: 'ARCHIVO_TEMPORAL', etiqueta: 'Archivo temporal', admiteDigital: false },
  { codigo: 'ESCANER_USUARIA', etiqueta: 'Escáner usuaria (digital)', admiteDigital: true },
  { codigo: 'TRABAJADOR_FINCA', etiqueta: 'Trabajador (finca)', admiteDigital: false },
  { codigo: 'TRABAJADOR', etiqueta: 'Trabajador', admiteDigital: false },
];

export const NATURALEZA_TXT: Record<NaturalezaDocumento, string> = {
  GENERADO: 'Generado',
  DILIGENCIADO_MANUAL: 'Diligenciado a mano',
  SOPORTE_CARGADO: 'Soporte cargado',
  CONSULTA: 'Consulta',
};

export const ETAPA_TXT: Record<EtapaDocumento, string> = {
  SELECCION: 'Selección',
  CONTRATACION: 'Contratación',
  AFILIACION: 'Afiliación',
  INGRESO: 'Ingreso',
};

export const CONDICION_TXT: Record<CondicionDocumento, string> = {
  NINGUNA: 'Siempre',
  CARGO_CRITICO: 'Cargo crítico',
  SEGUN_CARGO: 'Según cargo',
  OMITIBLE_TEMPORADA: 'Omitible en temporada',
};

/** Qué hace cada posición del interruptor. Se repite en el tooltip y en la confirmación. */
export const MODO_DOCS_TXT: Record<ModoDocumentos, string> = {
  OFF: 'contratación usa los perfiles por expresión regular de siempre; la parametrización no interviene.',
  SOMBRA: 'contratación sigue con los perfiles de siempre, pero consulta la parametrización, compara y registra las diferencias.',
  ON: 'contratación usa SOLO la parametrización; una empresa sin documentos parametrizados da error.',
};

/** Lee `?temporal=N` (enlaces entre nietos). Devuelve el defecto si no viene o no es un número. */
export function temporalDeQuery(raw: string | null | undefined): number {
  const n = Number(raw);
  return raw != null && raw !== '' && Number.isInteger(n) && n > 0 ? n : TEMPORAL_DOCS_DEFECTO;
}

/**
 * Plumbing de diálogos y avisos de la pantalla vieja (`confirmar`, `abrirDialogo`, `ok`,
 * `error`, `html`, `snack`): es el ÚNICO de Parametrización (`compartido/ayudante-parametrizacion.ts`).
 * Se provee por componente (`providers: [DocsUi]`).
 */
@Injectable()
export class DocsUi extends AyudanteParametrizacion {}
