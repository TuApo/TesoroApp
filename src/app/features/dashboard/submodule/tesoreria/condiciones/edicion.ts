import type {
  BonoTope, CampoCondicion, LimitesCondiciones, PestanaCondiciones, Propuesta, TramoTope, ValorCampo,
} from './servicios/condiciones-api';

/**
 * Edición de las condiciones en pantalla, como funciones puras (fáciles de probar):
 *  - la escalera se edita por el «hasta» de cada tramo y el «desde» del siguiente se deriva solo,
 *    así nunca quedan huecos ni solapes por un descuido al teclear;
 *  - la propuesta que viaja al servidor lleva SOLO lo que cambió (`codigo`+`valor` de cada campo, y la
 *    escalera completa si se tocó), tal como lo acordó el backend;
 *  - las comprobaciones de aquí son ayudas inmediatas junto al campo: el que valida de verdad es el
 *    servidor (`/condiciones/revisar` y el `PUT`), y su respuesta es la que bloquea el guardado.
 */

export function clonar<T>(valor: T): T {
  return valor === undefined ? valor : JSON.parse(JSON.stringify(valor));
}

function igual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

// ── Escalera ─────────────────────────────────────────────────────────────────────────────────────

/** Deja los tramos contiguos: el primero conserva su «desde», cada uno empieza el día después del anterior y el último queda abierto. */
export function rederivar(tramos: TramoTope[]): TramoTope[] {
  const salida = tramos.map(t => ({ ...t }));
  for (let i = 1; i < salida.length; i++) {
    const previo = salida[i - 1].hasta_dias;
    salida[i].desde_dias = previo === null || previo === undefined ? salida[i - 1].desde_dias + 1 : previo + 1;
  }
  if (salida.length) salida[salida.length - 1].hasta_dias = null;
  return salida;
}

export function cambiarHasta(tramos: TramoTope[], indice: number, hasta: number | null): TramoTope[] {
  if (indice < 0 || indice >= tramos.length - 1) return tramos; // el último siempre queda abierto
  const salida = tramos.map((t, i) => (i === indice ? { ...t, hasta_dias: hasta } : { ...t }));
  return rederivar(salida);
}

export function cambiarTope(tramos: TramoTope[], indice: number, tope: number | null): TramoTope[] {
  return tramos.map((t, i) => (i === indice ? { ...t, tope: tope ?? 0 } : { ...t }));
}

/**
 * Agrega un tramo partiendo el último («del día X en adelante»): el nuevo va del día X a X+14 con el
 * mismo tope, y el último pasa a empezar después. La persona ajusta luego los números.
 */
export function agregarTramo(tramos: TramoTope[]): TramoTope[] {
  if (!tramos.length) return [{ desde_dias: 0, hasta_dias: null, tope: 0 }];
  const ultimo = tramos[tramos.length - 1];
  const nuevo: TramoTope = { desde_dias: ultimo.desde_dias, hasta_dias: ultimo.desde_dias + 14, tope: ultimo.tope };
  return rederivar([...tramos.slice(0, -1).map(t => ({ ...t })), nuevo, { ...ultimo }]);
}

/** Quita un tramo; el siguiente empieza donde empezaba el quitado. Siempre queda al menos uno. */
export function quitarTramo(tramos: TramoTope[], indice: number): TramoTope[] {
  if (tramos.length <= 1 || indice < 0 || indice >= tramos.length) return tramos;
  const quitado = tramos[indice];
  const salida = tramos.filter((_, i) => i !== indice).map(t => ({ ...t }));
  if (indice === 0) salida[0].desde_dias = quitado.desde_dias;
  return rederivar(salida);
}

/** «0 días», «1–7 días», «61+ días». */
export function etiquetaTramo(t: TramoTope): string {
  if (t.hasta_dias === null || t.hasta_dias === undefined) return `${t.desde_dias}+ días`;
  if (t.desde_dias === t.hasta_dias) return t.desde_dias === 1 ? '1 día' : `${t.desde_dias} días`;
  return `${t.desde_dias}–${t.hasta_dias} días`;
}

