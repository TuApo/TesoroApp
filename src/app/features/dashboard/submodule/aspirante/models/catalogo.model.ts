/**
 * Catálogos que pueden usar los campos del módulo Aspirante.
 *
 * Fuente de cada clave (ver CatalogosAspiranteService):
 *   · meta  → GET /gestion_catalogos/meta/valores/bulk/?tablas=... (UNA sola petición para todas)
 *   · sedes → GET /gestion_admin/sedes/public/?seleccion=1 (respaldo fijo si falla)
 *   · local → colombia.json empaquetado (import dinámico, sin HTTP) o lista fija en el código
 *
 * Los dependientes reciben los valores de `CampoFicha.dependeDe` en `padres`, en el mismo orden.
 */
export type ClaveCatalogo =
  // meta (gestion_catalogos)
  | 'tipos_documento'          // TIPOS_IDENTIFICACION       valor = codigo
  | 'sexo'                     // SEXO                       valor = codigo (M/F)
  | 'rh'                       // RH                         valor = nombre
  | 'estado_civil'             // ESTADOS_CIVILES            valor = codigo
  | 'mano_dominante'           // DOMINANCIA_MANUAL          valor = codigo
  | 'parentesco'               // PARENTESCOS_FAMILIARES     valor = codigo
  | 'tipos_doc_dependiente'    // TIPOS_DOC_DEPENDIENTE      valor = codigo
  | 'ocupacion'                // OCUPACIONES                valor = codigo
  | 'ocupacion_hijo'           // OCUPACIONES con edad_minima/edad_maxima; padres[0] = fecha de nacimiento del hijo
  | 'escolaridad'              // CATALOGO_NIVELES_ESCOLARIDAD valor = codigo ('SIN ESTUDIOS','1'..'11','OTROS'), etiqueta legible
  | 'estudios'                 // ESTUDIOS                   valor = codigo
  | 'talla_camisa'             // DOTACION_TALLA prenda CAMISA;   padres[0] = sexo (M/F)
  | 'talla_pantalon'           // DOTACION_TALLA prenda PANTALON; padres[0] = sexo
  | 'talla_chaqueta'           // DOTACION_TALLA prenda CHAQUETA; padres[0] = sexo
  | 'talla_calzado'            // DOTACION_TALLA prenda CALZADO;  padres[0] = sexo
  | 'servicios'                // CATALOGO_SERVICIOS
  | 'como_se_entero'           // CATALOGO_MARKETING
  | 'con_quien_vive'           // CATALOGO_CON_QUIEN_VIVE
  | 'personas_a_cargo'         // CATALOGO_PERSONAS_ACARGO
  | 'tipos_vivienda'           // CATALOGO_TIPOS_VIVIENDA
  | 'caracteristicas_vivienda' // CATALOGO_CARACTERISTICAS_VIVIENDA
  | 'areas_experiencia'        // AREAS_EXPERIENCIA
  | 'tiempo_experiencia'       // TIEMPO_EXPERIENCIA         valor = nombre
  | 'expectativas_vida'        // EXPECTATIVAS_VIDA
  | 'tiempo_en_zona'           // HACE_CUENTO_ZONA           valor = nombre (incluye «TODO LA VIDA»)
  | 'cuidador_hijos'           // CUIDADOR_HIJOS             valor = nombre
  // sedes
  | 'oficinas'                 // sedes que operan selección (sin ANDES, MONTE_VERDE ni PRINCIPAL)
  // locales
  | 'departamentos'            // colombia.json              valor = nombre tal cual en colombia.json
  | 'municipios'               // colombia.json; padres[0] = departamento
  | 'si_no'                    // SI / NO
  | 'estado_padre'             // VIVE / NO VIVE / NO LO CONOCE
  | 'motivo_retiro'            // VOLUNTARIO / TERMINACION DE CONTRATO / ABANDONO DE CARGO
  | 'nivel_superior'           // TÉCNICO ... (RF-017, provisional como en el formulario público)
  | 'dominios_correo'          // GMAIL.COM, HOTMAIL.COM...
  | 'numero_1_8';              // '1'..'8' (habitaciones, personas por habitación)

