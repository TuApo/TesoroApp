/**
 * Registro de las vistas del módulo «Formulario contratación» (antes «Aspirante»), en orden. Lo
 * leen el store (avance por vista), el shell (pestañas), los botones Anterior/Siguiente, las rutas
 * y la vista General.
 *
 * 17-nov-2026: una vista por paso del formulario GENERAL v2 (Tu-Apo-Web form-vacancies-v2), en su
 * orden y con su nombre, y cada una cuenta UNA sección de InscripcionCampos (ms-hr). Los campos,
 * reglas y el PATCH siguen declarados en las seis vistas agrupadas de antes
 * (secciones/<slug>/<slug>.config.ts); cada paso se recorta de ellas con `vistaDePaso`.
 *
 *   paso del v2                                  vista            IC              base
 *   Autorización de datos                        autorizacion     AUTORIZACION    datos-personales
 *   Su número de documento + Su foto +
 *     Foto de su documento                       documento        FOTOS           datos-personales
 *   Sus datos personales + Confirme su correo    personales       PERSONALES      datos-personales (crea la ficha)
 *   Dónde nació y dónde sacó el documento        nacimiento       NACIMIENTO      datos-personales
 *   Dónde vive y cómo lo ubicamos                residencia       RESIDENCIA      residencia
 *   Estado civil                                 pareja           PAREJA          familia
 *   Hijos                                        hijos            HIJOS           familia
 *   Estudios                                     estudios         ESTUDIOS        estudios-experiencia
 *   Experiencia laboral (+ hoja de vida)         experiencia      EXPERIENCIA     estudios-experiencia
 *   A quién llamamos en una emergencia           emergencia       EMERGENCIA      residencia
 *   Datos de sus padres                          padres           PADRES          familia
 *   Evaluación ocupacional                       evaluacion       EVALUACION      hogar-evaluacion
 *   Tallas de dotación                           tallas           TALLAS          tallas-billetera
 *   Referencias personales                       ref-personales   REF_PERSONALES  familia
 *   Referencias familiares                       ref-familiares   REF_FAMILIARES  familia
 *   Su hogar                                     hogar            HOGAR           hogar-evaluacion
 *   Billetera digital (en «Revise y envíe»)      billetera        BILLETERA       tallas-billetera
 *
 * Para agregar o quitar una vista: este archivo y SlugVista / SLUGS_SECCION (models/ficha.model.ts).
 * Las rutas salen de aquí (aspirante.routes.ts).
 */
import { ClaveSeccionIC, SlugVista } from '../models/ficha.model';
import { SeccionAspirante } from '../models/seccion.model';
import { DefinicionPaso, vistaDePaso } from '../utils/vista-de-paso';
import { SECCION_DATOS_PERSONALES } from './datos-personales/datos-personales.config';
import { SECCION_ESTUDIOS_EXPERIENCIA } from './estudios-experiencia/estudios-experiencia.config';
import { SECCION_FAMILIA } from './familia/familia.config';
import { SECCION_HOGAR_EVALUACION } from './hogar-evaluacion/hogar-evaluacion.config';
import { SECCION_RESIDENCIA } from './residencia/residencia.config';
import { SECCION_TALLAS_BILLETERA } from './tallas-billetera/tallas-billetera.config';

