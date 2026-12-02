/**
 * Geometría del explorador 3D de la jerarquía documental, sin librerías: el árbol se dibuja como
 * un «árbol de conos» (cada carpeta abre a sus subtipos en un círculo, un piso más abajo) y una
 * cámara en órbita lo proyecta a la pantalla. Funciones puras para poder probarlas sin navegador.
 */
import { DocumentTypeNode } from '../estructura.service';

/** Separación vertical entre pisos (unidades del espacio 3D). */
export const ALTO_PISO = 4.2;
/** Lo que ocupa un nodo sin hijos alrededor de su centro. */
const MEDIA_HOJA = 1.15;
/** Aire entre ramas hermanas en el círculo. */
const AIRE = 0.35;

/** Id de la raíz virtual que reúne las raíces reales (el contexto: TuApo). */
export const ID_CONTEXTO = -1;

export interface Punto3D {
  x: number;
  y: number;
  z: number;
}

export interface Nodo3D extends Punto3D {
  id: number;
  nombre: string;
  activo: boolean;
  nivel: number;
  padreId: number | null;
  hijos: number[];
  /** Cuántos tipos cuelgan de él en total (no se cuenta a sí mismo). */
  descendientes: number;
  /** Radio de su rama en el espacio: sirve para encuadrarla al enfocarla. */
  alcance: number;
  nodo: DocumentTypeNode | null;
}

/**
 * Pintura opcional de un nodo, para quien usa el visor con su propio significado de colores (el
 * árbol documental pinta el estado de la clasificación). Sin ella el visor usa los colores por fuente.
 */
export interface AparienciaNodo {
  /** Relleno del punto. */
  color: string;
  /** Aro punteado morado: el tipo tiene muestras. */
  muestras: boolean;
  /** Punto rojo arriba a la derecha: cambiaría en el recorrido. */
  marca: boolean;
  /** Factor de tamaño del punto (1 = normal). */
  tamano: number;
  /** Texto corto junto al nombre (p. ej. cuántos documentos). */
  detalle?: string;
  /** Lo que se le suma a la etiqueta accesible. */
  descripcion?: string;
}

export interface Disposicion {
  nodos: Map<number, Nodo3D>;
  /** Pares [padre, hijo]. */
  aristas: [number, number][];
  /** Radio de una esfera que contiene todo el árbol, medido desde `centro`. */
  radio: number;
  centro: Punto3D;
}

/** Radio (en el plano) que necesita la rama de `n` para que sus subtipos no se monten. */
function medir(n: DocumentTypeNode, radios: Map<number, number>, extensiones: Map<number, number>): number {
  const hijos = n.subtypes ?? [];
  const ext = hijos.map(h => medir(h, radios, extensiones));
  const r = cono(ext);
  const e = hijos.length ? Math.max(MEDIA_HOJA, r + Math.max(...ext)) : MEDIA_HOJA;
  radios.set(n.id, r);
  extensiones.set(n.id, e);
  return e;
}

/** Radio del círculo donde caben ramas de esas extensiones (un solo hijo va justo debajo). */
function cono(ext: number[]): number {
  if (ext.length <= 1) return 0;
  const perimetro = ext.reduce((s, e) => s + 2 * e + AIRE, 0);
  // Con dos o tres ramas el perímetro subestima: que al menos se separen sus extensiones.
  return Math.max(perimetro / (2 * Math.PI), Math.max(...ext) * 1.05);
}

/**
 * Ubica cada tipo en el espacio. Las raíces cuelgan de una raíz virtual (`ID_CONTEXTO`) con el
 * nombre del contexto, para que todo el árbol sea una sola figura que se pueda girar.
 */
