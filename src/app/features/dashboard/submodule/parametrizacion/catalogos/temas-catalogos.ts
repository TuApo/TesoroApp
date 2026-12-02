/**
 * Agrupación por tema de las metatablas (db_admin.meta_tablas) para la pantalla
 * /dashboard/parametrizacion/catalogos/generales.
 *
 * Es SOLO presentación: no cambia datos ni códigos. «Otros» no tiene lista: es todo código
 * que no esté en ningún otro tema, calculado en vivo con lo que devuelve el backend, así una
 * metatabla nueva aparece ahí sin tocar este archivo.
 */
export type TemaCatalogoId =
  | 'datos-personales'
  | 'familia-vivienda'
  | 'estudio-experiencia'
  | 'contratacion-dotacion'
  | 'difusion'
  | 'otros';

export interface TemaCatalogo {
  id: TemaCatalogoId;
  etiqueta: string;
  icono: string;
  /** Códigos del tema (en MAYÚSCULAS). Vacío en «Otros»: se calcula. */
  codigos: readonly string[];
}

export const TEMAS_CATALOGOS: readonly TemaCatalogo[] = [
  {
    id: 'datos-personales', etiqueta: 'Datos personales', icono: 'badge',
    codigos: [
      'SEXO', 'ESTADO_CIVIL', 'ESTADOS_CIVILES', 'TIPOS_IDENTIFICACION', 'RH', 'TIPO_SANGRE',
      'NACIONALIDADES', 'BILLETERA', 'DOMINIOS', 'DOMINANCIA_MANUAL',
    ],
  },
  {
    id: 'familia-vivienda', etiqueta: 'Familia y vivienda', icono: 'home',
    codigos: [
      'CATALOGO_CON_QUIEN_VIVE', 'PARENTESCOS_FAMILIARES', 'RELACION_FAMILIAR', 'NUMERO_HIJOS',
      'CUSTODIA_HIJO', 'CUIDADOR_HIJOS', 'TIPOS_DOC_DEPENDIENTE', 'CATALOGO_PERSONAS_ACARGO',
      'CATALOGO_TIPOS_VIVIENDA', 'TIPO_VIVIENDA', 'CATALOGO_TENENCIA', 'CATALOGO_CARACTERISTICAS_VIVIENDA',
      'CATALOGO_SERVICIOS', 'ZONA_RESIDENCIA', 'HACE_CUENTO_ZONA', 'TIPO_VIA', 'EXPECTATIVAS_VIDA',
      'TIPO_REFERENCIA', 'HACE_CUANTO_CONOCE',
    ],
  },
  {
    id: 'estudio-experiencia', etiqueta: 'Estudio y experiencia', icono: 'school',
    codigos: [
      'CATALOGO_NIVELES_ESCOLARIDAD', 'NIVELES_ESCOLARIDAD', 'ESTUDIOS', 'OCUPACIONES',
      'AREAS_EXPERIENCIA', 'TIEMPO_EXPERIENCIA', 'LABORES_CULTIVO', 'LABORES_MANTENIMIENTO',
      'LABORES_POSCOSECHA', 'LABORES_SUPERVISION', 'DESEMPENO', 'CATALOGO_MOTIVOS_RETIRO', 'TIPO_TRABAJO',
    ],
  },
  {
    id: 'contratacion-dotacion', etiqueta: 'Contratación y dotación', icono: 'assignment_ind',
    codigos: ['TIPOS_CONTRATOS', 'TALLA_ROPA', 'TALLAS_CALZADO', 'DOTACION_TALLA', 'SEGURO_FUNERARIO'],
  },
  {
    id: 'difusion', etiqueta: 'Difusión', icono: 'campaign',
    codigos: ['CATALOGO_MARKETING'],
  },
  {
    id: 'otros', etiqueta: 'Otros', icono: 'more_horiz',
    codigos: [],
  },
];

const TEMA_POR_CODIGO: ReadonlyMap<string, TemaCatalogoId> = new Map(
  TEMAS_CATALOGOS.flatMap(t => t.codigos.map(c => [c, t.id] as const)),
);

/** Tema de una metatabla por su código; lo que no está en ningún tema cae en «Otros». */
export function temaDeCodigo(codigo: string | null | undefined): TemaCatalogoId {
  const clave = String(codigo ?? '').trim().toUpperCase();
  return TEMA_POR_CODIGO.get(clave) ?? 'otros';
}
