import { DocumentTypeNode } from '../estructura.service';
import {
  ALTO_PISO, Camara, ID_CONTEXTO, buscar, camino, disponer, distancia, distanciaParaVer, margenes, mezclar, podar, proyectar, resumir,
} from './jerarquia-3d.layout';

function tipo(id: number, name: string, subtypes: DocumentTypeNode[] = [], estado = true, parent_id: number | null = null): DocumentTypeNode {
  return { id, code: `T${id}`, name, parent_id, estado, subtypes };
}

/** Como el de la captura: una raíz suelta y «Reportes» con doce reportes. */
function arbolReportes(): DocumentTypeNode[] {
  const reportes = Array.from({ length: 12 }, (_, i) => tipo(100 + i, `Reporte ${i + 1}`, [], i !== 3, 2));
  return [
    tipo(1, 'Soporte de Novedad'),
    tipo(2, 'Reportes', reportes),
    tipo(3, 'Contratos', [tipo(30, 'Laborales', [tipo(300, 'Término fijo'), tipo(301, 'Obra o labor')]), tipo(31, 'Comerciales')]),
  ];
}

describe('jerarquia-3d.layout', () => {
  it('pone cada subtipo un piso por debajo de su padre y cuelga las raíces del contexto', () => {
    const d = disponer(arbolReportes(), 'TuApo');
    expect(d.nodos.get(ID_CONTEXTO)!.nombre).toBe('TuApo');
    expect(d.nodos.get(ID_CONTEXTO)!.hijos).toEqual([1, 2, 3]);
    expect(d.nodos.get(ID_CONTEXTO)!.descendientes).toBe(19);
    for (const [a, b] of d.aristas) {
      expect(d.nodos.get(a)!.y - d.nodos.get(b)!.y).toBeCloseTo(ALTO_PISO, 6);
    }
    expect(d.nodos.get(300)!.nivel).toBe(3);
    expect(d.nodos.get(2)!.descendientes).toBe(12);
  });

  it('no monta un tipo encima de otro (en ningún piso)', () => {
    const d = disponer(arbolReportes(), 'X');
    const lista = [...d.nodos.values()];
    for (let i = 0; i < lista.length; i++) {
      for (let j = i + 1; j < lista.length; j++) {
        if (lista[i].nivel !== lista[j].nivel) continue;
        expect(distancia(lista[i], lista[j])).withContext(`${lista[i].nombre} / ${lista[j].nombre}`).toBeGreaterThan(1.5);
      }
    }
  });

  it('la esfera de encuadre contiene todo el árbol', () => {
    const d = disponer(arbolReportes(), 'X');
    for (const n of d.nodos.values()) expect(distancia(n, d.centro)).toBeLessThanOrEqual(d.radio);
  });

  it('proyecta el objetivo de la cámara al centro y lo lejano más pequeño', () => {
    const cam: Camara = { objetivo: { x: 1, y: 2, z: 3 }, giro: 0.7, inclinacion: -0.4, distancia: 20 };
    const centro = proyectar({ x: 1, y: 2, z: 3 }, cam, 800, 600);
    expect(centro.x).toBeCloseTo(400, 6);
    expect(centro.y).toBeCloseTo(300, 6);
    expect(centro.escala).toBeCloseTo(1, 6);
    // Acercar la cámara agranda lo que se mira.
    expect(proyectar({ x: 1, y: 2, z: 3 }, { ...cam, distancia: 10 }, 800, 600).escala).toBeCloseTo(2, 6);

    const recta: Camara = { objetivo: { x: 0, y: 0, z: 0 }, giro: 0, inclinacion: 0, distancia: 20 };
    const cerca = proyectar({ x: 2, y: 0, z: -5 }, recta, 800, 600);
    const lejos = proyectar({ x: 2, y: 0, z: 5 }, recta, 800, 600);
    expect(cerca.escala).toBeGreaterThan(lejos.escala);
    expect(cerca.x - 400).toBeGreaterThan(lejos.x - 400);
    // Detrás de la cámara no se dibuja.
    expect(proyectar({ x: 0, y: 0, z: -30 }, recta, 800, 600).visible).toBeFalse();
  });

  it('el vuelo de la cámara empieza y termina donde debe y gira por el camino corto', () => {
    const a: Camara = { objetivo: { x: 0, y: 0, z: 0 }, giro: 3.0, inclinacion: -0.4, distancia: 30 };
    const b: Camara = { objetivo: { x: 10, y: -4, z: 2 }, giro: -3.0, inclinacion: -0.5, distancia: 10 };
    expect(mezclar(a, b, 0)).toEqual(a);
    const fin = mezclar(a, b, 1);
    expect(fin.objetivo).toEqual(b.objetivo);
    expect(fin.distancia).toBeCloseTo(10, 6);
    // De 3.0 a -3.0 el camino corto cruza π (≈0.28 rad), no da casi una vuelta entera.
    expect(Math.abs(fin.giro - a.giro)).toBeLessThan(0.5);
  });

  it('el encuadre general deja todo el árbol dentro del lienzo y aprovecha lo ancho', () => {
    const d = disponer(arbolReportes(), 'X');
    const [w, h] = [1100, 580];
    const nodos = [...d.nodos.values()];
    const cam: Camara = { objetivo: d.centro, giro: 0.8, inclinacion: -0.5, distancia: distanciaParaVer(nodos, d.centro, -0.5, [0.8], w, h) };
    for (const n of nodos) {
      const p = proyectar(n, cam, w, h);
      expect(p.x).withContext(n.nombre).toBeGreaterThan(0);
      expect(p.x).withContext(n.nombre).toBeLessThan(w);
      expect(p.y).withContext(n.nombre).toBeGreaterThan(0);
      expect(p.y).withContext(n.nombre).toBeLessThan(h);
    }
    // En un lienzo cuadrado del mismo alto nunca se puede estar más cerca (igual si lo que limita es el alto).
    expect(distanciaParaVer(nodos, d.centro, -0.5, [0.8], h, h)).toBeGreaterThanOrEqual(cam.distancia);
    // Y no se queda lejos de más: un 10 % más cerca ya se sale algo.
    const cerca = { ...cam, distancia: cam.distancia * 0.9 };
    const m = margenes(w, h);
    expect(nodos.some(n => { const p = proyectar(n, cerca, w, h); return p.x < m.x || p.x > w - m.x || p.y < m.y || p.y > h - m.y; })).toBeTrue();
  });

  it('camino desde la raíz real hasta el tipo', () => {
    const d = disponer(arbolReportes(), 'X');
    expect(camino(d.nodos, 300)).toEqual([3, 30, 300]);
    expect(camino(d.nodos, 1)).toEqual([1]);
  });

  it('busca por nombre o código sin importar tildes ni mayúsculas', () => {
    const arbol = arbolReportes();
    expect(buscar(arbol, 'termino').map(n => n.id)).toEqual([300]);
    expect(buscar(arbol, 'T31').map(n => n.id)).toEqual([31]);
    expect(buscar(arbol, '  ')).toEqual([]);
  });

  it('podar deja solo las ramas que llevan a lo encontrado, sin tocar el original', () => {
    const arbol = arbolReportes();
    const p = podar(arbol, 'obra');
    expect(p.map(n => n.id)).toEqual([3]);
    expect(p[0].subtypes.map(n => n.id)).toEqual([30]);
    expect(p[0].subtypes[0].subtypes.map(n => n.id)).toEqual([301]);
    expect(arbol[2].subtypes.length).toBe(2);
    // Una carpeta que coincide se muestra entera.
    expect(podar(arbol, 'reportes')[0].subtypes.length).toBe(12);
  });

  it('resume el árbol', () => {
    expect(resumir(arbolReportes())).toEqual({ total: 19, activos: 18, inactivos: 1, carpetas: 3, profundidad: 3 });
  });

  it('un árbol vacío no revienta', () => {
    const d = disponer([], 'Vacío');
    expect(d.nodos.size).toBe(1);
    expect(d.aristas).toEqual([]);
    expect(d.radio).toBeGreaterThan(0);
  });
});