export function disponer(raices: DocumentTypeNode[], nombreContexto: string): Disposicion {
  const radios = new Map<number, number>();
  const extensiones = new Map<number, number>();
  const extRaices = raices.map(r => medir(r, radios, extensiones));
  const rContexto = cono(extRaices);

  const nodos = new Map<number, Nodo3D>();
  const aristas: [number, number][] = [];

  nodos.set(ID_CONTEXTO, {
    id: ID_CONTEXTO, nombre: nombreContexto, activo: true, nivel: 0, padreId: null,
    hijos: raices.map(r => r.id), descendientes: 0, alcance: rContexto + Math.max(MEDIA_HOJA, ...extRaices),
    x: 0, y: 0, z: 0, nodo: null,
  });

  const colocar = (n: DocumentTypeNode, p: Punto3D, nivel: number, padreId: number, angBase: number): number => {
    const hijos = n.subtypes ?? [];
    const r = radios.get(n.id) ?? 0;
    const ext = hijos.map(h => extensiones.get(h.id) ?? MEDIA_HOJA);
    let descendientes = 0;
    repartir(ext, angBase).forEach((ang, i) => {
      const h = hijos[i];
      const q = { x: p.x + r * Math.cos(ang), y: p.y - ALTO_PISO, z: p.z + r * Math.sin(ang) };
      aristas.push([n.id, h.id]);
      descendientes += 1 + colocar(h, q, nivel + 1, n.id, ang + Math.PI / 2);
    });
    nodos.set(n.id, {
      id: n.id, nombre: n.name, activo: n.estado !== false, nivel, padreId,
      hijos: hijos.map(h => h.id), descendientes, alcance: extensiones.get(n.id) ?? MEDIA_HOJA,
      x: p.x, y: p.y, z: p.z, nodo: n,
    });
    return descendientes;
  };

  let total = 0;
  repartir(extRaices, -Math.PI / 2).forEach((ang, i) => {
    const raiz = raices[i];
    const p = { x: rContexto * Math.cos(ang), y: -ALTO_PISO, z: rContexto * Math.sin(ang) };
    aristas.push([ID_CONTEXTO, raiz.id]);
    total += 1 + colocar(raiz, p, 1, ID_CONTEXTO, ang + Math.PI / 2);
  });
  nodos.get(ID_CONTEXTO)!.descendientes = total;

  // Centro y radio de la figura completa (para encuadrarla al abrir y al «ver todo»).
  let minY = 0;
  for (const n of nodos.values()) minY = Math.min(minY, n.y);
  const centro = { x: 0, y: minY / 2, z: 0 };
  let radio = 1;
  for (const n of nodos.values()) radio = Math.max(radio, distancia(n, centro) + MEDIA_HOJA);
  return { nodos, aristas, radio, centro };
}

/** Ángulos de cada rama: a cada una le toca una tajada proporcional a su tamaño. */
function repartir(ext: number[], base: number): number[] {
  if (ext.length === 0) return [];
  const pesos = ext.map(e => 2 * e + AIRE);
  const total = pesos.reduce((s, w) => s + w, 0);
  let acum = 0;
  return pesos.map(w => {
    const ang = base + ((acum + w / 2) / total) * 2 * Math.PI;
    acum += w;
    return ang;
  });
}

export function distancia(a: Punto3D, b: Punto3D): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Cámara en órbita alrededor de `objetivo`: giro horizontal, inclinación y distancia. */
export interface Camara {
  objetivo: Punto3D;
  giro: number;
  inclinacion: number;
  distancia: number;
}

/** A esta distancia de la cámara un tipo se dibuja a tamaño 1: acercarse lo agranda, alejarse lo achica. */
export const DISTANCIA_REFERENCIA = 20;

export interface Proyeccion {
  x: number;
  y: number;
  /** Factor de tamaño por perspectiva (1 = a `DISTANCIA_REFERENCIA` de la cámara). */
  escala: number;
  /** Profundidad en el eje de la cámara: más grande = más lejos. */
  prof: number;
  visible: boolean;
}

/** Campo de visión vertical de la cámara (radianes). */
export const FOV = (50 * Math.PI) / 180;

export function focal(ancho: number, alto: number): number {
  return Math.min(ancho, alto) / 2 / Math.tan(FOV / 2);
}

/** Lleva un punto del espacio a la pantalla (px, con origen arriba a la izquierda). */
export function proyectar(p: Punto3D, cam: Camara, ancho: number, alto: number): Proyeccion {
  const dx = p.x - cam.objetivo.x;
  const dy = p.y - cam.objetivo.y;
  const dz = p.z - cam.objetivo.z;
  // Giro alrededor del eje vertical y luego inclinación alrededor del eje horizontal.
  const cg = Math.cos(cam.giro), sg = Math.sin(cam.giro);
  const x1 = cg * dx - sg * dz;
  const z1 = sg * dx + cg * dz;
  const ci = Math.cos(cam.inclinacion), si = Math.sin(cam.inclinacion);
  const y2 = ci * dy - si * z1;
  const z2 = si * dy + ci * z1;
  const prof = z2 + cam.distancia;
  const f = focal(ancho, alto);
  if (prof < 0.5) return { x: 0, y: 0, escala: 0, prof, visible: false };
  const k = f / prof;
  return { x: ancho / 2 + x1 * k, y: alto / 2 - y2 * k, escala: DISTANCIA_REFERENCIA / prof, prof, visible: true };
}

/** Distancia de cámara para que una esfera de ese radio quepa en la pantalla con margen. */
export function distanciaParaEncuadrar(radio: number): number {
  return Math.max(6, (radio / Math.sin(FOV / 2)) * 1.08);
}

/**
 * Distancia de cámara más corta con la que esos puntos caben en el lienzo (con margen) en todos los
 * giros probados. Se busca midiendo, no estimando: el árbol no es simétrico y la perspectiva engaña.
 */
