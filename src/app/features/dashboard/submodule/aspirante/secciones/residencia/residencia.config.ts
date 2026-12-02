/**
 * Vista «Residencia y contacto» (/dashboard/aspirante/residencia).
 *
 * Secciones de InscripcionCampos que agrupa: RESIDENCIA y EMERGENCIA. Pasos del formulario general
 * v2 (Tu-Apo-Web form-vacancies-v2.esquema.ts), un bloque por paso y sus campos en el mismo orden:
 *   «Dónde vive y cómo lo ubicamos»       (PASOS.residencia)
 *   «A quién llamamos en una emergencia»  (PASOS.emergencia)
 *
 *   campo del v2                  clave en la ficha / el PATCH                       pregunta de InscripcionCampos
 *   departamento / ciudad         departamento / municipio                            Departamento / Municipio donde vive
 *   direccionResidencia           residencia.direccion (normalizada como el v2)       Dirección de residencia
 *   zonaResidencia                residencia.barrio                                   Barrio o vereda
 *   tiempoResidenciaZona          residencia.hace_cuanto_vive                         Hace cuánto vive en la zona
 *   departamentoAnterior …        residencia.residencia_anterior_* (+ lugar_anterior)  … donde vivía antes
 *   razonCambioResidencia         residencia.razon_mudanza                            Por qué se cambió de residencia
 *   zonasConocidas                residencia.zonas_del_pais                           Zonas del país que conoce
 *   preferenciaResidencia         residencia.donde_le_gustaria_vivir                  Dónde le gustaría vivir
 *   numCelular                    contacto.celular                                    Celular
 *   whatsappIgualCelular          (no se guarda: si dice Sí, el WhatsApp es el celular)
 *   indicativoWha + numWha        contacto.whatsapp (UN campo; indicativo pegado si no es +57)   WhatsApp
 *   planDatos                     vivienda.plan_datos (booleano)                      Plan de datos en el celular
 *   …FamiliarEmergencia           emergencia.* (+ nombre y apellido compuestos)       Emergencia · …
 *
 * La residencia anterior solo aparece (y solo cuenta) cuando «hace cuánto vive en la zona» tiene
 * respuesta y no es «toda la vida» (InscripcionCampos.aplicaResidenciaAnterior; siNoValor del v2).
 * Lo que falta sale en rojo con la regla de InscripcionCampos (utils/inscripcion-campos.ts): cada una
 * de las 15 preguntas de RESIDENCIA y las 9 de EMERGENCIA está en UN campo con su `pregunta`. Los
 * campos sin pregunta (segundos nombres, lo registrado a la antigua, «¿es el mismo número?») nunca
 * salen en rojo.
 */
import { DatosPatch, FichaAspirante } from '../../models/ficha.model';
import { CampoFicha, PredicadoFicha, SubseccionAspirante, ValoresSeccion } from '../../models/seccion.model';
import { construirDatosPorDefecto, definirSeccion } from '../../utils/definir-seccion';
import { campoV2, desdeV2 } from '../../utils/desde-v2';
import { PASOS_V2 } from '../../utils/esquema-v2';
import { aplicaResidenciaAnterior, llenoTexto } from '../../utils/inscripcion-campos';
import { estaVacio, leerRuta } from '../../utils/ruta-ficha';
import {
  completarNombreFamiliar, esElMismoNumero, nombreRegistradoDistinto, normalizarDireccionV2, validarTelefonoEmergencia,
  validarWhatsapp, whatsappParaGuardar,
} from './residencia.reglas';

// ───────────────────────────── Bloques (uno por paso del v2) ─────────────────────────────

function pasoV2(clave: string): { titulo: string; ayuda?: string } {
  const p = PASOS_V2.find((x) => x.clave === clave);
  if (!p) throw new Error(`[aspirante] residencia: el formulario v2 no tiene el paso «${clave}».`);
  return p;
}

const PASO_RESIDENCIA = pasoV2('residencia');
const PASO_EMERGENCIA = pasoV2('emergencia');

const R = 'residencia';
const E = 'emergencia';

