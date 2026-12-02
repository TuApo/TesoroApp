import { sha256Hex } from '../sync.util';

/** Entidad local de las escrituras pendientes: solo existe en el overlay, el servidor no la baja. */
export const ENTIDAD_PENDIENTE = 'pendiente_contratacion';

export const MSG_REQUIERE_RED_CONTRATO =
  'Sin conexión: los datos sueltos del contrato no se pueden guardar para después. Se envían con «Contratar» o cuando vuelva la red.';
export const MSG_REQUIERE_RED_FORZADA =
  'Sin conexión: «Modificar de todas formas» necesita validarse en línea. Reintenta con red.';
export const MSG_REQUIERE_RED_DOCUMENTO = 'Sin conexión: falta el número de documento de la persona.';

export type Clasificacion = { tipo: string; requiereRed?: undefined } | { tipo?: undefined; requiereRed: string };

/**
 * Elige el comando de `/sync/ops/{tipo}` para un guardado del pipeline. El servidor ignora en
 * silencio lo que no cabe en cada comando (`modificacion_forzada`, y `contrato`/`contrato_detalle`
 * fuera de `hr.contratar`), y `hr.contratar` fuerza contratado=true: mandar por ahí un retiro o un
 * carné contrataría a la persona. Lo que no cabe se niega aquí; decir «guardado» sería un éxito falso (I2).
 */
export function clasificarProceso(b: Record<string, any>): Clasificacion {
  if (!String(b?.['numero_documento'] ?? '').trim()) return { requiereRed: MSG_REQUIERE_RED_DOCUMENTO };
  if (b['modificacion_forzada']) return { requiereRed: MSG_REQUIERE_RED_FORZADA };
  if (b['contratado'] === true) return { tipo: 'hr.contratar' };
  if ('contrato' in b || 'contrato_detalle' in b) return { requiereRed: MSG_REQUIERE_RED_CONTRATO };
  if ('publicacion' in b) return { tipo: 'hr.remision' };
  if ('examen_medico' in b) return { tipo: 'hr.examen.registrar' };
  return { tipo: 'hr.proceso.actualizar' };
}

export function clasificarCandidato(b: Record<string, any>): Clasificacion {
  if (!String(b?.['numero_documento'] ?? '').trim()) return { requiereRed: MSG_REQUIERE_RED_DOCUMENTO };
  if (b['modificacion_forzada']) return { requiereRed: MSG_REQUIERE_RED_FORZADA };
  return { tipo: b['entrevistas'] ? 'hr.entrevista.guardar' : 'hr.candidato.upsert' };
}

/**
 * Mismo id para todo lo de una persona en cualquier momento y sin guardar nada: el motor manda un
 * caso en orden y de a una, así que la ficha llega antes que la huella que la necesita.
 */
export async function casoIdDeDocumento(documento: string): Promise<string> {
  const h = await sha256Hex(new TextEncoder().encode(`caso|${String(documento).trim()}`));
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export interface PendienteContratacion {
  tipo: string;
  numero_documento: string;
  proceso_id?: number | string | null;
  cambios: Record<string, any>;
}

const FUERA_DE_FUSION = new Set(['numero_documento', 'proceso_id', 'entrevistas', 'proceso']);

function sinNulos(o: Record<string, any>, fuera: Set<string>): Record<string, any> {
  return Object.fromEntries(Object.entries(o ?? {}).filter(([k, v]) => v != null && !k.startsWith('_') && !fuera.has(k)));
}

const fueraProceso = new Set(['ficha']);

/** Lo que la pantalla espera de `by-document?full=1`, armado con lo que bajó el motor. */
function candidatoDesdeFilas(fichas: any[], procesos: any[]): any | null {
  const ficha = fichas[0] ?? procesos[0]?.ficha;
  if (!ficha) return null;
  const orden = [...procesos].sort((a, b) => Number(b.id) - Number(a.id));
  return {
    ...sinNulos(ficha, new Set()),
    entrevistas: orden.map(p => ({ id: p.entrevista_id, proceso: sinNulos(p, fueraProceso) })),
  };
}

/**
 * Almacén local primero, caché como respaldo. La respuesta en caché trae la forma completa de la
 * pantalla y la fila del motor son las columnas crudas, así que si están las dos, la caché pone la
 * forma y el almacén pisa los campos del proceso. Al final van las escrituras que aún no subieron.
 */
export function fusionarCandidato(
  cache: any | null, fichas: any[], procesos: any[], pendientes: PendienteContratacion[],
): any | null {
  let c = cache ?? candidatoDesdeFilas(fichas, procesos);
  if (!c) {
    const alta = pendientes.find(p => p.tipo === 'hr.candidato.upsert' || p.tipo === 'hr.entrevista.guardar');
    if (!alta) return null;
    c = { numero_documento: alta.numero_documento, entrevistas: [] };
  }
  let entrevistas: any[] = [...(c.entrevistas ?? [])];
  const local = new Map(procesos.map(p => [String(p.id), p]));
  if (cache) {
    entrevistas = entrevistas.map(e => {
      const fila = e?.proceso?.id != null ? local.get(String(e.proceso.id)) : undefined;
      return fila ? { ...e, proceso: { ...e.proceso, ...sinNulos(fila, fueraProceso) } } : e;
    });
  }
  let base = { ...c };
  for (const p of pendientes) {
    if (p.tipo === 'hr.candidato.upsert' || p.tipo === 'hr.entrevista.guardar') {
      base = { ...base, ...sinNulos(p.cambios, FUERA_DE_FUSION) };
      const nueva = Array.isArray(p.cambios['entrevistas']) ? p.cambios['entrevistas'][0] : p.cambios['entrevistas'];
      if (nueva && !entrevistas.length) entrevistas = [{ ...nueva }];
      else if (nueva) entrevistas[0] = { ...entrevistas[0], ...sinNulos(nueva, FUERA_DE_FUSION) };
      if (p.cambios['proceso'] && entrevistas.length) {
        entrevistas[0] = { ...entrevistas[0], proceso: { ...entrevistas[0].proceso, ...sinNulos(p.cambios['proceso'], new Set()) } };
      }
      continue;
    }
    let i = p.proceso_id != null ? entrevistas.findIndex(e => String(e?.proceso?.id) === String(p.proceso_id)) : -1;
    if (i < 0) i = entrevistas.findIndex(e => !!e?.proceso);
    if (i < 0) {
      if (!entrevistas.length) entrevistas = [{}];
      i = 0;
    }
    const proc = entrevistas[i].proceso ?? {};
    const cambios = sinNulos(p.cambios, FUERA_DE_FUSION);
    const examen = cambios['examen_medico'] ? { examen_medico: { ...proc.examen_medico, ...cambios['examen_medico'] } } : {};
    entrevistas[i] = { ...entrevistas[i], proceso: { ...proc, ...cambios, ...examen } };
  }
  return { ...base, entrevistas };
}
