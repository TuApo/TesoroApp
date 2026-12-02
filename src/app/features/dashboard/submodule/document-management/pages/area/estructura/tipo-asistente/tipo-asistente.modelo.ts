/**
 * Lógica del asistente de tipos documentales (2026-10-21), sin Angular para poder probarla sola:
 * qué fuentes hay, cómo se describe cada una, dónde puede ir un tipo y qué
 * pantallas de TuApo se pueden elegir como origen.
 */
import type { ModuloAccesible } from '@/app/core/services/permissions.service';
import { DocumentTypeNode, FuenteTipo, TipoFuente } from '../estructura.service';

export interface InfoFuente {
  tipo: TipoFuente;
  titulo: string;
  icono: string;
  /** Una línea: qué quiere decir elegirla. */
  ayuda: string;
}

/** Las fuentes que se ofrecen al crear un tipo de documento (CARPETA no: esa la pone la clase). */
export const FUENTES: readonly InfoFuente[] = [
  { tipo: 'MODULO', titulo: 'Un proceso de TuApo', icono: 'hub',
    ayuda: 'Lo guarda una pantalla o proceso de TuApo: un reporte, una novedad, la contratación…' },
  { tipo: 'FORMULARIO', titulo: 'Un formulario', icono: 'dynamic_form',
    ayuda: 'Llega adjunto en un formulario dinámico que llena el personal o un tercero.' },
  { tipo: 'PERIODICO', titulo: 'Generación periódica', icono: 'event_repeat',
    ayuda: 'Se produce cada cierto tiempo o bajo pedido: informes, cortes, capturas.' },
  { tipo: 'CARGUE', titulo: 'Cargue documental', icono: 'upload_file',
    ayuda: 'Alguien lo sube a mano en Gestión Documental (Cargue Documentos).' },
  { tipo: 'FORANEO', titulo: 'Un sistema externo', icono: 'cloud_sync',
    ayuda: 'Viene de afuera de TuApo: correo, la plataforma de un cliente, una entidad…' },
];

const INFO_CARPETA: InfoFuente = { tipo: 'CARPETA', titulo: 'Carpeta', icono: 'folder', ayuda: 'Agrupa otros tipos; no recibe archivos.' };

export function infoFuente(tipo: TipoFuente | null | undefined): InfoFuente | null {
  if (!tipo) return null;
  return tipo === 'CARPETA' ? INFO_CARPETA : FUENTES.find(f => f.tipo === tipo) ?? null;
}

export const FRECUENCIAS: readonly { valor: NonNullable<FuenteTipo['frecuencia']>; texto: string }[] = [
  { valor: 'DIARIA', texto: 'Cada día' },
  { valor: 'SEMANAL', texto: 'Cada semana' },
  { valor: 'QUINCENAL', texto: 'Cada quince días' },
  { valor: 'MENSUAL', texto: 'Cada mes' },
  { valor: 'TRIMESTRAL', texto: 'Cada trimestre' },
  { valor: 'SEMESTRAL', texto: 'Cada semestre' },
  { valor: 'ANUAL', texto: 'Cada año' },
  { valor: 'BAJO_DEMANDA', texto: 'Cuando alguien lo pide' },
];

/** Formulario «todos»: lo de cualquier formulario. */
export const TODOS_LOS_FORMULARIOS = '*';

/** Una carpeta agrupa: tiene subtipos o se creó como carpeta (aún vacía). */
export function esCarpeta(n: Pick<DocumentTypeNode, 'subtypes' | 'fuente'>): boolean {
  return (n.subtypes?.length ?? 0) > 0 || n.fuente?.tipo === 'CARPETA';
}

/** La frase que se muestra en la ficha y en la lista: de dónde llega lo que se guarda aquí. */
export function describirFuente(f: FuenteTipo | null | undefined): string {
  if (!f) return '';
  switch (f.tipo) {
    case 'MODULO': return f.modulo || 'Un proceso de TuApo';
    case 'FORMULARIO':
      return f.formularioId === TODOS_LOS_FORMULARIOS || !f.formularioNombre
        ? 'Formularios' : `Formulario «${f.formularioNombre}»`;
    case 'PERIODICO': {
      const cada = FRECUENCIAS.find(x => x.valor === f.frecuencia)?.texto ?? '';
      return [f.modulo, cada.toLowerCase()].filter(Boolean).join(' · ') || 'Generación periódica';
    }
    case 'CARGUE': return f.modulo || 'Gestión Documental › Cargue Documentos';
    case 'FORANEO': return f.sistema ? `Desde ${f.sistema}` : 'Un sistema externo';
    case 'CARPETA': return 'Carpeta';
  }
}

export interface Ubicacion {
  /** null = en la raíz del contexto. */
  id: number | null;
  etiqueta: string;
  nivel: number;
}

/**
 * Dónde puede ir un tipo nuevo: en la raíz o dentro de una carpeta. Un tipo de documento
 * (hoja) no recibe subtipos, así que no se ofrece; las carpetas van con su camino completo.
 */
export function ubicaciones(raices: DocumentTypeNode[], contexto: string): Ubicacion[] {
  const out: Ubicacion[] = [{ id: null, etiqueta: `${contexto} (raíz)`, nivel: 0 }];
  const bajar = (ns: DocumentTypeNode[], camino: string[]) => {
    for (const n of [...ns].sort((a, b) => a.name.localeCompare(b.name, 'es'))) {
      if (!esCarpeta(n)) continue;
      const ruta = [...camino, n.name];
      out.push({ id: n.id, etiqueta: ruta.join(' › '), nivel: ruta.length });
      bajar(n.subtypes ?? [], ruta);
    }
  };
  bajar(raices, []);
  return out;
}

export interface Pantalla {
  etiqueta: string;
  ruta: string;
}

/** Las pantallas del menú de quien configura (nada escrito en el código), con su camino «Módulo › Pantalla». */
export function pantallasDelMenu(modulos: readonly Pick<ModuloAccesible, 'nombre' | 'ruta' | 'padres'>[]): Pantalla[] {
  return modulos
    .filter(m => m.ruta.startsWith('/'))
    .map(m => ({ etiqueta: [...m.padres, m.nombre].join(' › '), ruta: m.ruta }))
    .sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, 'es'));
}

/** Busca sin tildes ni mayúsculas. */
export function filtrarPantallas(pantallas: Pantalla[], texto: string): Pantalla[] {
  const n = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const q = n(texto ?? '').trim();
  return q ? pantallas.filter(p => n(p.etiqueta).includes(q) || p.ruta.toLowerCase().includes(q)) : pantallas;
}

/** Fuentes de los tipos que cuelgan de una carpeta, agrupadas para la ficha. */
export function fuentesDeCarpeta(n: DocumentTypeNode): { texto: string; tipo: TipoFuente | null; cuantos: number }[] {
  const cuenta = new Map<string, { texto: string; tipo: TipoFuente | null; cuantos: number }>();
  const bajar = (ns: DocumentTypeNode[]) => ns.forEach(h => {
    if ((h.subtypes?.length ?? 0) > 0) { bajar(h.subtypes); return; }
    if (h.fuente?.tipo === 'CARPETA') return;
    const texto = h.fuente ? describirFuente(h.fuente) : 'Sin fuente definida';
    const actual = cuenta.get(texto) ?? { texto, tipo: h.fuente?.tipo ?? null, cuantos: 0 };
    actual.cuantos++;
    cuenta.set(texto, actual);
  });
  bajar(n.subtypes ?? []);
  return [...cuenta.values()].sort((a, b) => b.cuantos - a.cuantos);
}