const PASOS: readonly [SeccionAspirante, DefinicionPaso][] = [
  [SECCION_DATOS_PERSONALES, {
    slug: 'autorizacion', menu: 'Autorización', titulo: 'Autorización de datos',
    seccionesIC: ['AUTORIZACION'], subsecciones: ['autorizacion'],
  }],
  [SECCION_DATOS_PERSONALES, {
    slug: 'documento', menu: 'Documento y foto', titulo: 'Su documento y su foto',
    descripcion: 'El número de documento no se cambia aquí. La foto y las dos caras del documento se cargan desde el formulario o la contratación.',
    seccionesIC: ['FOTOS'], subsecciones: ['documento'], adjuntos: ['foto', 'cedula_frente', 'cedula_reverso'],
  }],
  [SECCION_DATOS_PERSONALES, {
    slug: 'personales', menu: 'Datos personales', titulo: 'Sus datos personales',
    seccionesIC: ['PERSONALES'], subsecciones: ['personales', 'correo'],
  }],
  [SECCION_DATOS_PERSONALES, {
    slug: 'nacimiento', menu: 'Nacimiento', titulo: 'Dónde nació y dónde sacó el documento',
    seccionesIC: ['NACIMIENTO'], subsecciones: ['nacimiento'],
  }],
  [SECCION_RESIDENCIA, {
    slug: 'residencia', menu: 'Residencia', titulo: 'Dónde vive y cómo lo ubicamos',
    seccionesIC: ['RESIDENCIA'], subsecciones: ['residencia'],
  }],
  [SECCION_FAMILIA, {
    slug: 'pareja', menu: 'Estado civil', titulo: 'Estado civil',
    seccionesIC: ['PAREJA'], subsecciones: ['pareja'],
  }],
  [SECCION_FAMILIA, {
    slug: 'hijos', menu: 'Hijos', titulo: 'Hijos',
    seccionesIC: ['HIJOS'], subsecciones: ['hijos', 'hijo'],
  }],
  [SECCION_ESTUDIOS_EXPERIENCIA, {
    slug: 'estudios', menu: 'Estudios', titulo: 'Estudios',
    seccionesIC: ['ESTUDIOS'], subsecciones: ['estudios', 'estudia-ahora', 'ya-no-estudia'],
  }],
  [SECCION_ESTUDIOS_EXPERIENCIA, {
    slug: 'experiencia', menu: 'Experiencia', titulo: 'Experiencia laboral',
    seccionesIC: ['EXPERIENCIA'], subsecciones: ['experiencia', 'empresas', 'flores', 'trabajo-actual', 'vehiculo'],
    adjuntos: ['hoja_de_vida'],
  }],
  [SECCION_RESIDENCIA, {
    slug: 'emergencia', menu: 'Emergencia', titulo: 'A quién llamamos en una emergencia',
    seccionesIC: ['EMERGENCIA'], subsecciones: ['emergencia'],
  }],
  [SECCION_FAMILIA, {
    slug: 'padres', menu: 'Padres', titulo: 'Datos de sus padres',
    seccionesIC: ['PADRES'], subsecciones: ['padres'],
  }],
  [SECCION_HOGAR_EVALUACION, {
    slug: 'evaluacion', menu: 'Evaluación', titulo: 'Evaluación ocupacional',
    seccionesIC: ['EVALUACION'], subsecciones: ['evaluacion'],
  }],
  [SECCION_TALLAS_BILLETERA, {
    slug: 'tallas', menu: 'Tallas', titulo: 'Tallas de dotación',
    seccionesIC: ['TALLAS'], subsecciones: ['tallas'],
  }],
  [SECCION_FAMILIA, {
    slug: 'ref-personales', menu: 'Ref. personales', titulo: 'Referencias personales',
    seccionesIC: ['REF_PERSONALES'], subsecciones: ['ref_personales'],
  }],
  [SECCION_FAMILIA, {
    slug: 'ref-familiares', menu: 'Ref. familiares', titulo: 'Referencias familiares',
    seccionesIC: ['REF_FAMILIARES'], subsecciones: ['ref_familiares'],
  }],
  [SECCION_HOGAR_EVALUACION, {
    slug: 'hogar', menu: 'Hogar', titulo: 'Su hogar',
    seccionesIC: ['HOGAR'], subsecciones: ['hogar'],
  }],
  [SECCION_TALLAS_BILLETERA, {
    slug: 'billetera', menu: 'Billetera', titulo: 'Billetera digital',
    seccionesIC: ['BILLETERA'], subsecciones: ['billetera'],
  }],
];

export const SECCIONES_ASPIRANTE: readonly SeccionAspirante[] = Object.freeze(
  PASOS.map(([base, def], i) => vistaDePaso(base, i + 1, def)),
);

export const SECCION_POR_SLUG: Readonly<Record<SlugVista, SeccionAspirante>> = Object.freeze(
  Object.fromEntries(SECCIONES_ASPIRANTE.map((s) => [s.slug, s] as const)) as Record<SlugVista, SeccionAspirante>,
);

export function seccionPorSlug(slug: string): SeccionAspirante | undefined {
  return (SECCION_POR_SLUG as Record<string, SeccionAspirante>)[slug];
}

/** La última vista: lleva el cierre «la ficha va en N %». */
export const SLUG_ULTIMA_VISTA: SlugVista = SECCIONES_ASPIRANTE[SECCIONES_ASPIRANTE.length - 1].slug as SlugVista;

/** Vista de cada sección de InscripcionCampos (para llevar un faltante del backend a su vista). */
export const VISTA_DE_SECCION_IC: Readonly<Partial<Record<ClaveSeccionIC, SlugVista>>> = Object.freeze(
  Object.fromEntries(SECCIONES_ASPIRANTE.flatMap((s) => s.seccionesIC.map((c) => [c, s.slug] as const))),
);
