/**
 * Piezas 3D comunes de las escenas decorativas (login navideño, pesebre, velitas).
 * La gama, el pixel ratio y el bucle viven en `core/utils/gama-dispositivo.ts`.
 *
 * Solo tipos de `three` aquí: la librería entra con `import()` en cada escena y se
 * pasa como parámetro, así este archivo puede cargarse sin arrastrarla.
 */
type Tres = typeof import('three');

/**
 * Estrella de ocho puntas, facetada: cuatro puntas largas en cruz y cuatro cortas.
 * El sombreado va en los colores de vértice, así brilla igual sin luces en la escena.
 */
export function crearGeometriaEstrella(THREE: Tres, grosor = 0.24): import('three').BufferGeometry {
  const radios = [1, 0.2, 0.55, 0.2];
  const anillo: import('three').Vector3[] = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + Math.PI / 2;
    const r = radios[i % 4];
    anillo.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
  }
  const frente = new THREE.Vector3(0, 0, grosor);
  const atras = new THREE.Vector3(0, 0, -grosor);
  const pos: number[] = [];
  anillo.forEach((p, i) => {
    const q = anillo[(i + 1) % anillo.length];
    pos.push(...frente.toArray(), ...p.toArray(), ...q.toArray());
    pos.push(...atras.toArray(), ...q.toArray(), ...p.toArray());
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();

  const luz = new THREE.Vector3(0.35, 0.65, 0.68).normalize();
  const normales = g.getAttribute('normal');
  const claro = new THREE.Color('#FFF3C9');
  const oscuro = new THREE.Color('#C8892A');
  const colores: number[] = [];
  const n = new THREE.Vector3();
  const c = new THREE.Color();
  for (let i = 0; i < normales.count; i++) {
    n.fromBufferAttribute(normales, i);
    c.copy(oscuro).lerp(claro, Math.max(0, n.dot(luz)));
    colores.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colores, 3));
  return g;
}

export function crearTexturaBrillo(THREE: Tres): import('three').CanvasTexture {
  const lienzo = document.createElement('canvas');
  lienzo.width = lienzo.height = 64;
  const ctx = lienzo.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(lienzo);
}

/**
 * Puntos de luz con parpadeo en el shader: animarlos no toca la CPU por partícula.
 * Atributos: `aColor`, `aFase`, `aTam` (tamaño en unidades de la escena) y `aDist`
 * (distancia al origen de la ola de encendido; 0 si no hay ola).
 */
export function crearMaterialLuces(THREE: Tres): import('three').ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uT: { value: 0 },
      uEncendido: { value: 1e3 },
      uPx: { value: 1 },
      uDeriva: { value: 0 },
    },
    vertexShader: `
      uniform float uT, uEncendido, uPx, uDeriva;
      attribute vec3 aColor;
      attribute float aFase, aTam, aDist;
      varying vec3 vColor;
      varying float vBrillo;
      void main() {
        float prendida = smoothstep(aDist - 0.6, aDist, uEncendido);
        float parpadeo = 0.62 + 0.38 * sin(uT * (1.3 + fract(aFase * 3.1) * 1.7) + aFase);
        float ola = 1.0 - smoothstep(0.0, 0.7, abs(uEncendido - aDist));
        vBrillo = prendida * parpadeo + ola;
        vColor = aColor;
        vec3 p = position;
        p.y += sin(uT * 0.35 + aFase) * uDeriva;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = aTam * (1.0 + ola * 0.8) * uPx / max(-mv.z, 0.1);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec3 vColor;
      varying float vBrillo;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        float a = pow(1.0 - d, 1.7);
        gl_FragColor = vec4(vColor * vBrillo, a * vBrillo);
      }`,
  });
}

/**
 * Convierte el tamaño en unidades de escena a píxeles del búfer para `uPx`.
 * `alto` son píxeles CSS y `escala` la del grupo que contiene los puntos.
 */
export function pixelesPorUnidad(alto: number, fovGrados: number, pixelRatio: number, escala = 1): number {
  return (alto * pixelRatio * escala) / (2 * Math.tan((fovGrados * Math.PI) / 360));
}
