import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, NgZone, afterNextRender, inject, signal, viewChild,
} from '@angular/core';

import { CIUDADES, CONTORNO_COLOMBIA } from './login-escena.datos';
import { TemporadaService } from '@/app/core/services/temporada.service';
import {
  BucleDecorativo, PARTICULAS_POR_GAMA, detectarGama, movimientoReducido, pixelRatioDecoracion,
} from '@/app/core/utils/gama-dispositivo';
import {
  crearGeometriaEstrella, crearMaterialLuces, crearTexturaBrillo, pixelesPorUnidad,
} from '@/app/shared/components/belen-3d/escena-decorativa';

/** Coordenadas de la imagen estática navideña: 32 unidades por grado. */
const X_SVG = (lon: number) => (lon + 79.3) * 32;
const Y_SVG = (lat: number) => (12.6 - lat) * 32;
const BOGOTA = CIUDADES[0];

const estrellaSvg = (cx: number, cy: number, r: number) => {
  const radios = [1, 0.2, 0.55, 0.2];
  return Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
    const ri = radios[i % 4] * r;
    return `${(cx + Math.cos(a) * ri).toFixed(1)},${(cy + Math.sin(a) * ri).toFixed(1)}`;
  }).join(' ');
};

/**
 * Mapa 3D de Colombia con la red de ciudades del lado izquierdo del login.
 *
 * Es ILUSTRATIVO: los pulsos que viajan entre ciudades no representan eventos
 * reales (antes del login no hay token para consultar nada), por eso no lleva
 * etiquetas ni cifras que se puedan leer como datos.
 *
 * En Navidad el mismo mapa se enciende como alumbrado: la luz baja de la Estrella
 * sobre Bogotá y corre por el país. Con movimiento reducido es una imagen fija.
 *
 * `three` se importa bajo demanda: queda en su propio chunk y solo se descarga
 * en el navegador (la app tiene SSR). Al destruir el componente se liberan la
 * GPU, el bucle de animación y los listeners.
 */
