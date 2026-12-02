import { BucleDecorativo, Gama, PARTICULAS_POR_GAMA, pixelRatioDecoracion } from '../../../core/utils/gama-dispositivo';

const PAUSA_MIN_MS = 11000;
const PAUSA_MAX_MS = 18000;
const PRIMERA_RAFAGA_MS = 2500;
const SIEMBRA_MS = 700;
const TAM_SPRITE = 32;

/**
 * Polvo dorado que cae de la guirnalda en ráfagas cortas. Entre una ráfaga y otra no hay ningún
 * bucle corriendo: la animación solo gasta CPU durante los dos segundos que se ve.
 */
export class DestellosOro {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly bucle: BucleDecorativo;
  private readonly x: Float32Array;
  private readonly y: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly edad: Float32Array;
  private readonly vida: Float32Array;
  private readonly tam: Float32Array;
  private readonly fase: Float32Array;
  private readonly spriteOscuro = crearSprite('255, 222, 150', '232, 188, 99');
  private readonly spriteClaro = crearSprite('240, 206, 134', '217, 164, 65');
  private readonly alRedimensionar = () => this.medir();
  private maximo: number;
  private ancho = 0;
  private alto = 0;
  private pr = 1;
  private oscuro = false;
  private temporizador = 0;

  constructor(private readonly lienzo: HTMLCanvasElement, gama: Gama) {
    this.ctx = lienzo.getContext('2d')!;
    this.maximo = PARTICULAS_POR_GAMA[gama];
    const n = this.maximo;
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.edad = new Float32Array(n);
    this.vida = new Float32Array(n);
    this.tam = new Float32Array(n);
    this.fase = new Float32Array(n);
    this.bucle = new BucleDecorativo({
      objetivo: lienzo,
      dibujar: (dt) => this.dibujar(dt),
      alReducir: () => { this.maximo = Math.max(8, Math.floor(this.maximo / 2)); },
      alDetener: () => this.limpiarYParar(),
    });
  }

  iniciar(): void {
    this.medir();
    window.addEventListener('resize', this.alRedimensionar, { passive: true });
    this.programar(PRIMERA_RAFAGA_MS);
  }

  destruir(): void {
    clearTimeout(this.temporizador);
    window.removeEventListener('resize', this.alRedimensionar);
    this.bucle.destruir();
  }

  private medir(): void {
    this.pr = pixelRatioDecoracion();
    this.ancho = this.lienzo.clientWidth;
    this.alto = this.lienzo.clientHeight;
    this.lienzo.width = Math.round(this.ancho * this.pr);
    this.lienzo.height = Math.round(this.alto * this.pr);
  }

  private programar(ms: number): void {
    if (!this.bucle.activo) return;
    this.temporizador = window.setTimeout(() => this.rafaga(), ms);
  }

  private rafaga(): void {
    if (!this.bucle.activo) return;
    if (document.hidden) {
      this.programar(PAUSA_MIN_MS);
      return;
    }
    this.oscuro = document.documentElement.getAttribute('data-theme') === 'dark';
    for (let i = 0; i < this.maximo; i++) {
      this.x[i] = Math.random() * this.ancho;
      this.y[i] = 14 + Math.random() * 12;
      this.vx[i] = -14 + Math.random() * 28;
      this.vy[i] = 12 + Math.random() * 48;
      this.edad[i] = -Math.random() * SIEMBRA_MS;
      this.vida[i] = 1100 + Math.random() * 1300;
      this.tam[i] = 5 + Math.random() * 8;
      this.fase[i] = Math.random() * Math.PI * 2;
    }
    this.bucle.iniciar();
  }

  private dibujar(dtMs: number): void {
    const { ctx, maximo, alto } = this;
    const dt = dtMs / 1000;
    const sprite = this.oscuro ? this.spriteOscuro : this.spriteClaro;
    ctx.setTransform(this.pr, 0, 0, this.pr, 0, 0);
    ctx.clearRect(0, 0, this.ancho, alto);
    ctx.globalCompositeOperation = this.oscuro ? 'lighter' : 'source-over';
    let vivas = 0;
    for (let i = 0; i < maximo; i++) {
      const edad = (this.edad[i] += dtMs);
      if (edad < 0) { vivas++; continue; }
      const vida = this.vida[i];
      if (edad >= vida) continue;
      vivas++;
      this.vy[i] += 26 * dt;
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
      const progreso = edad / vida;
      const entrada = Math.min(1, edad / 140);
      const altura = Math.max(0, 1 - this.y[i] / alto);
      const titilar = 0.6 + 0.4 * Math.sin(edad * 0.018 + this.fase[i]);
      ctx.globalAlpha = entrada * (1 - progreso * progreso) * altura * titilar;
      const t = this.tam[i];
      ctx.drawImage(sprite, this.x[i] - t / 2, this.y[i] - t / 2, t, t);
    }
    if (vivas === 0) {
      ctx.clearRect(0, 0, this.ancho, alto);
      this.bucle.pausar();
      this.programar(PAUSA_MIN_MS + Math.random() * (PAUSA_MAX_MS - PAUSA_MIN_MS));
    }
  }

  private limpiarYParar(): void {
    clearTimeout(this.temporizador);
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.lienzo.width, this.lienzo.height);
  }
}

/** Una mota con halo, dibujada una sola vez: copiar la imagen es más barato que un degradado por partícula. */
function crearSprite(nucleo: string, halo: string): HTMLCanvasElement {
  const sprite = document.createElement('canvas');
  sprite.width = TAM_SPRITE;
  sprite.height = TAM_SPRITE;
  const ctx = sprite.getContext('2d')!;
  const c = TAM_SPRITE / 2;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  g.addColorStop(0, `rgba(${nucleo}, 1)`);
  g.addColorStop(0.28, `rgba(${halo}, .85)`);
  g.addColorStop(1, `rgba(${halo}, 0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, TAM_SPRITE, TAM_SPRITE);
  return sprite;
}
