/**
 * Vista «Tallas y billetera» (/dashboard/aspirante/tallas-billetera), sobre el formulario GENERAL v2.
 *
 * Secciones de InscripcionCampos que agrupa: TALLAS y BILLETERA (su «Faltan N» es la suma de las dos).
 * Pasos del v2 (Tu-Apo-Web form-vacancies-v2.esquema.ts, PASOS):
 *   · «Tallas de dotación» (clave 'tallas'): los cuatro desplegables, en el orden del v2.
 *   · «Revise y envíe» (clave 'revisar'): SOLO la billetera digital (tipo y número). El resumen y el
 *     botón de enviar son del asistente y no aplican en el módulo.
 *
 *   campo del v2      ruta en la ficha (proyección y PATCH)   pregunta de InscripcionCampos
 *   tallaChaqueta     dotacion.chaqueta                        Talla de chaqueta        (> 0)
 *   tallaPantalon     dotacion.pantalon                        Talla de pantalón        (> 0)
 *   tallaCamisa       dotacion.camisa                          Talla de camisa          (> 0)
 *   tallaCalzado      dotacion.calzado                         Talla de calzado         (> 0)
 *   billeteraTipo     contacto.billetera_tipo                  Billetera digital        (texto lleno)
 *   billeteraNumero   contacto.billetera_numero                Número de la billetera   (solo con DAVIPLATA, NEQUI u OTRA)
 *
 * Todo sale de desdeV2 (etiqueta, catálogo, cascada por sexo, regla del celular, visibilidad y la
 * regla de «lleno»), así que lo que se ve en rojo es lo que InscripcionCampos cuenta como pendiente:
 *   · una talla falta si no es un número mayor que 0 (la columna es INT NOT NULL y el upsert guarda
 *     0 cuando llega vacía o no la entiende);
 *   · la billetera falta si está vacía o es basura (N/A, -, …); NINGUNA es una respuesta;
 *   · el número solo cuenta (y solo se ve) con DAVIPLATA, NEQUI u OTRA.
 *
 * Las tallas se filtran por el sexo de la ficha, como en el v2 ('@TALLA_*' con dependeDe 'sexo'); sin
 * sexo salen las de hombre y de mujer sin repetir. El sexo se elige en «Datos personales»: aquí solo
 * se muestra (sin pregunta, nunca en rojo: su pregunta es de PERSONALES) cuando falta.
 *
 * Guardado: solo las claves de esta vista (dotacion.* y contacto.billetera_*), con el tipo de
 * billetera en MAYÚSCULAS y las tallas como texto, igual que el payload del v2. Diferencia con el v2:
 * si la billetera pasa a una que no pide número (o a «Sin elegir») y la ficha tenía número, el número
 * se borra (se manda ''; el upsert lo deja en NULL): el v2 lo deja guardado aunque ya no aplique.
 * No cambia el avance (InscripcionCampos no cuenta el número sin una billetera que lo pida).
 */
import { DatosPatch, FichaAspirante } from '../../models/ficha.model';
import { CampoFicha, SubseccionAspirante, ValoresSeccion } from '../../models/seccion.model';
import { construirDatosPorDefecto, definirSeccion } from '../../utils/definir-seccion';
import { camposDePasoV2 } from '../../utils/desde-v2';
import { billeteraConNumero, lleno } from '../../utils/inscripcion-campos';
import { estaVacio, leerRuta } from '../../utils/ruta-ficha';

/** Rutas de la billetera en la ficha (las de ENLACES_V2 billeteraTipo / billeteraNumero). */
export const RUTA_BILLETERA_TIPO = 'contacto.billetera_tipo';
export const RUTA_BILLETERA_NUMERO = 'contacto.billetera_numero';

const SUBSECCIONES: readonly SubseccionAspirante[] = [
  {
    clave: 'tallas',
    titulo: 'Tallas de dotación',
    // La ayuda del paso en el v2.
    descripcion: 'Las tallas se muestran según el sexo que registró.',
  },
  {
    clave: 'billetera',
    titulo: 'Billetera digital',
    descripcion: 'En el formulario de inscripción se pregunta en el último paso, «Revise y envíe».',
  },
];

/**
 * El sexo de la ficha, solo cuando falta: explica por qué salen las tallas de hombre y de mujer y da
 * nombre a la ayuda «Elija primero: Sexo» de las tallas. Sin pregunta: aquí no cuenta ni sale en rojo
 * (su pregunta es de PERSONALES, en «Datos personales»). Visible con la misma regla con que
 * InscripcionCampos da el sexo por pendiente.
 */
const CAMPO_SEXO_FALTANTE: CampoFicha = {
  clave: 'sexo',
  etiqueta: 'Sexo',
  tipo: 'solo-lectura',
  subseccion: 'tallas',
  ancho: 'completo',
  ayuda: 'Se elige en «Datos personales». Mientras falte, se muestran las tallas de hombre y de mujer.',
  visible: (f) => !lleno(leerRuta(f, 'sexo'), 'texto'),
};

const CAMPOS: readonly CampoFicha[] = [
  CAMPO_SEXO_FALTANTE,
  ...camposDePasoV2('tallas', 'tallas'),
  ...camposDePasoV2('revisar', 'billetera'),
];

/**
 * `datos` del PATCH: el de siempre (solo lo cambiado de esta vista), con el tipo de billetera en
 * mayúsculas; y, si la billetera que se guarda ya no pide número y la ficha tenía uno, el número se borra.
 */
export function datosTallasBilletera(
  seccion: { campos: readonly CampoFicha[] },
  valores: ValoresSeccion,
  ficha: FichaAspirante | null,
): DatosPatch {
  const datos = construirDatosPorDefecto(seccion, valores, ficha);
  if (!(RUTA_BILLETERA_TIPO in valores)) return datos;
  const actual = datos['contacto'];
  const contacto: Record<string, unknown> = actual && typeof actual === 'object' && !Array.isArray(actual)
    ? (actual as Record<string, unknown>)
    : {};
  // Como el v2 (`billetera_tipo: may('billeteraTipo')`): el tipo se guarda en MAYÚSCULAS.
  const tipo = contacto['billetera_tipo'];
  if (typeof tipo === 'string') contacto['billetera_tipo'] = tipo.toUpperCase();
  if (!billeteraConNumero(valores[RUTA_BILLETERA_TIPO]) && !estaVacio(leerRuta(ficha, RUTA_BILLETERA_NUMERO))) {
    contacto['billetera_numero'] = '';
  }
  datos['contacto'] = contacto;
  return datos;
}

export const SECCION_TALLAS_BILLETERA = definirSeccion({
  slug: 'tallas-billetera',
  menu: 'Tallas y billetera',
  titulo: 'Tallas y billetera',
  orden: 6,
  descripcion: 'Las tallas de la dotación y la billetera digital para pagos y auxilios.',
  seccionesIC: ['TALLAS', 'BILLETERA'],
  subsecciones: SUBSECCIONES,
  campos: CAMPOS,
  aDatos: (valores, ficha) => datosTallasBilletera({ campos: CAMPOS }, valores, ficha),
});