@Component({
  selector: 'app-login-escena',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (imagenFija()) {
      <svg class="fija" viewBox="-20 -110 440 680" aria-hidden="true" data-html2canvas-ignore>
        <defs>
          <linearGradient id="haz-navidad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="var(--lime)" stop-opacity=".5" />
            <stop offset="1" stop-color="var(--lime)" stop-opacity="0" />
          </linearGradient>
        </defs>
        <polygon [attr.points]="hazSvg" fill="url(#haz-navidad)" />
        <polygon [attr.points]="contornoSvg" fill="var(--navy)" fill-opacity=".55" />
        <polygon [attr.points]="contornoSvg" fill="none" stroke="var(--lime)" stroke-width="4"
          stroke-linecap="round" stroke-linejoin="round" stroke-dasharray=".1 9" />
        @for (c of ciudadesSvg; track c.x) {
          <circle [attr.cx]="c.x" [attr.cy]="c.y" [attr.r]="c.r * 2.6" fill="var(--lime)" fill-opacity=".22" />
          <circle [attr.cx]="c.x" [attr.cy]="c.y" [attr.r]="c.r" fill="var(--lime)" />
        }
        <polygon [attr.points]="estrellaFija" fill="var(--lime)" />
      </svg>
    } @else {
      <canvas #lienzo class="escena" aria-hidden="true" data-html2canvas-ignore></canvas>
    }
  `,
  styles: [`
    :host { position: absolute; inset: 0; display: block; pointer-events: none; }
    .escena { width: 100%; height: 100%; display: block; }
    .fija { position: absolute; left: 50%; top: 9%; height: 58%; transform: translateX(-50%); }
    @media (max-width: 960px) { .fija { top: 3%; height: 42%; } }
    @media print { :host { display: none; } }
  `],
})
export class LoginEscenaComponent {
  private readonly lienzo = viewChild<ElementRef<HTMLCanvasElement>>('lienzo');
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly zona = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private readonly navidad = inject(TemporadaService).clave() === 'navidad';
  private limpiar: (() => void) | null = null;
  private destruido = false;

  protected readonly imagenFija = signal(this.navidad && movimientoReducido());
  protected readonly contornoSvg = CONTORNO_COLOMBIA.map(([lo, la]) => `${X_SVG(lo).toFixed(1)},${Y_SVG(la).toFixed(1)}`).join(' ');
  protected readonly ciudadesSvg = CIUDADES.map(([, lo, la, w]) => ({ x: X_SVG(lo), y: Y_SVG(la), r: 2.4 + w * 1.1 }));
  protected readonly estrellaFija = estrellaSvg(X_SVG(BOGOTA[1]), -48, 52);
  protected readonly hazSvg = (() => {
    const x = X_SVG(BOGOTA[1]);
    return `${x - 4},-48 ${x + 4},-48 ${x + 34},${Y_SVG(BOGOTA[2])} ${x - 34},${Y_SVG(BOGOTA[2])}`;
  })();

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.destruido = true;
      this.limpiar?.();
    });
    afterNextRender(() => {
      if (this.imagenFija()) return;
      // Fuera de Angular: el bucle de animación no debe disparar detección de cambios.
      this.zona.runOutsideAngular(() => void this.montar());
    });
  }

  private async montar(): Promise<void> {
    let THREE: typeof import('three');
    try {
      THREE = await import('three');
    } catch {
      this.imagenFija.set(this.navidad);
      return; // sin three: queda el degradado de fondo
    }
    if (this.destruido) return;

    const canvas = this.lienzo()?.nativeElement;
    if (!canvas) return;
    const escenario = (this.host.nativeElement as HTMLElement).parentElement as HTMLElement;
    const navidad = this.navidad;
    const gama = detectarGama();
    let renderer: import('three').WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: gama !== 'baja', alpha: true });
    } catch {
      this.imagenFija.set(navidad);
      return; // WebGL deshabilitado (algunos equipos corporativos)
    }
    const dpr = window.devicePixelRatio || 1;
    const pixelRatio = gama === 'baja'
      ? 1
      : navidad ? pixelRatioDecoracion() : Math.min(dpr, gama === 'alta' ? 2 : 1.5);
    renderer.setPixelRatio(pixelRatio);

    const scene = new THREE.Scene();
    const FOV = 38;
    const CAMZ = 16;
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
    camera.position.set(0, 0, CAMZ);

    const CLARO = new THREE.Color(navidad ? '#F6E2B3' : '#ffffff');
    const ACENTO = new THREE.Color(navidad ? '#E8BC63' : '#2B59F0');
    const K = 0.55, LON0 = -73.2, LAT0 = 4.2, TOP = 0.28;
    const P = (lon: number, lat: number, z = TOP) => new THREE.Vector3((lon - LON0) * K, (lat - LAT0) * K, z);

    const holder = new THREE.Group();
    scene.add(holder);
    const root = new THREE.Group();
    holder.add(root);
    const BASE_RX = -0.42, BASE_RZ = -0.06;
    root.rotation.set(BASE_RX, 0, BASE_RZ);

    const desechables: { dispose(): void }[] = [];
    const guardar = <T extends { dispose(): void }>(x: T): T => { desechables.push(x); return x; };

    // ── Mapa extruido ─────────────────────────────────────────────────────
    const shape = new THREE.Shape(CONTORNO_COLOMBIA.map(([lo, la]) => new THREE.Vector2((lo - LON0) * K, (la - LAT0) * K)));
    const ext = guardar(new THREE.ExtrudeGeometry(shape, { depth: TOP, bevelEnabled: false }));
    const tapa = guardar(new THREE.MeshBasicMaterial({
      color: navidad ? new THREE.Color('#1B5A43') : CLARO, transparent: true, opacity: navidad ? 0.42 : 0.2, depthWrite: false,
    }));
    const lado = guardar(new THREE.MeshBasicMaterial({ color: new THREE.Color(navidad ? '#0B2E22' : '#6DA71C'), transparent: true, opacity: 0.95 }));
    root.add(new THREE.Mesh(ext, [tapa, lado]));

    const linea = (pts: import('three').Vector3[], opacidad: number) => {
      const g = guardar(new THREE.BufferGeometry().setFromPoints(pts));
      const m = guardar(new THREE.LineBasicMaterial({ color: CLARO, transparent: true, opacity: opacidad }));
      root.add(new THREE.Line(g, m));
    };
    const borde = CONTORNO_COLOMBIA.map(([lo, la]) => P(lo, la, TOP + 0.002));
    borde.push(borde[0].clone());
    linea(borde, navidad ? 0.55 : 0.95);
    const base = CONTORNO_COLOMBIA.map(([lo, la]) => P(lo, la, 0));
    base.push(base[0].clone());
    linea(base, navidad ? 0.18 : 0.35);

    const sombra = new THREE.Mesh(
      guardar(new THREE.ShapeGeometry(shape)),
      guardar(new THREE.MeshBasicMaterial({
        color: new THREE.Color(navidad ? '#000000' : '#3F6E0A'), transparent: true, opacity: navidad ? 0.3 : 0.18, depthWrite: false,
      })),
    );
    sombra.position.set(0.18, -0.22, -0.5);
    root.add(sombra);

    // ── Retícula de puntos dentro del país ───────────────────────────────
    const poly = CONTORNO_COLOMBIA;
    const dentro = (x: number, y: number) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i];
        const [xj, yj] = poly[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    const puntos: number[] = [];
    for (let lo = -79.2; lo < -66.8; lo += 0.26) {
      for (let la = -4.3; la < 12.6; la += 0.26) if (dentro(lo, la)) puntos.push(...P(lo, la, TOP + 0.004).toArray());
    }
    const dg = guardar(new THREE.BufferGeometry());
    dg.setAttribute('position', new THREE.Float32BufferAttribute(puntos, 3));
    root.add(new THREE.Points(dg, guardar(new THREE.PointsMaterial({
      color: CLARO, size: navidad ? 0.028 : 0.035, transparent: true, opacity: navidad ? 0.16 : 0.55, depthWrite: false,
    }))));

    // ── Textura de brillo ────────────────────────────────────────────────
    const texBrillo = guardar(crearTexturaBrillo(THREE));
    const brillo = (size: number, material: import('three').SpriteMaterial) => {
      const sp = new THREE.Sprite(material);
      sp.scale.setScalar(size);
      return sp;
    };
    const matBrillo = (opacidad: number) => guardar(new THREE.SpriteMaterial({
      map: texBrillo, color: CLARO, transparent: true, opacity: opacidad, depthWrite: false,
    }));
    // Una sola para todos los pulsos: crear una por pulso hacía crecer `desechables` sin fin.
    const matBrilloPulso = matBrillo(0.9);

    // ── Ciudades ─────────────────────────────────────────────────────────
    const esfera = guardar(new THREE.SphereGeometry(1, 16, 16));
    const ciudades = CIUDADES.map(([, lo, la, w]) => {
      const pos = P(lo, la);
      const g = new THREE.Group();
      g.position.copy(pos);
      root.add(g);
      const r = 0.05 + w * 0.022;
      const punto = new THREE.Mesh(esfera, guardar(new THREE.MeshBasicMaterial({ color: ACENTO })));
      punto.scale.setScalar(r);
      punto.position.z = r * 0.6;
      g.add(punto);
      const h = 0.12 + w * 0.12;
      const pilar = new THREE.Mesh(
        guardar(new THREE.CylinderGeometry(0.012, 0.012, h, 6)),
        guardar(new THREE.MeshBasicMaterial({ color: CLARO, transparent: true, opacity: 0.7 })),
      );
      pilar.rotation.x = Math.PI / 2;
      pilar.position.z = h / 2;
      g.add(pilar);
      const halo = brillo(r * 5, matBrillo(0));
      halo.position.z = r;
      g.add(halo);
      const anillo = new THREE.Mesh(
        guardar(new THREE.RingGeometry(0.85, 1, 48)),
        guardar(new THREE.MeshBasicMaterial({ color: CLARO, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })),
      );
      anillo.position.z = 0.005;
      g.add(anillo);
      const aro = new THREE.Mesh(
        guardar(new THREE.RingGeometry(r * 1.5, r * 1.9, 32)),
        guardar(new THREE.MeshBasicMaterial({ color: ACENTO, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false })),
      );
      aro.position.z = 0.004;
      g.add(aro);
      return { w, pos, g, punto, pilar, halo, anillo, r, destello: 0, onda: -1, fase: Math.random() * 6.28 };
    });

    // ── Red base ─────────────────────────────────────────────────────────
    const arco = (a: import('three').Vector3, b: import('three').Vector3) => {
      const d = a.distanceTo(b);
      const m = a.clone().add(b).multiplyScalar(0.5);
      m.z += 0.35 + d * 0.28;
      return new THREE.QuadraticBezierCurve3(a.clone(), m, b.clone());
    };
    const aristas = new Set<string>();
    const pares: [number, number][] = [];
    const unir = (i: number, j: number) => {
      const k = i < j ? `${i}-${j}` : `${j}-${i}`;
      if (i === j || aristas.has(k)) return;
      aristas.add(k);
      pares.push([i, j]);
    };
    ciudades.forEach((c, i) => {
      const cerca = ciudades
        .map((d, j) => [j, c.pos.distanceTo(d.pos)] as const)
        .filter(([j]) => j !== i)
        .sort((a, b) => a[1] - b[1]);
      unir(i, cerca[0][0]);
      unir(i, cerca[1][0]);
      if (c.w >= 1.2) unir(0, i);
    });
    const matRed = guardar(new THREE.LineBasicMaterial({ color: CLARO, transparent: true, opacity: navidad ? 0.14 : 0.32, depthWrite: false }));
    pares.forEach(([i, j]) => {
      root.add(new THREE.Line(guardar(new THREE.BufferGeometry().setFromPoints(arco(ciudades[i].pos, ciudades[j].pos).getPoints(40))), matRed));
    });

    // ── Alumbrado y Estrella (Navidad) ───────────────────────────────────
    const fueraDelEncaje: import('three').Object3D[] = [];
    let luces: import('three').BufferGeometry | null = null;
    let matLuces: import('three').ShaderMaterial | null = null;
    let totalLuces = 0;
    let finOla = 0;
    let estrella: import('three').Mesh | null = null;
    let haloEstrella: import('three').Sprite | null = null;
    if (navidad) {
      const candidatos: import('three').Vector3[] = [];
      for (let i = 0; i < borde.length - 1; i++) {
        const a = borde[i], b = borde[i + 1];
        const n = Math.max(1, Math.round(a.distanceTo(b) / 0.2));
        for (let s = 0; s < n; s++) candidatos.push(a.clone().lerp(b, s / n));
      }
      pares.forEach(([i, j]) => {
        const curva = arco(ciudades[i].pos, ciudades[j].pos);
        const n = Math.max(4, Math.round(curva.getLength() / 0.2));
        for (let s = 1; s < n; s++) candidatos.push(curva.getPoint(s / n));
      });
      // Barajadas: al reducir a la mitad con drawRange, la mitad que queda sigue repartida.
      for (let i = candidatos.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [candidatos[i], candidatos[j]] = [candidatos[j], candidatos[i]];
      }
      const elegidas = candidatos.slice(0, PARTICULAS_POR_GAMA[gama]);
      totalLuces = elegidas.length;
      const origen = ciudades[0].pos;
      const oro = new THREE.Color('#F2C46B');
      const calida = new THREE.Color('#FFF0CC');
      const cereza = new THREE.Color('#E0525E');
      const pos = new Float32Array(totalLuces * 3);
      const col = new Float32Array(totalLuces * 3);
      const fase = new Float32Array(totalLuces);
      const tam = new Float32Array(totalLuces);
      const dist = new Float32Array(totalLuces);
      elegidas.forEach((p, i) => {
        p.toArray(pos, i * 3);
        const r = Math.random();
        (r < 0.72 ? oro : r < 0.9 ? calida : cereza).toArray(col, i * 3);
        fase[i] = Math.random() * 6.28;
        tam[i] = 0.16 + Math.random() * 0.14;
        dist[i] = Math.hypot(p.x - origen.x, p.y - origen.y);
        finOla = Math.max(finOla, dist[i]);
      });
      luces = guardar(new THREE.BufferGeometry());
      luces.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      luces.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
      luces.setAttribute('aFase', new THREE.BufferAttribute(fase, 1));
      luces.setAttribute('aTam', new THREE.BufferAttribute(tam, 1));
      luces.setAttribute('aDist', new THREE.BufferAttribute(dist, 1));
      matLuces = guardar(crearMaterialLuces(THREE));
      matLuces.uniforms['uEncendido'].value = 0;
      root.add(new THREE.Points(luces, matLuces));

      const altura = 4.1;
      const sitio = P(BOGOTA[1], BOGOTA[2], altura);
      estrella = new THREE.Mesh(
        guardar(crearGeometriaEstrella(THREE)),
        guardar(new THREE.MeshBasicMaterial({ vertexColors: true })),
      );
      estrella.position.copy(sitio);
      estrella.rotation.x = -BASE_RX; // de frente a la cámara, aunque el mapa esté inclinado
      root.add(estrella);
      haloEstrella = new THREE.Sprite(guardar(new THREE.SpriteMaterial({
        map: texBrillo, color: new THREE.Color('#F2C46B'), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending,
      })));
      haloEstrella.position.copy(sitio);
      root.add(haloEstrella);

      const largoHaz = altura - TOP;
      const geoHaz = guardar(new THREE.CylinderGeometry(0.02, 0.65, largoHaz, 14, 1, true));
      const yHaz = geoHaz.getAttribute('position');
      const colHaz = new Float32Array(yHaz.count * 3);
      for (let i = 0; i < yHaz.count; i++) {
        const k = yHaz.getY(i) > 0 ? 0.42 : 0.03;
        colHaz.set([0.95 * k, 0.77 * k, 0.42 * k], i * 3);
      }
      geoHaz.setAttribute('color', new THREE.BufferAttribute(colHaz, 3));
      const haz = new THREE.Mesh(geoHaz, guardar(new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      })));
      haz.rotation.x = Math.PI / 2;
      haz.position.set(sitio.x, sitio.y, TOP + largoHaz / 2);
      root.add(haz);
      // La Estrella se eleva sobre el mapa y no debe encoger el país al encajarlo.
      fueraDelEncaje.push(estrella, haloEstrella, haz);
    }

    // ── Encaje en pantalla ───────────────────────────────────────────────
    let W = 1, H = 1;
    let sinBucle = false;
    let dibujarQuieto: (() => void) | null = null;
    const areaMapa = () => escenario.querySelector<HTMLElement>('[data-area-mapa]');
    const rectObjetivo = () => {
      const angosto = window.innerWidth <= 960;
      if (angosto) {
        return W < 600
          ? { x0: -W * 0.14, y0: 48, x1: W * 1.14, y1: H * 0.8 }
          : { x0: W * 0.04, y0: 64, x1: W * 0.96, y1: H * 0.9 };
      }
      const sr = escenario.getBoundingClientRect();
      const r = areaMapa()?.getBoundingClientRect();
      if (!r || r.height < 40) return { x0: W * 0.05, y0: H * 0.1, x1: W * 0.95, y1: H * 0.6 };
      return { x0: r.left - sr.left + 10, y0: r.top - sr.top + 10, x1: r.right - sr.left, y1: r.bottom - sr.top - 4 };
    };
    const redimensionar = () => {
      W = escenario.clientWidth || 1;
      H = escenario.clientHeight || 1;
      renderer.setSize(W, H, false);
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      holder.position.set(0, 0, 0);
      holder.scale.setScalar(1);
      root.rotation.set(BASE_RX, 0, BASE_RZ);
      holder.updateMatrixWorld(true);
      fueraDelEncaje.forEach(o => root.remove(o));
      const caja = new THREE.Box3().setFromObject(root);
      fueraDelEncaje.forEach(o => root.add(o));
      const tam = caja.getSize(new THREE.Vector3());
      const centro = caja.getCenter(new THREE.Vector3());
      const upp = (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * CAMZ) / H;
      const r = rectObjetivo();
      const sc = Math.min(((r.x1 - r.x0) * upp) / tam.x, ((r.y1 - r.y0) * upp) / tam.y) * 0.98;
      const cx = ((r.x0 + r.x1) / 2 - W / 2) * upp;
      const cy = -((r.y0 + r.y1) / 2 - H / 2) * upp;
      holder.scale.setScalar(sc);
      holder.position.set(cx - centro.x * sc, cy - centro.y * sc, 0);
      if (matLuces) matLuces.uniforms['uPx'].value = pixelesPorUnidad(H, FOV, pixelRatio, sc);
      // setSize borra el lienzo: sin bucle nadie más volvería a pintarlo.
      if (sinBucle) dibujarQuieto?.();
    };
    redimensionar();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(redimensionar) : null;
    ro?.observe(escenario);
    window.addEventListener('resize', redimensionar);
    document.fonts?.ready.then(() => !this.destruido && redimensionar());

    const raton = { x: 0, y: 0 };
    const alMover = (e: PointerEvent) => {
      raton.x = e.clientX / window.innerWidth - 0.5;
      raton.y = e.clientY / window.innerHeight - 0.5;
    };
    window.addEventListener('pointermove', alMover);

    // ── Pulsos (ilustrativos) ────────────────────────────────────────────
    type Activo = { t: number; update(t: number): boolean; liberar(): void };
    const activos: Activo[] = [];
    const elegir = () => {
      const total = ciudades.reduce((a, c) => a + c.w, 0);
      let r = Math.random() * total;
      for (const c of ciudades) { r -= c.w; if (r <= 0) return c; }
      return ciudades[0];
    };
    const estallar = (c: (typeof ciudades)[number]) => { c.onda = 0; c.destello = 1; };
    const viaje = () => {
      const a = elegir();
      let b = elegir();
      while (b === a) b = elegir();
      const curva = arco(a.pos, b.pos);
      const geo = new THREE.BufferGeometry().setFromPoints(curva.getPoints(80));
      geo.setDrawRange(0, 0);
      const mat = new THREE.LineBasicMaterial({ color: ACENTO, transparent: true, opacity: 1, depthWrite: false });
      const trazo = new THREE.Line(geo, mat);
      root.add(trazo);
      const matCabeza = new THREE.MeshBasicMaterial({ color: CLARO });
      const cabeza = new THREE.Mesh(esfera, matCabeza);
      cabeza.scale.setScalar(0.07);
      root.add(cabeza);
      const hb = brillo(9, matBrilloPulso);
      cabeza.add(hb);
      a.destello = 1;
      const dur = 1.7;
      let llego = false;
      activos.push({
        t: 0,
        update(t) {
          const p = Math.min(t / dur, 1);
          const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
          geo.setDrawRange(0, Math.floor(e * 81));
          cabeza.position.copy(curva.getPoint(e));
          if (p >= 1 && !llego) { llego = true; cabeza.visible = false; estallar(b); }
          if (t > dur) mat.opacity = Math.max(0, 1 - (t - dur) / 1.2);
          return t <= dur + 1.2;
        },
        liberar() {
          root.remove(trazo);
          root.remove(cabeza);
          geo.dispose();
          mat.dispose();
          matCabeza.dispose();
        },
      });
    };
    const llegada = () => {
      const c = elegir();
      const matGota = new THREE.MeshBasicMaterial({ color: CLARO });
      const gota = new THREE.Mesh(esfera, matGota);
      gota.scale.setScalar(0.06);
      const gb = brillo(10, matBrilloPulso);
      gota.add(gb);
      const geoEstela = new THREE.CylinderGeometry(0.008, 0.008, 1, 6);
      const matEstela = new THREE.MeshBasicMaterial({ color: CLARO, transparent: true, opacity: 0.6 });
      const estela = new THREE.Mesh(geoEstela, matEstela);
      estela.rotation.x = Math.PI / 2;
      c.g.add(gota);
      c.g.add(estela);
      const dur = 1.1;
      let llego = false;
      activos.push({
        t: 0,
        update(t) {
          const p = Math.min(t / dur, 1);
          const z = 3.2 * (1 - p * p) + c.r;
          gota.position.z = z;
          estela.scale.y = Math.max(0.01, (3.2 - z) * 0.5 + 0.2);
          estela.position.z = z + estela.scale.y / 2;
          matEstela.opacity = 0.6 * (1 - p);
          if (p >= 1 && !llego) {
            llego = true;
            gota.visible = false;
            estela.visible = false;
            estallar(c);
          }
          return t < dur + 0.05;
        },
        liberar() {
          c.g.remove(gota);
          c.g.remove(estela);
          matGota.dispose();
          geoEstela.dispose();
          matEstela.dispose();
        },
      });
    };

    const reducido = movimientoReducido();
    // Las animaciones de la gama baja se limitan al parpadeo: los pulsos crean objetos sin parar.
    let conPulsos = !reducido && gama !== 'baja';
    let proximo = 1.2;
    let t = 0;
    const ARRANQUE_ESTRELLA = 0.3;
    const DURACION_OLA = 3.4;
    const cuadro = (dt: number) => {
      t += dt;
      root.rotation.x += (BASE_RX + raton.y * 0.12 - root.rotation.x) * 0.05;
      root.rotation.y += (raton.x * 0.22 + Math.sin(t * 0.25) * 0.05 - root.rotation.y) * 0.05;
      if (matLuces && luces) {
        matLuces.uniforms['uT'].value = t;
        const avance = Math.min(1, Math.max(0, (t - ARRANQUE_ESTRELLA) / DURACION_OLA));
        matLuces.uniforms['uEncendido'].value = avance * (finOla + 1.2);
      }
      if (estrella && haloEstrella) {
        const entrada = Math.min(1, t / 0.9);
        const e = 1 - Math.pow(1 - entrada, 3);
        const latido = 1 + Math.sin(t * 1.6) * 0.05;
        estrella.scale.setScalar(0.62 * e * latido);
        estrella.rotation.y = Math.sin(t * 0.55) * 0.35;
        haloEstrella.scale.setScalar(3.6 * e * latido);
      }
      if (conPulsos && t > proximo) {
        if (Math.random() < 0.4) llegada(); else viaje();
        proximo = t + 0.9 + Math.random() * 1.1;
      }
      for (let i = activos.length - 1; i >= 0; i--) {
        const a = activos[i];
        a.t += dt;
        if (!a.update(a.t)) {
          a.liberar();
          activos.splice(i, 1);
        }
      }
      for (const c of ciudades) {
        c.destello = Math.max(0, c.destello - dt * 0.8);
        const respira = 0.5 + Math.sin(t * 2 + c.fase) * 0.5;
        (c.halo.material as import('three').SpriteMaterial).opacity = 0.15 * respira + c.destello * 0.9;
        c.halo.scale.setScalar(c.r * (5 + c.destello * 6));
        c.punto.scale.setScalar(c.r * (1 + c.destello * 0.5));
        (c.pilar.material as import('three').MeshBasicMaterial).opacity = 0.5 + c.destello * 0.5;
        if (c.onda >= 0) {
          c.onda += dt;
          const p = c.onda / 1.1;
          c.anillo.scale.setScalar(0.1 + p * 0.9);
          (c.anillo.material as import('three').MeshBasicMaterial).opacity = Math.max(0, 0.9 * (1 - p));
          if (p >= 1) c.onda = -1;
        }
      }
      renderer.render(scene, camera);
    };
    dibujarQuieto = () => cuadro(0);

    // La compilación de shaders ocurre en este primer cuadro, antes de medir velocidad.
    cuadro(0);

    let bucle: BucleDecorativo | null = null;
    if (reducido) {
      sinBucle = true;
      if (navidad) t = 99;
      cuadro(0);
    } else {
      bucle = new BucleDecorativo({
        objetivo: escenario,
        fps: navidad || gama !== 'alta' ? 30 : 60,
        dibujar: ms => cuadro(Math.min(ms / 1000, 0.05)),
        alReducir: () => {
          conPulsos = false;
          luces?.setDrawRange(0, Math.ceil(totalLuces / 2));
        },
        alDetener: motivo => {
          sinBucle = true;
          if (motivo === 'movimiento' && navidad) {
            this.imagenFija.set(true);
            return;
          }
          // Sin bucle la ola no terminaría: el mapa queda encendido del todo.
          if (navidad) t = 99;
          cuadro(0);
        },
      });
      bucle.iniciar();
    }

    this.limpiar = () => {
      bucle?.destruir();
      ro?.disconnect();
      window.removeEventListener('resize', redimensionar);
      window.removeEventListener('pointermove', alMover);
      for (const a of activos) a.liberar();
      activos.length = 0;
      // La geometría de los sprites es compartida en three y `dispose` no la toca sola.
      ciudades[0]?.halo.geometry.dispose();
      for (const d of desechables) d.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    };
  }
}
