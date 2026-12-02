import { BucleDecorativo, Gama, MotivoParada, PARTICULAS_POR_GAMA, pixelRatioDecoracion } from '@/app/core/utils/gama-dispositivo';

import { crearGeometriaEstrella, crearMaterialLuces, crearTexturaBrillo, pixelesPorUnidad } from './escena-decorativa';
import { avanceDeLosReyes, ninoEnElPesebre } from './navidad-calendario';

type Tres = typeof import('three');
type Obj = import('three').Object3D;

export interface OpcionesBelen {
  canvas: HTMLCanvasElement;
  gama: Gama;
  fecha: Date;
  alRotular(texto: string): void;
  alDetener(motivo: MotivoParada): void;
}

export interface EscenaBelen {
  iniciar(): void;
  pausar(): void;
  activa(): boolean;
  girar(delta: number): void;
  siguienteFigura(): void;
  destruir(): void;
}

const FOV = 30;
const CAM_Z = 14;

const PALETA = {
  guadua: '#B9A35C', paja: '#A8843F', pajaOscura: '#6E5526', madera: '#6B4A2B',
  piel: '#C98A5E', pielOscura: '#7C4F33', barro: '#C2703D', crema: '#EFE3C8',
  manto: '#3F6EA8', tunica: '#E6D8BC', jose: '#8A5A2B', ruana: '#7A5A3A', sombrero: '#D9C89A',
  buey: '#8E6B4A', mula: '#6E6A66', oveja: '#EDE7D8', cara: '#3A2C24', oro: '#E8BC63',
  casa: '#E9E1CF', teja: '#B5582F', ventana: '#FFD98A',
  rey1: '#7B3FA0', rey2: '#B3202C', rey3: '#1F7A5A',
} as const;

/** Relieve del musgo: plano donde están el establo y el río, con lomas alrededor. */
function alturaTerreno(x: number, z: number): number {
  const lomas = Math.sin(x * 0.55 + 1.3) * Math.cos(z * 0.5) * 0.5 + Math.sin(x * 1.3 + z * 0.9) * 0.14;
  const fondo = Math.max(0, -z - 3.2) * 0.32;
  const lados = Math.max(0, Math.abs(x) - 5.5) * 0.2;
  const claro = Math.min(1, Math.max(0, (Math.hypot(x / 1.5, (z + 0.4) / 1.1) - 2.2) / 2.2));
  const lejosRio = Math.min(1, Math.abs(x - xRio(z)) / 1.5);
  return Math.max(0, (Math.max(0, lomas + 0.28) + fondo + lados) * claro * lejosRio);
}

function xRio(z: number): number {
  return -5 + Math.sin(z * 0.45 + 0.6) * 1.1;
}