/** Tope vigente para un número de días en una escalera (para la barra «Antes»). */
export function topeEnDia(tramos: TramoTope[] | null | undefined, dias: number): number | null {
  for (const t of tramos ?? []) {
    if (dias >= t.desde_dias && (t.hasta_dias === null || dias <= t.hasta_dias)) return t.tope;
  }
  return null;
}

/**
 * Bono que se SUMA al tope de un tramo para quien atiende con ese rol (solo para dibujar la barra
 * «Bono»; la cifra exacta de una persona la da el simulador del servidor).
 */
export function bonoEnDia(bonos: BonoTope[] | null | undefined, rol: string, dias: number): number {
  const activos = (bonos ?? []).filter(b => b.activo && enRango(b, dias));
  const deRol = rol ? activos.filter(b => b.tipo_sujeto === 'ROL' && (b.sujeto ?? '') === rol) : [];
  const anulados = new Set(deRol.map(b => (b.excluye ?? '').trim()).filter(Boolean));
  const generales = activos.filter(b => b.tipo_sujeto === 'TODOS' && !anulados.has(b.nombre));
  return [...deRol, ...generales].reduce((s, b) => s + (Number(b.valor) || 0), 0);
}

function enRango(b: BonoTope, dias: number): boolean {
  return (b.min_dias === null || b.min_dias === undefined || dias >= b.min_dias)
    && (b.max_dias === null || b.max_dias === undefined || dias <= b.max_dias);
}

export interface ProblemaTramo {
  indice: number;
  campo: 'hasta' | 'tope';
  mensaje: string;
}

/** Ayudas inmediatas junto a cada fila (el servidor valida igual al revisar y al guardar). */
export function problemasDeTramos(tramos: TramoTope[], limites: LimitesCondiciones | null | undefined): ProblemaTramo[] {
  const salida: ProblemaTramo[] = [];
  const multiplo = Number(limites?.multiplo) || 0;
  const maximo = Number(limites?.monto_maximo_absoluto) || 0;
  tramos.forEach((t, i) => {
    const ultimo = i === tramos.length - 1;
    if (!ultimo) {
      if (t.hasta_dias === null || t.hasta_dias === undefined || !Number.isFinite(t.hasta_dias)) {
        salida.push({ indice: i, campo: 'hasta', mensaje: 'Escribe hasta qué día va este tramo.' });
      } else if (t.hasta_dias < t.desde_dias) {
        salida.push({ indice: i, campo: 'hasta', mensaje: `Debe ser el día ${t.desde_dias} o después.` });
      }
    }
    if (!Number.isFinite(t.tope) || t.tope < 0) {
      salida.push({ indice: i, campo: 'tope', mensaje: 'El tope no puede ser negativo.' });
    } else if (multiplo > 0 && t.tope % multiplo !== 0) {
      salida.push({ indice: i, campo: 'tope', mensaje: `Debe ser múltiplo de $ ${multiplo.toLocaleString('es-CO')}.` });
    } else if (maximo > 0 && t.tope > maximo) {
      salida.push({ indice: i, campo: 'tope', mensaje: `Supera el tope duro de seguridad ($ ${maximo.toLocaleString('es-CO')}).` });
    }
  });
  return salida;
}

// ── Campos ───────────────────────────────────────────────────────────────────────────────────────

export function cambiarCampo(pestanas: PestanaCondiciones[], clave: string, codigo: string, valor: ValorCampo): PestanaCondiciones[] {
  return pestanas.map(p => p.clave !== clave ? p : {
    ...p,
    campos: p.campos.map(c => (c.codigo === codigo ? { ...c, valor: clonar(valor) } : c)),
  });
}

export function cambiarEscalera(
  pestanas: PestanaCondiciones[], clave: string, cambio: { tramos?: TramoTope[]; bonos?: BonoTope[] },
): PestanaCondiciones[] {
  return pestanas.map(p => p.clave !== clave || !p.escalera ? p : {
    ...p,
    escalera: { ...p.escalera, tramos: cambio.tramos ?? p.escalera.tramos, bonos: cambio.bonos ?? p.escalera.bonos },
  });
}

/** `true` si el campo cambió respecto al original. */
export function campoCambiado(original: CampoCondicion | undefined, actual: CampoCondicion): boolean {
  return !igual(original?.valor, actual.valor);
}