/**
 * CÓDIGO de catálogo del esquema v2 (Tu-Apo-Web form-vacancies-v2.esquema.ts, `CampoDef.cat`):
 *   · un código de meta tabla de Parametrización en MAYÚSCULAS: 'OCUPACIONES', 'BILLETERA',
 *     'PARENTESCOS_FAMILIARES', 'TIPO_VIA'… Las opciones se arman igual que en el v2
 *     (valor = datos.codigo ?? talla ?? nombre ?? valor; etiqueta = descripcion ?? etiqueta ??
 *     nombre ?? valor; orden por `orden` y luego por etiqueta). 'OFICINAS' además se cruza con
 *     las sedes que operan selección.
 *   · un catálogo calculado del v2 (empieza por '@'):
 *       '@GRADOS'                 CATALOGO_NIVELES_ESCOLARIDAD con nombres legibles («Primero»…)
 *       '@TALLA_CHAQUETA' | '@TALLA_PANTALON' | '@TALLA_CAMISA' | '@TALLA_CALZADO'
 *                                 DOTACION_TALLA por prenda; padres[0] = sexo (M/F; vacío = todas)
 *       '@ANIOS'                  año actual … 1960        '@ANIOS_ADELANTE'  año actual … +8
 *       '@OCUPACION_HIJO'         OCUPACIONES filtradas por edad; padres[0] = fecha de nacimiento
 *       '@TITULOS'                «Título obtenido» según el grado (11-28); padres[0] = grado:
 *                                 1-5 → Transición, 6-11 → Primaria, Otros → títulos de Colombia
 * Los códigos de CODIGOS_CATALOGO_V2 se piden en la carga inicial; cualquier otro se pide aparte la
 * primera vez que se usa (una sola petición en lote) y queda en caché.
 */
export type CodigoCatalogo = Uppercase<string>;

/** Lo que acepta `CampoFicha.catalogo`: una clave del módulo o un código del v2. */
export type CatalogoCampo = ClaveCatalogo | CodigoCatalogo;

/** Códigos de meta tabla que usa el esquema v2 (más los que hay detrás de los '@…'). Se cargan juntos. */
export const CODIGOS_CATALOGO_V2: readonly string[] = Object.freeze([
  'AREAS_EXPERIENCIA', 'BILLETERA', 'CATALOGO_CARACTERISTICAS_VIVIENDA', 'CATALOGO_CON_QUIEN_VIVE',
  'CATALOGO_MARKETING', 'CATALOGO_MOTIVOS_RETIRO', 'CATALOGO_PERSONAS_ACARGO', 'CATALOGO_SERVICIOS',
  'CATALOGO_TENENCIA', 'CATALOGO_TIPOS_VIVIENDA', 'CUIDADOR_HIJOS', 'CUSTODIA_HIJO', 'DESEMPENO',
  'DOMINANCIA_MANUAL', 'ESTADOS_CIVILES', 'EXPECTATIVAS_VIDA', 'HACE_CUANTO_CONOCE', 'HACE_CUENTO_ZONA',
  'LABORES_CULTIVO', 'LABORES_MANTENIMIENTO', 'LABORES_POSCOSECHA', 'LABORES_SUPERVISION', 'NUMERO_HIJOS',
  'OCUPACIONES', 'OFICINAS', 'PARENTESCOS_FAMILIARES', 'RELACION_FAMILIAR', 'RH', 'SEXO', 'TIEMPO_EXPERIENCIA',
  'TIPOS_CONTRATOS', 'TIPOS_DOC_DEPENDIENTE', 'TIPOS_IDENTIFICACION', 'TIPO_TRABAJO', 'TIPO_VIA',
  // Detrás de los catálogos calculados ('@GRADOS', '@TALLA_*', '@OCUPACION_HIJO').
  'CATALOGO_NIVELES_ESCOLARIDAD', 'DOTACION_TALLA', 'TALLAS_CALZADO', 'TALLA_ROPA',
]);

/** Una opción de un desplegable. `valor` es lo que se guarda; `etiqueta`, lo que se ve. */
export interface OpcionCatalogo {
  valor: string;
  etiqueta: string;
}

/** Estado de la carga de catálogos. */
export type EstadoCatalogos = 'inicial' | 'cargando' | 'listo' | 'error';