export function crearEscenaBelen(THREE: Tres, o: OpcionesBelen): EscenaBelen {
  const { canvas, gama, fecha } = o;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: gama !== 'baja', alpha: true });
  const pr = gama === 'baja' ? 1 : pixelRatioDecoracion();
  renderer.setPixelRatio(pr);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.1, 60);
  const mirar = new THREE.Vector3(0, 2.05, 0);
  const mundo = new THREE.Group();
  scene.add(mundo);

  const desechables: { dispose(): void }[] = [];
  const guardar = <T extends { dispose(): void }>(x: T): T => { desechables.push(x); return x; };

  const materiales = new Map<string, import('three').MeshLambertMaterial>();
  const mate = (color: string) => {
    let m = materiales.get(color);
    if (!m) {
      m = guardar(new THREE.MeshLambertMaterial({ color, flatShading: true }));
      materiales.set(color, m);
    }
    return m;
  };
  const matVertices = guardar(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  const matSombra = guardar(new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.32, depthWrite: false }));

  const G = {
    cuerpo: guardar(new THREE.CylinderGeometry(0.2, 0.36, 1, 7)),
    cabeza: guardar(new THREE.IcosahedronGeometry(0.19, 1)),
    manto: guardar(new THREE.ConeGeometry(0.42, 1.2, 7)),
    cono: guardar(new THREE.ConeGeometry(0.5, 1, 6)),
    ala: guardar(new THREE.CylinderGeometry(0.36, 0.36, 0.04, 8)),
    corona: guardar(new THREE.CylinderGeometry(0.17, 0.14, 0.16, 6)),
    caja: guardar(new THREE.BoxGeometry(1, 1, 1)),
    pata: guardar(new THREE.CylinderGeometry(0.06, 0.05, 1, 5)),
    cana: guardar(new THREE.CylinderGeometry(1, 1, 1, 6)),
    bola: guardar(new THREE.IcosahedronGeometry(1, 0)),
    sombra: guardar(new THREE.CircleGeometry(1, 10)),
  };

  const malla = (geo: import('three').BufferGeometry, color: string, padre: Obj, px = 0, py = 0, pz = 0, sx = 1, sy = sx, sz = sx) => {
    const m = new THREE.Mesh(geo, mate(color));
    m.position.set(px, py, pz);
    m.scale.set(sx, sy, sz);
    padre.add(m);
    return m;
  };
  const sombraBajo = (padre: Obj, r: number) => {
    const s = new THREE.Mesh(G.sombra, matSombra);
    s.rotation.x = -Math.PI / 2;
    s.position.y = 0.03;
    s.scale.setScalar(r);
    padre.add(s);
  };

  const clicables: Obj[] = [];
  const figura = (nombre: string, detalle: string, x: number, z: number, rotY = 0) => {
    const g = new THREE.Group();
    g.position.set(x, alturaTerreno(x, z), z);
    g.rotation.y = rotY;
    g.userData = { nombre, detalle, baseY: g.position.y };
    mundo.add(g);
    clicables.push(g);
    return g;
  };

  // ── Musgo y montañas de papel ─────────────────────────────────────────
  const terreno = guardar(new THREE.PlaneGeometry(30, 18, 30, 18).toNonIndexed());
  terreno.rotateX(-Math.PI / 2);
  terreno.translate(0, 0, -2);
  {
    const p = terreno.getAttribute('position');
    const colores = new Float32Array(p.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i += 3) {
      for (let v = 0; v < 3; v++) p.setY(i + v, alturaTerreno(p.getX(i + v), p.getZ(i + v)));
      const tono = 0.28 + Math.random() * 0.12;
      c.setHSL(0.27 + Math.random() * 0.05, 0.42, tono * 0.7);
      for (let v = 0; v < 3; v++) c.toArray(colores, (i + v) * 3);
    }
    terreno.setAttribute('color', new THREE.BufferAttribute(colores, 3));
    terreno.computeVertexNormals();
  }
  mundo.add(new THREE.Mesh(terreno, matVertices));

  const cordillera = (puntos: [number, number][], z: number, color: string) => {
    const forma = new THREE.Shape(puntos.map(([x, y]) => new THREE.Vector2(x, y)));
    const m = new THREE.Mesh(guardar(new THREE.ExtrudeGeometry(forma, { depth: 0.3, bevelEnabled: false })), mate(color));
    m.position.z = z;
    mundo.add(m);
  };
  cordillera([[-16, -1], [-16, 3.2], [-12.4, 5.4], [-10, 3.7], [-7.2, 6.3], [-4.4, 3.9], [-1.5, 5.6], [1.4, 3.8], [4.2, 6.1], [7.2, 3.9], [10.5, 5.8], [13, 3.6], [16, 4.6], [16, -1]], -9.5, '#14362F');
  cordillera([[-16, -1], [-16, 2.4], [-13, 3.5], [-9.5, 2.3], [-6.5, 3.9], [-3, 2.4], [0.5, 3.4], [4, 2.2], [7.5, 3.8], [11, 2.4], [16, 3.3], [16, -1]], -7.6, '#1C4B3C');

  // ── Río de papel aluminio ─────────────────────────────────────────────
  {
    const filas = 26;
    const pos: number[] = [];
    const col: number[] = [];
    const punto = (z: number, lado: number): [number, number, number] => {
      const ancho = 0.45 + (z + 7) * 0.05;
      return [xRio(z) + lado * ancho + (Math.random() - 0.5) * 0.08, 0.06 + Math.random() * 0.03, z];
    };
    for (let f = 0; f < filas; f++) {
      const z0 = -7 + (f / filas) * 13;
      const z1 = -7 + ((f + 1) / filas) * 13;
      for (let s = 0; s < 2; s++) {
        const a = punto(z0, -1 + s), b = punto(z0, s), c = punto(z1, -1 + s), d = punto(z1, s);
        for (const tri of [[a, c, b], [b, c, d]]) {
          const brillo = 0.55 + Math.random() * 0.45;
          for (const v of tri) {
            pos.push(...v);
            col.push(0.72 * brillo, 0.82 * brillo, 0.95 * brillo);
          }
        }
      }
    }
    const g = guardar(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    mundo.add(new THREE.Mesh(g, matVertices));
  }

  // ── Mechones de musgo (instanciados) ──────────────────────────────────
  const totalMusgo = gama === 'alta' ? 150 : gama === 'media' ? 90 : 45;
  const musgo = guardar(new THREE.InstancedMesh(G.bola, mate('#FFFFFF'), totalMusgo));
  {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const c = new THREE.Color();
    let n = 0;
    let intentos = 0;
    while (n < totalMusgo && intentos++ < 4000) {
      const x = (Math.random() - 0.5) * 22;
      const z = -7 + Math.random() * 10;
      const dentroEstablo = Math.abs(x) < 3 && z > -2.2 && z < 2.6;
      const enRio = Math.abs(x - xRio(z)) < 1;
      if (dentroEstablo || enRio) continue;
      const s = 0.07 + Math.random() * 0.2;
      e.set(Math.random() * 3, Math.random() * 3, 0);
      m.compose(new THREE.Vector3(x, alturaTerreno(x, z) + s * 0.25, z), q.setFromEuler(e), new THREE.Vector3(s, s * 0.7, s));
      musgo.setMatrixAt(n, m);
      c.setHSL(0.24 + Math.random() * 0.08, 0.5, 0.2 + Math.random() * 0.14);
      musgo.setColorAt(n, c);
      n++;
    }
    musgo.count = n;
  }
  mundo.add(musgo);

  // ── Establo de guadua ─────────────────────────────────────────────────
  const canas: [import('three').Vector3, import('three').Vector3, number][] = [];
  const cana = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r = 0.075) =>
    canas.push([new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1), r]);
  for (const x of [-2.3, 2.3]) {
    cana(x, 0, 1.05, x, 2.5, 1.05, 0.1);
    cana(x, 0, -1.5, x, 2.75, -1.5, 0.1);
    cana(x, 2.5, 1.05, x, 3.2, -0.25, 0.07);
    cana(x, 2.75, -1.5, x, 3.2, -0.25, 0.07);
    for (let y = 0.5; y < 2.2; y += 0.55) cana(x, y, 1.05, x, y + 0.04, -1.5, 0.05);
  }
  for (let x = -2.1; x <= 2.11; x += 0.3) cana(x, 0, -1.5, x, 2.4 + Math.sin(x * 7) * 0.12, -1.5, 0.08);
  cana(-2.6, 2.5, 1.05, 2.6, 2.5, 1.05, 0.08);
  cana(-2.6, 2.75, -1.5, 2.6, 2.75, -1.5, 0.08);
  cana(-2.7, 3.2, -0.25, 2.7, 3.2, -0.25, 0.09);
  const guadua = guardar(new THREE.InstancedMesh(G.cana, mate('#FFFFFF'), canas.length));
  {
    const arriba = new THREE.Vector3(0, 1, 0);
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    canas.forEach(([a, b, r], i) => {
      const dir = b.clone().sub(a);
      const largo = dir.length();
      m.compose(
        a.clone().add(b).multiplyScalar(0.5),
        new THREE.Quaternion().setFromUnitVectors(arriba, dir.normalize()),
        new THREE.Vector3(r, largo, r),
      );
      guadua.setMatrixAt(i, m);
      c.set(PALETA.guadua).offsetHSL((Math.random() - 0.5) * 0.02, 0, (Math.random() - 0.5) * 0.08);
      guadua.setColorAt(i, c);
    });
  }
  mundo.add(guadua);

  const techo = (x: number, y0: number, z0: number, y1: number, z1: number) => {
    const largo = Math.hypot(y1 - y0, z1 - z0);
    const g = guardar(new THREE.BoxGeometry(5.8, 0.2, largo, 12, 1, 5).toNonIndexed());
    const p = g.getAttribute('position');
    const colores = new Float32Array(p.count * 3);
    const c = new THREE.Color();
    const ruido = (a: number, b: number) => Math.sin(a * 13.1 + b * 7.7) * 0.05 + Math.cos(a * 5.3 - b * 11.3) * 0.04;
    for (let i = 0; i < p.count; i += 3) {
      for (let v = 0; v < 3; v++) p.setY(i + v, p.getY(i + v) + ruido(p.getX(i + v), p.getZ(i + v)));
      c.set(Math.random() < 0.5 ? PALETA.paja : PALETA.pajaOscura);
      for (let v = 0; v < 3; v++) c.toArray(colores, (i + v) * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colores, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, matVertices);
    m.position.set(x, (y0 + y1) / 2 + 0.1, (z0 + z1) / 2);
    m.rotation.x = -Math.atan2(y1 - y0, z1 - z0) + (z1 > z0 ? 0 : Math.PI);
    mundo.add(m);
  };
  techo(0, 3.25, -0.25, 2.35, 1.65);
  techo(0, 3.25, -0.25, 2.55, -2.05);

  const piso = new THREE.Mesh(G.sombra, mate(PALETA.pajaOscura));
  piso.rotation.x = -Math.PI / 2;
  piso.position.set(0, 0.02, -0.15);
  piso.scale.set(2.5, 1.5, 1);
  mundo.add(piso);

  // ── El pesebre, María, José ───────────────────────────────────────────
  const conNino = ninoEnElPesebre(fecha);
  const pesebre = figura(
    conNino ? 'El Niño Dios' : 'El pesebre',
    conNino ? '' : 'El Niño llega la noche del 24 de diciembre.',
    0, 0.35,
  );
  malla(G.caja, PALETA.madera, pesebre, 0, 0.28, 0, 0.95, 0.3, 0.5);
  malla(G.bola, PALETA.paja, pesebre, 0, 0.45, 0, 0.42, 0.14, 0.24);
  for (const x of [-0.42, 0.42]) {
    const pata = malla(G.pata, PALETA.madera, pesebre, x, 0.1, 0, 1, 0.3, 1);
    pata.rotation.z = x > 0 ? 0.35 : -0.35;
  }
  if (conNino) {
    malla(G.bola, PALETA.crema, pesebre, 0, 0.56, 0, 0.32, 0.13, 0.16);
    malla(G.cabeza, PALETA.piel, pesebre, 0.24, 0.6, 0, 0.5);
  }
  sombraBajo(pesebre, 0.7);

  const persona = (g: Obj, tunica: string, piel: string, alto: number) => {
    malla(G.cuerpo, tunica, g, 0, alto / 2, 0, 1, alto, 1);
    malla(G.cabeza, piel, g, 0, alto + 0.17, 0);
    sombraBajo(g, 0.46);
  };

  const maria = figura('María', '', -0.92, 0.2, 0.95);
  persona(maria, PALETA.tunica, PALETA.piel, 0.72);
  malla(G.manto, PALETA.manto, maria, 0, 0.56, -0.05, 1, 0.98, 1);
  malla(G.cabeza, PALETA.manto, maria, 0, 0.92, -0.05, 1.18);
  malla(G.cabeza, PALETA.piel, maria, 0, 0.9, 0.07, 0.92);

  const jose = figura('José', '', 0.95, 0.15, -0.95);
  persona(jose, PALETA.jose, PALETA.pielOscura, 1.2);
  malla(G.manto, PALETA.madera, jose, 0, 0.72, -0.08, 0.9, 1.2, 0.9);
  const baston = malla(G.pata, PALETA.guadua, jose, 0.36, 0.72, 0.12, 0.55, 1.44, 0.55);
  baston.rotation.z = -0.04;

  // ── Buey y mula ───────────────────────────────────────────────────────
  const animal = (nombre: string, color: string, x: number, z: number, rotY: number, cuernos: boolean) => {
    const g = figura(nombre, '', x, z, rotY);
    malla(G.caja, color, g, 0, 0.62, 0, 0.5, 0.48, 1.2);
    malla(G.caja, color, g, 0, 0.95, 0.62, 0.34, 0.34, 0.42);
    malla(G.caja, PALETA.cara, g, 0, 0.86, 0.86, 0.22, 0.14, 0.1);
    for (const [px, pz] of [[-0.18, -0.42], [0.18, -0.42], [-0.18, 0.42], [0.18, 0.42]] as const) {
      malla(G.pata, color, g, px, 0.2, pz, 1.1, 0.4, 1.1);
    }
    for (const s of [-1, 1]) {
      const adorno = malla(G.cono, cuernos ? PALETA.crema : color, g, s * 0.2, 1.2, 0.62, 0.12, cuernos ? 0.3 : 0.32, 0.12);
      adorno.rotation.z = -s * (cuernos ? 0.7 : 0.25);
    }
    sombraBajo(g, 0.72);
    return g;
  };
  animal('El buey', PALETA.buey, -1.42, -0.55, 0.5, true);
  animal('La mula', PALETA.mula, 1.42, -0.55, -0.5, false);

  // ── Pastores de ruana y sombrero, ovejas ──────────────────────────────
  const pastor = (nombre: string, x: number, z: number, rotY: number, ruana: string) => {
    const g = figura(nombre, '', x, z, rotY);
    persona(g, PALETA.tunica, PALETA.pielOscura, 1.12);
    const r = malla(G.cono, ruana, g, 0, 0.95, 0, 1.15, 0.66, 1.15);
    r.rotation.y = Math.PI / 6;
    malla(G.ala, PALETA.sombrero, g, 0, 1.46, 0, 0.95, 1, 0.95);
    malla(G.corona, PALETA.sombrero, g, 0, 1.53, 0);
  };
  pastor('Un pastor', -3.05, 1.5, 0.9, PALETA.ruana);
  pastor('Una pastora', -2.35, 2.75, 0.7, '#9C4A3A');

  const ovejas: [number, number, number][] = [[-3.8, 2.2, 0.8], [-3.3, 3.2, 0.4], [-1.3, 3.3, 2.4], [-3.9, 0.9, 1.2], [-4.3, 1.8, 2.1], [2.6, 3, -1.1], [3.4, 2.5, -0.5]];
  const lana = guardar(new THREE.InstancedMesh(G.bola, mate(PALETA.oveja), ovejas.length));
  const caras = guardar(new THREE.InstancedMesh(G.bola, mate(PALETA.cara), ovejas.length));
  {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    ovejas.forEach(([x, z, r], i) => {
      const y = alturaTerreno(x, z);
      q.setFromEuler(new THREE.Euler(0, r, 0));
      m.compose(new THREE.Vector3(x, y + 0.3, z), q, new THREE.Vector3(0.24, 0.2, 0.31));
      lana.setMatrixAt(i, m);
      const cabeza = new THREE.Vector3(0, 0.3, 0.32).applyQuaternion(q);
      m.compose(new THREE.Vector3(x + cabeza.x, y + cabeza.y, z + cabeza.z), q, new THREE.Vector3(0.09, 0.09, 0.12));
      caras.setMatrixAt(i, m);
    });
  }
  mundo.add(lana, caras);

  // ── Casitas en la loma ────────────────────────────────────────────────
  const casas: [number, number][] = [[-8.4, -4.9], [-6.6, -5.6], [6.2, -5.4], [8.3, -4.5], [3.9, -6.2]];
  const paredes = guardar(new THREE.InstancedMesh(G.caja, mate(PALETA.casa), casas.length));
  const tejados = guardar(new THREE.InstancedMesh(G.cono, mate(PALETA.teja), casas.length));
  const ventanas = guardar(new THREE.InstancedMesh(G.caja, guardar(new THREE.MeshBasicMaterial({ color: PALETA.ventana })), casas.length));
  {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const q4 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 4, 0));
    casas.forEach(([x, z], i) => {
      const y = alturaTerreno(x, z);
      m.compose(new THREE.Vector3(x, y + 0.34, z), q, new THREE.Vector3(1, 0.7, 0.8));
      paredes.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(x, y + 0.98, z), q4, new THREE.Vector3(1.6, 0.6, 1.6));
      tejados.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(x + 0.18, y + 0.36, z + 0.41), q, new THREE.Vector3(0.22, 0.24, 0.02));
      ventanas.setMatrixAt(i, m);
    });
  }
  mundo.add(paredes, tejados, ventanas);

  // ── Reyes Magos: se acercan cada día hasta el 6 de enero ──────────────
  const camino = new THREE.CatmullRomCurve3([
    new THREE.Vector3(6.2, 0, -2.9), new THREE.Vector3(5.2, 0, -1.3),
    new THREE.Vector3(4, 0, 0.3), new THREE.Vector3(2.6, 0, 1.5),
  ]);
  const avance = avanceDeLosReyes(fecha);
  [['Melchor', PALETA.rey1], ['Gaspar', PALETA.rey2], ['Baltasar', PALETA.rey3]].forEach(([nombre, color], i) => {
    const p = camino.getPoint(Math.max(0, avance - i * 0.13));
    const detalle = avance >= 1 ? 'Hoy llega al pesebre.' : 'Se acerca cada día; llega el 6 de enero.';
    const g = figura(nombre, detalle, p.x + (i % 2 ? 0.4 : 0), p.z - (i % 2 ? 0.3 : 0), -0.9);
    persona(g, color, i === 2 ? PALETA.pielOscura : PALETA.piel, 1.22);
    malla(G.manto, color, g, 0, 0.72, -0.08, 1, 1.2, 1);
    malla(G.corona, PALETA.oro, g, 0, 1.56, 0);
    malla(G.caja, PALETA.oro, g, 0.1, 0.78, 0.36, 0.18);
  });

  // ── Luz cálida ────────────────────────────────────────────────────────
  scene.add(new THREE.HemisphereLight('#7D93C4', '#2A3A24', 1.25));
  const luzEstablo = new THREE.PointLight('#FFB66B', 34, 11, 1.7);
  luzEstablo.position.set(0, 2, 0.8);
  mundo.add(luzEstablo);
  const luzEstrella = new THREE.PointLight('#FFEFC4', 26, 16, 1.5);
  luzEstrella.position.set(0, 4.7, 0.8);
  mundo.add(luzEstrella);

  // ── La Estrella ───────────────────────────────────────────────────────
  const textura = guardar(crearTexturaBrillo(THREE));
  const estrella = figura('La Estrella', 'Guía a los Reyes hasta el pesebre.', 0, -0.3);
  estrella.position.y = 4.75;
  estrella.userData['baseY'] = 4.75;
  const cuerpoEstrella = new THREE.Mesh(
    guardar(crearGeometriaEstrella(THREE)),
    guardar(new THREE.MeshBasicMaterial({ vertexColors: true })),
  );
  cuerpoEstrella.scale.setScalar(0.72);
  estrella.add(cuerpoEstrella);
  const matHalo = guardar(new THREE.SpriteMaterial({
    map: textura, color: '#F2C46B', transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  const halo = new THREE.Sprite(matHalo);
  halo.scale.setScalar(4);
  estrella.add(halo);

  // ── Polvo de luz ──────────────────────────────────────────────────────
  const totalPolvo = PARTICULAS_POR_GAMA[gama];
  const polvo = guardar(new THREE.BufferGeometry());
  {
    const pos = new Float32Array(totalPolvo * 3);
    const col = new Float32Array(totalPolvo * 3);
    const fase = new Float32Array(totalPolvo);
    const tam = new Float32Array(totalPolvo);
    const dist = new Float32Array(totalPolvo);
    const oro = new THREE.Color('#F2C46B');
    const blanca = new THREE.Color('#FFF6E0');
    for (let i = 0; i < totalPolvo; i++) {
      const cerca = i % 5 < 3; // 3 de cada 5 flotan en la columna de la Estrella
      pos.set(cerca
        ? [(Math.random() - 0.5) * 5.6, 0.5 + Math.random() * 4.4, -1.4 + Math.random() * 3]
        : [(Math.random() - 0.5) * 24, 3.8 + Math.random() * 4.2, -7 - Math.random() * 2], i * 3);
      (cerca ? oro : blanca).toArray(col, i * 3);
      fase[i] = Math.random() * 6.28;
      tam[i] = cerca ? 0.06 + Math.random() * 0.08 : 0.05 + Math.random() * 0.1;
    }
    polvo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    polvo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    polvo.setAttribute('aFase', new THREE.BufferAttribute(fase, 1));
    polvo.setAttribute('aTam', new THREE.BufferAttribute(tam, 1));
    polvo.setAttribute('aDist', new THREE.BufferAttribute(dist, 1));
  }
  const matPolvo = guardar(crearMaterialLuces(THREE));
  matPolvo.uniforms['uDeriva'].value = 0.14;
  mundo.add(new THREE.Points(polvo, matPolvo));

  // ── Interacción ───────────────────────────────────────────────────────
  const rayo = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const saltos = new Map<Obj, number>();
  let giro = 0;
  let giroObjetivo = 0;
  let rafaga = 0;
  let t = 0;

  const figuraDe = (e: { clientX: number; clientY: number }): Obj | null => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    rayo.setFromCamera(ndc, camera);
    const golpe = rayo.intersectObjects(clicables, true)[0];
    let o: Obj | null = golpe?.object ?? null;
    while (o && !o.userData['nombre']) o = o.parent;
    return o;
  };

  const elegir = (g: Obj) => {
    saltos.set(g, 0);
    const { nombre, detalle } = g.userData as { nombre: string; detalle: string };
    o.alRotular(detalle ? `${nombre}. ${detalle}` : nombre);
    if (g === estrella) rafaga = 1;
    if (!bucle.activo) dibujar(0);
  };

  let arrastre: { x: number; id: number; movio: boolean; inicio: number } | null = null;
  let cursorPendiente: PointerEvent | null = null;
  const abajo = (e: PointerEvent) => {
    arrastre = { x: e.clientX, id: e.pointerId, movio: false, inicio: performance.now() };
    canvas.setPointerCapture?.(e.pointerId);
    canvas.style.cursor = 'grabbing';
  };
  const mover = (e: PointerEvent) => {
    if (!arrastre) {
      if (e.pointerType === 'mouse') cursorPendiente = e;
      return;
    }
    const dx = e.clientX - arrastre.x;
    if (Math.abs(dx) > 6) arrastre.movio = true;
    if (arrastre.movio) {
      giroObjetivo = THREE.MathUtils.clamp(giroObjetivo + (dx / canvas.clientWidth) * 2.2, -0.6, 0.6);
      arrastre.x = e.clientX;
    }
    if (!bucle.activo) dibujar(0);
  };
  const arriba = (e: PointerEvent) => {
    if (!arrastre) return;
    const toque = !arrastre.movio && performance.now() - arrastre.inicio < 600;
    arrastre = null;
    canvas.style.cursor = '';
    if (toque) {
      const g = figuraDe(e);
      if (g) elegir(g);
    }
  };
  const cancelar = () => {
    arrastre = null;
    canvas.style.cursor = '';
  };
  canvas.addEventListener('pointerdown', abajo);
  canvas.addEventListener('pointermove', mover);
  canvas.addEventListener('pointerup', arriba);
  canvas.addEventListener('pointercancel', cancelar);

  // ── Dibujo ────────────────────────────────────────────────────────────
  const dibujar = (dt: number) => {
    t += dt;
    giro += (giroObjetivo - giro) * Math.min(1, dt * 8 || 1);
    mundo.rotation.y = giro + Math.sin(t * 0.2) * 0.05;
    cuerpoEstrella.rotation.y = Math.sin(t * 0.5) * 0.45;
    rafaga = Math.max(0, rafaga - dt * 0.7);
    const latido = 1 + Math.sin(t * 1.6) * 0.05 + rafaga * 0.45;
    cuerpoEstrella.scale.setScalar(0.72 * latido);
    halo.scale.setScalar(4 * latido * (1 + rafaga * 0.5));
    matHalo.opacity = 0.55 + Math.sin(t * 1.6) * 0.06 + rafaga * 0.35;
    luzEstablo.intensity = 34 + Math.sin(t * 9) * 1.4 + Math.sin(t * 13.7) * 1;
    luzEstrella.intensity = 26 + rafaga * 26;
    matPolvo.uniforms['uT'].value = t;
    for (const [g, p] of saltos) {
      const avanceSalto = p + dt * 2.4;
      if (avanceSalto >= 1) {
        g.position.y = g.userData['baseY'];
        saltos.delete(g);
      } else {
        saltos.set(g, avanceSalto);
        g.position.y = g.userData['baseY'] + Math.sin(avanceSalto * Math.PI) * 0.22;
      }
    }
    if (cursorPendiente) {
      canvas.style.cursor = figuraDe(cursorPendiente) ? 'pointer' : 'grab';
      cursorPendiente = null;
    }
    renderer.render(scene, camera);
  };

  const redimensionar = () => {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // En pantallas angostas la cámara se aleja para que quepa el establo completo.
    const z = CAM_Z * Math.max(1, 1.5 / camera.aspect);
    camera.position.set(0, 3.35, z);
    camera.lookAt(mirar);
    camera.updateProjectionMatrix();
    matPolvo.uniforms['uPx'].value = pixelesPorUnidad(h, FOV, pr);
    if (!bucle.activo || sinAnimar) dibujar(0);
  };

  let sinAnimar = false;
  const bucle = new BucleDecorativo({
    objetivo: canvas,
    fps: 30,
    dibujar: ms => dibujar(Math.min(ms / 1000, 0.05)),
    alReducir: () => {
      polvo.setDrawRange(0, Math.ceil(totalPolvo / 2));
      musgo.count = Math.ceil(musgo.count / 2);
    },
    alDetener: motivo => o.alDetener(motivo),
  });

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(redimensionar) : null;
  ro?.observe(canvas);
  redimensionar();

  let indice = -1;
  return {
    iniciar() {
      sinAnimar = false;
      bucle.iniciar();
    },
    pausar() {
      sinAnimar = true;
      bucle.pausar();
    },
    activa: () => bucle.activo && !sinAnimar,
    girar(delta) {
      giroObjetivo = THREE.MathUtils.clamp(giroObjetivo + delta, -0.6, 0.6);
      if (!bucle.activo || sinAnimar) {
        giro = giroObjetivo;
        dibujar(0);
      }
    },
    siguienteFigura() {
      indice = (indice + 1) % clicables.length;
      elegir(clicables[indice]);
    },
    destruir() {
      bucle.destruir();
      ro?.disconnect();
      canvas.removeEventListener('pointerdown', abajo);
      canvas.removeEventListener('pointermove', mover);
      canvas.removeEventListener('pointerup', arriba);
      canvas.removeEventListener('pointercancel', cancelar);
      halo.geometry.dispose();
      for (const d of desechables) d.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