// ── Propuesta y cambios ──────────────────────────────────────────────────────────────────────────

/** Lo que viaja al servidor: solo lo cambiado. `null` si no hay ningún cambio. */
export function propuestaDe(original: PestanaCondiciones[], borrador: PestanaCondiciones[]): Propuesta | null {
  const pestanas: Propuesta['pestanas'] = [];
  for (const actual of borrador) {
    const antes = original.find(p => p.clave === actual.clave);
    const entrada: Propuesta['pestanas'][number] = { clave: actual.clave };
    let cambio = false;
    if (actual.escalera && (!antes?.escalera
      || !igual(antes.escalera.tramos, actual.escalera.tramos) || !igual(antes.escalera.bonos, actual.escalera.bonos))) {
      entrada.escalera = { tramos: clonar(actual.escalera.tramos), bonos: clonar(actual.escalera.bonos) };
      cambio = true;
    }
    const campos = actual.campos
      .filter(c => campoCambiado(antes?.campos.find(x => x.codigo === c.codigo), c))
      .map(c => ({ codigo: c.codigo, valor: clonar(c.valor) }));
    if (campos.length) {
      entrada.campos = campos;
      cambio = true;
    }
    if (cambio) pestanas.push(entrada);
  }
  return pestanas.length ? { pestanas } : null;
}

/** Cuántas cosas cambió la persona (un tramo, un bono o un campo cuentan uno). */
export function contarCambios(original: PestanaCondiciones[], borrador: PestanaCondiciones[]): number {
  let n = 0;
  for (const actual of borrador) {
    const antes = original.find(p => p.clave === actual.clave);
    if (actual.escalera) {
      const tA = antes?.escalera?.tramos ?? [];
      const tB = actual.escalera.tramos;
      for (let i = 0; i < Math.max(tA.length, tB.length); i++) if (!igual(tA[i], tB[i])) n++;
      const bA = antes?.escalera?.bonos ?? [];
      const bB = actual.escalera.bonos;
      for (let i = 0; i < Math.max(bA.length, bB.length); i++) if (!igual(bA[i], bB[i])) n++;
    }
    for (const c of actual.campos) if (campoCambiado(antes?.campos.find(x => x.codigo === c.codigo), c)) n++;
  }
  return n;
}

/** Aplica una propuesta (p. ej. la del escritorio) sobre las condiciones de la pantalla. */
export function aplicarPropuesta(pestanas: PestanaCondiciones[], propuesta: Propuesta | null | undefined): PestanaCondiciones[] {
  let salida = clonar(pestanas);
  for (const p of propuesta?.pestanas ?? []) {
    if (p.escalera) salida = cambiarEscalera(salida, p.clave, { tramos: rederivar(p.escalera.tramos ?? []), bonos: p.escalera.bonos ?? [] });
    for (const c of p.campos ?? []) salida = cambiarCampo(salida, p.clave, c.codigo, c.valor);
  }
  return salida;
}

/** Texto legible de un valor de condición (para «Lo que cambia» y el historial). */
export function textoValor(valor: unknown, tipo?: string | null): string {
  if (valor === null || valor === undefined || valor === '') return '—';
  if (typeof valor === 'boolean') return valor ? 'Sí' : 'No';
  if (Array.isArray(valor)) {
    if (!valor.length) return 'Ninguno';
    if (typeof valor[0] === 'object' && valor[0] && 'cuenta' in (valor[0] as object)) {
      const marcadas = (valor as Array<{ etiqueta?: string; cuenta?: boolean }>).filter(v => v.cuenta).map(v => v.etiqueta ?? '');
      return marcadas.length ? marcadas.join(', ') : 'Ninguno';
    }
    if (tipo === 'MESES' || valor.every(v => typeof v === 'number' && v >= 1 && v <= 12)) {
      return (valor as number[]).map(m => MESES_CORTOS[m - 1] ?? String(m)).join(', ');
    }
    return valor.map(v => String(v)).join(', ');
  }
  if (typeof valor === 'number') {
    return tipo === 'DINERO' || valor >= 1000 ? `$ ${Math.round(valor).toLocaleString('es-CO')}` : String(valor);
  }
  if (typeof valor === 'object') return JSON.stringify(valor);
  return String(valor);
}

export const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