const SUBSECCIONES: readonly SubseccionAspirante[] = [
  { clave: R, titulo: PASO_RESIDENCIA.titulo, descripcion: PASO_RESIDENCIA.ayuda },
  { clave: E, titulo: PASO_EMERGENCIA.titulo, descripcion: PASO_EMERGENCIA.ayuda },
];

// ───────────────────────────── Controles que no se guardan ─────────────────────────────

/**
 * Prefijo de los controles de apoyo del v2 que no se guardan. `aDatos` los quita antes de armar el
 * PATCH (el backend respondería 422 «Campo desconocido»).
 */
const PREFIJO_APOYO = '_v2.';
/** «¿Su WhatsApp es ese mismo número?» (whatsappIgualCelular del v2). */
export const CLAVE_MISMO_NUMERO = `${PREFIJO_APOYO}whatsapp_igual_celular`;

const DEP_ANTERIOR = 'residencia.residencia_anterior_departamento';
const MUN_ANTERIOR = 'residencia.residencia_anterior_municipio';
/** Las que el v2 manda vacías para borrarlas cuando la residencia anterior deja de aplicar (`borrables`). */
const RUTAS_ANTERIOR = [DEP_ANTERIOR, MUN_ANTERIOR, 'residencia.residencia_anterior_barrio', 'residencia.residencia_anterior_direccion'] as const;

/** Direcciones que se guardan como las compone la dirección guiada del v2. */
const RUTAS_DIRECCION = ['residencia.direccion', 'residencia.residencia_anterior_direccion', 'emergencia.direccion'] as const;

// ───────────────────────────── Predicados ─────────────────────────────

/**
 * El lugar anterior solo está en el texto libre viejo (`lugar_anterior`, «MUNICIPIO, DEPARTAMENTO»):
 * InscripcionCampos ya da por contestados el departamento y el municipio, así que se muestra para que
 * no parezca que no hay nada.
 */
const lugarAnteriorSuelto: PredicadoFicha = (f) =>
  aplicaResidenciaAnterior(f) &&
  llenoTexto(leerRuta(f, 'residencia.lugar_anterior')) &&
  !(llenoTexto(leerRuta(f, DEP_ANTERIOR)) && llenoTexto(leerRuta(f, MUN_ANTERIOR)));

/**
 * El número de WhatsApp se pide salvo que diga que es el mismo celular y el celular esté escrito:
 * entonces se guarda el celular. InscripcionCampos lo cuenta siempre, así que solo se oculta cuando,
 * al guardar, va a quedar lleno.
 */
const pideWhatsapp: PredicadoFicha = (f) =>
  !(esElMismoNumero(leerRuta(f, CLAVE_MISMO_NUMERO)) && llenoTexto(leerRuta(f, 'contacto.celular')));

// ───────────────────────────── Campos ─────────────────────────────

const EJEMPLO_DIRECCION = 'En una vereda o finca: elija «Vereda» u «Otra» y escriba el nombre.';

/** Ayuda del v2 de una dirección + cómo llenar la dirección guiada en una vereda o finca. */
function ayudaDireccion(nombreV2: string): string {
  const delV2 = campoV2(nombreV2)?.ayuda;
  return delV2 ? `${delV2} ${EJEMPLO_DIRECCION}` : EJEMPLO_DIRECCION;
}

function direccion(nombreV2: string, subseccion: string): CampoFicha {
  return desdeV2(nombreV2, { subseccion, placeholder: 'CALLE 5 # 12-30', ayuda: ayudaDireccion(nombreV2), validaciones: { maximo: 255 } });
}

/** Texto libre del v2 con el largo de la columna. */
function texto(nombreV2: string, subseccion: string): CampoFicha {
  return desdeV2(nombreV2, { subseccion, validaciones: { maximo: 255 } });
}

/** Segundo nombre / segundo apellido: la misma regla del v2, sin pregunta (vacío si no tiene). */
function segundaParte(nombreV2: string, clave: string, etiqueta: string): CampoFicha {
  return desdeV2(nombreV2, { subseccion: E, clave, etiqueta, pregunta: undefined, estaLleno: undefined });
}

const telefonoEmergencia = desdeV2('telefonoFamiliarEmergencia', { subseccion: E, placeholder: '3001234567' });