export function distanciaParaVer(
  puntos: Punto3D[], objetivo: Punto3D, inclinacion: number, giros: number[], ancho: number, alto: number,
  margen = margenes(ancho, alto),
): number {
  const cabe = (distancia: number) => giros.every(giro => puntos.every(p => {
    const q = proyectar(p, { objetivo, giro, inclinacion, distancia }, ancho, alto);
    return q.visible && q.x >= margen.x && q.x <= ancho - margen.x && q.y >= margen.y && q.y <= alto - margen.y;
  }));
  let lejos = 8;
  while (!cabe(lejos) && lejos < 4000) lejos *= 1.6;
  let cerca = 3;
  for (let i = 0; i < 24; i++) {
    const medio = (cerca + lejos) / 2;
    if (cabe(medio)) lejos = medio; else cerca = medio;
  }
  return Math.max(4, lejos);
}

/**
 * Aire alrededor del dibujo: en un celular no se puede gastar lo mismo que en un monitor. Arriba se
 * deja sitio a la ayuda del visor; a los lados, a los nombres (que salen a la derecha de cada punto).
 */
export function margenes(ancho: number, alto: number, nombres = 70): { x: number; y: number } {
  return { x: Math.min(nombres, ancho * (nombres > 100 ? 0.22 : 0.1)), y: Math.min(60, alto * 0.1) };
}

/** Giros para medir un encuadre que se va a girar: ocho vistas alrededor. */
export const GIROS_VUELTA = Array.from({ length: 8 }, (_, i) => (i / 8) * Math.PI * 2);

/** Interpolación suave entre dos cámaras (t de 0 a 1). El giro va por el camino corto. */
export function mezclar(a: Camara, b: Camara, t: number): Camara {
  const s = t * t * (3 - 2 * t);
  const l = (u: number, v: number) => u + (v - u) * s;
  let dg = b.giro - a.giro;
  dg = Math.atan2(Math.sin(dg), Math.cos(dg));
  return {
    objetivo: { x: l(a.objetivo.x, b.objetivo.x), y: l(a.objetivo.y, b.objetivo.y), z: l(a.objetivo.z, b.objetivo.z) },
    giro: a.giro + dg * s,
    inclinacion: l(a.inclinacion, b.inclinacion),
    distancia: l(a.distancia, b.distancia),
  };
}

/** Ids desde la raíz real hasta `id` (sin la raíz virtual). */
export function camino(nodos: Map<number, Nodo3D>, id: number): number[] {
  const ids: number[] = [];
  let actual = nodos.get(id);
  while (actual && actual.id !== ID_CONTEXTO) {
    ids.unshift(actual.id);
    actual = actual.padreId == null ? undefined : nodos.get(actual.padreId);
  }
  return ids;
}

/** Texto comparable: minúsculas y sin tildes. */
export function normalizar(t: string | null | undefined): string {
  return (t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** Nombre visible, nombre base (el que usan otros módulos) o código. */
function coincide(n: DocumentTypeNode, q: string): boolean {
  return normalizar(n.name).includes(q) || normalizar(n.code).includes(q) || normalizar(n.nombre_base).includes(q);
}

/** Tipos cuyo nombre o código contienen el texto buscado (sin tildes ni mayúsculas). */
export function buscar(raices: DocumentTypeNode[], texto: string): DocumentTypeNode[] {
  const q = normalizar(texto);
  if (!q) return [];
  const hallados: DocumentTypeNode[] = [];
  const recorrer = (ns: DocumentTypeNode[]) => ns.forEach(n => {
    if (coincide(n, q)) hallados.push(n);
    recorrer(n.subtypes ?? []);
  });
  recorrer(raices);
  return hallados;
}

export interface Resumen {
  total: number;
  activos: number;
  inactivos: number;
  carpetas: number;
  profundidad: number;
}

export function resumir(raices: DocumentTypeNode[]): Resumen {
  const r: Resumen = { total: 0, activos: 0, inactivos: 0, carpetas: 0, profundidad: 0 };
  const recorrer = (ns: DocumentTypeNode[], nivel: number) => ns.forEach(n => {
    r.total++;
    if (n.estado === false) r.inactivos++; else r.activos++;
    if (n.subtypes?.length) r.carpetas++;
    r.profundidad = Math.max(r.profundidad, nivel);
    recorrer(n.subtypes ?? [], nivel + 1);
  });
  recorrer(raices, 1);
  return r;
}

/** Busca un tipo por id en todo el árbol. */
export function hallar(raices: DocumentTypeNode[], id: number): DocumentTypeNode | null {
  for (const n of raices) {
    if (n.id === id) return n;
    const h = hallar(n.subtypes ?? [], id);
    if (h) return h;
  }
  return null;
}

/** Copia del árbol con solo las ramas que llevan a un tipo que coincide con la búsqueda. */
export function podar(raices: DocumentTypeNode[], texto: string): DocumentTypeNode[] {
  const q = normalizar(texto);
  if (!q) return raices;
  const filtrar = (ns: DocumentTypeNode[]): DocumentTypeNode[] => ns.flatMap(n => {
    const hay = coincide(n, q);
    const hijos = hay ? (n.subtypes ?? []) : filtrar(n.subtypes ?? []);
    return hay || hijos.length ? [{ ...n, subtypes: hijos }] : [];
  });
  return filtrar(raices);
}
