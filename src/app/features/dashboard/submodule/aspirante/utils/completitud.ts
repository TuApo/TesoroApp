/**
 * Conteo LOCAL de una sección sobre una ficha, con la regla de «falta» de InscripcionCampos
 * (utils/inscripcion-campos.ts → faltanteEn): cuántas preguntas declaradas en la vista aplican a
 * esta persona y cuáles están sin contestar.
 *
 * NO es el avance oficial: el «Formulario %» y el «Faltan N» de cada vista salen del bloque
 * `formulario` que manda ms-hr (utils/avance.ts). Esto lo usa la vista mientras se edita sin
 * guardar (cabecera «sin guardar») y para pintar.
 */
import { AdjuntosFicha, FichaAspirante, FormularioInscripcion } from '../models/ficha.model';
import { AdjuntoSeccion, Completitud, Faltante, SeccionAspirante, SubseccionAspirante } from '../models/seccion.model';
import { evaluarPredicado } from './validadores-ficha';
import { faltanteEn, preguntaDe } from './inscripcion-campos';
import { leerRuta } from './ruta-ficha';

type PiezasSeccion = Pick<SeccionAspirante, 'campos' | 'subsecciones' | 'adjuntos'>;

/** Cantidad de ítems de una subsección repetible en una ficha. */
export function cantidadItems(sub: SubseccionAspirante, ficha: FichaAspirante): number {
  const rep = sub.repetible;
  if (!rep) return 0;
  const listaFicha = leerRuta(ficha, rep.ruta);
  const enLista = Array.isArray(listaFicha) ? listaFicha.length : 0;
  let n = enLista;
  if (rep.cantidadDesde) {
    // Vacío (null, '') no es 0: se queda con los ítems que hay (como InscripcionCampos.hijosDeclarados).
    const crudo = leerRuta(ficha, rep.cantidadDesde);
    const declarado = crudo === null || crudo === undefined || String(crudo).trim() === '' ? NaN : Number(crudo);
    n = Number.isFinite(declarado) ? declarado : enLista;
  }
  return Math.max(rep.minimo ?? 0, Math.min(rep.maximo, Math.max(0, Math.trunc(n))));
}

/**
 * ¿Falta el adjunto? Solo si tiene `pregunta`. Con `formulario` del backend manda el backend
 * (InscripcionCampos mira db_documents directamente); sin él, `adjuntos[clave] === false`
 * (null = no se pudo saber: no se pinta en rojo).
 */
export function adjuntoFaltante(
  adjunto: AdjuntoSeccion,
  adjuntos: AdjuntosFicha | null | undefined,
  formulario?: FormularioInscripcion | null,
): boolean {
  if (!adjunto.pregunta) return false;
  if (formulario) return formulario.faltantes.some((f) => f.etiqueta === adjunto.pregunta);
  return adjuntos?.[adjunto.clave] === false;
}

export function calcularCompletitud(
  seccion: PiezasSeccion,
  ficha: FichaAspirante | null,
  adjuntos?: AdjuntosFicha | null,
  formulario?: FormularioInscripcion | null,
): Completitud {
  const f: FichaAspirante = ficha ?? {};
  let total = 0;
  let completos = 0;
  const faltantes: Faltante[] = [];

  for (const sub of seccion.subsecciones) {
    if (!evaluarPredicado(sub.visible, f, undefined, true)) continue;
    const campos = seccion.campos.filter((c) => c.subseccion === sub.clave && !!c.pregunta);

    if (sub.repetible) {
      const rep = sub.repetible;
      const listaFicha = leerRuta(f, rep.ruta);
      const items = Array.isArray(listaFicha) ? (listaFicha as Record<string, unknown>[]) : [];
      const n = cantidadItems(sub, f);
      for (let i = 0; i < n; i++) {
        const item = (items[i] ?? {}) as Record<string, unknown>;
        const ctx = { item, indice: i };
        for (const campo of campos) {
          if (!evaluarPredicado(campo.visible, f, ctx, true) || !evaluarPredicado(campo.cuentaSi, f, ctx, true)) continue;
          total++;
          if (!faltanteEn(campo, f, ctx)) completos++;
          else faltantes.push({
            clave: `${rep.ruta}.${i}.${campo.clave}`,
            etiqueta: `${rep.etiquetaItem} ${i + 1}: ${campo.etiqueta}`,
            pregunta: preguntaDe(campo, i) ?? campo.etiqueta,
            subseccion: sub.clave,
            indice: i,
          });
        }
      }
      continue;
    }

    for (const campo of campos) {
      if (!evaluarPredicado(campo.visible, f, undefined, true) || !evaluarPredicado(campo.cuentaSi, f, undefined, true)) continue;
      total++;
      if (!faltanteEn(campo, f)) completos++;
      else faltantes.push({
        clave: campo.clave,
        etiqueta: campo.etiqueta,
        pregunta: preguntaDe(campo) ?? campo.etiqueta,
        subseccion: sub.clave,
        indice: null,
      });
    }
  }

  for (const adj of seccion.adjuntos ?? []) {
    if (!adj.pregunta) continue;
    total++;
    if (!adjuntoFaltante(adj, adjuntos, formulario)) completos++;
    else faltantes.push({ clave: `adjunto:${adj.clave}`, etiqueta: adj.etiqueta, pregunta: adj.pregunta, subseccion: '', indice: null });
  }

  return { completos, total, faltantes };
}

/** 0..100 (100 si no hay nada que contar); nunca 100 si falta algo (como InscripcionCampos.pct). */
export function porcentaje(c: Pick<Completitud, 'completos' | 'total'>): number {
  if (c.total === 0) return 100;
  const p = Math.round((100 * c.completos) / c.total);
  return c.completos < c.total ? Math.min(p, 99) : p;
}