const CAMPOS: readonly CampoFicha[] = [
  // ── Dónde vive y cómo lo ubicamos
  desdeV2('departamento', { subseccion: R }),
  desdeV2('ciudad', { subseccion: R }),
  direccion('direccionResidencia', R),
  texto('zonaResidencia', R),
  desdeV2('tiempoResidenciaZona', { subseccion: R }),
  {
    clave: 'residencia.lugar_anterior', etiqueta: 'Donde vivía antes (como quedó registrado)', tipo: 'solo-lectura', subseccion: R,
    ancho: 'completo', visible: lugarAnteriorSuelto,
    ayuda: 'Elija el departamento y el municipio para que quede por partes.',
  },
  desdeV2('departamentoAnterior', { subseccion: R }),
  desdeV2('municipioAnterior', { subseccion: R }),
  texto('barrioAnterior', R),
  direccion('direccionAnterior', R),
  texto('razonCambioResidencia', R),
  texto('zonasConocidas', R),
  texto('preferenciaResidencia', R),
  desdeV2('numCelular', { subseccion: R, placeholder: '3001234567' }),
  desdeV2('whatsappIgualCelular', {
    subseccion: R, clave: CLAVE_MISMO_NUMERO,
    ayuda: 'Si es el mismo, no hay que escribirlo otra vez: se guarda el celular como WhatsApp.',
  }),
  desdeV2('numWha', {
    subseccion: R, visible: pideWhatsapp, placeholder: '3001234567',
    ayuda: 'De Colombia: los 10 números. De otro país: el indicativo y el número, todo seguido.',
    validaciones: { soloDigitos: true, maximo: 15, validar: (v) => validarWhatsapp(v) },
  }),
  desdeV2('planDatos', { subseccion: R }),

  // ── A quién llamamos en una emergencia
  {
    clave: 'emergencia.nombre', etiqueta: 'Nombre completo registrado', tipo: 'solo-lectura', subseccion: E, ancho: 'completo',
    visible: (f) => nombreRegistradoDistinto(leerRuta(f, 'emergencia')),
    ayuda: 'Así quedó en la ficha. Al guardar el nombre por partes, se reemplaza.',
  },
  desdeV2('nombresFamiliarEmergencia', { subseccion: E, etiqueta: 'Primer nombre del contacto' }),
  segundaParte('nombresFamiliarEmergencia', 'emergencia.segundo_nombre', 'Segundo nombre del contacto'),
  desdeV2('apellidosFamiliarEmergencia', { subseccion: E, etiqueta: 'Primer apellido del contacto' }),
  segundaParte('apellidosFamiliarEmergencia', 'emergencia.segundo_apellido', 'Segundo apellido del contacto'),
  desdeV2('parentescoFamiliarEmergencia', { subseccion: E }),
  {
    ...telefonoEmergencia,
    validaciones: {
      ...telefonoEmergencia.validaciones,
      // Primero la regla del v2 (celular); después, que no sea el celular de la persona.
      validar: (v, f, c) => telefonoEmergencia.validaciones?.validar?.(v, f, c) ?? validarTelefonoEmergencia(v, f),
    },
  },
  desdeV2('ocupacionFamiliar_Emergencia', { subseccion: E }),
  desdeV2('departamentoFamiliarEmergencia', { subseccion: E }),
  desdeV2('municipioFamiliarEmergencia', { subseccion: E }),
  texto('barrioFamiliarEmergencia', E),
  direccion('direccionFamiliarEmergencia', E),
];

// ───────────────────────────── PATCH ─────────────────────────────

function bloque(datos: DatosPatch, clave: string): Record<string, unknown> {
  const actual = datos[clave];
  if (actual && typeof actual === 'object' && !Array.isArray(actual)) return actual as Record<string, unknown>;
  const nuevo: Record<string, unknown> = {};
  datos[clave] = nuevo;
  return nuevo;
}

/** Bloque del PATCH si ya existe (no lo crea). */
function bloqueSiHay(datos: DatosPatch, clave: string): Record<string, unknown> | null {
  const actual = datos[clave];
  return actual && typeof actual === 'object' && !Array.isArray(actual) ? (actual as Record<string, unknown>) : null;
}

