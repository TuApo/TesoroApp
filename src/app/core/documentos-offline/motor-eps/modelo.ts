/**
 * Lo que el motor canvas necesita de una plantilla EPS. Los nombres son los del JSON de
 * `PlantillaEpsController` (camelCase: ms-hr no aplica snake_case a estos DTO).
 */
export type TamanoPagina = 'CARTA' | 'OFICIO' | 'A4';

export interface CampoEps {
  id?: number;
  placeholder: string;
  fuente: 'CONTRATACION' | 'TEMPORAL_CONFIG' | 'LITERAL' | 'CALCULADO' | 'BIOMETRIA' | string;
  campoFuente?: string | null;
  fuenteConfigCampo?: string | null;
  valorLiteral?: string | null;
  formula?: string | null;
  tipoRender?: string | null;
  formato?: string | null;
  activo?: boolean;
  orden?: number;
  pagina?: number | null;
  posX?: number | null;
  posY?: number | null;
  ancho?: number | null;
  alto?: number | null;
  fontSize?: number | null;
  fontFamily?: string | null;
  fontColor?: string | null;
  fontBold?: boolean;
  fontItalic?: boolean;
  textAlign?: string | null;
  pasoCasilla?: number | null;
  condicion?: string | null;
}

export interface PaginaEps {
  numero: number;
  tamano?: string | null;
  /** Bytes del escaneo. Sin fondo, la hoja sale solo con los campos. */
  fondo?: Uint8Array | null;
}

export interface PlantillaEps {
  id: number;
  temporalKey: string | null;
  epsKey: string;
  epsNombre: string;
  sexo: string | null;
  nombrePlantilla: string;
  version: number;
  activa: boolean;
  notas?: string | null;
  campos: CampoEps[];
  /** Solo se usa para saber si la plantilla es HTML: ese motor no se porta. */
  tieneHtml?: boolean;
}

export interface TemporalEps {
  temporalKey: string;
  nombreDisplay?: string | null;
  nit?: string | null;
  direccion?: string | null;
  email?: string | null;
  firmaImagen?: string | null;
  selloImagen?: string | null;
}

/** Mapa campo_fuente → valor, el mismo de `PlantillaEpsService.buildDatosMap`. */
export type DatosEps = Record<string, string>;

/** Un campo listo para pintar: texto ya formateado o imagen (firma, huella). */
export interface CampoRender {
  campo: CampoEps;
  texto?: string | null;
  imagen?: Uint8Array | null;
}

/** Fuente personalizada `custom:ID`, ya descargada. */
export type FuentesCustom = Record<number, Uint8Array>;

export interface DiagnosticoEps {
  procesoId: number | null;
  cedula: string | null;
  nombre: string | null;
  eps: string | null;
  epsKey: string | null;
  temporal: string | null;
  sexo: string | null;
  puedeGenerar: boolean;
  codigo: string | null;
  motivo: string | null;
  plantillaId: number | null;
  plantillaNombre: string | null;
  avisos: string[];
}
