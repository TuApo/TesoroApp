import { BucleDecorativo, Gama, MotivoParada, pixelRatioDecoracion } from '@/app/core/utils/gama-dispositivo';

import { crearMaterialLuces, pixelesPorUnidad } from '../belen-3d/escena-decorativa';

type Tres = typeof import('three');

export function velasPorGama(gama: Gama): number {
  return gama === 'alta' ? 24 : gama === 'media' ? 16 : 10;
}

export interface OpcionesVelitas {
  canvas: HTMLCanvasElement;
  gama: Gama;
  alCambiar(encendidas: number): void;
  alDetener(motivo: MotivoParada): void;
}

export interface EscenaVelitas {
  iniciar(): void;
  pausar(): void;
  encenderSiguiente(): void;
  apagarTodas(): void;
  destruir(): void;
}

const FOV = 28;
const COLORES = ['#F3EBD8', '#E8BC63', '#E0525E', '#5FCF9B', '#F3EBD8', '#8FB5E8'];
const RADIO_CLIC_PX = 46;

/** Velas de colores sobre un andén, como se prenden en las casas el 7 de diciembre. */
export function crearEscenaVelitas(THREE: Tres, o: OpcionesVelitas): EscenaVelitas {
  const { canvas, gama } = o;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: gama !== 'baja', alpha: true });
  const pr = gama === 'baja' ? 1 : pixelRatioDecoracion();
  renderer.setPixelRatio(pr);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.1, 40);
  const mirar = new THREE.Vector3(0, 0.55, 0);

  const desechables: { dispose(): void }[] = [];
  const guardar = <T extends { dispose(): void }>(x: T): T => { desechables.push(x); return x; };

  const total = velasPorGama(gama);
  const filas = total > 12 ? 2 : 1;
  const porFila = Math.ceil(total / filas);
  const velas = Array.from({ length: total }, (_, i) => {
    const fila = Math.floor(i / porFila);
    const col = i % porFila;
    const paso = 6.4 / porFila;
    return {
      x: (col - (porFila - 1) / 2) * paso + (fila ? paso / 2 : 0) + (Math.random() - 0.5) * 0.08,
      z: fila ? -0.9 : 0.5 + (Math.random() - 0.5) * 0.15,
      alto: 0.85 + Math.random() * 0.3,
      fase: Math.random() * 6.28,
      encendida: false,
      avance: 0,
    };
  });

  // Andén y sardinel.
  const anden = new THREE.Mesh(
    guardar(new THREE.BoxGeometry(18, 0.3, 14, 14, 1, 10)),
    guardar(new THREE.MeshLambertMaterial({ color: '#6C7A72', flatShading: true })),
  );
  anden.position.set(0, -0.15, 2.4);
  scene.add(anden);

  const geoVela = guardar(new THREE.CylinderGeometry(0.075, 0.085, 1, 8));
  const cuerpos = guardar(new THREE.InstancedMesh(geoVela, guardar(new THREE.MeshLambertMaterial({ color: '#FFFFFF', flatShading: true })), total));
  const geoLlama = guardar(new THREE.ConeGeometry(0.075, 0.3, 7));
  const llamas = guardar(new THREE.InstancedMesh(geoLlama, guardar(new THREE.MeshBasicMaterial({
    color: '#FFD27A', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  })), total));
  llamas.frustumCulled = false;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const c = new THREE.Color();
  velas.forEach((v, i) => {
    m.compose(new THREE.Vector3(v.x, v.alto / 2, v.z), q, new THREE.Vector3(1, v.alto, 1));
    cuerpos.setMatrixAt(i, m);
    cuerpos.setColorAt(i, c.set(COLORES[i % COLORES.length]));
    m.makeScale(0, 0, 0);
    llamas.setMatrixAt(i, m);
  });
  scene.add(cuerpos, llamas);

  // Resplandor de cada llama: `aDist` alto la apaga y negativo la prende.
  const APAGADA = 1e4;
  const halos = guardar(new THREE.BufferGeometry());
  const posHalos = new Float32Array(total * 3);
  const colHalos = new Float32Array(total * 3);
  const faseHalos = new Float32Array(total);
  const tamHalos = new Float32Array(total).fill(0.85);
  const distHalos = new Float32Array(total).fill(APAGADA);
  velas.forEach((v, i) => {
    posHalos.set([v.x, v.alto + 0.18, v.z], i * 3);
    colHalos.set([0.95, 0.7, 0.32], i * 3);
    faseHalos[i] = v.fase;
  });
  halos.setAttribute('position', new THREE.BufferAttribute(posHalos, 3));
  halos.setAttribute('aColor', new THREE.BufferAttribute(colHalos, 3));
  halos.setAttribute('aFase', new THREE.BufferAttribute(faseHalos, 1));
  halos.setAttribute('aTam', new THREE.BufferAttribute(tamHalos, 1));
  const atribDist = new THREE.BufferAttribute(distHalos, 1);
  halos.setAttribute('aDist', atribDist);
  const matHalos = guardar(crearMaterialLuces(THREE));
  matHalos.uniforms['uEncendido'].value = 0;
  const puntos = new THREE.Points(halos, matHalos);
  puntos.frustumCulled = false;
  scene.add(puntos);

  scene.add(new THREE.HemisphereLight('#A9B6DA', '#3A3A30', 2.2));
  const luz = new THREE.PointLight('#FFB66B', 0, 12, 1.6);
  luz.position.set(0, 2.1, 0.4);
  scene.add(luz);

  const dibujar = (dt: number) => {
    t += dt;
    let encendidas = 0;
    velas.forEach((v, i) => {
      if (v.encendida) {
        encendidas++;
        v.avance = Math.min(1, v.avance + dt * 5 + (dt ? 0 : 1));
        const baile = 1 + Math.sin(t * 11 + v.fase) * 0.12 + Math.sin(t * 17.3 + v.fase * 2) * 0.08;
        const inclinacion = Math.sin(t * 3 + v.fase) * 0.09;
        q.setFromEuler(new THREE.Euler(0, 0, inclinacion));
        m.compose(
          new THREE.Vector3(v.x, v.alto + 0.18 * v.avance, v.z),
          q,
          new THREE.Vector3(v.avance, v.avance * baile, v.avance),
        );
      } else {
        m.makeScale(0, 0, 0);
      }
      llamas.setMatrixAt(i, m);
    });
    llamas.instanceMatrix.needsUpdate = true;
    luz.intensity = (encendidas / total) * 30 + Math.sin(t * 9) * (encendidas ? 0.6 : 0);
    matHalos.uniforms['uT'].value = t;
    renderer.render(scene, camera);
  };

  let t = 0;
  let sinAnimar = false;
  const prender = (i: number) => {
    if (velas[i].encendida) return;
    velas[i].encendida = true;
    distHalos[i] = -1;
    atribDist.needsUpdate = true;
    o.alCambiar(velas.filter(v => v.encendida).length);
    if (!bucle.activo || sinAnimar) dibujar(0);
  };

  const alClic = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    const p = new THREE.Vector3();
    let mejor = -1;
    let dist = RADIO_CLIC_PX;
    velas.forEach((v, i) => {
      p.set(v.x, v.alto * 0.7, v.z).project(camera);
      const d = Math.hypot((p.x + 1) / 2 * r.width - px, (1 - p.y) / 2 * r.height - py);
      if (d < dist) {
        dist = d;
        mejor = i;
      }
    });
    if (mejor >= 0) prender(mejor);
  };
  canvas.addEventListener('pointerup', alClic);

  const redimensionar = () => {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.position.set(0, 1.9, 7.6 * Math.max(1, 1.6 / camera.aspect));
    camera.lookAt(mirar);
    camera.updateProjectionMatrix();
    matHalos.uniforms['uPx'].value = pixelesPorUnidad(h, FOV, pr);
    if (!bucle.activo || sinAnimar) dibujar(0);
  };

  const bucle = new BucleDecorativo({
    objetivo: canvas,
    fps: 30,
    dibujar: ms => dibujar(Math.min(ms / 1000, 0.05)),
    alReducir: () => puntos.geometry.setDrawRange(0, Math.ceil(total / 2)),
    alDetener: motivo => o.alDetener(motivo),
  });

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(redimensionar) : null;
  ro?.observe(canvas);
  redimensionar();

  return {
    iniciar() {
      sinAnimar = false;
      bucle.iniciar();
    },
    pausar() {
      sinAnimar = true;
      bucle.pausar();
    },
    encenderSiguiente() {
      const i = velas.findIndex(v => !v.encendida);
      if (i >= 0) prender(i);
    },
    apagarTodas() {
      velas.forEach(v => { v.encendida = false; v.avance = 0; });
      distHalos.fill(APAGADA);
      atribDist.needsUpdate = true;
      o.alCambiar(0);
      if (!bucle.activo || sinAnimar) dibujar(0);
    },
    destruir() {
      bucle.destruir();
      ro?.disconnect();
      canvas.removeEventListener('pointerup', alClic);
      for (const d of desechables) d.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