/** Valor vivo de una ruta: lo cambiado, o lo guardado. */
function vivo(valores: ValoresSeccion, ficha: FichaAspirante | null, ruta: string): unknown {
  return ruta in valores ? valores[ruta] : leerRuta(ficha ?? {}, ruta);
}

/**
 * `datos` del PATCH: lo cambiado (armado por defecto, solo claves de esta vista) más lo que el v2
 * compone al enviar (`payloadUpsert`):
 *   · WhatsApp: «es el mismo número» → el celular; si no, solo dígitos («57» + celular, sin el 57).
 *   · Residencia anterior: `lugar_anterior` = «MUNICIPIO, DEPARTAMENTO» cuando cambia alguno de los
 *     dos; si «hace cuánto» pasa a «toda la vida» (o se borra), las cuatro columnas de la residencia
 *     anterior que tengan algo viajan vacías para que se borren (los `borrables` del v2).
 *   · Direcciones como las compone la dirección guiada del v2.
 *   · Emergencia: las cuatro partes del nombre + `nombre` y `apellido`.
 */
export function datosResidencia(valores: ValoresSeccion, ficha: FichaAspirante | null): DatosPatch {
  const propios: ValoresSeccion = {};
  for (const [ruta, valor] of Object.entries(valores)) if (!ruta.startsWith(PREFIJO_APOYO)) propios[ruta] = valor;
  const datos = construirDatosPorDefecto({ campos: CAMPOS }, propios, ficha);

  // WhatsApp
  if (esElMismoNumero(valores[CLAVE_MISMO_NUMERO])) {
    const celular = whatsappParaGuardar(vivo(valores, ficha, 'contacto.celular'));
    if (celular && celular !== whatsappParaGuardar(leerRuta(ficha ?? {}, 'contacto.whatsapp'))) {
      bloque(datos, 'contacto')['whatsapp'] = celular;
    }
  } else {
    const contacto = bloqueSiHay(datos, 'contacto');
    if (contacto && typeof contacto['whatsapp'] === 'string') contacto['whatsapp'] = whatsappParaGuardar(contacto['whatsapp']);
  }

  // Residencia anterior
  if (DEP_ANTERIOR in valores || MUN_ANTERIOR in valores) {
    const lugar = [vivo(valores, ficha, MUN_ANTERIOR), vivo(valores, ficha, DEP_ANTERIOR)]
      .map((x) => String(x ?? '').replace(/\s+/g, ' ').trim().toUpperCase())
      .filter(Boolean)
      .join(', ');
    if (lugar) bloque(datos, 'residencia')['lugar_anterior'] = lugar;
  }
  const tiempo = 'residencia.hace_cuanto_vive';
  if (tiempo in valores && !aplicaResidenciaAnterior({ residencia: { hace_cuanto_vive: valores[tiempo] } })) {
    for (const ruta of RUTAS_ANTERIOR) {
      if (!estaVacio(leerRuta(ficha ?? {}, ruta))) bloque(datos, 'residencia')[ruta.slice('residencia.'.length)] = '';
    }
  }

  // Direcciones
  for (const ruta of RUTAS_DIRECCION) {
    const [b, k] = ruta.split('.');
    const destino = bloqueSiHay(datos, b);
    const valor = destino?.[k];
    if (destino && typeof valor === 'string' && valor) destino[k] = normalizarDireccionV2(valor);
  }

  // Emergencia
  const emergencia = bloqueSiHay(datos, 'emergencia');
  if (emergencia) completarNombreFamiliar(emergencia, leerRuta(ficha ?? {}, 'emergencia'));
  return datos;
}

export const SECCION_RESIDENCIA = definirSeccion({
  slug: 'residencia',
  menu: 'Residencia y contacto',
  titulo: 'Residencia y contacto',
  orden: 2,
  descripcion: 'Dónde vive, cómo lo ubicamos y a quién llamamos en una emergencia.',
  seccionesIC: ['RESIDENCIA', 'EMERGENCIA'],
  subsecciones: SUBSECCIONES,
  campos: CAMPOS,
  aDatos: datosResidencia,
});
